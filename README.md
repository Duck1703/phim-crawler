# phim-crawler

> Bản này chỉ còn nguồn **500phim.net**. `thungphim.cv` (Cloudflare chặn) và
> `thungphim.homes` (mất tên miền) đã bị bỏ; các đoạn nói về "ba nguồn" bên
> dưới là tài liệu cũ, giữ lại để tham khảo.

Gõ tên phim → tool hỏi song song ba nguồn, trả về danh sách phim; bấm một phim →
tool bóc toàn bộ nguồn, đo chất lượng từng bản, rồi phát bản nét nhất. Dán URL →
crawl đúng trang đó.

Giao diện chỉ có ba màn: tìm → danh sách → xem. Không hiện host, không hiện
danh sách server, không hiện URL. Người xem bấm poster và phim chạy.

```powershell
cd phim-crawler
npm install
npm start          # http://localhost:4600
```

Lần chạy đầu tiên server tự sinh một key và in ra console **một lần duy nhất**.
Lưu nó lại. Mất thì `npm run key` để tạo cái mới.

---

## Cổng vào — một key, không có tài khoản

Toàn bộ site nằm sau một lớp xác thực duy nhất. Không đăng ký, không email, không
database người dùng: chỉ có key và session.

```
trình duyệt ──▶ /api/login ──▶ scrypt(key) so với auth/keys.json
                              │
                              ├─ sai  → 401 + ghi audit + tăng bộ đếm IP
                              └─ đúng → Set-Cookie: pc_sess=v1.<payload>.<hmac>
```

### Lấy và quản lý key

```powershell
npm run key                    # tạo key mới, in ra một lần
npm run key -- "điện thoại"    # kèm nhãn để biết của ai
npm run keys                   # danh sách, trạng thái, lần dùng cuối
npm run revoke -- k_ab12cd34   # thu hồi: session của key đó chết ngay
npm run audit -- 30            # 30 lần đăng nhập gần nhất
```

Key có dạng `XXXXXX-XXXXXX-XXXXXX-XXXXXX-XXXXXX` — 30 ký tự base32 Crockford,
150 bit. Bảng chữ cái bỏ `I`, `L`, `O`, `U` nên không đọc nhầm; khi so sánh thì
`I`/`L` → `1`, `O` → `0`, `U` → `V`, gạch nối và khoảng trắng bị bỏ qua. Người dùng
gõ lại từ giấy cũng vào được.

### Cái gì nằm trên đĩa

| file | nội dung |
|---|---|
| `auth/secret` | 32 byte hex, khoá ký session |
| `auth/keys.json` | `scrypt(key, salt)` — **không bao giờ** lưu key thô |
| `auth/totp.json` | secret TOTP, chỉ tồn tại khi bật 2FA |
| `auth/audit.log` | mỗi dòng một JSON: thời điểm, IP, UA, kết quả |

Cả thư mục `auth/` nằm ngoài `public/` và không có route nào phục vụ nó. Đã thử
`/auth/keys.json`, `/../auth/keys.json`, `/%2e%2e/auth/keys.json` — tất cả 404.

### Session

Không có bảng session. Token là `v1.<payload>.<hmac-sha256>`:

```json
{ "k": "k_1039ff2c1edd", "e": 1795901979611, "n": "a3f1..." }
```

- `k` — key nào đã tạo ra session. Key bị thu hồi → mọi session của nó chết ngay,
  không cần chờ hết hạn.
- `e` — hạn tuyệt đối, mặc định 12 giờ (`SESSION_TTL_HOURS`).
- `n` — nonce, để hai lần đăng nhập không ra cùng một token.

Cookie: `HttpOnly`, `SameSite=Strict`, `Path=/`. Chạy qua HTTPS thì tên đổi thành
`__Host-pc_sess` — tiền tố `__Host-` buộc trình duyệt chỉ gửi cookie cho đúng host
đó, không subdomain, không đường dẫn khác, và bắt buộc `Secure`. Không có đường
nào để JS đọc token, nên XSS không lấy được session.

### Chống dò key

| số lần sai | khoá |
|---|---|
| 5 | 1 phút |
| 8 | 5 phút |
| 12 | 30 phút |

Cửa sổ 15 phút, đếm theo IP. Đăng nhập đúng thì xoá bộ đếm. Bản thân scrypt
(`N=32768, r=8`) đã tốn ~100 ms mỗi lần thử, nên 5 lần/phút là trần thực tế rất thấp.

`POST /api/login` còn kiểm tra `Origin` và `Sec-Fetch-Site` — một trang lạ không
thể mượn trình duyệt của bạn để đăng nhập (CSRF).

### 2FA (tuỳ chọn)

```powershell
npm run totp on     # in secret + otpauth:// URL để quét vào app xác thực
npm run totp off    # tắt
```

Khi bật, đăng nhập thành hai bước: key trước, mã 6 số sau. Bước một trả về một
`pending` token ký HMAC sống 5 phút — không có nó thì không nhảy thẳng được sang
bước hai. TOTP là RFC 6238 chuẩn, chấp nhận lệch ±1 bước (30 s) vì đồng hồ điện
thoại không bao giờ đúng tuyệt đối.

### Chạy sau nginx / Caddy

```powershell
$env:TRUST_PROXY = "1"
npm start
```

Không bật thì mọi request đều mang IP `127.0.0.1` và bộ đếm sai sẽ khoá nhầm tất cả.
Bật rồi thì `req.ip` lấy từ `X-Forwarded-For`.

### Header đã đặt

`X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`,
`X-Frame-Options: SAMEORIGIN`, `Permissions-Policy` tắt camera/mic/geolocation,
`Cross-Origin-Opener-Policy: same-origin`, và `X-Powered-By` bị tắt.

Trang đăng nhập có CSP riêng, siết hơn nhiều: chỉ `'self'` cộng Google Fonts,
`frame-ancestors 'none'`. Trang xem phim không đặt CSP vì phải nhúng iframe từ
nhiều CDN khác nhau — đó là đánh đổi có ý thức, không phải thiếu sót.

### Kiểm tra nhanh

```powershell
$env:TEST_KEY = "<key của bạn>"
node scripts/check-gate.mjs
```

Script đăng nhập, rồi thử sáu đường dẫn traversal vào `auth/` và in ra kết quả.

---

## Mở ra internet

Quick tunnel của Cloudflare, không cần tài khoản, không cần mở port, không cần IP tĩnh:

```powershell
.\scripts\start-public.ps1
```

Script tắt instance cũ, bật server với `TRUST_PROXY=1`, bật tunnel, rồi in ra địa chỉ dạng
`https://<tên-ngẫu-nhiên>.trycloudflare.com`. Đóng cửa sổ là tắt hết.

Hoặc chạy tay hai cửa sổ:

