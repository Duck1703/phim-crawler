// Phân trang của thungphim.homes: mẫu nào thật sự đổi nội dung?
//
//   node scripts/probe-homes-page.mjs

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function get(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    const res = await fetch(url, {
      headers: { 'user-agent': UA, accept: 'text/html,*/*', 'accept-language': 'vi-VN,vi;q=0.9' },
      redirect: 'follow',
      signal: controller.signal,
    });
    return { status: res.status, url: res.url, body: await res.text() };
  } catch (err) {
    return { status: 0, url, body: '', error: err?.name === 'AbortError' ? 'timeout' : err.message };
  } finally {
    clearTimeout(timer);
  }
}

function titles(html) {
  return [...html.matchAll(/<h4[^>]*class="[^"]*item-title[^"]*"[^>]*>[\s\S]{0,240}?<a[^>]*>([\s\S]{0,90}?)<\/a>/gi)]
    .map((m) => m[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

const TARGETS = [
  ['le p1', 'https://thungphim.homes/phim-le/'],
  ['le page/2', 'https://thungphim.homes/phim-le/page/2/'],
  ['le ?page=2', 'https://thungphim.homes/phim-le/?page=2'],
  ['le ?paged=2', 'https://thungphim.homes/phim-le/?paged=2'],
  ['le paged/2', 'https://thungphim.homes/phim-le/paged/2/'],
  ['hanh-dong p1', 'https://thungphim.homes/hanh-dong/'],
  ['hanh-dong ?page=2', 'https://thungphim.homes/hanh-dong/?page=2'],
  ['hanh-dong page/2', 'https://thungphim.homes/hanh-dong/page/2/'],
];

const seen = new Map();
for (const [label, url] of TARGETS) {
  const r = await get(url);
  if (!r.status) { console.log(`${label.padEnd(20)} ERR ${r.error}`); continue; }
  const t = titles(r.body);
  const key = t.slice(0, 6).join('|');
  console.log(`${label.padEnd(20)} ${r.status} ${String(r.body.length).padStart(7)}B  n=${String(t.length).padStart(2)}  ${t.slice(0, 3).join(' · ').slice(0, 76)}`);
  if (seen.has(key)) console.log(' '.repeat(21) + `GIỐNG "${seen.get(key)}"`);
  else seen.set(key, label);
}
