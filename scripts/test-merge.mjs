// Kiểm tra gộp thẻ ở hai kệ phim lẻ / phim bộ: có trùng tiêu đề không, mỗi
// trang có đủ phim từ cả ba host không.
//
//   $env:PC_KEY='...'; node scripts/test-merge.mjs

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

function fold(v) {
  return String(v || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .trim();
}

for (const type of ['series', 'single', 'all']) {
  for (const page of [1, 2]) {
    const url = `${BASE}/api/list?type=${type}&page=${page}`;
    const t = Date.now();
    const res = await fetch(url, { headers: { cookie } });
    const data = await res.json();
    const items = data.items || [];
    const keys = items.map((i) => fold(i.title));
    const dupes = keys.filter((k, i) => keys.indexOf(k) !== i);
    const hosts = {};
    for (const i of items) {
      const h = new URL(i.url).hostname;
      hosts[h] = (hosts[h] || 0) + 1;
    }
    console.log(
      `\n${type} trang ${page}  ${Date.now() - t}ms  ${items.length} phim  more=${data.hasMore}  trùng=${dupes.length}`
    );
    console.log(`  host: ${Object.entries(hosts).map(([h, n]) => `${h}:${n}`).join('  ')}`);
    console.log(`  đầu: ${items.slice(0, 4).map((i) => i.title).join(' · ')}`);
  }
}
