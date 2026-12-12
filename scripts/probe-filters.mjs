// Bộ lọc native: tên filter, tham số, và kiểm tra lọc có ăn không.
//
//   node scripts/probe-filters.mjs

import fs from 'node:fs';

const html = fs.readFileSync('debug/list-cv-phimle.html', 'utf8');

const labels = [...html.matchAll(/<button[^>]*class="rx-filter-btn"[^>]*>([\s\S]{0,80}?)<svg/g)].map((m) =>
  m[1].replace(/\s+/g, ' ').trim()
);
console.log('filter buttons:', labels.join(' | '));

const params = [...new Set([...html.matchAll(/\?([a-z_]+)=/g)].map((m) => m[1]))];
console.log('query params:', params.join(' · '));

// Mỗi menu filter: href mẫu + số mục
const menus = [...html.matchAll(/<div class="rx-filter"[\s\S]{0,200}?<button[^>]*>([\s\S]{0,60}?)<svg[\s\S]*?<div class="rx-filter-menu">([\s\S]*?)<\/div>/g)];
for (const m of menus.slice(0, 6)) {
  const name = m[1].replace(/\s+/g, ' ').trim();
  const links = [...m[2].matchAll(/href="([^"]+)"/g)].map((x) => x[1]);
  console.log(`  ${name}: ${links.length} mục → ${links.slice(1, 4).join(' , ')}`);
}
