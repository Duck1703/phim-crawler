// Triển khai lên Vercel bằng một lệnh.
//
//   $env:VERCEL_TOKEN = "..."      # token phải tạo được project
//   npm run deploy
//
// Script làm bốn việc, theo thứ tự, và dừng ngay khi một việc hỏng:
//   1. kiểm tra token có quyền tạo project chưa
//   2. tạo project `phim-crawler` nếu chưa có
//   3. đẩy PC_SECRET và PC_KEYS từ auth/ lên Environment Variables
//   4. gọi Vercel CLI deploy production
//
// auth/ không bao giờ được upload — .vercelignore đã chặn. Khoá đi lên cloud
// dưới dạng biến môi trường, không nằm trong bundle.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PROJECT = process.env.VERCEL_PROJECT || 'phim-crawler';
const TOKEN = String(process.env.VERCEL_TOKEN || '').trim();
const TEAM = String(process.env.VERCEL_TEAM || '').trim();
const API = 'https://api.vercel.com';

if (!TOKEN) {
  console.error('thiếu VERCEL_TOKEN');
  process.exit(1);
}

const authDir = path.join(ROOT, 'auth');
const secretFile = path.join(authDir, 'secret');
const keysFile = path.join(authDir, 'keys.json');

if (!fs.existsSync(secretFile) || !fs.existsSync(keysFile)) {
  console.error('thiếu auth/secret hoặc auth/keys.json — chạy server một lần trước');
  process.exit(1);
}

const PC_SECRET = fs.readFileSync(secretFile, 'utf8').trim();
const PC_KEYS = fs.readFileSync(keysFile, 'utf8').trim();

if (!/^[0-9a-f]{64}$/i.test(PC_SECRET)) {
  console.error('auth/secret không phải 64 ký tự hex');
  process.exit(1);
}
if (!PC_KEYS.includes('"keys"')) {
  console.error('auth/keys.json không đúng định dạng');
  process.exit(1);
}

function url(pathname) {
  const u = new URL(API + pathname);
  if (TEAM) u.searchParams.set('teamId', TEAM);
  return u.href;
}

async function call(method, pathname, body) {
  const res = await fetch(url(pathname), {
    method,
    headers: {
      authorization: `Bearer ${TOKEN}`,
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    /* non-JSON error page */
  }
  return { status: res.status, data, text };
}

/* 1 ── token còn sống không --------------------------------------------- */

const who = await call('GET', '/v2/user');
if (who.status === 401 || who.status === 403) {
  console.error(`token bị từ chối (${who.status}): ${who.data?.error?.message || who.text.slice(0, 120)}`);
  process.exit(1);
}

/* 2 ── project ---------------------------------------------------------- */

let projectId = null;
const list = await call('GET', '/v9/projects?limit=100');
if (list.status === 200) {
  const found = (list.data?.projects || []).find((p) => p.name === PROJECT);
  if (found) {
    projectId = found.id;
    console.log(`project   ${PROJECT} (đã có)`);
  }
}

// Token có thể chỉ thuộc một tài khoản khác: khi đó `/v9/projects` trả về danh
// sách của tài khoản đó, project không có trong list, và lần tạo project nào
// cũng 403. Nói đúng chuyện đó thay vì đoán "token bị giới hạn quyền".
if (!projectId && TEAM) {
  const team = await call('GET', `/v2/teams/${TEAM}`);
  if (team.status === 403 || team.status === 404) {
    const seen = list.status === 200 ? (list.data?.projects || []).map((p) => p.name) : [];
    console.error(`token không thấy team ${TEAM} (HTTP ${team.status})`);
    if (seen.length) console.error(`token đang thấy project: ${seen.join(', ')}`);
    console.error('cần token của một tài khoản trong team đó, scope = team ' + TEAM);
    console.error('tạo ở https://vercel.com/account/tokens');
    process.exit(1);
  }
}

if (!projectId) {
  const created = await call('POST', '/v11/projects', { name: PROJECT, framework: null });
  if (created.status >= 400) {
    const msg = created.data?.error?.message || created.text.slice(0, 160);
    console.error(`không tạo được project (${created.status}): ${msg}`);
    console.error('token này không có quyền tạo project — dùng token "Full Account" của tài khoản sở hữu project');
    console.error('tạo ở https://vercel.com/account/tokens');
    process.exit(1);
  }
  projectId = created.data.id;
  console.log(`project   ${PROJECT} (vừa tạo)`);
}

/* 3 ── biến môi trường -------------------------------------------------- */

const envs = [
  ['PC_SECRET', PC_SECRET],
  ['PC_KEYS', PC_KEYS],
  ['TRUST_PROXY', '1'],
];

for (const [key, value] of envs) {
  const res = await call('POST', `/v10/projects/${projectId}/env?upsert=true`, {
    key,
    value,
    type: 'encrypted',
    target: ['production', 'preview', 'development'],
  });
  if (res.status >= 400) {
    console.error(`env ${key} lỗi (${res.status}): ${res.data?.error?.message || res.text.slice(0, 160)}`);
    process.exit(1);
  }
  console.log(`env       ${key} ✓ (${value.length} ký tự)`);
}

/* 4 ── deploy ----------------------------------------------------------- */

console.log('deploy    đang upload…');

const args = ['--yes', 'vercel@latest', 'deploy', '--prod', '--yes', '--token', TOKEN];
if (TEAM) args.push('--scope', TEAM);

const isWin = process.platform === 'win32';

const child = spawn(isWin ? 'npx.cmd' : 'npx', args, {
  cwd: ROOT,
  stdio: 'inherit',
  shell: isWin, // .cmd shims cannot be spawned directly on Windows
  env: { ...process.env, VERCEL_TOKEN: TOKEN },
});

child.on('exit', (code) => process.exit(code ?? 1));
