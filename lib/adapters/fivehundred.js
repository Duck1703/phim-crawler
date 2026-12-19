// 500phim.net — Next.js App Router. No WordPress, no PHP, no jQuery.
//
// The data is not in the DOM: the server streams a React Server Components
// payload through `self.__next_f.push([1,"…"])` and the markup is only what
// React already rendered. So this adapter reads the payload for everything that
// matters — the episode list and the stream URL live there and nowhere else.
//
// Pages:
//   /phim-le, /phim-bo                        lists, `?page=N` pagination
//   /the-loai/<slug>                          genre list
//   /quoc-gia/<slug>                          country list
//   /phim/<slug>                              info page, no player
//   /xem-phim/<slug>.<episodeId>              watch page, stream in the payload
//
// Filters are path segments with one route each. There is no combined
// genre+region route and no year route, so `supportsFilter` refuses those
// combinations instead of returning rows that look filtered and are not.
//
// Every film ships several servers. The one with the most HLS episodes wins:
// the embed server (`c500`) is the ad-laden fallback and the ad stripper cannot
// touch it.

import * as cheerio from 'cheerio';
import { absolute, text } from './util.js';

const ORIGIN = 'https://www.500phim.net';
const PER_PAGE = 32;

const FLIGHT_CHUNK = /self\.__next_f\.push\(\[1,"((?:[^"\\]|\\.)*)"\]\)/g;
const MAX_WALK_DEPTH = 48;

export default {
  id: '500phim',
  hosts: ['500phim.net'],
  base: ORIGIN,
  perPage: PER_PAGE,

  /** The site's own results page. HTML, not JSON — see `searchFormat`. */
  searchUrl(query) {
    return `${ORIGIN}/tim-kiem?q=${encodeURIComponent(query)}`;
  },

  searchFormat: 'html',

  parseSearchHtml(html, url) {
    return parseCards(html, url).items;
  },

  /**
   * One list URL per shape. Genre and region each own a route, so a request
   * that names both can only honour one of them — that case is refused by
   * `supportsFilter` before it ever gets here.
   */
  listUrl({ type = 'single', genre, region, page = 1 } = {}) {
    let path;
    // "Phim 4K" is a curated category route (/c/phim-4k), not a genre.
    if (genre === 'phim-4k') path = '/c/phim-4k';
    else if (genre) path = `/the-loai/${genre}`;
    else if (region) path = `/quoc-gia/${region}`;
    else path = type === 'series' ? '/phim-bo' : '/phim-le';
    return `${ORIGIN}${path}${page > 1 ? `?page=${page}` : ''}`;
  },

  supportsFilter({ genre, region, year } = {}) {
    if (year) return false; // no year route on this site
    if (genre && region) return false; // no combined route
    return true;
  },

  /** Cards on a list page, plus the last page number the pager prints. */
  parseCards(html, url) {
    return parseCards(html, url);
  },

  async parse(html, url, ctx = {}) {
    const $ = cheerio.load(html);
    const page = readPage($, url);
    let path = '/';
    try {
      path = new URL(url).pathname;
    } catch {
      /* keep '/' */
    }

    if (path.startsWith('/xem-phim/')) return parseWatch($, html, url, page, ctx);

    if (path.startsWith('/phim/')) {
      const slug = path.split('/').filter(Boolean)[1] || '';
      const movie = findMovie(html, slug);
      if (movie) return parseDetail(html, url, page, movie, ctx);
    }

    return parseList(html, url, page);
  },
};

/* ------------------------------------------------------------------ */
/* React Server Components payload                                     */
/* ------------------------------------------------------------------ */

/**
 * Decode every `self.__next_f.push` chunk and join them. The result is the
 * flight stream: newline-separated rows of `<id>:<json>` plus a few text rows
 * that are not JSON and are skipped.
 */
