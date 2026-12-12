// Kiểm tra nhanh chuỗi dựng phụ đề mà không phải nghe cả phim:
//   node scripts/test-subs-chain.mjs <watchUrl> [seconds]
//
// 1. hỏi server luồng HLS đang dùng cho trang xem đó
// 2. ffmpeg lấy `seconds` giây tiếng
// 3. asr.py nghe phần tiếng đó
// In ra vài cue đầu để thấy mốc thời gian và chữ có khớp nhau.

import { spawn } from 'node:child_process';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { UA } from '../lib/crawler.js';
import { toolPaths } from '../lib/subs/whisper.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE = process.env.BASE || 'http://127.0.0.1:4600';
const KEY = process.env.KEY;
if (!KEY) throw new Error('Set KEY before running this test.');

const watchUrl = process.argv[2];
const seconds = Number(process.argv[3] || 180);

if (!watchUrl) {
  console.error('dùng: node scripts/test-subs-chain.mjs <watchUrl> [seconds]');
  process.exit(2);
}

const login = await fetch(`${BASE}/api/login`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ key: KEY }),
});
if (!login.ok) throw new Error(`login ${login.status}`);
const cookie = (login.headers.getSetCookie?.() || [login.headers.get('set-cookie')])
  .filter(Boolean)
  .map((c) => c.split(';')[0])
  .join('; ');
console.log('cookie ok');

const bestRes = await fetch(`${BASE}/api/best`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', cookie },
  body: JSON.stringify({ url: watchUrl }),
});
const best = await bestRes.json();
if (!best.ok) throw new Error(`best: ${best.error}`);
console.log('stream', best.best.kind, best.best.quality, best.best.url.slice(0, 90));

const tools = toolPaths();
const wav = path.join(ROOT, 'tmp', 'chain-test.wav');
const out = path.join(ROOT, 'tmp', 'chain-test.json');
await fsp.mkdir(path.join(ROOT, 'tmp'), { recursive: true });

// CDN lọc TLS của ffmpeg; đi qua proxy của server thì mới lấy được tiếng.
const proxyUrl = `${BASE}/api/proxy?${new URLSearchParams({
  url: best.best.url,
  referer: best.referer || watchUrl,
}).toString()}`;

const args = [
  '-hide_banner',
  '-nostdin',
  '-loglevel',
  'error',
  '-headers',
  `Cookie: ${cookie}\r\n`,
  '-i',
  proxyUrl,
  '-t',
  String(seconds),
  '-vn',
  '-ac',
  '1',
  '-ar',
  '16000',
  '-c:a',
  'pcm_s16le',
  '-y',
  wav,
];

console.log('ffmpeg lấy', seconds, 'giây tiếng…');
await run(tools.ffmpeg, args);
const stat = await fsp.stat(wav);
console.log('wav', Math.round(stat.size / 1024), 'kB');

console.log('asr.py nghe…');
await run(
  tools.python,
  [
    path.join(ROOT, 'scripts', 'asr.py'),
    '--audio',
    wav,
    '--out',
    out,
    '--duration',
    String(seconds),
    '--model',
    process.env.SUBS_MODEL || 'small',
    '--models',
    path.join(ROOT, 'models', 'whisper'),
  ],
  (line) => {
    if (line.startsWith('PROGRESS')) return;
    console.log('  asr:', line);
  }
);

const payload = JSON.parse(await fsp.readFile(out, 'utf8'));
console.log(`\n${payload.cues.length} cue · ${payload.duration}s`);
for (const cue of payload.cues.slice(0, 12)) {
  console.log(`${cue.s.toFixed(2)} → ${cue.e.toFixed(2)}  ${cue.t}`);
}

function run(file, argv, onLine) {
  return new Promise((resolve, reject) => {
    const child = spawn(file, argv, { cwd: ROOT, windowsHide: true });
    let buf = '';
    child.stdout.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      const lines = buf.split('\n');
      buf = lines.pop() || '';
      for (const line of lines) if (onLine) onLine(line.trim());
    });
    child.stderr.on('data', (chunk) => process.stderr.write(chunk));
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`${path.basename(file)} thoát ${code}`))));
  });
}
