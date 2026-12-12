// Xem /api/best trả gì từ một máy không ở Việt Nam (Vercel).
//
//   node scripts/test-api-best.mjs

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

const list = await fetch(`${BASE}/api/list?type=single&page=1`, { headers: { cookie } }).then((r) => r.json());
const film = list.items?.[0];
console.log(`film: ${film?.title}  ${film?.url}`);

const t = Date.now();
const res = await fetch(`${BASE}/api/best`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', cookie },
  body: JSON.stringify({ url: film.url }),
});
const data = await res.json().catch(() => null);
console.log(`/api/best ${res.status} ${Date.now() - t}ms`);
console.log(
  JSON.stringify(
    {
      ok: data?.ok,
      error: data?.error,
      best: data?.best && { kind: data.best.kind, quality: data.best.quality, blocked: data.best.blocked, url: String(data.best.url).slice(0, 80) },
      alternatives: (data?.alternatives || []).map((a) => `${a.kind}/${a.quality || '—'}${a.blocked ? '/blocked' : ''}`),
      masks: data?.masks,
      episodes: data?.episodes?.length,
      languages: data?.languages?.length,
      note: data?.note,
    },
    null,
    2
  )
);
