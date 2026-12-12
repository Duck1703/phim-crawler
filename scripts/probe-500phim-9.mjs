// Card thật, tìm kiếm, và slug thể loại/quốc gia của 500phim.
//
//   node scripts/probe-500phim-9.mjs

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

/* ---------- 1. card thật ---------- */
const list = fs.readFileSync('debug/500phim-list-phim-le.html', 'utf8');
const realAt = list.indexOf('<a class="v-thumbnail"');
console.log('=== card thật ===');
console.log(list.slice(realAt, realAt + 2600).replace(/\s+/g, ' '));

/* ---------- 2. đếm card trong lưới chính ---------- */
const gridAt = list.indexOf('class="row-content"');
const grid = list.slice(gridAt, gridAt + 200000);
console.log('\n=== đếm trong row-content ===');
console.log('  v-thumbnail:', (grid.match(/<a class="v-thumbnail"/g) || []).length);
console.log('  sw-cover:', (grid.match(/class="sw-cover/g) || []).length);

/* ---------- 3. tổng số / phân trang ---------- */
console.log('\n=== chữ quanh phân trang ===');
const pagerAt = list.indexOf('/phim-le?_rsc');
console.log(list.slice(Math.max(0, pagerAt - 1200), pagerAt + 200).replace(/\s+/g, ' ').slice(0, 1500));

/* ---------- 4. tìm kiếm: q vs keyword ---------- */
console.log('\n=== tìm kiếm ===');
for (const url of [
  'https://www.500phim.net/tim-kiem?q=pham+nhan',
  'https://www.500phim.net/tim-kiem?keyword=pham+nhan',
  'https://www.500phim.net/tim-kiem?q=avatar',
]) {
  const r = await get(url);
  const titles = [...r.body.matchAll(/<img alt="([^"]{2,80})"/g)].map((m) => m[1]);
  const slugs = [...new Set([...r.body.matchAll(/href="\/phim\/([^"]+)"/g)].map((m) => m[1]))];
  console.log(`\n${url}  ${r.status}  slugs=${slugs.length}`);
  console.log('  đầu:', [...new Set(titles)].slice(0, 8).join(' · '));
}

/* ---------- 5. slug tab có tồn tại không ---------- */
console.log('\n=== slug tab ===');
const genres = ['hanh-dong', 'kinh-di', 'tinh-cam', 'hai-huoc', 'hoat-hinh', 'vien-tuong', 'co-trang', 'tam-ly', 'hinh-su', 'phieu-luu'];
const regions = ['han-quoc', 'trung-quoc', 'viet-nam', 'au-my', 'nhat-ban', 'thai-lan', 'anh', 'phap', 'dai-loan', 'hong-kong', 'an-do'];
for (const slug of genres) {
  const r = await get(`https://www.500phim.net/the-loai/${slug}`);
  const n = new Set([...r.body.matchAll(/href="\/phim\/([^"]+)"/g)].map((m) => m[1])).size;
  console.log(`  the-loai/${slug.padEnd(12)} ${r.status}  cards=${n}`);
}
for (const slug of regions) {
  const r = await get(`https://www.500phim.net/quoc-gia/${slug}`);
  const n = new Set([...r.body.matchAll(/href="\/phim\/([^"]+)"/g)].map((m) => m[1])).size;
  console.log(`  quoc-gia/${slug.padEnd(12)} ${r.status}  cards=${n}`);
}