```powershell
# cửa sổ 1
$env:TRUST_PROXY = "1"
node server.js

# cửa sổ 2
cloudflared tunnel --url http://localhost:4600
```

### Vì sao phải có `TRUST_PROXY=1`

Tunnel nối vào `localhost:4600`, nên nếu không bật thì mọi request đều mang IP
`127.0.0.1`. Hệ quả: một người gõ sai key 5 lần là **tất cả** mọi người bị khoá, kể cả bạn.
Bật rồi thì `req.ip` lấy từ `X-Forwarded-For` và mỗi người bị khoá riêng.

Đã kiểm chứng: log ghi `ip: 2001:ee0:...` thay vì `::1`.

### Vì sao HTTPS quan trọng ở đây

Qua tunnel, `X-Forwarded-Proto: https` nên `isSecure()` trả true và cookie đổi tên thành
`__Host-pc_sess` kèm cờ `Secure`. Tiền tố `__Host-` là ràng buộc của trình duyệt: chỉ gửi
cho đúng host đó, không subdomain, không path khác, bắt buộc HTTPS. Chạy plain HTTP trên
LAN thì cookie tên `pc_sess` không có `Secure` — vẫn hoạt động, nhưng yếu hơn.

### Giới hạn của quick tunnel

| điều | thực tế |
|---|---|
| uptime | không cam kết, Cloudflare có thể ngắt bất cứ lúc nào |
| URL | đổi mỗi lần chạy lại — không đặt làm link cố định được |
| băng thông | không giới hạn cứng, nhưng là đường dùng thử |
| IP của bạn | không lộ; Cloudflare đứng giữa |

Muốn URL cố định thì cần tài khoản Cloudflare + domain riêng + named tunnel
(`cloudflared tunnel create`). Lúc đó `TRUST_PROXY` vẫn phải bật.

### Chia key cho người khác

Mỗi người một key, đừng chia key của mình:

```powershell
npm run key -- "tên người đó"
```

Thu hồi thì session của họ chết ngay, không ảnh hưởng ai khác:

```powershell
npm run revoke -- k_d8481a5f45b8
```

Theo dõi ai vào lúc nào:

```powershell
npm run audit -- 20
```

### Deploy lên Vercel

```powershell
$env:VERCEL_TOKEN = "..."          # token tạo được project, không phải token giới hạn 1 project
$env:VERCEL_TEAM  = "team_..."     # tuỳ chọn
npm run deploy
```

`scripts/deploy.mjs` làm bốn việc: kiểm token → tạo project `phim-crawler` → đẩy
`PC_SECRET`, `PC_KEYS`, `TRUST_PROXY` lên Environment Variables → gọi Vercel CLI
deploy production.

Token phải **thuộc tài khoản trong team đang giữ project** và có quyền tạo
project. Token của tài khoản khác thì `/v9/projects` vẫn trả 200 (nhưng là danh
sách project của tài khoản đó), còn mọi lần tạo project trả `403 forbidden`.
Script nhận ra đúng trường hợp này và in ra project nó đang thấy:

```
token không thấy team team_... (HTTP 403)
token đang thấy project: java-spring-course
```

Đó là token sai tài khoản, không phải token hết hạn — tạo token mới trong
Settings → Tokens của tài khoản sở hữu project, scope = team tương ứng.

`auth/` không lên cloud (`.vercelignore`). Khoá đi lên bằng biến môi trường,
`lib/auth.js` đọc `PC_SECRET` và `PC_KEYS` trước, đĩa chỉ là phương án dự phòng.
Đổi key: sửa `auth/keys.json` rồi chạy lại `npm run deploy`.

**Nhưng phim sẽ không phát được từ Vercel.** CDN chặn theo khu vực địa lý:

```
GET https://s6.kkphimplayer6.com/.../index.m3u8      (từ Vercel)  → 404
GET https://s6.kkphimplayer6.com/.../index.m3u8      (từ máy nhà) → 200
```

404 đó là trang của chính CDN: *"Vui lòng sử dụng mạng trong nước để truy cập
trang"*. Đo trên bốn host: `s6.kkphimplayer6.com`, `s4.phim1280.tv`,
`a.kvp726.com` đều chặn; chỉ `gota.edgecontent.site` trả lời, mà host đó lại
401 với playlist. `500phim` cũng phát từ họ CDN này (`s3.phim1280.tv`,
`s6.kkphimplayer6.com`, `a.kvp726.com`) nên chặn y hệt.

Hệ quả: `/api/best` không probe được HLS, tự tụt xuống nguồn `embed` — phát
được, nhưng quảng cáo nằm trong player của site khác nên không cắt được.

Vercel chỉ dùng được nếu có một relay đặt trong Việt Nam. Không có relay thì
tunnel từ máy nhà là đường duy nhất phát được phim sạch quảng cáo.

---

## Cắt quảng cáo

CDN chèn hai loại block khác nhau vào phim. Chúng không cùng một vấn đề.

**Banner — phim thật, chữ quảng cáo burn lên hình.** CDN re-encode một đoạn phim
với banner nhà tài trợ đè lên, rồi ghi đoạn đó vào **thư mục con của chính thư
mục playlist** — `convertv9/`, `convertv7/`. Cắt nó là cắt phim thật. Giữ
nguyên, player phủ một dải mờ lên vùng banner.

**Promo — clip quảng cáo thuần.** Nằm ở **cây thư mục riêng, ngoài thư mục
playlist** — `/v9/<hash>/`, `/adjump/...`. Không chứa giây phim nào. Cắt thẳng.

Cả hai đều bị bọc giữa hai `EXT-X-DISCONTINUITY` và đều nằm ở thư mục mà phần
còn lại của playlist không dùng. Vị trí thư mục là toàn bộ tiêu chí phân loại.

Đo được trên CDN này:

| phim | banner ~3:00 | promo ~15:00 |
|---|---|---|
| Harry Potter 1 | 23s · `convertv9/` | 35s · `/v9/d3b5…/` |
| Harry Potter 7.1 | 23s · `convertv9/` | 35s · `/v9/d3b5…/` |
| Avatar | 25s · `convertv9/` | 35s · `/v9/d3b5…/` |
| Interstellar | 22s · `convertv9/` | 35s · `/v9/d3b5…/` |
| Joker | 22s · `convertv7/` | 35s · `/v9/d3b5…/` |
| The Dark Knight | — | 32s · `/adjump/…` |

### Cắt ở đâu

Ở **proxy**, không phải ở player.

```
CDN ──▶ /api/proxy ──▶ ads.js cắt promo ──▶ rewrite URL ──▶ player
```

Playlist trả về đã ngắn hơn đúng phần promo, nên trình duyệt không bao giờ biết
có quảng cáo: không seek, không nhảy, không khoảng đen. Harry Potter 7.1:
2:26:40 → 2:26:05, mất đúng 34,7 giây promo, **không mất giây phim nào**.

