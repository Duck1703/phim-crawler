// Soi nhanh 500phim.net: trang chủ, link phim, script, player.
//
//   node scripts/probe-500phim.mjs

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
    return { status: res.status, url: res.url, body: await res.text(), headers: res.headers };
  } catch (err) {
    return { status: 0, url, body: '', error: err?.name === 'AbortError' ? 'timeout' : err.message };
  } finally {
    clearTimeout(timer);
  }
}

const home = await get('https://www.500phim.net/');
console.log(`home ${home.status} ${home.body.length}B  ${home.url}`);
if (home.status !== 200) {
  console.log(home.error || home.body.slice(0, 400));
  process.exit(1);
}
fs.mkdirSync('debug', { recursive: true });
fs.writeFileSync('debug/500phim-home.html', home.body, 'utf8');

const title = (home.body.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '';
console.log('title:', title.replace(/\s+/g, ' ').trim());

const generator = [...home.body.matchAll(/<meta[^>]+name=["']generator["'][^>]+content=["']([^"']+)/gi)].map((m) => m[1]);
console.log('generator:', generator.join(', ') || '—');

const scripts = [...new Set([...home.body.matchAll(/<script[^>]+src=["']([^"']+)/gi)].map((m) => m[1]))];
console.log('scripts:', scripts.slice(0, 12).join('\n         '));

const hrefs = [...new Set([...home.body.matchAll(/href=["']([^"']+)["']/gi)].map((m) => m[1]))];
const buckets = new Map();
for (const href of hrefs) {
  const path = href.replace(/^https?:\/\/[^/]+/i, '').split('?')[0];
  const seg = path.split('/').filter(Boolean)[0] || '/';
  buckets.set(seg, (buckets.get(seg) || 0) + 1);
}
console.log('\nhref buckets:');
for (const [seg, n] of [...buckets.entries()].sort((a, b) => b[1] - a[1]).slice(0, 14)) {
  console.log(`  ${String(n).padStart(3)}  ${seg}`);
}

console.log('\nsample hrefs:');
for (const href of hrefs.slice(0, 40)) console.log('  ', href.slice(0, 90));

const m3u8 = home.body.match(/https?:\/\/[^"'\s]+\.m3u8[^"'\s]*/i);
console.log('\nm3u8 in home:', m3u8 ? m3u8[0].slice(0, 120) : '—');
