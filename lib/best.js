// Picks the one stream worth playing, so the interface never shows a server
// list. The origin exposes several mirrors of the same film; they differ in
// resolution, bitrate, and whether they answer at all. Probing the master
// playlists is the only way to know which is actually the best copy.

import { UA } from './crawler.js';

const PROBE_TIMEOUT_MS = 6000;
const PROBE_LIMIT = 8;
const TEXT_LIMIT = 64 * 1024;

const KIND_RANK = { hls: 0, dash: 1, file: 2, embed: 3 };

// A label that names an audio track, not a mirror.
const LANG_RE = /vietsub|phụ đề|thuyết minh|lồng tiếng/i;

/**
 * Rank every candidate and return the best plus a short fallback chain.
 * HLS masters are probed in parallel; a mirror that answers 401 or times out
 * sinks to the bottom instead of becoming the default.
 */
export async function chooseStreams(videos) {
  const candidates = (videos || []).filter((v) => v?.url && v.kind !== 'page');
  if (!candidates.length) return { best: null, alternatives: [], languages: [] };

  const probed = await Promise.all(
    candidates.slice(0, PROBE_LIMIT).map((v, index) => probe(v, index))
  );

  const ranked = probed.sort(compare);

  const best = ranked[0];
  const alternatives = ranked.slice(1, 4).filter((c) => c.ok || c.v.kind === 'embed');

  const languages = groupLanguages(ranked);

  return {
    best: decorate(best),
    alternatives: alternatives.map(decorate),
    languages: languages.map(({ key, candidate }) => ({
      key,
      ...decorate(candidate),
    })),
  };
}

async function probe(v, index) {
  const base = { v, index, ok: true, height: 0, bandwidth: 0, blocked: false };

  if (v.kind === 'embed') {
    // An embed that sends X-Frame-Options renders as a black rectangle with no
    // error the page can catch, so the headers decide whether it is usable.
    return { ...base, ...(await probeEmbed(v.url)) };
  }

  if (v.kind !== 'hls') {
    // Files cannot be measured without downloading them; they keep their
    // declared shape and lose to a probed manifest on quality.
    return base;
  }

  const info = await probeHls(v.url);
  return { ...base, ...info };
}

/** Can this embed page be framed at all? */
async function probeEmbed(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);

  try {
    const res = await fetch(url, {
      headers: { 'user-agent': UA, accept: 'text/html,*/*;q=0.8', 'accept-language': 'vi-VN,vi;q=0.9' },
      redirect: 'follow',
      signal: controller.signal,
    });

    const xfo = (res.headers.get('x-frame-options') || '').toLowerCase();
    const csp = res.headers.get('content-security-policy') || '';
    const framed = !xfo.includes('deny') && !xfo.includes('sameorigin') && !/frame-ancestors[^;]*(none|'self')/i.test(csp);

    if (!res.ok) return { ok: false, blocked: true, status: res.status };
    if (!framed) return { ok: false, blocked: true };
    return { ok: true, blocked: false };
  } catch (err) {
    return { ok: false, blocked: false, error: err?.name === 'AbortError' ? 'timeout' : err?.message };
  } finally {
    clearTimeout(timer);
  }
}

/** Read a master playlist and keep its highest variant. */
async function probeHls(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);

  try {
    const res = await fetch(url, {
      headers: { 'user-agent': UA, accept: '*/*', 'accept-language': 'vi-VN,vi;q=0.9' },
      redirect: 'follow',
      signal: controller.signal,
    });
    if (!res.ok) return { ok: false, status: res.status };

    const text = (await res.text()).slice(0, TEXT_LIMIT);
    const variant = topVariant(text);
    return { ok: true, ...variant };
  } catch (err) {
    return {
      ok: false,
      error: err?.name === 'AbortError' ? 'timeout' : err?.message || 'lỗi mạng',
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Highest `RESOLUTION` (falling back to `BANDWIDTH`) across `EXT-X-STREAM-INF`
 * lines. A media playlist has no variants — it plays as-is, quality unknown.
 */
function topVariant(text) {
  let height = 0;
  let bandwidth = 0;

  for (const line of text.split('\n')) {
    if (!line.startsWith('#EXT-X-STREAM-INF')) continue;

    const res = line.match(/RESOLUTION=(\d+)x(\d+)/i);
    if (res) height = Math.max(height, Number(res[2]));

    const bw = line.match(/BANDWIDTH=(\d+)/i);
    if (bw) bandwidth = Math.max(bandwidth, Number(bw[1]));
  }

  return { height, bandwidth };
}

function compare(a, b) {
  const keys = [
    [a.ok ? 0 : 1, b.ok ? 0 : 1],
    [-(a.height || 0), -(b.height || 0)],
    [-(a.bandwidth || 0), -(b.bandwidth || 0)],
    [KIND_RANK[a.v.kind] ?? 9, KIND_RANK[b.v.kind] ?? 9],
    [a.index, b.index],
  ];
  for (const [x, y] of keys) {
    if (x !== y) return x - y;
  }
  return 0;
}

/** One best entry per audio track, ordered Vietsub first. */
function groupLanguages(ranked) {
  const groups = new Map();

  for (const c of ranked) {
    const key = languageKey(c.v);
    if (!key) continue;
    if (!groups.has(key)) groups.set(key, c);
  }

  return [...groups.entries()]
    .map(([key, candidate]) => ({ key, candidate }))
    .sort((a, b) => langWeight(a.key) - langWeight(b.key));
}

function languageKey(v) {
  const raw = `${v.source || ''} ${v.label || ''}`.trim();
  const hit = raw.match(LANG_RE);
  return hit ? hit[0].toLowerCase() : null;
}

function langWeight(key) {
  if (key.includes('vietsub') || key.includes('phụ đề')) return 0;
  if (key.includes('thuyết minh')) return 1;
  return 2;
}

function decorate(c) {
  const v = c.v;
  return {
    url: v.url,
    kind: v.kind,
    quality: qualityLabel(c),
    lang: languageKey(v) || v.source || v.label || '',
    label: v.label || '',
    blocked: Boolean(c.blocked),
  };
}

function qualityLabel(c) {
  if (c.height >= 2160) return '4K';
  if (c.height >= 1440) return '2K';
  if (c.height >= 1080) return '1080p';
  if (c.height >= 720) return '720p';
  if (c.height >= 480) return '480p';
  if (c.height > 0) return `${c.height}p`;
  return c.v.kind === 'embed' ? 'Embed' : 'HD';
}
