// Xác nhận proxy cắt promo, giữ phim, và trả về dải banner cho player.
//
//   $env:TEST_KEY = "..."; node scripts/check-ads.mjs "harry potter"

import { searchAll } from '../lib/search.js';
import { searchableAdapters } from '../lib/adapters/index.js';
import { findAdBlocks } from '../lib/ads.js';

const base = process.env.BASE || 'http://localhost:4600';
const key = process.env.TEST_KEY;
const q = process.argv.slice(2).join(' ') || 'harry potter';

const login = await fetch(`${base}/api/login`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ key }),
});
const jar = (login.headers.getSetCookie?.() ?? [])[0]?.split(';')[0] ?? '';
if (!jar) {
  console.log('đăng nhập hỏng:', login.status, await login.text());
  process.exit(1);
}

const found = await searchAll(q, { adapters: searchableAdapters() });
const hit = found.items?.[0];
if (!hit) {
  console.log('không tìm thấy phim');
  process.exit(1);
}
console.log('phim:', hit.title || hit.name, '·', hit.url);

const bestRes = await fetch(`${base}/api/best`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', cookie: jar },
  body: JSON.stringify({ url: hit.url }),
});
const data = await bestRes.json();
const best = data.best;
console.log('stream:', best.kind, '·', best.quality, '·', best.label || '');
console.log('dải banner player nhận được:', data.masks?.length ?? 0);
for (const m of data.masks || []) {
  console.log(`   ${m.start.toFixed(1)}s → ${m.end.toFixed(1)}s (${m.duration.toFixed(1)}s)`);
}

const proxied = `${base}/api/proxy?url=${encodeURIComponent(best.url)}&referer=${encodeURIComponent(data.referer)}`;
const res = await fetch(proxied, { headers: { cookie: jar } });
const master = await res.text();
console.log('master qua proxy:', res.status, '· x-ads-cut:', res.headers.get('x-ads-cut') || '(không có)');

const lines = master.split('\n').map((l) => l.trim());
let variant = null;
for (let i = 0; i < lines.length; i++) {
  if (lines[i].startsWith('#EXT-X-STREAM-INF')) {
    const next = lines[i + 1];
    if (next && !next.startsWith('#')) variant = next;
  }
}
const mediaUrl = variant ? new URL(variant, base).href : proxied;

const mediaRes = await fetch(mediaUrl, { headers: { cookie: jar } });
const media = await mediaRes.text();
console.log('media qua proxy:', mediaRes.status, '· x-ads-cut:', mediaRes.headers.get('x-ads-cut') || '(không có)');

const left = findAdBlocks(media, base);
const segs = media.split('\n').filter((l) => l.trim() && !l.startsWith('#')).length;

console.log('segment còn lại:', segs);
console.log('block còn lại:', left.blocks.length, '· promo:', left.promos.length, '· banner:', left.banners.length);

const uris = media.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
let ok = 0;
for (const u of uris.slice(0, 3)) {
  const r = await fetch(new URL(u, base).href, { headers: { cookie: jar } });
  if (r.ok) ok += 1;
  await r.arrayBuffer().catch(() => {});
}
console.log('3 segment đầu trả 200:', `${ok}/3`);
