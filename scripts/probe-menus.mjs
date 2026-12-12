// Menu thể loại / quốc gia trên cả hai site + thử vài slug quốc gia.
//
//   node scripts/probe-menus.mjs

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

function pairs(html, prefix) {
  const out = new Map();
  const re = new RegExp(`<a[^>]+href="(?:https?:\\/\\/[^"/]+)?\\/${prefix}\\/([a-z0-9-]+)\\/?"[^>]*>([\\s\\S]{0,80}?)<\\/a>`, 'gi');
  for (const m of html.matchAll(re)) {
    const label = m[2].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
    if (label && !out.has(m[1])) out.set(m[1], label);
  }
  return out;
}

for (const [name, file] of [['cv', 'debug/home-cv.html'], ['homes', 'debug/home-homes-real.html']]) {
  let html = '';
  try { html = fs.readFileSync(file, 'utf8'); } catch { continue; }
  const g = pairs(html, 'the-loai');
  const c = pairs(html, 'quoc-gia');
  const y = [...new Set([...html.matchAll(/href="(?:https?:\/\/[^"/]+)?\/(?:nam|phim-nam)\/(\d{4})/g)].map((m) => m[1]))];
  console.log(`\n### ${name} — thể loại ${g.size} · quốc gia ${c.size} · năm ${y.length}`);
  console.log('  thể loại:', [...g.entries()].slice(0, 12).map(([s, l]) => `${s}=${l}`).join(' | '));
  console.log('  quốc gia:', [...c.entries()].slice(0, 12).map(([s, l]) => `${s}=${l}`).join(' | '));
  console.log('  năm:', y.slice(0, 8).join(' '));
}

// Thử slug quốc gia phổ biến trên cả hai site.
const COUNTRIES = ['viet-nam', 'au-my', 'han-quoc', 'trung-quoc', 'nhat-ban', 'thai-lan', 'anh', 'phap', 'dai-loan', 'hong-kong', 'an-do'];
const GENRES = ['hanh-dong', 'kinh-di', 'tinh-cam', 'hai-huoc', 'hoat-hinh', 'vien-tuong', 'tam-ly', 'hinh-su', 'phieu-luu', 'co-trang'];

for (const [label, base, pattern] of [
  ['cv', 'https://thungphim.cv', (p) => `/the-loai/${p}`],
  ['homes', 'https://thungphim.homes', (p) => `/${p}/`],
]) {
  console.log(`\n### ${label} — quốc gia`);
  const out = [];
  for (const slug of COUNTRIES) {
    const url = base + (label === 'cv' ? `/quoc-gia/${slug}` : `/quoc-gia/${slug}/`);
    const r = await get(url);
    const n = (r.body.match(/class="v-thumbnail"/g) || []).length;
    out.push(`${slug}:${r.status}/${n}`);
  }
  console.log('  ' + out.join(' '));

  console.log(`### ${label} — thể loại`);
  const out2 = [];
  for (const slug of GENRES) {
    const r = await get(base + pattern(slug));
    const n = (r.body.match(/class="v-thumbnail"/g) || []).length;
    out2.push(`${slug}:${r.status}/${n}`);
  }
  console.log('  ' + out2.join(' '));
}
