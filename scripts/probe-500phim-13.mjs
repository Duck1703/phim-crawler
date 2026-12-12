// Kiểm tra cuối: watch page có movie object, badge tập trên card, link thể loại.
//
//   node scripts/probe-500phim-13.mjs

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
      rows.push(JSON.parse(match[2]));
    } catch {
      /* bỏ */
    }
  }
  return rows;
}

function findObjects(html, predicate) {
  const found = [];
  const walk = (node, depth = 0) => {
    if (depth > 40 || node == null) return;
    if (Array.isArray(node)) {
      for (const item of node) walk(item, depth + 1);
      return;
    }
    if (typeof node === 'object') {
      if (predicate(node)) found.push(node);
      for (const value of Object.values(node)) walk(value, depth + 1);
    }
  };
  for (const row of rowsOf(flightOf(html))) walk(row);
  return found;
}

/* ---------- 1. watch page ---------- */
const watch = fs.readFileSync('debug/500phim-watch.html', 'utf8');
const initials = findObjects(watch, (o) => 'link' in o && 'movieId' in o && 'server' in o);
console.log('=== initialEpisode ===');
for (const ep of initials) {
  console.log(JSON.stringify({ id: ep.id, name: ep.name, server: ep.server, type: ep.type, link: String(ep.link).slice(0, 90), movieId: ep.movieId }));
}
const watchMovies = findObjects(watch, (o) => 'has_m3u8' in o && 'episodes' in o);
console.log(`movie object trên watch page: ${watchMovies.length}`);
if (watchMovies[0]) {
  const m = watchMovies[0];
  console.log('  name:', m.name, '| episodes:', m.episodes.length, '| year:', m.publish_year);
  const counts = new Map();
  for (const ep of m.episodes) counts.set(ep.server, (counts.get(ep.server) || 0) + 1);
  console.log('  servers:', [...counts.entries()].map(([k, v]) => `${k}=${v}`).join(', '));
}

/* ---------- 2. badge trên card phim bộ ---------- */
const series = fs.readFileSync('debug/500phim-list-phim-bo.html', 'utf8');
const firstCards = [...series.matchAll(/<a class="v-thumbnail" href="\/phim\/[^"]+">([\s\S]{0,900}?)<\/a>/g)].slice(0, 3);
console.log('\n=== badge card phim bộ ===');
for (const m of firstCards) console.log(m[1].replace(/\s+/g, ' ').slice(0, 420), '\n');

/* ---------- 3. thể loại trên trang chi tiết ---------- */
const detail = fs.readFileSync('debug/500phim-detail.html', 'utf8');
const genreLinks = [...new Set([...detail.matchAll(/href="\/the-loai\/([^"]+)"/g)].map((m) => m[1]))];
const regionLinks = [...new Set([...detail.matchAll(/href="\/quoc-gia\/([^"]+)"/g)].map((m) => m[1]))];
console.log('=== thể loại / quốc gia trên detail ===');
console.log('  the-loai:', genreLinks.join(', '));
console.log('  quoc-gia:', regionLinks.join(', '));

/* ---------- 4. tìm kiếm: có phân trang? ---------- */
const search = await get('https://www.500phim.net/tim-kiem?q=avatar');
const searchPages = [...new Set([...search.body.matchAll(/href="\/tim-kiem\?[^"]*page=(\d+)/g)].map((m) => m[1]))];
console.log('\n=== tìm kiếm avatar ===');
console.log('  phân trang:', searchPages.slice(0, 6).join(', ') || '—');
const sCards = [...search.body.matchAll(/<a class="v-thumbnail" href="\/phim\/([^"]+)"/g)].map((m) => m[1]);
console.log('  cards:', sCards.length);
