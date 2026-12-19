// Picks the one stream worth playing, so the interface never shows a server
// list. The origin exposes several mirrors of the same film; they differ in
// resolution, bitrate, and whether they answer at all. Probing the playlists
// — and for media playlists the first real segment — is the only way to know
// which copy is actually the best.

import { UA } from './crawler.js';

const PROBE_TIMEOUT_MS = 8000;
const PROBE_LIMIT = 16;
const TEXT_LIMIT = 128 * 1024;
const SEGMENT_PREFIX_BYTES = 384 * 1024;

const KIND_RANK = { hls: 0, dash: 1, file: 2, embed: 3 };

// A label that names an audio track, not a mirror.
const LANG_RE = /vietsub|phụ đề|thuyết minh|lồng tiếng|song ngữ/i;
// 500phim's 4K copies (/storage/hls/<id>) are raw encodes: original audio and
// no burned-in Vietnamese subtitles. The Vietsub mirrors carry hardcoded
// subtitles; Thuyết Minh / Lồng Tiếng mirrors carry Vietnamese audio. Picking
// a raw 4K copy over those silently drops subtitles for the viewer, so the
// default stays on a Vietnamese-usable copy even when a raw copy is 4K, and
// the raw 4K copy is kept visible in alternatives.
const SUB_RE = /vietsub|phụ đề/i;
const DUB_RE = /thuyết minh|lồng tiếng/i;

/**
 * Rank every candidate and return the best plus a short fallback chain.
 * HLS masters and media segments are probed in parallel; a mirror that answers
 * 401, 404 or times out sinks to the bottom instead of becoming the default.
 */
export async function chooseStreams(videos, referer = '') {
  const candidates = (videos || []).filter((v) => v?.url && v.kind !== 'page');
  if (!candidates.length) return { best: null, alternatives: [], languages: [] };

  const probed = await Promise.all(
    candidates.slice(0, PROBE_LIMIT).map((v, index) => probe(v, index, referer))
  );

  const ranked = [...probed].sort(compare);

  const best = ranked[0];
  const usable = (c) => c && (c.ok || c.v.kind === 'embed');
  const alternatives = [];
  const addAlternative = (c) => {
    if (!usable(c) || c === best || alternatives.length >= 4) return;
    if (alternatives.some((x) => x.v.url === c.v.url)) return;
    alternatives.push(c);
  };
  // Put the highest-resolution copy first in alternatives, even when it is a
  // raw 4K copy that lost the default to a subtitled 1080p mirror.
  const topQuality = [...probed].filter(usable).sort(compareQuality)[0];
  addAlternative(topQuality);
  for (const c of ranked) addAlternative(c);

  const languages = groupLanguages(ranked);

  return {
    best: decorate(best),
    alternatives: alternatives.map(decorate),
    // Mọi bản đã probe (kể cả bản không phát được) để server lọc danh sách
    // phiên bản theo từng server thay vì chỉ giữ top 4.
    streams: ranked.map(decorate),
    languages: languages.map(({ key, candidate }) => ({
      key,
      ...decorate(candidate),
    })),
  };
}

async function probe(v, index, referer) {
  const base = { v, index, ok: true, width: 0, height: 0, bandwidth: 0, blocked: false };

  if (v.kind === 'embed') {
    const info = await probeEmbed(v.url, referer);
    if (info.media) {
      // An "embed" that answers with an HLS playlist is a stream in disguise
      // (500phim's 4K copy is /storage/hls/<id>/index.html).
      const upgraded = { ...v, kind: 'hls' };
      const hls = await probeHls(v.url, referer);
      return { ...base, v: upgraded, ...hls, blocked: false };
    }
    return { ...base, ...info };
  }

  if (v.kind !== 'hls') {
    // Files cannot be measured without downloading them; they keep their
    // declared shape and lose to a probed manifest on quality.
    return base;
  }

  const info = await probeHls(v.url, referer);
  return { ...base, ...info };
}

function probeHeaders(referer, accept = '*/*') {
  const headers = {
    'user-agent': UA,
    accept,
    'accept-language': 'vi-VN,vi;q=0.9',
  };
  if (referer) headers.referer = referer;
  return headers;
}

