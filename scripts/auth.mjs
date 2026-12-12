#!/usr/bin/env node
// Quản trị cổng vào. Chạy trên máy chủ, không qua HTTP.
//
//   node scripts/auth.mjs list
//   node scripts/auth.mjs add "điện thoại"
//   node scripts/auth.mjs revoke k_ab12cd34ef56
//   node scripts/auth.mjs totp on
//   node scripts/auth.mjs totp off
//   node scripts/auth.mjs audit 20

import {
  addKey,
  disableTotp,
  enableTotp,
  initAuth,
  listKeys,
  readAudit,
  revokeKey,
  totpStatus,
} from '../lib/auth.js';
import { generateSecret, groupSecret, otpauthUrl } from '../lib/totp.js';

const [command, ...args] = process.argv.slice(2);

const line = '─'.repeat(58);

function usage() {
  console.log(`Cách dùng:
  node scripts/auth.mjs list
  node scripts/auth.mjs add "<nhãn>"
  node scripts/auth.mjs revoke <id|nhãn>
  node scripts/auth.mjs totp on|off
  node scripts/auth.mjs audit [số dòng]`);
}

async function main() {
  await initAuth();

  switch (command) {
    case 'list': {
      const keys = await listKeys();
      if (!keys.length) return console.log('Chưa có key nào.');

      console.log(line);
      for (const k of keys) {
        const state = k.revoked ? 'ĐÃ THU HỒI' : 'hoạt động';
        console.log(`${k.id}  ${state.padEnd(11)}  ${k.label}`);
        console.log(`         tạo ${k.createdAt.slice(0, 10)}  ·  dùng lần cuối ${k.lastUsedAt?.slice(0, 16) || 'chưa'}`);
      }
      console.log(line);
      return;
    }

    case 'add': {
      const { entry, plain } = await addKey(args.join(' ') || 'không tên');
      console.log(`\n${line}`);
      console.log('  KEY MỚI — chỉ hiện một lần');
      console.log('');
      console.log(`    ${plain}`);
      console.log('');
      console.log(`  id     ${entry.id}`);
      console.log(`  nhãn   ${entry.label}`);
      console.log(`${line}\n`);
      return;
    }

    case 'revoke': {
      const id = args[0];
      if (!id) return usage();
      const entry = await revokeKey(id);
      if (!entry) return console.log(`Không tìm thấy key "${id}".`);
      console.log(`Đã thu hồi ${entry.id} (${entry.label}). Mọi session của key này chết ngay.`);
      return;
    }

    case 'totp': {
      const action = args[0];
      if (action === 'on') {
        const secret = generateSecret();
        await enableTotp(secret);
        console.log(`\n${line}`);
        console.log('  ĐÃ BẬT 2FA — nhập secret này vào app xác thực');
        console.log('');
        console.log(`    ${groupSecret(secret)}`);
        console.log('');
        console.log('  hoặc mở link:');
        console.log(`    ${otpauthUrl({ secret, label: 'chủ máy' })}`);
        console.log('');
        console.log('  Lưu lại. Mất secret thì chạy: node scripts/auth.mjs totp off');
        console.log(`${line}\n`);
        return;
      }
      if (action === 'off') {
        await disableTotp();
        return console.log('Đã tắt 2FA. Chỉ còn key.');
      }
      const status = totpStatus();
      return console.log(status.enabled ? `2FA đang bật (${groupSecret(status.secret)})` : '2FA đang tắt.');
    }

    case 'audit': {
      const limit = Number(args[0] || 20);
      const rows = await readAudit(limit);
      if (!rows.length) return console.log('Chưa có gì trong log.');
      for (const row of rows) console.log(row);
      return;
    }

    default:
      return usage();
  }
}

main().catch((err) => {
  console.error('Lỗi:', err.message);
  process.exit(1);
});