function flightRows(html) {
  const stream = flightStream(html);
  const rows = [];
  let i = 0;

  while (i < stream.length) {
    if (stream[i] === '\n' || stream[i] === '\r') {
      i++;
      continue;
    }

    const head = /^([0-9a-f]{1,4}):/.exec(stream.slice(i, i + 6));
    if (!head) {
      i = endOfLine(stream, i);
      continue;
    }
    const at = i + head[0].length;

    // `T<hexByteLength>,<text>`: the length is UTF-8 bytes and the next row may
    // start on the same line, so walk by byte count rather than by character.
    const text = /^T([0-9a-f]+),/.exec(stream.slice(at, at + 12));
    if (text) {
      const bytes = parseInt(text[1], 16);
      const start = at + text[0].length;
      let end = start;
      let used = 0;
      while (end < stream.length && used < bytes) {
        used += Buffer.byteLength(stream[end], 'utf8');
        end++;
      }
      try {
        rows.push(JSON.parse(stream.slice(start, end)));
      } catch {
        /* a text row that is not JSON */
      }
      i = end;
      continue;
    }

    const end = scanJsonValue(stream, at);
    if (end <= at) {
      i = endOfLine(stream, at);
      continue;
    }
    try {
      rows.push(JSON.parse(stream.slice(at, end)));
    } catch {
      /* `$Sreact.fragment`, `I[…]` and friends */
    }
    i = end;
  }

  return rows;
}

function flightStream(html) {
  let stream = '';
  for (const match of html.matchAll(FLIGHT_CHUNK)) {
    try {
      stream += JSON.parse(`"${match[1]}"`);
    } catch {
      /* a chunk that will not decode cannot be recovered; skip it */
    }
  }
  return stream;
}

function endOfLine(s, i) {
  const nl = s.indexOf('\n', i);
  return nl < 0 ? s.length : nl + 1;
}

/** End index (exclusive) of the JSON value starting at `i`, or `i` if none. */
function scanJsonValue(s, i) {
  const head = s[i];
  if (head === '"') {
    for (let j = i + 1; j < s.length; j++) {
      if (s[j] === '\\') {
        j++;
        continue;
      }
      if (s[j] === '"') return j + 1;
    }
    return i;
  }
  if (head !== '{' && head !== '[') return i;

  let depth = 0;
  for (let j = i; j < s.length; j++) {
    const ch = s[j];
    if (ch === '"') {
      j++;
      while (j < s.length && s[j] !== '"') {
        if (s[j] === '\\') j++;
        j++;
      }
      continue;
    }
    if (ch === '{' || ch === '[') depth++;
    else if (ch === '}' || ch === ']') {
      depth--;
      if (depth === 0) return j + 1;
    }
  }
  return i;
}

/** First object anywhere in the payload that satisfies `predicate`. */
function firstObject(html, predicate) {
  const rows = flightRows(html);
  for (const row of rows) {
    const hit = search(row, predicate, 0);
    if (hit) return hit;
  }
  return null;
}

function search(node, predicate, depth) {
  if (depth > MAX_WALK_DEPTH || node == null) return null;
  if (Array.isArray(node)) {
    for (const item of node) {
      const hit = search(item, predicate, depth + 1);
      if (hit) return hit;
    }
    return null;
  }
  if (typeof node !== 'object') return null;
  if (predicate(node)) return node;
  for (const value of Object.values(node)) {
    const hit = search(value, predicate, depth + 1);
    if (hit) return hit;
  }
  return null;
}

/**
 * The film's own record. `otherParts` entries carry the same shape, so the
 * slug is the tie-breaker; when it is absent the record with the most episodes
 * wins, because that is the main film and not a 51-episode side story.
 */
function findMovie(html, slug) {
  const rows = flightRows(html);
  let best = null;

  const visit = (node, depth) => {
    if (depth > MAX_WALK_DEPTH || node == null || best?.slug === slug) return;
    if (Array.isArray(node)) {
      for (const item of node) visit(item, depth + 1);
      return;
    }
    if (typeof node !== 'object') return;

    if (Array.isArray(node.episodes) && node.slug && node.name) {
      if (node.slug === slug) {
        best = node;
        return;
      }
      if (!best || node.episodes.length > best.episodes.length) best = node;
    }
    for (const value of Object.values(node)) visit(value, depth + 1);
  };

  for (const row of rows) visit(row, 0);
  return best;
}

/** The stream record for the episode being watched. */
function findInitial(html) {
  return firstObject(
    html,
    (node) => typeof node.link === 'string' && node.movieId != null && 'server' in node
  );
}

