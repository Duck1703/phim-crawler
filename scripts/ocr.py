"""Đọc phụ đề burn sẵn trong hình bằng OCR.

    .venv\\Scripts\\python.exe scripts/ocr.py --input <url> --out tmp/x.json

Node đọc stdout theo từng dòng, giống asr.py:

    PROGRESS 42.7
    STAGE đọc hình
    META {"cues": 1200, "seconds": 640, "frames": 14400}
    DONE

Vì sao OCR chứ không phải nghe: ba nguồn phim này encode chữ Việt thẳng vào
khung hình. Đo thật trên Bóng Ma Và Khẩu Súng: Whisper nghe ra "Nó rất đẹp rồi"
trong khi hình ghi "Tôi lo cho con bé, Iz à." OCR đọc đúng từng dấu và cho mốc
thời gian chính xác theo khung, nên track dựng ra khớp với hình gốc.

Bộ dò: không dùng. Phụ đề burn là chữ trắng đặc có viền đen, nên mặt nạ trắng
đã có sẵn để bỏ qua khung lặp cũng chính là hộp bao của dòng chữ. Đo trên máy
này: bộ dò CRAFT của easyocr tốn 1 670 ms, bộ dò của rapidocr tốn 60 ms nhưng
đọc chữ sai dấu ("Nó đi lt ngưròi đãy"), còn lấy hộp từ mặt nạ trắng tốn 2 ms
và easyocr đọc ra "Nó đội lốt người đấy." đúng từng dấu.

Khung được đọc thẳng từ ống của ffmpeg, không ghi ảnh ra đĩa: phim 2 tiếng ở
2 khung/giây là 14 400 khung, ghi ra rồi đọc lại chỉ tốn đĩa và thời gian.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import sys
import time

import numpy as np

# Windows mặc định dùng bảng mã bảng điều khiển cho stdout, nên dòng "STAGE đọc
# hình" nổ UnicodeEncodeError và tiến trình chết giữa chừng. Ép UTF-8.
for _stream in (sys.stdout, sys.stderr):
    try:
        _stream.reconfigure(encoding="utf-8", errors="replace")
    except (AttributeError, ValueError):
        pass

# Dải đọc: 30% đáy khung. Phụ đề Việt của cả ba nguồn đều nằm ở đây, kể cả phim
# 2.4:1 có viền đen — chữ vẫn nằm trong dải này của khung 16:9.
BAND_FRACTION = 0.30
BAND_TOP = 1.0 - BAND_FRACTION

OCR_WIDTH = 1280          # đưa về cỡ này trước khi đọc; dưới nữa thì mất dấu
PAD_X = 12                # nới hộp chữ ra hai bên trước khi đưa vào bộ nhận
PAD_Y = 6

MIN_SCORE = 0.55          # điểm nhận chữ tối thiểu
MIN_CUE_SECONDS = 0.30
MAX_LINE_CHARS = 120

# Mặt nạ chữ trắng: vừa là cổng bỏ qua khung lặp, vừa là hộp bao dòng chữ.
MASK_WHITE = 200          # ngưỡng trắng mỗi kênh
MASK_MIN_RATIO = 0.0015   # dưới mức này coi như không có chữ
MASK_MAX_RATIO = 0.12     # trên mức này là cảnh sáng, không phải chữ
MASK_SAME = 0.94          # IoU coi là cùng một dòng chữ
FORCE_OCR_EVERY = 12      # khung: đồng bộ lại dù mặt nạ không đổi

# Dòng phụ đề là một dải ngang: rộng gấp nhiều lần cao. Hộp nào không giống
# dáng đó là vật sáng trong cảnh, bỏ.
BOX_MIN_ASPECT = 2.2
BOX_MIN_HEIGHT = 0.012    # phần chiều cao dải
BOX_MAX_HEIGHT = 0.35

# Không thấy chữ sau chừng này khung thì phim không burn phụ đề. Dừng sớm để
# Node chuyển sang đường nghe, thay vì cày hết phim rồi mới biết là vô ích.
BAIL_AFTER = 600
BAIL_MIN_HITS = 2

WORD_SPLIT = re.compile(r"\s+")
LETTER = re.compile(r"[^\W\d_]", re.UNICODE)
# easyocr hay dính dấu câu của khung hình vào cuối dòng: "thôi à:" thay vì
# "thôi à." Dấu hai chấm và nháy đơn ở cuối câu thoại tiếng Việt gần như không
# bao giờ đúng, còn dấu chấm và chấm hỏi thì có.
TRAILING_JUNK = re.compile(r"[\s:;,'\"`^~|_]+$")

# Hai lỗi nhận chữ lặp đi lặp lại của easyocr trên phụ đề trắng, sửa bằng luật
# tiếng Việt chứ không bằng danh sách từ:
#
#   "Iốt"  → "lốt"   chữ I hoa đứng trước nguyên âm có dấu luôn là l
#   "kìal" → "kìa!"  tiếng Việt không có từ nào kết thúc bằng l
#
# Chữ I hoa đứng trước một ký tự không có dấu ("Iz", "In") thì để nguyên, vì
# đó là tên riêng.
I_AS_L = re.compile(r"I(?=[àáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđ])")
VOWELS = "aàáảãạăằắẳẵặâầấẩẫậeèéẻẽẹêềếểễệiìíỉĩịoòóỏõọôồốổỗộơờớởỡợuùúủũụưừứửữựyỳýỷỹỵ"


def fix_word(word: str) -> str:
    word = I_AS_L.sub('l', word)
    if len(word) >= 2 and word.endswith('l') and (word[-2] in VOWELS or word[-2].isalpha()):
        word = word[:-1] + '!'
    return word


def fix_text(text: str) -> str:
    return ' '.join(fix_word(w) for w in text.split(' '))


def emit(line: str) -> None:
    sys.stdout.write(line + "\n")
    sys.stdout.flush()


def norm_text(text: str) -> str:
    """Chuẩn hoá để so sánh giữa hai khung: bỏ khoảng trắng thừa, hạ chữ."""
    return WORD_SPLIT.sub(" ", (text or "").strip()).lower()


def clean_line(text: str) -> str:
    text = WORD_SPLIT.sub(" ", (text or "").strip())
    text = fix_text(text)
    text = TRAILING_JUNK.sub("", text)
    text = text.lstrip(" :;,'\"`^~|_")
    return text[:MAX_LINE_CHARS]


def looks_like_text(text: str) -> bool:
    if not text or not LETTER.search(text):
        return False
    letters = len(LETTER.findall(text))
    return letters >= max(1, len(text) // 4)


def net_args(url: str, headers: str) -> list[str]:
    """Cờ HTTP chỉ dành cho đầu vào mạng.

    `-user_agent` và `-headers` không tồn tại trên đầu vào cục bộ: ffmpeg thoát
    với "Option not found" và trả về 0 khung, dễ đọc nhầm thành "phim không có
    chữ". Thêm cờ theo giao thức, không theo lời gọi.
    """
    if not url.lower().startswith(('http://', 'https://')):
        return []
    out = ['-user_agent', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)']
    if headers:
        out += ['-headers', headers]
    return out


def probe_size(ffprobe: str, url: str, headers: str) -> tuple[int, int, float]:
    """Kích thước khung và thời lượng, để biết phải đọc bao nhiêu byte một khung."""
    args = [
        ffprobe,
        '-v', 'error',
        *net_args(url, headers),
        '-select_streams', 'v:0',
        '-show_entries', 'stream=width,height:format=duration',
        '-of', 'json',
        url,
    ]
    out = subprocess.run(args, capture_output=True, text=True, encoding='utf-8', errors='replace', timeout=120)
    if out.returncode != 0:
        raise RuntimeError((out.stderr or 'ffprobe lỗi').strip().splitlines()[-1])

    data = json.loads(out.stdout or '{}')
    stream = (data.get('streams') or [{}])[0]
    width = int(stream.get('width') or 0)
    height = int(stream.get('height') or 0)
    if width <= 0 or height <= 0:
        raise RuntimeError('không đọc được kích thước khung hình')

    try:
        duration = float((data.get('format') or {}).get('duration') or 0)
    except (TypeError, ValueError):
        duration = 0.0

    return width, height, duration


def band_size(width: int, height: int, target_width: int = OCR_WIDTH) -> tuple[int, int]:
    """Cỡ dải đáy sau khi thu về target_width, ép cạnh chẵn."""
    band_h = max(2, int(round(height * BAND_FRACTION)))
    if width <= target_width:
        return width, band_h
    scale = target_width / width
    out_h = max(2, int(round(band_h * scale)))
    return target_width, out_h + (out_h % 2)


def frame_reader(ffmpeg: str, url: str, headers: str, fps: float, size: tuple[int, int],
                 start: float = 0.0, length: float = 0.0):
    """Chạy ffmpeg và trả từng khung dải đáy dưới dạng mảng uint8."""
    width, height = size
    vf = (
        f"fps={fps},"
        f"crop=iw:ih*{BAND_FRACTION}:0:ih*{BAND_TOP},"
        f"scale={width}:{height}"
    )
    args = [
        ffmpeg,
        '-hide_banner',
        '-nostdin',
        '-loglevel', 'error',
        *net_args(url, headers),
    ]
    if start > 0:
        args += ['-ss', f'{start:.3f}']
    args += ['-i', url]
    if length > 0:
        args += ['-t', f'{length:.3f}']
    args += [
        '-an',
        '-vf', vf,
        '-f', 'rawvideo',
        '-pix_fmt', 'rgb24',
        '-',
    ]

    proc = subprocess.Popen(args, stdout=subprocess.PIPE, stderr=subprocess.PIPE, bufsize=1024 * 1024)
    frame_bytes = width * height * 3

    try:
        while True:
            chunk = proc.stdout.read(frame_bytes)
            if not chunk or len(chunk) < frame_bytes:
                break
            yield np.frombuffer(chunk, dtype=np.uint8).reshape(height, width, 3)
    finally:
        try:
            proc.stdout.close()
        except Exception:  # noqa: BLE001 — đóng ống đã chết không quan trọng
            pass
        try:
            proc.kill()
        except Exception:  # noqa: BLE001
            pass
        err = b''
        try:
            err = proc.stderr.read() or b''
        except Exception:  # noqa: BLE001
            pass
        proc.wait()

    if err.strip():
        tail = err.decode('utf-8', 'replace').strip().splitlines()[-2:]
        if tail:
            emit('STAGE ffmpeg: ' + ' '.join(tail)[:200])


def white_mask(frame: np.ndarray) -> np.ndarray:
    """Mặt nạ pixel gần trắng — chữ burn là trắng đặc, viền đen."""
    return (frame[..., 0] > MASK_WHITE) & (frame[..., 1] > MASK_WHITE) & (frame[..., 2] > MASK_WHITE)


def mask_ratio(mask: np.ndarray) -> float:
    return float(mask.mean())


def mask_iou(a: np.ndarray, b: np.ndarray) -> float:
    union = np.count_nonzero(a | b)
    if union == 0:
        return 1.0
    return float(np.count_nonzero(a & b)) / union


def line_boxes(mask: np.ndarray) -> list[list[list[int]]]:
    """Hộp bao từng dòng chữ trắng, dưới dạng bốn điểm cho bộ nhận chữ."""
    if not mask.any():
        return []

    band_h, band_w = mask.shape
    rows = np.where(mask.any(axis=1))[0]
    if len(rows) < 2:
        return []

    # Tách hàng: khe trống cao hơn 3% chiều cao dải là hai dòng khác nhau.
    gaps = np.where(np.diff(rows) > max(6, band_h * 0.03))[0]
    boxes = []

    for group in np.split(rows, gaps + 1):
        if len(group) < 2:
            continue
        top, bottom = int(group[0]), int(group[-1]) + 1
        cols = np.where(mask[top:bottom].any(axis=0))[0]
        if len(cols) < 4:
            continue
        left, right = int(cols[0]), int(cols[-1]) + 1

        box_w, box_h = right - left, bottom - top
        if box_h < band_h * BOX_MIN_HEIGHT or box_h > band_h * BOX_MAX_HEIGHT:
            continue
        if box_w < box_h * BOX_MIN_ASPECT:
            continue

        boxes.append(
            [
                [max(0, left - PAD_X), max(0, top - PAD_Y)],
                [min(band_w, right + PAD_X), max(0, top - PAD_Y)],
                [min(band_w, right + PAD_X), min(band_h, bottom + PAD_Y)],
                [max(0, left - PAD_X), min(band_h, bottom + PAD_Y)],
            ]
        )

    return boxes


def read_lines(reader, frame: np.ndarray, boxes: list) -> tuple[str, float]:
    """Nhận chữ trong từng hộp, trả về văn bản nhiều dòng và điểm thấp nhất."""
    if not boxes:
        return '', 0.0

    try:
        result = reader.recognize(
            frame,
            horizontal_list=[],
            free_list=boxes,
            detail=1,
            paragraph=False,
        )
    except Exception as exc:  # noqa: BLE001 — một khung hỏng không được giết cả phim
        emit(f'STAGE bộ nhận chữ lỗi: {type(exc).__name__}: {str(exc)[:120]}')
        return '', 0.0

    lines = []
    scores = []
    for item in result or []:
        text = clean_line(item[1] if len(item) > 1 else '')
        score = float(item[2]) if len(item) > 2 else 0.0
        if not looks_like_text(text):
            continue
        lines.append(text)
        scores.append(score)

    if not lines:
        return '', 0.0

    return '\n'.join(lines), min(scores)


def similar(a: str, b: str) -> bool:
    """Hai lần đọc cùng một dòng phụ đề có thể lệch một dấu do nén hình."""
    if a == b:
        return True
    if not a or not b:
        return False
    if abs(len(a) - len(b)) > max(4, len(a) // 3):
        return False

    same = 0
    for ch1, ch2 in zip(a, b):
        if ch1 != ch2:
            break
        same += 1
    if same >= max(len(a), len(b)) * 0.7:
        return True

    import difflib

    return difflib.SequenceMatcher(None, a, b).ratio() >= 0.88


def frames_to_cues(samples: list[dict], fps: float) -> list[dict]:
    """Gộp chuỗi khung cùng chữ thành một cue có mốc đầu/cuối."""
    cues: list[dict] = []
    current = None

    for sample in samples:
        text = sample['text']
        if not text or sample['score'] < MIN_SCORE:
            if current:
                cues.append(current)
                current = None
            continue

        if current and similar(norm_text(current['t']), norm_text(text)):
            current['e'] = sample['t'] + 1.0 / fps
            if sample['score'] > current['score']:
                current['t'] = text
                current['score'] = sample['score']
            continue

        if current:
            cues.append(current)
        current = {'s': sample['t'], 'e': sample['t'] + 1.0 / fps, 't': text, 'score': sample['score']}

    if current:
        cues.append(current)

    # Khe hở một khung do OCR trượt không nên cắt đôi câu.
    merged: list[dict] = []
    for cue in cues:
        prev = merged[-1] if merged else None
        if prev and similar(norm_text(prev['t']), norm_text(cue['t'])) and cue['s'] - prev['e'] <= 1.2 / fps + 0.05:
            prev['e'] = cue['e']
            continue
        merged.append(cue)

    return [
        {'s': round(c['s'], 3), 'e': round(c['e'], 3), 't': c['t']}
        for c in merged
        if c['e'] - c['s'] >= MIN_CUE_SECONDS
    ]


def drop_persistent(cues: list[dict], share: float = 0.45) -> list[dict]:
    """Bỏ dòng xuất hiện gần như suốt phim — logo kênh, watermark, không phải thoại."""
    if not cues:
        return cues

    counts: dict[str, int] = {}
    for cue in cues:
        key = norm_text(cue['t'])
        counts[key] = counts.get(key, 0) + 1

    limit = max(6, int(len(cues) * share))
    return [c for c in cues if counts.get(norm_text(c['t']), 0) <= limit]


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument('--input', required=True, help='URL luồng phát (thường là proxy nội bộ)')
    parser.add_argument('--out', required=True)
    parser.add_argument('--referer', default='')
    parser.add_argument('--cookie', default='')
    parser.add_argument('--duration', type=float, default=0.0)
    parser.add_argument('--fps', type=float, default=2.0)
    parser.add_argument('--start', type=float, default=0.0, help='giây bắt đầu')
    parser.add_argument('--length', type=float, default=0.0, help='số giây cần đọc, 0 = hết phim')
    parser.add_argument('--width', type=int, default=OCR_WIDTH, help='chiều rộng dải đưa vào OCR')
    parser.add_argument('--lang', default='vi', help='ngôn ngữ của bộ nhận chữ easyocr')
    parser.add_argument('--ffmpeg', default='ffmpeg')
    parser.add_argument('--ffprobe', default='ffprobe')
    parser.add_argument('--probe', action='store_true', help='chỉ đếm khung có chữ, không xuất file')
    args = parser.parse_args()

    header_lines = []
    if args.referer:
        header_lines.append(f'Referer: {args.referer}')
    if args.cookie:
        header_lines.append(f'Cookie: {args.cookie}')
    headers = ''.join(line + '\r\n' for line in header_lines)

    emit('STAGE đo khung hình')
    width, height, media_duration = probe_size(args.ffprobe, args.input, headers)
    duration = args.duration or media_duration

    size = band_size(width, height, args.width)
    emit(f'STAGE dải {width}x{height} → {size[0]}x{size[1]}')

    emit('STAGE nạp bộ nhận chữ')
    import easyocr

    reader = easyocr.Reader([args.lang], gpu=False, verbose=False)

    total = 0
    if args.length > 0:
        total = int(args.length * args.fps)
    elif duration > 0:
        total = int(max(0.0, duration - args.start) * args.fps)

    emit('STAGE đọc hình')

    samples: list[dict] = []
    last_mask = None
    last_text = ''
    last_score = 0.0
    since_ocr = 0
    scanned = 0
    with_text = 0
    ocr_calls = 0
    started = time.time()
    last_report = -1.0

    for index, frame in enumerate(
        frame_reader(args.ffmpeg, args.input, headers, args.fps, size, args.start, args.length)
    ):
        scanned += 1
        seconds = args.start + index / args.fps

        mask = white_mask(frame)
        ratio = mask_ratio(mask)
        usable = MASK_MIN_RATIO <= ratio <= MASK_MAX_RATIO

        reuse = (
            usable
            and last_mask is not None
            and since_ocr < FORCE_OCR_EVERY
            and mask_iou(mask, last_mask) >= MASK_SAME
        )

        if reuse:
            text, score = last_text, last_score
        elif not usable:
            text, score = '', 0.0
            last_mask = mask if ratio < MASK_MIN_RATIO else last_mask
            since_ocr = 0
        else:
            boxes = line_boxes(mask)
            if not boxes:
                text, score = '', 0.0
            else:
                text, score = read_lines(reader, frame, boxes)
                ocr_calls += 1
            last_mask = mask
            last_text = text
            last_score = score
            since_ocr = 0

        since_ocr += 1

        if text and score >= MIN_SCORE:
            with_text += 1
        samples.append({'t': seconds, 'text': text, 'score': score})

        if total > 0:
            percent = min(99.0, scanned / total * 100.0)
        else:
            percent = min(99.0, scanned / 1000.0 * 100.0)

        if percent - last_report >= 0.7:
            emit(f'PROGRESS {percent:.1f}')
            last_report = percent

        # Phim không burn phụ đề: dừng sớm để Node chuyển sang đường nghe.
        if not args.probe and scanned >= BAIL_AFTER and with_text < BAIL_MIN_HITS:
            emit('STAGE không thấy chữ burn trong hình — phim này phải nghe')
            emit('META ' + json.dumps({'cues': 0, 'frames': scanned, 'noBurn': True}, ensure_ascii=False))
            return 4

    if args.probe:
        hits = sum(1 for s in samples if s['text'] and s['score'] >= MIN_SCORE)
        emit(
            'META '
            + json.dumps(
                {
                    'frames': scanned,
                    'hits': hits,
                    'ratio': round(hits / scanned, 3) if scanned else 0.0,
                    'size': list(size),
                },
                ensure_ascii=False,
            )
        )
        emit('DONE')
        return 0

    cues = drop_persistent(frames_to_cues(samples, args.fps))
    if not cues:
        emit('STAGE không thấy phụ đề trong hình')
        emit('META ' + json.dumps({'cues': 0, 'frames': scanned}, ensure_ascii=False))
        return 3

    payload = {
        'lang': args.lang,
        'model': 'ocr',
        'duration': round(duration, 3),
        'createdAt': int(time.time() * 1000),
        'fps': args.fps,
        'cues': cues,
    }

    os.makedirs(os.path.dirname(os.path.abspath(args.out)) or '.', exist_ok=True)
    with open(args.out, 'w', encoding='utf-8') as handle:
        json.dump(payload, handle, ensure_ascii=False)

    emit(
        'META '
        + json.dumps(
            {
                'cues': len(cues),
                'frames': scanned,
                'withText': with_text,
                'ocrCalls': ocr_calls,
                'seconds': round(time.time() - started, 1),
                'model': 'ocr',
            },
            ensure_ascii=False,
        )
    )
    emit('DONE')
    return 0


if __name__ == '__main__':
    try:
        sys.exit(main())
    except KeyboardInterrupt:
        sys.exit(130)
    except Exception as exc:  # noqa: BLE001 — Node cần một dòng lỗi, không phải traceback
        if os.environ.get('OCR_DEBUG'):
            import traceback

            traceback.print_exc()
        sys.stderr.write(f'{type(exc).__name__}: {exc}\n')
        sys.exit(1)