/** Can this embed page be framed — or is it secretly an HLS playlist? */
async function probeEmbed(url, referer) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);

  try {
    const res = await fetch(url, {
      headers: probeHeaders(referer, 'text/html,application/vnd.apple.mpegurl,*/*;q=0.8'),
      redirect: 'follow',
      signal: controller.signal,
    });

    const ctype = (res.headers.get('content-type') || '').toLowerCase();
    if (res.ok && ctype.includes('mpegurl')) {
      try {
        await res.body?.cancel();
      } catch {
        /* already closed */
      }
      return { ok: true, blocked: false, media: true };
    }

    const xfo = (res.headers.get('x-frame-options') || '').toLowerCase();
    const csp = res.headers.get('content-security-policy') || '';
    const framed = !xfo.includes('deny') && !xfo.includes('sameorigin') && !/frame-ancestors[^;]*(none|'self')/i.test(csp);
    try {
      await res.body?.cancel();
    } catch {
      /* already closed */
    }

    if (!res.ok) return { ok: false, blocked: true, status: res.status };
    if (!framed) return { ok: false, blocked: true };
    return { ok: true, blocked: false };
  } catch (err) {
    return { ok: false, blocked: false, error: err?.name === 'AbortError' ? 'timeout' : err?.message };
  } finally {
    clearTimeout(timer);
  }
}

/** Read a master playlist, or a media playlist plus its first real segment. */
async function probeHls(url, referer) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);

  try {
    const res = await fetch(url, {
      headers: probeHeaders(referer),
      redirect: 'follow',
      signal: controller.signal,
    });
    if (!res.ok) {
      try {
        await res.body?.cancel();
      } catch {
        /* already closed */
      }
      return { ok: false, status: res.status };
    }

    const text = (await res.text()).slice(0, TEXT_LIMIT);
    if (!/^#EXTM3U/.test(text.trimStart())) {
      return { ok: false, error: 'not a playlist' };
    }

    const baseUrl = res.url || url;
    const variants = readVariants(text, baseUrl);
    if (variants.hasMaster) {
      if (variants.height || variants.width) {
        return { ok: true, width: variants.width, height: variants.height, bandwidth: variants.bandwidth };
      }
      if (variants.uri) {
        const child = await probeVariant(variants.uri, referer);
        if (child) {
          return {
            ok: true,
            width: child.width,
            height: child.height,
            bandwidth: variants.bandwidth || child.bandwidth || 0,
          };
        }
      }
      return { ok: true, width: 0, height: 0, bandwidth: variants.bandwidth };
    }

    const media = await probeMedia(text, baseUrl, referer);
    return {
      ok: true,
      width: media?.width || 0,
      height: media?.height || 0,
      bandwidth: variants.bandwidth || 0,
    };
  } catch (err) {
    return {
      ok: false,
      error: err?.name === 'AbortError' ? 'timeout' : err?.message || 'lỗi mạng',
    };
  } finally {
    clearTimeout(timer);
  }
}

/** Highest `RESOLUTION` (falling back to `BANDWIDTH`) across STREAM-INF lines. */
function readVariants(text, baseUrl) {
  const lines = text.split(/\r?\n/).map((line) => line.trim());
  let top = null;
  let hasMaster = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.startsWith('#EXT-X-STREAM-INF')) continue;
    hasMaster = true;

    const res = line.match(/RESOLUTION=(\d+)x(\d+)/i);
    const width = res ? Number(res[1]) : 0;
    const height = res ? Number(res[2]) : 0;
    const bwMatch = line.match(/(?:^|[,:])BANDWIDTH=(\d+)/i);
    const bandwidth = bwMatch ? Number(bwMatch[1]) : 0;

    let uri = null;
    for (let j = i + 1; j < lines.length; j++) {
      if (!lines[j]) continue;
      if (lines[j].startsWith('#')) break;
      try {
        uri = new URL(lines[j], baseUrl).href;
      } catch {
        uri = null;
      }
      break;
    }

    const candidate = { width, height, bandwidth, uri };
    if (
      !top ||
      candidate.height > top.height ||
      (candidate.height === top.height && candidate.width > top.width) ||
      (candidate.height === top.height && candidate.width === top.width && candidate.bandwidth > top.bandwidth)
    ) {
      top = candidate;
    }
  }

  return {
    hasMaster,
    width: top?.width || 0,
    height: top?.height || 0,
    bandwidth: top?.bandwidth || 0,
    uri: top?.uri || null,
  };
}

