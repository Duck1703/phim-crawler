// Object phim chính trên trang chi tiết 500phim: thể loại, quốc gia, mô tả, tập.
//
//   node scripts/probe-500phim-10.mjs

import fs from 'node:fs';

const rsc = fs.readFileSync('debug/500phim-detail-rsc.txt', 'utf8');

function enclosingObject(text, pos) {
  let depth = 0;
  let inString = false;
  for (let i = pos; i >= 0; i--) {
    const ch = text[i];
    if (inString) {
      // đi ngược: bỏ qua ký tự bị escape
      if (ch === '"' && text[i - 1] !== '\\') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '}') depth++;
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

const at = rsc.indexOf('"has_m3u8"');
console.log('has_m3u8 @', at);
const start = enclosingObject(rsc, at);
const raw = balanced(rsc, start);
console.log('object', start, raw ? raw.length + 'B' : 'null');

if (raw) {
  fs.writeFileSync('debug/500phim-movie-main.json', raw, 'utf8');
  let movie = null;
  try {
    movie = JSON.parse(raw);
  } catch (err) {
    console.log('parse lỗi:', err.message);
    console.log(raw.slice(0, 400));
  }
  if (movie) {
    console.log('\nkeys:', Object.keys(movie).join(', '));
    for (const key of ['name', 'slug', 'origin_name', 'publish_year', 'type', 'quality', 'language', 'episode_current', 'episode_total', 'imdb_rating', 'has_m3u8']) {
      console.log(`  ${key}: ${JSON.stringify(movie[key])?.slice(0, 160)}`);
    }
    for (const key of ['genres', 'countries', 'category', 'country']) {
      if (movie[key]) console.log(`  ${key}:`, JSON.stringify(movie[key]).slice(0, 300));
    }
    console.log('  episodes:', Array.isArray(movie.episodes) ? movie.episodes.length : '—');
    console.log('  otherParts:', Array.isArray(movie.otherParts) ? movie.otherParts.length : '—');
    console.log('  description:', String(movie.description || '').slice(0, 200));
    console.log('  actors:', JSON.stringify(movie.actors || movie.casts || null)?.slice(0, 200));
  }
}

/* Tìm mảng thể loại/quốc gia quanh object */
for (const needle of ['"genres"', '"countries"', '"category"', '"country"']) {
  const i = rsc.indexOf(needle);
  console.log(`\n${needle} @ ${i}`);
  if (i >= 0) console.log(rsc.slice(Math.max(0, i - 100), i + 300));
}
