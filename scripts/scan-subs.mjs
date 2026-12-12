// Có phim nào phát track phụ đề rời (.vtt) không, hay tất cả đều là phụ đề burn?
//
//   $env:PC_KEY='...'; node scripts/scan-subs.mjs [số-phim-mỗi-host]

const BASE = process.env.BASE || 'http://127.0.0.1:4600';
const KEY = String(process.env.PC_KEY || '').trim();
const PER_HOST = Number(process.argv[2] || 3);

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

const list = await fetch(`${BASE}/api/list?type=all&page=1`, { headers: { cookie } }).then((r) => r.json());
const byHost = new Map();
for (const item of list.items || []) {
  const host = new URL(item.url).hostname;
  const bucket = byHost.get(host) || [];
  if (bucket.length < PER_HOST) bucket.push(item);
  byHost.set(host, bucket);
}

for (const [host, items] of byHost) {
  for (const item of items) {
    const res = await fetch(`${BASE}/api/best`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ url: item.url }),
    });
    const data = await res.json().catch(() => null);
    const best = data?.best;
    if (!best?.url) {
      console.log(`${host}  ${item.title}  -> không có stream`);
      continue;
    }
    if (best.kind !== 'hls') {
      console.log(`${host}  ${item.title}  -> ${best.kind}`);
      continue;
    }
    let master = '';
    try {
      const man = await fetch(best.url, { headers: { 'user-agent': 'Mozilla/5.0' } });
      master = await man.text();
    } catch (err) {
      console.log(`${host}  ${item.title}  -> lỗi tải master: ${err.message}`);
      continue;
    }
    const media = master.split('\n').filter((l) => /EXT-X-MEDIA/i.test(l));
    const subs = media.filter((l) => /SUBTITLES|CLOSED-CAPTION/i.test(l));
    console.log(
      `${host}  ${item.title}  ${best.quality || ''}  -> ${subs.length ? 'CÓ phụ đề rời' : 'không'}${media.length ? ` (${media.length} EXT-X-MEDIA)` : ''}`
    );
    for (const line of subs) console.log('    ' + line.trim().slice(0, 220));
  }
}
