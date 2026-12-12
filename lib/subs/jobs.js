// Hàng đợi dựng phụ đề. Một job một lúc: máy nhà chỉ có một CPU, chạy hai
// bộ đọc song song thì cả hai cùng chậm và cùng nóng.
//
// Hai đường, thử theo thứ tự:
//   1. Đọc chữ burn sẵn trong hình (scripts/ocr.py) — đúng câu gốc, đúng mốc.
//   2. Nghe tiếng (scripts/asr.py) — cho phim thuyết minh không burn chữ.
//
// Trạng thái sống trong RAM (job đang chạy), kết quả nằm trên đĩa (subs/*.json).
// Server khởi động lại giữa chừng thì job mất, file đã xong vẫn còn.

import crypto from 'node:crypto';
import fsp from 'node:fs/promises';

import { writeSubs, normalizeUrl } from './store.js';
import { ocrReady, readBurnedSubs } from './ocr.js';
import {
  SubsError,
  ensureDirs,
  extractAudio,
  hlsDuration,
  probeDuration,
  tempPaths,
  toolsReady,
  transcribe,
} from './whisper.js';

const MAX_JOBS = 60;
const jobs = new Map();
const queue = [];
let running = false;

function snapshot(job) {
  return {
    id: job.id,
    url: job.pageUrl,
    title: job.title,
    status: job.status,
    stage: job.stage,
    progress: Math.round(job.progress * 10) / 10,
    cues: job.cues || 0,
    duration: Math.round(job.duration || 0),
    note: job.note || '',
    error: job.error || '',
    startedAt: job.startedAt || 0,
    finishedAt: job.finishedAt || 0,
  };
}

function trimJobs() {
  if (jobs.size <= MAX_JOBS) return;
  const finished = [...jobs.values()]
    .filter((job) => job.status === 'done' || job.status === 'error')
    .sort((a, b) => (a.finishedAt || 0) - (b.finishedAt || 0));

  for (const job of finished) {
    if (jobs.size <= MAX_JOBS) break;
    jobs.delete(job.id);
  }
}

export function activeJobFor(pageUrl) {
  const key = normalizeUrl(pageUrl);
  for (const job of jobs.values()) {
    if (job.status !== 'queued' && job.status !== 'running') continue;
    if (normalizeUrl(job.pageUrl) === key) return snapshot(job);
  }
  return null;
}

export function jobState(id) {
  const job = jobs.get(String(id || ''));
  return job ? snapshot(job) : null;
}

export function queueState() {
  return {
    running: running ? 1 : 0,
    queued: queue.length,
    total: jobs.size,
  };
}

/**
 * @param {{pageUrl:string, title?:string, resolveStream:() => Promise<{streamUrl:string, referer?:string}>}} input
 */
export function startJob({ pageUrl, title, resolveStream }) {
  const existing = activeJobFor(pageUrl);
  if (existing) return existing;

  const ready = toolsReady();
  if (!ready.ready) {
    throw new SubsError(`Máy chủ chưa có bộ dựng phụ đề (thiếu ${ready.missing.join(', ')}) — chạy npm run subs:setup`);
  }

  const id = crypto.randomBytes(6).toString('hex');
  const job = {
    id,
    pageUrl,
    title: title || '',
    status: 'queued',
    stage: 'Đang chờ',
    progress: 0,
    cues: 0,
    duration: 0,
    note: '',
    error: '',
    resolveStream,
    createdAt: Date.now(),
  };

  jobs.set(id, job);
  queue.push(job);
  trimJobs();
  void drain();

  return snapshot(job);
}

async function drain() {
  if (running) return;
  const job = queue.shift();
  if (!job) return;

  running = true;
  try {
    await runJob(job);
  } catch (err) {
    job.status = 'error';
    job.stage = 'Lỗi';
    job.error = err instanceof SubsError ? err.message : err?.message || 'Lỗi không xác định';
    job.finishedAt = Date.now();
  } finally {
    running = false;
    if (queue.length) void drain();
  }
}

