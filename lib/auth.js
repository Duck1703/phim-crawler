// Cổng vào của site: một key duy nhất (hoặc vài key có nhãn), session ký HMAC,
// rate-limit theo IP, và TOTP tuỳ chọn làm lớp thứ hai.
//
// Nguyên tắc:
//   - Key không bao giờ lưu dạng thô. Chỉ scrypt(salt, key) nằm trên đĩa.
//   - Session là stateless: `v1.<payload>.<hmac>` — không có bảng session để rò.
//   - So sánh luôn bằng timingSafeEqual.
//   - Sai 5 lần là khoá tạm; sai tiếp thì khoá dài hơn.
//
// File dữ liệu nằm ngoài `public/`, không có route nào phục vụ chúng:
//   auth/secret     khoá ký session (32 byte hex)
//   auth/keys.json  danh sách key đã hash
//   auth/totp.json  secret TOTP, chỉ tồn tại khi bật 2FA
//   auth/audit.log  log đăng nhập, mỗi dòng một JSON

import {
  createHmac,
  randomBytes,
  scrypt as scryptCb,
  timingSafeEqual,
} from 'node:crypto';
import { promisify } from 'node:util';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { verifyTotp } from './totp.js';

const scrypt = promisify(scryptCb);

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DIR = path.join(ROOT, 'auth');
const KEYS_FILE = path.join(DIR, 'keys.json');
const SECRET_FILE = path.join(DIR, 'secret');
const TOTP_FILE = path.join(DIR, 'totp.json');
const AUDIT_FILE = path.join(DIR, 'audit.log');

// Serverless filesystems are read-only, so the same state can arrive through
// the environment instead: PC_SECRET as 64 hex chars, PC_KEYS as the keys.json
// body. When both are set the disk is never touched.
const ENV_SECRET = String(process.env.PC_SECRET || '').trim();
const ENV_KEYS = String(process.env.PC_KEYS || '').trim();

