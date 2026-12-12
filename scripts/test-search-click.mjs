// Tìm kiếm → bấm kết quả → /api/best. Kiểm tra đường đi thật của người xem.
//
//   $env:PC_KEY='...'; node scripts/test-search-click.mjs

const BASE = process.env.BASE || 'http://127.0.0.1:4600';
const KEY = String(process.env.PC_KEY || '').trim();

const login = await fetch(`${BASE}/api/login`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ key: KEY }),
});
const cookie = (login.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');

for (const q of ['phàm nhân tu tiên', 'bóng ma và khẩu súng', 'conan']) {
  const t = Date.now();
  const data = await fetch(`${BASE}/api/search?q=${encodeURIComponent(q)}`, { headers: { cookie } }).then((r) => r.json());
  const first = data.items?.[0];
  console.log(`\n"${q}"  ${Date.now() - t}ms  tổng=${data.total}  nguồn=${data.sources?.map((s) => `${s.id}:${s.ok ? s.count : 'LỖI'}`).join(' ')}`);
  console.log(`  đầu: ${data.items?.slice(0, 3).map((i) => i.title).join(' · ')}`);
  if (!first) continue;
  const host = new URL(first.url).hostname;
  const res = await fetch(`${BASE}/api/best`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ url: first.url }),
  });
  const best = await res.json().catch(() => null);
  console.log(
    `  bấm "${first.title}" (${host}) → ${res.status}  best=${best?.best?.kind}/${best?.best?.quality || '—'}  tập=${best?.episodes?.length ?? '—'}  masks=${best?.masks?.length ?? 0}`
  );
}
