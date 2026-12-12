// JSON-LD của trang danh sách: mainEntity có gì?
//
//   node scripts/probe-500phim-23.mjs

import fs from 'node:fs';
import * as cheerio from 'cheerio';

for (const file of ['debug/500phim-list-phim-bo.html', 'debug/500phim-list-phim-le.html']) {
  const html = fs.readFileSync(file, 'utf8');
  const $ = cheerio.load(html);
  console.log(`\n=== ${file} ===`);
  console.log('  thẻ ld+json:', $('script[type="application/ld+json"]').length);
  $('script[type="application/ld+json"]').each((i, el) => {
    const raw = $(el).text().trim();
    if (!raw) return;
    let data = null;
    try {
      data = JSON.parse(raw);
    } catch (err) {
      console.log(`  #${i} LỖI ${err.message} | dài ${raw.length}`);
      return;
    }
    const type = Array.isArray(data) ? 'array' : data['@type'];
    console.log(`  #${i} @type=${type} dài=${raw.length} khoá=${Object.keys(data).join(',')}`);
    if (data.mainEntity) {
      const me = data.mainEntity;
      console.log('    mainEntity @type:', me['@type'], '| khoá:', Object.keys(me).join(','));
      const items = me.itemListElement || [];
      console.log('    itemListElement:', items.length);
      for (const item of items.slice(0, 3)) console.log('     ', JSON.stringify(item).slice(0, 400));
    }
  });
}
