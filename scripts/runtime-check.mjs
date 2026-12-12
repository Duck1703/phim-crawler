// So tổng thời lượng playlist gốc với thời lượng công chiếu đã biết.
//
// Nếu block quảng cáo là ĐOẠN CHÈN THÊM (insert):  gốc ≈ runtime + 58s
// Nếu block quảng cáo là ĐOẠN THAY THẾ (replace):  gốc ≈ runtime
//
//   node scripts/runtime-check.mjs

import { searchAll } from '../lib/search.js';
import { searchableAdapters } from '../lib/adapters/index.js';
import { analyze } from '../lib/analyze.js';
import { findAdBlocks } from '../lib/ads.js';

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// [truy vấn, tên hiển thị, runtime công chiếu tính bằng phút]
const FILMS = [
  ['harry potter va bao boi tu than phan 1', 'HP7.1', 146],
  ['harry potter va hon da phu thuy', 'HP1', 152],
  ['avatar', 'Avatar', 162],
  ['inception', 'Inception', 148],
  ['interstellar', 'Interstellar', 169],
  ['the dark knight', 'Dark Knight', 152],
  ['titanic', 'Titanic', 194],
  ['joker', 'Joker', 122],
];

async function text(url, referer) {
  const headers = { 'user-agent': UA, accept: '*/*' };
  if (referer) headers.referer = referer;
  const res = await fetch(url, { headers, redirect: 'follow', signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return { text: await res.text(), finalUrl: res.url };
}

function topVariant(master, base) {
  const lines = master.split('\n').map((l) => l.trim());
  let best = null;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].startsWith('#EXT-X-STREAM-INF')) {
      const bw = Number(lines[i].match(/BANDWIDTH=(\d+)/)?.[1] || 0);
      const next = lines[i + 1];
      if (next && !next.startsWith('#') && (!best || bw > best.bw)) best = { bw, uri: next };
    }
  }
  return best ? new URL(best.uri, base).href : null;
}

const rows = [];

for (const [q, name, runtimeMin] of FILMS) {
  let hit;
  try {
    const found = await searchAll(q, { adapters: searchableAdapters() });
    hit = found.items?.[0];
  } catch {
    continue;
  }
  if (!hit) continue;

  let page;
  try {
    page = await analyze(hit.url);
  } catch {
    continue;
  }

  const v = page.videos.find((x) => x.kind === 'hls');
  if (!v) continue;

  try {
    const master = await text(v.url, hit.url);
    const mediaUrl = topVariant(master.text, master.finalUrl) || master.finalUrl;
    const media = await text(mediaUrl, hit.url);
    const found2 = findAdBlocks(media.text, media.finalUrl);

    const raw = found2.total;
    const cut = raw - found2.adSeconds;
    rows.push({ name, runtime: runtimeMin * 60, raw, cut, ad: found2.adSeconds, blocks: found2.blocks.length });
  } catch {
    continue;
  }
}

const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;

console.log('phim          công chiếu   playlist gốc   sau khi cắt   chênh(gốc)  chênh(cắt)   ad');
for (const r of rows) {
  console.log(
    r.name.padEnd(14),
    fmt(r.runtime).padStart(9),
    fmt(r.raw).padStart(13),
    fmt(r.cut).padStart(13),
    (r.raw - r.runtime >= 0 ? '+' : '') + Math.round(r.raw - r.runtime) + 's',
    ((r.cut - r.runtime >= 0 ? '+' : '') + Math.round(r.cut - r.runtime) + 's').padStart(12),
    r.ad.toFixed(0) + 's',
  );
}

const withAd = rows.filter((r) => r.ad > 0);
if (withAd.length) {
  const dRaw = withAd.reduce((a, r) => a + (r.raw - r.runtime), 0) / withAd.length;
  const dCut = withAd.reduce((a, r) => a + (r.cut - r.runtime), 0) / withAd.length;
  const dAd = withAd.reduce((a, r) => a + r.ad, 0) / withAd.length;
  console.log('');
  console.log('trung bình chênh lệch so với công chiếu:');
  console.log('  playlist gốc :', (dRaw >= 0 ? '+' : '') + Math.round(dRaw) + 's');
  console.log('  sau khi cắt  :', (dCut >= 0 ? '+' : '') + Math.round(dCut) + 's');
  console.log('  quảng cáo    :', Math.round(dAd) + 's');
}
