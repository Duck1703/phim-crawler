// Đổ playlist ra file để soi cấu trúc: nhóm segment theo thư mục, tìm block lạ.
//
//   node scripts/dump-m3u8.mjs <url> [referer]

import fs from 'node:fs/promises';
import path from 'node:path';

const url = process.argv[2];
const referer = process.argv[3] || '';
if (!url) {
  console.log('thiếu url');
  process.exit(1);
}

const headers = {
  'user-agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  accept: '*/*',
};
if (referer) headers.referer = referer;

const res = await fetch(url, { headers, redirect: 'follow' });
const text = await res.text();

await fs.mkdir('debug', { recursive: true });
const file = path.join('debug', `playlist-${Date.now()}.m3u8`);
await fs.writeFile(file, text, 'utf8');
console.log('HTTP', res.status, '·', text.length, 'byte ·', file);

const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);

// Gom thành danh sách segment kèm thời lượng.
const segs = [];
let pending = null;
for (const line of lines) {
  if (line.startsWith('#EXTINF:')) {
    pending = parseFloat(line.slice(8));
  } else if (line.startsWith('#EXT-X-DISCONTINUITY')) {
    if (segs.length) segs[segs.length - 1].discAfter = true;
  } else if (!line.startsWith('#')) {
    segs.push({ dur: pending ?? 0, uri: line, discAfter: false });
    pending = null;
  }
}

console.log('segment:', segs.length);

const dirOf = (uri) => {
  const i = uri.lastIndexOf('/');
  return i > 0 ? uri.slice(0, i + 1) : '(gốc)';
};

// Nhóm các run liên tiếp cùng thư mục.
const runs = [];
for (const s of segs) {
  const d = dirOf(s.uri);
  const last = runs[runs.length - 1];
  if (last && last.dir === d) {
    last.count += 1;
    last.dur += s.dur;
    last.end = segs.indexOf(s);
  } else {
    runs.push({ dir: d, count: 1, dur: s.dur, start: segs.indexOf(s), end: segs.indexOf(s) });
  }
}

console.log('\nRUN THEO THƯ MỤC (' + runs.length + '):');
for (const r of runs) {
  const flag = r.count <= 6 ? '  <<< ngắn' : '';
  console.log(
    `  #${String(r.start).padStart(4)}–${String(r.end).padStart(4)}  ${String(r.count).padStart(4)} seg  ${r.dur.toFixed(1).padStart(8)}s  ${r.dir}${flag}`
  );
}

// Cụm segment ngắn liên tiếp — dấu hiệu ad block hoặc splice.
console.log('\nCỤM SEGMENT NGẮN (<2s) LIÊN TIẾP:');
let cluster = [];
const flush = () => {
  if (cluster.length >= 3) {
    const dur = cluster.reduce((a, s) => a + s.dur, 0);
    console.log(
      `  #${cluster[0].i}–${cluster[cluster.length - 1].i}  ${cluster.length} seg  ${dur.toFixed(1)}s  ${cluster[0].uri.slice(0, 60)}`
    );
  }
  cluster = [];
};
segs.forEach((s, i) => {
  if (s.dur > 0 && s.dur < 2) cluster.push({ ...s, i });
  else flush();
});
flush();

// Đếm discontinuity.
const disc = lines.filter((l) => l.startsWith('#EXT-X-DISCONTINUITY')).length;
console.log('\nDISCONTINUITY:', disc);

// Tổng thời lượng.
const total = segs.reduce((a, s) => a + s.dur, 0);
console.log('tổng:', total.toFixed(0), 's =', `${Math.floor(total / 3600)}h${String(Math.floor((total % 3600) / 60)).padStart(2, '0')}m${String(Math.round(total % 60)).padStart(2, '0')}s`);

// 40 segment đầu, in rõ.
console.log('\n40 SEGMENT ĐẦU:');
for (let i = 0; i < Math.min(40, segs.length); i++) {
  console.log(`  ${String(i).padStart(3)}  ${segs[i].dur.toFixed(2).padStart(6)}s  ${segs[i].uri.slice(0, 80)}${segs[i].discAfter ? '  [DISC]' : ''}`);
}
