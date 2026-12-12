// Soi manifest HLS: tìm dấu hiệu quảng cáo chèn giữa stream.
//
//   node scripts/ads.mjs "harry potter"
//
// In ra master playlist, rồi media playlist của variant đầu tiên, kèm mọi dòng
// có dấu hiệu quảng cáo: DISCONTINUITY, CUE-OUT/IN, SCTE35, segment lạ host.

import { searchAll } from '../lib/search.js';
import { searchableAdapters } from '../lib/adapters/index.js';
import { analyze } from '../lib/analyze.js';
import { chooseStreams } from '../lib/best.js';

const q = process.argv.slice(2).join(' ') || 'harry potter';

const AD_MARKERS = [
  '#EXT-X-DISCONTINUITY',
  '#EXT-X-CUE-OUT',
  '#EXT-X-CUE-IN',
  '#EXT-X-SCTE35',
  '#EXT-X-ASSET',
  '#EXT-OATCLS-SCTE35',
  '#EXT-X-AD',
  '#EXT-X-PLACEMENT-OPPORTUNITY',
];

async function get(url, referer) {
  const headers = {
    'user-agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    accept: '*/*',
  };
  if (referer) headers.referer = referer;
  const res = await fetch(url, { headers, redirect: 'follow' });
  const text = await res.text();
  return { status: res.status, url: res.url, text };
}

function analyse(label, text) {
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  const hits = lines.filter((l) => AD_MARKERS.some((m) => l.startsWith(m)));

  const segs = lines.filter((l) => !l.startsWith('#'));
  const hosts = new Map();
  for (const s of segs) {
    try {
      const h = new URL(s, 'https://x/').host || '(tương đối)';
      hosts.set(h, (hosts.get(h) || 0) + 1);
    } catch {
      /* ignore */
    }
  }

  const durations = [];
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].startsWith('#EXTINF:')) {
      const v = parseFloat(lines[i].slice(8));
      if (!Number.isNaN(v)) durations.push(v);
    }
  }

  const avg = durations.length ? durations.reduce((a, b) => a + b, 0) / durations.length : 0;
  const outliers = durations
    .map((d, i) => ({ i, d }))
    .filter(({ d }) => avg > 0 && (d < avg * 0.45 || d > avg * 2.2));

  console.log(`\n=== ${label} ===`);
  console.log('dòng:', lines.length, '· segment:', segs.length, '· tổng thời lượng:', durations.reduce((a, b) => a + b, 0).toFixed(0), 's');
  console.log('EXTINF trung bình:', avg.toFixed(2), 's');

  if (hits.length) {
    console.log('\nDẤU HIỆU QUẢNG CÁO:');
    for (const h of hits.slice(0, 20)) console.log('  ', h);
    if (hits.length > 20) console.log(`   … và ${hits.length - 20} dòng nữa`);
  } else {
    console.log('không có marker quảng cáo');
  }

  if (hosts.size > 1) {
    console.log('\nNHIỀU HOST TRONG PLAYLIST:');
    for (const [h, n] of [...hosts].sort((a, b) => b[1] - a[1])) console.log(`   ${String(n).padStart(4)}  ${h}`);
  }

  if (outliers.length) {
    console.log('\nSEGMENT LỆCH THỜI LƯỢNG (nghi chèn):');
    for (const { i, d } of outliers.slice(0, 12)) console.log(`   #${i}  ${d}s`);
    if (outliers.length > 12) console.log(`   … và ${outliers.length - 12} nữa`);
  }

  return { lines, segs, durations, hits, hosts };
}

async function main() {
  const found = await searchAll(q, { adapters: searchableAdapters() });
  const first = found.items?.[0];
  if (!first) return console.log('không tìm thấy phim');

  console.log('phim:', first.name, '·', first.url);

  const page = await analyze(first.url);
  const chosen = await chooseStreams(page.videos);
  const best = chosen.best;
  if (!best?.url) return console.log('không có stream nào phát được');

  console.log('stream chọn:', best.kind, best.label || '', '·', best.url.slice(0, 110));

  if (best.kind !== 'hls') return console.log('không phải HLS — bỏ qua phân tích manifest');

  const referer = page.url || first.url;
  const master = await get(best.url, referer);
  console.log('\nmaster HTTP', master.status);
  const m = analyse('MASTER', master.text);

  // Chọn variant cao nhất để soi.
  const variants = [];
  for (let i = 0; i < m.lines.length; i++) {
    if (m.lines[i].startsWith('#EXT-X-STREAM-INF')) {
      const bw = Number(m.lines[i].match(/BANDWIDTH=(\d+)/)?.[1] || 0);
      const next = m.lines[i + 1];
      if (next && !next.startsWith('#')) variants.push({ bw, uri: next });
    }
  }
  variants.sort((a, b) => b.bw - a.bw);
  console.log('\nvariants:', variants.map((v) => `${Math.round(v.bw / 1000)}k`).join(' '));

  if (!variants.length) return;

  const target = new URL(variants[0].uri, master.url).href;
  const media = await get(target, referer);
  console.log('\nmedia HTTP', media.status, '·', target.slice(0, 100));
  const md = analyse('MEDIA (variant cao nhất)', media.text);

  // In 25 dòng quanh mỗi discontinuity đầu tiên.
  const idx = md.lines.findIndex((l) => l.startsWith('#EXT-X-DISCONTINUITY'));
  if (idx >= 0) {
    console.log('\n--- 18 dòng quanh DISCONTINUITY đầu tiên (dòng ' + idx + ') ---');
    for (let i = Math.max(0, idx - 9); i < Math.min(md.lines.length, idx + 9); i++) {
      console.log(String(i).padStart(4), md.lines[i].slice(0, 120));
    }
  }
}

main().catch((e) => console.log('ERR', e.message));
