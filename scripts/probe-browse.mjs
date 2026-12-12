// Thăm dò cấu trúc trang chủ + các route danh sách của hai site.
//
//   node scripts/probe-browse.mjs

import fs from 'node:fs';

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const HOSTS = [
  ['cv', 'https://thungphim.cv'],
  ['homes', 'https://thungphim.homes'],
];

const CANDIDATES = [
  '/',
  '/danh-sach/phim-moi-cap-nhat',
  '/danh-sach/phim-le',
  '/danh-sach/phim-bo',
  '/the-loai/hanh-dong',
  '/the-loai/kinh-di',
  '/quoc-gia/viet-nam',
  '/quoc-gia/au-my',
  '/phim-moi',
  '/phim-le',
  '/phim-bo',
  '/the-loai',
  '/quoc-gia',
  '/nam/2025',
];

async function get(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const res = await fetch(url, {
      headers: { 'user-agent': UA, accept: 'text/html,*/*', 'accept-language': 'vi-VN,vi;q=0.9' },
      redirect: 'follow',
      signal: controller.signal,
    });
    const body = await res.text();
    return { status: res.status, url: res.url, body };
  } catch (err) {
    return { status: 0, url, body: '', error: err?.name === 'AbortError' ? 'timeout' : err.message };
  } finally {
    clearTimeout(timer);
  }
}

function summarise(body) {
  const cards = (body.match(/\/phim\//g) || []).length;
  const pages = (body.match(/[?&]page=\d+/g) || []).length;
  const title = (body.match(/<title>([^<]*)<\/title>/i) || [])[1] || '';
  return { cards, pages, title: title.trim().slice(0, 60) };
}

for (const [name, origin] of HOSTS) {
  console.log(`\n########## ${name} ##########`);
  for (const path of CANDIDATES) {
    const r = await get(origin + path);
    if (!r.status) {
      console.log(`  ${path.padEnd(30)} ERR ${r.error}`);
      continue;
    }
    const s = summarise(r.body);
    console.log(
      `  ${path.padEnd(30)} ${r.status} ${String(r.body.length).padStart(7)}B  card:${String(s.cards).padStart(4)}  page:${String(s.pages).padStart(3)}  ${s.title}`
    );
  }
}

// Ghi trang chủ để soi markup.
for (const [name, origin] of HOSTS) {
  const r = await get(origin + '/');
  if (r.status) {
    fs.writeFileSync(`debug/home-${name}.html`, r.body);
    console.log(`\nđã lưu debug/home-${name}.html (${r.body.length} byte)`);
  }
}
