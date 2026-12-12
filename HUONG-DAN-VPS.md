# Hướng dẫn deploy lên VPS Việt Nam — từ số 0 đến xem được phim

Toàn bộ là copy-paste. Tổng thời gian ~30–45 phút cho lần đầu.

**Chi phí:** VPS 20k/tháng + domain ~100k/năm ≈ **28k/tháng**. Có phương án
miễn phí domain ở Bước 4 (kém tiện hơn).

```
Máy Windows của bạn          VPS Việt Nam (20k/tháng)           Internet
─────────────────────        ──────────────────────────        ─────────
push-vps.ps1 ──copy code──▶  Node 20 + pm2 chạy server  ◀──tunnel── Cloudflare
                             cloudflared ──────────────▶  phim.ten-mien.xyz
```

---

## Bước 1 — Kết nối vào VPS lần đầu

Sau khi thuê VPS, provider gửi email/panel chứa: **IP**, **user** (thường là
`root`), **mật khẩu**. Khi cài VPS chọn hệ điều hành **Ubuntu 22.04** (hoặc
24.04) nếu được hỏi.

Mở **PowerShell** trên Windows (phím Win, gõ "powershell", Enter):

```powershell
ssh root@<IP-VPS>
```

Lần đầu nó hỏi `yes/no` — gõ `yes` Enter. Sau đó nhập mật khẩu (gõ không hiện
gì cả — cứ gõ rồi Enter). Thấy dấu nhắc đổi thành `root@...:~#` là đã vào
được VPS. Gõ `exit` để thoát ra máy mình.

> Mẹo: ghi IP + mật khẩu ra chỗ an toàn, các bước sau dùng lại nhiều lần.

## Bước 2 — Đẩy code lên VPS (chạy ở máy Windows)

Mở PowerShell **trong thư mục project** (thư mục chứa file `server.js`):

```powershell
powershell -ExecutionPolicy Bypass -File scripts\push-vps.ps1 -VpsIp <IP-VPS>
```

Nó sẽ hỏi mật khẩu root của VPS **hai lần** (một lần copy file, một lần chạy
lệnh cài đặt). Xong thấy `==> XONG` là code đã nằm ở `/root/phim-crawler`
trên VPS.

> Lệnh này dùng lại được mỗi khi sửa code ở máy nhà và muốn cập nhật lên VPS.

## Bước 3 — Setup VPS (chạy một lần duy nhất, trên VPS)

SSH vào VPS:

```powershell
ssh root@<IP-VPS>
```

Rồi chạy:

```bash
cd /root/phim-crawler
bash scripts/setup-vps.sh
```

Script tự cài: Node.js 20 → dependencies → pm2 (server tự chạy lại khi VPS
reboot) → cloudflared. Mất ~3–5 phút.

**Cuối script in ra KEY đăng nhập** dạng `XXXXXX-XXXXXX-XXXXXX-XXXXXX-XXXXXX` —
**copy lưu ngay vào đâu đó** (nó chỉ hiện một lần; mất thì phải tạo key khác
bằng `npm run key` — không phải cài lại gì đâu).

Kiểm tra server sống:

```bash
curl localhost:4600/api/health
```

Thấy `{"ok":true}` là tốt. Lúc này server chỉ mới chạy **trong** VPS — chưa
vào được từ ngoài. Bước sau mở nó ra internet.

## Bước 4 — Mở server ra internet

VPS NAT không có IP public riêng, nên đường đi đúng là **Cloudflare Tunnel**:
VPS tự chủ động nối ra Cloudflare, không cần cấu hình mạng gì, có sẵn HTTPS.

### Cách A — Tunnel + domain riêng (khuyên dùng, domain ~100k/năm)

**4.1. Mua domain.** Ở Matbao/Nhân Hòa/PAViet hoặc Porkbun — đuôi `.xyz`,
`.top`, `.site` thường 20–100k cho năm đầu. Mua xong để đó.

**4.2. Đưa domain vào Cloudflare (free):**
1. Vào https://dash.cloudflare.com → đăng ký tài khoản → **Add domain** (hay
   "Add site") → gõ domain vừa mua → chọn plan **Free**.
2. Cloudflare đưa bạn **2 nameserver** dạng `xxx.ns.cloudflare.com`.
3. Quay lại trang quản lý domain nơi bạn mua, tìm mục **DNS/Nameserver**,
   đổi sang 2 nameserver của Cloudflare. (Mỗi nhà bán giao diện khác nhau;
   không tìm thấy thì hỏi support họ "đổi nameserver ở đâu" — hoặc google
   "đổi nameserver matbao/paviet/...").
