// Stage 0: the HTTP surface. Three endpoints and a static folder.
//
//   POST /api/login    { key, code? } -> session cookie
//   POST /api/crawl   { url }  -> page meta + every video candidate
//   POST /api/best    { url }  -> the one stream worth playing, probed
//   GET  /api/proxy?url=...    -> stream-through, because the browser cannot
//                                 fetch a foreign m3u8/mp4 without CORS
//
// Everything below the gate needs a session. The proxy especially: an open
// proxy on a home machine is an SSRF pivot, not a feature.
//
// The proxy is the part people underestimate: HLS playback needs the manifest
// AND every segment fetched by the player, so the proxy has to pass Range
// headers through untouched and answer 206 correctly.

import express from 'express';
import path from 'node:path';
import dns from 'node:dns/promises';
import net from 'node:net';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { randomBytes } from 'node:crypto';

import { fetchPage, CrawlError, UA } from './lib/crawler.js';
import { analyze } from './lib/analyze.js';
import { chooseStreams } from './lib/best.js';
import { stripAds, scanStream } from './lib/ads.js';
import { adapterInfo, searchableAdapters } from './lib/adapters/index.js';
import { searchAll, SearchError } from './lib/search.js';
import { loadHome, loadList, loadFacets } from './lib/catalog.js';
import { readSubs, writeSubs, subsCount } from './lib/subs/store.js';
import { activeJobFor, jobState, startJob } from './lib/subs/jobs.js';
import { createTvHub } from './lib/tv.js';
import { parseSubtitles, toSrt, toVtt } from './lib/subs/vtt.js';
import { SubsError, toolsReady } from './lib/subs/whisper.js';
import {
  checkRate,
  clearSessionCookie,
  initAuth,
  isSecure,
  loginAttempt,
  setSessionCookie,
  verifyRequest,
} from './lib/auth.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = Number(process.env.PORT || 4600);

// Sau nginx/Caddy thì bật TRUST_PROXY=1, nếu không mọi request đều mang IP
// của proxy và rate-limit sẽ khoá nhầm tất cả mọi người.
// Vercel luôn đứng sau một proxy của họ, nên tự bật ở đó.
const trustProxy = process.env.TRUST_PROXY || (process.env.VERCEL ? '1' : '');
if (trustProxy) app.set('trust proxy', Number(trustProxy) || 1);

app.disable('x-powered-by');
// File .srt/.vtt dài hơn 64 kB (một phim 90 phút là ~120 kB chữ), nên riêng
// route tải phụ đề lên có trần rộng hơn. Mọi route khác giữ 64 kB.
const smallJson = express.json({ limit: '64kb' });
const uploadJson = express.json({ limit: '4mb' });

app.use((req, res, next) =>
  req.path === '/api/subs/upload' ? uploadJson(req, res, next) : smallJson(req, res, next)
);

/* ------------------------------------------------------------------ */
/* Headers                                                             */
/* ------------------------------------------------------------------ */

app.use((req, res, next) => {
  res.setHeader('x-content-type-options', 'nosniff');
  res.setHeader('referrer-policy', 'no-referrer');
  res.setHeader('x-frame-options', 'SAMEORIGIN');
  res.setHeader('permissions-policy', 'geolocation=(), microphone=(), camera=()');
  res.setHeader('cross-origin-opener-policy', 'same-origin');

  // Trang đăng nhập không tải gì ngoài font, nên siết được chặt.
  if (req.path === '/login.html' || req.path === '/login') {
    res.setHeader(
      'content-security-policy',
      "default-src 'self'; script-src 'self'; style-src 'self' https://fonts.googleapis.com; " +
        "font-src https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; " +
        "base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
    );
  }
  next();
});

/* ------------------------------------------------------------------ */
/* Cổng vào                                                            */
/* ------------------------------------------------------------------ */

await initAuth();

const PUBLIC_PATHS = new Set([
  '/login',
  '/login.html',
  '/login.js',
  '/login.css',
  '/favicon.ico',
  '/api/login',
  '/api/logout',
  '/api/session',
  '/api/health',
  '/style.css',
  '/tv.js',
  '/tv.css',
]);

function clientIp(req) {
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

/** Chặn CSRF ở mức request: form đăng nhập phải đến từ chính host này. */
function sameOrigin(req) {
  if (String(req.headers['sec-fetch-site'] || '') === 'cross-site') return false;
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    return new URL(origin).host === req.headers.host;
  } catch {
    return false;
  }
}