### Che banner

`/api/best` trả thêm `masks` — dải thời gian banner trong playlist **sau khi đã
cắt promo**. Player vẽ một `.ad-mask` phủ lên đúng phần trên của khung hình
trong suốt dải đó: `backdrop-filter: blur(28px)`, không cắt, không crop, không
mất khung nào.

Vị trí dải tính theo khung hình thật của video, không theo khung chứa — phim
2.4:1 nằm trong hộp 16:9 có viền đen trên dưới, banner nằm ở đỉnh khung hình
chứ không phải đỉnh hộp.

### Phụ đề — tự dựng track chữ

Ba nguồn này **không** phát phụ đề rời. Đo thật: 9 phim (3 phim mỗi host), mọi
master manifest đều 0 dòng `EXT-X-MEDIA`; trang xem của 500phim có trường
`subtitles` nhưng luôn `[]`; player của `cv` có nhánh đọc `SRC.sub` nhưng giá
trị luôn rỗng. Chữ Việt nằm trong khung hình, do CDN encode sẵn — không có
`::cue` nào để chỉnh cỡ.

Muốn cỡ chữ chỉnh được thì phải có track chữ thật. Site tự dựng lấy, hai đường:

```
Đường chính — đọc chữ burn trong hình
ffmpeg  →  dải đáy 30% khung, 2 khung/giây
ocr.py  →  cue {s, e, t}          (easyocr tiếng Việt, dò bằng mặt nạ trắng)
store   →  subs/<sha1(url)>.json  (một file cho mỗi tập, sống qua lần khởi động lại)

Đường dự phòng — nghe tiếng, cho phim không burn chữ
ffmpeg  →  wav 16 kHz mono
asr.py  →  cue {s, e, t}          (faster-whisper, tiếng Việt, int8 CPU)
```

- **Vì sao đọc hình trước.** Chữ Việt đã nằm sẵn trên hình: đọc ra đúng câu gốc
  và đúng mốc theo khung. Nghe tiếng thì phim thuyết minh lồng tiếng Việt cho ra
  một đằng, chữ trên hình một nẻo. Đo trên *Bóng Ma Và Khẩu Súng*: hình ghi
  "Tôi lo cho con bé, Iz à.", whisper nghe ra "Nó rất đẹp rồi". Đọc hình 2 tiếng
  phim mất 8,5 phút; nghe tiếng mất 27 phút và ra chữ kém hơn.
- **Không dùng bộ dò chữ.** Chữ burn là trắng đặc có viền đen, nên mặt nạ trắng
  — vốn đã dùng để bỏ qua khung lặp — chính là hộp bao dòng chữ. Đo trên máy
  này: bộ dò CRAFT của easyocr tốn 1 670 ms/khung; lấy hộp từ mặt nạ tốn 2 ms.
- **Bỏ qua khung lặp.** Mỗi khung chỉ được đọc lại khi mặt nạ chữ trắng đổi
  (IoU < 0,94) hoặc sau 12 khung. Phim 2 tiếng ở 2 khung/giây là 14 400 khung
  nhưng chỉ khoảng 1 500 lần gọi bộ nhận chữ.
- **Tự nhận ra phim không burn chữ.** Sau 600 khung mà chưa thấy dòng nào,
  `ocr.py` trả mã 4; `jobs.js` bắt mã đó rồi chuyển sang đường nghe.
- **Một job một lúc.** `lib/subs/jobs.js` giữ hàng đợi trong RAM: hai phim cùng
  lúc trên một CPU chỉ làm cả hai cùng chậm. Kết quả ghi ra đĩa ngay khi xong.
- **Khoá theo URL trang xem**, không theo luồng CDN — CDN đổi `index.m3u8` mỗi
  ngày, URL trang xem thì không.
- **ffmpeg đi qua proxy nội bộ.** CDN lọc dấu vân tay TLS: `curl` và ffmpeg 9.1
  đều nhận 404 cho đúng file mà `fetch` của node tải được bình thường. Nên cả
  `extractAudio` lẫn `readBurnedSubs` trỏ ffmpeg vào
  `http://127.0.0.1:PORT/api/proxy?...` và để proxy nói chuyện với CDN.
- **Segment phải có đuôi media.** `av_match_ext` của ffmpeg nhìn từ dấu chấm
  cuối cùng tới hết chuỗi, nên `/api/proxy?url=...ts&referer=...` bị từ chối.
  Playlist được viết lại thành dạng đường dẫn `/api/proxy/s/<token>.ts`.

Trình phát:

- Lớp `.sub-layer` nằm ngoài `<video>`, phủ đúng khung hình thật (phim 2.4:1
  vẫn khớp), `font-size` suy từ chiều cao khung nên toàn màn hình vẫn cân.
- Cỡ chữ 75–200% (7 mức), nền đậm/nhạt/không, sát đáy hoặc nâng cao, đồng bộ
  ±0,5 giây, nút `+`/`-` trên bàn phím. Tất cả lưu ở `localStorage` (`pc_subs`).
  Cỡ chữ đổi bằng `font-size` của lớp chữ — hình phim không bị phóng, không bị
  cắt, không đổi `object-fit`.
- "Che chữ gốc": phủ một tấm mờ lên dải đáy khung hình để chữ burn sẵn không đè
  lên chữ mới. Tự bật khi phụ đề được đọc từ hình, vì lúc đó chắc chắn có chữ gốc.
- Tải `.srt`/`.vtt` lên được: người xem có file sẵn thì không phải chờ máy dựng.

Cài một lần:

```bash
npm run subs:setup     # ffmpeg (winget) + .venv + faster-whisper + easyocr + torch CPU
```

Model nghe mặc định `small` (~480 MB) tải ở lần nghe đầu tiên, nằm trong
`models/whisper`. Đổi bằng `SUBS_MODEL=medium`. Model đọc chữ tiếng Việt của
easyocr (~15 MB) tải ở lần đọc đầu tiên, nằm trong `~/.EasyOCR/model`. Trên
Vercel không có ffmpeg lẫn python nên route dựng phụ đề trả 501 — bản cloud vẫn
xem được phụ đề đã dựng sẵn nếu file nằm trong `subs/`.


### Điều kiện để cắt

Một block chỉ bị đụng tới khi thoả **tất cả**:

- bắt đầu bằng `EXT-X-DISCONTINUITY`
- segment sau block cũng có `EXT-X-DISCONTINUITY`
- thư mục khác thư mục chiếm đa số
- dài từ 2 đến 240 giây
- tổng không quá 15% thời lượng playlist, tối đa 8 block

Nếu playlist dùng nhiều thư mục một cách hợp pháp (CDN sharding), tổng sẽ vượt
15% và module từ chối đụng vào — trả playlist nguyên vẹn. Cắt sai nội dung phim
tệ hơn để sót quảng cáo.

