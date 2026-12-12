// thungphim.cv — custom PHP build, no WordPress.
//
// Two different pages matter:
//   /phim/<slug>       info page, no player
//   /xem-phim/<slug>   watch page, player config in <script id="rx-player-data">
//
// The player is ArtPlayer. The config is a JSON script tag, so extraction is a
// JSON.parse rather than a regex — which is why the generic adapter used to
// return the preroll ad video alongside the real stream. Here the ad is
// dropped explicitly: it lives in `tvc`, never in `m3u8`.

import * as cheerio from 'cheerio';
import { parseJsonScript, absolute, text, posterFrom, decodeEntities } from './util.js';

const ORIGIN = 'https://thungphim.cv';
const MAX_SERVERS = 4;

export default {
  id: 'thungphim-cv',
  hosts: ['thungphim.cv'],
  base: ORIGIN,
  perPage: 48,

  /** genre, region and year compose on this site, so every combination works. */
  supportsFilter() {
    return true;
  },

  /** The site's own suggest endpoint — stable JSON, no markup parsing. */
  searchUrl(query) {
    return `${ORIGIN}/api/?action=search_suggest&q=${encodeURIComponent(query)}`;
  },

  parseSearch(json) {
    const items = Array.isArray(json?.items) ? json.items : [];
    return items.map((it) => ({
      title: text(it.name) || text(it.slug),
      alias: text(it.origin) || null,
      slug: it.slug || null,
      url: absolute(it.url, ORIGIN) || (it.slug ? `${ORIGIN}/phim/${it.slug}` : null),
      watchUrl: it.slug ? `${ORIGIN}/xem-phim/${it.slug}` : null,
      poster: absolute(it.thumb, ORIGIN),
      year: it.year ? String(it.year) : null,
      quality: null,
      lang: null,
      episode: null,
      genres: [],
    }));
  },

  /**
   * List pages for the catalog.
   *
   * Filters are the site's own query parameters and they compose:
   *   /phim-le/?genre=hanh-dong&region=han-quoc&year=2024
   *   /phim-le/page/3/?genre=hanh-dong
   * The path keeps the type, the query keeps the filters, the path segment
   * keeps the page — three axes that do not collide.
   */
  listUrl({ type = 'single', genre, region, year, page = 1 } = {}) {
    const path = type === 'series' ? '/phim-bo' : '/phim-le';
    const tail = page > 1 ? `/page/${page}/` : '/';
    const qs = new URLSearchParams();
    if (genre) qs.set('genre', genre);
    if (region) qs.set('region', region);
    if (year) qs.set('year', String(year));
    const query = qs.toString();
    return `${ORIGIN}${path}${tail}${query ? `?${query}` : ''}`;
  },

  /** Cards on a list page, plus the "(20,247 phim)" total when present. */
  parseCards(html, url) {
    const $ = cheerio.load(html);
    const items = [];
    const seen = new Set();

    $('.sw-item').each((_, el) => {
      const node = $(el);
      const href = absolute(node.find('a.v-thumbnail').first().attr('href'), url);
      const match = href && href.match(/\/phim\/([^/?#]+)/);
      if (!match || seen.has(match[1])) return;
      const slug = match[1];
      seen.add(slug);

      const title =
        text(node.find('.item-title a').first().text()) ||
        text(node.find('.item-title').first().text()) ||
        text(node.find('img').first().attr('alt')) ||
        slug;

      items.push({
        title,
        alias: text(node.find('.alias-title a').first().text()) || null,
        slug,
        url: `${ORIGIN}/phim/${slug}`,
        poster: absolute(node.find('img').first().attr('src'), url),
        year: yearFromSlug(slug),
        // The badge above the poster is the print quality ("P.Đề", "FHD");
        // the line under the title is the episode state ("Full", "Tập 8").
        quality: text(node.find('.pin-new .rect').last().text()) || null,
        episode: text(node.find('.info-line').first().text()) || null,
        lang: null,
      });
    });

    return { items, total: readTotal($) };
  },

  /** The filter menus on a list page — genres, regions and years, labelled. */
  parseFacets(html) {
    const $ = cheerio.load(html);
    const groups = {};

    $('.rx-filter').each((_, el) => {
      const node = $(el);
      const label = text(node.find('.rx-filter-btn').first().text()).toLowerCase();
      const key = label.includes('thể loại') ? 'genres' : label.includes('quốc gia') ? 'regions' : label.includes('năm') ? 'years' : null;
      if (!key) return;

      const list = [];
      node.find('.rx-filter-menu a[href]').each((__, a) => {
        const anchor = $(a);
        const href = anchor.attr('href') || '';
        const params = new URL(href, ORIGIN).searchParams;
        const slug = params.get(key === 'genres' ? 'genre' : key === 'regions' ? 'region' : 'year');
        const name = text(anchor.text());
        if (!slug || !name || /^tất cả/i.test(name)) return;
        if (!list.some((x) => x.slug === slug)) list.push({ slug, label: name });
      });
      groups[key] = list;
    });

    return {
      genres: groups.genres || [],
      regions: groups.regions || [],
      years: (groups.years || []).sort((a, b) => Number(b.slug) - Number(a.slug)),
    };
  },

  async parse(html, url, ctx = {}) {
    const $ = cheerio.load(html);
    const page = readPage($, url);
    const path = new URL(url).pathname;

    if (path.startsWith('/xem-phim/')) {
      return parseWatch($, html, url, page, ctx);
    }

    if (path.startsWith('/phim/')) {
      const watchUrl = findWatchLink($, url);
      const result = {
        mode: 'detail',
        page,
        items: [],
        episodes: [],
        videos: [],
        extras: { watchUrl, note: watchUrl ? 'Trang thông tin — đã tìm thấy trang xem.' : 'Trang thông tin, không có player.' },
      };

      // A detail page carries no stream, but it names the watch page. Follow it.
      if (watchUrl && ctx.deep !== false && ctx.fetchPage) {
        try {
          const watchPage = await ctx.fetchPage(watchUrl, { timeoutMs: 15000, referer: url });
          const watch = await parseWatch(
            cheerio.load(watchPage.html),
            watchPage.html,
            watchPage.finalUrl,
            readPage(cheerio.load(watchPage.html), watchPage.finalUrl),
            ctx
          );
          result.episodes = watch.episodes;
          result.videos = watch.videos;
          // Keep the watch page's own metadata: server list, episode list and
          // the dropped-ad record all live there, not on the info page.
          result.extras = {
            ...watch.extras,
            ...result.extras,
            watchUrl: watchPage.finalUrl,
            followed: true,
          };
          result.page = { ...result.page, ...watch.page, title: result.page.title };
          if (watch.page.poster) result.page.poster = watch.page.poster;
        } catch (err) {
          result.extras.followError = err.message;
        }
      }
      return result;
    }

    return parseList($, url, page);
  },
};

/* ------------------------------------------------------------------ */

function readPage($, url) {
  return {
    title: text(
      $('meta[property="og:title"]').attr('content') || $('title').first().text()
    ),
    description: text(
      $('meta[property="og:description"]').attr('content') ||
        $('meta[name="description"]').attr('content') ||
        ''
    ),
    poster: absolute($('meta[property="og:image"]').attr('content'), url),
    canonical: absolute($('link[rel="canonical"]').attr('href'), url) || url,
  };
}

function findWatchLink($, url) {
  let found = null;
  $('a[href]').each((_, el) => {
    if (found) return;
    const href = absolute($(el).attr('href'), url);
    if (href && href.includes('/xem-phim/')) found = href;
  });
  return found;
}

/* ------------------------------------------------------------------ */

async function parseWatch($, html, url, page, ctx) {
  const data = parseJsonScript($, '#rx-player-data');

  if (!data) {
    return {
      mode: 'detail',
      page,
      items: [],
      episodes: [],
      videos: [],
      extras: { note: 'Không thấy #rx-player-data — trang có thể đã đổi cấu trúc.' },
    };
  }

  const servers = readServers($, url);
  const episodeList = readEpisodeList($, url);
  const active = servers.find((s) => s.active) || servers[0] || null;

  const episodes = [];
  const current = {
    server: active ? active.label : 'Mặc định',
    name: text(data.epLabel || data.title || 'Full'),
    m3u8: absolute(data.m3u8, url),
    embed: absolute(data.embed, url),
    movieId: data.movieId ?? null,
    watchUrl: url,
  };
  if (current.m3u8 || current.embed) episodes.push(current);

  // Each ?sv=N is a different server. Fetch them only when asked.
  if (ctx.deep !== false && ctx.fetchPage && servers.length > 1) {
    const others = servers.filter((s) => s.url && s.url !== url).slice(0, MAX_SERVERS);
    for (const server of others) {
      try {
        const res = await ctx.fetchPage(server.url, { timeoutMs: 12000, referer: url });
        const sub = parseJsonScript(cheerio.load(res.html), '#rx-player-data');
        if (!sub) continue;
        const m3u8 = absolute(sub.m3u8, res.finalUrl);
        const embed = absolute(sub.embed, res.finalUrl);
        if (!m3u8 && !embed) continue;
        if (episodes.some((e) => e.m3u8 && e.m3u8 === m3u8)) continue;
        episodes.push({
          server: server.label,
          name: text(sub.epLabel || sub.title || 'Full'),
          m3u8,
          embed,
          movieId: sub.movieId ?? null,
          watchUrl: server.url,
        });
      } catch {
        /* one dead server must not kill the others */
      }
    }
  }

  return {
    mode: 'detail',
    page: {
      ...page,
      title: text(data.movieName || data.title || page.title),
      poster: absolute(data.poster, url) || page.poster,
    },
    items: [],
    episodes,
    videos: toVideos(episodes),
    extras: {
      adapter: 'thungphim-cv',
      movieId: data.movieId ?? null,
      slug: data.slug || null,
      player: 'ArtPlayer',
      adUrl: data.tvc?.url || null,
      adDropped: Boolean(data.tvc?.url),
      servers: servers.map((s) => ({ label: s.label, active: s.active })),
      episodeList,
      episodeCount: episodeList.length || 1,
      apiUrl: data.apiUrl || null,
      csrf: data.csrf || null,
    },
  };
}

function readServers($, url) {
  const out = [];
  const seen = new Set();

  // The site ships two layouts: `rx-watch-ver` on film pages, `tph-server` on
  // series pages. Both are the same control, so read the union.
  $('a.rx-watch-ver, a.tph-server').each((_, el) => {
    const node = $(el);
    const href = absolute(node.attr('href'), url);
    if (!href || seen.has(href)) return;
    seen.add(href);

    const clone = node.clone();
    clone.find('.tph-svcount').remove();
    const label = text(clone.text()) || `Server ${out.length + 1}`;

    out.push({
      label,
      url: href,
      active: (node.attr('class') || '').includes('active'),
    });
  });
  return out;
}

/** Series pages list every episode as `a.tph-ep`; film pages have none. */
function readEpisodeList($, url) {
  const out = [];
  const seen = new Set();
  $('a.tph-ep').each((_, el) => {
    const node = $(el);
    const href = absolute(node.attr('href'), url);
    if (!href || seen.has(href)) return;
    seen.add(href);
    out.push({
      label: text(node.text()),
      url: href,
      active: (node.attr('class') || '').includes('on-air'),
    });
  });
  return out;
}

function toVideos(episodes) {
  const videos = [];
  for (const ep of episodes) {
    if (ep.m3u8) {
      videos.push({ url: ep.m3u8, kind: 'hls', source: ep.server, label: ep.name });
    }
    if (ep.embed) {
      videos.push({ url: ep.embed, kind: 'embed', source: ep.server, label: ep.name });
    }
  }
  return videos;
}

/* ------------------------------------------------------------------ */

function parseList($, url, page) {
  const seen = new Map();

  $('a[href]').each((_, el) => {
    const node = $(el);
    const href = absolute(node.attr('href'), url);
    if (!href || !href.includes('/phim/')) return;

    const match = href.match(/\/phim\/([^/?#]+)/);
    if (!match) return;
    const slug = match[1];
    if (seen.has(slug)) {
      // A later anchor may carry the real title; keep the first non-empty one.
      const existing = seen.get(slug);
      if (!existing.title) {
        const t = text(node.attr('title') || node.text());
        if (t) existing.title = t;
      }
      return;
    }

    const container = nearestCard($, node);
    const title =
      text($('h3.media-title a', container).first().text()) ||
      text(node.attr('title')) ||
      text(node.text()) ||
      text(node.attr('aria-label')).replace(/^Xem phim\s+/i, '') ||
      slug;

    seen.set(slug, {
      title,
      slug,
      url: `${ORIGIN}/phim/${slug}`,
      watchUrl: `${ORIGIN}/xem-phim/${slug}`,
      poster: posterFrom($, container, url),
      episode: text($('.tag-classic', container).last().text()) || null,
      year: text($('.tag-classic', container).first().text()) || null,
    });
  });

  const items = [...seen.values()];

  return {
    mode: 'list',
    page,
    items,
    episodes: [],
    videos: [],
    extras: { adapter: 'thungphim-cv', count: items.length },
  };
}

/** Walk up a few levels looking for the card that wraps a link. */
function nearestCard($, node) {
  let current = node;
  for (let i = 0; i < 4; i++) {
    const parent = current.parent();
    if (!parent.length) break;
    current = parent;
    if (current.find('img').length) return current;
    if (current.hasClass('slide-elements')) return current;
  }
  return current;
}

/** "(20,247 phim)" in the row header, or null when the page omits it. */
function readTotal($) {
  const raw = text($('.row-header').first().text());
  const match = raw.match(/\(([\d.,]+)\s*phim\)/i);
  if (!match) return null;
  const n = Number(match[1].replace(/[.,]/g, ''));
  return Number.isFinite(n) ? n : null;
}

/**
 * Most cv slugs end with the release year ("the-well-2026"). The list card
 * does not print the year anywhere else, so the slug is the only source.
 */
function yearFromSlug(slug) {
  const match = String(slug || '').match(/-((?:19|20)\d{2})$/);
  return match ? match[1] : null;
}
