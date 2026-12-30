package com.vibeaudio.app.widget

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RectF
import android.net.Uri
import android.util.LruCache
import android.view.View
import android.widget.RemoteViews
import androidx.core.content.ContextCompat
import com.vibeaudio.app.MainActivity
import com.vibeaudio.app.R
import com.vibeaudio.app.SafeUriResolver
import com.vibeaudio.app.VibeServiceActions
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors

/**
 * Widget updater with LruCache downscaled cover thumbnails, cached progress arc bitmaps,
 * off-main decoding via `goAsync()`, and `SafeUriResolver` confinement for `file://` covers.
 */
object VibeWidgetUpdater {
    private const val PREFS = "vibeaudio_widget_prefs"
    const val ACTION_WIDGET = "com.vibeaudio.app.INTERNAL_WIDGET_ACTION"
    const val EXTRA_CMD = "cmd"
    private const val TARGET_THUMB_PX = 144

    internal val worker = Executors.newSingleThreadExecutor { r ->
        Thread(r, "vibeaudio-widget").apply { isDaemon = true }
    }
    private val coverFetcher = Executors.newSingleThreadExecutor { r ->
        Thread(r, "vibeaudio-widget-cover").apply { isDaemon = true }
    }
    private val inFlightCovers = ConcurrentHashMap.newKeySet<String>()
    private const val MAX_COVER_BYTES = 2 * 1024 * 1024
    private val thumbCache = LruCache<String, Bitmap>(4)
    private val arcCache = LruCache<Int, Bitmap>(16)
    @Volatile private var lastHash: Int = 0

    fun saveAndRefresh(
        context: Context,
        title: String,
        author: String,
        chapterName: String,
        coverUrl: String,
        isPlaying: Boolean,
        progressRatio: Float,
        remainingText: String
    ) {
        val progress = (progressRatio * 100f).toInt().coerceIn(0, 100)
        val hash = listOf(title, author, chapterName, coverUrl, isPlaying, progress, remainingText).hashCode()
        if (hash == lastHash) return
        lastHash = hash

        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .putString("title", title)
            .putString("author", author)
            .putString("chapter", chapterName)
            .putString("cover", coverUrl)
            .putBoolean("playing", isPlaying)
            .putInt("progress", progress)
            .putString("remaining", remainingText)
            .apply()
        worker.execute { refreshAll(context.applicationContext) }
    }

    fun refreshAll(context: Context) {
        val manager = AppWidgetManager.getInstance(context)
        val compactIds = manager.getAppWidgetIds(ComponentName(context, VibeAudioWidgetCompact::class.java))
        val wideIds = manager.getAppWidgetIds(ComponentName(context, VibeAudioWidgetWide::class.java))
        val microIds = manager.getAppWidgetIds(ComponentName(context, VibeAudioWidgetMicro::class.java))
        if (compactIds.isNotEmpty()) updateCompact(context, manager, compactIds)
        if (wideIds.isNotEmpty()) updateWide(context, manager, wideIds)
        if (microIds.isNotEmpty()) updateMicro(context, manager, microIds)
    }

    private fun drawProgressArcBitmap(progressPct: Int): Bitmap {
        val clamped = progressPct.coerceIn(0, 100)
        arcCache.get(clamped)?.let { return it }
        val size = 192
        val stroke = 14f
        val bmp = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bmp)
        val pad = stroke / 2f + 8f
        val oval = RectF(pad, pad, size - pad, size - pad)