app.post('/api/login', async (req, res) => {
  if (!sameOrigin(req)) {
    return res.status(403).json({ ok: false, error: 'Yêu cầu không hợp lệ' });
  }

  const ip = clientIp(req);
  const limit = checkRate(ip);
  if (limit.blocked) {
    res.setHeader('retry-after', String(limit.retryAfter));
    return res.status(429).json({
      ok: false,
      error: `Sai quá nhiều lần. Thử lại sau ${limit.retryAfter} giây.`,
      retryAfter: limit.retryAfter,
    });
  }

  const result = await loginAttempt({
    key: String(req.body?.key || ''),
    code: String(req.body?.code || ''),
    pending: String(req.body?.pending || ''),
    ip,
    ua: String(req.headers['user-agent'] || '').slice(0, 200),
  });

  if (!result.ok) {
    if (result.needCode) {
      return res.json({ ok: false, needCode: true, pending: result.pending });
    }
    return res.status(result.status || 401).json({ ok: false, error: result.error });
  }

  setSessionCookie(res, result.token, isSecure(req));
  res.json({ ok: true, label: result.label, expiresAt: result.expiresAt });
});

app.post('/api/logout', (req, res) => {
  clearSessionCookie(res);
  res.json({ ok: true });
});

app.get('/api/session', (req, res) => {
  const session = verifyRequest(req);
  // 200 với ok:false để trang đăng nhập kiểm tra mà không bắn lỗi 401 vào console.
  if (!session) return res.json({ ok: false });
  res.json({ ok: true, label: session.label, expiresAt: session.expiresAt });
});

/* ------------------------------------------------------------------ */
/* TV ↔ điện thoại: QR trên TV, chọn phim trên web điện thoại          */
/* ------------------------------------------------------------------ */

const tvHub = createTvHub();

function publicOrigin(req) {
  const configured = String(process.env.PUBLIC_URL || '').trim().replace(/\/+$/, '');
  if (configured) return configured;
  return `${req.protocol}://${req.get('host')}`;
}

function tvText(value, max = 200) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function tvPoster(value) {
  try {
    const url = new URL(String(value || ''));
    return /^https?:$/.test(url.protocol) ? url.href.slice(0, 700) : '';
  } catch {
    return '';
  }
}

function only500Phim(target) {
  if (!/(^|\.)500phim\.net$/i.test(target.hostname)) {
    throw new CrawlError('Chỉ hỗ trợ phim từ 500phim', { status: 400 });
  }
}

function tvPairFromRequest(req, res) {
  const pair = tvHub.get(req.params.token);
  if (!pair) {
    res.status(404).json({ ok: false, expired: true, error: 'Mã QR đã hết hạn hoặc không còn hiệu lực' });
    return null;
  }
  return pair;
}

// Trang điều khiển mở từ QR: xác thực bằng token trong đường dẫn, không cần
// cookie đăng nhập. Chỉ các route /api/tv/<token>/... bên dưới là công khai.
app.get('/tv/:token', (req, res) => {
  const token = String(req.params.token || '');
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) {
    return res.status(404).type('text/plain; charset=utf-8').send('Mã QR không hợp lệ');
  }
  res.setHeader('cache-control', 'no-store');
  res.setHeader('referrer-policy', 'no-referrer');
  res.setHeader('x-robots-tag', 'noindex, nofollow');
  res.sendFile(path.join(__dirname, 'web', 'tv.html'));
});

app.get('/api/tv/:token/session', (req, res) => {
  const pair = tvPairFromRequest(req, res);
  if (!pair) return;
  tvHub.markPhoneSeen(pair);
  res.setHeader('cache-control', 'no-store');
  res.json(tvHub.sessionView(pair));
});

app.get('/api/tv/:token/home', async (req, res) => {
  const pair = tvPairFromRequest(req, res);
  if (!pair) return;
  try {
    const data = await loadHome();
    res.setHeader('cache-control', 'no-store');
    res.json({
      ok: true,
      shelves: data.shelves.map((shelf) => ({ ...shelf, items: shelf.items.map(publicItem) })),
    });
  } catch (err) {
    res.status(502).json({ ok: false, error: err.message || 'Không tải được danh sách phim' });
  }
});

app.get('/api/tv/:token/list', async (req, res) => {
  const pair = tvPairFromRequest(req, res);
  if (!pair) return;
  try {
    const data = await loadList({
      type: String(req.query.type || 'all'),
      genre: String(req.query.genre || ''),
      region: String(req.query.region || ''),
      year: String(req.query.year || ''),
      page: Number(req.query.page) || 1,
    });
    res.setHeader('cache-control', 'no-store');
    res.json({
      ok: true,
      type: data.type,
      page: data.page,
      total: data.total,
      hasMore: data.hasMore,
      items: data.items.map(publicItem),
    });
  } catch (err) {
    res.status(502).json({ ok: false, error: err.message || 'Không tải được danh sách phim' });
  }
});

app.get('/api/tv/:token/search', async (req, res) => {
  const pair = tvPairFromRequest(req, res);
  if (!pair) return;
  try {
    const q = String(req.query.q || '').trim();
    if (!q) throw new SearchError('Thiếu từ khoá', { status: 400 });
    if (q.length > 120) throw new SearchError('Từ khoá quá dài (tối đa 120 ký tự)', { status: 400 });
    const result = await searchAll(q, { adapters: searchableAdapters() });
    res.setHeader('cache-control', 'no-store');
    res.json({ ok: true, items: (result.items || []).map(publicItem) });
  } catch (err) {
    res.status(err instanceof SearchError ? err.status : 500).json({
      ok: false,
      error: err.message || 'Không tìm được phim',
    });
  }
});

