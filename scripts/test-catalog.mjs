// Kiểm tầng catalog trực tiếp, không qua server.
//
//   node scripts/test-catalog.mjs

import { loadList, loadHome, loadFacets } from '../lib/catalog.js';

const t0 = Date.now();

const facets = await loadFacets();
console.log(`facets  ok=${facets.ok}  genres=${facets.genres.length}  regions=${facets.regions.length}  years=${facets.years.length}  ${Date.now() - t0}ms`);
console.log('  thể loại:', facets.genres.slice(0, 8).map((g) => g.slug).join(' '));
console.log('  quốc gia:', facets.regions.slice(0, 8).map((g) => g.slug).join(' '));
console.log('  năm     :', facets.years.slice(0, 6).map((g) => g.slug).join(' '));

const cases = [
  ['all p1', { type: 'all', page: 1 }],
  ['series p1', { type: 'series', page: 1 }],
  ['single p2', { type: 'single', page: 2 }],
  ['genre action', { genre: 'hanh-dong', page: 1 }],
  ['genre+region+year', { genre: 'hanh-dong', region: 'han-quoc', year: '2024', page: 1 }],
  ['region vn p3', { region: 'viet-nam', page: 3 }],
];

for (const [label, query] of cases) {
  const t = Date.now();
  const r = await loadList(query);
  console.log(
    `\n### ${label}  ${Date.now() - t}ms  items=${r.items.length}  total=${r.total ?? '—'}  hasMore=${r.hasMore}`
  );
  for (const it of r.items.slice(0, 4)) {
    console.log(`   · ${it.title.slice(0, 34).padEnd(34)} ${String(it.year || '—').padEnd(5)} ${String(it.episode || '').slice(0, 14).padEnd(14)} ${(it.poster || '').slice(0, 40)}`);
  }
}

const t2 = Date.now();
const home = await loadHome();
console.log(`\n### home  ${Date.now() - t2}ms  shelves=${home.shelves.length}`);
for (const s of home.shelves) console.log(`   ${s.label.padEnd(16)} ${String(s.items.length).padStart(2)}  ${s.items.slice(0, 3).map((i) => i.title).join(' · ').slice(0, 70)}`);
