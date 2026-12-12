// Bóc tách chi tiết một trang danh sách: card, phân trang, bộ lọc.
//
//   node scripts/probe-detail.mjs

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

function between(html, start, len) {
  const i = html.indexOf(start);
  if (i < 0) return null;
  return html.slice(i, i + len);
}

const TARGETS = [
  ['cv-le-1', 'https://thungphim.cv/phim-le'],
  ['cv-le-2', 'https://thungphim.cv/phim-le/page/2/'],
  ['homes-le-1', 'https://thungphim.homes/phim-le'],
  ['homes-all-1', 'https://thungphim.homes/'],
  ['homes-all-2', 'https://thungphim.homes/page/2/'],
];

for (const [label, url] of TARGETS) {
  const r = await get(url);
  console.log(`\n########## ${label}  ${r.status} ${r.body.length}B  ${r.url}`);
  if (!r.status) { console.log('  ERR', r.error); continue; }
  fs.writeFileSync(`debug/detail-${label}.html`, r.body);

  // --- phân trang: lấy mọi href chứa page/trang
  const pag = [...new Set([...r.body.matchAll(/href="([^"]*(?:page|trang)\/?\d+[^"]*)"/gi)].map((m) => m[1]))];
  console.log('  pagination:', pag.slice(0, 8).join(' · ') || '—');

  // --- thẻ <select> trong bộ lọc
  const selects = [...r.body.matchAll(/<select[^>]*>[\s\S]{0,2000}?<\/select>/gi)].map((m) => m[0]);
  console.log('  <select>:', selects.length);
  for (const s of selects.slice(0, 6)) {
    const name = (s.match(/name="([^"]+)"/) || [])[1];
    const opts = [...s.matchAll(/<option[^>]*value="([^"]*)"[^>]*>([^<]*)</gi)].slice(0, 6);
    console.log(`    name=${name}  ${opts.map((o) => `${o[1]}:${o[2].trim()}`).join(' | ')}`);
  }

  // --- form lọc
  const forms = [...r.body.matchAll(/<form[^>]*>[\s\S]{0,3000}?<\/form>/gi)].map((m) => m[0]);
  for (const f of forms.slice(0, 4)) {
    const action = (f.match(/action="([^"]*)"/) || [])[1];
    const inputs = [...f.matchAll(/<input[^>]*name="([^"]+)"[^>]*>/gi)].map((m) => m[1]);
    if (inputs.length) console.log(`    form action=${action} inputs=${inputs.join(',')}`);
  }

  // --- card: tìm khối .v-thumbnail đầu tiên và phần info đi kèm
  const cards = [...r.body.matchAll(/<a[^>]+class="v-thumbnail"[^>]*>[\s\S]{0,900}?<\/a>[\s\S]{0,500}?<\/h4>/gi)];
  console.log('  card .v-thumbnail:', cards.length);
  if (cards[0]) console.log('\n--- card mẫu ---\n' + cards[0][0].replace(/\n\s*/g, '\n').slice(0, 1100));
}
