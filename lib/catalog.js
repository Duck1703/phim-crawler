// Catalog: the browsable library, not just the search box.
//
// One site, one shelf. Each adapter knows how to build a list URL and how to
// read the cards off it; this file decides which adapters to ask, merges what
// comes back, and drops the duplicates. The merge stays even with a single
// source: adding a second one should be a registry entry, not a rewrite.
//
// Filtering (genre / region / year) is uneven: 500phim has one route per genre
// or region and no year route at all. Each adapter answers `supportsFilter` for
// the exact
// combination, and the ones that cannot honour it are skipped rather than asked
// for something they silently ignore.

import { catalogAdapters, filterAdapters } from './adapters/index.js';
import { fetchPage } from './crawler.js';
import { fold } from './search.js';

const LIST_TTL_MS = 15 * 60 * 1000;
const HOME_TTL_MS = 15 * 60 * 1000;
const FACETS_TTL_MS = 60 * 60 * 1000;
const STALE_MAX_MS = 24 * 60 * 60 * 1000;
const CACHE_MAX = 400;
const FETCH_TIMEOUT_MS = 15000;
const CONCURRENCY = 4;

const cache = new Map();
const refreshing = new Set();

/** Any cached entry still young enough to serve, even if past its TTL. */
function cacheHit(key) {
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > STALE_MAX_MS) {
    cache.delete(key);
    return null;
  }
  return hit;
}

/** Expired entries are served immediately while one background refresh runs. */
function refreshInBackground(key, ttl, loader) {
  const hit = cache.get(key);
  if (!hit || Date.now() - hit.at <= ttl || refreshing.has(key)) return;
  refreshing.add(key);
  Promise.resolve()
    .then(loader)
    .then((value) => cacheSet(key, value))
    .catch(() => {})
    .finally(() => refreshing.delete(key));
}

function cacheSet(key, value) {
  cache.set(key, { at: Date.now(), value });
  while (cache.size > CACHE_MAX) {
    const oldest = cache.keys().next().value;
    cache.delete(oldest);
  }
}

/* ------------------------------------------------------------------ */
/* shelves                                                             */
/* ------------------------------------------------------------------ */

export const HOME_SHELVES = [
  { id: 'new', label: 'Mới cập nhật', query: { type: 'all' } },
  { id: 'series', label: 'Phim bộ mới', query: { type: 'series' } },
  { id: 'single', label: 'Phim lẻ mới', query: { type: 'single' } },
  { id: 'action', label: 'Hành động', query: { genre: 'hanh-dong' } },
  { id: 'horror', label: 'Kinh dị', query: { genre: 'kinh-di' } },
  { id: 'romance', label: 'Tình cảm', query: { genre: 'tinh-cam' } },
  { id: 'anime', label: 'Hoạt hình', query: { genre: 'hoat-hinh' } },
  { id: '4k', label: 'Phim 4K', query: { genre: 'phim-4k' } },
  { id: 'kdrama', label: 'Hàn Quốc', query: { region: 'han-quoc' } },
  { id: 'cdrama', label: 'Trung Quốc', query: { region: 'trung-quoc' } },
];

/** The chips above the shelves. `type` tabs plus a hand-picked genre row. */
export const NAV_TABS = [
  { id: 'new', label: 'Mới cập nhật', query: { type: 'all' } },
  { id: 'series', label: 'Phim bộ', query: { type: 'series' } },
  { id: 'single', label: 'Phim lẻ', query: { type: 'single' } },
  { id: 'action', label: 'Hành động', query: { genre: 'hanh-dong' } },
  { id: 'horror', label: 'Kinh dị', query: { genre: 'kinh-di' } },
  { id: 'romance', label: 'Tình cảm', query: { genre: 'tinh-cam' } },
  { id: 'comedy', label: 'Hài hước', query: { genre: 'hai-huoc' } },
  { id: 'anime', label: 'Hoạt hình', query: { genre: 'hoat-hinh' } },
  { id: 'scifi', label: 'Viễn tưởng', query: { genre: 'vien-tuong' } },
  { id: 'historical', label: 'Cổ trang', query: { genre: 'co-trang' } },
  { id: '4k', label: 'Phim 4K', query: { genre: 'phim-4k' } },
  { id: 'kdrama', label: 'Hàn Quốc', query: { region: 'han-quoc' } },
  { id: 'cdrama', label: 'Trung Quốc', query: { region: 'trung-quoc' } },
  { id: 'vietnam', label: 'Việt Nam', query: { region: 'viet-nam' } },
  { id: 'us', label: 'Âu Mỹ', query: { region: 'au-my' } },
];