### Kiểm tra

```powershell
node scripts\adscan.mjs "tên phim"        # quét mọi mirror, in block
node scripts\adblocks.mjs debug\x.m3u8    # soi một playlist đã lưu
node scripts\ads-batch.mjs "a" "b" "c"    # nhiều phim, xem cắt/giữ bao nhiêu
$env:TEST_KEY="..."; node scripts\check-ads.mjs "tên phim"   # qua proxy thật
```

### Giới hạn

Chỉ xử lý được HLS. Phim nào không có nguồn HLS mà chỉ có iframe nhúng thì player
của site khác lo quảng cáo của họ — không can thiệp được từ phía này.

---

## Hai chế độ, một ô nhập

`public/app.js` phân biệt bằng hình dạng chuỗi, không bằng menu:

```js
function looksLikeUrl(value) {
  if (/^https?:\/\//i.test(value)) return true;   // URL đầy đủ
  if (/\s/.test(value)) return false;             // có khoảng trắng → tên phim
  return /^[a-z0-9-]+(\.[a-z0-9-]{2,})+(\/|$)/i.test(value);
}
```

- **có dấu cách** → tên phim → `GET /api/search?q=...`
- **có dấu chấm + TLD, không dấu cách** → host → `POST /api/best`
- **`http(s)://`** → URL → `POST /api/best`

`/api/crawl` vẫn còn và trả toàn bộ dữ liệu thô (mọi video, mọi tập, log từng
bước) — dùng để debug. UI không gọi nó nữa.

### Search — dùng endpoint của chính site, không scrape trang kết quả

Scrape trang kết quả nghĩa là bám vào markup sẽ đổi. Hai site có endpoint JSON
riêng nên `lib/search.js` gọi thẳng; site thứ ba không có endpoint, chỉ có trang
kết quả server-render, nên nó tự khai báo `searchFormat: 'html'`:

| site | endpoint | trả về |
|---|---|---|
| `thungphim.cv` | `/api/?action=search_suggest&q=` | `{ ok, items:[{ name, origin, slug, thumb, year, url }] }` |
| `thungphim.homes` | `/wp-admin/admin-ajax.php?action=rophim_search&keyword=` | `{ items:[{ name, origin_name, slug, thumb_url, quality, lang }] }` |
| `500phim.net` | `/tim-kiem?q=` | HTML — dùng lại `parseCards()` của danh mục |

`searchableAdapters()` trả về adapter có `searchUrl()` và một trong hai hàm
`parseSearch()` (JSON) hoặc `parseSearchHtml()` (HTML), nên thêm host mới không
cần sửa `search.js`. Các request chạy `Promise.all`, mỗi cái có timeout riêng —
một site sập không làm hỏng kết quả của site kia, và `/api/search` trả về
`sources[]` để UI hiện chip xanh/đỏ cho từng nguồn.

Xếp hạng: bỏ dấu tiếng Việt rồi so khớp — trùng khít → bắt đầu bằng → chứa →
còn lại. Nhờ vậy gõ `doraemon` vẫn ra `Doraemon`, gõ `hoang tu lai` vẫn ra
`Hoàng Tử Lai`.

Hai điểm dữ liệu khác nhau phải chuẩn hoá: `homes` trả tên đã HTML-escape
(`&#8211;`), và **không** trả `url` — chỉ có `slug`, nên phải tự dựng
`https://thungphim.homes/<slug>.html`. `cv` trả `url` tuyệt đối nhưng đó là trang
`/phim/<slug>` (trang thông tin, không có player), nên khi bấm vào adapter phải
tự tìm và mở `/xem-phim/<slug>`. `500phim` viết tiếng Việt ở dạng **NFD** (dấu
tách khỏi chữ) — byte khác hẳn NFC của hai site kia và sẽ trượt mọi phép so tiêu
đề, nên adapter `normalize('NFC')` ngay khi đọc.

---

## Pipeline — 5 bước, mỗi bước một file

```
URL
 │
 ├─ 1. fetch      lib/crawler.js  fetchPage()      tải HTML, theo redirect, chặn size
 ├─ 2. parse      lib/crawler.js  extract()        cheerio + regex, gom nguồn video
 ├─ 3. resolve    lib/resolve.js  resolveIframes() iframe player là trang thứ hai → mở tiếp
 ├─ 4. proxy      server.js       /api/proxy       CORS + Range, để player tải được
 └─ 5. play       public/app.js   play()           hls.js cho m3u8, <video> cho mp4
```

### 1. Fetch

`fetchPage()` chạy `fetch` với redirect thủ công để biết URL cuối cùng — quan trọng,
vì mọi link tương đối phải resolve theo URL sau redirect, không phải URL bạn gõ.

Bốn thứ được xử lý ở đây mà một `fetch()` trần bỏ qua:

- **redirect**: tối đa 5 hop, mỗi hop resolve `Location` theo URL hiện tại.
- **size cap**: đọc stream và cắt ở 8 MB. Một trang lỗi có thể trả về 500 MB.
- **timeout**: `AbortController` 20 giây. Không có nó, một host treo sẽ treo luôn request của bạn.
- **UA + Accept-Language**: nhiều site trả 403 cho UA mặc định của Node.

Retry: `408/425/429/500/502/503/504` và lỗi mạng được thử lại 2 lần
(backoff 350 ms rồi 700 ms). Timeout thì **không** retry — origin chậm thì vẫn
chậm, thử lại chỉ nhân đôi thời gian chờ. Cần thiết vì `thungphim.cv` trả 500
khi bị gọi dồn; trước khi có retry, một cú 500 làm hỏng cả lần crawl.

### 2. Parse — bốn lượt quét

Nguồn video rò rỉ ra ở bốn chỗ, và mỗi chỗ cần một cách bắt khác nhau:

| lượt | chỗ tìm | bắt được gì |
|---|---|---|
| 1 | `<video>`, `<source>` | trường hợp tử tế, src nằm ngay trong DOM |
| 2 | `<iframe src>` | phổ biến nhất — player nằm ở domain khác |
| 3 | `og:video`, `twitter:player:stream` | meta SEO, thường trỏ thẳng file |
| 4 | **raw HTML + `<script>` inline** | `m3u8`/`mp4` nhét trong JSON config |

Lượt 4 là lượt quan trọng nhất. Đa số site phim không đặt `src` trong DOM — họ nhét
config vào một biến JS:

```html
<script>
  var player = new Player({ file: "https://cdn.example/hls/index.m3u8", poster: "..." });
</script>
```

DOM không thấy gì. Regex trên toàn bộ text thì thấy. Đó là lý do `extract()` nhận
`html` thô chứ không chỉ nhận `$`.

