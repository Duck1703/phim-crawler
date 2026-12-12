// Bao nhiêu card trong /api/list đến từ 500phim (theo host của URL)?
//
//   $env:PC_KEY='...'; node scripts/test-list-hosts.mjs

const BASE = process.env.BASE || 'http://127.0.0.1:4600';
const KEY = String(process.env.PC_KEY || '').trim();

const login = await fetch(`${BASE}/api/login`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ key: KEY }),
});
const cookie = (login.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');

for (const query of ['type=all&page=1', 'type=all&page=2', 'type=series&page=1', 'type=single&page=1', 'genre=hanh-dong&page=1']) {
  const data = await fetch(`${BASE}/api/list?${query}`, { headers: { cookie } }).then((r) => r.json());
  const hosts = new Map();
  for (const item of data.items || []) {
    const host = new URL(item.url).hostname.replace(/^www\./, '');
    hosts.set(host, (hosts.get(host) || 0) + 1);
  }
  const years = (data.items || []).filter((i) => i.year).length;
  const eps = (data.items || []).filter((i) => i.episode).length;
  const quality = (data.items || []).filter((i) => i.quality).length;
  console.log(
    `${query.padEnd(24)} items=${data.items?.length} more=${data.hasMore} năm=${years} tập=${eps} chất lượng=${quality}  ${[...hosts.entries()].map(([h, n]) => `${h}:${n}`).join(' ')}`
  );
}