/** Danh sách tập để điện thoại chọn trước khi gửi lệnh phát. */
app.post('/api/tv/:token/info', async (req, res) => {
  const pair = tvPairFromRequest(req, res);
  if (!pair) return;
  try {
    const target = await assertPublicUrl(String(req.body?.url || '').trim());
    only500Phim(target);
    const data = await resolveBest(target.href);
    res.setHeader('cache-control', 'no-store');
    res.json({
      ok: true,
      title: data.page?.title || '',
      defaultSource: data.best?.source || '',
      versions: (data.versions || []).map((version) => ({
        label: version.label,
        lang: version.lang || '',
        quality: version.quality || '',
        episodes: (version.episodes || []).map((episode) => ({
          label: episode.label,
          url: episode.url,
          active: Boolean(episode.active),
        })),
      })),
      episodes: (data.episodes || []).map((episode) => ({
        label: episode.label,
        url: episode.url,
        active: Boolean(episode.active),
      })),
    });
  } catch (err) {
    const status = err instanceof CrawlError ? err.status : 500;
    res.status(status).json({ ok: false, error: err.message || 'Không lấy được danh sách tập' });
  }
});

app.post('/api/tv/:token/play', async (req, res) => {
  const pair = tvPairFromRequest(req, res);
  if (!pair) return;
  try {
    const target = await assertPublicUrl(String(req.body?.url || '').trim());
    only500Phim(target);

    const title = tvText(req.body?.title, 180) || 'Phim';
    const episode = tvText(req.body?.episode, 60);
    const server = tvText(req.body?.server, 90);
    // Chỉ gửi lệnh khi link thật sự phát được trong app (bỏ qua embed/hỏng).
    const resolved = await resolveBest(target.href, false, server);
    const best = resolved.best;
    if (!best || best.kind === 'embed' || best.playable === false) {
      throw new CrawlError('Tập hoặc phiên bản này không phát được trên app', { status: 422 });
    }
    const command = {
      id: randomBytes(6).toString('hex'),
      type: 'play',
      url: target.href,
      title,
      episode,
      poster: tvPoster(req.body?.poster),
      year: tvText(req.body?.year, 12),
      quality: tvText(req.body?.quality, 24) || best.quality || '',
      lang: tvText(req.body?.lang, 60) || best.lang || '',
      server: best.source || server,
      at: Date.now(),
    };
    tvHub.setPlaying(pair, title, episode);
    tvHub.queuePlay(pair, command);
    res.setHeader('cache-control', 'no-store');
    res.json({
      ok: true,
      sent: true,
      title,
      episode,
      online: tvHub.sessionView(pair).online,
      playing: { title, episode, at: command.at },
    });
  } catch (err) {
    const status = err instanceof CrawlError ? err.status : 500;
    res.status(status).json({ ok: false, error: err.message || 'Không gửi được lệnh phát' });
  }
});

app.use((req, res, next) => {
  if (PUBLIC_PATHS.has(req.path)) return next();

  const session = verifyRequest(req);
  if (session) {
    req.auth = session;
    return next();
  }

  if (req.path.startsWith('/api/')) {
    return res.status(401).json({ ok: false, error: 'Cần đăng nhập' });
  }
  return res.redirect(302, `/login.html?next=${encodeURIComponent(req.originalUrl)}`);
});

app.use(express.static(path.join(__dirname, 'web'), { extensions: ['html'] }));

/* ------------------------------------------------------------------ */
/* Guard: a local proxy must never be talked into hitting the LAN.     */
/* ------------------------------------------------------------------ */

function isPrivateAddress(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    if (a === 10) return true;
    if (a === 127) return true;
    if (a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const v = ip.toLowerCase();
    if (v === '::1' || v === '::') return true;
    if (v.startsWith('fc') || v.startsWith('fd')) return true;
    if (v.startsWith('fe80')) return true;
    if (v.startsWith('::ffff:')) return isPrivateAddress(v.slice(7));
    return false;
  }
  return true;
}

async function assertPublicUrl(raw) {
  let u;
  try {
    u = new URL(raw);
  } catch {
    throw new CrawlError('URL không hợp lệ', { status: 400 });
  }
  if (!/^https?:$/.test(u.protocol)) {
    throw new CrawlError('Chỉ hỗ trợ http và https', { status: 400 });
  }
  if (u.hostname === 'localhost') {
    throw new CrawlError('Chặn localhost', { status: 400 });
  }
  if (net.isIP(u.hostname)) {
    if (isPrivateAddress(u.hostname)) throw new CrawlError('Chặn địa chỉ nội bộ', { status: 400 });
    return u;
  }
  const records = await dns.lookup(u.hostname, { all: true }).catch(() => []);
  if (!records.length) throw new CrawlError('Không phân giải được tên miền', { status: 400 });
  for (const r of records) {
    if (isPrivateAddress(r.address)) throw new CrawlError('Chặn địa chỉ nội bộ', { status: 400 });
  }
  return u;
}

