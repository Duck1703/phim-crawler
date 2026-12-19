package tech.duckaito.phim

import android.app.Application
import android.graphics.Bitmap
import coil.ImageLoader
import coil.ImageLoaderFactory
import coil.disk.DiskCache
import coil.memory.MemoryCache
import coil.request.CachePolicy
import okhttp3.OkHttpClient
import java.util.concurrent.TimeUnit

/**
 * Ảnh poster nằm ở CDN ngoài nên tải lại mỗi lần cuộn kệ là rất chậm. Một
 * ImageLoader riêng cho cả app: cache RAM + cache đĩa lớn, decode RGB_565 cho
 * nhanh và nhẹ, fade nhẹ khi ảnh hiện ra.
 */
class PhimApp : Application(), ImageLoaderFactory {
    override fun newImageLoader(): ImageLoader {
        val http = OkHttpClient.Builder()
            .connectTimeout(15, TimeUnit.SECONDS)
            .readTimeout(30, TimeUnit.SECONDS)
            .build()

        return ImageLoader.Builder(this)
            .okHttpClient(http)
            .memoryCache {
                MemoryCache.Builder(this)
                    .maxSizePercent(0.25)
                    .build()
            }
            .diskCache {
                DiskCache.Builder()
                    .directory(cacheDir.resolve("images"))
                    .maxSizeBytes(192L * 1024 * 1024)
                    .build()
            }
            .memoryCachePolicy(CachePolicy.ENABLED)
            .diskCachePolicy(CachePolicy.ENABLED)
            .networkCachePolicy(CachePolicy.ENABLED)
            .respectCacheHeaders(false)
            .bitmapConfig(Bitmap.Config.RGB_565)
            .crossfade(180)
            .build()
    }
}
