// Tìm link xem + endpoint API của 500phim từ HTML đã lưu.
//
//   node scripts/probe-500phim-6.mjs

import fs from 'node:fs';

const detail = fs.readFileSync('debug/500phim-detail.html', 'utf8');

console.log('=== mọi href chứa xem/tap ===');
const hrefs = [...new Set([...detail.matchAll(/href="([^"]+)"/g)].map((m) => m[1]))];
for (const h of hrefs.filter((h) => /xem|tap-|watch|phim\//.test(h)).slice(0, 24)) console.log('  ', h);

console.log('\n=== api.500phim.net quanh nó ===');
const idx = detail.indexOf('api.500phim.net');
console.log(idx >= 0 ? detail.slice(Math.max(0, idx - 500), idx + 500) : '—');

console.log('\n=== nút phát (play) ===');
for (const m of detail.matchAll(/<a[^>]*class="[^"]*(?:btn|play)[^"]*"[^>]*>/gi)) {
  console.log('  ', m[0].slice(0, 220));
}

console.log('\n=== json-ld movie ===');
for (const m of detail.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
  console.log(m[1].slice(0, 700));
}

console.log('\n=== biến window / __NEXT_DATA__ ===');
console.log('__NEXT_DATA__:', detail.includes('__NEXT_DATA__'));
console.log('self.__next_f:', (detail.match(/self\.__next_f\.push/g) || []).length);

console.log('\n=== RSC: quanh "has_m3u8" ===');
const rsc = fs.readFileSync('debug/500phim-detail-rsc.txt', 'utf8');
const hm = rsc.indexOf('has_m3u8');
console.log(hm >= 0 ? rsc.slice(Math.max(0, hm - 1500), hm + 400) : '—');
