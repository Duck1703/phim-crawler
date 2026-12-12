// Search across every adapter that exposes one, in parallel.
//
// Two shapes answer here:
//   thungphim.cv     /api/?action=search_suggest&q=      -> { ok, items[] }
//   thungphim.homes  /wp-admin/admin-ajax.php?action=... -> { items[] }
//   500phim          /tim-kiem?q=                        -> HTML grid
//
// The first two are the sites' own JSON endpoints, which is the accurate way to
// ask a site "what do you have called X". 500phim has no endpoint; its results
// page is server-rendered, so that adapter declares `searchFormat: 'html'` and
// parses the same cards the catalog parses.

import { UA } from './crawler.js';

const TIMEOUT_MS = 12000;

const JSON_ACCEPT = 'application/json, text/javascript, */*; q=0.01';
const HTML_ACCEPT = 'text/html,application/xhtml+xml,*/*;q=0.8';

export class SearchError extends Error {
  constructor(message, { status = 502 } = {}) {
    super(message);
    this.name = 'SearchError';
    this.status = status;
  }
}

async function fetchText(url, { referer, timeoutMs = TIMEOUT_MS, accept = JSON_ACCEPT } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res;
  try {
    res = await fetch(url, {
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'user-agent': UA,
        accept,
        'accept-language': 'vi-VN,vi;q=0.9',
        'x-requested-with': 'XMLHttpRequest',
        ...(referer ? { referer } : {}),
      },
    });
  } catch (err) {
    clearTimeout(timer);
    throw new SearchError(
      err?.name === 'AbortError' ? `Hết thời gian chờ sau ${timeoutMs}ms` : err.message
    );
  }
  clearTimeout(timer);

  if (!res.ok) throw new SearchError(`HTTP ${res.status}`);
  return res.text();
}

/** Strip Vietnamese diacritics so "harry potter" matches "Harry Potter". */
export function fold(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * One card per film.
 *
 * The three sites carry overlapping libraries, so the same title comes back up
 * to three times. The survivor keeps the position it earned by relevance, takes
 * the best link (`thungphim.cv` resolves to a stream in one hop), and absorbs
 * whatever the duplicates knew that it did not — a year, a poster, an episode
 * badge.
 */
function dedupeByTitle(items) {
  const order = [];
  const byKey = new Map();

  for (const item of items) {
    const key = fold(item.title);
    if (!key) {
      order.push({ ...item, _rank: 0 });
      continue;
    }

    const existing = byKey.get(key);
    if (!existing) {
      const entry = { ...item, _rank: linkRank(item.source) };
      byKey.set(key, entry);
      order.push(entry);
      continue;
    }

    for (const field of ['alias', 'year', 'poster', 'quality', 'lang', 'episode']) {
      if (!existing[field] && item[field]) existing[field] = item[field];
    }
    if (linkRank(item.source) > existing._rank) {
      existing.url = item.url;
      existing.source = item.source;
      existing.sourceHost = item.sourceHost;
      existing._rank = linkRank(item.source);
    }
  }

  return order.map(({ _rank, ...rest }) => rest);
}

function linkRank(source) {
  return source === 'thungphim-cv' ? 2 : 1;
}

function relevance(item, query) {
  const q = fold(query);
  const title = fold(item.title);
  const alias = fold(item.alias || '');
  if (title === q || alias === q) return 0;
  if (title.startsWith(q) || alias.startsWith(q)) return 1;
  if (title.includes(q) || alias.includes(q)) return 2;
  return 3;
}

async function runOne(adapter, query) {
  const started = Date.now();
  try {
    const url = adapter.searchUrl(query);
    const html = adapter.searchFormat === 'html';
    const body = await fetchText(url, {
      referer: adapter.base,
      accept: html ? HTML_ACCEPT : JSON_ACCEPT,
    });

    const parsed = html
      ? adapter.parseSearchHtml(body, url)
      : adapter.parseSearch(JSON.parse(body));
    const list = Array.isArray(parsed) ? parsed : [];

    const items = list.map((item) => ({
      ...item,
      source: adapter.id,
      sourceHost: new URL(adapter.base).hostname,
    }));
    return {
      id: adapter.id,
      host: new URL(adapter.base).hostname,
      ok: true,
      count: items.length,
      ms: Date.now() - started,
      items,
    };
  } catch (err) {
    return {
      id: adapter.id,
      host: adapter.base ? new URL(adapter.base).hostname : adapter.id,
      ok: false,
      count: 0,
      ms: Date.now() - started,
      error: err instanceof SyntaxError ? 'Nguồn trả về không phải JSON' : err.message,
      items: [],
    };
  }
}

export async function searchAll(query, { adapters }) {
  const q = String(query || '').trim();
  if (!q) throw new SearchError('Thiếu từ khoá', { status: 400 });

  const started = Date.now();
  const settled = await Promise.all(adapters.map((a) => runOne(a, q)));

  const ranked = settled
    .flatMap((s) => s.items)
    .sort((a, b) => {
      const ra = relevance(a, q);
      const rb = relevance(b, q);
      if (ra !== rb) return ra - rb;
      return String(a.title).localeCompare(String(b.title), 'vi');
    });

  const items = dedupeByTitle(ranked);

  return {
    ok: true,
    query: q,
    elapsedMs: Date.now() - started,
    total: items.length,
    sources: settled.map(({ items: _items, ...rest }) => rest),
    items,
  };
}
