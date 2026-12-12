// Tập theo server, phim lẻ, trang cuối, và link của server khác.
//
//   node scripts/probe-500phim-12.mjs

import fs from 'node:fs';

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function get(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25000);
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

function flightOf(html) {
  return [...html.matchAll(/self\.__next_f\.push\(\[1,"((?:[^"\\]|\\.)*)"\]\)/g)]
    .map((m) => {
      try {
        return JSON.parse(`"${m[1]}"`);
      } catch {
        return '';
      }
    })
    .join('');
}

function rowsOf(flight) {
  const rows = [];
  for (const line of flight.split('\n')) {
    const match = line.match(/^([0-9a-f]+):(.*)$/s);
    if (!match) continue;
    try {
      rows.push({ id: match[1], value: JSON.parse(match[2]) });
    } catch {
      /* dòng text, bỏ */
    }
  }
  return rows;
}

function findMovie(html) {
  const rows = rowsOf(flightOf(html));
  let hit = null;
  const walk = (node, depth = 0) => {
    if (hit || depth > 40 || node == null) return;
    if (Array.isArray(node)) {
      for (const item of node) walk(item, depth + 1);
      return;
    }
    if (typeof node === 'object') {
      if ('has_m3u8' in node && 'slug' in node && 'name' in node) {
        hit = node;
        return;
      }
      for (const value of Object.values(node)) walk(value, depth + 1);
    }
  };
  for (const row of rows) walk(row.value);
  return hit;
}

/* ---------- 1. server / type của từng tập ---------- */
const detail = fs.readFileSync('debug/500phim-detail.html', 'utf8');
const movie = findMovie(detail);
const counts = new Map();
for (const ep of movie.episodes) {
  const key = `${ep.server} · ${ep.type || '?'}`;
  counts.set(key, (counts.get(key) || 0) + 1);
}
console.log('=== server · type ===');
for (const [key, n] of counts) console.log(`  ${String(n).padStart(4)}  ${key}`);

console.log('\nthể loại:', JSON.stringify(movie.categories)?.slice(0, 300));
console.log('quốc gia:', JSON.stringify(movie.regions)?.slice(0, 300));
console.log('diễn viên:', (movie.actors || []).map((a) => a.name).slice(0, 6).join(', '));
console.log('hãng:', JSON.stringify(movie.studios)?.slice(0, 200));
console.log('tags:', JSON.stringify(movie.tags)?.slice(0, 200));

const tm = movie.episodes.find((e) => e.server === '500 (Thuyết Minh)');
const emb = movie.episodes.find((e) => e.type === 'embed');
for (const ep of [tm, emb].filter(Boolean)) {
  const url = `https://www.500phim.net/xem-phim/${movie.slug}.${ep.id}`;
  const r = await get(url);
  const initial = (() => {
    const flight = flightOf(r.body);
    const i = flight.indexOf('"initialEpisode"');
    if (i < 0) return null;
    const m = flight.slice(i, i + 700).match(/"link":"((?:[^"\\]|\\.)*)"/);
    return m ? m[1].replace(/\\\//g, '/') : null;
  })();
  console.log(`\n${ep.server} · ${ep.type} · ${url}`);
  console.log(`  ${r.status}  link=${initial || '—'}`);
}

/* ---------- 2. phim lẻ ---------- */
const single = await get('https://www.500phim.net/phim/bong-ma-va-khau-sung');
const singleMovie = single.status === 200 ? findMovie(single.body) : null;
console.log(`\n=== phim lẻ ${single.status} ===`);
if (singleMovie) {
  console.log('  name:', singleMovie.name, '| type:', singleMovie.type, '| year:', singleMovie.publish_year);
  console.log('  quality:', singleMovie.quality, '| lang:', singleMovie.language);
  console.log('  episode_current:', singleMovie.episode_current);
  console.log('  episodes:', singleMovie.episodes.length, JSON.stringify(singleMovie.episodes.slice(0, 3)));
  fs.writeFileSync('debug/500phim-detail-single.html', single.body, 'utf8');
}

/* ---------- 3. trang cuối ---------- */
const list = fs.readFileSync('debug/500phim-list-phim-le.html', 'utf8');
const pages = [...list.matchAll(/href="\/phim-le\?_rsc=[^"]*?&amp;page=(\d+)"/g)].map((m) => Number(m[1]));
console.log('\n=== phân trang phim-lẻ ===');
console.log('  page lớn nhất trong HTML:', Math.max(...pages));
const last = Math.max(...pages);
const lastPage = await get(`https://www.500phim.net/phim-le?page=${last}`);
const lastCards = new Set([...lastPage.body.matchAll(/href="\/phim\/([^"]+)"/g)].map((m) => m[1])).size;
console.log(`  page=${last} -> ${lastPage.status}  cards=${lastCards}`);
const beyond = await get(`https://www.500phim.net/phim-le?page=${last + 1}`);
const beyondCards = new Set([...beyond.body.matchAll(/href="\/phim\/([^"]+)"/g)].map((m) => m[1])).size;
console.log(`  page=${last + 1} -> ${beyond.status}  cards=${beyondCards}`);
