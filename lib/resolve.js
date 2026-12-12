// Stage 3: an iframe player is not the video — it is a second page that
// renders the video. Resolve it one level deep, extract again, and stop.

import { extract, fetchPage, CrawlError } from './crawler.js';

const MAX_DEPTH = 2;
const MAX_FETCHES = 4;

/** Normalise the embed URLs people actually paste into canonical player URLs. */
export function normalizeEmbed(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return url;
  }
  const host = u.hostname.replace(/^www\./, '');

  if (host === 'youtube.com' || host === 'm.youtube.com') {
    const id = u.searchParams.get('v');
    if (id) return `https://www.youtube.com/embed/${id}`;
  }
  if (host === 'youtu.be') {
    const id = u.pathname.slice(1).split('/')[0];
    if (id) return `https://www.youtube.com/embed/${id}`;
  }
  if (host === 'vimeo.com') {
    const id = u.pathname.split('/').filter(Boolean)[0];
    if (id && /^\d+$/.test(id)) return `https://player.vimeo.com/video/${id}`;
  }
  if (host === 'dailymotion.com') {
    const id = u.pathname.split('/').filter(Boolean).pop();
    if (id) return `https://www.dailymotion.com/embed/video/${id}`;
  }
  return u.href;
}

/**
 * Walk iframe players until a real stream turns up.
 * Bounded: depth <= 2, at most 4 network fetches, no URL visited twice.
 */
export async function resolveIframes(seed, { onStage } = {}) {
  const seen = new Set();
  const streams = [];
  const visited = [];
  let fetches = 0;

  const queue = seed
    .filter((v) => v.kind === 'embed' || v.kind === 'page')
    .map((v) => ({ url: normalizeEmbed(v.url), depth: 0, from: v.source }));

  while (queue.length && fetches < MAX_FETCHES) {
    const job = queue.shift();
    if (seen.has(job.url)) continue;
    seen.add(job.url);
    fetches++;

    if (job.depth > MAX_DEPTH) continue;

    onStage?.({
      stage: 'resolve',
      url: job.url,
      depth: job.depth,
      note: `Mở player lồng (tầng ${job.depth})`,
    });

    let page;
    try {
      page = await fetchPage(job.url, { timeoutMs: 15000, referer: job.from });
    } catch (err) {
      visited.push({ url: job.url, ok: false, error: err.message });
      continue;
    }

    const result = extract(page.html, page.finalUrl);
    visited.push({
      url: job.url,
      ok: true,
      title: result.page.title,
      found: result.videos.length,
    });

    for (const v of result.videos) {
      if (v.kind === 'hls' || v.kind === 'file' || v.kind === 'dash') {
        streams.push({ ...v, resolvedFrom: job.url });
      } else if ((v.kind === 'embed' || v.kind === 'page') && job.depth < MAX_DEPTH) {
        queue.push({ url: normalizeEmbed(v.url), depth: job.depth + 1, from: job.url });
      }
    }

    // A player page that yields a stream is done — stop chasing siblings.
    if (streams.length) break;
  }

  return { streams, visited, fetches };
}

export { CrawlError };
