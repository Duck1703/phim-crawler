#!/usr/bin/env bash
# Chạy MỘT LẦN trên VPS Ubuntu/Debian, với quyền root:
#
#   cd /root/phim-crawler
#   bash scripts/setup-vps.sh
#
# Script làm bốn việc, theo thứ tự, và dừng ngay khi một việc hỏng:
#   1. cài Node.js 20 + các gói hệ thống cần thiết
#   2. cài dependencies của app (express, cheerio)
#   3. cài pm2, khởi động server, bật tự chạy lại khi VPS reboot
#   4. cài cloudflared (để mở tunnel ra internet, không cần IP public)
#
# Chạy xong in ra KEY đăng nhập đầu tiên — lưu ngay, chỉ hiện một lần.

set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PORT="${PORT:-4600}"

echo "==> Thư mục app: $APP_DIR"

if [ "$(id -u)" != "0" ]; then
  echo "Cần chạy bằng root (ssh root@... hoặc sudo -i trước)"
  exit 1
fi

if ! command -v apt-get >/dev/null 2>&1; then
  echo "Script này chỉ hỗ trợ Ubuntu/Debian (có apt-get)"
  exit 1
fi

# ---------------------------------------------------------------- 1. Node 20
if command -v node >/dev/null 2>&1 && [ "$(node -v | cut -d. -f1 | tr -d v)" -ge 20 ]; then
  echo "==> Node đã có: $(node -v) — bỏ qua bước cài"
else
  echo "==> Cài Node.js 20..."
  apt-get update -y
  apt-get install -y curl ca-certificates gnupg
  curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
  apt-get install -y nodejs
fi

echo "==> Cài gói hệ thống phụ trợ..."
apt-get install -y unzip tar git >/dev/null

# ------------------------------------------------------- 2. Dependencies app
echo "==> npm install..."
cd "$APP_DIR"
npm install --omit=dev --no-audit --no-fund

# ------------------------------------------------------------------ 3. pm2
if ! command -v pm2 >/dev/null 2>&1; then
  echo "==> Cài pm2..."
  npm install -g pm2 --no-audit --no-fund
fi

echo "==> Khởi động server bằng pm2..."
# TRUST_PROXY=1 là bắt buộc khi đứng sau cloudflared/nginx: nếu không, mọi
# request đều mang IP 127.0.0.1 và rate-limit sẽ khoá nhầm tất cả mọi người.
if pm2 describe phim >/dev/null 2>&1; then
  TRUST_PROXY=1 pm2 restart phim --update-env
else
  TRUST_PROXY=1 pm2 start "$APP_DIR/server.js" --name phim
fi

pm2 save >/dev/null
pm2 startup systemd >/dev/null 2>&1 || true
pm2 save >/dev/null

# ------------------------------------------------------------ 4. cloudflared
if command -v cloudflared >/dev/null 2>&1; then
  echo "==> cloudflared đã có — bỏ qua"
else
  echo "==> Cài cloudflared..."
  ARCH="$(dpkg --print-architecture)"
  case "$ARCH" in
    amd64) CF_DEB="cloudflared-linux-amd64.deb" ;;
    arm64) CF_DEB="cloudflared-linux-arm64.deb" ;;
    armhf) CF_DEB="cloudflared-linux-armhf.deb" ;;
    *) echo "Kiến trúc $ARCH chưa hỗ trợ tự động — cài cloudflared thủ công"; CF_DEB="" ;;
  esac
  if [ -n "$CF_DEB" ]; then
    curl -fsSL -o /tmp/cloudflared.deb "https://github.com/cloudflare/cloudflared/releases/latest/download/$CF_DEB"
    dpkg -i /tmp/cloudflared.deb >/dev/null
    rm -f /tmp/cloudflared.deb
  fi
fi

# ------------------------------------------------------------- Kiểm tra cuối
echo ""
echo "==> Kiểm tra server..."
sleep 2
if curl -fsS "http://localhost:${PORT}/api/health" >/dev/null 2>&1; then
  echo "    OK — server đang chạy ở cổng ${PORT}"
else
  echo "    Server chưa trả lời. Xem log: pm2 logs phim"
fi

# Tạo một key mới và in ra — plaintext key chỉ tồn trong output này.
echo ""
echo "==> Tạo key đăng nhập cho VPS này:"
node "$APP_DIR/scripts/auth.mjs" add "vps" || true

cat <<'EOF'

──────────────────────────────────────────────────────────
SETUP XONG. Còn một bước cuối: mở server ra internet.

Đọc HUONG-DAN-VPS.md phần "Bước 4" — khuyên dùng Cloudflare
Tunnel (cần một domain ~100k/năm), lệnh duy nhất trên VPS:

  cloudflared service install <TOKEN>

TOKEN lấy từ Cloudflare Zero Trust dashboard (xem hướng dẫn).

Các lệnh hay dùng:
  pm2 logs phim      xem log server
  pm2 restart phim   khởi động lại
  npm run key        tạo thêm key đăng nhập
──────────────────────────────────────────────────────────
EOF
