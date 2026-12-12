// Phân trang, thể loại, quốc gia, năm, tìm kiếm của 500phim.
//
//   node scripts/probe-500phim-8.mjs

import fs from 'node:fs';

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function get(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25000);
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

function countCards(html) {
  return new Set([...html.matchAll(/href="\/phim\/([^"]+)"/g)].map((m) => m[1])).size;
}

/* ---------- 1. card markup ---------- */
const list = fs.readFileSync('debug/500phim-list-phim-le.html', 'utf8');
const cardAt = list.indexOf('cards-grid-wrapper');
const cardBlock = list.slice(cardAt, cardAt + 3200);
console.log('=== card block ===');
console.log(cardBlock.replace(/\s+/g, ' ').slice(0, 2200));

/* ---------- 2. phân trang trong HTML ---------- */
console.log('\n=== href phân trang ===');
const hrefs = [...new Set([...list.matchAll(/href="([^"]+)"/g)].map((m) => m[1]))];
console.log(hrefs.filter((h) => /page|trang|p=/i.test(h)).slice(0, 12).join('\n') || '—');

console.log('\n=== tổng số phim ===');
for (const m of list.matchAll(/[^>]{0,60}([\d.,]+)\s*(?:phim|bộ|kết quả)[^<]{0,20}/gi)) {
  console.log('  ', m[0].replace(/\s+/g, ' ').trim().slice(0, 120));
}

/* ---------- 3. các kiểu URL ---------- */
const tests = [
  'https://www.500phim.net/phim-le',
  'https://www.500phim.net/phim-le?page=2',
  'https://www.500phim.net/the-loai/hanh-dong',
  'https://www.500phim.net/the-loai/hanh-dong?page=2',
  'https://www.500phim.net/quoc-gia/han-quoc',
  'https://www.500phim.net/quoc-gia/han-quoc?page=2',
  'https://www.500phim.net/nam/2024',
  'https://www.500phim.net/phim-le?year=2024',
  'https://www.500phim.net/phim-le?nam=2024',
  'https://www.500phim.net/tim-kiem?q=pham+nhan',
  'https://www.500phim.net/tim-kiem?keyword=pham+nhan',
  'https://www.500phim.net/search?q=pham+nhan',
];

console.log('\n=== thử URL ===');
for (const url of tests) {
  const r = await get(url);
  const cards = r.status === 200 ? countCards(r.body) : 0;
  const title = (r.body.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '';
  console.log(`${r.status}  cards=${String(cards).padStart(3)}  ${url}`);
  console.log(`      ${r.url !== url ? 'final=' + r.url + '  ' : ''}${title.replace(/\s+/g, ' ').trim().slice(0, 70)}`);
  if (r.status === 200 && cards) {
    const name = url.replace(/^https:\/\/www\.500phim\.net\//, '').replace(/[/?=&]/g, '_');
    fs.writeFileSync(`debug/500phim-${name}.html`, r.body, 'utf8');
  }
}