async function runJob(job) {
  await ensureDirs();

  job.status = 'running';
  job.stage = 'Chuẩn bị';
  job.progress = 1;
  job.startedAt = Date.now();

  const { streamUrl, referer, audioUrl, cookie } = await job.resolveStream();
  job.streamUrl = streamUrl;

  const declared = await hlsDuration(streamUrl, referer);
  if (declared) job.duration = declared;

  const paths = tempPaths(job.id);

  // Đường một: đọc chữ burn trong hình. Đúng câu gốc, đúng mốc, và nhanh hơn
  // nghe khoảng ba lần. Phim không burn phụ đề thì ocr.py tự dừng sớm.
  //
  // `audioUrl` chứ không phải `streamUrl`: CDN lọc dấu vân tay TLS của ffmpeg,
  // nên ffmpeg phải đi qua cửa sau của chính proxy này.
  const read = await readBurnedSubs({
    input: audioUrl || streamUrl,
    referer,
    cookie,
    out: paths.json,
    duration: declared || 0,
    onProgress: (percent) => {
      job.progress = 3 + Math.max(0, Math.min(74, percent * 0.74));
    },
    onStage: (stage) => {
      job.stage = stage || 'Đọc chữ trong hình';
    },
  });

  if (read.ok) {
    const stored = await writeSubs(job.pageUrl, {
      ...read.payload,
      title: job.title,
      source: 'ocr',
    });

    job.status = 'done';
    job.stage = 'Xong';
    job.progress = 100;
    job.cues = stored.count;
    job.duration = read.payload.duration || declared || 0;
    job.finishedAt = Date.now();
    await fsp.rm(paths.json, { force: true }).catch(() => {});
    return;
  }

  job.note = read.reason === 'no-burn' ? 'Hình không có phụ đề burn sẵn' : 'Đọc hình không ra lời';
  console.warn(`[subs ${job.id}] OCR bỏ qua (${read.reason})${read.error ? `: ${read.error}` : ''}`);
  await fsp.rm(paths.json, { force: true }).catch(() => {});

  // Đường hai: nghe tiếng. Chậm hơn nhưng phim thuyết minh không burn chữ thì
  // đây là đường duy nhất.
  job.stage = 'Tải tiếng';
  job.progress = 2;
  job.note = '';

  try {
    await extractAudio({
      input: audioUrl || streamUrl,
      referer,
      cookie,
      out: paths.wav,
      duration: declared,
      onProgress: (percent, seconds) => {
        if (percent >= 0) {
          job.progress = 2 + percent * 0.18;
        } else {
          job.progress = Math.min(19, 2 + seconds / 45);
        }
        job.note = `Đã lấy ${Math.max(0, Math.round(seconds / 60))} phút tiếng`;
      },
    });

    job.progress = 20;
    job.stage = 'Nghe tiếng';
    job.note = '';

    const duration = (await probeDuration(paths.wav)) || declared || 0;
    if (duration) job.duration = duration;

    const result = await transcribe({
      wav: paths.wav,
      out: paths.json,
      duration,
      onProgress: (percent) => {
        job.progress = 20 + Math.max(0, Math.min(78, percent * 0.78));
      },
      onStage: (stage) => {
        job.stage = stage || 'Nghe tiếng';
      },
    });

    const stored = await writeSubs(job.pageUrl, {
      ...result,
      title: job.title,
      source: 'whisper',
    });

    job.status = 'done';
    job.stage = 'Xong';
    job.progress = 100;
    job.cues = stored.count;
    job.duration = result.duration || duration || 0;
    job.finishedAt = Date.now();
  } finally {
    await fsp.rm(paths.wav, { force: true }).catch(() => {});
    await fsp.rm(paths.json, { force: true }).catch(() => {});
  }
}
