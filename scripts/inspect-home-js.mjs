// Tìm endpoint mà trang chủ thungphim.homes gọi để dựng home-board.
//
//   node scripts/inspect-home-js.mjs

import fs from 'node:fs';

const html = fs.readFileSync('debug/home-homes.html', 'utf8');

const PATTERNS = [
  ['fetch', /fetch\(\s*([^)]{0,200})\)/g],
  ['ajax-url', /admin-ajax\.php[^'"\s]{0,160}/g],
  ['wp-json', /\/wp-json\/[^'"\s]{0,120}/g],
  ['action', /action['"]?\s*[:=]\s*['"][a-z_]+['"]/g],
  ['home-board', /home-board[\s\S]{0,260}/g],
  ['script src', /<script[^>]+src="([^"]+)"/g],
  ['localize', /var\s+\w+\s*=\s*\{[^}]{0,400}\}/g],
];

for (const [label, re] of PATTERNS) {
  const hits = [...new Set([...html.matchAll(re)].map((m) => (m[1] || m[0]).replace(/\s+/g, ' ').trim()))];
  console.log(`\n--- ${label} (${hits.length}) ---`);
  for (const h of hits.slice(0, 12)) console.log('  ' + h.slice(0, 220));
}