/* ------------------------------------------------------------------ */
/* detail                                                             */
/* ------------------------------------------------------------------ */

async function parseDetail(html, url, page, movie, ctx) {
  const episodes = buildEpisodes(movie);
  const primary = pickPrimary(movie.episodes);
  const episodeList = toEpisodeList(episodes, primary, movie.type, null);

  const result = {
    mode: 'detail',
    page: {
      ...page,
      title: clean(movie.name) || page.title,
      poster: absolute(movie.poster, url) || page.poster,
      description: clean(movie.description) || page.description,
    },
    items: [],
    episodes: [],
    videos: [],
    extras: {
      adapter: '500phim',
      slug: movie.slug,
      type: movie.type || null,
      quality: text(movie.quality) || null,
      language: text(movie.language) || null,
      episodeCurrent: text(movie.episode_current) || null,
      servers: serverList(movie.episodes, primary),
      episodeList,
      versions: buildVersionGroups(episodes, primary, movie.type, null),
      episodeCount: episodeList.length,
      schema: 'RSC (episodes[].server / .type)',
    },
  };

  // The info page carries episode ids for every server but never a stream.
  // Each server keeps its own watch page, and they are not equal: the primary
  // m3u8 mirror is usually 1080p while the 4K copy sits on another server
  // (`500 (4K)` → /storage/hls/<id>/index.html). Fetch every server's copy of
  // the current episode, in parallel, so `chooseStreams` can see and rank them.
  if (ctx.deep !== false && ctx.fetchPage && episodes.length) {
    const collected = await collectServerVideos(movie, episodes, primary, null, url, ctx, null);
    result.videos = collected.videos;
    result.episodes = collected.episodes;
    if (collected.watchUrl) {
      result.extras.watchUrl = collected.watchUrl;
      result.extras.followed = true;
    }
    if (!collected.videos.length && collected.error) result.extras.followError = collected.error;
  }

  return result;
}

/* ------------------------------------------------------------------ */
/* watch                                                              */
/* ------------------------------------------------------------------ */

async function parseWatch($, html, url, page, ctx = {}) {
  const path = new URL(url).pathname;
  const slug = (path.split('/').filter(Boolean)[1] || '').split('.')[0];
  const currentId = Number((path.split('/').filter(Boolean)[1] || '').split('.')[1]) || null;

  const movie = findMovie(html, slug);
  const initial = findInitial(html);
  const video = initial ? toVideo(initial, url) : null;

  const episodes = movie ? buildEpisodes(movie) : [];
  const primary = movie ? pickPrimary(movie.episodes) : null;
  const episodeList = movie
    ? toEpisodeList(episodes, primary, movie.type, currentId)
    : readEpisodeLinks($, url);

  let videos = video ? [video] : [];
  let watched = initial ? [toEpisode(initial, url)] : [];

  // Collect the same episode from every server, reusing the page already in
  // hand for the requested server so a watch URL costs N-1 extra fetches.
  if (movie && episodes.length && ctx.deep !== false && ctx.fetchPage) {
    const collected = await collectServerVideos(
      movie,
      episodes,
      primary,
      currentId,
      url,
      ctx,
      { html, finalUrl: url }
    );
    if (collected.videos.length) {
      videos = collected.videos;
      watched = collected.episodes;
    }
  }

  return {
    mode: 'detail',
    page: {
      ...page,
      title: clean(movie?.name) || page.title,
      poster: absolute(movie?.poster, url) || page.poster,
      description: clean(movie?.description) || page.description,
    },
    items: [],
    episodes: watched,
    videos,
    extras: {
      adapter: '500phim',
      slug,
      type: text(movie?.type) || null,
      quality: text(movie?.quality) || null,
      language: text(initial?.server) || text(movie?.language) || null,
      episodeCurrent: text(movie?.episode_current) || null,
      servers: movie ? serverList(movie.episodes, primary) : [],
      episodeList,
      versions: movie ? buildVersionGroups(episodes, primary, movie.type, currentId) : [],
      episodeCount: episodeList.length,
      watchUrl: url,
      followed: false,
    },
  };
}

/* ------------------------------------------------------------------ */
/* episodes                                                           */
/* ------------------------------------------------------------------ */