/* ------------------------------------------------------------------ */
/* fetching                                                            */
/* ------------------------------------------------------------------ */

/** Run `fn` over `items`, at most `limit` at a time, preserving order. */
async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;

  async function worker() {
    for (;;) {
      const i = next++;
      if (i >= items.length) return;
      out[i] = await fn(items[i], i);
    }
  }

  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

/**
 * One list page from one adapter. A dead adapter returns `ok:false` with the
 * reason instead of throwing, so a single site going down cannot empty the
 * shelf.
 */
async function fetchGroup(adapter, query, page) {
  const url = adapter.listUrl({ ...query, page });
  const started = Date.now();
  try {
    const res = await fetchPage(url, { timeoutMs: FETCH_TIMEOUT_MS, referer: adapter.base });
    const parsed = adapter.parseCards(res.html, res.finalUrl || url) || {};
    const items = Array.isArray(parsed.items) ? parsed.items : [];
    return {
      adapter: adapter.id,
      url,
      ok: true,
      items: items.map((item) => ({ ...item, _adapter: adapter.id })),
      count: items.length,
      total: Number.isFinite(parsed.total) ? parsed.total : null,
      hasMore: readHasMore(adapter, parsed, items, page),
      ms: Date.now() - started,
    };
  } catch (err) {
    return {
      adapter: adapter.id,
      url,
      ok: false,
      items: [],
      count: 0,
      total: null,
      hasMore: false,
      ms: Date.now() - started,
      error: err.message,
    };
  }
}

/**
 * Does this page have a successor?
 *
 * A pager's own last page number is exact; a printed total divided by the page
 * size is exact when both are known; a full-looking grid is a guess. Never ask
 * the next page to find out — that is a request spent on a maybe.
 */
function readHasMore(adapter, parsed, items, page) {
  if (Number.isFinite(parsed.lastPage)) return page < parsed.lastPage;
  if (Number.isFinite(parsed.total) && Number.isFinite(adapter.perPage) && adapter.perPage > 0) {
    return page * adapter.perPage < parsed.total;
  }
  const perPage = Number.isFinite(adapter.perPage) && adapter.perPage > 0 ? adapter.perPage : 20;
  return items.length >= Math.max(8, Math.floor(perPage * 0.75));
}

/* ------------------------------------------------------------------ */
/* merging                                                             */
/* ------------------------------------------------------------------ */

/**
 * Portrait posters fill a 2:3 tile; the landscape backdrops do not. When the
 * same film arrives from both sites, the portrait one is the better face.
 */
