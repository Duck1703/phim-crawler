// Bóc RSC payload của trang chi tiết + tìm phân trang + endpoint API trong JS.
//
//   node scripts/probe-500phim-3.mjs

import fs from 'node:fs';

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function rscOf(html) {
  return [...html.matchAll(/self\.__next_f\.push\(\[1,"((?:[^"\\]|\\.)*)"\]\)/g)]
    .map((m) => {
      try {
        return JSON.parse(`"${m[1]}"`);
      } catch {
        return '';
      }
    })
    .join('');
}

const detailHtml = fs.readFileSync('debug/500phim-detail.html', 'utf8');
const rsc = rscOf(detailHtml);
fs.writeFileSync('debug/500phim-detail-rsc.txt', rsc, 'utf8');
console.log(`rsc ${rsc.length}B -> debug/500phim-detail-rsc.txt`);

for (const needle of ['"episodes"', 'm3u8', '"embed"']) {
  const i = rsc.indexOf(needle);
  console.log(`\n=== ${needle} @ ${i} ===`);
  if (i >= 0) console.log(rsc.slice(Math.max(0, i - 400), i + 700).replace(/\\n/g, '\n'));
}

// Trang danh sách: link phim + phân trang
for (const file of ['debug/500phim-list-phim-le.html', 'debug/500phim-list-phim-bo.html']) {
  const html = fs.readFileSync(file, 'utf8');
  const hrefs = [...new Set([...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]))];
  const pages = hrefs.filter((h) => /page|trang/i.test(h));
  console.log(`\n${file}: ${hrefs.length} href, phân trang: ${pages.slice(0, 8).join(' , ') || '—'}`);

  const cards = [...html.matchAll(/href="\/phim\/([^"]+)"/g)].map((m) => m[1]);
  console.log(`  slug đầu: ${[...new Set(cards)].slice(0, 5).join(' , ')}`);

  // thử tìm JSON phim trong RSC: các object có slug/title
  const listRsc = rscOf(html);
  const idx = listRsc.indexOf('"slug"');
  if (idx >= 0) console.log('  rsc sample:', listRsc.slice(Math.max(0, idx - 200), idx + 400).replace(/\\n/g, ' '));
}

// JS: tìm endpoint api.500phim.net
const chunks = [...new Set([...detailHtml.matchAll(/src="(\/_next\/static\/chunks\/[^"]+\.js)"/g)].map((m) => m[1]))];
console.log(`\nchunks trên trang chi tiết: ${chunks.length}`);
const found = new Set();
for (const chunk of chunks.slice(0, 30)) {
  try {
    const res = await fetch(`https://www.500phim.net${chunk}`, { headers: { 'user-agent': UA } });
    if (!res.ok) continue;
    const js = await res.text();
    for (const m of js.matchAll(/["'`](\/[a-z0-9-]*(?:\/[a-z0-9_-]+){0,3})["'`]/gi)) {
      const path = m[1];
      if (/^\/(api|v1|v2|movies?|films?|search|catalog|episodes?|stream)/i.test(path)) found.add(path);
    }
    for (const m of js.matchAll(/api\.500phim\.net[^"'`\s)]{0,80}/g)) found.add(m[0]);
  } catch {
    /* bỏ chunk lỗi */
  }
}
console.log('endpoint nghi ngờ:');
for (const path of [...found].slice(0, 40)) console.log('  ', path);