Regex bắt ba dạng URL có đuôi (`.m3u8`, `.mp4`, `.mpd`), cộng thêm một lượt bắt
các key cấu hình không có đuôi:

```js
/(?:file|source|src|stream|hls|video_?url)\s*[:=]\s*["']([^"']{8,400})["']/gi
```

Kết quả được dedupe bằng `Map` theo URL tuyệt đối, rồi sort theo độ ưu tiên:
`hls` → `dash` → `file` → `embed`. HLS đứng đầu vì đó là thứ player thật sự dùng.

### 3. Resolve

Một `<iframe src="https://player-khac.com/embed/abc">` không phải video — nó là
**một trang HTML thứ hai**, và trang đó mới chứa config. Nên pipeline chạy lại bước 1–2
trên chính cái iframe đó.

`resolveIframes()` là BFS có giới hạn:

- `MAX_DEPTH = 2` — player lồng trong player lồng trong player là bẫy.
- `MAX_FETCHES = 4` — chặn vòng lặp vô hạn trên site rác.
- `seen: Set` — không fetch lại một URL.
- Dừng ngay khi tìm được stream đầu tiên; không đuổi theo các iframe anh em.

`normalizeEmbed()` chuẩn hoá link YouTube/Vimeo/Dailymotion về dạng `/embed/`,
vì link `watch?v=` không nhúng được trong iframe.

### 4. Proxy — chỗ ai cũng vấp

Browser chặn `fetch`/`hls.js` tới origin khác nếu thiếu CORS header. Site phim
gần như không bao giờ gửi CORS. Nên mọi request media phải đi qua server của bạn.

Hai chi tiết quyết định proxy có chạy được hay không:

- **Range**: trình duyệt gửi `Range: bytes=0-` và cần `206 Partial Content` để seek.
  Proxy phải chuyển tiếp `Range` lên và `Content-Range`/`Accept-Ranges` xuống.
- **Referer**: nhiều CDN kiểm tra `Referer` và trả 403 nếu thiếu. Proxy nhận
  `?referer=` và gắn lại header.
- **Manifest phải được viết lại.** Đây là lỗi im lặng nhất. Master playlist chứa
  đường dẫn tương đối:

  ```
  #EXT-X-STREAM-INF:BANDWIDTH=3500000,RESOLUTION=1920x1080
  3500kb/hls/index.m3u8
  ```

  Trình duyệt resolve dòng đó theo URL của **proxy** (`/api/proxy?...`), không
  theo URL của CDN — nên nó gọi `localhost:4600/api/3500kb/hls/index.m3u8` và ăn
  404. Proxy phải đọc playlist dạng text rồi thay **mọi** URI bằng URL proxy tuyệt
  đối, gồm cả URI nằm trong thuộc tính:

  ```
  #EXT-X-KEY:METHOD=AES-128,URI="key.bin"
  #EXT-X-MAP:URI="init.mp4"
  ```

  Bỏ sót `URI=` của `EXT-X-KEY` thì stream mã hoá phát được 3 giây rồi chết. Code
  nằm ở `rewriteManifest()` trong `server.js`; segment `.ts`/`.m4s` vẫn stream
  thẳng, không đụng vào.

Và một chi tiết bảo mật thật sự: **SSRF**. Một proxy nhận URL tuỳ ý có thể bị dụ
gọi `http://169.254.169.254/` (metadata cloud) hoặc `http://192.168.1.1/` (router nhà bạn).
`assertPublicUrl()` resolve DNS rồi chặn toàn bộ dải private/loopback/link-local.
Đây không phải "cẩn thận cho vui" — không có nó, tool này là một lỗ hổng.

### 5. Play

```js
if (kind === 'hls' && Hls.isSupported()) {
  const hls = new Hls();
  hls.loadSource(proxyUrl(url));
  hls.attachMedia(video);
}
```

`<video src="...m3u8">` chỉ chạy trên Safari. Chrome/Edge/Firefox cần `hls.js`,
vì chúng không có HLS native. File `.mp4` thì gán thẳng `video.src` là xong.

Một server chết không được giết cả trang: khi `hls.js` báo lỗi fatal ở
`manifestLoadError`/`levelLoadError`, player tự nhảy sang nguồn kế tiếp chưa thử.
Đo thật trên `thungphim.cv`: server VS1 trả `401 Unauthorized`, VS2 cùng phim trả
`200` — không có fallback thì người dùng chỉ thấy một ô đen.

---

## Chọn bản đẹp nhất — `lib/best.js` + `POST /api/best`

Một phim trên các site đó có 3–5 bản mirror. Chúng khác nhau ở độ phân giải, bitrate,
và ở chỗ **có bản trả 401 ngay từ manifest**. Nếu UI đưa danh sách đó cho người xem
thì người xem phải tự đoán — nên việc chọn bản nằm ở server.

`POST /api/best { url }` chạy `analyze(url, { deep: true })`, đưa `videos[]` vào
`chooseStreams()`, và trả về đúng một bản để phát:

```json
{
  "ok": true,
  "page": { "title": "...", "poster": "...", "description": "..." },
  "referer": "https://thungphim.cv/xem-phim/...",
  "best": { "url": "...", "kind": "hls", "quality": "720p", "lang": "vietsub", "blocked": false },
  "alternatives": [ ... ],
  "languages": [ ... ],
  "episodes": [ { "label": "Tập 1", "url": "...", "active": true } ]
}
```

Cách xếp hạng, theo thứ tự so sánh:

1. **`ok`** — bản không trả lời được xuống cuối, kể cả khi nó khai 4K.
2. **`height`** — đỉnh `RESOLUTION` trong các dòng `#EXT-X-STREAM-INF`.
3. **`bandwidth`** — cùng độ phân giải thì bản bitrate cao hơn thắng.
4. **loại** — `hls` → `dash` → `file` → `embed`.
5. **thứ tự gốc** — hoà thì giữ nguyên thứ tự adapter trả về.

HLS master được probe song song (`PROBE_LIMIT = 8`, timeout 6 s mỗi cái). Một
manifest là text vài KB, nên đo được thật chứ không phải đoán theo tên server.

**Embed phải probe header, không chỉ probe nội dung.** Một iframe gửi
`X-Frame-Options: SAMEORIGIN` render ra hình chữ nhật đen, và trang cha **không có
cách nào bắt lỗi đó** — `load` vẫn bắn, `onerror` không bắn. Nên `probeEmbed()` đọc
`X-Frame-Options` và `Content-Security-Policy: frame-ancestors`, đánh dấu
`blocked: true`, và UI đổi nút play thành "mở tab mới" thay vì treo spinner vô vọng.
Đo trên `thungphim.cv` với One Piece: `embed18.streamc.xyz` trả `403` +
`SAMEORIGIN`, `vidsrc.sh` trả `200` không chặn — nên `vidsrc.sh` thắng.