function envKeys() {
  if (!ENV_KEYS) return null;
  try {
    const raw = JSON.parse(ENV_KEYS);
    if (Array.isArray(raw)) return raw;
    if (Array.isArray(raw?.keys)) return raw.keys;
    return null;
  } catch {
    console.warn('auth     PC_KEYS không phải JSON hợp lệ — bỏ qua');
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* Tham số                                                             */
/* ------------------------------------------------------------------ */

const SCRYPT = { N: 1 << 15, r: 8, p: 1, maxmem: 128 * (1 << 15) * 8 * 2 };
const SALT_BYTES = 16;
const KEY_BYTES = 19; // 152 bit → 31 ký tự base32, lấy 30
const KEY_CHARS = 30;
const COOKIE_PLAIN = 'pc_sess';
const COOKIE_SECURE = '__Host-pc_sess';

const SESSION_TTL_MS = Number(process.env.SESSION_TTL_HOURS || 12) * 3_600_000;
const PENDING_TTL_MS = 5 * 60_000;

const RATE_WINDOW_MS = 15 * 60_000;
const RATE_PRUNE_AT = 2000;

/* ------------------------------------------------------------------ */
/* Base32 Crockford — không có I, L, O, U nên không đọc nhầm           */
/* ------------------------------------------------------------------ */

const B32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

function encode32(buf) {
  let bits = 0;
  let value = 0;
  let out = '';

  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

/** Bỏ dấu gạch, viết hoa, và sửa các ký tự người ta hay đọc nhầm. */
export function normalizeKey(input) {
  return String(input || '')
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, '')
    .replace(/[IL]/g, '1')
    .replace(/O/g, '0')
    .replace(/U/g, 'V');
}

export function formatKey(plain) {
  return normalizeKey(plain).match(/.{1,6}/g)?.join('-') || '';
}

export function generateKey() {
  return formatKey(encode32(randomBytes(KEY_BYTES)).slice(0, KEY_CHARS));
}

/* ------------------------------------------------------------------ */
/* Hash                                                                */
/* ------------------------------------------------------------------ */

async function hashKey(plain, salt = randomBytes(SALT_BYTES)) {
  const derived = await scrypt(normalizeKey(plain), salt, 32, SCRYPT);
  return { salt: salt.toString('base64'), hash: derived.toString('base64') };
}

async function matches(plain, entry) {
  if (!entry?.salt || !entry?.hash) return false;
  const salt = Buffer.from(entry.salt, 'base64');
  const expected = Buffer.from(entry.hash, 'base64');
  const derived = await scrypt(normalizeKey(plain), salt, expected.length, SCRYPT);
  return derived.length === expected.length && timingSafeEqual(derived, expected);
}

/* ------------------------------------------------------------------ */
/* Trạng thái trên đĩa                                                 */
/* ------------------------------------------------------------------ */

let state = { secret: Buffer.alloc(0), keys: [], totp: null };
let lastCheck = 0;
let ready = false;

function readJsonSync(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function loadSync() {
  const keysRaw = readJsonSync(KEYS_FILE, { keys: [] });
  const totpRaw = readJsonSync(TOTP_FILE, null);

  state = {
    secret: state.secret,
    keys: envKeys() ?? (Array.isArray(keysRaw?.keys) ? keysRaw.keys : []),
    totp: totpRaw?.enabled ? totpRaw : null,
  };
}

/** Cho phép thêm/thu hồi key từ CLI mà không phải restart server. */
function refresh() {
  const now = Date.now();
  if (now - lastCheck < 1000) return;
  lastCheck = now;
  loadSync();
}

async function ensureSecret() {
  if (/^[0-9a-f]{64}$/i.test(ENV_SECRET)) return Buffer.from(ENV_SECRET, 'hex');

  try {
    const hex = (await fsp.readFile(SECRET_FILE, 'utf8')).trim();
    if (/^[0-9a-f]{64}$/i.test(hex)) return Buffer.from(hex, 'hex');
  } catch {
    /* first run */
  }

  const secret = randomBytes(32);
  try {
    await fsp.mkdir(DIR, { recursive: true });
    await fsp.writeFile(SECRET_FILE, secret.toString('hex'), { mode: 0o600 });
  } catch {
    // Read-only filesystem: sessions will not survive a cold start, but the
    // process still needs a key to sign them.
    console.warn('auth     không ghi được auth/secret — session sẽ mất khi khởi động lại');
  }
  return secret;
}

async function readKeys() {
  const fromEnv = envKeys();
  if (fromEnv) return fromEnv;

  try {
    const raw = JSON.parse(await fsp.readFile(KEYS_FILE, 'utf8'));
    return Array.isArray(raw?.keys) ? raw.keys : [];
  } catch {
    return [];
  }
}

async function writeKeys(keys) {
  if (ENV_KEYS) {
    throw new Error('PC_KEYS đang được đặt qua biến môi trường — sửa key trên dashboard, không ghi đĩa');
  }
  await fsp.mkdir(DIR, { recursive: true });
  await fsp.writeFile(KEYS_FILE, JSON.stringify({ version: 1, keys }, null, 2), {
    mode: 0o600,
  });
}

export async function addKey(label) {
  const plain = generateKey();
  const { salt, hash } = await hashKey(plain);
  const keys = await readKeys();

  const entry = {
    id: `k_${randomBytes(6).toString('hex')}`,
    label: String(label || 'không tên').slice(0, 60),
    salt,
    hash,
    createdAt: new Date().toISOString(),
    lastUsedAt: null,
    revoked: false,
  };

  keys.push(entry);
  await writeKeys(keys);
  loadSync();
  return { entry, plain };
}

export async function listKeys() {
  return readKeys();
}

export async function revokeKey(id) {
  const keys = await readKeys();
  const entry = keys.find((k) => k.id === id || k.label === id);
  if (!entry) return null;
  entry.revoked = true;
  entry.revokedAt = new Date().toISOString();
  await writeKeys(keys);
  loadSync();
  return entry;
}

async function touchKey(id) {
  const keys = await readKeys();
  const entry = keys.find((k) => k.id === id);
  if (!entry) return;
  entry.lastUsedAt = new Date().toISOString();
  await writeKeys(keys).catch(() => {});
}

/* ------------------------------------------------------------------ */
/* Session token                                                       */
/* ------------------------------------------------------------------ */

function b64u(input) {
  return Buffer.from(input).toString('base64url');
}

function hmac(secret, data) {
  return createHmac('sha256', secret).update(data).digest();
}

function issueSession(keyId, secret) {
  const exp = Date.now() + SESSION_TTL_MS;
  const payload = b64u(JSON.stringify({ k: keyId, e: exp, n: randomBytes(8).toString('hex') }));
  return `v1.${payload}.${b64u(hmac(secret, payload))}`;
}

function readSession(token, secret) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3 || parts[0] !== 'v1') return null;

  const [, payload, sig] = parts;
  const expected = hmac(secret, payload);
  const given = Buffer.from(sig, 'base64url');
  if (given.length !== expected.length) return null;
  if (!timingSafeEqual(given, expected)) return null;

  let body;
  try {
    body = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch {
    return null;
  }

  if (!body?.k || !body?.e || body.e < Date.now()) return null;
  return { keyId: body.k, expiresAt: body.e };
}

function issuePending(keyId, secret) {
  const exp = Date.now() + PENDING_TTL_MS;
  const payload = b64u(JSON.stringify({ p: keyId, e: exp }));
  return `p1.${payload}.${b64u(hmac(secret, payload))}`;
}

function readPending(token, secret) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3 || parts[0] !== 'p1') return null;

  const [, payload, sig] = parts;
  const expected = hmac(secret, payload);
  const given = Buffer.from(sig, 'base64url');
  if (given.length !== expected.length) return null;
  if (!timingSafeEqual(given, expected)) return null;

  let body;
  try {
    body = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (!body?.p || !body?.e || body.e < Date.now()) return null;
  return { keyId: body.p };
}

/* ------------------------------------------------------------------ */
/* Rate limit                                                          */
/* ------------------------------------------------------------------ */

const attempts = new Map();

function lockoutFor(count) {
  if (count >= 12) return 30 * 60_000;
  if (count >= 8) return 5 * 60_000;
  if (count >= 5) return 60_000;
  return 0;
}

export function checkRate(ip) {
  const now = Date.now();
  const rec = attempts.get(ip);
  if (!rec) return { blocked: false };

  if (rec.blockedUntil > now) {
    return { blocked: true, retryAfter: Math.ceil((rec.blockedUntil - now) / 1000) };
  }
  if (now - rec.first > RATE_WINDOW_MS) {
    attempts.delete(ip);
  }
  return { blocked: false };
}

function recordAttempt(ip, success) {
  const now = Date.now();
  if (success) {
    attempts.delete(ip);
    return;
  }

  let rec = attempts.get(ip);
  if (!rec || now - rec.first > RATE_WINDOW_MS) {
    rec = { count: 0, first: now, blockedUntil: 0 };
    attempts.set(ip, rec);
  }
  rec.count += 1;

  const delay = lockoutFor(rec.count);
  if (delay) rec.blockedUntil = now + delay;

  if (attempts.size > RATE_PRUNE_AT) {
    for (const [key, value] of attempts) {
      if (now - value.first > RATE_WINDOW_MS && value.blockedUntil < now) attempts.delete(key);
    }
  }
}

/* ------------------------------------------------------------------ */
/* Audit                                                               */
/* ------------------------------------------------------------------ */

function audit(event, detail) {
  const line = JSON.stringify({ at: new Date().toISOString(), event, ...detail });
  fsp.appendFile(AUDIT_FILE, `${line}\n`).catch(() => {});
}

export async function readAudit(limit = 50) {
  try {
    const text = await fsp.readFile(AUDIT_FILE, 'utf8');
    return text.trim().split('\n').slice(-limit).reverse();
  } catch {
    return [];
  }
}

/* ------------------------------------------------------------------ */
/* Khởi tạo                                                            */
/* ------------------------------------------------------------------ */

export async function initAuth() {
  try {
    await fsp.mkdir(DIR, { recursive: true });
  } catch {
    // Read-only filesystem (serverless). Everything comes from the environment.
  }
  state.secret = await ensureSecret();

  const keys = await readKeys();
  const active = keys.filter((k) => !k.revoked);

  if (!keys.length) {
    const { entry, plain } = await addKey('chủ máy');
    banner(plain, entry.id);
  } else {
    loadSync();
    if (!active.length) {
      console.warn('auth     KHÔNG còn key hoạt động — chạy: npm run key');
    } else {
      console.log(`auth     ${active.length} key đang hoạt động`);
    }
  }

  ready = true;
  return { keys: state.keys.length };
}

function banner(plain, id) {
  const line = '─'.repeat(58);
  console.log(`\n${line}`);
  console.log('  KHOÁ TRUY CẬP — chỉ hiện một lần, lưu ngay');
  console.log('');
  console.log(`    ${plain}`);
  console.log('');
  console.log(`  id: ${id}`);
  console.log('  Mất key này thì chạy: node scripts/auth.mjs add "tên mới"');
  console.log(`${line}\n`);
}

/* ------------------------------------------------------------------ */
/* Đăng nhập                                                           */
/* ------------------------------------------------------------------ */

function fail(error, status = 401, extra = {}) {
  return { ok: false, error, status, ...extra };
}

export async function loginAttempt({ key, code, pending, ip, ua }) {
  if (!ready) await initAuth();
  refresh();

  const now = Date.now();

  // Bước 2: đã qua bước key, đang trả lời thử thách TOTP.
  if (pending) {
    const claim = readPending(pending, state.secret);
    if (!claim) return fail('Phiên xác thực đã hết hạn, nhập lại key.');

    const entry = state.keys.find((k) => k.id === claim.keyId);
    if (!entry || entry.revoked) return fail('Key này không còn hiệu lực.');

    if (!state.totp) return fail('2FA chưa bật trên máy chủ này.');

    if (!verifyTotp(state.totp.secret, code)) {
      recordAttempt(ip, false);
      audit('totp-fail', { ip, ua, keyId: entry.id });
      return fail('Mã xác thực không đúng.');
    }

    recordAttempt(ip, true);
    audit('login-ok', { ip, ua, keyId: entry.id, label: entry.label, via: 'totp' });
    touchKey(entry.id);
    return {
      ok: true,
      token: issueSession(entry.id, state.secret),
      keyId: entry.id,
      label: entry.label,
      expiresAt: now + SESSION_TTL_MS,
    };
  }

  // Bước 1: so key.
  const plain = normalizeKey(key);
  if (plain.length < 20) {
    recordAttempt(ip, false);
    audit('login-fail', { ip, ua, reason: 'short' });
    return fail('Key không đúng.');
  }

  let matched = null;
  for (const entry of state.keys) {
    if (entry.revoked) continue;
    if (await matches(plain, entry)) {
      matched = entry;
      break;
    }
  }

  if (!matched) {
    recordAttempt(ip, false);
    audit('login-fail', { ip, ua, reason: 'no-match' });
    return fail('Key không đúng.');
  }

  if (state.totp) {
    audit('login-step1', { ip, ua, keyId: matched.id });
    return {
      ok: false,
      needCode: true,
      status: 200,
      pending: issuePending(matched.id, state.secret),
      error: '',
    };
  }

  recordAttempt(ip, true);
  audit('login-ok', { ip, ua, keyId: matched.id, label: matched.label, via: 'key' });
  touchKey(matched.id);

  return {
    ok: true,
    token: issueSession(matched.id, state.secret),
    keyId: matched.id,
    label: matched.label,
    expiresAt: now + SESSION_TTL_MS,
  };
}

/* ------------------------------------------------------------------ */
/* Đọc / ghi cookie                                                    */
/* ------------------------------------------------------------------ */

function readCookie(header, name) {
  if (!header) return '';
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() === name) {
      return part.slice(eq + 1).trim();
    }
  }
  return '';
}