/** A master whose variants have no RESOLUTION: look one level down. */
async function probeVariant(url, referer) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      headers: probeHeaders(referer),
      redirect: 'follow',
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const text = (await res.text()).slice(0, TEXT_LIMIT);
    if (!/^#EXTM3U/.test(text.trimStart())) return null;
    const baseUrl = res.url || url;
    const nested = readVariants(text, baseUrl);
    if (nested.hasMaster) return nested.height ? nested : null;
    return await probeMedia(text, baseUrl, referer);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * A media playlist carries no resolution in its header. Probe the init
 * segment for fMP4 (`EXT-X-MAP`, tkhd width/height) or the first part of the
 * first segment for MPEG-TS (H.264/HEVC SPS).
 */
async function probeMedia(text, baseUrl, referer) {
  const lines = text.split(/\r?\n/).map((line) => line.trim());

  // fMP4 init segment: #EXT-X-MAP:URI="init.html",BYTERANGE="4028@8"
  for (const line of lines) {
    if (!line.startsWith('#EXT-X-MAP:')) continue;
    const uriMatch = line.match(/URI="([^"]+)"/);
    if (!uriMatch) continue;
    let initUrl;
    try {
      initUrl = new URL(uriMatch[1], baseUrl).href;
    } catch {
      continue;
    }
    const rangeMatch = line.match(/BYTERANGE="?(\d+)(?:@(\d+))?"?/i);
    let start = 0;
    let end = 64 * 1024 - 1;
    if (rangeMatch) {
      start = Number(rangeMatch[2] || 0);
      const len = Number(rangeMatch[1]);
      end = start + Math.min(len, 64 * 1024) - 1;
    }
    const buf = await fetchPrefix(initUrl, referer, start, end);
    if (buf?.length) {
      const size = mp4InitResolution(buf) || scanVideoResolution(buf);
      if (size) return size;
    }
    break;
  }

  let pendingRange = null;
  let segment = null;
  for (const line of lines) {
    if (!line) continue;
    if (line.startsWith('#EXT-X-BYTERANGE:')) {
      const m = line.slice('#EXT-X-BYTERANGE:'.length).match(/^(\d+)(?:@(\d+))?/);
      if (m) pendingRange = { length: Number(m[1]), offset: m[2] != null ? Number(m[2]) : null };
      continue;
    }
    if (line.startsWith('#')) continue;
    segment = line;
    break;
  }
  if (!segment) return null;

  let segUrl;
  try {
    segUrl = new URL(segment, baseUrl).href;
  } catch {
    return null;
  }

  let start = 0;
  let end = SEGMENT_PREFIX_BYTES - 1;
  if (pendingRange) {
    start = pendingRange.offset ?? 0;
    end = start + Math.min(pendingRange.length || SEGMENT_PREFIX_BYTES, SEGMENT_PREFIX_BYTES) - 1;
  }

  const buf = await fetchPrefix(segUrl, referer, start, end);
  if (!buf?.length) return null;
  return scanVideoResolution(buf);
}

/** Fetch the first bytes of a segment with a Range request; abort early. */
async function fetchPrefix(url, referer, start, end) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
  const maxBytes = end - start + 1;

  try {
    const res = await fetch(url, {
      headers: { ...probeHeaders(referer), range: `bytes=${start}-${end}` },
      redirect: 'follow',
      signal: controller.signal,
    });
    if (!res.ok || !res.body) return null;

    const reader = res.body.getReader();
    const chunks = [];
    let total = 0;
    try {
      while (total < maxBytes) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value?.length) continue;
        chunks.push(Buffer.from(value));
        total += value.length;
      }
    } finally {
      try {
        await reader.cancel();
      } catch {
        /* already closed */
      }
    }
    return Buffer.concat(chunks, Math.min(total, maxBytes)).subarray(0, maxBytes);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/* ------------------------------------------------------------------ */
