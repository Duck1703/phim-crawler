"""Nghe một file wav và xuất phụ đề có mốc thời gian.

    .venv\\Scripts\\python.exe scripts/asr.py --audio tmp/x.wav --out tmp/x.json --duration 5400

Node đọc stdout theo từng dòng:

    PROGRESS 42.7        phần trăm audio đã nghe xong
    META {...}           số cue, model, ngôn ngữ
    DONE

Mọi lỗi đẩy ra stderr và thoát khác 0.

Vì sao faster-whisper: ba nguồn phim không phát phụ đề rời (0 EXT-X-MEDIA trên
9 phim đã quét), chữ Việt nằm trong khung hình. Muốn có phụ đề chỉnh được cỡ
chữ thì phải tự dựng track chữ — nghe tiếng rồi ghi lại là cách duy nhất chạy
được với mọi phim, kể cả phim thuyết minh không có chữ burn.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
import time

MAX_CUE_CHARS = 84          # hai dòng ~42 ký tự
MAX_CUE_SECONDS = 7.0
MIN_CUE_SECONDS = 0.45
SENTENCE_END = re.compile(r"(?<=[.!?…])\s+")
WORD_GAP = re.compile(r"\s+")

# Windows mặc định dùng bảng mã của bảng điều khiển (cp1252/cp437) cho stdout,
# nên dòng "STAGE nghe tiếng" nổ UnicodeEncodeError và tiến trình chết giữa
# chừng. Ép UTF-8 để Node đọc được đúng chữ.
for _stream in (sys.stdout, sys.stderr):
    try:
        _stream.reconfigure(encoding="utf-8", errors="replace")
    except (AttributeError, ValueError):
        pass


def emit(line: str) -> None:
    sys.stdout.write(line + "\n")
    sys.stdout.flush()

def clean_text(raw: str) -> str:
    """Chuẩn hoá chữ Whisper trả về: bỏ khoảng trắng thừa, sửa dấu câu dính."""
    text = (raw or "").strip()
    if not text:
        return ""

    text = WORD_GAP.sub(" ", text)
    text = re.sub(r"\s+([,.;:!?…])", r"\1", text)
    text = re.sub(r"([,;:])(?=\S)", r"\1 ", text)
    text = re.sub(r"\.{2,}", "…", text)
    text = text.strip(" -–—")

    # Whisper hay mở đầu bằng gạch đầu dòng khi có hai người nói.
    text = re.sub(r"^[-–—]\s*", "", text)

    if text and text[0].islower():
        text = text[0].upper() + text[1:]
    return text


def split_long(start: float, end: float, text: str) -> list[tuple[float, float, str]]:
    """Cắt cue dài thành nhiều cue ngắn, chia thời gian theo số ký tự."""
    if len(text) <= MAX_CUE_CHARS and (end - start) <= MAX_CUE_SECONDS:
        return [(start, end, text)]

    pieces: list[str] = []
    rest = text
    while len(rest) > MAX_CUE_CHARS:
        window = rest[: MAX_CUE_CHARS + 1]
        cut = -1
        for match in SENTENCE_END.finditer(window):
            cut = match.end()
        if cut <= 0:
            for punct in (", ", "; ", " — ", " – "):
                idx = window.rfind(punct)
                if idx > MAX_CUE_CHARS * 0.45:
                    cut = idx + len(punct)
                    break
        if cut <= 0:
            idx = window.rfind(" ")
            cut = idx if idx > MAX_CUE_CHARS * 0.45 else MAX_CUE_CHARS
        pieces.append(rest[:cut].strip())
        rest = rest[cut:].strip()

    if rest:
        pieces.append(rest)

    total_chars = sum(len(p) for p in pieces) or 1
    span = max(0.0, end - start)
    out: list[tuple[float, float, str]] = []
    cursor = start
    for piece in pieces:
        share = len(piece) / total_chars
        piece_end = cursor + span * share
        out.append((cursor, min(end, piece_end), piece))
        cursor = piece_end
    return out


def build_cues(segments, duration: float):
    cues: list[dict] = []

    for seg in segments:
        text = clean_text(seg.text)
        if not text:
            continue

        start = float(seg.start)
        end = float(seg.end)
        if end - start < 0.12:
            continue
        if duration:
            start = min(start, duration)
            end = min(end, duration)

        for piece_start, piece_end, piece_text in split_long(start, end, text):
            if piece_end - piece_start < 0.12 or not piece_text:
                continue
            cues.append({"s": round(piece_start, 3), "e": round(piece_end, 3), "t": piece_text})

    cues.sort(key=lambda c: c["s"])

    # Cue quá ngắn thì nới đuôi, nhưng không đè lên cue sau.
    for i, cue in enumerate(cues):
        limit = cues[i + 1]["s"] - 0.05 if i + 1 < len(cues) else duration or cue["e"] + 2
        if cue["e"] - cue["s"] < MIN_CUE_SECONDS:
            cue["e"] = round(min(limit, cue["s"] + MIN_CUE_SECONDS), 3)

    # Cue chồng nhau do Whisper trả về segment lệch: cắt đuôi cue trước.
    for i in range(len(cues) - 1):
        if cues[i]["e"] > cues[i + 1]["s"]:
            cues[i]["e"] = round(max(cues[i]["s"] + 0.2, cues[i + 1]["s"] - 0.02), 3)

    return [c for c in cues if c["e"] > c["s"]]


def load_wav(path: str):
    """Đọc wav PCM16 thành mảng float32.

    Không đưa đường dẫn cho faster-whisper: nó gọi PyAV, và bản PyAV đang cài
    không nhận tham số `metadata_errors` mà faster-whisper 1.2 truyền vào, nên
    transcribe chết ngay dòng đầu. Ta luôn tự tạo file wav PCM16 mono 16 kHz
    bằng ffmpeg, nên đọc thẳng bằng thư viện chuẩn là đủ và không phụ thuộc
    phiên bản PyAV.
    """
    import wave

    import numpy as np

    with wave.open(path, "rb") as handle:
        channels = handle.getnchannels()
        width = handle.getsampwidth()
        rate = handle.getframerate()
        frames = handle.getnframes()
        raw = handle.readframes(frames)

    if width != 2:
        raise RuntimeError(f"chỉ nhận wav 16-bit, file này {width * 8}-bit")

    audio = np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0
    if channels > 1:
        audio = audio.reshape(-1, channels).mean(axis=1)

    return audio, rate, len(audio) / rate


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--audio", required=True)
    parser.add_argument("--out", required=True)
    parser.add_argument("--duration", type=float, default=0.0)
    parser.add_argument("--model", default=os.environ.get("SUBS_MODEL", "small"))
    parser.add_argument("--lang", default="vi")
    parser.add_argument("--threads", type=int, default=0)
    parser.add_argument("--models", default="models/whisper")
    args = parser.parse_args()

    if not os.path.exists(args.audio):
        emit(f"Lỗi: không thấy file audio {args.audio}")
        return 2

    from faster_whisper import WhisperModel  # import muộn để báo lỗi cài đặt rõ ràng

    threads = args.threads or max(1, (os.cpu_count() or 4) // 2)
    audio, rate, wav_seconds = load_wav(args.audio)
    if rate != 16000:
        emit(f"Lỗi: cần wav 16 kHz, file này {rate} Hz")
        return 2

    emit(f"STAGE nạp model {args.model} ({threads} luồng)")

    model = WhisperModel(
        args.model,
        device="cpu",
        compute_type="int8",
        cpu_threads=threads,
        download_root=args.models,
    )

    started = time.time()
    segments, info = model.transcribe(
        audio,
        language=args.lang,
        task="transcribe",
        beam_size=5,
        vad_filter=True,
        vad_parameters={"min_silence_duration_ms": 320, "speech_pad_ms": 120},
        condition_on_previous_text=False,
        hallucination_silence_threshold=2.0,
        no_speech_threshold=0.6,
        temperature=[0.0, 0.2, 0.4],
        # Whisper kẹt vòng lặp trên đoạn nhạc và tiếng động: cùng một cụm lặp
        # hàng chục lần cho tới hết đoạn. Đo trên một clip 180 giây: 16 đoạn
        # trước, 48 đoạn sau, chữ đa dạng. no_repeat_ngram_size=2 thì sửa quá
        # tay, cắt cả cụm ba tiếng bình thường.
        repetition_penalty=1.15,
        no_repeat_ngram_size=3,
    )

    duration = args.duration or wav_seconds or float(getattr(info, "duration", 0) or 0)
    emit("STAGE nghe tiếng")

    raw_cues: list[dict] = []
    last_report = 0.0
    for seg in segments:
        text = clean_text(seg.text)
        if text:
            raw_cues.append({"s": float(seg.start), "e": float(seg.end), "t": text})

        done = float(seg.end)
        if duration > 0:
            percent = min(99.0, done / duration * 100.0)
        else:
            percent = min(99.0, done / max(1.0, done + 60.0) * 100.0)

        now = time.time()
        if percent - last_report >= 0.7 or now - last_report >= 4:
            emit(f"PROGRESS {percent:.1f}")
            last_report = percent

    cues = build_cues_from_list(raw_cues, duration)

    payload = {
        "lang": args.lang,
        "model": args.model,
        "duration": round(duration, 3),
        "createdAt": int(time.time() * 1000),
        "cues": cues,
    }

    os.makedirs(os.path.dirname(os.path.abspath(args.out)) or ".", exist_ok=True)
    with open(args.out, "w", encoding="utf-8") as handle:
        json.dump(payload, handle, ensure_ascii=False)

    emit(f"META {json.dumps({'cues': len(cues), 'seconds': round(time.time() - started, 1), 'model': args.model}, ensure_ascii=False)}")
    emit("DONE")
    return 0


def build_cues_from_list(raw_cues: list[dict], duration: float):
    """Nhận cue thô (đã có text) rồi cắt dài, nới ngắn, chống chồng."""

    class Seg:
        __slots__ = ("start", "end", "text")

        def __init__(self, start, end, text):
            self.start, self.end, self.text = start, end, text

    segments = [Seg(c["s"], c["e"], c["t"]) for c in raw_cues]
    return build_cues(segments, duration)


if __name__ == "__main__":
    try:
        sys.exit(main())
    except KeyboardInterrupt:
        sys.exit(130)
    except Exception as exc:  # noqa: BLE001 — Node cần một dòng lỗi, không phải traceback
        sys.stderr.write(f"{type(exc).__name__}: {exc}\n")
        sys.exit(1)
