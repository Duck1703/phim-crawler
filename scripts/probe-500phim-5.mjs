// Đọc RSC đã lưu của 500phim, in ra cấu trúc object phim để viết adapter.
//
//   node scripts/probe-500phim-5.mjs

import fs from 'node:fs';

const rsc = fs.readFileSync('debug/500phim-detail-rsc.txt', 'utf8');
const at = rsc.indexOf('"episodes"');
console.log(`episodes @ ${at}`);

// Lùi về đầu object: tìm dấu "{" gần nhất trước mốc, rồi cân bằng ngoặc.
function objectStart(text, pos) {
  let depth = 0;
  for (let i = pos; i >= 0; i--) {
    const ch = text[i];
    if (ch === '}') depth++;
    else if (ch === '{') {
      if (depth === 0) return i;
      depth--;
    }
  }
  return -1;
}

function balanced(text, start) {
  let depth = 0;
  let inString = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (ch === '\\') i++;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{' || ch === '[') depth++;
    else if (ch === '}' || ch === ']') {
      depth--;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return null;
}

const start = objectStart(rsc, at);
const raw = start >= 0 ? balanced(rsc, start) : null;
console.log(`object start ${start}, raw ${raw ? raw.length : 0}B`);

if (raw) {
  fs.writeFileSync('debug/500phim-movie.json', raw, 'utf8');
  let movie = null;
  try {
    movie = JSON.parse(raw);
  } catch (err) {
    console.log('JSON.parse lỗi:', err.message);
  }
  if (movie) {
    console.log('\nkeys:', Object.keys(movie).join(', '));
    for (const [key, value] of Object.entries(movie)) {
      if (Array.isArray(value)) console.log(`  ${key}: array(${value.length})`);
      else if (value && typeof value === 'object') console.log(`  ${key}: object{${Object.keys(value).slice(0, 12).join(',')}}`);
      else console.log(`  ${key}: ${JSON.stringify(value)?.slice(0, 120)}`);
    }

    const eps = movie.episodes || [];
    console.log('\nepisode[0]:', JSON.stringify(eps[0]));
    console.log('episode[1]:', JSON.stringify(eps[1]));
    console.log('episode keys:', eps[0] ? Object.keys(eps[0]).join(', ') : '—');

    const servers = [...new Set(eps.map((e) => e.server))];
    console.log('servers:', servers.join(' | '));

    const first = eps[0];
    if (first) {
      const epKeys = Object.keys(first);
      console.log('\n--- tìm url/embed trong episode ---');
      console.log(JSON.stringify(first, null, 2).slice(0, 1200));
    }
  }
}

// RSC có thể chứa nhiều object phim (otherParts). In mọi khoá "slug" + "title".
const slugs = [...rsc.matchAll(/"slug":"([^"]+)"/g)].map((m) => m[1]);
console.log(`\nslug trong rsc: ${[...new Set(slugs)].slice(0, 12).join(', ')}`);

// Tìm mọi url stream/embed
const urls = [...new Set([...rsc.matchAll(/https?:\\?\/\\?\/[^"',\s]{10,160}/g)].map((m) => m[0].replace(/\\\//g, '/')))];
console.log('\nurl trong rsc:');
for (const u of urls.slice(0, 20)) console.log('  ', u);
