// Chạy parse() của từng adapter trên HTML đã lưu, in vài item.
//
//   node scripts/test-list.mjs

import fs from 'node:fs';
import cv from '../lib/adapters/thungphim-cv.js';
import homes from '../lib/adapters/thungphim-homes.js';

const CASES = [
  [cv, 'debug/list-cv-phimle.html', 'https://thungphim.cv/phim-le'],
  [homes, 'debug/list-homes-phimle.html', 'https://thungphim.homes/phim-le/'],
];

for (const [adapter, file, url] of CASES) {
  let html = '';
  try { html = fs.readFileSync(file, 'utf8'); } catch { console.log(file, '— thiếu'); continue; }
  const out = await adapter.parse(html, url);
  console.log(`\n### ${adapter.id}  mode=${out.mode}  items=${out.items.length}`);
  for (const it of out.items.slice(0, 5)) {
    console.log('  ' + JSON.stringify({
      title: it.title,
      alias: it.alias,
      year: it.year,
      quality: it.quality,
      lang: it.lang,
      episode: it.episode,
      poster: (it.poster || '').slice(0, 58),
      url: (it.url || '').replace(/^https?:\/\/[^/]+/, ''),
    }));
  }
}
