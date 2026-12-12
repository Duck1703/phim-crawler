// Soi markup hai trang chủ đã lưu: endpoint API, phân trang, cấu trúc card.
//
//   node scripts/inspect-home.mjs

import fs from 'node:fs';

function read(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}

function uniq(list) {
  return [...new Set(list)];
}

function collect(text, re) {
  return uniq([...text.matchAll(re)].map((m) => m[0]));
}

for (const name of ['cv', 'homes']) {
  const html = read(`debug/home-${name}.html`);
  console.log(`\n########## ${name} (${html.length} byte) ##########`);

  console.log('api actions :', collect(html, /api\/\?action=[a-z_]+/g).slice(0, 20).join(' · ') || '—');
  console.log('admin-ajax  :', collect(html, /action=[a-z_]+/g).slice(0, 20).join(' · ') || '—');
  console.log('pagination  :', collect(html, /\/page\/\d+|\/trang\/\d+|\?page=\d+/g).slice(0, 12).join(' · ') || '—');
  console.log('wp-json     :', collect(html, /\/wp-json\/[^"'\s]+/g).slice(0, 8).join(' · ') || '—');

  // Đếm link phim và xem chúng nằm trong class gì.
  const filmLinks = collect(html, /href="[^"]*\/phim\/[^"]*"/g);
  console.log('link /phim/ :', filmLinks.length);

  const classes = uniq([...html.matchAll(/class="([^"]*(?:item|card|movie|film|poster|thumb)[^"]*)"/gi)].map((m) => m[1]));
  console.log('class card  :', classes.slice(0, 14).join(' | ') || '—');

  const genres = collect(html, /\/the-loai\/[a-z0-9-]+/g);
  console.log('thể loại    :', genres.length, '→', genres.slice(0, 12).join(' '));

  const countries = collect(html, /\/quoc-gia\/[a-z0-9-]+/g);
  console.log('quốc gia    :', countries.length, '→', countries.slice(0, 12).join(' '));

  const years = collect(html, /\/nam\/\d{4}|\/phim-nam\/\d{4}/g);
  console.log('năm         :', years.length, '→', years.slice(0, 10).join(' '));
}
