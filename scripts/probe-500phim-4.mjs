// 500phim: markup thẻ phim, link xem, tìm kiếm, thể loại, và cách lấy stream.
//
//   node scripts/probe-500phim-4.mjs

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

const list = fs.readFileSync('debug/500phim-list-phim-le.html', 'utf8');
const i = list.indexOf('href="/phim/');
console.log('=== card markup ===');
console.log(list.slice(Math.max(0, i - 900), i + 500).replace(/\s+/g, ' '));

const detail = fs.readFileSync('debug/500phim-detail.html', 'utf8');
console.log('\n=== hrefs /xem trong detail ===');
const watchHrefs = [...new Set([...detail.matchAll(/href="([^"]*(?:xem|watch)[^"]*)"/g)].map((m) => m[1]))];
console.log(watchHrefs.slice(0, 10).join('\n') || '—');

console.log('\n=== hrefs tìm kiếm / thể loại trên home ===');
const home = fs.readFileSync('debug/500phim-home.html', 'utf8');
const navHrefs = [...new Set([...home.matchAll(/href="([^"]+)"/g)].map((m) => m[1]))];
console.log(navHrefs.filter((h) => /tim|search|the-loai|quoc-gia/.test(h)).slice(0, 14).join('\n'));

console.log('\n=== input search ===');
const inputs = [...home.matchAll(/<input[^>]*>/gi)].map((m) => m[0]).filter((t) => /search|tim|q=/i.test(t));
console.log(inputs.slice(0, 4).join('\n') || '—');

// Trang xem thử: /xem-phim/<slug> hoặc /phim/<slug>/tap-1
for (const url of [
  'https://www.500phim.net/xem-phim/pham-nhan-tu-tien',
  'https://www.500phim.net/phim/pham-nhan-tu-tien/tap-1',
  'https://www.500phim.net/xem-phim/pham-nhan-tu-tien/tap-1',
]) {
  const r = await get(url);
  console.log(`\n${url} -> ${r.status} ${r.body.length}B ${r.url}`);
  if (r.status === 200) {
    const m3u8 = [...new Set([...r.body.matchAll(/https?:\/\/[^"'\\\s]+\.m3u8[^"'\\\s]*/g)].map((m) => m[0]))];
    console.log('  m3u8:', m3u8.slice(0, 3).join(' ') || '—');
    const file = `debug/500phim-watch-${url.split('/').pop()}.html`;
    fs.writeFileSync(file, r.body, 'utf8');
  }
}

// Tìm kiếm
for (const url of [
  'https://www.500phim.net/tim-kiem?q=pham+nhan',
  'https://www.500phim.net/tim-kiem?keyword=pham+nhan',
  'https://www.500phim.net/search?q=pham+nhan',
]) {
  const r = await get(url);
  const cards = (r.body.match(/href="\/phim\//g) || []).length;
  console.log(`\nsearch ${url} -> ${r.status} ${r.body.length}B cards=${cards} final=${r.url}`);
  if (r.status === 200 && cards) fs.writeFileSync('debug/500phim-search.html', r.body, 'utf8');
}

// Thể loại + phân trang
for (const url of [
  'https://www.500phim.net/the-loai/hanh-dong',
  'https://www.500phim.net/the-loai/hanh-dong?page=2',
  'https://www.500phim.net/quoc-gia/han-quoc',
]) {
  const r = await get(url);
  const cards = (r.body.match(/href="\/phim\//g) || []).length;
  console.log(`\ngenre ${url} -> ${r.status} ${r.body.length}B cards=${cards}`);
}
