// Bản đang chạy trên Vercel có adapter nào, và trang chủ gộp được bao nhiêu phim?
//
//   $env:PC_KEY='...'; node scripts/check-live.mjs

const BASE = process.env.BASE || 'https://phim-crawler.vercel.app';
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

async function get(path) {
  const t = Date.now();
  const res = await fetch(BASE + path, { headers: { cookie } });
  const data = await res.json().catch(() => null);
  return { status: res.status, ms: Date.now() - t, data };
}

const adapters = await get('/api/adapters');
const list = adapters.data?.adapters || adapters.data || [];
console.log(`/api/adapters ${adapters.status} ${adapters.ms}ms -> ${Array.isArray(list) ? list.map((a) => a.id || a).join(', ') : JSON.stringify(adapters.data).slice(0, 200)}`);

const home = await get('/api/home');
console.log(`/api/home ${home.status} ${home.ms}ms -> shelves=${home.data?.shelves?.length ?? '—'}`);
for (const s of (home.data?.shelves || []).slice(0, 3)) {
  console.log(`  ${s.title}: ${s.items?.length ?? 0} phim · ${(s.items || []).slice(0, 3).map((i) => i.title).join(' · ')}`);
}
