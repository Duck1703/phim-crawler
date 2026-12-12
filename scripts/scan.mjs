// Step 4: where does a WordPress-based movie site actually keep its data?
// Check the listing page for server-rendered links, and the theme JS for the
// endpoint it calls.

import * as cheerio from 'cheerio';
import { fetchPage } from '../lib/crawler.js';

const listingUrl = process.argv[2];
const jsUrl = process.argv[3];

const out = {};

if (listingUrl) {
  const page = await fetchPage(listingUrl, { timeoutMs: 25000 });
  const $ = cheerio.load(page.html);
  const host = new URL(page.finalUrl).hostname.replace(/^www\./, '');

  const links = [];
  $('a[href]').each((_, el) => {
    let href = $(el).attr('href');
    if (!href) return;
    if (/^https?:\/\//i.test(href)) {
      try {
        const u = new URL(href);
        if (u.hostname.replace(/^www\./, '') !== host) return;
        href = u.pathname;
      } catch {
        return;
      }
    }
    if (!/^\//.test(href)) return;
    links.push(href);
  });

  const groups = new Map();
  for (const href of links) {
    const segs = href.split('/').filter(Boolean);
    const key = segs.length >= 2 ? `/${segs[0]}/` : '/<root>/';
    groups.set(key, (groups.get(key) || 0) + 1);
  }

  out.listing = {
    url: page.finalUrl,
    bytes: page.html.length,
    title: ($('title').first().text() || '').trim(),
    groups: [...groups.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([p, n]) => ({ p, n })),
    samples: [...new Set(links)].filter((h) => h.split('/').filter(Boolean).length >= 2).slice(0, 15),
    rootSlugs: [...new Set(links)]
      .map((h) => h.split('/').filter(Boolean))
      .filter((s) => s.length === 1)
      .map((s) => s[0])
      .filter((s) => !/^(page|feed|wp-|cdn-cgi|manifest)/.test(s))
      .slice(0, 20),
    cardClasses: [...new Set($('[class*="item"], [class*="card"], [class*="movie"], [class*="film"]')
      .map((_, el) => $(el).attr('class'))
      .get())].slice(0, 15),
  };
}

if (jsUrl) {
  try {
    const page = await fetchPage(jsUrl, { timeoutMs: 20000 });
    const js = page.html;
    out.themeJs = {
      url: page.finalUrl,
      bytes: js.length,
      endpoints: [...new Set(
        [...js.matchAll(/["'`]((?:https?:\/\/|\/)[^"'`\s]{4,140})["'`]/g)].map((m) => m[1])
      )].filter((u) => /api|ajax|json|phim|movie|player|search/i.test(u)).slice(0, 25),
      fetchCalls: [...new Set(
        [...js.matchAll(/(?:fetch|axios\.(?:get|post)|\$\.(?:get|post|ajax))\s*\(\s*["'`]([^"'`]{2,140})["'`]/g)].map((m) => m[1])
      )].slice(0, 20),
    };
  } catch (err) {
    out.themeJs = { error: err.message };
  }
}

console.log(JSON.stringify(out, null, 2));
