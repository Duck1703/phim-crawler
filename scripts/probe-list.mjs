// Soi một trang danh sách: card, phân trang, số lượng.
//
//   node scripts/probe-list.mjs

import fs from 'node:fs';

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function get(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch(url, {
      headers: { 'user-agent': UA, accept: 'text/html,*/*', 'accept-language': 'vi-VN,vi;q=0.9' },
      redirect: 'follow',
      signal: controller.signal,
    });
    return { status: res.status, url: res.url, body: await res.text() };
  } catch (err) {
    return { status: 0, url, body: '', error: err?.name === 'AbortError' ? 'timeout' : err.message };
  } finally {
    clearTimeout(timer);
  }
}

function uniq(list) {
  return [...new Set(list)];
}

const TARGETS = [
  ['cv-theloai', 'https://thungphim.cv/the-loai/hanh-dong'],
  ['cv-phimle', 'https://thungphim.cv/phim-le'],
  ['homes-theloai', 'https://thungphim.homes/the-loai/hanh-dong'],
  ['homes-phimle', 'https://thungphim.homes/phim-le'],
];

for (const [label, url] of TARGETS) {
  const r = await get(url);
  if (!r.status) {
    console.log(label, 'ERR', r.error);
    continue;
  }
  fs.writeFileSync(`debug/list-${label}.html`, r.body);

  const pag = uniq([
    ...r.body.matchAll(/href="([^"]*(?:page|trang)[^"]*)"/gi),
  ].map((m) => m[1])).slice(0, 12);

  const film = (r.body.match(/\/phim\/[a-z0-9-]+/g) || []).length;
  const html = (r.body.match(/\.html/g) || []).length;

  console.log(`\n### ${label}  ${r.status} ${r.body.length}B  phim:${film}  .html:${html}`);
  console.log('  phân trang:', pag.join('\n              ') || '—');

  // Lấy một card mẫu để đọc cấu trúc.
  const idx = r.body.indexOf('class="sg-item') >= 0 ? r.body.indexOf('class="sg-item') : r.body.indexOf('class="media-item');
  if (idx > 0) console.log('  card mẫu:', r.body.slice(idx - 60, idx + 420).replace(/\s+/g, ' ').slice(0, 460));
}
