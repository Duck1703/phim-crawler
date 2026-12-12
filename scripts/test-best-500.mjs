// /api/best trên máy chủ cục bộ: phim 500phim, phim lẻ, đổi tập.
//
//   $env:PC_KEY='...'; node scripts/test-best-500.mjs

const BASE = process.env.BASE || 'http://127.0.0.1:4600';
const KEY = String(process.env.PC_KEY || '').trim();
if (!KEY) {
  console.error('thiếu PC_KEY');
  process.exit(1);
}

const login = await fetch(`${BASE}/api/login`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ key: KEY }),
});
const cookie = (login.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
console.log(`login ${login.status}`);

async function best(url) {
  const t = Date.now();
  const res = await fetch(`${BASE}/api/best`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ url }),
  });
  const data = await res.json().catch(() => null);
  console.log(`\n${url}`);
  console.log(`  ${res.status} ${Date.now() - t}ms  ok=${data?.ok}  error=${data?.error || '—'}`);
  if (data?.best) {
    console.log(
      `  best: ${data.best.kind} q=${data.best.quality || '—'} blocked=${data.best.blocked} ${String(data.best.url).slice(0, 80)}`
    );
  }
  console.log(`  alt: ${(data?.alternatives || []).map((a) => `${a.kind}/${a.quality || '—'}${a.blocked ? '/blocked' : ''}`).join(', ') || '—'}`);
  console.log(`  masks=${JSON.stringify(data?.masks)}  episodes=${data?.episodes?.length ?? '—'}  languages=${data?.languages?.length ?? '—'}`);
  if (data?.page) console.log(`  page: ${data.page.title} | ${data.page.poster ? 'poster ok' : 'không poster'}`);
  if (data?.episodes?.length) console.log(`  tập: ${data.episodes.slice(0, 3).map((e) => e.label).join(', ')} …`);
  if (data?.note) console.log(`  note: ${data.note}`);
  return data;
}

/* 1. phim bộ 500phim: trang thông tin */
const series = await best('https://www.500phim.net/phim/pham-nhan-tu-tien');

/* 2. phim lẻ 500phim */
await best('https://www.500phim.net/phim/bong-ma-va-khau-sung');

/* 3. đổi tập: trang xem */
await best('https://www.500phim.net/xem-phim/pham-nhan-tu-tien.1079937');

/* 4. một phim lấy từ /api/list để chắc chắn đường dẫn card chạy được */
const list = await fetch(`${BASE}/api/list?type=series&page=1`, { headers: { cookie } }).then((r) => r.json());
const fromList = list.items?.find((item) => /500phim\.net/.test(item.url));
if (fromList) await best(fromList.url);
else console.log('\nkhông có card 500phim trong trang đầu');

/* 5. proxy: manifest của luồng vừa chọn có qua được không */
const chosen = series?.best?.url;
if (chosen && /^https?:/.test(chosen) && series.best.kind === 'hls') {
  const proxied = `${BASE}/api/proxy?url=${encodeURIComponent(chosen)}`;
  const t = Date.now();
  const res = await fetch(proxied, { headers: { cookie } });
  const body = await res.text();
  console.log(`\nproxy ${res.status} ${Date.now() - t}ms  ${body.split('\n').length} dòng`);
  console.log(`  đầu: ${body.slice(0, 160).replace(/\n/g, ' | ')}`);
}
