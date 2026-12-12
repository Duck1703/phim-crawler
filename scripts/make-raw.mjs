// Dựng một playlist "nguyên bản" phục vụ từ chính origin này, với mọi segment
// trỏ qua /api/proxy. Dùng để soi nội dung block quảng cáo mà không bị cắt.
//
//   node scripts/make-raw.mjs debug/playlist-xxx.m3u8 <baseUrl> <referer>

import fs from 'node:fs/promises';

const [file, baseUrl, referer] = process.argv.slice(2);
if (!file || !baseUrl) {
  console.log('cần: <file> <baseUrl> [referer]');
  process.exit(1);
}

const text = await fs.readFile(file, 'utf8');
const base = new URL(baseUrl);

const proxify = (uri) => {
  const raw = uri.trim();
  if (!raw || /^(data|blob):/i.test(raw)) return uri;
  let abs;
  try {
    abs = new URL(raw, base).href;
  } catch {
    return uri;
  }
  const p = new URLSearchParams({ url: abs });
  if (referer) p.set('referer', referer);
  return `/api/proxy?${p.toString()}`;
};

const out = text
  .split(/\r?\n/)
  .map((line) => {
    const t = line.trim();
    if (!t) return line;
    if (t.startsWith('#')) return line.replace(/URI="([^"]+)"/g, (_m, u) => `URI="${proxify(u)}"`);
    return proxify(line);
  })
  .join('\n');

await fs.writeFile('public/_raw.m3u8', out, 'utf8');
const segs = out.split('\n').filter((l) => l.trim() && !l.startsWith('#')).length;
console.log('ghi public/_raw.m3u8 ·', segs, 'segment ·', out.length, 'byte');
