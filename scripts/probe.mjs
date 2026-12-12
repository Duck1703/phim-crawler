// Diagnostic probe: fetch a page and dump the structural facts that decide
// which extraction strategy it needs. Used to compare hosts before writing
// an adapter for each.

import fs from 'node:fs/promises';
import path from 'node:path';
import { fetchPage, extract } from '../lib/crawler.js';

const DEBUG_DIR = path.join(import.meta.dirname, '..', 'debug');

const targets = process.argv.slice(2);
if (!targets.length) {
  console.error('usage: node scripts/probe.mjs <url> [url...]');
  process.exit(1);
}

await fs.mkdir(DEBUG_DIR, { recursive: true });

function tally(html, re) {
  return (html.match(re) || []).length;
}

function uniq(list) {
  return [...new Set(list.filter(Boolean))];
}

const report = [];

for (const url of targets) {
  const host = new URL(url).hostname;
  const row = { host, url };

  try {
    const page = await fetchPage(url, { timeoutMs: 25000 });
    const html = page.html;
    const low = html.toLowerCase();

    row.status = page.status;
    row.finalUrl = page.finalUrl;
    row.bytes = html.length;

    row.markers = {
      video: tally(low, /<video/g),
      iframe: tally(low, /<iframe/g),
      scriptInline: tally(low, /<script(?![^>]*\bsrc=)/g),
      scriptExternal: tally(low, /<script[^>]*\bsrc=/g),
      m3u8: tally(low, /m3u8/g),
      mp4: tally(low, /\.mp4/g),
      cloudflare: /cf-browser-verification|challenge-platform|cf_chl_opt/.test(low),
      nextData: low.includes('__next_data__'),
      nuxt: low.includes('__nuxt'),
      react: low.includes('__react'),
      playerVars: tally(low, /\b(?:player|jwplayer|plyr|clappr|artplayer|videojs|hls)\b/g),
    };

    const parsed = extract(html, page.finalUrl);
    row.extracted = parsed.counts;
    row.samples = parsed.videos.slice(0, 8).map((v) => ({ kind: v.kind, source: v.source, url: v.url.slice(0, 140) }));

    // structural inventory — the part that decides adapter shape
    row.scripts = uniq([...html.matchAll(/<script[^>]*\bsrc=["']([^"']+)["']/gi)].map((m) => m[1])).slice(0, 25);
    row.iframes = uniq([...html.matchAll(/<iframe[^>]*\bsrc=["']([^"']+)["']/gi)].map((m) => m[1])).slice(0, 15);

    // API-shaped endpoints: the thing a real adapter talks to
    row.endpoints = uniq([
      ...html.matchAll(/["'](\/(?:api|ajax|wp-json|graphql|player|phim|movie|watch)[^"'\s]{0,80})["']/gi),
    ].map((m) => m[1])).slice(0, 30);

    // absolute JSON-ish endpoints
    row.absoluteApis = uniq([
      ...html.matchAll(/https?:\/\/[^\s"'<>]+?\/(?:api|ajax|wp-json|graphql)[^\s"'<>]{0,80}/gi),
    ].map((m) => m[0])).slice(0, 20);

    // slug discovery: how links to detail pages look
    row.linkPatterns = uniq([
      ...html.matchAll(/<a[^>]*\bhref=["']([^"']{4,120})["']/gi),
    ].map((m) => m[1]).filter((h) => /^\/[^/]+\//.test(h))).slice(0, 20);

    const slug = path.join(DEBUG_DIR, `${host}.html`);
    await fs.writeFile(slug, html, 'utf8');
    row.savedTo = slug;
  } catch (err) {
    row.error = err.message;
  }

  report.push(row);
}

console.log(JSON.stringify(report, null, 2));