export function verifyRequest(req) {
  if (!ready) return null;
  refresh();

  const token =
    readCookie(req.headers.cookie, COOKIE_SECURE) ||
    readCookie(req.headers.cookie, COOKIE_PLAIN);
  if (!token) return null;

  const session = readSession(token, state.secret);
  if (!session) return null;

  const entry = state.keys.find((k) => k.id === session.keyId);
  if (!entry || entry.revoked) return null;

  return { ...session, label: entry.label };
}

export function setSessionCookie(res, token, secure) {
  res.cookie(secure ? COOKIE_SECURE : COOKIE_PLAIN, token, {
    httpOnly: true,
    sameSite: 'strict',
    secure,
    path: '/',
    maxAge: SESSION_TTL_MS,
  });
}

export function clearSessionCookie(res) {
  for (const name of [COOKIE_SECURE, COOKIE_PLAIN]) {
    res.clearCookie(name, { httpOnly: true, sameSite: 'strict', path: '/' });
  }
}

/* ------------------------------------------------------------------ */
/* TOTP quản trị                                                       */
/* ------------------------------------------------------------------ */

export async function enableTotp(secret) {
  try {
    await fsp.mkdir(DIR, { recursive: true });
    await fsp.writeFile(
      TOTP_FILE,
      JSON.stringify({ enabled: true, secret, createdAt: new Date().toISOString() }, null, 2),
      { mode: 0o600 }
    );
  } catch {
    throw new Error('Hệ thống tệp chỉ đọc — 2FA phải bật cục bộ rồi chép sang môi trường');
  }
  loadSync();
}

export async function disableTotp() {
  try {
    await fsp.rm(TOTP_FILE, { force: true });
  } catch {
    throw new Error('Hệ thống tệp chỉ đọc — không tắt được 2FA từ đây');
  }
  loadSync();
}

export function totpStatus() {
  refresh();
  return state.totp ? { enabled: true, secret: state.totp.secret } : { enabled: false };
}

/** true khi request đến qua HTTPS — quyết định cờ Secure và tên cookie. */
export function isSecure(req) {
  if (req.secure) return true;
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
  return proto === 'https';
}
