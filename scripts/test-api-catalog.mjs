// Kiểm ba endpoint danh mục qua HTTP thật, có đăng nhập.
//
//   node scripts/test-api-catalog.mjs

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
const raw = login.headers.getSetCookie?.() || [];
const cookie = raw.map((c) => c.split(';')[0]).join('; ') || (login.headers.get('set-cookie') || '').split(';')[0];
console.log(`login ${login.status} cookie=${cookie ? 'yes' : 'no'}`);
if (!login.ok) {
  console.log(await login.text());
  process.exit(1);
}

const get = async (path) => {
  const t = Date.now();
  const res = await fetch(`${BASE}${path}`, { headers: { cookie } });
  const body = await res.json().catch(() => null);
  return { status: res.status, ms: Date.now() - t, body };
};

const home = await get('/api/home');
console.log(`\n/api/home  ${home.status}  ${home.ms}ms  shelves=${home.body?.shelves?.length ?? '—'}`);
for (const s of home.body?.shelves || []) {
  console.log(`   ${String(s.items.length).padStart(2)}  ${s.label.padEnd(18)} ${s.items.slice(0, 3).map((i) => i.title).join(' · ').slice(0, 64)}`);
}

const facets = await get('/api/facets');
console.log(
  `\n/api/facets ${facets.status}  ${facets.ms}ms  genres=${facets.body?.genres?.length} regions=${facets.body?.regions?.length} years=${facets.body?.years?.length} tabs=${facets.body?.tabs?.length}`
);
console.log('   tabs:', (facets.body?.tabs || []).map((t) => t.label).join(' · '));

for (const path of [
  '/api/list?type=all&page=1',
  '/api/list?type=series&page=2',
  '/api/list?genre=hanh-dong&page=1',
  '/api/list?genre=hanh-dong&region=han-quoc&year=2024&page=1',
]) {
  const r = await get(path);
  const items = r.body?.items || [];
  console.log(`\n${path}  ${r.status}  ${r.ms}ms  items=${items.length}  total=${r.body?.total ?? '—'}  more=${r.body?.hasMore}`);
  for (const it of items.slice(0, 3)) {
    console.log(`   · ${it.title.slice(0, 30).padEnd(30)} ${String(it.year || '—').padEnd(5)} ${(it.poster || '').slice(0, 34)}`);
  }
}
