// In khối .media-item (trang chủ) và .sw-item (danh sách) của thungphim.cv.
//
//   node scripts/dump-cv-cards.mjs

import fs from 'node:fs';
import * as cheerio from 'cheerio';

for (const [label, file] of [
  ['home', 'debug/home-cv.html'],
  ['list', 'debug/list-cv-phimle.html'],
]) {
  let html = '';
  try { html = fs.readFileSync(file, 'utf8'); } catch { console.log(label, 'thiếu'); continue; }
  const $ = cheerio.load(html);

  console.log(`\n########## cv ${label} ##########`);
  console.log('.media-item:', $('.media-item').length, '| .sw-item:', $('.sw-item').length, '| .v-thumbnail:', $('.v-thumbnail').length);

  const sel = label === 'home' ? '.media-item' : '.sw-item';
  const first = $(sel).first();
  if (first.length) {
    console.log('--- khối ---');
    console.log(first.html().replace(/\n\s*/g, '\n').slice(0, 1200));
  }

  // .info-line / .tag-small
  console.log('--- .info-line mẫu:', $('.info-line').first().text().trim(), '| .tag-small:', $('.tag-small').first().text().trim());

  // tổng số phim
  const m = html.match(/([\d.,]+)\s*phim/i);
  console.log('--- tổng:', m ? m[0] : '—');

  // phân trang
  const pages = [...new Set([...html.matchAll(/href="([^"]*\/page\/(\d+)\/?)"/g)].map((x) => x[1]))];
  console.log('--- page links:', pages.slice(0, 10).join(' '));
}
