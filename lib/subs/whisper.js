// Bộ nghe: ffmpeg lấy tiếng ra khỏi luồng HLS, faster-whisper ghi lại thành chữ.
//
// Không có phụ đề rời để tải về (đã quét 9 phim, 0 EXT-X-MEDIA), nên track chữ
// phải tự dựng. Hai tiến trình, một hàng đợi: ffmpeg trước, python sau.
//
// Cài đặt một lần:  npm run subs:setup

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { UA } from '../crawler.js';
import { SubsError, runProcess as runChild } from './proc.js';

export { SubsError };

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const IS_WIN = process.platform === 'win32';

export const TMP_DIR = path.join(ROOT, 'tmp', 'subs');
export const MODELS_DIR = path.join(ROOT, 'models', 'whisper');
const ASR_SCRIPT = path.join(ROOT, 'scripts', 'asr.py');

const runProcess = (file, args, options = {}) => runChild(file, args, { root: ROOT, ...options });

/* ------------------------------------------------------------------ */
/* Tìm công cụ                                                         */
/* ------------------------------------------------------------------ */

function exists(file) {
  try {
    return Boolean(file) && fs.existsSync(file);
  } catch {
    return false;
  }
}

/** winget cài ffmpeg vào Packages, không phải vào PATH của tiến trình đang chạy. */
function wingetFfmpeg(name) {
  if (!IS_WIN) return null;
  const local = process.env.LOCALAPPDATA;
  if (!local) return null;

  const direct = path.join(local, 'Microsoft', 'WinGet', 'Links', `${name}.exe`);
  if (exists(direct)) return direct;

  const packages = path.join(local, 'Microsoft', 'WinGet', 'Packages');
  try {
    for (const pkg of fs.readdirSync(packages)) {
      if (!/^Gyan\.FFmpeg/i.test(pkg)) continue;
      const pkgDir = path.join(packages, pkg);
      for (const build of fs.readdirSync(pkgDir)) {
        const candidate = path.join(pkgDir, build, 'bin', `${name}.exe`);
        if (exists(candidate)) return candidate;
      }
    }
  } catch {
    /* chưa cài bằng winget */
  }
  return null;
}

function resolveBinary(envValue, name) {
  if (envValue && exists(envValue)) return envValue;
  return wingetFfmpeg(name) || name;
}

function resolvePython() {
  const candidates = IS_WIN
    ? [path.join(ROOT, '.venv', 'Scripts', 'python.exe'), path.join(ROOT, '.venv', 'Scripts', 'python3.exe')]
    : [path.join(ROOT, '.venv', 'bin', 'python3'), path.join(ROOT, '.venv', 'bin', 'python')];

  for (const candidate of candidates) {
    if (exists(candidate)) return candidate;
  }
  return process.env.SUBS_PYTHON || null;
}

export function toolPaths() {
  return {
    ffmpeg: resolveBinary(process.env.FFMPEG, 'ffmpeg'),
    ffprobe: resolveBinary(process.env.FFPROBE, 'ffprobe'),
    python: resolvePython(),
    script: ASR_SCRIPT,
    models: MODELS_DIR,
  };
}

export function toolsReady() {
  const tools = toolPaths();
  const missing = [];
  if (!tools.python) missing.push('python (.venv)');
  if (!exists(tools.script)) missing.push('scripts/asr.py');
  if (!exists(tools.ffmpeg) && !whichOnPath('ffmpeg')) missing.push('ffmpeg');
  return { ready: missing.length === 0, missing, tools };
}

function whichOnPath(name) {
  const dirs = String(process.env.PATH || '').split(path.delimiter);
  return dirs.some((dir) => dir && exists(path.join(dir, IS_WIN ? `${name}.exe` : name)));
}

/* ------------------------------------------------------------------ */
/* Thời lượng playlist                                                 */
/* ------------------------------------------------------------------ */

const MANIFEST_LIMIT = 4 * 1024 * 1024;

async function fetchText(url, referer) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const res = await fetch(url, {
      headers: {
        'user-agent': UA,
        referer: referer || undefined,
        accept: '*/*',
        'accept-language': 'vi-VN,vi;q=0.9',
      },
      redirect: 'follow',
      signal: controller.signal,
    });
    if (!res.ok) return null;
    return (await res.text()).slice(0, MANIFEST_LIMIT);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function sumExtinf(text) {
  let total = 0;
  for (const line of String(text || '').split('\n')) {
    if (!line.startsWith('#EXTINF:')) continue;
    const value = Number.parseFloat(line.slice(8));
    if (Number.isFinite(value)) total += value;
  }
  return total;
}

/** Tổng EXTINF của variant cao nhất; null nếu không đọc được. */
export async function hlsDuration(streamUrl, referer) {
  const master = await fetchText(streamUrl, referer);
  if (!master) return null;

  if (!master.includes('#EXT-X-STREAM-INF')) {
    const seconds = sumExtinf(master);
    return seconds > 0 ? seconds : null;
  }

  let bestUrl = null;
  let bestHeight = -1;
  const lines = master.split('\n');

  for (let i = 0; i < lines.length; i += 1) {
    if (!lines[i].startsWith('#EXT-X-STREAM-INF')) continue;
    const height = Number(lines[i].match(/RESOLUTION=\d+x(\d+)/i)?.[1] || 0);
    const next = lines.slice(i + 1).find((l) => l.trim() && !l.startsWith('#'));
    if (!next) continue;
    if (height >= bestHeight) {
      bestHeight = height;
      bestUrl = next.trim();
    }
  }

  if (!bestUrl) return null;
  const variantUrl = new URL(bestUrl, streamUrl).href;
  const variant = await fetchText(variantUrl, referer);
  if (!variant) return null;

  const seconds = sumExtinf(variant);
  return seconds > 0 ? seconds : null;
}

