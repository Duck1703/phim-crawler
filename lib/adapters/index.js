// Adapter registry. Host → strategy. Order matters: first match wins, and the
// generic adapter is the fallback so an unknown host still produces a result.

import generic from './generic.js';
import thungphimCv from './thungphim-cv.js';
import thungphimHomes from './thungphim-homes.js';
import fivehundred from './fivehundred.js';

const REGISTRY = [thungphimCv, thungphimHomes, fivehundred];

export function pickAdapter(url) {
  let host;
  try {
    host = new URL(url).hostname.replace(/^www\./, '').toLowerCase();
  } catch {
    return generic;
  }
  const hit = REGISTRY.find((adapter) =>
    adapter.hosts.some((h) => host === h || host.endsWith(`.${h}`))
  );
  return hit || generic;
}

/** Adapters that expose their site's own search endpoint. */
export function searchableAdapters() {
  return REGISTRY.filter(
    (a) =>
      typeof a.searchUrl === 'function' &&
      (typeof a.parseSearch === 'function' || typeof a.parseSearchHtml === 'function')
  );
}

/** Adapters that can enumerate a list page, for the catalog. */
export function catalogAdapters() {
  return REGISTRY.filter((a) => typeof a.listUrl === 'function' && typeof a.parseCards === 'function');
}

/**
 * Adapters whose list pages accept genre / region / year filters.
 *
 * One adapter can take all three, another only some: `supportsFilter` is the
 * adapter's own answer for a specific combination, so the catalog asks instead
 * of assuming. An adapter that cannot honour the request is skipped rather than
 * asked for something it silently ignores.
 */
export function filterAdapters() {
  return catalogAdapters().filter((a) => typeof a.supportsFilter === 'function');
}

export function adapterInfo() {
  return [...REGISTRY, generic].map((a) => ({
    id: a.id,
    hosts: a.hosts,
    search: typeof a.searchUrl === 'function',
    catalog: typeof a.listUrl === 'function',
    filters: typeof a.supportsFilter === 'function',
  }));
}
