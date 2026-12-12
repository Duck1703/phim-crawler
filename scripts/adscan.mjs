// Quét mọi mirror HLS của một phim, chấm điểm "sạch quảng cáo".
//
//   node scripts/adscan.mjs "harry potter"
//   node scripts/adscan.mjs https://thungphim.homes/xxx.html
//
// Một block quảng cáo = run segment nằm ở thư mục khác thư mục chính, hoặc
// run bị bao bởi EXT-X-DISCONTINUITY với path lạ. Những block này là chỗ nhà
// cung cấp re-encode để burn banner vào hình.

import { searchAll } from '../lib/search.js';
import { searchableAdapters } from '../lib/adapters/index.js';
import { analyze } from '../lib/analyze.js';

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const arg = process.argv.slice(2).join(' ');
if (!arg) {
  console.log('cần tên phim hoặc URL');
  process.exit(1);
}

let pageUrl = arg;
if (!/^https?:/i.test(arg)) {
  const found = await searchAll(arg, { adapters: searchableAdapters() });
  const hit = found.items?.[0];
  if (!hit) {
    console.log('không tìm thấy');
    process.exit(1);
  }
  pageUrl = hit.url;
  console.log('phim:', hit.title, '·', pageUrl);
}

const page = await analyze(pageUrl);
const hls = page.videos.filter((v) => v.kind === 'hls');
console.log('tổng video:', page.videos.length, '· hls:', hls.length, '· embed:', page.videos.filter((v) => v.kind === 'embed').length);

async function text(url, referer) {
  const headers = { 'user-agent': UA, accept: '*/*' };
  if (referer) headers.referer = referer;
  const res = await fetch(url, { headers, redirect: 'follow', signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return { text: await res.text(), finalUrl: res.url };
}

function topVariant(master, baseUrl) {
  const lines = master.split('\n').map((l) => l.trim());
  let best = null;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].startsWith('#EXT-X-STREAM-INF')) {
      const bw = Number(lines[i].match(/BANDWIDTH=(\d+)/)?.[1] || 0);
      const next = lines[i + 1];
      if (next && !next.startsWith('#')) {
        if (!best || bw > best.bw) best = { bw, uri: next };
      }
    }
  }
  return best ? new URL(best.uri, baseUrl).href : null;
}

function score(text) {
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  const segs = [];
  let pending = null;
  let t = 0;
  for (const line of lines) {
    if (line.startsWith('#EXTINF:')) pending = parseFloat(line.slice(8));
    else if (!line.startsWith('#')) {
      segs.push({ dur: pending ?? 0, uri: line, at: t });
      t += pending ?? 0;
      pending = null;
    }
  }

  const dirOf = (u) => {
    const i = u.lastIndexOf('/');
    return i > 0 ? u.slice(0, i + 1) : '(gốc)';
  };

  const counts = new Map();
  for (const s of segs) counts.set(dirOf(s.uri), (counts.get(dirOf(s.uri)) || 0) + 1);
  const home = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '(gốc)';

  const blocks = [];
  let cur = null;
  for (const s of segs) {
    const d = dirOf(s.uri);
    if (d !== home) {
      if (cur && cur.dir === d) {
        cur.dur += s.dur;
        cur.count += 1;
      } else {
        if (cur) blocks.push(cur);
        cur = { dir: d, dur: s.dur, count: 1, at: s.at };
      }
    } else if (cur) {
      blocks.push(cur);
      cur = null;
    }
  }
  if (cur) blocks.push(cur);

  const adSeconds = blocks.reduce((a, b) => a + b.dur, 0);
  return { segs: segs.length, total: t, blocks, adSeconds, home };
}

const rows = [];
for (const v of hls.slice(0, 10)) {
  const label = `${v.source || '?'} / ${v.label || '?'}`;
  try {
    const master = await text(v.url, pageUrl);
    const mediaUrl = topVariant(master.text, master.finalUrl) || master.finalUrl;
    const media = await text(mediaUrl, pageUrl);
    const s = score(media.text);
    rows.push({ label, ok: true, ...s, url: v.url });
  } catch (err) {
    rows.push({ label, ok: false, error: err.message, url: v.url });
  }
}

console.log('\nMIRROR:');
for (const r of rows) {
  if (!r.ok) {
    console.log(`  ${r.label.padEnd(28)} LỖI ${r.error}`);
    continue;
  }
  const verdict = r.blocks.length ? `${r.adSeconds.toFixed(0)}s QUẢNG CÁO` : 'SẠCH';
  console.log(
    `  ${r.label.padEnd(28)} ${verdict.padEnd(16)} ${r.segs} seg · ${(r.total / 60).toFixed(0)} phút`
  );
  for (const b of r.blocks) {
    console.log(`      @${(b.at / 60).toFixed(1)}m  ${b.dur.toFixed(1)}s  ${b.dir}`);
  }
}
