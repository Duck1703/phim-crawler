// Kho phụ đề đã dựng: một file JSON cho mỗi lần xem.
//
// Khoá là URL trang xem (mỗi tập một URL), nên cùng một tập mở lại bao nhiêu
// lần cũng dùng đúng một file. Nội dung nằm trên đĩa chứ không trong RAM: bộ
// nghe chạy vài phút mỗi tập, mất điện giữa chừng thì lần sau vẫn còn.

import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const SUBS_DIR = path.resolve(__dirname, '../../subs');

const MAX_CUES = 40000;
const MAX_TEXT = 600;

/** Bỏ mảnh vụn của URL: hoa thường ở host, dấu / cuối, thứ tự query. */
export function normalizeUrl(raw) {
  try {
    const url = new URL(String(raw || '').trim());
    url.hash = '';
    url.hostname = url.hostname.toLowerCase();
    url.pathname = url.pathname.replace(/\/+$/, '') || '/';
    url.searchParams.sort();
    return url.href;
  } catch {
    return String(raw || '').trim();
  }
}

export function keyFor(pageUrl) {
  return crypto.createHash('sha1').update(normalizeUrl(pageUrl)).digest('hex').slice(0, 20);
}

export function fileFor(key) {
  return path.join(SUBS_DIR, `${key}.json`);
}

function sanitize(payload) {
  const cues = Array.isArray(payload?.cues) ? payload.cues : [];
  const clean = [];

  for (const cue of cues.slice(0, MAX_CUES)) {
    const start = Number(cue?.s);
    const end = Number(cue?.e);
    const text = String(cue?.t ?? '').trim().slice(0, MAX_TEXT);
    if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
    if (end <= start || !text) continue;
    clean.push({ s: Math.max(0, Math.round(start * 1000) / 1000), e: Math.round(end * 1000) / 1000, t: text });
  }

  clean.sort((a, b) => a.s - b.s);
  return collapseRepeats(clean);
}

/**
 * Whisper hay kẹt vòng lặp trên đoạn nhạc hoặc tiếng động: cùng một câu lặp
 * hàng chục lần, mỗi lần một cue riêng. Người xem thấy chữ nhấp nháy vô nghĩa.
 *
 * Hai luật: cue sát nhau cùng chữ thì nối thành một; cùng một câu quá hai lần
 * trong 90 giây thì bỏ các lần sau. Câu thoại thật hiếm khi lặp quá vậy.
 */
function collapseRepeats(cues, maxRepeat = 2, windowSeconds = 90) {
  const out = [];

  for (const cue of cues) {
    const prev = out[out.length - 1];
    if (prev && prev.t === cue.t && cue.s - prev.e <= 1) {
      prev.e = Math.max(prev.e, cue.e);
      continue;
    }

    let seen = 0;
    for (let i = out.length - 1; i >= 0 && cue.s - out[i].s <= windowSeconds; i -= 1) {
      if (out[i].t === cue.t) seen += 1;
    }
    if (seen >= maxRepeat) continue;

    out.push({ ...cue });
  }

  return out;
}

export async function readSubs(pageUrl) {
  const key = keyFor(pageUrl);
  try {
    const raw = await fs.readFile(fileFor(key), 'utf8');
    const data = JSON.parse(raw);
    if (!Array.isArray(data?.cues) || !data.cues.length) return null;
    return { key, ...data, cues: sanitize(data) };
  } catch {
    return null;
  }
}

export async function writeSubs(pageUrl, payload) {
  const key = keyFor(pageUrl);
  const cues = sanitize(payload);
  if (!cues.length) throw new Error('Phụ đề rỗng');

  const record = {
    v: 1,
    key,
    url: normalizeUrl(pageUrl),
    title: String(payload?.title || '').slice(0, 200),
    lang: String(payload?.lang || 'vi'),
    source: String(payload?.source || 'unknown'),
    model: payload?.model ? String(payload.model) : undefined,
    duration: Number(payload?.duration) || 0,
    createdAt: Date.now(),
    cues,
  };

  await fs.mkdir(SUBS_DIR, { recursive: true });
  const file = fileFor(key);
  const tmp = `${file}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(record), 'utf8');
  await fs.rename(tmp, file);

  return { key, file, count: cues.length };
}

export async function hasSubs(pageUrl) {
  try {
    const stat = await fs.stat(fileFor(keyFor(pageUrl)));
    return stat.size > 64;
  } catch {
    return false;
  }
}

/** Đếm nhanh để trang chủ / health biết kho có gì. */
export async function subsCount() {
  try {
    const files = await fs.readdir(SUBS_DIR);
    return files.filter((f) => f.endsWith('.json')).length;
  } catch {
    return 0;
  }
}