        val trackPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.STROKE
            strokeWidth = stroke
            color = Color.argb(65, 245, 239, 230)
            strokeCap = Paint.Cap.ROUND
        }
        val arcPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.STROKE
            strokeWidth = stroke
            color = Color.parseColor("#E89B54")
            strokeCap = Paint.Cap.ROUND
        }
        canvas.drawOval(oval, trackPaint)
        val sweep = (clamped / 100f) * 360f
        if (sweep > 0f) canvas.drawArc(oval, -90f, sweep, false, arcPaint)
        arcCache.put(clamped, bmp)
        return bmp
    }

    fun updateMicro(context: Context, manager: AppWidgetManager, ids: IntArray) {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val playing = prefs.getBoolean("playing", false)
        val progress = prefs.getInt("progress", 0)
        val arcBmp = drawProgressArcBitmap(progress)

        for (id in ids) {
            val rv = RemoteViews(context.packageName, R.layout.widget_micro)
            rv.setImageViewBitmap(R.id.widget_arc, arcBmp)
            rv.setImageViewResource(
                R.id.widget_play_btn,
                if (playing) android.R.drawable.ic_media_pause else android.R.drawable.ic_media_play
            )
            rv.setOnClickPendingIntent(R.id.widget_root, openAppIntent(context))
            rv.setOnClickPendingIntent(R.id.widget_play_btn, actionPendingIntent(context, "playPause", 5))
            manager.updateAppWidget(id, rv)
        }
    }

    private fun coverCacheFile(context: Context, coverUrl: String): File {
        val hash = MessageDigest.getInstance("SHA-256")
            .digest(coverUrl.toByteArray(Charsets.UTF_8))
            .take(12)
            .joinToString("") { "%02x".format(it) }
        val dir = File(context.cacheDir, "widget_covers").apply { mkdirs() }
        return File(dir, "$hash.img")
    }

    private fun pruneWidgetCovers(dir: File) {
        val files = dir.listFiles()?.filter { it.isFile && !it.name.endsWith(".tmp") }
            ?.sortedByDescending { it.lastModified() } ?: return
        files.drop(20).forEach { runCatching { it.delete() } }
    }

    private fun isPublicHttpsCoverUrl(raw: String): Boolean {
        return try {
            val u = URL(raw)
            if (!u.protocol.equals("https", ignoreCase = true)) return false
            val host = u.host.trim()
            if (host.isEmpty() || host.equals("localhost", ignoreCase = true)) return false
            val addrs = java.net.InetAddress.getAllByName(host)
            addrs.isNotEmpty() && addrs.none { addr ->
                addr.isAnyLocalAddress || addr.isLoopbackAddress || addr.isSiteLocalAddress ||
                    addr.isLinkLocalAddress || addr.isMulticastAddress
            }
        } catch (_: Throwable) {
            false
        }
    }

    private fun scheduleCoverFetch(context: Context, coverUrl: String, dest: File) {
        if (!inFlightCovers.add(coverUrl)) return
        val appCtx = context.applicationContext
        coverFetcher.execute {
            val tmp = File(dest.parentFile, "${dest.name}.tmp")
            var conn: HttpURLConnection? = null
            try {
                if (!isPublicHttpsCoverUrl(coverUrl)) return@execute
                pruneWidgetCovers(dest.parentFile ?: return@execute)
                conn = (URL(coverUrl).openConnection() as HttpURLConnection).apply {
                    connectTimeout = 4000
                    readTimeout = 5000
                    instanceFollowRedirects = false
                }
                if (conn.responseCode in 200..299) {
                    val ct = conn.contentType?.lowercase().orEmpty()
                    if (ct.isEmpty() || ct.startsWith("image/")) {
                        var total = 0
                        conn.inputStream.use { input ->
                            tmp.outputStream().use { out ->
                                val buf = ByteArray(16 * 1024)
                                while (true) {
                                    val n = input.read(buf)
                                    if (n <= 0) break
                                    total += n
                                    if (total > MAX_COVER_BYTES) return@execute
                                    out.write(buf, 0, n)
                                }
                                out.flush()
                            }
                        }
                        if (total > 0) {
                            if (!tmp.renameTo(dest)) {
                                tmp.copyTo(dest, overwrite = true)
                                tmp.delete()
                            }
                            lastHash = 0
                            worker.execute { refreshAll(appCtx) }
                        }
                    }
                }
            } catch (_: Throwable) {
            } finally {
                tmp.delete()
                conn?.disconnect()
                inFlightCovers.remove(coverUrl)
            }
        }
    }

    private fun decodeCoverThumb(context: Context, coverStr: String): Bitmap? {
        if (coverStr.isBlank()) return null
        thumbCache.get(coverStr)?.let { return it }
        val uri: Uri = when {
            coverStr.startsWith("https://") -> {
                val cached = coverCacheFile(context, coverStr)
                if (cached.exists() && cached.length() > 0L) {
                    Uri.fromFile(cached)
                } else {
                    scheduleCoverFetch(context, coverStr, cached)
                    return null
                }
            }
            coverStr.startsWith("file://") -> {
                val safeFile = SafeUriResolver.resolveAllowedCoverFile(context, coverStr) ?: return null
                Uri.fromFile(safeFile)
            }
            coverStr.startsWith("content://") -> {
                val parsed = Uri.parse(coverStr)
                if (!SafeUriResolver.isUnderPersistedSafTree(context, parsed, requireWrite = false)) return null
                parsed
            }
            else -> return null
        }
        return try {
            val boundsOpts = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            context.contentResolver.openInputStream(uri)?.use { stream ->
                BitmapFactory.decodeStream(stream, null, boundsOpts)
            }
            if (boundsOpts.outWidth <= 0 || boundsOpts.outHeight <= 0) return null
            var sample = 1
            while (boundsOpts.outWidth / sample > TARGET_THUMB_PX * 2 || boundsOpts.outHeight / sample > TARGET_THUMB_PX * 2) {
                sample *= 2
            }
            val decodeOpts = BitmapFactory.Options().apply { inSampleSize = sample }
            val bmp = context.contentResolver.openInputStream(uri)?.use { stream ->
                BitmapFactory.decodeStream(stream, null, decodeOpts)
            }
            if (bmp != null) thumbCache.put(coverStr, bmp)
            bmp
        } catch (_: Throwable) {
            null
        }
    }

    private fun actionPendingIntent(context: Context, cmd: String, reqCode: Int): PendingIntent {
        // Explicit internal non-exported receiver prevents third-party apps from spoofing clicks
        val intent = Intent(context, VibeWidgetActionReceiver::class.java).apply {
            action = ACTION_WIDGET
            putExtra(EXTRA_CMD, cmd)
        }
        return PendingIntent.getBroadcast(
            context,
            reqCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
    }

    private fun openAppIntent(context: Context): PendingIntent {
        val intent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        return PendingIntent.getActivity(
            context,
            100,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
    }

    fun updateCompact(context: Context, manager: AppWidgetManager, ids: IntArray) {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val title = prefs.getString("title", context.getString(R.string.widget_default_title)) ?: context.getString(R.string.widget_default_title)
        val remaining = prefs.getString("remaining", "") ?: ""
        val chapter = prefs.getString("chapter", context.getString(R.string.widget_tap_to_listen)) ?: context.getString(R.string.widget_tap_to_listen)
        val coverStr = prefs.getString("cover", "") ?: ""
        val playing = prefs.getBoolean("playing", false)
        val coverBmp = decodeCoverThumb(context, coverStr)

        for (id in ids) {
            val rv = RemoteViews(context.packageName, R.layout.widget_compact)
            rv.setTextViewText(R.id.widget_title, title)
            rv.setTextViewText(R.id.widget_subtitle, if (remaining.isNotBlank()) remaining else chapter)
            if (coverBmp != null) {
                rv.setImageViewBitmap(R.id.widget_cover, coverBmp)
                rv.setViewVisibility(R.id.widget_cover, View.VISIBLE)
            } else {
                rv.setViewVisibility(R.id.widget_cover, View.GONE)
            }
            rv.setImageViewResource(
                R.id.widget_play_btn,
                if (playing) android.R.drawable.ic_media_pause else android.R.drawable.ic_media_play
            )
            rv.setOnClickPendingIntent(R.id.widget_root, openAppIntent(context))
            rv.setOnClickPendingIntent(R.id.widget_play_btn, actionPendingIntent(context, "playPause", 1))
            manager.updateAppWidget(id, rv)
        }
    }

    fun updateWide(context: Context, manager: AppWidgetManager, ids: IntArray) {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val title = prefs.getString("title", context.getString(R.string.widget_default_title)) ?: context.getString(R.string.widget_default_title)
        val author = prefs.getString("author", "") ?: ""
        val chapter = prefs.getString("chapter", context.getString(R.string.widget_ready_to_play)) ?: context.getString(R.string.widget_ready_to_play)
        val remaining = prefs.getString("remaining", "") ?: ""
        val coverStr = prefs.getString("cover", "") ?: ""
        val playing = prefs.getBoolean("playing", false)
        val progress = prefs.getInt("progress", 0)
        val coverBmp = decodeCoverThumb(context, coverStr)

        for (id in ids) {
            val rv = RemoteViews(context.packageName, R.layout.widget_wide)
            rv.setTextViewText(R.id.widget_title, title)
            rv.setTextViewText(R.id.widget_subtitle, if (author.isNotBlank()) "$author · $chapter" else chapter)
            rv.setTextViewText(R.id.widget_time_left, remaining)
            rv.setViewVisibility(R.id.widget_time_left, if (remaining.isNotBlank()) View.VISIBLE else View.GONE)
            if (coverBmp != null) {
                rv.setImageViewBitmap(R.id.widget_cover, coverBmp)
                rv.setViewVisibility(R.id.widget_cover, View.VISIBLE)
            } else {
                rv.setViewVisibility(R.id.widget_cover, View.GONE)
            }
            rv.setProgressBar(R.id.widget_progress, 100, progress, false)
            rv.setImageViewResource(
                R.id.widget_play_btn,
                if (playing) android.R.drawable.ic_media_pause else android.R.drawable.ic_media_play
            )
            rv.setOnClickPendingIntent(R.id.widget_root, openAppIntent(context))
            rv.setOnClickPendingIntent(R.id.widget_rew_btn, actionPendingIntent(context, "seekBack", 2))
            rv.setOnClickPendingIntent(R.id.widget_play_btn, actionPendingIntent(context, "playPause", 3))
            rv.setOnClickPendingIntent(R.id.widget_fwd_btn, actionPendingIntent(context, "seekForward", 4))
            manager.updateAppWidget(id, rv)
        }
    }
}

class VibeWidgetActionReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != VibeWidgetUpdater.ACTION_WIDGET) return
        val cmd = intent.getStringExtra(VibeWidgetUpdater.EXTRA_CMD) ?: return
        val action = when (cmd) {
            "playPause" -> VibeServiceActions.ACTION_PLAY_PAUSE
            "seekBack" -> VibeServiceActions.ACTION_REW_SMALL
            "seekForward" -> VibeServiceActions.ACTION_FWD_SMALL
            else -> return
        }
        val prefs = context.getSharedPreferences("vibeaudio_auto_library", Context.MODE_PRIVATE)
        val internalSecret = prefs.getString("internal_widget_secret", "").orEmpty().ifEmpty {
            val bytes = ByteArray(16)
            java.security.SecureRandom().nextBytes(bytes)
            val generated = bytes.joinToString("") { "%02x".format(it) }
            prefs.edit().putString("internal_widget_secret", generated).apply()
            generated
        }
        val svcIntent = Intent(context, Class.forName("com.vibeaudio.app.Media3AudioService")).apply {
            this.action = action
            putExtra("token", internalSecret)
        }
        try {
            ContextCompat.startForegroundService(context, svcIntent)
        } catch (_: Throwable) {
            try { context.startService(svcIntent) } catch (_: Throwable) {}
        }
    }
}