**`languages[]`** gom một bản tốt nhất cho mỗi track tiếng (Vietsub → Thuyết minh →
Lồng tiếng), để UI đổi bản mà không phải crawl lại. Chỉ có khi adapter trả về nhãn
tiếng; `thungphim.cv` đặt tên server (`VS1`, `LT2`) nên không có nhóm này, còn
`thungphim.homes` có `Vietsub`/`Lồng Tiếng`/`Thuyết Minh` nên có.

**Cache.** Cùng một phim được mở đi mở lại (đổi tập, đổi bản, F5) và origin throttle
rất mạnh — đo được từ 0.5 s lên 17 s khi gọi dồn. `crawlCached()` giữ kết quả
`analyze` trong 5 phút, tối đa 40 URL, xoá theo thứ tự vào trước.

---

## Giao diện — bốn màn, không có gì kỹ thuật

`web/` làm bốn việc: lướt danh mục, tìm, hiện poster, phát. Không có badge host,
không có tab server, không có URL, không có log. Người xem không cần biết phim
đến từ đâu.

- **Trang chủ** — chín kệ (`GET /api/home`): mới cập nhật, phim bộ, phim lẻ, hành
  động, kinh dị, tình cảm, hoạt hình, Hàn Quốc, Trung Quốc. Mỗi kệ 18 phim, cuộn
  ngang, nút "Xem tất cả" mở lưới đầy đủ.
- **Duyệt** — `GET /api/list?type=&genre=&region=&year=&page=`. Thanh tab ở đầu
  trang là preset của bộ lọc; bảng lọc có 50 thể loại, 142 quốc gia, 40 năm và
  ghép được với nhau (`?genre=hanh-dong&region=han-quoc&year=2024` → 33 phim).
  "Tải thêm" nối trang tiếp; client giữ một `Set` tiêu đề đã chuẩn hoá để không
  lặp thẻ giữa hai trang.
- **Tìm** — `GET /api/search?q=`, gõ không dấu vẫn ra.
- **Xem** — `POST /api/best`, phát bản đầu; nếu `hls.js` báo lỗi fatal thì tự nhảy
  sang `alternatives[]` chưa thử; hết chuỗi thì hiện poster kèm "Bấm để thử lại".

### Danh mục — `lib/catalog.js`

Ba site là ba nguồn của cùng một thư viện, nên tầng này làm ba việc: gọi, gộp,
khử trùng.

- **Gọi** — mỗi adapter tự dựng URL danh sách (`listUrl`) và tự đọc thẻ
  (`parseCards`). `catalog.js` không biết markup của ai.
- **Gộp** — `type=all` là hai kệ (phim lẻ + phim bộ) xen kẽ, không phải hai bản
  của một kệ.
- **Khử trùng** — theo tiêu đề đã bỏ dấu; bản trùng được nâng cấp chứ không bị
  vứt: poster dọc (`phimimg.com`) thắng poster ngang, link `thungphim.cv` thắng
  vì sang trang xem chỉ một bước.
- **Lọc** — mỗi adapter tự trả lời `supportsFilter({genre, region, year})` cho
  đúng tổ hợp được hỏi, và chỉ những adapter trả `true` mới được gọi. `cv` nhận
  cả ba; `500phim` có một route riêng cho thể loại, một route riêng cho quốc gia,
  **không** có route năm và **không** ghép được thể loại với quốc gia; `homes`
  không có bộ lọc. Vì vậy lọc `genre=hanh-dong` hỏi hai site, còn
  `genre=hanh-dong&year=2024` chỉ hỏi `cv`.
- **Còn trang sau?** — mỗi adapter đọc con số trang cuối trên pager của chính nó
  (`lastPage`) rồi tự kết luận; `catalog.js` chỉ cần một nguồn còn trang là còn.
  Không đoán theo "lưới trông đầy", không gọi thử trang kế để kiểm tra.
- **Cache** — danh sách 5 phút, bộ lọc 1 giờ, tối đa 400 khoá.

Tổng số chỉ hiện khi đúng: một nguồn (hoặc hai kệ của cùng một nguồn) thì cộng
được; nhiều site thì không, vì mỗi phim nằm ở cả ba.

Ba chi tiết nhỏ nhưng quyết định cảm giác "web thật":

- **Tiêu đề trên player, không phải dưới.** Ở khung 16:9 trên laptop, tiêu đề đặt
  dưới rơi khỏi màn hình đầu.
- **Mô tả phải gột tên site.** Synopsis của `thungphim.homes` viết "...miễn phí tại
  Thúng Phim"; `cleanDesc()` cắt cụm đó trước khi render.
- **Lỗi crawl vẫn giữ poster và tên phim** từ thẻ vừa bấm, kèm nút thử lại — mất
  20 giây chờ mà chỉ thấy ô đen là lỗi UX, không phải lỗi mạng.

Deep link: `/?url=<encodeURIComponent(...)>` mở thẳng một phim.

---

Đây là phần thực tế nhất của nghề. Thứ tự điều tra:

1. **Trang render bằng JS.** `curl` trang đó xem HTML thô có player không. Nếu không,
   nguồn được tạo sau khi JS chạy → cần headless browser (Playwright/Puppeteer) thay
   cho `fetch`.
2. **Nguồn nằm sau API riêng.** Mở DevTools → Network → lọc `m3u8`/`mp4`/`XHR`,
   bấm play, xem request nào trả về manifest. Đó là endpoint cần gọi, thường kèm
   token trong header hoặc query.
3. **Manifest bị mã hoá.** Nếu file `.m3u8` trả về chuỗi base64 hoặc JSON, giải mã
   rồi mới parse. Nếu nó dùng AES-128 thì key nằm trong `#EXT-X-KEY` — đọc được,
   nhưng đó là dấu hiệu nội dung có bảo vệ.
4. **DRM thật (Widevine/PlayReady/FairPlay).** Không có đường vòng ở tầng player.
   Dừng ở đây — không phải giới hạn kỹ thuật, mà là thiết kế của hệ thống.

## Ba host, ba cấu trúc khác hẳn

Cùng là "site phim", nhưng tầng đọc dữ liệu khác nhau hoàn toàn. Đây là kết quả đo thật:

