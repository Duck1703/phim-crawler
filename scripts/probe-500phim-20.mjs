// Gọi thẳng adapter.parseCards trên HTML đã lưu, in ra các trường.
//
//   node scripts/probe-500phim-20.mjs

import fs from 'node:fs';
import fivehundred from '../lib/adapters/fivehundred.js';

for (const [file, url] of [
  ['debug/500phim-list-phim-bo.html', 'https://www.500phim.net/phim-bo'],
  ['debug/500phim-list-phim-le.html', 'https://www.500phim.net/phim-le'],
]) {
  const html = fs.readFileSync(file, 'utf8');
  const { items, lastPage } = fivehundred.parseCards(html, url);
  console.log(`\n=== ${url}  cards=${items.length}  lastPage=${lastPage} ===`);
  for (const item of items.slice(0, 5)) {
    console.log(
      JSON.stringify({
        title: item.title,
        year: item.year,
        quality: item.quality,
        episode: item.episode,
        lang: item.lang,
        alias: item.alias,
        poster: String(item.poster || '').slice(0, 70),
      })
    );
  }
  const years = items.map((i) => i.year).filter(Boolean);
  console.log(`  năm: ${years.length}/${items.length}  vd ${years.slice(0, 8).join(', ')}`);
  const eps = items.map((i) => i.episode).filter(Boolean);
  console.log(`  tập: ${eps.length}/${items.length}  vd ${eps.slice(0, 6).join(', ')}`);
  const langs = new Set(items.map((i) => i.lang).filter(Boolean));
  console.log(`  ngôn ngữ: ${[...langs].join(' | ')}`);
}