class VibeAudioWidgetCompact : AppWidgetProvider() {
    override fun onUpdate(context: Context, manager: AppWidgetManager, appWidgetIds: IntArray) {
        val pending = goAsync()
        val appCtx = context.applicationContext
        VibeWidgetUpdater.worker.execute {
            try { VibeWidgetUpdater.updateCompact(appCtx, manager, appWidgetIds) } finally { pending.finish() }
        }
    }
}

class VibeAudioWidgetWide : AppWidgetProvider() {
    override fun onUpdate(context: Context, manager: AppWidgetManager, appWidgetIds: IntArray) {
        val pending = goAsync()
        val appCtx = context.applicationContext
        VibeWidgetUpdater.worker.execute {
            try { VibeWidgetUpdater.updateWide(appCtx, manager, appWidgetIds) } finally { pending.finish() }
        }
    }
}

class VibeAudioWidgetMicro : AppWidgetProvider() {
    override fun onUpdate(context: Context, manager: AppWidgetManager, appWidgetIds: IntArray) {
        val pending = goAsync()
        val appCtx = context.applicationContext
        VibeWidgetUpdater.worker.execute {
            try { VibeWidgetUpdater.updateMicro(appCtx, manager, appWidgetIds) } finally { pending.finish() }
        }
    }
}
