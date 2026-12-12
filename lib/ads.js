// Ads inside an HLS media playlist.
//
// The origin splices two kinds of block into the film, and they are not the
// same problem:
//
//   banner  the film's own footage, re-encoded with a sponsor banner burned
//           over the top. The re-encode is written into a subdirectory of the
//           playlist's own directory (`convertv9/`, `convertv7/`). Cutting it
//           throws away real film, so it is kept and the player covers the
//           banner band instead.
//
//   promo   a self-contained advert (i999.ai, "10 tỷ", host, cheerleaders)
//           living in its own tree outside the playlist directory
//           (`/v9/<hash>/`, `/adjump/...`). No film is lost by cutting it.
//
// Both are fenced by EXT-X-DISCONTINUITY and both sit in a directory the rest
// of the playlist does not use. The location of that directory is the whole
// classification: nested under the film's own folder means the footage was
// re-encoded in place; outside it means a foreign asset was spliced in.

const MAX_BLOCK_SECONDS = 240;
const MAX_TOTAL_RATIO = 0.15;
const MAX_BLOCKS = 8;
const MIN_BLOCK_SECONDS = 2;

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const SCAN_TIMEOUT_MS = 12000;

/** Directory of a segment URI, resolved against the playlist URL. */
function dirOf(uri, base) {
  try {
    const u = new URL(uri, base);
    const i = u.pathname.lastIndexOf('/');
    return `${u.host}${i > 0 ? u.pathname.slice(0, i + 1) : '/'}`;
  } catch {
    return '(invalid)';
  }
}

/** Path depth of a directory key, so `host/` never counts as "nested". */
function depthOf(dir) {
  const slash = dir.indexOf('/');
  if (slash < 0) return 0;
  return dir.slice(slash + 1).split('/').filter(Boolean).length;
}

function parse(text, base) {
  const lines = text.split(/\r?\n/);
  const segs = [];

  let infLine = -1;
  let infDur = null;
  let pdtLine = -1;
  let discBefore = false;
  let t = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;

    if (line.startsWith('#EXTINF:')) {
      infLine = i;
      infDur = parseFloat(line.slice(8));
      if (Number.isNaN(infDur)) infDur = 0;
    } else if (line.startsWith('#EXT-X-PROGRAM-DATE-TIME')) {
      pdtLine = i;
    } else if (line.startsWith('#EXT-X-DISCONTINUITY')) {
      discBefore = true;
    } else if (!line.startsWith('#')) {
      segs.push({
        line: i,
        infLine,
        pdtLine,
        dur: infDur ?? 0,
        uri: line,
        at: t,
        disc: discBefore,
        dir: dirOf(line, base),
      });
      t += infDur ?? 0;
      infLine = -1;
      infDur = null;
      pdtLine = -1;
      discBefore = false;
    }
  }

  return { lines, segs, total: t };
}

/**
 * Find spliced blocks and split them by kind.
 *
 * A block qualifies only when it is fenced by discontinuities on both sides,
 * sits in a directory the rest of the playlist does not use, and is small
 * enough to be an insert rather than a real mirror layout.
 */
export function findAdBlocks(text, base) {
  const { segs, total } = parse(text, base);
  if (!segs.length) return empty(total, '');

  const counts = new Map();
  for (const s of segs) counts.set(s.dir, (counts.get(s.dir) || 0) + 1);
  const home = [...counts].sort((a, b) => b[1] - a[1])[0][0];
  const homeDepth = depthOf(home);

  const blocks = [];
  let i = 0;

  while (i < segs.length) {
    const s = segs[i];
    if (s.dir === home || !s.disc) {
      i += 1;
      continue;
    }

    let j = i;
    while (j + 1 < segs.length && segs[j + 1].dir === s.dir) j += 1;

    // The film has to resume with a discontinuity of its own, otherwise this is
    // just a CDN shard, not a splice.
    const resumesClean = j + 1 >= segs.length || segs[j + 1].disc;
    const dur = segs.slice(i, j + 1).reduce((a, x) => a + x.dur, 0);

    if (resumesClean && dur >= MIN_BLOCK_SECONDS && dur <= MAX_BLOCK_SECONDS) {
      // Nested inside the film's own folder: the footage was re-encoded there.
      const nested = homeDepth >= 1 && s.dir.startsWith(home);

      blocks.push({
        from: i,
        to: j,
        start: s.at,
        end: s.at + dur,
        duration: dur,
        dir: s.dir,
        segments: j - i + 1,
        kind: nested ? 'banner' : 'promo',
      });
      i = j + 1;
    } else {
      i += 1;
    }
  }

  const adSeconds = blocks.reduce((a, b) => a + b.duration, 0);

  // A playlist that is mostly "foreign" is a normal sharded layout, not an
  // ad-spliced film. Refuse to touch it.
  if (blocks.length > MAX_BLOCKS || adSeconds > total * MAX_TOTAL_RATIO) {
    return { ...empty(total, home), rejected: true };
  }

  const promos = blocks.filter((b) => b.kind === 'promo');
  const banners = blocks.filter((b) => b.kind === 'banner');

  return {
    blocks,
    promos,
    banners,
    total,
    home,
    adSeconds,
    promoSeconds: promos.reduce((a, b) => a + b.duration, 0),
    bannerSeconds: banners.reduce((a, b) => a + b.duration, 0),
  };
}