function buildEpisodes(movie) {
  const out = [];
  for (const ep of movie?.episodes || []) {
    const id = Number(ep.id);
    if (!Number.isFinite(id)) continue;
    out.push({
      id,
      server: clean(ep.server) || 'Mặc định',
      name: clean(ep.name) || 'Full',
      kind: ep.type === 'embed' ? 'embed' : 'hls',
      watchUrl: `${ORIGIN}/xem-phim/${movie.slug}.${id}`,
    });
  }
  return out;
}

/** The server with the most HLS episodes; the embed servers never win. */
function pickPrimary(episodes) {
  const tally = new Map();
  for (const ep of episodes || []) {
    if (ep.type === 'embed') continue;
    const server = text(ep.server);
    if (!server) continue;
    tally.set(server, (tally.get(server) || 0) + 1);
  }
  let best = null;
  let count = 0;
  for (const [server, n] of tally) {
    if (n > count) {
      best = server;
      count = n;
    }
  }
  return best;
}

function serverList(episodes, primary) {
  const seen = new Set();
  const out = [];
  for (const ep of episodes || []) {
    const label = text(ep.server);
    if (!label || seen.has(label)) continue;
    seen.add(label);
    out.push({ label, active: label === primary });
  }
  return out;
}

/**
 * Every server the film ships on, each with its own episode list. The source
 * site renders these as tabs ("500 (Vietsub)", "500TP (Lồng Tiếng)", …); we
 * keep the exact labels and let the caller drop the ones it cannot play.
 */
function buildVersionGroups(episodes, primary, type, currentId) {
  const groups = new Map();
  for (const ep of episodes || []) {
    if (!ep?.server) continue;
    if (!groups.has(ep.server)) groups.set(ep.server, []);
    groups.get(ep.server).push(ep);
  }

  const out = [];
  for (const [label, list] of groups) {
    const seen = new Set();
    const picked = [];
    for (const ep of list) {
      const key = normEpisodeName(ep.name);
      if (seen.has(key)) continue;
      seen.add(key);
      picked.push(ep);
    }
    if (!picked.length) continue;
    const eps = picked.map((ep) => ({
      label: labelFor(type, ep.name),
      url: ep.watchUrl,
      active: currentId != null ? ep.id === currentId : false,
    }));
    if (!eps.some((ep) => ep.active)) eps[0].active = true;
    out.push({ label, active: label === primary, episodes: eps });
  }

  // Primary server first, then the rest in the source's order.
  out.sort((a, b) => Number(b.active) - Number(a.active));
  return out;
}

function toEpisodeList(episodes, primary, type, currentId) {
  const chosen = episodes.filter((ep) => ep.server === primary);
  const source = chosen.length ? chosen : episodes;
  const seen = new Set();
  const picked = [];
  for (const ep of source) {
    // The site sometimes lists the same episode twice on one server
    // ("Full" and "FULL"); one pill per episode name is enough.
    const key = normEpisodeName(ep.name);
    if (seen.has(key)) continue;
    seen.add(key);
    picked.push(ep);
  }
  const list = picked.map((ep) => ({
    label: labelFor(type, ep.name),
    url: ep.watchUrl,
    active: currentId != null ? ep.id === currentId : false,
  }));
  if (list.length && !list.some((ep) => ep.active)) list[0].active = true;
  return list;
}

const MAX_SERVER_FETCH = 12;
const SERVER_FETCH_TIMEOUT_MS = 12000;

/** "Tập 01", "1", "01" are the same episode across two servers. */
function normEpisodeName(name) {
  return clean(name)
    .toLowerCase()
    .replace(/^(?:tập|tap)\s*/i, '')
    .replace(/^0+(\d)/, '$1')
    .trim();
}

/**
 * Every server's copy of the episode being viewed. The detail page has no
 * current id (use the primary server's first episode); a watch page pins one
 * episode id and the matching names on the other servers are fetched too.
 */