/* Resolution sniffers                                                 */
/* ------------------------------------------------------------------ */

function saneSize(width, height) {
  return width >= 160 && width <= 7680 && height >= 120 && height <= 4320;
}

/** MP4 init segment: `tkhd` holds the display width/height (16.16 fixed). */
function mp4InitResolution(buf) {
  let pos = 0;
  while ((pos = buf.indexOf('tkhd', pos, 'latin1')) >= 0) {
    const boxStart = pos - 4;
    if (boxStart >= 0 && boxStart + 16 <= buf.length) {
      const size = buf.readUInt32BE(boxStart);
      const version = buf[boxStart + 8];
      const wOff = version === 1 ? 96 : 84;
      const minSize = version === 1 ? 104 : 92;
      if (size >= minSize && boxStart + wOff + 8 <= buf.length) {
        const width = Math.round(buf.readUInt32BE(boxStart + wOff) / 65536);
        const height = Math.round(buf.readUInt32BE(boxStart + wOff + 4) / 65536);
        if (saneSize(width, height)) return { width, height };
      }
    }
    pos += 4;
  }
  return null;
}

function scanVideoResolution(buf) {
  return findH264Sps(buf) || findHevcSps(buf);
}

class BitReader {
  constructor(bytes) {
    this.b = bytes;
    this.pos = 0;
  }
  bit() {
    if (this.pos >= this.b.length * 8) throw new Error('eof');
    const v = (this.b[this.pos >> 3] >> (7 - (this.pos & 7))) & 1;
    this.pos++;
    return v;
  }
  bits(n) {
    let v = 0;
    for (let i = 0; i < n; i++) v = v * 2 + this.bit();
    return v;
  }
  ue() {
    let zeros = 0;
    while (this.bit() === 0) {
      zeros++;
      if (zeros > 31) throw new Error('ue');
    }
    if (zeros === 0) return 0;
    return 2 ** zeros - 1 + this.bits(zeros);
  }
  se() {
    const v = this.ue();
    return v & 1 ? (v + 1) >> 1 : -(v >> 1);
  }
}

function unescapeNal(bytes) {
  const out = [];
  for (let i = 0; i < bytes.length; i++) {
    if (i + 2 < bytes.length && bytes[i] === 0 && bytes[i + 1] === 0 && bytes[i + 2] === 3) {
      out.push(0, 0);
      i += 2;
    } else {
      out.push(bytes[i]);
    }
  }
  return Uint8Array.from(out);
}

const H264_PROFILES = new Set([66, 77, 88, 100, 110, 122, 244, 44, 83, 86, 118, 128, 138, 139, 134, 135]);

