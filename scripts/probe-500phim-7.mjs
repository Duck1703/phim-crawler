// Trang xem của 500phim: tìm m3u8 / embed / API.
//
//   node scripts/probe-500phim-7.mjs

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

const watchUrl = 'https://www.500phim.net/xem-phim/pham-nhan-tu-tien.1079927';
const r = await get(watchUrl);
console.log(`${watchUrl} -> ${r.status} ${r.body.length}B ${r.url}`);
if (r.status !== 200) {
  console.log(r.error || r.body.slice(0, 300));
  process.exit(1);
}
fs.writeFileSync('debug/500phim-watch.html', r.body, 'utf8');

const rsc = rscOf(r.body);
fs.writeFileSync('debug/500phim-watch-rsc.txt', rsc, 'utf8');
console.log(`rsc ${rsc.length}B`);

for (const needle of ['m3u8', 'has_m3u8', 'link_m3u8', '"embed"', 'player', '"sources"', 'api.500phim.net']) {
  const i = rsc.indexOf(needle);
  console.log(`\n=== ${needle} @ ${i} ===`);
  if (i >= 0) console.log(rsc.slice(Math.max(0, i - 600), i + 600).replace(/\\n/g, '\n'));
}

console.log('\n=== m3u8 trong html thô ===');
const urls = [...new Set([...r.body.matchAll(/https?:(?:\\\/|\/){2}[^"'\\\s]{10,200}\.m3u8[^"'\\\s]*/g)].map((m) => m[0].replace(/\\\//g, '/')))];
console.log(urls.slice(0, 6).join('\n') || '—');

console.log('\n=== iframe trong html thô ===');
for (const m of r.body.matchAll(/<iframe[^>]*>/gi)) console.log('  ', m[0].slice(0, 240));

console.log('\n=== script src trong watch ===');
const chunks = [...new Set([...r.body.matchAll(/src="(\/_next\/static\/chunks\/[^"]+\.js)"/g)].map((m) => m[1]))];
console.log(chunks.length, 'chunks');

// Tìm endpoint api trong các chunk
const found = new Set();
for (const chunk of chunks.slice(0, 40)) {
  try {
    const res = await fetch(`https://www.500phim.net${chunk}`, { headers: { 'user-agent': UA } });
    if (!res.ok) continue;
    const js = await res.text();
    for (const m of js.matchAll(/["'`](\/(?:api|v1|v2|movie|movies|film|films|episode|episodes|stream|streams|watch|play)[a-z0-9/_-]*)["'`]/gi)) {
      found.add(m[1]);
    }
    for (const m of js.matchAll(/https?:\/\/api\.500phim\.net[^"'`\s)]{0,80}/g)) found.add(m[0]);
  } catch {
    /* bỏ */
  }
}
console.log('\nendpoint nghi ngờ:');
for (const p of [...found].slice(0, 40)) console.log('  ', p);
