// Kiểm tra adapter 500phim bằng dữ liệu thật: danh sách, chi tiết, trang xem, tìm kiếm.
//
//   node scripts/test-500phim.mjs

import { fetchPage } from '../lib/crawler.js';
import { analyze } from '../lib/analyze.js';
import { searchAll } from '../lib/search.js';
import { searchableAdapters, catalogAdapters, filterAdapters } from '../lib/adapters/index.js';
import fivehundred from '../lib/adapters/fivehundred.js';

const line = (label, value) => console.log(`  ${label.padEnd(16)} ${value}`);

/* ---------- 1. đăng ký ---------- */
console.log('=== registry ===');
line('catalog', catalogAdapters().map((a) => a.id).join(', '));
line('filters', filterAdapters().map((a) => a.id).join(', '));
line('search', searchableAdapters().map((a) => a.id).join(', '));

/* ---------- 2. danh sách ---------- */
console.log('\n=== danh sách ===');
for (const query of [
  { type: 'single', page: 1 },
  { type: 'series', page: 1 },
  { type: 'single', page: 2 },
  { type: 'single', genre: 'hanh-dong', page: 1 },
  { type: 'single', region: 'han-quoc', page: 1 },
]) {
  const url = fivehundred.listUrl(query);
  const res = await fetchPage(url, { timeoutMs: 20000, referer: fivehundred.base });
  const { items, lastPage } = fivehundred.parseCards(res.html, res.finalUrl || url);
  const head = items.slice(0, 2).map((it) => `${it.title} [${it.year || '—'}|${it.episode || '—'}|${it.lang || '—'}]`);
  console.log(`\n${url}`);
  line('cards', items.length);
  line('lastPage', lastPage);
  line('đầu', head.join('  ·  '));
  line('poster', String(items[0]?.poster).slice(0, 90));
  line('alias', items[0]?.alias || '—');
}

/* ---------- 3. chi tiết phim bộ ---------- */
console.log('\n=== chi tiết phim bộ ===');
const seriesUrl = 'https://www.500phim.net/phim/pham-nhan-tu-tien';
const t0 = Date.now();
const series = await analyze(seriesUrl);
console.log(`  analyze ${Date.now() - t0}ms  mode=${series.mode}`);
line('title', series.page.title);
line('poster', String(series.page.poster).slice(0, 90));
line('videos', series.videos.length);
for (const video of series.videos) line(video.kind, `${video.source} · ${video.label} · ${String(video.url).slice(0, 80)}`);
line('episodeList', series.extras.episodeList.length);
line('tập đầu', JSON.stringify(series.extras.episodeList.slice(0, 3)));
line('active', series.extras.episodeList.filter((e) => e.active).map((e) => e.label).join(', ') || '—');
line('servers', series.extras.servers.map((s) => `${s.label}${s.active ? '*' : ''}`).join(' | '));
line('episodeCount', series.extras.episodeCount);
line('followed', series.extras.followed);
line('followError', series.extras.followError || '—');

/* ---------- 4. chi tiết phim lẻ ---------- */
console.log('\n=== chi tiết phim lẻ ===');
const single = await analyze('https://www.500phim.net/phim/bong-ma-va-khau-sung');
line('title', single.page.title);
line('videos', single.videos.map((v) => `${v.kind} ${String(v.url).slice(0, 60)}`).join(' | ') || '—');
line('episodeList', JSON.stringify(single.extras.episodeList));
line('servers', single.extras.servers.map((s) => s.label).join(' | '));

/* ---------- 5. trang xem (đổi tập) ---------- */
console.log('\n=== trang xem ===');
const watchUrl = 'https://www.500phim.net/xem-phim/pham-nhan-tu-tien.1079937';
const watch = await analyze(watchUrl);
line('title', watch.page.title);
line('videos', watch.videos.map((v) => `${v.kind} ${v.source} ${String(v.url).slice(0, 70)}`).join(' | ') || '—');
line('episodeList', watch.extras.episodeList.length);
line('active', watch.extras.episodeList.filter((e) => e.active).map((e) => e.label).join(', ') || '—');
line('episodeCurrent', watch.extras.episodeCurrent);

/* ---------- 6. tìm kiếm ---------- */
console.log('\n=== tìm kiếm ===');
for (const query of ['pham nhan', 'avatar', 'bong ma']) {
  const found = await searchAll(query, { adapters: searchableAdapters() });
  const own = found.items.filter((item) => item.source === '500phim');
  const health = found.sources.find((s) => s.id === '500phim');
  line(query, `tổng ${found.total} · 500phim ${own.length} · ${health?.ms}ms${health?.ok ? '' : ' LỖI: ' + health?.error}`);
  line('  đầu', own.slice(0, 3).map((i) => `${i.title} (${i.year || '—'})`).join('  ·  '));
}

/* ---------- 7. bộ lọc từ chối đúng ---------- */
console.log('\n=== supportsFilter ===');
for (const query of [
  { genre: 'hanh-dong' },
  { region: 'han-quoc' },
  { genre: 'hanh-dong', region: 'han-quoc' },
  { year: '2024' },
  {},
]) {
  line(JSON.stringify(query), String(fivehundred.supportsFilter(query)));
}