function parseH264Sps(nal) {
  const r = new BitReader(unescapeNal(nal.slice(1)));
  const profile_idc = r.bits(8);
  if (!H264_PROFILES.has(profile_idc)) throw new Error('profile');
  r.bits(8); // constraint flags + reserved
  const level_idc = r.bits(8);
  if (level_idc > 70) throw new Error('level');
  r.ue(); // sps id

  let chroma_format_idc = 1;
  if ([100, 110, 122, 244, 44, 83, 86, 118, 128, 138, 139, 134, 135].includes(profile_idc)) {
    chroma_format_idc = r.ue();
    if (chroma_format_idc === 3) r.bit();
    r.ue(); // bit_depth_luma_minus8
    r.ue(); // bit_depth_chroma_minus8
    r.bit(); // qpprime_y_zero_transform_bypass_flag
    if (r.bit()) {
      const count = chroma_format_idc !== 3 ? 8 : 12;
      for (let i = 0; i < count; i++) {
        if (!r.bit()) continue;
        const size = i < 6 ? 16 : 64;
        let last = 8;
        let next = 8;
        for (let j = 0; j < size; j++) {
          if (next !== 0) next = (last + r.se() + 256) % 256;
          last = next === 0 ? last : next;
        }
      }
    }
  }

  r.ue(); // log2_max_frame_num_minus4
  const pic_order_cnt_type = r.ue();
  if (pic_order_cnt_type === 0) r.ue();
  else if (pic_order_cnt_type === 1) {
    r.bit();
    r.se();
    r.se();
    const n = r.ue();
    for (let i = 0; i < n; i++) r.se();
  }
  r.ue(); // max_num_ref_frames
  r.bit(); // gaps_in_frame_num_value_allowed_flag

  const widthMbs = r.ue() + 1;
  const heightMapUnits = r.ue() + 1;
  const frameMbsOnly = r.bit();
  if (!frameMbsOnly) r.bit();
  r.bit(); // direct_8x8_inference_flag

  let cropLeft = 0;
  let cropRight = 0;
  let cropTop = 0;
  let cropBottom = 0;
  if (r.bit()) {
    cropLeft = r.ue();
    cropRight = r.ue();
    cropTop = r.ue();
    cropBottom = r.ue();
  }

  const subWidthC = chroma_format_idc === 3 ? 1 : chroma_format_idc === 0 ? 1 : 2;
  const subHeightC = chroma_format_idc === 1 ? 2 : 1;
  const cropUnitX = chroma_format_idc === 0 ? 1 : subWidthC;
  const cropUnitY = (chroma_format_idc === 0 ? 1 : subHeightC) * (2 - frameMbsOnly);
  const width = widthMbs * 16 - (cropLeft + cropRight) * cropUnitX;
  const height = (2 - frameMbsOnly) * heightMapUnits * 16 - (cropTop + cropBottom) * cropUnitY;
  if (!saneSize(width, height)) throw new Error('size');
  return { width, height };
}

function findH264Sps(buf) {
  for (let i = 0; i + 4 < buf.length; i++) {
    if (buf[i] !== 0 || buf[i + 1] !== 0) continue;
    let scLen;
    if (buf[i + 2] === 1) scLen = 3;
    else if (buf[i + 2] === 0 && buf[i + 3] === 1) scLen = 4;
    else continue;

    const headerAt = i + scLen;
    if (headerAt >= buf.length) break;
    if ((buf[headerAt] & 0x1f) !== 7) continue;

    const end = nextStartCode(buf, headerAt + 1);
    try {
      return parseH264Sps(buf.subarray(headerAt, end));
    } catch {
      /* false start code */
    }
  }
  return null;
}

function parseHevcSps(nal) {
  const r = new BitReader(unescapeNal(nal.slice(2)));
  r.bits(4); // sps_video_parameter_set_id
  const maxSubLayersMinus1 = r.bits(3);
  r.bit(); // sps_temporal_id_nesting_flag
  skipProfileTierLevel(r, maxSubLayersMinus1);

  r.ue(); // sps_seq_parameter_set_id
  const chromaFormatIdc = r.ue();
  if (chromaFormatIdc === 3) r.bit();
  const picWidth = r.ue();
  const picHeight = r.ue();
  let width = picWidth;
  let height = picHeight;
  if (r.bit()) {
    const left = r.ue();
    const right = r.ue();
    const top = r.ue();
    const bottom = r.ue();
    const subW = chromaFormatIdc === 1 || chromaFormatIdc === 2 ? 2 : 1;
    const subH = chromaFormatIdc === 1 ? 2 : 1;
    width = picWidth - (left + right) * subW;
    height = picHeight - (top + bottom) * subH;
  }
  if (!saneSize(width, height)) throw new Error('size');
  return { width, height };
}

function skipProfileTierLevel(r, maxSubLayersMinus1) {
  r.bits(2); // profile_space
  r.bit(); // tier_flag
  r.bits(5); // profile_idc
  r.bits(32); // compatibility flags
  r.bits(4); // progressive/interlaced/non_packed/frame_only
  r.bits(44); // reserved + inbld
  r.bits(8); // level_idc

  const profilePresent = [];
  const levelPresent = [];
  for (let i = 0; i < maxSubLayersMinus1; i++) {
    profilePresent.push(r.bit());
    levelPresent.push(r.bit());
  }
  if (maxSubLayersMinus1 > 0) {
    for (let i = maxSubLayersMinus1; i < 8; i++) r.bits(2);
  }
  for (let i = 0; i < maxSubLayersMinus1; i++) {
    if (profilePresent[i]) r.bits(88);
    if (levelPresent[i]) r.bits(8);
  }
}

