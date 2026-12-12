// Cấu trúc danh sách tập trên trang xem của 500phim.
//
//   node scripts/probe-500phim-14.mjs

import fs from 'node:fs';
import * as cheerio from 'cheerio';

const html = fs.readFileSync('debug/500phim-watch.html', 'utf8');
const $ = cheerio.load(html);

const anchors = $('a[href*="/xem-phim/"]');
console.log('tổng anchor /xem-phim/:', anchors.length);

const groups = new Map();
anchors.each((i, el) => {
  const node = $(el);
  const parent = node.parent();
  const key = `${parent[0]?.tagName}.${parent.attr('class') || ''}`;
  if (!groups.has(key)) groups.set(key, []);
  groups.get(key).push({ href: node.attr('href'), text: $(el).text().trim().slice(0, 12), cls: node.attr('class') || '' });
});

console.log(`\nnhóm theo parent: ${groups.size}`);
for (const [key, list] of [...groups.entries()].slice(0, 12)) {
  console.log(`  ${key}  (${list.length})  vd: ${list[0].href} "${list[0].text}" [${list[0].cls}]`);
}

console.log('\n=== anchor active ===');
anchors.each((i, el) => {
  const node = $(el);
  const cls = node.attr('class') || '';
  if (/active|current|on-air|is-/.test(cls)) {
    console.log(`  ${node.attr('href')} "${$(el).text().trim()}" [${cls}] parent=${node.parent()[0]?.tagName}.${node.parent().attr('class') || ''}`);
  }
});

console.log('\n=== tab server ===');
$('[class*="server"], [class*="episode"], [class*="ep-"]').slice(0, 20).each((i, el) => {
  const node = $(el);
  console.log(`  ${node[0].tagName}.${node.attr('class') || ''}  "${node.text().trim().slice(0, 40)}"`);
});

console.log('\n=== 40 dòng quanh chữ "Tập" đầu tiên ===');
const at = html.indexOf('class="watch-stage"');
console.log(html.slice(at, at + 3000).replace(/\s+/g, ' ').slice(0, 2400));
