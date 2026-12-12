// Đo thời gian và kiểm tra gộp ba nguồn ở tầng catalog.
//
//   node scripts/test-catalog3.mjs

import { loadHome, loadList, loadFacets } from '../lib/catalog.js';

const line = (label, value) => console.log(`  ${label.padEnd(14)} ${value}`);

let t = Date.now();
const home = await loadHome();
console.log(`=== /api/home  ${Date.now() - t}ms  shelves=${home.shelves.length} ===`);
for (const shelf of home.shelves) {
  const sources = new Set(shelf.items.map((item) => item._adapter || '?'));
  line(shelf.label, `${String(shelf.items.length).padStart(2)} phim · ${shelf.items.slice(0, 3).map((i) => i.title).join(' · ')}`);
}

console.log('\n=== /api/list ===');
for (const query of [
  { type: 'all', page: 1 },
  { type: 'all', page: 2 },
  { type: 'series', page: 1 },
  { genre: 'hanh-dong', page: 1 },
  { region: 'han-quoc', page: 1 },
  { genre: 'hanh-dong', region: 'han-quoc', page: 1 },
  { genre: 'hanh-dong', year: '2024', page: 1 },
]) {
  t = Date.now();
  const list = await loadList(query);
  const ids = list.sources.map((s) => `${s.adapter}:${s.ok ? s.count : 'LỖI'}`);
  console.log(`\n  ${JSON.stringify(query)}  ${Date.now() - t}ms`);
  line('items', `${list.items.length}  total=${list.total ?? '—'}  more=${list.hasMore}`);
  line('sources', ids.join('  '));
  line('đầu', list.items.slice(0, 3).map((i) => i.title).join(' · '));
  const seen = new Set();
  const dupes = list.items.filter((i) => {
    const key = i.title.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    if (seen.has(key)) return true;
    seen.add(key);
    return false;
  });
  line('trùng', dupes.length ? dupes.map((d) => d.title).join(', ') : 'không');
}

console.log('\n=== /api/facets ===');
t = Date.now();
const facets = await loadFacets();
console.log(`  ${Date.now() - t}ms  genres=${facets.genres.length} regions=${facets.regions.length} years=${facets.years.length} tabs=${facets.tabs?.length}`);
