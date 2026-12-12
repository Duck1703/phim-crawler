// Trang xem có trường phụ đề nào không: SRC.sub của cv, subtitles[] của 500phim,
// link_sub của homes.
import fs from 'node:fs';

const files = [
  'debug/thungphim.cv__watch.html',
  'debug/thungphim.cv__inspect.html',
  'debug/500phim-watch.html',
  'debug/500phim-watch-pham-nhan-tu-tien.html',
  'debug/thungphim.homes__watch.html',
];

const patterns = [
  ["SRC.sub", /SRC\.sub/g],
  ['"sub":', /"sub"\s*:/g],
  ['subtitles', /"subtitles"\s*:/g],
  ['link_sub', /link_sub/g],
  ['linkSub', /linkSub/g],
];

for (const file of files) {
  if (!fs.existsSync(file)) continue;
  const text = fs.readFileSync(file, 'utf8');
  console.log(`\n### ${file}  (${text.length} ký tự)`);
  for (const [label, re] of patterns) {
    const n = (text.match(re) || []).length;
    if (n) console.log(`  ${label}: ${n}`);
  }
  // In ngữ cảnh của "sub" trong object player.
  const m = text.match(/[\s\S]{0,120}"?sub"?\s*:\s*"?[^",}]{0,160}/i);
  if (m) console.log('  ctx: ' + m[0].replace(/\s+/g, ' ').slice(-240));
}
