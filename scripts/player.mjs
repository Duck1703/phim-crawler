// Step 3: open one watch page and describe exactly how it hands over a stream.
// This is the file that tells you which adapter shape a host needs.

import fs from 'node:fs/promises';
import path from 'node:path';
import * as cheerio from 'cheerio';
import { fetchPage } from '../lib/crawler.js';

const DEBUG_DIR = path.join(import.meta.dirname, '..', 'debug');
const url = process.argv[2];
if (!url) {
  console.error('usage: node scripts/player.mjs <watch-url>');
  process.exit(1);
}

const host = new URL(url).hostname;
const page = await fetchPage(url, { timeoutMs: 25000 });
const html = page.html;
const $ = cheerio.load(html);

const uniq = (a) => [...new Set(a.filter(Boolean))];

const mediaHits = [];
for (const m of html.matchAll(/(?:https?:)?\/\/[^\s"'<>\\)]+?\.(?:m3u8|mp4|mpd)[^\s"'<>\\)]*/gi)) {
  mediaHits.push(m[0]);
}

const inlinePlayerScripts = $('script:not([src])')
  .map((_, el) => $(el).text())
  .get()
  .filter((t) => /\b(player|jwplayer|hls|m3u8|source|file|video|embed|iframe|stream)\b/i.test(t))
  .map((t) => t.replace(/\s+/g, ' ').trim().slice(0, 700));

const apiCalls = uniq([
  ...html.matchAll(/["']((?:\/|https?:\/\/[^"'\s]+?)(?:api|ajax)[^"'\s]{0,120})["']/gi),
].map((m) => m[1]));

const dataAttrs = [];
$('*').each((_, el) => {
  const attribs = el.attribs || {};
  for (const [k, v] of Object.entries(attribs)) {
    if (!k.startsWith('data-')) continue;
    if (!/(src|url|file|video|stream|player|movie|film|episode|id|slug|server)/i.test(k)) continue;
    if (!v || v.length > 200) continue;
    dataAttrs.push({ tag: el.tagName, key: k, value: v });
  }
});

const out = {
  host,
  requested: url,
  finalUrl: page.finalUrl,
  status: page.status,
  bytes: html.length,
  title: ($('meta[property="og:title"]').attr('content') || $('title').first().text() || '').trim(),
  counts: {
    videoTags: $('video').length,
    iframes: $('iframe').length,
    mediaUrls: mediaHits.length,
    inlineScripts: $('script:not([src])').length,
  },
  iframes: uniq($('iframe').map((_, el) => $(el).attr('src') || $(el).attr('data-src')).get()).slice(0, 10),
  videoSources: uniq($('video, video source').map((_, el) => $(el).attr('src') || $(el).attr('data-src')).get()).slice(0, 10),
  mediaUrls: uniq(mediaHits).slice(0, 15),
  apiCalls: apiCalls.slice(0, 25),
  dataAttrs: dataAttrs.slice(0, 30),
  inlinePlayerScripts: inlinePlayerScripts.slice(0, 8),
};

await fs.writeFile(path.join(DEBUG_DIR, `${host}__watch.html`), html, 'utf8');

console.log(JSON.stringify(out, null, 2));
