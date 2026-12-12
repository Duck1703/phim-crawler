// Cài bộ dựng phụ đề một lần: ffmpeg + venv Python + faster-whisper.
//
//   npm run subs:setup
//
// Chạy lại nhiều lần không sao: bước nào có rồi thì bỏ qua. Trên Windows cần
// Python 3.10+ trong PATH; ffmpeg cài bằng winget, script tự dò lại sau khi cài.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { MODELS_DIR, TMP_DIR, toolPaths, toolsReady } from '../lib/subs/whisper.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const IS_WIN = process.platform === 'win32';
const VENV = path.join(ROOT, '.venv');

function run(file, args, { allowFail = false } = {}) {
  const result = spawnSync(file, args, { stdio: 'inherit', cwd: ROOT, windowsHide: true });
  if (result.error) {
    if (allowFail) return false;
    console.error(`không chạy được ${file}: ${result.error.message}`);
    process.exit(1);
  }
  if (result.status !== 0 && !allowFail) process.exit(result.status || 1);
  return result.status === 0;
}

function step(text) {
  console.log(`\n== ${text}`);
}

/* ------------------------------------------------------------------ */
/* 1. ffmpeg                                                           */
/* ------------------------------------------------------------------ */

step('ffmpeg');
const tools = toolPaths();
if (fs.existsSync(tools.ffmpeg) || whichOnPath('ffmpeg')) {
  console.log(`có rồi: ${tools.ffmpeg}`);
} else if (IS_WIN) {
  console.log('chưa có — cài bằng winget (Gyan.FFmpeg)…');
  run('winget', [
    'install',
    '--id',
    'Gyan.FFmpeg',
    '--accept-source-agreements',
    '--accept-package-agreements',
    '--silent',
  ], { allowFail: true });
} else {
  console.log('chưa có — cài bằng trình quản lý gói của hệ thống: apt install ffmpeg / brew install ffmpeg');
}

function whichOnPath(name) {
  const exe = IS_WIN ? `${name}.exe` : name;
  return String(process.env.PATH || '')
    .split(path.delimiter)
    .some((dir) => dir && fs.existsSync(path.join(dir, exe)));
}

/* ------------------------------------------------------------------ */
/* 2. venv Python                                                      */
/* ------------------------------------------------------------------ */

step('Python venv');
const venvPython = IS_WIN
  ? path.join(VENV, 'Scripts', 'python.exe')
  : path.join(VENV, 'bin', 'python3');

if (fs.existsSync(venvPython)) {
  console.log(`có rồi: ${venvPython}`);
} else {
  const base = IS_WIN ? 'python' : 'python3';
  console.log(`tạo ${path.relative(ROOT, VENV)}…`);
  run(base, ['-m', 'venv', VENV]);
}

/* ------------------------------------------------------------------ */
/* 3. faster-whisper                                                   */
/* ------------------------------------------------------------------ */

step('faster-whisper');
const pipCheck = spawnSync(venvPython, ['-c', 'import faster_whisper, sys; print(faster_whisper.__version__)'], {
  encoding: 'utf8',
  windowsHide: true,
});
const version = String(pipCheck.stdout || '').trim();

if (pipCheck.status === 0 && version) {
  console.log(`có rồi: faster-whisper ${version}`);
} else {
  console.log('cài faster-whisper (tải vài chục MB)…');
  run(venvPython, ['-m', 'pip', 'install', '--upgrade', 'pip']);
  // huggingface_hub 2.x đổi chữ ký hàm tải model và faster-whisper 1.2 chưa
  // theo kịp, nên ghim lại nhánh 0.x.
  run(venvPython, ['-m', 'pip', 'install', 'faster-whisper==1.2.1', 'huggingface_hub<1']);
}

/* ------------------------------------------------------------------ */
/* 4. easyocr — bộ đọc chữ burn trong hình                             */
/* ------------------------------------------------------------------ */

step('easyocr');
const easyCheck = spawnSync(venvPython, ['-c', 'import easyocr, torch; print(easyocr.__version__)'], {
  encoding: 'utf8',
  windowsHide: true,
});
const easyVersion = String(easyCheck.stdout || '').trim();

if (easyCheck.status === 0 && easyVersion) {
  console.log(`có rồi: easyocr ${easyVersion}`);
} else {
  console.log('cài easyocr + torch bản CPU (tải khoảng 200 MB)…');
  run(venvPython, [
    '-m', 'pip', 'install',
    '--index-url', 'https://download.pytorch.org/whl/cpu',
    '--extra-index-url', 'https://pypi.org/simple',
    'torch',
  ]);
  run(venvPython, ['-m', 'pip', 'install', 'easyocr']);
}

// Model tiếng Việt tải ở lần đọc đầu tiên (~15 MB). Gọi thử để tải sẵn, lỗi
// mạng ở bước này không chặn phần còn lại.
const warm = spawnSync(
  venvPython,
  ['-c', 'import easyocr; easyocr.Reader(["vi"], gpu=False, verbose=False); print("model vi sẵn sàng")'],
  { encoding: 'utf8', windowsHide: true, cwd: ROOT }
);
console.log(String(warm.stdout || '').trim() || 'model sẽ tải ở lần đọc đầu tiên');

/* ------------------------------------------------------------------ */
/* 5. Thư mục                                                          */
/* ------------------------------------------------------------------ */

step('thư mục');
for (const dir of [TMP_DIR, MODELS_DIR, path.join(ROOT, 'subs')]) {
  fs.mkdirSync(dir, { recursive: true });
  console.log(path.relative(ROOT, dir));
}

/* ------------------------------------------------------------------ */
/* 6. Kết luận                                                         */
/* ------------------------------------------------------------------ */

step('kiểm tra');
const ready = toolsReady();
if (ready.ready) {
  console.log('xong. Bộ dựng phụ đề chạy được.');
  console.log('Đường chính: đọc chữ burn sẵn trong hình (nhanh, đúng câu gốc).');
  console.log('Đường dự phòng: nghe tiếng bằng whisper small (~480 MB, tải ở lần đầu).');
  console.log('Đổi model nghe: SUBS_MODEL=medium npm start (chậm hơn, chữ sát hơn).');
} else {
  console.log(`còn thiếu: ${ready.missing.join(', ')}`);
  process.exit(1);
}