| | `thungphim.cv` | `thungphim.homes` | `500phim.net` |
|---|---|---|---|
| nền | PHP tự viết | WordPress + theme `rophim-2` | Next.js App Router (RSC) |
| URL phim | `/phim/<slug>` | `/<slug>.html` | `/phim/<slug>` |
| URL xem | `/xem-phim/<slug>?tap=...&sv=...` | cùng URL với trang phim | `/xem-phim/<slug>.<episodeId>` |
| dữ liệu player | `<script id="rx-player-data">` chứa JSON | `window._movie = {...}` trong `<script>` | payload `self.__next_f.push([1,"…"])` |
| trường stream | `.m3u8`, `.embed` | `.episodes[].server_data[].link_m3u8` / `.link_embed` | `initialEpisode.link` (m3u8) hoặc `iframe#embed-player` |
| player | ArtPlayer + HLS tự viết | theme tự dựng | player riêng + hls.js |
| danh sách phim | `<a href="/phim/...">` + `h3.media-title` | `.sw-item[data-slug][data-title]…` | `.sw-cover` + object `movie` trong RSC |
| server | `a.rx-watch-ver`, `a.tph-server` | `episodes[].server_name` | `episodes[].server` (`500`, `c500`, `500SR`) |
| tập | `a.tph-ep` (`?tap=tap-01`) | `server_data[]` | `episodes[]`, mỗi tập một `id` riêng |
| quảng cáo | `tvc.url` — preroll mp4 | không thấy trong HTML | banner chèn trong playlist, giữ + che |
| CDN stream | `s4.phim1280.tv` | `a.kvp726.com` | `s3.phim1280.tv`, `s6.kkphimplayer6.com`, `a.kvp726.com` |
| tìm kiếm | `/api/?action=search_suggest&q=` | `/wp-admin/admin-ajax.php?action=rophim_search&keyword=` | `/tim-kiem?q=` (HTML) |
| hình dạng schema | phẳng, một stream mỗi trang | KKPhim/PhimAPI: mảng server → mảng tập | phẳng, object phim + mảng `episodes` |

Hệ quả cho tool:

- **cv** phải đọc một thẻ JSON, và phải biết `tvc` là quảng cáo — nếu không, regex
  generic sẽ trả về cả mp4 quảng cáo lẫn stream thật. Nó cũng có **hai layout**
  (`rx-*` cho phim lẻ, `tph-*` cho phim bộ), nên selector phải là hợp của cả hai.
- **homes** chỉ cần đọc một object JS là có **toàn bộ** server và tập trong một request.
  Regex generic chỉ thấy stream đầu tiên; adapter thấy hết.
- **500phim** không có `__NEXT_DATA__` và không có endpoint JSON: mọi thứ nằm
  trong flight stream của RSC. Trang thông tin có `episodes[]` nhưng **không** có
  link phát — link chỉ xuất hiện trên trang xem của từng tập, nên adapter phải
  nhảy thêm một hop. Một chi tiết đọc payload: dòng dài có dạng
  `T<độ-dài-hex>,<json>` và độ dài tính bằng **byte UTF-8**, không phải ký tự —
  cắt theo ký tự sẽ lệch đúng bằng số dấu tiếng Việt.

Đo trên cùng một máy, cùng một pipeline:

| đầu vào | adapter | kết quả |
|---|---|---|
| `cv/xem-phim/<phim-lẻ>` | `thungphim-cv` | 1 stream, 5 server, quảng cáo bị loại |
| `cv/xem-phim/<phim-bộ>?tap=tap-02` | `thungphim-cv` | 1 stream, 3 server, **24 tập** liệt kê |
| `cv/phim/<slug>` | `thungphim-cv` | tự tìm và mở trang xem, lấy được stream |
| `cv/` | `thungphim-cv` | **86 phim** trong danh sách |
| `homes/<slug>.html` | `thungphim-homes` | **3 nguồn** / 2 server |
| `homes/phim-le/` | `thungphim-homes` | **24 phim**, đủ poster/năm/chất lượng/thể loại |
| `500phim/phim/<slug>` | `500phim` | 1 stream 1080p, **202 tập**, 4 server, banner bị che |
| `500phim/xem-phim/<slug>.<id>` | `500phim` | đổi tập bằng một request, 202 tập liệt kê |
| `500phim/phim-le` | `500phim` | **32 phim**, đủ poster/năm/chất lượng/tập/ngôn ngữ |
| host lạ | `generic` | như cũ, không hồi quy |

---

## Kiến trúc adapter

`lib/adapters/index.js` giữ registry. `pickAdapter(url)` so hostname, trả adapter
đầu tiên khớp, không khớp thì trả `generic`. Không có `if (host === ...)` rải rác.

Một adapter là một object:

```js
export default {
  id: 'ten-adapter',
  hosts: ['example.com'],           // khớp chính xác hoặc subdomain
  base: 'https://example.com',
  perPage: 24,                      // dùng khi site không in tổng số

  // --- tìm kiếm (bỏ trống nếu site không có) ---
  searchUrl(query) { return `...`; },
  searchFormat: 'json' | 'html',     // mặc định json
  parseSearch(json) { return []; },  // hoặc parseSearchHtml(html, url)

  // --- danh mục ---
  listUrl({ type, genre, region, page }) { return `...`; },
  parseCards(html, url) {
    return { items: [...], total: null, lastPage: 12 };
  },
  supportsFilter({ genre, region, year }) { return true; },

  // --- một trang ---
  async parse(html, url, ctx) {
    // ctx: { deep, fetchPage, onStage }
    return {
      mode: 'detail' | 'list',
      page:    { title, description, poster, canonical },
      items:   [ { title, slug, url, poster, year, quality, episode, genres } ],
      episodes:[ { server, name, m3u8, embed } ],
      videos:  [ { url, kind: 'hls'|'file'|'embed', source, label } ],
      extras:  { ... },              // thông tin riêng của site
    };
  },
};
```

`parseCards` tự trả `lastPage` (số trang cuối in trên pager) khi site có phân
trang — `catalog.js` dùng nó để biết còn trang sau hay không. `supportsFilter`
trả lời cho **đúng tổ hợp** được hỏi, nên một adapter có thể nhận thể loại mà
không nhận năm, hoặc từ chối ghép hai bộ lọc mà site không có route.

`lib/analyze.js` là chỗ duy nhất ghép các mảnh: chọn adapter → fetch một lần →
gọi `parse` → dedupe video → trả JSON. Tầng HTTP không bao giờ chạm vào HTML.

Thêm host mới: tạo file, import vào `index.js`, xong. Không sửa `server.js`.

## Quy trình dựng một adapter (dùng lại được)

Bốn script chẩn đoán, chạy theo thứ tự:

```powershell
# 1. Trang này có gì? (marker, script, endpoint, iframe)
node scripts/probe.mjs https://example.com/

# 2. Link phim nằm ở đâu, tiền tố nào?
node scripts/links.mjs example.com

# 3. Trang xem mở stream bằng cách nào?
node scripts/player.mjs https://example.com/xem-phim/abc

# 4. Xem đúng đoạn markup quanh một dấu hiệu
node scripts/inspect.mjs https://example.com/ "data-slug" 800
```

`probe.mjs` lưu HTML vào `debug/<host>.html` để grep lại mà không fetch lần hai.
Đây cũng là cách tránh bị site chặn vì gọi quá nhiều.

