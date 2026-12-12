// Đọc playlist đã lưu, in mọi discontinuity kèm mốc thời gian, và các block
// nằm giữa hai discontinuity có thư mục khác số đông.
//
//   node scripts/adblocks.mjs debug/playlist-xxx.m3u8

import fs from 'node:fs/promises';

const file = process.argv[2];
if (!file) {
  console.log('thiếu file');
  process.exit(1);
}

const text = await fs.readFile(file, 'utf8');
const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);

const segs = [];
let pending = null;
let discBefore = false;
let t = 0;

for (const line of lines) {
  if (line.startsWith('#EXTINF:')) {
    pending = parseFloat(line.slice(8));
  } else if (line.startsWith('#EXT-X-DISCONTINUITY')) {
    discBefore = true;
  } else if (!line.startsWith('#')) {
    segs.push({ dur: pending ?? 0, uri: line, at: t, disc: discBefore });
    t += pending ?? 0;
    pending = null;
    discBefore = false;
  }
}

const dirOf = (uri) => {
  const i = uri.lastIndexOf('/');
  return i > 0 ? uri.slice(0, i + 1) : '(gốc)';
};

// Thư mục chiếm đa số segment → coi là "nhà".
const counts = new Map();
for (const s of segs) {
  const d = dirOf(s.uri);
  counts.set(d, (counts.get(d) || 0) + 1);
}
const home = [...counts].sort((a, b) => b[1] - a[1])[0][0];
console.log('thư mục chính:', home, `(${counts.get(home)}/${segs.length} segment)`);

// Các block lạ.
const blocks = [];
let cur = null;
for (const s of segs) {
  const d = dirOf(s.uri);
  if (d !== home) {
    if (cur && cur.dir === d) {
      cur.count += 1;
      cur.dur += s.dur;
      cur.end = s.at + s.dur;
    } else {
      if (cur) blocks.push(cur);
      cur = { dir: d, count: 1, dur: s.dur, start: s.at, end: s.at + s.dur };
    }
  } else if (cur) {
    blocks.push(cur);
    cur = null;
  }
}
if (cur) blocks.push(cur);

console.log('\nBLOCK KHÁC THƯ MỤC (' + blocks.length + '):');
for (const b of blocks) {
  console.log(
    `  ${fmt(b.start)} → ${fmt(b.end)}  (${b.dur.toFixed(1)}s, ${b.count} seg)  ${b.dir}`
  );
}

console.log('\nMỌI DISCONTINUITY:');
for (const s of segs) {
  if (s.disc) console.log(`  ${fmt(s.at).padStart(9)}  ${dirOf(s.uri)}  ${s.uri.slice(0, 50)}`);
}

// Block giữa hai discontinuity mà thư mục vẫn là home nhưng ngắn bất thường.
console.log('\nBLOCK GIỮA HAI DISCONTINUITY:');
let start = null;
const between = [];
segs.forEach((s, i) => {
  if (s.disc && start !== null) {
    const slice = segs.slice(start, i);
    const dur = slice.reduce((a, x) => a + x.dur, 0);
    if (dur > 0.5) {
      const dirs = [...new Set(slice.map((x) => dirOf(x.uri)))];
      between.push({ from: segs[start].at, to: s.at, dur, n: slice.length, dirs });
    }
    start = i;
  }
  if (s.disc && start === null) start = i;
});
for (const b of between) {
  console.log(
    `  ${fmt(b.from).padStart(9)} → ${fmt(b.to).padStart(9)}  ${b.dur.toFixed(1).padStart(7)}s  ${String(b.n).padStart(4)} seg  ${b.dirs.join(' ')}`
  );
}

function fmt(sec) {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.round(sec % 60);
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}