/* ------------------------------------------------------------------ */
/* Crawl                                                               */
/* ------------------------------------------------------------------ */

app.post('/api/crawl', async (req, res) => {
  try {
    const raw = String(req.body?.url || '').trim();
    if (!raw) throw new CrawlError('Thiếu url', { status: 400 });

    const target = await assertPublicUrl(raw);
    const deep = req.body?.deep !== false;

    const result = await analyze(target.href, { deep });
    res.json(result);
  } catch (err) {
    const status = err instanceof CrawlError ? err.status : 500;
    res.status(status).json({
      ok: false,
      error: err.message || 'Lỗi không xác định',
      stages: [],
    });
  }
});

/* ------------------------------------------------------------------ */
/* Best stream — what the interface actually asks for                  */
/* ------------------------------------------------------------------ */

const CRAWL_TTL_MS = 5 * 60_000;
const CRAWL_CACHE_MAX = 40;
const crawlCache = new Map();

/** The same film is opened repeatedly; the origin throttles hard. */
async function crawlCached(url, fresh = false) {
  if (!fresh) {
    const hit = crawlCache.get(url);
    if (hit && Date.now() - hit.at < CRAWL_TTL_MS) return hit.data;
  }

  const data = await analyze(url, { deep: true });
  crawlCache.set(url, { at: Date.now(), data });
  if (crawlCache.size > CRAWL_CACHE_MAX) {
    crawlCache.delete(crawlCache.keys().next().value);
  }
  return data;
}

const BEST_TTL_MS = 10 * 60_000;
const BEST_CACHE_MAX = 80;
const bestCache = new Map();

/**
 * /api/best resolves the watch page and probes every stream. The same film is
 * opened again and again, so keep the resolved answer for a few minutes.
 */
async function resolveBest(raw, fresh = false, preferServer = '') {
  const target = await assertPublicUrl(raw);
  const preferred = String(preferServer || '').trim().slice(0, 90);
  const key = preferred ? `${target.href}|${preferred}` : target.href;
  if (!fresh) {
    const hit = bestCache.get(key);
    if (hit && Date.now() - hit.at < BEST_TTL_MS) return hit.value;
  }

  const data = await crawlCached(target.href, fresh);
  const referer = data.extras?.watchUrl || data.source?.finalUrl || target.href;
  const { best: defaultBest, alternatives, languages, streams } = await chooseStreams(data.videos, referer);

  const primaryEpisodes = (data.extras?.episodeList || []).map((ep) => ({
    label: ep.label,
    url: ep.url,
    active: Boolean(ep.active),
  }));

  // Bản nào ExoPlayer phát được: ưu tiên kết quả probe theo từng server.
  const playableBySource = new Map();
  for (const stream of streams || []) {
    if (!stream.playable || !stream.source) continue;
    if (!playableBySource.has(stream.source)) playableBySource.set(stream.source, stream);
  }

  let rawVersions = Array.isArray(data.extras?.versions) ? data.extras.versions : [];
  if (!rawVersions.length) {
    rawVersions = [...playableBySource.keys()].map((label) => ({ label, episodes: primaryEpisodes }));
  }

  // Giữ đúng thứ tự server của web nguồn, bỏ server chỉ có embed/không phát được.
  const versions = [];
  for (const version of rawVersions) {
    const stream = playableBySource.get(version.label);
    if (!stream) continue;
    const episodes = (version.episodes || [])
      .filter((ep) => ep?.url)
      .map((ep) => ({ label: ep.label, url: ep.url, active: Boolean(ep.active) }));
    if (!episodes.length) continue;
    versions.push({
      label: version.label,
      lang: stream.lang || '',
      quality: stream.quality || '',
      subbed: Boolean(stream.subbed),
      dubbed: Boolean(stream.dubbed),
      episodes,
    });
  }

  let best = defaultBest;
  let episodes = primaryEpisodes;
  if (preferred) {
    const chosen = (streams || []).find((stream) => stream.playable && stream.source === preferred);
    if (!chosen) {
      throw new CrawlError('Phiên bản này không phát được trên app', { status: 422 });
    }
    best = chosen;
    const version = versions.find((item) => item.label === preferred);
    if (version) episodes = version.episodes;
  }
  if (!best) throw new CrawlError('Trang này không có nguồn phát', { status: 404 });

  // Sponsor banners are burned into the film's own frames; the player needs
  // their time ranges to cover the band without losing any footage.
  const masks = best.kind === 'hls' ? await adMasks(best.url, referer) : [];

  const value = {
    ok: true,
    mode: data.mode,
    page: data.page,
    referer,
    best,
    alternatives,
    languages,
    episodes,
    versions,
    masks,
  };
  bestCache.set(key, { at: Date.now(), value });
  if (bestCache.size > BEST_CACHE_MAX) bestCache.delete(bestCache.keys().next().value);
  return value;
}

