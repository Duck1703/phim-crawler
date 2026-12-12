// thungphim.homes — WordPress with the `rophim-2` theme.
//
// Detail page:  /<slug>.html
// Player data:  window._movie = { slug, title, episodes: [ { server_name,
//               server_data: [ { name, slug, filename, link_embed, link_m3u8 } ] } ] }
//
// That episode shape is the KKPhim/PhimAPI convention: every server and every
// episode is already listed in one object, so no extra request is needed to get
// the full set. The generic regex adapter only ever saw the first stream.

import * as cheerio from 'cheerio';
import { parseAssignedObject, absolute, text, decodeEntities } from './util.js';

const ORIGIN = 'https://thungphim.homes';

export default {
  id: 'thungphim-homes',
  hosts: ['thungphim.homes'],
  base: ORIGIN,
  perPage: 24,

  /** WordPress AJAX search — the theme's own endpoint. */
  searchUrl(query) {
    return `${ORIGIN}/wp-admin/admin-ajax.php?action=rophim_search&keyword=${encodeURIComponent(query)}`;
  },

  parseSearch(json) {
    const items = Array.isArray(json?.items) ? json.items : [];
    return items.map((it) => ({
      title: text(decodeEntities(it.name)) || text(it.slug),
      alias: text(decodeEntities(it.origin_name)) || null,
      slug: it.slug || null,
      url: it.slug ? `${ORIGIN}/${it.slug}.html` : null,
      poster: absolute(it.thumb_url, ORIGIN),
      year: it.year ? String(it.year) : null,
      quality: text(it.quality) || null,
      lang: text(it.lang) || null,
      episode: null,
      genres: [],
    }));
  },

  /**
   * List pages for the catalog.
   *
   * The theme paginates with `?page=N` — `/phim-le/page/2/` answers 200 but
   * renders an empty grid, which looks like a working page and is not one.
   * Genre and region are path segments here (`/hanh-dong/`), not query
   * parameters: `?genre=` is accepted and ignored.
   */
  listUrl({ type = 'single', page = 1 } = {}) {
    const path = type === 'series' ? '/phim-bo/' : '/phim-le/';
    return `${ORIGIN}${path}${page > 1 ? `?page=${page}` : ''}`;
  },

  /** Cards on a list page. The theme ships the whole record as data-*. */
  parseCards(html, url) {
    const $ = cheerio.load(html);
    const items = [];
    const seen = new Set();

    $('.sw-item[data-slug]').each((_, el) => {
      const node = $(el);
      const slug = text(node.attr('data-slug'));
      if (!slug || seen.has(slug)) return;
      seen.add(slug);

      let genres = [];
      const rawGenres = node.attr('data-genres');
      if (rawGenres) {
        try {
          genres = JSON.parse(rawGenres).map((g) => g.name).filter(Boolean);
        } catch {
          /* keep the card, lose the genres */
        }
      }

      items.push({
        title: text(node.attr('data-title')) || slug,
        alias: text(node.attr('data-alias')) || null,
        slug,
        url: `${ORIGIN}/${slug}.html`,
        poster: absolute(node.attr('data-poster'), url),
        year: text(node.attr('data-year')) || null,
        quality: text(node.attr('data-quality')) || null,
        lang: text(node.attr('data-lang')) || null,
        episode: text(node.attr('data-episode')) || null,
        imdb: text(node.attr('data-imdb')) || null,
        type: text(node.attr('data-type')) || null,
        genres,
      });
    });

    if (!items.length) {
      $('a[href$=".html"]').each((_, el) => {
        const href = absolute($(el).attr('href'), url);
        if (!href) return;
        const match = href.match(/\/([^/]+)\.html$/);
        if (!match || seen.has(match[1])) return;
        seen.add(match[1]);
        items.push({
          title: text($(el).attr('title') || $(el).text()) || match[1],
          alias: null,
          slug: match[1],
          url: href,
          poster: null,
          year: null,
          quality: null,
          lang: null,
          episode: null,
          imdb: null,
          type: null,
          genres: [],
        });
      });
    }

    return { items, total: null };
  },

  async parse(html, url) {
    const $ = cheerio.load(html);
    const page = readPage($, url);

    const movie = parseAssignedObject(html, 'window._movie');
    if (movie && Array.isArray(movie.episodes)) {
      return parseDetail(movie, page, url);
    }

    return parseList(html, url, page);
  },
};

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

/* ------------------------------------------------------------------ */

function parseDetail(movie, page, url) {
  const episodes = [];

  for (const server of movie.episodes) {
    const serverName = text(server.server_name) || 'Server';
    for (const ep of server.server_data || []) {
      const m3u8 = absolute(ep.link_m3u8, url);
      const embed = absolute(ep.link_embed, url);
      if (!m3u8 && !embed) continue;
      episodes.push({
        server: serverName,
        name: text(ep.name) || text(ep.slug) || 'Full',
        m3u8,
        embed,
        filename: text(ep.filename) || null,
      });
    }
  }

  const videos = [];
  for (const ep of episodes) {
    if (ep.m3u8) videos.push({ url: ep.m3u8, kind: 'hls', source: ep.server, label: ep.name });
    if (ep.embed) videos.push({ url: ep.embed, kind: 'embed', source: ep.server, label: ep.name });
  }

  const servers = [...new Set(episodes.map((e) => e.server))].map((label) => ({
    label,
    active: false,
  }));

  return {
    mode: 'detail',
    page: {
      ...page,
      title: text(movie.title) || page.title,
      poster: absolute(movie.poster, url) || absolute(movie.thumb, url) || page.poster,
    },
    items: [],
    episodes,
    videos,
    extras: {
      adapter: 'thungphim-homes',
      slug: movie.slug || null,
      type: movie.type || null,
      season: movie.season ?? null,
      servers,
      episodeCount: episodes.length,
      schema: 'KKPhim/PhimAPI (episodes[].server_data[])',
    },
  };
}

/* ------------------------------------------------------------------ */

function parseList(html, url, page) {
  const { items } = parseCards(html, url);
  return {
    mode: 'list',
    page,
    items,
    episodes: [],
    videos: [],
    extras: { adapter: 'thungphim-homes', count: items.length },
  };
}
