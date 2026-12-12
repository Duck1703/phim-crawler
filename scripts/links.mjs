// Step 2 of the comparison: a homepage is a catalog, not a player. Find the
// detail pages, then find which one actually carries a stream.

import fs from 'node:fs/promises';
import path from 'node:path';
import * as cheerio from 'cheerio';

const DEBUG_DIR = path.join(import.meta.dirname, '..', 'debug');

const hosts = process.argv.slice(2);

for (const host of hosts) {
  const file = path.join(DEBUG_DIR, `${host}.html`);
  let html;
  try {
    html = await fs.readFile(file, 'utf8');
  } catch {
    console.log(JSON.stringify({ host, error: 'no saved html' }));
    continue;
  }

  const $ = cheerio.load(html);
  const groups = new Map();
  const detailCandidates = [];

  $('a[href]').each((_, el) => {
    let href = $(el).attr('href');
    if (!href || href.startsWith('#')) return;
    // Normalise same-host absolute links to a path — thungphim.cv writes
    // every href in full, so a relative-only scan sees almost nothing.
    if (/^https?:\/\//i.test(href)) {
      try {
        const u = new URL(href);
        if (u.hostname.replace(/^www\./, '') !== host.replace(/^www\./, '')) return;
        href = u.pathname + u.search;
      } catch {
        return;
      }
    }
    if (/^(mailto|tel|javascript):/i.test(href)) return;
    const segs = href.split('/').filter(Boolean);
    if (!segs.length) return;
    const key = segs.length >= 2 ? `/${segs[0]}/` : '/<root>/';
    groups.set(key, (groups.get(key) || 0) + 1);
    if (segs.length >= 2) {
      detailCandidates.push({ href, text: $(el).text().trim().slice(0, 70) });
    }
  });

  // Dedupe, keep the longest sample per prefix
  const seen = new Set();
  const picks = [];
  for (const c of detailCandidates) {
    const prefix = '/' + c.href.split('/').filter(Boolean)[0] + '/';
    if (seen.has(prefix)) continue;
    seen.add(prefix);
    picks.push(c);
  }

  const top = [...groups.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12);

  console.log(
    JSON.stringify(
      {
        host,
        hrefGroups: top.map(([k, n]) => ({ prefix: k, count: n })),
        picks: picks.slice(0, 12),
      },
      null,
      2
    )
  );
}