app.post('/api/best', async (req, res) => {
  try {
    const raw = String(req.body?.url || '').trim();
    if (!raw) throw new CrawlError('Thiếu url', { status: 400 });
    const fresh = req.body?.fresh === true || req.body?.fresh === 1;
    const server = String(req.body?.server || '').trim();

    res.json(await resolveBest(raw, fresh, server));
  } catch (err) {
    const status = err instanceof CrawlError ? err.status : 500;
    res.status(status).json({ ok: false, error: err.message || 'Lỗi không xác định' });
  }
});

/* ------------------------------------------------------------------ */
/* TV: xin mã QR + nhận lệnh phát                                      */
/* ------------------------------------------------------------------ */

app.post('/api/tv/pair', (req, res) => {
  const tvId = String(req.body?.tvId || '').trim();
  if (!/^[A-Za-z0-9_-]{8,80}$/.test(tvId)) {
    return res.status(400).json({ ok: false, error: 'Thiếu mã thiết bị TV' });
  }
  const { view } = tvHub.pairForTv(tvId, publicOrigin(req));
  res.setHeader('cache-control', 'no-store');
  res.json({ ok: true, ...view });
});

app.get('/api/tv/events', async (req, res) => {
  const pair = tvHub.get(String(req.query.token || ''));
  if (!pair) {
    return res.status(404).json({ ok: false, expired: true, error: 'Mã QR đã hết hạn' });
  }
  tvHub.markSeen(pair);
  const command = await tvHub.waitForCommand(pair, res, 20_000);
  tvHub.markSeen(pair);
  if (res.writableEnded || res.destroyed) return;
  res.setHeader('cache-control', 'no-store');
  res.json({ ok: true, command: command || null, phoneConnected: Boolean(pair.phoneSeenAt) });
});

/* ------------------------------------------------------------------ */
/* Ad mask scan                                                        */
/* ------------------------------------------------------------------ */

const AD_CACHE_TTL_MS = 5 * 60_000;
const AD_CACHE_MAX = 60;
const adCache = new Map();

/** Banner ranges for one stream, cached because the scan costs two fetches. */
async function adMasks(streamUrl, referer) {
  const hit = adCache.get(streamUrl);
  if (hit && Date.now() - hit.at < AD_CACHE_TTL_MS) return hit.masks;

  const scan = await scanStream(streamUrl, referer);
  const masks = scan.masks || [];

  adCache.set(streamUrl, { at: Date.now(), masks });
  if (adCache.size > AD_CACHE_MAX) adCache.delete(adCache.keys().next().value);

  return masks;
}

/* ------------------------------------------------------------------ */
/* Proxy                                                               */
/* ------------------------------------------------------------------ */

const PASS_HEADERS = [
  'content-type',
  'content-range',
  'accept-ranges',
  'last-modified',
  'etag',
  'cache-control',
];

/** An HLS playlist, judged by extension first and MIME second. */
function isManifest(upstream, target) {
  const type = (upstream.headers.get('content-type') || '').toLowerCase();
  if (type.includes('mpegurl')) return true;
  const path = new URL(upstream.url || target.href).pathname.toLowerCase();
  return path.endsWith('.m3u8') || path.endsWith('.m3u');
}

/**
 * Rewrite every URI in a playlist so it points back through this proxy.
 *
 * Without this, a master playlist's relative variant paths (`3500kb/hls/
 * index.m3u8`) resolve against the proxy URL instead of the CDN and 404. Both
 * plain URI lines and `URI="..."` attributes (EXT-X-KEY, EXT-X-MAP,
 * EXT-X-MEDIA) have to be handled — a key URI left absolute breaks decryption.
 */
function rewriteManifest(body, baseUrl, referer) {
  const base = new URL(baseUrl);
  const fix = (uri) => {
    const raw = uri.trim();
    if (!raw || /^(data|blob):/i.test(raw)) return uri;
    let abs;
    try {
      abs = new URL(raw, base).href;
    } catch {
      return uri;
    }
    return proxyPathFor(abs, referer);
  };

  return body
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return line;
      if (trimmed.startsWith('#')) {
        return line.replace(/URI="([^"]+)"/g, (_m, uri) => `URI="${fix(uri)}"`);
      }
      return fix(line);
    })
    .join('\n');
}

/**
 * ffmpeg's HLS demuxer only accepts segments whose URL ends in a media
 * extension (`av_match_ext` looks at everything after the last dot, query
 * string included). `/api/proxy?url=...jYeh19lf.ts&referer=...` therefore gets
 * rejected as "not in allowed_segment_extensions". The fix is a path-style
 * form whose pathname ends in the real extension:
 *
 *     /api/proxy/s/<base64url({u,r})>.ts
 *
 * hls.js is happy with either form; only ffmpeg needs this one.
 */
