// Lọc + phân trang: tổ hợp nào thật sự lọc?
//
//   node scripts/probe-filter-pages.mjs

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

function info(html) {
  const total = (html.match(/\(([\d.,]+)\s*phim\)/i) || [])[1] || '';
  const cards = (html.match(/class="v-thumbnail"/g) || []).length;
  const first = ((html.match(/<h4[^>]*class="[^"]*item-title[^"]*"[^>]*>[\s\S]{0,200}?<a[^>]*>([\s\S]{0,70}?)<\/a>/i) || [])[1] || '')
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return { total, cards, first };
}

const TARGETS = [
  ['cv base', 'https://thungphim.cv/phim-le'],
  ['cv genre', 'https://thungphim.cv/phim-le/?genre=hanh-dong'],
  ['cv genre+region', 'https://thungphim.cv/phim-le/?genre=hanh-dong&region=han-quoc'],
  ['cv genre+region+year', 'https://thungphim.cv/phim-le/?genre=hanh-dong&region=han-quoc&year=2024'],
  ['cv p2 + genre', 'https://thungphim.cv/phim-le/page/2/?genre=hanh-dong'],
  ['cv p2 + qs page', 'https://thungphim.cv/phim-le/?genre=hanh-dong&page=2'],
  ['cv year 2024', 'https://thungphim.cv/phim-le/?year=2024'],
  ['cv region vn', 'https://thungphim.cv/phim-le/?region=viet-nam'],
  ['homes base', 'https://thungphim.homes/phim-le/'],
  ['homes genre qs', 'https://thungphim.homes/phim-le/?genre=hanh-dong'],
  ['homes genre path', 'https://thungphim.homes/hanh-dong/'],
  ['homes region qs', 'https://thungphim.homes/phim-le/?region=han-quoc'],
  ['homes year qs', 'https://thungphim.homes/phim-le/?year=2024'],
  ['homes p2 qs', 'https://thungphim.homes/phim-le/?page=2'],
];

for (const [label, url] of TARGETS) {
  const r = await get(url);
  if (!r.status) { console.log(`${label.padEnd(22)} ERR ${r.error}`); continue; }
  const i = info(r.body);
  console.log(`${label.padEnd(22)} ${r.status} ${String(r.body.length).padStart(7)}B card:${String(i.cards).padStart(3)} total:${i.total.padStart(7)}  ${i.first.slice(0, 34)}`);
  if (r.url !== url) console.log(' '.repeat(23) + '→ ' + r.url);
}
