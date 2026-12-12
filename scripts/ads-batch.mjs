// Chạy qua nhiều phim: block phát hiện được, cắt bao nhiêu, còn sót không.
//
//   node scripts/ads-batch.mjs "doraemon" "one piece" "harry potter" ...

import { searchAll } from '../lib/search.js';
import { searchableAdapters } from '../lib/adapters/index.js';
import { analyze } from '../lib/analyze.js';
import { findAdBlocks, stripAds } from '../lib/ads.js';

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const queries = process.argv.slice(2);
if (!queries.length) {
  console.log('cần ít nhất một tên phim');
  process.exit(1);
}

async function text(url, referer) {
  const headers = { 'user-agent': UA, accept: '*/*' };
  if (referer) headers.referer = referer;
  const res = await fetch(url, { headers, redirect: 'follow', signal: AbortSignal.timeout(15000) });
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

for (const q of queries) {
  console.log(`\n########## ${q} ##########`);
  let hit;
  try {
    const found = await searchAll(q, { adapters: searchableAdapters() });
    hit = found.items?.[0];
  } catch (err) {
    console.log('  tìm lỗi:', err.message);
    continue;
  }
  if (!hit) {
    console.log('  không có kết quả');
    continue;
  }
  console.log('  ', (hit.title || hit.name || '').slice(0, 60), '·', hit.url);

  let page;
  try {
    page = await analyze(hit.url);
  } catch (err) {
    console.log('  crawl lỗi:', err.message);
    continue;
  }

  const hls = page.videos.filter((v) => v.kind === 'hls').slice(0, 3);
  if (!hls.length) {
    console.log('  không có HLS (chỉ embed)');
    continue;
  }

  for (const v of hls) {
    const label = `${v.source || '?'} / ${v.label || '?'}`;
    try {
      const master = await text(v.url, hit.url);
      const mediaUrl = topVariant(master.text, master.finalUrl) || master.finalUrl;
      const media = await text(mediaUrl, hit.url);

      const before = findAdBlocks(media.text, media.finalUrl);
      const cut = stripAds(media.text, media.finalUrl);
      const after = findAdBlocks(cut.text, media.finalUrl);

      const parts = [];
      if (before.promoSeconds) parts.push(`cắt promo ${before.promoSeconds.toFixed(1)}s`);
      if (before.bannerSeconds) parts.push(`giữ banner ${before.bannerSeconds.toFixed(1)}s`);
      if (!parts.length) parts.push('sạch');

      console.log(
        `   ${label.slice(0, 26).padEnd(28)} ${parts.join(' · ').padEnd(34)} mask ${cut.masks.length} · sót ${after.promos.length}`,
      );
    } catch (err) {
      console.log(`   ${label.slice(0, 26).padEnd(28)} LỖI ${err.message}`);
    }
  }
}