function findHevcSps(buf) {
  for (let i = 0; i + 5 < buf.length; i++) {
    if (buf[i] !== 0 || buf[i + 1] !== 0) continue;
    let scLen;
    if (buf[i + 2] === 1) scLen = 3;
    else if (buf[i + 2] === 0 && buf[i + 3] === 1) scLen = 4;
    else continue;

    const headerAt = i + scLen;
    if (headerAt + 1 >= buf.length) break;
    const nalType = (buf[headerAt] >> 1) & 0x3f;
    if (nalType !== 33) continue;

    const end = nextStartCode(buf, headerAt + 2);
    try {
      return parseHevcSps(buf.subarray(headerAt, end));
    } catch {
      /* false start code */
    }
  }
  return null;
}

function nextStartCode(buf, from) {
  for (let j = from; j + 2 < buf.length; j++) {
    if (buf[j] === 0 && buf[j + 1] === 0 && (buf[j + 2] === 1 || (buf[j + 2] === 0 && buf[j + 3] === 1))) {
      return j;
    }
  }
  return buf.length;
}

/* ------------------------------------------------------------------ */
/* Ranking                                                             */
/* ------------------------------------------------------------------ */

function streamText(v) {
  return `${v.source || ''} ${v.label || ''}`.trim();
}

function hasSubs(v) {
  return SUB_RE.test(streamText(v));
}

function hasVietnameseAudio(v) {
  return DUB_RE.test(streamText(v));
}

function accessTier(v) {
  if (hasSubs(v)) return 0;
  if (hasVietnameseAudio(v)) return 1;
  return 2;
}

function compareQuality(a, b) {
  const keys = [
    [a.ok ? 0 : 1, b.ok ? 0 : 1],
    [-(a.height || 0), -(b.height || 0)],
    [-(a.width || 0), -(b.width || 0)],
    [-(a.bandwidth || 0), -(b.bandwidth || 0)],
    [KIND_RANK[a.v.kind] ?? 9, KIND_RANK[b.v.kind] ?? 9],
    [a.index, b.index],
  ];
  for (const [x, y] of keys) {
    if (x !== y) return x - y;
  }
  return 0;
}

function compare(a, b) {
  // First prefer copies a Vietnamese viewer can understand (subtitled or
  // Vietnamese audio), then rank those by real resolution.
  const keys = [
    [a.ok ? 0 : 1, b.ok ? 0 : 1],
    [accessTier(a.v), accessTier(b.v)],
    [-(a.height || 0), -(b.height || 0)],
    [-(a.width || 0), -(b.width || 0)],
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
  if (key.includes('lồng tiếng')) return 2;
  return 3;
}

function decorate(c) {
  const v = c.v;
  return {
    url: v.url,
    kind: v.kind,
    quality: qualityLabel(c),
    lang: languageKey(v) || v.source || v.label || '',
    label: v.label || '',
    source: v.source || '',
    subbed: hasSubs(v),
    dubbed: hasVietnameseAudio(v),
    blocked: Boolean(c.blocked),
    ok: Boolean(c.ok),
    // Embed HTML không phát được bằng ExoPlayer; 500 4K đã được probeEmbed
    // nâng thành hls nên vẫn playable bình thường.
    playable: Boolean(c.ok) && v.kind !== 'embed',
  };
}

function qualityLabel(c) {
  const width = c.width || 0;
  const height = c.height || 0;
  // Cinematic copies are cropped: 3840×1632 is 4K and 1920×800 / 1912×1032 is
  // 1080p. Judge by the larger dimension so wide aspect ratios stay honest.
  if (width >= 3800 || height >= 2100) return '4K';
  if (width >= 2500 || height >= 1400) return '2K';
  if (width >= 1900 || height >= 1000) return '1080p';
  if (width >= 1200 || height >= 700) return '720p';
  if (width >= 840 || height >= 470) return '480p';
  if (width > 0 || height > 0) return `${height || width}p`;
  return c.v.kind === 'embed' ? 'Embed' : 'HD';
}
