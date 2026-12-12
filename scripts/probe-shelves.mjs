// Bóc các "hàng" (shelf) trên trang chủ: tiêu đề, link xem tất cả, số card.
//
//   node scripts/probe-shelves.mjs

import fs from 'node:fs';

const FILES = [
  ['cv', 'debug/home-cv.html'],
  ['homes', 'debug/home-homes-real.html'],
];

for (const [name, file] of FILES) {
  let html = '';
  try { html = fs.readFileSync(file, 'utf8'); } catch { console.log(name, 'thiếu', file); continue; }
  console.log(`\n########## ${name} (${html.length}B) ##########`);

  // Cắt theo từng khối row-header
  const parts = html.split(/(?=<div class="row-header")/);
  console.log('số khối row-header:', parts.length - 1);

  for (const part of parts.slice(1, 14)) {
    const head = part.slice(0, 1200);
    const title =
      (head.match(/<h2[^>]*class="[^"]*category-name[^"]*"[^>]*>([\s\S]{0,120}?)<\/h2>/i) || [])[1] ||
      (head.match(/<h2[^>]*>([\s\S]{0,120}?)<\/h2>/i) || [])[1] ||
      '';
    const more = (head.match(/<a[^>]+class="[^"]*cat-more[^"]*"[^>]+href="([^"]+)"/i) || head.match(/href="([^"]+)"[^>]*class="[^"]*cat-more/i) || [])[1] || '';
    const cards = (part.slice(0, 60000).match(/class="v-thumbnail"/g) || []).length;
    const media = (part.slice(0, 60000).match(/class="media-title"/g) || []).length;
    console.log(`  · "${title.replace(/<[^>]+>/g, '').trim().slice(0, 44)}"  more=${more || '—'}  thumb=${cards} media=${media}`);
  }

  // Menu thể loại / quốc gia
  const genres = [...new Set([...html.matchAll(/href="(?:https?:\/\/[^"/]+)?\/(?:the-loai|the-loai-2)\/([a-z0-9-]+)/g)].map((m) => m[1]))];
  const countries = [...new Set([...html.matchAll(/href="(?:https?:\/\/[^"/]+)?\/quoc-gia\/([a-z0-9-]+)/g)].map((m) => m[1]))];
  console.log('  thể loại:', genres.length, genres.slice(0, 10).join(' '));
  console.log('  quốc gia:', countries.length, countries.slice(0, 10).join(' '));
}
