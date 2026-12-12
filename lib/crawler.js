// Stage 1 + 2 of the pipeline: fetch the page, parse it, pull out every
// video candidate the page exposes. Site-agnostic by design — the same code
// runs against any HTML page that renders a player.

import * as cheerio from 'cheerio';

export const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

const MAX_BYTES = 8 * 1024 * 1024;
const MAX_REDIRECTS = 5;
const RETRY_ATTEMPTS = 2;
const RETRY_BASE_MS = 350;

// Origins in this space throttle hard under load and answer 429/5xx instead of
// closing the socket. Those are transient, so they get a bounded backoff — a
// single bad response should not cost the whole crawl.
const RETRY_STATUS = new Set([408, 425, 429, 500, 502, 503, 504]);

const HLS_RE = /\.m3u8(?:[?#]|$)/i;
const DASH_RE = /\.mpd(?:[?#]|$)/i;
const VIDEO_RE = /\.(?:mp4|m4v|webm|mkv|mov|flv)(?:[?#]|$)/i;

export class CrawlError extends Error {
  constructor(message, { status = 502, cause } = {}) {
    super(message);
    this.name = 'CrawlError';
    this.status = status;
    if (cause) this.cause = cause;
  }
}

/**
 * Fetch a URL as a browser would. Returns the final URL after redirects so
 * relative links can be resolved against the right base.
 */
export async function fetchPage(url, { timeoutMs = 20000, referer, retries = RETRY_ATTEMPTS } = {}) {
  let target = url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const res = await fetchWithRetry(target, { timeoutMs, referer, retries });

    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      if (!loc) throw new CrawlError(`Chuyển hướng ${res.status} không có Location`);
      target = new URL(loc, target).href;
      continue;
    }

    if (!res.ok) {
      const hint = res.status === 429 ? ' (bị giới hạn tần suất)' : '';
      throw new CrawlError(`Máy chủ trả về HTTP ${res.status}${hint}`, { status: 502 });
    }

    const declared = Number(res.headers.get('content-length') || 0);
    if (declared > MAX_BYTES) {
      throw new CrawlError(`Trang quá lớn (${declared} byte), giới hạn ${MAX_BYTES}`);
    }

    const html = await readCapped(res);
    return {
      requestedUrl: url,
      finalUrl: target,
      status: res.status,
      contentType: res.headers.get('content-type') || '',
      html,
    };
  }
  throw new CrawlError('Quá nhiều lần chuyển hướng');
}

/**
 * One GET with bounded retries on network failure and on statuses the origin
 * uses for backpressure. Timeouts are not retried — a slow origin stays slow.
 */
async function fetchWithRetry(target, { timeoutMs, referer, retries }) {
  let lastError = null;

  for (let attempt = 0; attempt <= retries; attempt++) {
    if (attempt > 0) await delay(RETRY_BASE_MS * 2 ** (attempt - 1));

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let res;
    try {
      res = await fetch(target, {
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'user-agent': UA,
          accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'accept-language': 'vi-VN,vi;q=0.9,en;q=0.8',
          ...(referer ? { referer } : {}),
        },
      });
    } catch (err) {
      clearTimeout(timer);
      if (err?.name === 'AbortError') {
        throw new CrawlError(`Hết thời gian chờ sau ${timeoutMs}ms`, { cause: err });
      }
      lastError = err;
      continue;
    }
    clearTimeout(timer);

    if (RETRY_STATUS.has(res.status) && attempt < retries) {
      res.body?.cancel().catch(() => {});
      lastError = null;
      continue;
    }

    return res;
  }

  throw new CrawlError(`Không kết nối được: ${lastError?.message || 'lỗi mạng'}`, { cause: lastError });
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function readCapped(res) {
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > MAX_BYTES) {
      reader.cancel().catch(() => {});
      throw new CrawlError(`Trang vượt giới hạn ${MAX_BYTES} byte`);
    }
    chunks.push(value);
  }
  return new TextDecoder('utf-8').decode(Buffer.concat(chunks));
}

function absolute(raw, base) {
  if (!raw) return null;
  const trimmed = String(raw).trim().replace(/^['"]|['"]$/g, '');
  if (!trimmed || /^(data|blob|javascript|about|mailto):/i.test(trimmed)) return null;
  try {
    return new URL(trimmed, base).href;
  } catch {
    return null;
  }
}

function classify(url) {
  if (HLS_RE.test(url)) return 'hls';
  if (DASH_RE.test(url)) return 'dash';
  if (VIDEO_RE.test(url)) return 'file';
  if (/(?:youtube\.com|youtu\.be|vimeo\.com|dailymotion\.com|ok\.ru|streamable\.com)/i.test(url)) {
    return 'embed';
  }
  return 'page';
}

/**
 * Pull every video candidate out of a page.
 *
 * Four independent passes, because sites leak their sources in four places:
 *   1. <video>/<source> elements          — the honest case
 *   2. <iframe> players                   — the common case
 *   3. og:video / twitter:player metas    — the SEO case
 *   4. raw HTML + inline scripts          — the obfuscated case
 *
 * Pass 4 is the one that actually finds streams on most movie sites: the
 * player config is embedded as JSON or assigned to a JS variable, so a regex
 * over the raw text catches URLs that never appear as DOM attributes.
 */
export function extract(html, baseUrl) {
  const $ = cheerio.load(html);
  const found = new Map();

  // `force` keeps a candidate that classifies as a plain page — an iframe
  // pointing at /embed/xyz or /player.asp is exactly what stage 3 needs to
  // open, and the nav-noise filter must not throw it away.
  const add = (raw, source, label, force = false) => {
    const url = absolute(raw, baseUrl);
    if (!url) return;
    if (found.has(url)) return;
    const kind = classify(url);
    if (!force && kind === 'page' && !/\.html?$/i.test(url)) return; // skip nav noise
    found.set(url, { url, kind, source, label: label || '' });
  };

  // 1. native video elements
  $('video').each((_, el) => {
    const node = $(el);
    add(node.attr('src'), 'video', 'thẻ video');
    add(node.attr('data-src'), 'video', 'thẻ video (lazy)');
    add(node.attr('data-video'), 'video', 'thẻ video (data-video)');
    node.find('source').each((__, s) => {
      add($(s).attr('src'), 'video', `source ${$(s).attr('type') || ''}`.trim());
    });
  });

  // 2. iframe players — always kept, whatever they classify as
  $('iframe').each((_, el) => {
    const node = $(el);
    add(node.attr('src'), 'iframe', 'iframe player', true);
    add(node.attr('data-src'), 'iframe', 'iframe (lazy)', true);
  });

  // 3. metadata
  $('meta').each((_, el) => {
    const prop = ($(el).attr('property') || $(el).attr('name') || '').toLowerCase();
    if (!/^(og:video|og:video:url|og:video:secure_url|twitter:player:stream)$/.test(prop)) return;
    add($(el).attr('content'), 'meta', prop);
  });

  // 4. raw text: m3u8 / mp4 / player config in inline scripts
  const scriptText = $('script:not([src])').map((_, el) => $(el).text()).get().join('\n');
  const haystack = `${html}\n${scriptText}`;

  const urlPatterns = [
    /https?:\/\/[^\s"'<>\\)]+?\.m3u8[^\s"'<>\\)]*/gi,
    /https?:\/\/[^\s"'<>\\)]+?\.mp4[^\s"'<>\\)]*/gi,
    /https?:\/\/[^\s"'<>\\)]+?\.mpd[^\s"'<>\\)]*/gi,
  ];
  for (const re of urlPatterns) {
    for (const m of haystack.matchAll(re)) add(m[0], 'script', 'trong script/HTML');
  }

  // Player configs often store the source in a bare key: `file: "..."`,
  // `source: "..."`, `src: "..."`, `link: "..."` — no extension, no scheme.
  for (const m of haystack.matchAll(/["']?(?:file|source|src|stream|hls|video_?url)["']?\s*[:=]\s*["']([^"']{8,400})["']/gi)) {
    const value = m[1];
    if (!/^(?:https?:)?\/\//i.test(value) && !/\.(?:m3u8|mp4|mpd)/i.test(value)) continue;
    add(value, 'config', 'cấu hình player');
  }

  // data-* attributes carrying a source
  $('[data-video],[data-src],[data-file],[data-stream],[data-player]').each((_, el) => {
    const node = $(el);
    for (const attr of ['data-video', 'data-src', 'data-file', 'data-stream', 'data-player']) {
      add(node.attr(attr), 'data-attr', attr);
    }
  });

  const videos = [...found.values()].sort((a, b) => rank(a.kind) - rank(b.kind));

  return {
    page: {
      title: clean($('meta[property="og:title"]').attr('content') || $('title').first().text()),
      description: clean(
        $('meta[property="og:description"]').attr('content') ||
          $('meta[name="description"]').attr('content') ||
          ''
      ),
      poster: absolute(
        $('meta[property="og:image"]').attr('content') ||
          $('meta[name="twitter:image"]').attr('content') ||
          '',
        baseUrl
      ),
      canonical: absolute($('link[rel="canonical"]').attr('href'), baseUrl) || baseUrl,
      headings: $('h1')
        .map((_, el) => clean($(el).text()))
        .get()
        .filter(Boolean)
        .slice(0, 6),
    },
    videos,
    counts: {
      total: videos.length,
      hls: videos.filter((v) => v.kind === 'hls').length,
      file: videos.filter((v) => v.kind === 'file').length,
      embed: videos.filter((v) => v.kind === 'embed').length,
    },
  };
}

function rank(kind) {
  return { hls: 0, dash: 1, file: 2, embed: 3, page: 4 }[kind] ?? 9;
}

function clean(value) {
  return String(value || '')
    .replace(/\s+/g, ' ')
    .trim();
}