function proxyPathFor(absUrl, referer) {
  const token = Buffer.from(JSON.stringify({ u: absUrl, r: referer || '' }), 'utf8').toString('base64url');
  let ext = '.bin';
  try {
    const match = new URL(absUrl).pathname.match(/\.[a-z0-9]{1,5}$/i);
    if (match) ext = match[0];
  } catch {
    /* giữ .bin */
  }
  return `/api/proxy/s/${token}${ext}`;
}

function decodeProxyPath(token) {
  const ext = String(token).match(/\.[a-z0-9]{1,5}$/i);
  const body = ext ? String(token).slice(0, -ext[0].length) : String(token);
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    return { url: String(payload?.u || ''), referer: String(payload?.r || '') };
  } catch {
    return null;
  }
}

app.get('/api/proxy/s/:token', async (req, res) => {
  const decoded = decodeProxyPath(req.params.token);
  if (!decoded?.url) return res.status(400).json({ ok: false, error: 'Thiếu url' });
  return proxyRequest(req, res, decoded.url, decoded.referer);
});

app.get('/api/proxy', async (req, res) => {
  const raw = String(req.query.url || '');
  if (!raw) return res.status(400).json({ ok: false, error: 'Thiếu url' });
  return proxyRequest(req, res, raw, String(req.query.referer || ''));
});

async function proxyRequest(req, res, raw, refererRaw) {
  let target;
  try {
    target = await assertPublicUrl(raw);
  } catch (err) {
    return res.status(err.status || 400).json({ ok: false, error: err.message });
  }

  const headers = {
    'user-agent': UA,
    accept: '*/*',
    'accept-language': 'vi-VN,vi;q=0.9',
  };
  if (req.headers.range) headers.range = req.headers.range;
  const referer = refererRaw ? String(refererRaw) : '';
  if (referer) {
    try {
      headers.referer = new URL(referer).href;
    } catch {
      /* ignore a malformed referer */
    }
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 60000);

  // A geo-locked CDN does not refuse the connection — it simply never answers.
  // Without a separate guard the player sits on a black frame for a full minute
  // before the fallback chain gets a turn.
  let headersArrived = false;
  const headerTimer = setTimeout(() => {
    if (!headersArrived) controller.abort();
  }, 15000);

  // Stop the upstream read the moment the client goes away.
  res.on('close', () => controller.abort());

  let upstream;
  try {
    upstream = await fetch(target.href, { headers, signal: controller.signal, redirect: 'follow' });
    headersArrived = true;
  } catch (err) {
    clearTimeout(timer);
    clearTimeout(headerTimer);
    if (err?.name === 'AbortError') {
      return res.status(504).json({
        ok: false,
        error: 'Nguồn phim không trả lời — máy chủ này có thể chặn theo khu vực',
        geo: true,
      });
    }
    return res.status(502).json({ ok: false, error: `Không lấy được nguồn: ${err.message}` });
  }
  clearTimeout(headerTimer);

  if (!upstream.ok) {
    // Do not forward the upstream headers here: copying `content-length` while
    // sending an empty body leaves the client waiting for bytes that never come,
    // which is a silent hang rather than an error the player can act on.
    clearTimeout(timer);
    return res.status(upstream.status).json({
      ok: false,
      status: upstream.status,
      error: `Nguồn trả ${upstream.status}`,
    });
  }

  // Playlists are text and must be rewritten; segments stream through untouched.
  if (isManifest(upstream, target)) {
    let body;
    let idle = null;
    try {
      // A geo-blocked CDN often answers the TCP handshake and the headers, then
      // sends nothing. Without an idle guard the read hangs until the 60s cap.
      body = await Promise.race([
        upstream.text(),
        new Promise((_, reject) => {
          idle = setTimeout(() => {
            controller.abort();
            reject(Object.assign(new Error('manifest stalled'), { name: 'AbortError' }));
          }, 12000);
        }),
      ]);
    } catch (err) {
      clearTimeout(timer);
      if (err?.name === 'AbortError') {
        return res.status(504).json({
          ok: false,
          error: 'Nguồn phim không trả lời — máy chủ này có thể chặn theo khu vực',
          geo: true,
        });
      }
      return res.status(502).json({ ok: false, error: `Không đọc được manifest: ${err.message}` });
    } finally {
      clearTimeout(idle);
    }
    clearTimeout(timer);

    // The origin splices sponsor blocks into media playlists. Cutting them here
    // means the player never learns they existed: the timeline simply runs
    // shorter, no seek, no gap.
    const cut = stripAds(body, upstream.url || target.href);
    if (cut.removed > 0) {
      res.setHeader('x-ads-cut', cut.removed.toFixed(1));
    }

    res.setHeader('content-type', 'application/vnd.apple.mpegurl; charset=utf-8');
    res.setHeader('access-control-allow-origin', '*');
    res.setHeader('cache-control', 'no-store');
    res.status(200).end(rewriteManifest(cut.text, upstream.url || target.href, referer));
    return;
  }

  res.status(upstream.status);
  for (const h of PASS_HEADERS) {
    const v = upstream.headers.get(h);
    if (v) res.setHeader(h, v);
  }
  res.setHeader('access-control-allow-origin', '*');
  res.setHeader('cache-control', 'no-store');

  if (!upstream.body) {
    clearTimeout(timer);
    return res.end();
  }

  try {
    const reader = upstream.body.getReader();

    // Segments arrive in a steady stream; a gap longer than this means the
    // origin gave up mid-transfer and the player would hang on a frozen frame.
    let idle = setTimeout(() => controller.abort(), 20000);
    const armIdle = () => {
      clearTimeout(idle);
      idle = setTimeout(() => controller.abort(), 20000);
    };

    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        armIdle();
        if (!res.write(Buffer.from(value))) {
          await new Promise((resolve) => res.once('drain', resolve));
        }
      }
    } finally {
      clearTimeout(idle);
    }
  } catch {
    /* client hung up or upstream stalled — nothing left to send */
  } finally {
    clearTimeout(timer);
    res.end();
  }
}

