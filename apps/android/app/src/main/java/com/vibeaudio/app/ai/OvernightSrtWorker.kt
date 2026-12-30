package com.vibeaudio.app.ai

import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.content.pm.ServiceInfo
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.work.CoroutineWorker
import androidx.work.ForegroundInfo
import androidx.work.WorkerParameters
import com.vibeaudio.app.SafeUriResolver
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import java.util.Locale
import java.util.concurrent.atomic.AtomicInteger

/**
 * WorkManager overnight `.srt` pre-generator scheduled with `requiresCharging = true` & `requiresBatteryNotLow = true`.
 * Processes chapters in <=180s persisted chunks so WorkManager's 10-min limit never restarts from 0ms forever,
 * shares `LookaheadAsrWorker.asrMutex`, uses singleton WAL `RagIndexManager`, and cleans up under `NonCancellable`.
 */
class OvernightSrtWorker(
    appContext: Context,
    params: WorkerParameters
) : CoroutineWorker(appContext, params) {
    private fun createForegroundInfo(text: String): ForegroundInfo {
        val nm = applicationContext.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            nm.createNotificationChannel(
                NotificationChannel(CHANNEL_ID, "Offline Subtitles", NotificationManager.IMPORTANCE_LOW)
            )
        }
        val notif = NotificationCompat.Builder(applicationContext, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.stat_sys_download)
            .setContentTitle("VibeAudio · Offline Subtitles")
            .setContentText(text)
            .setOngoing(true)
            .setSilent(true)
            .build()
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ForegroundInfo(NOTIF_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
        } else {
            ForegroundInfo(NOTIF_ID, notif)
        }
    }

    override suspend fun doWork(): Result {
        val bookId = inputData.getString(KEY_BOOK_ID) ?: return Result.failure()
        val chapterIndex = inputData.getInt(KEY_CHAPTER_INDEX, 0)
        val fileUri = inputData.getString(KEY_FILE_URI) ?: return Result.failure()
        val modelId = inputData.getString(KEY_MODEL_ID) ?: "whisper-base-en-hi"
        val lang = inputData.getString(KEY_LANG) ?: "auto"
        val maxSec = inputData.getInt(KEY_MAX_SEC, 180).coerceIn(30, 1800)
        val startOffsetMs = inputData.getLong(KEY_START_OFFSET_MS, 0L).coerceAtLeast(0L)

        if (fileUri.lowercase(Locale.ROOT).startsWith("file://") &&
            SafeUriResolver.resolveAllowedLocalFile(applicationContext, fileUri) == null
        ) {
            return Result.failure()
        }
        val downloader = ModelPackDownloader(applicationContext)
        if (!downloader.isPackReady(modelId)) return Result.failure()

        val prefs = applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val offsetKey = "offset_${bookId}_${chapterIndex}_${modelId}_${lang}"
        var offsetMs = prefs.getLong(offsetKey, 0L).coerceAtLeast(0L)
        val targetEndMs = maxSec * 1000L
        if (offsetMs >= targetEndMs) {
            prefs.edit().remove(offsetKey).apply()
            return Result.success()
        }

        // Promote long ASR batches on Android 14/15; degrade gracefully if restricted
        runCatching { setForeground(createForegroundInfo("Generating offline transcript…")) }

        val ragIndex = RagIndexManager.getInstance(applicationContext)
        val worker = LookaheadAsrWorker(applicationContext, downloader, ragIndex)
        val budgetEndNanos = System.nanoTime() + 7L * 60L * 1_000_000_000L

        try {
            while (!isStopped && offsetMs < targetEndMs && System.nanoTime() < budgetEndNanos) {
                val chunkSec = ((targetEndMs - offsetMs + 999L) / 1000L).toInt().coerceIn(1, 180)
                val done = CompletableDeferred<String>()
                val cueCount = AtomicInteger(0)
                worker.start(
                    bookId = bookId,
                    chapterIndex = chapterIndex,
                    fileUri = fileUri,
                    modelId = modelId,
                    lang = lang,
                    startMs = offsetMs,
                    lookaheadSec = chunkSec,
                    keepRecognizerLoaded = true,
                    chapterOffsetMs = startOffsetMs,
                    onCue = { _, _, _, _ -> cueCount.incrementAndGet() },
                    onStatus = { status, _ ->
                        if (status == "done" || status == "error" || status == "paused" || status == "cancelled") {
                            done.complete(status)
                        }
                    }
                )
                val status = withTimeoutOrNull(chunkSec * 2500L + 60_000L) { done.await() } ?: "timeout"
                when (status) {
                    "done" -> {
                        offsetMs += chunkSec * 1000L
                        prefs.edit().putLong(offsetKey, offsetMs).apply()
                    }
                    "paused", "cancelled", "timeout" -> return Result.retry()
                    else -> return Result.failure()
                }
            }
            return if (offsetMs >= targetEndMs) {
                prefs.edit().remove(offsetKey).apply()
                Result.success()
            } else {
                Result.retry()
            }
        } finally {
            withContext(NonCancellable) {
                worker.releaseAndWait()
            }
        }
    }

    companion object {
        private const val PREFS_NAME = "vibeaudio_overnight_srt"
        private const val CHANNEL_ID = "vibeaudio_overnight_srt"
        private const val NOTIF_ID = 4207
        const val KEY_BOOK_ID = "bookId"
        const val KEY_CHAPTER_INDEX = "chapterIndex"
        const val KEY_FILE_URI = "fileUri"
        const val KEY_MODEL_ID = "modelId"
        const val KEY_LANG = "lang"
        const val KEY_MAX_SEC = "maxSec"
        const val KEY_START_OFFSET_MS = "startOffsetMs"
    }
}
