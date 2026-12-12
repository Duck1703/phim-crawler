// Kiểm tra cổng vào: không rò file auth/, traversal, và phân quyền route.
const base = 'http://localhost:4600';
const KEY = process.env.TEST_KEY;

const paths = [
  '/auth/keys.json',
  '/auth/secret',
  '/../auth/keys.json',
  '/%2e%2e/auth/keys.json',
  '/..%2fauth%2fkeys.json',
  '/public/../auth/keys.json',
  '/login.js',
  '/app.js',
];

const looksLikeSecret = (body) =>
  /"salt"|"hash"/.test(body) || /^[0-9a-f]{64}$/.test(body.trim());

const login = await fetch(`${base}/api/login`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ key: KEY }),
});
const jar = (login.headers.getSetCookie?.() ?? [])[0]?.split(';')[0] ?? '';
console.log('login', login.status, jar ? 'có cookie' : 'KHÔNG có cookie');

for (const p of paths) {
  const res = await fetch(base + p, { headers: { cookie: jar }, redirect: 'manual' });
  const body = await res.text();
  const verdict = looksLikeSecret(body) ? 'RÒ RỈ' : 'ok';
  console.log(String(res.status).padEnd(4), p.padEnd(26), verdict, body.slice(0, 26).replace(/\n/g, ' '));
}

const logout = await fetch(`${base}/api/logout`, { method: 'POST', headers: { cookie: jar } });
console.log('logout', logout.status);