/* ------------------------------------------------------------------ */
/* Search — fan out to each site's own endpoint                        */
/* ------------------------------------------------------------------ */

app.get('/api/search', async (req, res) => {
  try {
    const q = String(req.query.q || '').trim();
    if (!q) throw new SearchError('Thiếu từ khoá', { status: 400 });
    if (q.length > 120) throw new SearchError('Từ khoá quá dài (tối đa 120 ký tự)', { status: 400 });

    const result = await searchAll(q, { adapters: searchableAdapters() });
    res.json(result);
  } catch (err) {
    res.status(err instanceof SearchError ? err.status : 500).json({
      ok: false,
      error: err.message || 'Lỗi không xác định',
    });
  }
});

/**
 * Everything the grid needs, and nothing about where it came from. The two
 * sites are an implementation detail; the page is one library.
 */
function publicItem(item) {
  return {
    title: item.title,
    alias: item.alias || null,
    url: item.url,
    poster: item.poster || null,
    year: item.year || null,
    quality: item.quality || null,
    episode: item.episode || null,
    lang: item.lang || null,
  };
}

app.get('/api/home', async (_req, res) => {
  try {
    const data = await loadHome();
    res.json({
      ok: true,
      shelves: data.shelves.map((shelf) => ({ ...shelf, items: shelf.items.map(publicItem) })),
    });
  } catch (err) {
    res.status(502).json({ ok: false, error: err.message || 'Không tải được danh sách phim' });
  }
});

app.get('/api/list', async (req, res) => {
  try {
    const data = await loadList({
      type: String(req.query.type || 'all'),
      genre: String(req.query.genre || ''),
      region: String(req.query.region || ''),
      year: String(req.query.year || ''),
      page: Number(req.query.page) || 1,
    });
    res.json({
      ok: true,
      type: data.type,
      page: data.page,
      total: data.total,
      hasMore: data.hasMore,
      items: data.items.map(publicItem),
    });
  } catch (err) {
    res.status(502).json({ ok: false, error: err.message || 'Không tải được danh sách phim' });
  }
});

app.get('/api/facets', async (_req, res) => {
  try {
    const data = await loadFacets();
    res.json({
      ok: true,
      genres: data.genres || [],
      regions: data.regions || [],
      years: data.years || [],
      tabs: data.tabs || [],
    });
  } catch (err) {
    res.status(502).json({ ok: false, error: err.message || 'Không tải được bộ lọc' });
  }
});

app.get('/api/health', async (req, res) => {
  // Không đăng nhập thì chỉ trả đủ để biết server còn sống.
  const session = verifyRequest(req);
  if (!session) return res.json({ ok: true });
  res.json({ ok: true, uptime: process.uptime(), auth: true, subs: await subsCount() });
});

/* ------------------------------------------------------------------ */
/* Phụ đề                                                              */
/* ------------------------------------------------------------------ */

/**
 * Nguồn phim không phát track phụ đề rời, nên chữ phải tự dựng bằng cách nghe
 * tiếng. Bước này cần đúng luồng HLS mà player đang dùng — hỏi lại chính
 * pipeline chứ không tin URL client gửi lên.
 *
 * ffmpeg không tự gọi CDN được: CDN lọc dấu vân tay TLS và trả 404 cho
 * OpenSSL của ffmpeg (curl cũng vậy). Nên đưa ffmpeg vào cửa sau của chính
 * proxy này — nó nói chuyện với 127.0.0.1, proxy nói chuyện với CDN.
 */
async function resolveSubsStream(pageUrl, req) {
  const target = await assertPublicUrl(pageUrl);
  const data = await crawlCached(target.href);
  const { best } = await chooseStreams(data.videos);

  if (!best) throw new SubsError('Trang phim không có nguồn phát', { status: 404 });
  if (best.kind !== 'hls') {
    throw new SubsError('Nguồn này phát bằng iframe nên không lấy được tiếng', { status: 400 });
  }

  const streamUrl = (await assertPublicUrl(best.url)).href;
  const referer = data.extras?.watchUrl || data.source?.finalUrl || target.href;

  const params = new URLSearchParams({ url: streamUrl });
  if (referer) params.set('referer', referer);
  const audioUrl = `http://127.0.0.1:${PORT}/api/proxy?${params.toString()}`;

  return { streamUrl, referer, audioUrl, cookie: String(req?.headers?.cookie || '') };
}