4. Chờ 5 phút–vài giờ Cloudflare xác nhận (có email báo).

**4.3. Tạo tunnel:**
1. Vào https://one.dash.cloudflare.com → menu trái **Networks → Tunnels** →
   **Add a tunnel** → chọn **Cloudflared** → đặt tên gì cũng được → Save.
2. Màn hình hiện ô có lệnh cài đặt — copy **cái token dài** sau chữ
   `--token` (dạng `eyJhI6I...` rất dài). Hoặc copy nguyên lệnh cũng được.
3. SSH vào VPS, chạy (dán token của bạn vào):

```bash
cloudflared service install <TOKEN-DÀI-Ở-TRÊN>
```

4. Quay lại trình duyệt, bấm **Next**. Mục **Public Hostname** điền:
   - Subdomain: `phim`
   - Domain: chọn domain của bạn
   - Service: chọn **HTTP**, ô URL gõ `localhost:4600`
   - **Save tunnel**.

**4.4. Xong.** Mở trình duyệt: `https://phim.<domain-cua-ban>` — thấy trang
đăng nhập, nhập key ở Bước 3 là vào được. Địa chỉ này cố định vĩnh viễn,
HTTPS chuẩn, dùng được trên điện thoại/smart TV.

### Cách B — Quick tunnel (free, không cần domain, nhưng URL đổi mỗi lần)

Chỉ nên dùng để **test cho nóng** trước khi mua domain. Trên VPS:

```bash
pm2 start cloudflared --name tunnel -- tunnel --no-autoupdate --url http://localhost:4600
pm2 save
pm2 logs tunnel
```

Trong đống log tìm dòng `https://<ten-ngau-nhien>.trycloudflare.com` — đó là
địa chỉ truy cập. **Nhược điểm lớn:** mỗi lần VPS reboot hoặc tunnel sập, URL
đổi thành cái mới — phải SSH vào xem lại log. Xem lâu dài thì mua domain.

### Cách C — Port forward của provider (không khuyên)

Panel quản lý VPS của provider thường có mục **Port Forwarding/NAT**: forward
một port ngoài (ví dụ `15460`) về port `4600` bên trong. Truy cập bằng
`http://<ip>:15460`. Không có HTTPS nên key đăng nhập đi qua mạng dạng plaintext
— chỉ nên dùng thử, không dùng lâu dài.

## Bước 5 — Test quan trọng nhất: IP có vượt được geo-block không

Mở web, đăng nhập, tìm một phim và bấm xem:

- **Video phát trong player của web** (có cắt quảng cáo, không logo site
  khác) → IP VPS **pass** geo-block. Xong, tận hưởng.
- Chỉ hiện **player của site khác nhúng vào** (iframe, có quảng cáo/logo
  lạ), hoặc báo lỗi nguồn → IP datacenter/NAT đó bị CDN chặn. Đừng hoảng:
  liên hệ support provider xin **đổi IP/dải NAT khác**, hoặc chuyển nhà cung
  cấp trong tháng đầu — đây chính là lý do không nên trả tiền dài hạn ngay.

---

## Vận hành hàng ngày — cheat sheet

| Việc | Lệnh |
|---|---|
| Cập nhật code mới từ máy nhà | `powershell -ExecutionPolicy Bypass -File scripts\push-vps.ps1 -VpsIp <IP>` |
| Xem log server | `ssh root@<IP>` rồi `pm2 logs phim` |
| Khởi động lại server | `pm2 restart phim` |
| Tạo thêm key cho thiết bị/người khác | `cd /root/phim-crawler && npm run key` |
| Xem ai đã đăng nhập | `npm run audit` |
| Thu hồi key lạc | `npm run keys` xem danh sách, `npm run revoke` |
| Bật 2FA (TOTP) cho chắc | `npm run totp` rồi làm theo hướng dẫn |

VPS reboot thì server + tunnel đều tự chạy lại — không cần làm gì.

## Nếu gặp lỗi

1. `pm2 logs phim` xem server lỗi gì — hầu hết vấn đề hiện ở đây.
2. `cloudflared` không chạy: `systemctl status cloudflared` xem trạng thái;
   cài lại token bằng `cloudflared service uninstall` rồi install lại.
3. Web mở được nhưng phim không chạy → 99% là geo-block, xem lại Bước 5.
4. Copy lỗi gặp phải hỏi Devin/ChatGPT kèm output `pm2 logs phim` là được
   chẩn đoán ngay.
