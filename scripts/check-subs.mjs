// Playlist của một phim có track phụ đề mềm không?
//
//   $env:PC_KEY='...'; node scripts/check-subs.mjs <url-phim>

const BASE = process.env.BASE || 'http://127.0.0.1:4600';
const KEY = String(process.env.PC_KEY || '').trim();
const TARGET = process.argv[2] || 'https://www.500phim.net/phim/bong-ma-va-khau-sung';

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

const res = await fetch(`${BASE}/api/best`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', cookie },
  body: JSON.stringify({ url: TARGET }),
});
const data = await res.json();
const best = data.best || {};
console.log(`best ${best.kind} ${best.quality || ''} ${best.label || ''}`);
console.log(`url  ${String(best.url || '').slice(0, 160)}`);
console.log(`alt  ${(data.alternatives || []).length}`);

const proxied = best.url?.startsWith('/api/proxy') ? BASE + best.url : null;
if (!proxied) {
  console.log('không phải HLS qua proxy — bỏ qua');
  process.exit(0);
}

const man = await fetch(proxied, { headers: { cookie } });
const text = await man.text();
console.log(`\nmaster ${man.status} ${text.split('\n').length} dòng`);
for (const line of text.split('\n')) {
  if (/EXT-X-MEDIA|SUBTITLE|\.vtt|\.srt|CLOSED-CAPTION/i.test(line)) console.log('  ' + line.trim().slice(0, 200));
}
if (!/EXT-X-MEDIA/i.test(text)) console.log('  (không có EXT-X-MEDIA — không có track phụ đề rời)');
