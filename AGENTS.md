# phim-crawler — ghi chú vận hành

## Deploy lên VPS
```
powershell -ExecutionPolicy Bypass -File scripts/push-vps.ps1 -VpsIp remote.io.vn -VpsPort 11370
```
Site live: https://phim.duckaito.tech (Cloudflare tunnel → VPS NAT Việt Nam).

## QUAN TRỌNG: version tài nguyên tĩnh
Cloudflare cache `style.css`/`app.js` ở edge. Sau MỖI lần sửa CSS/JS phải
bump version query trong `web/index.html` (`style.css?v=X.Y.Z`, `app.js?v=X.Y.Z`)
trước khi push, nếu không người dùng vẫn thấy bản cũ. HTML (`/`) không bị cache
nên link versioned luôn tới được người dùng ngay.

## Kiến trúc layout dễ mắc lỗi
`body` là flex column; `.shell` PHẢI có `width: 100%` — nếu không, `margin: 0 auto`
trong flex container làm shell co theo nội dung (fit-content) thay vì full width
→ player bị bóp nhỏ. Đã fix ở v1.2.1, đừng xóa dòng đó.
