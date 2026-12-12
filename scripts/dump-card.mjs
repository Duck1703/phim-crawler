// In nguyên một card (đến hết khối .info) cho mỗi site.
//
//   node scripts/dump-card.mjs

import fs from 'node:fs';

const CASES = [
  ['cv', 'debug/list-cv-phimle.html'],
  ['homes', 'debug/list-homes-phimle.html'],
];

for (const [name, file] of CASES) {
  let html = '';
  try { html = fs.readFileSync(file, 'utf8'); } catch { console.log(name, 'thiếu', file); continue; }
  console.log(`\n########## ${name} ##########`);

  const at = html.indexOf('class="v-thumbnail"');
  if (at < 0) { console.log('  không thấy card'); continue; }
  // lùi về đầu thẻ <a
  const start = html.lastIndexOf('<a', at);
  const slice = html.slice(start, start + 2000);
  console.log(slice.replace(/\n\s*\n/g, '\n').replace(/[ \t]{2,}/g, ' ').slice(0, 1800));
}