async function collectServerVideos(movie, episodes, primary, currentId, pageUrl, ctx, prefetched) {
  const groups = new Map();
  for (const ep of episodes) {
    if (!groups.has(ep.server)) groups.set(ep.server, []);
    groups.get(ep.server).push(ep);
  }

  const primaryEp =
    (currentId != null ? episodes.find((ep) => ep.id === currentId) : null) ||
    (groups.get(primary) || episodes)[0] ||
    episodes[0];
  if (!primaryEp) return { videos: [], episodes: [], watchUrl: null };

  const targetName = normEpisodeName(primaryEp.name);
  const chosen = [];
  const seen = new Set();
  const add = (ep) => {
    if (!ep || seen.has(ep.id) || chosen.length >= MAX_SERVER_FETCH) return;
    seen.add(ep.id);
    chosen.push(ep);
  };

  // Current/primary episode first so it is never cut by the server cap.
  add((groups.get(primaryEp.server) || []).find((ep) => ep.id === primaryEp.id) || primaryEp);
  // (guard against an episode record missing from its own group list)
  for (const [server, list] of groups) {
    const match = list.find((ep) => normEpisodeName(ep.name) === targetName);
    if (match) add(match);
  }

  const fetched = await Promise.all(
    chosen.map(async (ep) => {
      try {
        const usePrefetched =
          prefetched &&
          (ep.id === currentId || (prefetched.finalUrl && ep.watchUrl === prefetched.finalUrl));
        const page = usePrefetched
          ? prefetched
          : await ctx.fetchPage(ep.watchUrl, {
              timeoutMs: SERVER_FETCH_TIMEOUT_MS,
              referer: pageUrl,
            });
        const initial = findInitial(page.html);
        if (!initial) return null;
        const finalUrl = page.finalUrl || ep.watchUrl;
        const video = toVideo(initial, finalUrl);
        if (!video) return null;
        return { video, episode: toEpisode(initial, finalUrl), watchUrl: finalUrl };
      } catch (err) {
        return { error: err };
      }
    })
  );

  const videos = [];
  const watched = [];
  const seenUrls = new Set();
  let watchUrl = null;
  let lastError = null;
  for (const item of fetched) {
    if (!item) continue;
    if (item.error) {
      lastError = item.error;
      continue;
    }
    if (!watchUrl) watchUrl = item.watchUrl;
    if (seenUrls.has(item.video.url)) continue;
    seenUrls.add(item.video.url);
    videos.push(item.video);
    watched.push(item.episode);
  }

  return {
    videos,
    episodes: watched,
    watchUrl,
    error: !videos.length && lastError ? lastError.message || String(lastError) : null,
  };
}

function labelFor(type, name) {
  const value = text(name) || 'Full';
  if (/^tập\s/i.test(value) || /^full$/i.test(value)) return value;
  return type === 'series' ? `Tập ${value}` : value;
}

/** Fallback when the payload has no film record: the anchors on the page. */
function readEpisodeLinks($, url) {
  const out = [];
  const seen = new Set();
  $('.de-eps a[href*="/xem-phim/"], a[href*="/xem-phim/"].item').each((_, el) => {
    const node = $(el);
    const href = absolute(node.attr('href'), url);
    if (!href || seen.has(href)) return;
    seen.add(href);
    out.push({
      label: text(node.text()) || 'Tập',
      url: href,
      active: (node.attr('class') || '').includes('on-air'),
    });
  });
  return out;
}

/**
 * The payload labels every episode `type: "m3u8"`, even when `link` is an
 * HTML player page (embeddi.site/e/...). Trust the URL, not the label, or the
 * app hands an HTML page to the HLS parser and shows a parse error.
 */
