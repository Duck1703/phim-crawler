// Trang xem có object phim đầy đủ không (không cần has_m3u8)?
//
//   node scripts/probe-500phim-15.mjs

import fs from 'node:fs';

const html = fs.readFileSync('debug/500phim-watch.html', 'utf8');

const flight = [...html.matchAll(/self\.__next_f\.push\(\[1,"((?:[^"\\]|\\.)*)"\]\)/g)]
  .map((m) => {
    try {
      return JSON.parse(`"${m[1]}"`);
    } catch {
      return '';
    }
  })
  .join('');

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

const found = [];
const walk = (node, depth = 0) => {
  if (depth > 40 || node == null) return;
  if (Array.isArray(node)) {
    for (const item of node) walk(item, depth + 1);
    return;
  }
  if (typeof node === 'object') {
    if (Array.isArray(node.episodes) && node.slug && node.name) found.push(node);
    for (const value of Object.values(node)) walk(value, depth + 1);
  }
};
for (const row of rows) walk(row);

console.log('movie objects:', found.length);
for (const movie of found) {
  const counts = new Map();
  for (const ep of movie.episodes) counts.set(`${ep.server}·${ep.type}`, (counts.get(`${ep.server}·${ep.type}`) || 0) + 1);
  console.log(`\n${movie.name}  episodes=${movie.episodes.length}  keys=${Object.keys(movie).length}`);
  console.log('  servers:', [...counts.entries()].map(([k, v]) => `${k}=${v}`).join(', '));
  console.log('  has_m3u8:', movie.has_m3u8, '| year:', movie.publish_year, '| poster:', String(movie.poster).slice(0, 60));
  console.log('  categories:', JSON.stringify(movie.categories)?.slice(0, 120));
  console.log('  regions:', JSON.stringify(movie.regions)?.slice(0, 160));
}