**Bài học từ ba host này:** đừng đoán theo tên miền. `thungphim.cv` và
`thungphim.homes` nghe như cùng một hệ, nhưng một cái là PHP tự viết, một cái là
WordPress, schema dữ liệu khác nhau, selector khác nhau, và ngay trong `cv` còn hai
layout khác nhau cho phim lẻ và phim bộ. `500phim.net` thì không có HTML chứa dữ
liệu nào cả — mọi thứ nằm trong payload RSC. Luôn chạy `probe` trước khi viết
selector.

---

## Cấu trúc

```
phim-crawler/
├─ server.js               express: cổng vào, /api/login, /api/home, /api/list, /api/facets, /api/search, /api/best, /api/crawl, /api/proxy, /api/subs, static
├─ lib/
│  ├─ auth.js              key scrypt, session HMAC, rate-limit, audit
│  ├─ totp.js              RFC 6238, base32, không phụ thuộc
│  ├─ crawler.js           fetchPage(), extract() — generic 4-pass
│  ├─ resolve.js           resolveIframes(), normalizeEmbed()
│  ├─ analyze.js           chọn adapter → fetch → parse → chuẩn hoá
│  ├─ best.js              probe HLS/embed, xếp hạng, chọn bản đẹp nhất
│  ├─ ads.js               phát hiện + cắt block quảng cáo trong playlist HLS
│  ├─ search.js            fan-out tới endpoint tìm kiếm của từng site
│  ├─ catalog.js           kệ trang chủ, danh sách + lọc, gộp ba site, cache
│  ├─ subs/
│  │  ├─ proc.js           chạy tiến trình con, đọc stdout STAGE/PROGRESS/META
│  │  ├─ ocr.js            đọc chữ burn trong hình, gọi scripts/ocr.py
│  │  ├─ whisper.js        dò ffmpeg/ffprobe/python, lấy tiếng, chạy asr.py
│  │  ├─ jobs.js           hàng đợi một-job-một-lúc: đọc hình trước, nghe sau
│  │  ├─ store.js          subs/<sha1>.json, đọc/ghi/đếm
│  │  └─ vtt.js            parse .srt/.vtt → cue, xuất lại .srt/.vtt
│  └─ adapters/
│     ├─ index.js          registry, pickAdapter(), catalogAdapters(), filterAdapters()
│     ├─ util.js           sliceBalancedObject(), parseAssignedObject()
│     ├─ generic.js        fallback cho host lạ
│     ├─ thungphim-cv.js   JSON script tag, 2 layout, tvc bị loại
│     ├─ thungphim-homes.js window._movie, schema KKPhim
│     └─ fivehundred.js    RSC flight stream, episodes[].id → trang xem
├─ scripts/
│  ├─ auth.mjs             CLI: add / list / revoke / totp / audit
│  ├─ asr.py               faster-whisper: wav → cue, stdout PROGRESS/STAGE/DONE
│  ├─ ocr.py               easyocr: dải đáy khung → cue, tự dừng nếu không có chữ
│  ├─ subs-setup.mjs       cài ffmpeg + venv + faster-whisper + easyocr
│  ├─ test-subs-chain.mjs  thử nhanh chuỗi lấy tiếng + nghe trên một phim thật
│  ├─ check-gate.mjs       thử traversal vào auth/ sau khi đăng nhập
│  ├─ check-ads.mjs        xác nhận proxy đã cắt quảng cáo
│  ├─ adscan.mjs           quét mọi mirror của một phim, chấm điểm sạch
│  ├─ adblocks.mjs         soi một playlist đã lưu, in mọi discontinuity
│  ├─ ads-batch.mjs        chạy nhiều phim, so trước/sau khi cắt
│  ├─ ads.mjs              soi manifest, tìm dấu hiệu chèn quảng cáo
│  ├─ dump-m3u8.mjs        đổ playlist ra file, nhóm segment theo thư mục
│  ├─ probe.mjs            đo cấu trúc một trang
│  ├─ links.mjs            nhóm href, tìm tiền tố URL phim
│  ├─ player.mjs           mô tả cách trang xem mở stream
│  ├─ scan.mjs             listing + endpoint trong theme JS
│  ├─ inspect.mjs          in markup quanh một marker
│  ├─ deploy.mjs           token → project → env → vercel deploy --prod
│  ├─ vercel-scope.mjs     token thấy được team/project nào
│  ├─ check-live.mjs       bản đang chạy có adapter nào, kệ trang chủ ra sao
│  ├─ test-catalog3.mjs    /api/home + /api/list + /api/facets, đếm theo host
│  ├─ test-search-click.mjs tìm → bấm kết quả → /api/best
│  └─ test-merge.mjs       hai trang liên tiếp có trùng thẻ không
├─ auth/                   secret, keys.json, totp.json, audit.log (không phục vụ qua HTTP)
├─ debug/                  HTML đã lưu để soi lại (không fetch lần hai)
├─ web/
│  ├─ index.html           bốn màn: kệ phim, lưới duyệt, kết quả tìm, xem
│  ├─ app.js               kệ + lọc + tải thêm → /api/best → phát, đổi tập, đổi bản
│  ├─ login.html           cổng vào
│  ├─ login.js             một ô key, thêm ô 6 số khi bật 2FA
│  ├─ login.css
│  └─ style.css
└─ package.json
```

## Giới hạn đã cài trong code

| giới hạn | giá trị | ở đâu |
|---|---|---|
| kích thước trang | 8 MB | `crawler.js` |
| redirect | 5 hop | `crawler.js` |
| retry khi origin lỗi | 2 lần, 350/700 ms | `crawler.js` |
| timeout fetch | 20 s | `crawler.js` |
| độ sâu iframe | 2 | `resolve.js` |
| số lần fetch iframe | 4 | `resolve.js` |
| server cv mỗi lần deep | 4 | `thungphim-cv.js` |
| timeout mỗi nguồn tìm kiếm | 12 s | `search.js` |
| số nguồn được probe | 8 | `best.js` |
| timeout probe một nguồn | 6 s | `best.js` |
| cache crawl | 5 phút / 40 URL | `server.js` |
| block quảng cáo tối đa | 240 s / block, 8 block, 15% playlist | `ads.js` |
| session | 12 giờ | `auth.js` |
| pending token 2FA | 5 phút | `auth.js` |
| scrypt | N=32768, r=8, p=1 | `auth.js` |
| sai key | 5 lần → khoá 1 phút | `auth.js` |
| cửa sổ đếm sai | 15 phút / IP | `auth.js` |
| độ dài từ khoá | 120 ký tự | `server.js` |
| dải IP bị chặn | private/loopback/link-local | `server.js` |
| body JSON | 64 KB | `server.js` |

Mọi con số đều là hằng ở đầu file — sửa một chỗ, không phải grep.
