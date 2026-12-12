// Generic inspector: fetch a URL, find a marker, print the markup around it.
// The fastest way to understand a card or a player without opening DevTools.

import fs from 'node:fs/promises';
import path from 'node:path';
import { fetchPage } from '../lib/crawler.js';

const [url, marker, radiusRaw, allRaw] = process.argv.slice(2);
if (!url || !marker) {
  console.error('usage: node scripts/inspect.mjs <url> <marker> [radius=900] [all=0]');
  process.exit(1);
}

const radius = Number(radiusRaw || 900);
const all = allRaw === '1';

const page = await fetchPage(url, { timeoutMs: 25000 });
const html = page.html;

const host = new URL(page.finalUrl).hostname;
await fs.mkdir(path.join(import.meta.dirname, '..', 'debug'), { recursive: true });
await fs.writeFile(path.join(import.meta.dirname, '..', 'debug', `${host}__inspect.html`), html, 'utf8');

const hits = [];
let idx = -1;
while ((idx = html.indexOf(marker, idx + 1)) !== -1) {
  hits.push(idx);
  if (!all && hits.length >= 3) break;
}

console.log(JSON.stringify({
  url: page.finalUrl,
  bytes: html.length,
  marker,
  occurrences: all ? hits.length : undefined,
  windows: hits.map((i) => html.slice(Math.max(0, i - radius), i + radius)),
}, null, 2));