function streamKind(link) {
  if (/\.m3u8(?:[?#]|$)/i.test(link)) return 'hls';
  // The site's own 4K copies live at /storage/hls/<id>/index.html and answer
  // with Content-Type application/vnd.apple.mpegurl (real HLS, often with
  // EXT-X-BYTERANGE or EXT-X-MAP). The .html path is a disguise, not a page.
  if (/\/storage\/hls\/[^?#]+\.html?(?:[?#]|$)/i.test(link)) return 'hls';
  if (/\.mpd(?:[?#]|$)/i.test(link)) return 'dash';
  if (/\.(?:mp4|m4v|webm|mkv|mov|flv)(?:[?#]|$)/i.test(link)) return 'file';
  return 'embed';
}

function toEpisode(initial, url) {
  const link = absolute(initial.link, url) || '';
  const kind = streamKind(link);
  const m3u8 = kind === 'hls' ? link || null : null;
  const embed = kind !== 'hls' && link ? link : null;
  return {
    server: text(initial.server) || 'Mặc định',
    name: text(initial.name) || 'Full',
    m3u8,
    embed,
    movieId: initial.movieId ?? null,
    watchUrl: url,
  };
}

function toVideo(initial, url) {
  const link = absolute(initial.link, url);
  if (!link) return null;
  return {
    url: link,
    kind: streamKind(link),
    source: text(initial.server) || 'Mặc định',
    label: text(initial.name) || 'Full',
  };
}

/* ------------------------------------------------------------------ */
/* page                                                               */
/* ------------------------------------------------------------------ */

function readPage($, url) {
  return {
    title: clean($('meta[property="og:title"]').attr('content') || $('title').first().text()),
    description: clean(
      $('meta[property="og:description"]').attr('content') ||
        $('meta[name="description"]').attr('content') ||
        ''
    ),
    poster: absolute($('meta[property="og:image"]').attr('content'), url),
    canonical: absolute($('link[rel="canonical"]').attr('href'), url) || url,
  };
}

/**
 * The site emits Vietnamese titles decomposed (NFD: "Bo\u0301ng"), which is
 * byte-different from the composed form every other source uses and would miss
 * the cross-site title match. Normalise on the way in.
 */
function clean(value) {
  return text(value).normalize('NFC');
}

function parseList(html, url, page) {
  const { items, lastPage } = parseCards(html, url);
  return {
    mode: 'list',
    page,
    items,
    episodes: [],
    videos: [],
    extras: { adapter: '500phim', count: items.length, lastPage },
  };
}

/* ------------------------------------------------------------------ */
/* cards                                                              */
/* ------------------------------------------------------------------ */

/**
 * Cards on a list page, plus the last page number the pager prints.
 *
 * The grid's markup carries a title, an alias, a poster and a corner badge —
 * and nothing else. The records behind it carry the year, the quality, the
 * language and the current episode, so they are the primary source and the
 * markup is the fallback for the one thing it has that the record may not: a
 * rendered poster URL.
 */
function parseCards(html, url) {
  const $ = cheerio.load(html);
  const lastPage = readLastPage($);

  const movies = findMovies(html);
  if (movies.length) {
    const fallback = domCards($, url);
    const bySlug = new Map(fallback.map((card) => [card.slug, card]));
    const items = [];
    const seen = new Set();

    for (const movie of movies) {
      const slug = String(movie.slug || '').trim();
      if (!slug || seen.has(slug)) continue;
      seen.add(slug);
      const dom = bySlug.get(slug);
      items.push({
        title: clean(movie.name) || dom?.title || slug,
        alias: clean(movie.origin_name) || dom?.alias || null,
        slug,
        url: `${ORIGIN}/phim/${slug}`,
        poster: absolute(movie.poster, url) || dom?.poster || null,
        year: yearOf(movie, slug),
        quality: clean(movie.quality) || null,
        episode: episodeOf(movie),
        lang: clean(movie.language) || dom?.lang || null,
      });
    }

    if (items.length) return { items, total: null, lastPage };
  }

  return { items: domCards($, url), total: null, lastPage };
}

/**
 * The film records the list page already serialises. A card's own record sits
 * under `movie` in the component tree, so every record with a slug, a name and
 * a release year is one card in the order the grid prints them.
 */
function findMovies(html) {
  const out = [];
  const seen = new Set();

  const visit = (node, depth) => {
    if (depth > MAX_WALK_DEPTH || node == null) return;
    if (typeof node === 'string') {
      // A component tree can arrive serialised inside a string prop; parse it
      // once so the records it holds are reachable.
      const trimmed = node.trimStart();
      const head = trimmed[0];
      if ((head === '{' || head === '[') && trimmed.length < 4_000_000) {
        let parsed;
        try {
          parsed = JSON.parse(node);
        } catch {
          return;
        }
        visit(parsed, depth + 1);
      }
      return;
    }
    if (Array.isArray(node)) {
      for (const item of node) visit(item, depth + 1);
      return;
    }
    if (typeof node !== 'object') return;

    if (
      typeof node.slug === 'string' &&
      typeof node.name === 'string' &&
      'publish_year' in node &&
      !Array.isArray(node.episodes) &&
      !seen.has(node.slug)
    ) {
      seen.add(node.slug);
      out.push(node);
    }
    for (const value of Object.values(node)) visit(value, depth + 1);
  };

  for (const row of flightRows(html)) visit(row, 0);
  return out;
}

/** Cards read straight off the grid, used when the payload has no records. */
function domCards($, url) {
  const items = [];
  const seen = new Set();

  // The grid is one `.row-content`; a page can also carry a "top" row above it
  // whose cards are not part of the page being browsed. Restrict to the grid,
  // and fall back to the whole document only when there is no grid.
  let anchors = $('.row-content a.v-thumbnail[href]');
  if (!anchors.length) anchors = $('a.v-thumbnail[href]');

  anchors.each((_, el) => {
    const node = $(el);
    const href = absolute(node.attr('href'), url);
    const match = href && href.match(/\/phim\/([^/?#]+)/);
    if (!match || seen.has(match[1])) return;
    const slug = match[1];
    seen.add(slug);

    const card = node.closest('.sw-cover');
    const scope = card.length ? card : node.parent();
    const badges = scope
      .find('.pin-new strong')
      .map((__, strong) => text($(strong).text()))
      .get()
      .filter(Boolean);

    items.push({
      title:
        clean(scope.find('.item-title a').first().attr('title')) ||
        clean(scope.find('.item-title').first().text()) ||
        clean(node.find('img').first().attr('alt')) ||
        slug,
      alias: clean(scope.find('.alias-title a').first().attr('title')) || null,
      slug,
      url: `${ORIGIN}/phim/${slug}`,
      poster: absolute(node.find('img').first().attr('src'), url),
      year: yearFromSlug(slug),
      quality: null,
      // The corner badge is "PĐ. 4" (phụ đề, tập 4) or "TM. 4" (thuyết
      // minh). Split it: the number is the episode, the letters are the
      // language — which is what the card footer already shows for films.
      episode: episodeFromBadges(badges),
      lang: languageFromBadges(badges) || songNguBadge(scope),
    });
  });

  return items;
}

/** A series badge is the episode the site is up to, not the one you watched. */
function episodeOf(movie) {
  if (movie.type !== 'series') return null;
  const current = clean(movie.episode_current);
  if (current && /tập|hoàn|full/i.test(current)) return current;
  const latest = clean((movie.latestEpisodes || [])[0]?.name);
  if (!latest) return null;
  return /^\d+$/.test(latest) ? `Tập ${latest}` : latest;
}

function yearOf(movie, slug) {
  const year = Number(movie.publish_year);
  return Number.isFinite(year) && year > 1900 ? String(year) : yearFromSlug(slug);
}

/* ------------------------------------------------------------------ */
/* helpers                                                            */
/* ------------------------------------------------------------------ */

/** Last page number the pager prints. `?page=761` answers 200 with no cards. */
function readLastPage($) {
  let last = 1;
  $('.v-pagination a[href]').each((_, el) => {
    const href = $(el).attr('href') || '';
    const match = href.match(/[?&]page=(\d+)/);
    if (match) last = Math.max(last, Number(match[1]));
  });
  return last;
}

/** "PĐ. 4" → "Tập 4"; a bare "PĐ." carries no episode number. */
function episodeFromBadges(badges) {
  for (const badge of badges) {
    const match = String(badge).match(/(\d+)\s*$/);
    if (match) return `Tập ${match[1]}`;
  }
  return null;
}

function languageFromBadges(badges) {
  for (const badge of badges) {
    if (/^PĐ/i.test(badge)) return 'Phụ đề';
    if (/^TM/i.test(badge)) return 'Thuyết minh';
  }
  return null;
}

function songNguBadge(scope) {
  const label = text(scope.find('.poster-badge-sn').first().text());
  return /song ngữ/i.test(label) ? 'Song ngữ' : null;
}

/** Most slugs end with the release year ("co-dau-ma-2025"). */
function yearFromSlug(slug) {
  const match = String(slug || '').match(/-((?:19|20)\d{2})$/);
  return match ? match[1] : null;
}
