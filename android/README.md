# 500phim Android

Kotlin + Jetpack Compose + Media3 (ExoPlayer). Một bộ giao diện chạy được trên
điện thoại và Android TV (D-pad focus, không cần Leanback).

## Yêu cầu máy build

- JDK 17+ (Android Studio JBR 21 dùng tốt)
- Android SDK, platform 35, build-tools 35
- `local.properties` trỏ tới SDK:

```properties
sdk.dir=D:\\AndroidSdk
```

## Build

```powershell
$env:JAVA_HOME = 'C:\Program Files\Android\Android Studio1\jbr'
$env:ANDROID_HOME = 'D:\AndroidSdk'
cd android
.\gradlew.bat assembleRelease
```

APK release (R8 minify + shrink resources, đã ký bằng khoá debug để cài trực tiếp):
`android/app/build/outputs/apk/release/app-release.apk`.

Bản `assembleDebug` (`app/build/outputs/apk/debug/app-debug.apk`) chậm hơn rõ rệt
do thiếu R8/tối ưu — chỉ dùng khi cần debug. Khi phát hành thật, tạo keystore riêng
và thay `signingConfig` trong `android/app/build.gradle.kts`.

## Cài lên điện thoại / TV

```powershell
adb install -r android\app\build\outputs\apk\release\app-release.apk
```

App **không có màn hình nhập key**: server mặc định là **https://phim.duckaito.tech**
và key đã nhúng sẵn trong APK (`APP_KEY` trong `android/app/build.gradle.kts`).
Lần đầu mở app tự đăng nhập rồi lưu phiên; nếu phiên hết hạn app tự đăng nhập lại.
Nếu lỗi mạng, màn hình chỉ hiện nút **Thử lại**.

Muốn đổi key: sửa `APP_KEY` trong `android/app/build.gradle.kts` rồi build lại APK.

Khi phát triển với server local: cắm cáp USB rồi chạy

```powershell
adb reverse tcp:4600 tcp:4600
```

và mở app kèm `--es server "http://127.0.0.1:4600"` (không cần ô nhập server trên UI):

```powershell
adb shell am start -n tech.duckaito.phim/.MainActivity `
  --es server "http://127.0.0.1:4600"
```

`--es key "..."` là tuỳ chọn để ghi đè key nhúng khi cần test.

### Điều khiển bằng remote trên TV

- Trang chủ: focus nằm ở hàng chip thể loại (Mới cập nhật, Phim bộ…). `Lên` tới
  hero phim nổi bật (**Phát ngay** / **Chi tiết**), `Xuống` vào kệ phim, `Trái/Phải`
  chọn phim, `OK` mở chi tiết; nút `Tìm` ở góc phải trên.
- Chi tiết: focus tự vào nút **Phát phim**; `Xuống` để tới hàng tập. Phim chỉ có
  nguồn nhúng (embed) thì không có nút phát, chỉ hiện thông báo (focus vào tập đầu
  nếu có nhiều tập).
- Đang phát: toàn màn hình, không có tiêu đề/nút nào đè lên phim. Chạm màn hình /
  bấm `OK` mới hiện nút **Back** + thanh điều khiển (pause, tua) rồi tự ẩn sau 3 giây;
  bấm `Back` trên remote hoặc nút Back trên màn hình để thoát player.

## Cấu trúc

```
app/src/main/java/tech/duckaito/phim/
├─ PhimApp.kt             Application + Coil ImageLoader (RAM + đĩa)
├─ MainActivity.kt        điều hướng bằng stack, không dùng Navigation
├─ data/Api.kt            OkHttp + cookie phiên, cache JSON, model của server
└─ ui/
   ├─ Theme.kt            bảng màu, typography tối + vàng
   ├─ BootScreen.kt       màn hình chờ / thử lại khi tự đăng nhập
   ├─ HomeScreen.kt       hero phim nổi bật, kệ phim, chip thể loại, tìm kiếm
   ├─ BrowseScreen.kt     lưới phim + tải thêm
   ├─ SearchScreen.kt     kết quả tìm
   ├─ DetailScreen.kt     backdrop mờ, chọn tập / bản, nút phát
   ├─ PlayerScreen.kt     Media3, HLS qua /api/proxy
   └─ Components.kt       poster card, pill, button, skeleton, top bar
```

## Hiệu năng

- **Server**: `/api/home`, `/api/list`, `/api/facets` cache stale-while-revalidate
  (TTL 15 phút, trả bản cũ ngay rồi làm mới nền); `/api/best` cache 10 phút (kể cả
  kết quả dò CDN); server tự làm ấm cache home/facets khi khởi động và mỗi 10 phút.
- **App**: `/api/home` cache RAM 2 phút + ghi đĩa `filesDir/home.json` để mở lại app
  hiện ngay lập tức; `/api/list` và `/api/search` cache RAM; `/api/best` cache RAM
  10 phút. Toàn bộ parse JSON chạy trên `Dispatchers.IO`, không trên main thread.
- **Ảnh**: `PhimApp` cấu hình Coil memory cache 25% RAM + disk cache 192 MB, decode
  `RGB_565`, crossfade 180 ms; ảnh tải một lần rồi dùng lại khi cuộn kệ / quay lại.
- **UI**: skeleton shimmer khi tải thay vì màn hình trống; poster card có focus
  scale + viền vàng cho TV; nút/back có focus ring rõ ràng.

## Ghi chú kỹ thuật

- Mọi request đi qua server (không gọi thẳng CDN): manifest, segment, referer,
  cắt quảng cáo đều do `server.js` xử lý.
- HLS được tạo bằng `HlsMediaSource` thủ công vì URL proxy không có đuôi
  `.m3u8`, `DefaultMediaSourceFactory` không tự nhận ra.
- Cookie phiên lưu trong SharedPreferences bằng `commit()` (dùng `apply()` thì
  tiến trình bị kill giữa chừng — vd. `adb install -r` — sẽ mất cookie), dùng chung
  cho cả API và player.
- `/api/best` tốn vài giây vì server dò CDN, nên app cache kết quả theo URL trong RAM
  (tối đa 24 mục) để quay lại tập cũ không phải chờ lại.
- Một số ít phim (vd. Tân Liêu Trai) chỉ có nguồn `kind: "embed"` — trang HTML
  nhúng của trang gốc, không phải file media. ExoPlayer không phát được nên
  DetailScreen hiện thông báo và nút **Mở trong trình duyệt** (trên TV chỉ hiện
  thông báo vì không có trình duyệt); giống cách web mở tab mới.
- Điện thoại: player xoay ngang + ẩn thanh hệ thống; khi thoát phải đặt lại
  `SCREEN_ORIENTATION_PORTRAIT`, không trả `UNSPECIFIED` — máy nằm phẳng thì cảm biến
  không xác định hướng và Android giữ nguyên màn hình ngang. TV không đổi orientation.
- Phụ đề: chưa hiển thị trong bản này (server đã có API, sẽ nối sau).
