// Đọc markup card trong trang danh sách đã lưu.
//
//   node scripts/inspect-card.mjs

import fs from 'node:fs';

function read(f) {
  try { return fs.readFileSync(f, 'utf8'); } catch { return ''; }
}

function uniq(l) { return [...new Set(l)]; }

for (const name of ['cv-theloai', 'cv-phimle', 'homes-theloai', 'homes-phimle']) {
  const html = read(`debug/list-${name}.html`);
  if (!html) { console.log(name, '— chưa có'); continue; }
  console.log(`\n########## ${name} (${html.length}B) ##########`);

  const classes = uniq([...html.matchAll(/class="([^"]*(?:item|card|movie|film|poster|thumb|v-thumbnail)[^"]*)"/gi)].map((m) => m[1]));
  console.log('class:', classes.slice(0, 20).join(' | '));

  // Tìm khối card đầu tiên chứa link phim.
  const anchors = [...html.matchAll(/<a[^>]+href="([^"]+)"[^>]*>/g)];
  const filmAnchors = anchors.filter((a) => /\/(phim|xem-phim)\/|\.html$/.test(a[1]));
  console.log('số <a> phim:', filmAnchors.length, '| 3 mẫu:', filmAnchors.slice(0, 3).map((a) => a[1]).join(' · '));

  if (filmAnchors.length) {
    const at = html.indexOf(filmAnchors[0][0]);
    const block = html.slice(Math.max(0, at - 220), at + 620);
    console.log('\n--- khối đầu ---\n' + block.replace(/\n\s*/g, '\n').slice(0, 900));
  }

  // Tên file html (homes dùng slug.html).
  const slugs = uniq([...html.matchAll(/href="(?:https?:\/\/[^"/]+)?\/([a-z0-9-]+)\.html"/g)].map((m) => m[1]));
  console.log('\nslug .html:', slugs.length, slugs.slice(0, 8).join(' · '));
}