function subsStatus(err) {
  if (err instanceof SubsError || err instanceof CrawlError) return err.status || 500;
  return 500;
}

app.get('/api/subs', async (req, res) => {
  const raw = String(req.query.url || '').trim();
  if (!raw) return res.status(400).json({ ok: false, error: 'Thiếu url' });

  try {
    const data = await readSubs(raw);
    const job = activeJobFor(raw);

    if (!data) {
      return res.json({ ok: true, missing: true, ready: toolsReady().ready, job });
    }

    res.json({
      ok: true,
      missing: false,
      cues: data.cues,
      lang: data.lang,
      source: data.source,
      model: data.model || '',
      duration: data.duration || 0,
      createdAt: data.createdAt,
      job,
    });
  } catch (err) {
    res.status(subsStatus(err)).json({ ok: false, error: err.message || 'Không đọc được phụ đề' });
  }
});

app.post('/api/subs/extract', async (req, res) => {
  try {
    const raw = String(req.body?.url || '').trim();
    if (!raw) throw new CrawlError('Thiếu url', { status: 400 });

    const cached = await readSubs(raw);
    if (cached) return res.json({ ok: true, cached: true, cues: cached.cues.length });

    // Bộ nghe cần ffmpeg + python + model trên đĩa; serverless không có.
    if (process.env.VERCEL) {
      throw new SubsError('Bản trên cloud không chạy được bộ nghe — mở bản ở máy nhà để dựng phụ đề', {
        status: 501,
      });
    }

    const job = startJob({
      pageUrl: raw,
      title: String(req.body?.title || '').slice(0, 200),
      resolveStream: () => resolveSubsStream(raw, req),
    });

    res.json({ ok: true, cached: false, job });
  } catch (err) {
    res.status(subsStatus(err)).json({ ok: false, error: err.message || 'Không dựng được phụ đề' });
  }
});

app.get('/api/subs/job', (req, res) => {
  const job = jobState(req.query.id);
  if (!job) return res.status(404).json({ ok: false, error: 'Tiến trình không còn' });
  res.json({ ok: true, job });
});

app.post('/api/subs/upload', async (req, res) => {
  try {
    const raw = String(req.body?.url || '').trim();
    if (!raw) throw new CrawlError('Thiếu url', { status: 400 });

    const text = String(req.body?.text || '');
    const { cues, skipped } = parseSubtitles(text);
    if (!cues.length) throw new CrawlError('File không có mốc thời gian đọc được', { status: 400 });

    const stored = await writeSubs(raw, {
      cues,
      title: String(req.body?.title || '').slice(0, 200),
      source: 'upload',
      lang: 'vi',
    });

    res.json({ ok: true, cues: stored.count, skipped });
  } catch (err) {
    res.status(subsStatus(err)).json({ ok: false, error: err.message || 'Không đọc được file phụ đề' });
  }
});

app.get('/api/subs/file', async (req, res) => {
  const raw = String(req.query.url || '').trim();
  const format = String(req.query.format || 'srt').toLowerCase() === 'vtt' ? 'vtt' : 'srt';

  const data = await readSubs(raw);
  if (!data) return res.status(404).json({ ok: false, error: 'Tập này chưa có phụ đề' });

  res.setHeader(
    'content-type',
    format === 'vtt' ? 'text/vtt; charset=utf-8' : 'application/x-subrip; charset=utf-8'
  );
  res.setHeader('content-disposition', `attachment; filename="phu-de.${format}"`);
  res.send(format === 'vtt' ? toVtt(data.cues) : toSrt(data.cues));
});

app.get('/api/adapters', (_req, res) => res.json({ ok: true, adapters: adapterInfo() }));

app.use((_req, res) => res.status(404).json({ ok: false, error: 'Không có route này' }));

// Serverless platforms import this module and drive `app` themselves; only a
// direct `node server.js` binds a port.
const runDirectly =
  Boolean(process.argv[1]) && import.meta.url === pathToFileURL(process.argv[1]).href;

// pm2 fork mode boots the script through its own loader, so argv[1] is pm2's
// wrapper instead of this file — the pm_id env is the reliable tell.
const runUnderPm2 = process.env.pm_id !== undefined;

if (runDirectly || runUnderPm2) {
  app.listen(PORT, () => {
    console.log(`500phim  http://localhost:${PORT}`);
    // Warm catalog caches so the first app launch after a restart is instant
    // instead of waiting for every shelf to crawl.
    if (process.env.WARM_CACHE !== '0') {
      const warm = () => {
        loadHome().catch(() => {});
        loadFacets().catch(() => {});
      };
      setTimeout(warm, 800).unref?.();
      setInterval(warm, 10 * 60_000).unref?.();
    }
  });
}

export default app;