function posterScore(url) {
  const value = String(url || '');
  if (!value) return 0;
  if (/phimimg\.com/i.test(value)) return 2;
  if (/(?:w\d+|original)\//i.test(value)) return 1;
  return 1;
}

/** Prefer the link that resolves in one hop. One source, so no tie to break. */
function linkScore(adapterId) {
  return 1;
}

function mergeItems(groups) {
  const byKey = new Map();

  for (const group of groups) {
    for (const item of group.items) {
      const key = fold(item.title);
      if (!key) continue;
      const existing = byKey.get(key);
      if (!existing) {
        byKey.set(key, { ...item, _link: linkScore(item._adapter), _poster: posterScore(item.poster) });
        continue;
      }

      if (posterScore(item.poster) > existing._poster) {
        existing.poster = item.poster;
        existing._poster = posterScore(item.poster);
      }
      if (linkScore(item._adapter) > existing._link) {
        existing.url = item.url;
        existing._adapter = item._adapter;
        existing._link = linkScore(item._adapter);
      }
      for (const field of ['alias', 'year', 'quality', 'episode', 'lang']) {
        if (!existing[field] && item[field]) existing[field] = item[field];
      }
    }
  }

  return [...byKey.values()].map(({ _link, _poster, _adapter, ...rest }) => rest);
}

/** Round-robin so one site does not fill the first screen on its own. */
function interleave(lists) {
  const out = [];
  const max = Math.max(0, ...lists.map((l) => l.length));
  for (let i = 0; i < max; i++) {
    for (const list of lists) {
      if (list[i]) out.push(list[i]);
    }
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* public API                                                          */
/* ------------------------------------------------------------------ */

/**
 * A merged list page.
 *
 * @param {{type?: 'all'|'series'|'single', genre?: string, region?: string, year?: string|number, page?: number}} query
 */
export async function loadList(query = {}) {
  const type = query.type === 'series' || query.type === 'single' ? query.type : 'all';
  const page = Math.max(1, Math.min(Number(query.page) || 1, 200));
  const genre = query.genre ? String(query.genre) : '';
  const region = query.region ? String(query.region) : '';
  const year = query.year ? String(query.year) : '';

  const key = `list:${type}:${genre}:${region}:${year}:${page}`;
  const hit = cacheHit(key);
  if (hit) {
    refreshInBackground(key, LIST_TTL_MS, () => fetchList({ type, page, genre, region, year }));
    return { ...hit.value, cached: true };
  }

  const value = await fetchList({ type, page, genre, region, year });
  cacheSet(key, value);
  return value;
}

async function fetchList({ type, page, genre, region, year }) {
  const filtered = Boolean(genre || region || year);
  const candidates = catalogAdapters();
  const adapters = filtered
    ? candidates.filter((adapter) =>
        typeof adapter.supportsFilter === 'function'
          ? adapter.supportsFilter({ genre, region, year })
          : false
      )
    : candidates;
  const types = type === 'all' ? ['single', 'series'] : [type];

  const jobs = [];
  const seenJobs = new Set();
  for (const adapter of adapters) {
    for (const t of types) {
      const query = { type: t, genre, region, year };
      // A genre or region route usually ignores the type, so both shelves of
      // `type=all` resolve to the same URL. Ask once.
      const key = `${adapter.id}|${adapter.listUrl({ ...query, page })}`;
      if (seenJobs.has(key)) continue;
      seenJobs.add(key);
      jobs.push({ adapter, query });
    }
  }

  const groups = await mapLimit(jobs, CONCURRENCY, (job) => fetchGroup(job.adapter, job.query, page));

  // `type=all` is two shelves, not two copies of one: interleave them so a
  // page is not all series followed by all films, then drop duplicates.
  const items = type === 'all' ? interleaveDeduped(groups) : mergeItems(groups);

  // With two sites the totals overlap, so a sum would be a lie. With one site
  // the groups are different shelves (films vs series) and the sum is exact.
  const adapterIds = new Set(groups.map((group) => group.adapter));
  const totals = groups.map((group) => group.total).filter((n) => Number.isFinite(n));
  const total =
    adapterIds.size === 1 && totals.length === groups.length
      ? totals.reduce((a, b) => a + b, 0)
      : null;

  // Each adapter answered for its own pager; one more page anywhere means the
  // grid has one more page. `total` is for display only and is never used here.
  const hasMore = groups.some((group) => group.hasMore);

  return {
    ok: true,
    type,
    genre: genre || null,
    region: region || null,
    year: year || null,
    page,
    total,
    hasMore,
    items: items.slice(0, 60),
    sources: groups.map(({ items: _items, ...rest }) => rest),
  };
}

/**
 * `type=all` means "both shelves, interleaved". Duplicates across the two
 * shelves are dropped after the merge, keeping the first occurrence — and
 * upgrading its poster or link when the duplicate carries a better one.
 */
function interleaveDeduped(groups) {
  const lists = groups.map((g) => g.items);
  const out = [];
  const byKey = new Map();

  const max = Math.max(0, ...lists.map((l) => l.length));
  for (let i = 0; i < max; i++) {
    for (const list of lists) {
      const item = list[i];
      if (!item) continue;
      const key = fold(item.title);
      if (!key) continue;

      const existing = byKey.get(key);
      if (!existing) {
        byKey.set(key, item);
        out.push(item);
        continue;
      }

      if (posterScore(item.poster) > posterScore(existing.poster)) existing.poster = item.poster;
      if (linkScore(item._adapter) > linkScore(existing._adapter)) {
        existing.url = item.url;
        existing._adapter = item._adapter;
      }
      for (const field of ['alias', 'year', 'quality', 'episode', 'lang']) {
        if (!existing[field] && item[field]) existing[field] = item[field];
      }
    }
  }

  return out.map(({ _adapter, ...rest }) => rest);
}

/** Home shelves, fetched in a bounded wave and cached with the lists. */
export async function loadHome() {
  const key = 'home:v3';
  const hit = cacheHit(key);
  if (hit) {
    refreshInBackground(key, HOME_TTL_MS, fetchHome);
    return { ...hit.value, cached: true };
  }

  const value = await fetchHome();
  cacheSet(key, value);
  return value;
}

async function fetchHome() {
  const started = Date.now();

  // The first three shelves share four page fetches; ask once.
  const [single, series] = await Promise.all([
    loadList({ type: 'single', page: 1 }),
    loadList({ type: 'series', page: 1 }),
  ]);

  const rest = HOME_SHELVES.filter((s) => !['new', 'series', 'single'].includes(s.id));
  const filled = await mapLimit(rest, CONCURRENCY, (shelf) => loadList({ ...shelf.query, page: 1 }));

  const byId = new Map(rest.map((shelf, i) => [shelf.id, filled[i]]));

  const shelves = HOME_SHELVES.map((shelf) => {
    let items;
    if (shelf.id === 'new') items = interleave([single.items, series.items]);
    else if (shelf.id === 'series') items = series.items;
    else if (shelf.id === 'single') items = single.items;
    else items = byId.get(shelf.id)?.items || [];

    return {
      id: shelf.id,
      label: shelf.label,
      query: shelf.query,
      items: dedupeByTitle(items).slice(0, 18),
    };
  }).filter((shelf) => shelf.items.length > 0);

  return { ok: true, elapsedMs: Date.now() - started, shelves };
}

function dedupeByTitle(items) {
  const seen = new Set();
  const out = [];
  for (const item of items) {
    const key = fold(item.title);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

/** Genre / region / year menus, read off the filter row of a list page. */
export async function loadFacets() {
  const key = 'facets:v2';
  const hit = cacheHit(key);
  if (hit) {
    refreshInBackground(key, FACETS_TTL_MS, fetchFacets);
    return { ...hit.value, cached: true };
  }

  return fetchFacets();
}

async function fetchFacets() {
  const adapter = filterAdapters().find((a) => typeof a.parseFacets === 'function') || null;
  if (!adapter) return { ok: false, genres: [], regions: [], years: [] };

  try {
    const url = adapter.listUrl({ type: 'single', page: 1 });
    const res = await fetchPage(url, { timeoutMs: FETCH_TIMEOUT_MS, referer: adapter.base });
    const facets = adapter.parseFacets(res.html);
    const value = { ok: true, ...facets, tabs: NAV_TABS, shelves: HOME_SHELVES.map(({ query, ...rest }) => rest) };
    cacheSet(key, value);
    return value;
  } catch (err) {
    return { ok: false, error: err.message, genres: [], regions: [], years: [], tabs: NAV_TABS };
  }
}
