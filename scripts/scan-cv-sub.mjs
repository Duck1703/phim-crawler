// Trang xem của cv có kèm file phụ đề rời (`sub`) không?
//
//   $env:PC_KEY='...'; node scripts/scan-cv-sub.mjs [số-phim]

const BASE = process.env.BASE || 'http://127.0.0.1:4600';
const KEY = String(process.env.PC_KEY || '').trim();
const N = Number(process.argv[2] || 6);

const login = await fetch(`${BASE}/api/login`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ key: KEY }),
});
const cookie = (login.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');

const list = await fetch(`${BASE}/api/list?type=all&page=1`, { headers: { cookie } }).then((r) => r.json());
const films = (list.items || [])
  .filter((i) => i.url.includes('thungphim.cv/phim/'))
  .slice(0, N);

console.log(`${films.length} phim cv`);

for (const film of films) {
  const slug = film.url.replace(/\/$/, '').split('/').pop();
  const watchUrl = `https://thungphim.cv/xem-phim/${slug}`;
  const res = await fetch(watchUrl, { headers: { 'user-agent': 'Mozilla/5.0' } });
  const html = await res.text();
  const m = html.match(/"sub"\s*:\s*("(?:[^"\\]|\\.)*")/);
  const raw = m ? JSON.parse(m[1]) : '';
  console.log(`${res.status}  ${film.title.padEnd(34)}  sub=${raw ? raw.slice(0, 100) : '(rỗng)'}`);
}
