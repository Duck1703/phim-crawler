// Bóc flight payload của Next.js: mỗi dòng "<id>:<json>". Tìm object phim.
//
//   node scripts/probe-500phim-11.mjs

import fs from 'node:fs';

const rsc = fs.readFileSync('debug/500phim-detail-rsc.txt', 'utf8');

console.log('độ dài', rsc.length, 'số dòng', rsc.split('\n').length);
console.log('--- 300 ký tự đầu ---');
console.log(JSON.stringify(rsc.slice(0, 300)));

const rows = [];
for (const line of rsc.split('\n')) {
  const match = line.match(/^([0-9a-f]+):(.*)$/s);
  if (!match) continue;
  let value = null;
  try {
    value = JSON.parse(match[2]);
  } catch {
    continue;
  }
  rows.push({ id: match[1], value });
}
console.log(`\nJSON rows: ${rows.length}`);

function walk(node, visit, depth = 0) {
  if (depth > 40 || node == null) return;
  if (Array.isArray(node)) {
    for (const item of node) walk(item, visit, depth + 1);
    return;
  }
  if (typeof node === 'object') {
    visit(node);
    for (const value of Object.values(node)) walk(value, visit, depth + 1);
  }
}

const movies = [];
for (const row of rows) {
  walk(row.value, (node) => {
    if (node && typeof node === 'object' && 'has_m3u8' in node && 'slug' in node && 'name' in node) {
      movies.push(node);
    }
  });
}

console.log(`movie objects: ${movies.length}`);
for (const movie of movies) {
  console.log('\n===', movie.name, '===');
  console.log('keys:', Object.keys(movie).join(', '));
  for (const key of ['id', 'slug', 'origin_name', 'publish_year', 'type', 'quality', 'language', 'episode_current', 'episode_total', 'has_m3u8', 'imdb_rating', 'view_total']) {
    console.log(`  ${key}: ${JSON.stringify(movie[key])?.slice(0, 120)}`);
  }
  for (const key of ['genres', 'countries', 'category', 'country', 'casts', 'actors', 'directors']) {
    if (movie[key] !== undefined) console.log(`  ${key}: ${JSON.stringify(movie[key]).slice(0, 400)}`);
  }
  console.log('  episodes:', Array.isArray(movie.episodes) ? movie.episodes.length : '—');
  console.log('  servers:', Array.isArray(movie.episodes) ? [...new Set(movie.episodes.map((e) => e.server))].join(' | ') : '—');
  console.log('  description:', String(movie.description || '').slice(0, 160));
}
