// Kiểm tra cổng vào qua URL công khai (tunnel).
const base = process.env.BASE;
const KEY = process.env.TEST_KEY;

const show = (label, res, extra = '') =>
  console.log(
    label.padEnd(24),
    String(res.status).padEnd(4),
    extra || res.headers.get('location') || ''
  );

const home = await fetch(`${base}/`, { redirect: 'manual' });
show('GET /', home);

const login = await fetch(`${base}/api/login`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ key: KEY }),
});
const cookies = login.headers.getSetCookie?.() ?? [];
console.log('POST /api/login'.padEnd(24), String(login.status).padEnd(4), (await login.text()).slice(0, 80));
console.log('  set-cookie:', cookies[0]?.slice(0, 120) || '(không có)');

const jar = cookies[0]?.split(';')[0] ?? '';
const secure = cookies[0]?.includes('Secure') ? 'Secure ✓' : 'KHÔNG Secure';
const host = cookies[0]?.startsWith('__Host-') ? '__Host- ✓' : 'không __Host-';
const same = cookies[0]?.includes('SameSite=Strict') ? 'Strict ✓' : 'SameSite?';
const http = cookies[0]?.includes('HttpOnly') ? 'HttpOnly ✓' : 'KHÔNG HttpOnly';
console.log('  flags:', [secure, host, same, http].join('  '));

const app = await fetch(`${base}/`, { headers: { cookie: jar }, redirect: 'manual' });
show('GET / + cookie', app);

const search = await fetch(`${base}/api/search?q=harry%20potter`, { headers: { cookie: jar } });
const body = await search.json().catch(() => null);
console.log('GET /api/search'.padEnd(24), String(search.status).padEnd(4), `${body?.items?.length ?? '?'} phim`);

const proxy = await fetch(`${base}/api/proxy?url=${encodeURIComponent('https://example.com/')}`, { redirect: 'manual' });
console.log('GET /api/proxy (no auth)'.padEnd(24), String(proxy.status).padEnd(4), '(phải là 401)');

const session = await fetch(`${base}/api/session`, { headers: { cookie: jar } });
console.log('GET /api/session'.padEnd(24), String(session.status).padEnd(4), (await session.text()).slice(0, 80));

const loginPage = await fetch(`${base}/login.html`);
const html = await loginPage.text();
console.log('GET /login.html'.padEnd(24), String(loginPage.status).padEnd(4), html.includes('Nhập key') ? 'trang cổng vào ✓' : 'SAI');
console.log('  CSP:', (loginPage.headers.get('content-security-policy') || 'không có').slice(0, 60));