function empty(total, home) {
  return {
    blocks: [],
    promos: [],
    banners: [],
    total,
    home,
    adSeconds: 0,
    promoSeconds: 0,
    bannerSeconds: 0,
  };
}

/**
 * Remove promo blocks. Banner blocks stay in the playlist, and their position
 * is reported in the *output* timeline so the player can cover the banner band
 * while the film keeps every frame.
 *
 * A playlist without EXTINF is a master and is returned untouched.
 */
export function stripAds(text, base) {
  if (!text.includes('#EXTINF:')) {
    return { text, removed: 0, promos: [], masks: [] };
  }

  const found = findAdBlocks(text, base);
  const { promos, banners } = found;
  if (!promos.length) {
    return { text, removed: 0, promos: [], masks: masksFor(banners, promos) };
  }

  const { lines, segs } = parse(text, base);
  const drop = new Set();

  for (const block of promos) {
    for (let k = block.from; k <= block.to; k++) {
      const s = segs[k];
      drop.add(s.line);
      if (s.infLine >= 0) drop.add(s.infLine);
      if (s.pdtLine >= 0) drop.add(s.pdtLine);
    }
  }

  const kept = [];
  for (let i = 0; i < lines.length; i++) {
    if (drop.has(i)) continue;

    // Collapse the discontinuity pair that used to fence the ad.
    if (lines[i].trim().startsWith('#EXT-X-DISCONTINUITY')) {
      let lastNonEmpty = kept.length - 1;
      while (lastNonEmpty >= 0 && !kept[lastNonEmpty].trim()) lastNonEmpty -= 1;
      if (lastNonEmpty >= 0 && kept[lastNonEmpty].trim().startsWith('#EXT-X-DISCONTINUITY')) {
        continue;
      }
    }

    kept.push(lines[i]);
  }

  return {
    text: kept.join('\n'),
    removed: found.promoSeconds,
    promos,
    masks: masksFor(banners, promos),
  };
}

/** Banner ranges shifted by every promo removed before them. */
function masksFor(banners, promos) {
  return banners.map((b) => {
    const shift = promos
      .filter((p) => p.start < b.start)
      .reduce((a, p) => a + p.duration, 0);
    return {
      start: Math.max(0, b.start - shift),
      end: Math.max(0, b.end - shift),
      duration: b.duration,
    };
  });
}

/**
 * Fetch a stream and report where its banner bands sit.
 *
 * `url` may be a master or a media playlist; a master is followed to its
 * highest variant. Failures return no masks — a film without them still plays,
 * it just keeps the banner visible.
 */
export async function scanStream(url, referer) {
  const headers = { 'user-agent': UA, accept: '*/*', 'accept-language': 'vi-VN,vi;q=0.9' };
  if (referer) headers.referer = referer;

  const get = async (target) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), SCAN_TIMEOUT_MS);
    try {
      const res = await fetch(target, { headers, redirect: 'follow', signal: controller.signal });
      if (!res.ok) return null;
      return { text: await res.text(), url: res.url };
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  };

  try {
    const first = await get(url);
    if (!first) return { masks: [], removed: 0, ok: false };

    let media = first;
    if (!first.text.includes('#EXTINF:')) {
      const variant = highestVariant(first.text, first.url);
      if (!variant) return { masks: [], removed: 0, ok: false };
      const second = await get(variant);
      if (!second) return { masks: [], removed: 0, ok: false };
      media = second;
    }

    const cut = stripAds(media.text, media.url);
    return { masks: cut.masks, removed: cut.removed, ok: true };
  } catch {
    return { masks: [], removed: 0, ok: false };
  }
}

function highestVariant(text, base) {
  const lines = text.split('\n').map((l) => l.trim());
  let best = null;

  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].startsWith('#EXT-X-STREAM-INF')) continue;
    const bw = Number(lines[i].match(/BANDWIDTH=(\d+)/)?.[1] || 0);
    const next = lines[i + 1];
    if (!next || next.startsWith('#')) continue;
    if (!best || bw > best.bw) best = { bw, uri: next };
  }

  if (!best) return null;
  try {
    return new URL(best.uri, base).href;
  } catch {
    return null;
  }
}
