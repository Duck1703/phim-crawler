// Đọc tiêu đề, grid và các hàng (section) trong trang đã lưu.
//
//   node scripts/inspect-page.mjs

import fs from 'node:fs';

function read(f) {
  try { return fs.readFileSync(f, 'utf8'); } catch { return ''; }
}

function titleOf(html) {
  return ((html.match(/<title>([^<]*)<\/title>/i) || [])[1] || '').trim();
}

function h1Of(html) {
  return ((html.match(/<h1[^>]*>([\s\S]{0,200}?)<\/h1>/i) || [])[1] || '').replace(/<[^>]+>/g, '').trim();
}

function count(html, re) {
  return (html.match(re) || []).length;
}

const FILES = [
  'detail-cv-le-1',
  'detail-homes-le-1',
  'detail-homes-all-1',
  'home-cv',
  'home-homes',
];

for (const name of FILES) {
  const html = read(`debug/${name}.html`);
  if (!html) { console.log(`\n### ${name} — chưa có`); continue; }
  console.log(`\n########## ${name} (${html.length}B) ##########`);
  console.log('  title :', titleOf(html));
  console.log('  h1    :', h1Of(html));
  console.log('  grid  :', count(html, /class="[^"]*(?:movie-grid|cards-grid|grid-wrapper|v-thumbnail)[^"]*"/g),
    '| .v-thumbnail:', count(html, /class="v-thumbnail"/g),
    '| .sg-item:', count(html, /class="sg-item"/g),
    '| /phim/:', count(html, /\/phim\/[a-z0-9-]+/g),
    '| .html:', count(html, /\/[a-z0-9-]+\.html/g));

  // Các hàng: h2/h3 kèm class
  const heads = [...html.matchAll(/<h([23])[^>]*class="([^"]*)"[^>]*>([\s\S]{0,120}?)<\/h\1>/gi)]
    .map((m) => ({ tag: m[1], cls: m[2], text: m[3].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim() }))
    .filter((h) => h.text);
  console.log('  headings:');
  for (const h of heads.slice(0, 16)) console.log(`    h${h.tag}.${h.cls} — ${h.text.slice(0, 60)}`);

  // Các khối section
  const sections = [...html.matchAll(/<(?:section|div)[^>]*class="([^"]*(?:section|row|block|home-|cat-|cards-row)[^"]*)"[^>]*>/gi)].map((m) => m[1]);
  console.log('  khối:', [...new Set(sections)].slice(0, 14).join(' | ') || '—');
}