/* ------------------------------------------------------------------ */
/* Bước 1 — lấy tiếng                                                   */
/* ------------------------------------------------------------------ */

/**
 * @param {{input:string, referer?:string, cookie?:string, out:string, duration?:number|null,
 *          onProgress?:(percent:number, seconds:number)=>void}} options
 *
 * `input` thường là URL proxy nội bộ chứ không phải URL CDN: ffmpeg 9.1 dùng
 * OpenSSL với bộ cipher riêng, và CDN phim chặn đúng dấu vân tay đó (curl cũng
 * bị 404). Đi qua proxy của chính server thì request mang TLS của node và CDN
 * trả bình thường.
 */
export async function extractAudio({ input, referer, cookie, out, duration, onProgress }) {
  const tools = toolPaths();
  if (!tools.ffmpeg) throw new SubsError('Chưa có ffmpeg — chạy npm run subs:setup');
  if (!input) throw new SubsError('Thiếu luồng phát để lấy tiếng');

  await fsp.mkdir(path.dirname(out), { recursive: true });

  const args = [
    '-hide_banner',
    '-nostdin',
    '-loglevel',
    'error',
    '-progress',
    'pipe:1',
    '-rw_timeout',
    '30000000',
    '-user_agent',
    UA,
  ];

  const headerLines = [];
  if (referer) headerLines.push(`Referer: ${referer}`);
  if (cookie) headerLines.push(`Cookie: ${cookie}`);
  if (headerLines.length) args.push('-headers', `${headerLines.join('\r\n')}\r\n`);

  args.push(
    '-i',
    input,
    '-vn',
    '-ac',
    '1',
    '-ar',
    '16000',
    '-c:a',
    'pcm_s16le',
    '-y',
    out
  );

  await runProcess(tools.ffmpeg, args, {
    timeoutMs: 40 * 60_000,
    onLine: (line) => {
      if (!line.startsWith('out_time_ms=')) return;
      const micros = Number(line.slice('out_time_ms='.length));
      if (!Number.isFinite(micros) || micros < 0) return;
      const seconds = micros / 1_000_000;
      if (!onProgress) return;
      if (duration && duration > 0) {
        onProgress(Math.min(99, (seconds / duration) * 100), seconds);
      } else {
        onProgress(-1, seconds);
      }
    },
  });

  const stat = await fsp.stat(out).catch(() => null);
  if (!stat || stat.size < 2048) {
    throw new SubsError('Luồng phim không trả về tiếng — nguồn có thể chặn máy chủ');
  }
  return stat.size;
}

/** Thời lượng thật của file wav vừa tải. */
export async function probeDuration(file) {
  const tools = toolPaths();
  const result = await runProcess(
    tools.ffprobe,
    ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file],
    { timeoutMs: 30_000 }
  ).catch(() => null);

  const seconds = Number.parseFloat(String(result?.stdout || '').trim());
  return Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
}

/* ------------------------------------------------------------------ */
/* Bước 2 — nghe                                                        */
/* ------------------------------------------------------------------ */

/**
 * @param {{wav:string, out:string, duration:number, model?:string,
 *          onProgress?:(percent:number)=>void, onStage?:(text:string)=>void}} options
 */
export async function transcribe({ wav, out, duration, model, onProgress, onStage }) {
  const tools = toolPaths();
  if (!tools.python) {
    throw new SubsError('Chưa cài bộ nghe — chạy npm run subs:setup');
  }

  const args = [
    tools.script,
    '--audio',
    wav,
    '--out',
    out,
    '--duration',
    String(Math.max(0, Math.round(duration || 0))),
    '--model',
    model || process.env.SUBS_MODEL || 'small',
    '--models',
    MODELS_DIR,
  ];

  let meta = null;

  await runProcess(tools.python, args, {
    timeoutMs: 120 * 60_000,
    onLine: (line) => {
      if (line.startsWith('PROGRESS ')) {
        const percent = Number.parseFloat(line.slice(9));
        if (Number.isFinite(percent) && onProgress) onProgress(percent);
        return;
      }
      if (line.startsWith('STAGE ') && onStage) {
        onStage(line.slice(6));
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

  const raw = await fsp.readFile(out, 'utf8');
  const payload = JSON.parse(raw);
  if (!Array.isArray(payload?.cues) || !payload.cues.length) {
    throw new SubsError('Không nghe ra lời thoại — phim có thể chỉ có nhạc và tiếng động');
  }
  return { ...payload, meta };
}

export function tempPaths(jobId) {
  return {
    wav: path.join(TMP_DIR, `${jobId}.wav`),
    json: path.join(TMP_DIR, `${jobId}.json`),
  };
}

export async function ensureDirs() {
  await fsp.mkdir(TMP_DIR, { recursive: true });
  await fsp.mkdir(MODELS_DIR, { recursive: true });
  await fsp.mkdir(path.join(ROOT, 'subs'), { recursive: true });
}

export function cpuHint() {
  return Math.max(1, Math.floor(os.cpus().length / 2));
}
