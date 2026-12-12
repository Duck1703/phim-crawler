// Bộ đọc chữ trong hình: phụ đề burn sẵn ở đáy khung.
//
// Ba nguồn phim đều encode chữ Việt thẳng vào hình. Đọc chữ trong hình cho ra
// đúng câu gốc và đúng mốc thời gian theo khung — chính xác hơn hẳn việc nghe
// tiếng, vì phim thuyết minh lồng tiếng Việt thì whisper nghe ra một đằng, chữ
// trên hình lại là một nẻo.
//
// Đường đi:
//   ffmpeg giải mã khung → scripts/ocr.py cắt dải đáy → easyocr đọc chữ
//   → gộp khung cùng chữ thành cue → subs/<key>.json
//
// Phim không burn phụ đề thì ocr.py tự dừng sau 600 khung và trả mã 4; jobs.js
// bắt mã đó rồi chuyển sang đường nghe.

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { SubsError, ensureDirs, toolPaths } from './whisper.js';
import { runProcess } from './proc.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const OCR_SCRIPT = path.join(ROOT, 'scripts', 'ocr.py');

/** Dưới chừng này cue thì coi như đọc trượt, chuyển sang đường nghe. */
const MIN_CUES = 25;

function exists(file) {
  try {
    return Boolean(file) && fs.existsSync(file);
  } catch {
    return false;
  }
}

export function ocrReady() {
  const tools = toolPaths();
  const missing = [];
  if (!tools.python) missing.push('python (.venv)');
  if (!exists(OCR_SCRIPT)) missing.push('scripts/ocr.py');
  return { ready: missing.length === 0, missing };
}

export function ocrScriptPath() {
  return OCR_SCRIPT;
}

function buildHeaders(referer, cookie) {
  const lines = [];
  if (referer) lines.push(`Referer: ${referer}`);
  if (cookie) lines.push(`Cookie: ${cookie}`);
  return lines;
}

/**
 * @param {{input:string, referer?:string, cookie?:string, out:string,
 *          duration?:number, fps?:number, width?:number, lang?:string,
 *          onProgress?:(percent:number)=>void, onStage?:(text:string)=>void}} options
 * @returns {Promise<{ok:true, payload:object, meta:object|null} | {ok:false, reason:'no-burn'|'empty'|'failed', meta:object|null}>}
 */
export async function readBurnedSubs({
  input,
  referer,
  cookie,
  out,
  duration = 0,
  fps = 2,
  width = 1280,
  lang = 'vi',
  onProgress,
  onStage,
}) {
  const tools = toolPaths();
  if (!tools.python) throw new SubsError('Chưa cài bộ đọc chữ — chạy npm run subs:setup');
  if (!input) throw new SubsError('Thiếu luồng phát để đọc chữ');

  await ensureDirs();
  await fsp.mkdir(path.dirname(out), { recursive: true });

  const args = [
    OCR_SCRIPT,
    '--input', input,
    '--out', out,
    '--fps', String(fps),
    '--width', String(width),
    '--lang', lang,
    '--ffmpeg', tools.ffmpeg,
    '--ffprobe', tools.ffprobe,
  ];
  if (referer) args.push('--referer', referer);
  if (cookie) args.push('--cookie', cookie);
  if (duration > 0) args.push('--duration', String(Math.round(duration)));

  let meta = null;
  let stage = '';

  let result;
  try {
    result = await runProcess(tools.python, args, {
      root: ROOT,
      timeoutMs: 90 * 60_000,
      allowCodes: [3, 4],
      onLine: (line) => {
        if (line.startsWith('PROGRESS ')) {
          const percent = Number.parseFloat(line.slice(9));
          if (Number.isFinite(percent) && onProgress) onProgress(percent);
          return;
        }
        if (line.startsWith('STAGE ')) {
          stage = line.slice(6);
          if (onStage) onStage(stage);
          return;
        }
        if (line.startsWith('META ')) {
          try {
            meta = JSON.parse(line.slice(5));
          } catch {
            meta = null;
          }
        }
      },
    });
  } catch (err) {
    return { ok: false, reason: 'failed', meta, error: err.message };
  }

  if (result.code === 4) return { ok: false, reason: 'no-burn', meta };
  if (result.code === 3) return { ok: false, reason: 'empty', meta };

  let payload;
  try {
    payload = JSON.parse(await fsp.readFile(out, 'utf8'));
  } catch {
    return { ok: false, reason: 'failed', meta, error: 'Không đọc được kết quả OCR' };
  }

  const cues = Array.isArray(payload?.cues) ? payload.cues : [];
  if (cues.length < MIN_CUES) {
    return { ok: false, reason: 'empty', meta, payload };
  }

  return { ok: true, payload, meta };
}

/** Thời lượng ước tính còn lại của một lượt đọc, tính từ phần trăm đã xong. */
export function etaSeconds(percent, elapsedMs) {
  if (!(percent > 0.5) || elapsedMs <= 0) return 0;
  const total = (elapsedMs / percent) * 100;
  return Math.max(0, Math.round((total - elapsedMs) / 1000));
}
