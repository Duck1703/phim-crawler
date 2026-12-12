// 500phim.net là Next.js App Router: dữ liệu nằm trong RSC payload và API riêng.
// Tìm link phim, API base, và cấu trúc trang danh sách / chi tiết.
//
//   node scripts/probe-500phim-2.mjs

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

const home = fs.readFileSync('debug/500phim-home.html', 'utf8');

const movieLinks = [...new Set([...home.matchAll(/href="(\/phim\/[^"]+)"/g)].map((m) => m[1]))];
console.log(`movie links: ${movieLinks.length}`);
console.log(movieLinks.slice(0, 10).join('\n'));

const apiHits = [...new Set([...home.matchAll(/https?:\/\/api\.500phim\.net[^"'\\\s]*/g)].map((m) => m[0]))];
console.log('\napi refs in html:', apiHits.slice(0, 10).join('\n') || '—');

const cdnHits = [...new Set([...home.matchAll(/https?:\/\/cdn\.500phim\.net[^"'\\\s]*/g)].map((m) => m[0]))];
console.log('\ncdn refs:', cdnHits.slice(0, 6).join('\n') || '—');

// RSC payload: các chuỗi JSON nằm trong self.__next_f.push([1,"..."])
const rsc = [...home.matchAll(/self\.__next_f\.push\(\[1,"((?:[^"\\]|\\.)*)"\]\)/g)]
  .map((m) => {
    try {
      return JSON.parse(`"${m[1]}"`);
    } catch {
      return '';
    }
  })
  .join('');
console.log(`\nrsc payload: ${rsc.length}B`);
for (const key of ['"slug"', '"title"', '"poster"', '"year"', '"quality"', '"episode"']) {
  console.log(`  ${key}: ${(rsc.split(key).length - 1)} lần`);
}

const firstSlug = (movieLinks[0] || '/phim/').split('/')[2];
console.log('\nfirst slug:', firstSlug);

const listPages = ['https://www.500phim.net/phim-le', 'https://www.500phim.net/phim-bo'];
for (const url of listPages) {
  const r = await get(url);
  const cards = (r.body.match(/href="\/phim\//g) || []).length;
  console.log(`${url}  ${r.status}  ${r.body.length}B  cardLinks=${cards}`);
  fs.writeFileSync(`debug/500phim-list-${url.split('/').pop()}.html`, r.body, 'utf8');
}

if (firstSlug) {
  const detailUrl = `https://www.500phim.net/phim/${firstSlug}`;
  const r = await get(detailUrl);
  console.log(`\n${detailUrl}  ${r.status}  ${r.body.length}B`);
  fs.writeFileSync('debug/500phim-detail.html', r.body, 'utf8');
  const m3u8 = [...new Set([...r.body.matchAll(/https?:\/\/[^"'\\\s]+\.m3u8[^"'\\\s]*/g)].map((m) => m[0]))];
  console.log('m3u8 in detail:', m3u8.slice(0, 4).join('\n') || '—');
  const embeds = [...new Set([...r.body.matchAll(/https?:\/\/(?:player|embed)[^"'\\\s]*/g)].map((m) => m[0]))];
  console.log('embed-ish:', embeds.slice(0, 4).join('\n') || '—');
  const detailRsc = [...r.body.matchAll(/self\.__next_f\.push\(\[1,"((?:[^"\\]|\\.)*)"\]\)/g)]
    .map((m) => {
      try {
        return JSON.parse(`"${m[1]}"`);
      } catch {
        return '';
      }
    })
    .join('');
  console.log(`detail rsc: ${detailRsc.length}B`);
  for (const key of ['"m3u8"', '"link_m3u8"', '"episodes"', '"server_data"', '"embed"', '"sources"']) {
    console.log(`  ${key}: ${detailRsc.split(key).length - 1} lần`);
  }
}
