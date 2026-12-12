// Kiểm các mẫu URL danh sách: trạng thái, tiêu đề, số card, phim đầu tiên.
//
//   node scripts/probe-patterns.mjs

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function get(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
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

function summarise(html) {
  const title = ((html.match(/<title>([^<]*)<\/title>/i) || [])[1] || '').trim().slice(0, 52);
  const cards = (html.match(/class="v-thumbnail"/g) || []).length;
  const first =
    (html.match(/<h4[^>]*class="[^"]*item-title[^"]*"[^>]*>[\s\S]{0,220}?<a[^>]*>([\s\S]{0,80}?)<\/a>/i) || [])[1] ||
    '';
  const total = (html.match(/(\d[\d.,]*)\s*(?:phim|bộ phim|kết quả)/i) || [])[0] || '';
  return { title, cards, first: first.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim(), total };
}

const TARGETS = [
  // cv
  ['cv /phim-le', 'https://thungphim.cv/phim-le'],
  ['cv /phim-bo', 'https://thungphim.cv/phim-bo'],
  ['cv /phim-le/p3', 'https://thungphim.cv/phim-le/page/3/'],
  ['cv /phim-le/p40', 'https://thungphim.cv/phim-le/page/40/'],
  ['cv /phim-le/p400', 'https://thungphim.cv/phim-le/page/400/'],
  ['cv /the-loai/hanh-dong', 'https://thungphim.cv/the-loai/hanh-dong'],
  ['cv /the-loai/hanh-dong/p5', 'https://thungphim.cv/the-loai/hanh-dong/page/5/'],
  ['cv /quoc-gia/viet-nam', 'https://thungphim.cv/quoc-gia/viet-nam'],
  ['cv ?year', 'https://thungphim.cv/phim-le?year=2025'],
  // homes
  ['homes /phim-le', 'https://thungphim.homes/phim-le/'],
  ['homes /phim-le/p2', 'https://thungphim.homes/phim-le/page/2/'],
  ['homes /phim-bo', 'https://thungphim.homes/phim-bo/'],
  ['homes /hanh-dong', 'https://thungphim.homes/hanh-dong/'],
  ['homes /hanh-dong/p2', 'https://thungphim.homes/hanh-dong/page/2/'],
  ['homes /page/2', 'https://thungphim.homes/page/2/'],
  ['homes /page/300', 'https://thungphim.homes/page/300/'],
  ['homes /the-loai/hanh-dong', 'https://thungphim.homes/the-loai/hanh-dong/'],
];

for (const [label, url] of TARGETS) {
  const r = await get(url);
  if (!r.status) { console.log(`${label.padEnd(24)} ERR ${r.error}`); continue; }
  const s = summarise(r.body);
  console.log(
    `${label.padEnd(24)} ${r.status} ${String(r.body.length).padStart(7)}B card:${String(s.cards).padStart(3)}  ${s.title.padEnd(52)} | ${s.first.slice(0, 28)} ${s.total}`
  );
  if (r.url !== url) console.log(' '.repeat(25) + '→ ' + r.url);
}
