// Trang chủ thật của thungphim.homes là /thungphim. Soi nó + main.js.
//
//   node scripts/probe-homes-home.mjs

import fs from 'node:fs';

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function get(url, binary = false) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    const res = await fetch(url, {
      headers: { 'user-agent': UA, accept: '*/*', 'accept-language': 'vi-VN,vi;q=0.9' },
      redirect: 'follow',
      signal: controller.signal,
    });
    if (binary) return { status: res.status, url: res.url, body: Buffer.from(await res.arrayBuffer()) };
    return { status: res.status, url: res.url, body: await res.text() };
  } catch (err) {
    return { status: 0, url, body: '', error: err?.name === 'AbortError' ? 'timeout' : err.message };
  } finally {
    clearTimeout(timer);
  }
}

const r = await get('https://thungphim.homes/thungphim');
console.log('trang chủ:', r.status, r.body.length + 'B', r.url);
fs.writeFileSync('debug/home-homes-real.html', r.body);

const heads = [...r.body.matchAll(/<h([1-3])[^>]*class="([^"]*)"[^>]*>([\s\S]{0,140}?)<\/h\1>/gi)]
  .map((m) => `h${m[1]}.${m[2]} — ${m[3].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim()}`)
  .filter((s) => !s.endsWith('—'));
console.log('headings:');
for (const h of heads.slice(0, 20)) console.log('  ' + h.slice(0, 90));

const counts = {
  'v-thumbnail': (r.body.match(/class="v-thumbnail"/g) || []).length,
  '.html link': (r.body.match(/\/[a-z0-9-]+\.html/g) || []).length,
  'movie-grid': (r.body.match(/movie-grid/g) || []).length,
  'cards-row': (r.body.match(/cards-row/g) || []).length,
  'swiper': (r.body.match(/swiper/g) || []).length,
};
console.log('đếm:', counts);

const js = await get('https://thungphim.homes/wp-content/themes/rophim-2/assets/js/main.js?ver=1777272206');
console.log('\nmain.js:', js.status, js.body.length + 'B');
fs.writeFileSync('debug/homes-main.js', js.body);
const acts = [...new Set([...js.body.matchAll(/action['"]?\s*[:=]\s*['"]([a-z_]+)['"]/g)].map((m) => m[1]))];
console.log('action trong main.js:', acts.join(' · ') || '—');
const eps = [...new Set([...js.body.matchAll(/(?:\/wp-json\/[^'"`\s]{0,80}|admin-ajax\.php)/g)].map((m) => m[0]))];
console.log('endpoint:', eps.join(' · ') || '—');
