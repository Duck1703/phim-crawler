// Fallback adapter: the generic four-pass extractor. Runs on any host that has
// no dedicated adapter, and its output shape matches every other adapter so
// the UI never needs to know which one fired.

import * as cheerio from 'cheerio';
import { extract } from '../crawler.js';

export default {
  id: 'generic',
  hosts: [],

  parse(html, url) {
    const parsed = extract(html, url);
    const $ = cheerio.load(html);

    return {
      mode: parsed.videos.length ? 'detail' : 'list',
      page: {
        ...parsed.page,
        title: parsed.page.title || text($('title').first().text()),
      },
      items: [],
      episodes: parsed.videos.map((v) => ({
        server: v.source,
        name: v.label || '',
        m3u8: v.kind === 'hls' ? v.url : null,
        embed: v.kind === 'embed' ? v.url : null,
        kind: v.kind,
      })),
      videos: parsed.videos,
      extras: { counts: parsed.counts },
    };
  },
};

function text(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}
