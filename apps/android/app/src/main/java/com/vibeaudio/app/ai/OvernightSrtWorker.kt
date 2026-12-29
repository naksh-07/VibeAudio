package com.vibeaudio.app.ai

import android.content.Context
import androidx.work.CoroutineWorker
import androidx.work.WorkerParameters
import kotlinx.coroutines.CompletableDeferred

/**
 * WorkManager overnight `.srt` pre-generator scheduled with `requiresCharging = true` & `requiresBatteryNotLow = true`.
 * Processes a full chapter using cached `sherpa-onnx` INT8 model + Silero VAD -> permanent `.srt` cache + FTS5 RAG index.
 */
class OvernightSrtWorker(
    appContext: Context,
    params: WorkerParameters
) : CoroutineWorker(appContext, params) {
    override suspend fun doWork(): Result {
        val bookId = inputData.getString(KEY_BOOK_ID) ?: return Result.failure()
        val chapterIndex = inputData.getInt(KEY_CHAPTER_INDEX, 0)
        val fileUri = inputData.getString(KEY_FILE_URI) ?: return Result.failure()
        val modelId = inputData.getString(KEY_MODEL_ID) ?: "whisper-base-en-hi"
        val lang = inputData.getString(KEY_LANG) ?: "auto"
        val maxSec = inputData.getInt(KEY_MAX_SEC, 180).coerceIn(30, 1800)

        val downloader = ModelPackDownloader(applicationContext)
        if (!downloader.isPackReady(modelId)) return Result.failure()
        val ragIndex = RagIndexManager(applicationContext)
        val worker = LookaheadAsrWorker(applicationContext, downloader, ragIndex)
        val done = CompletableDeferred<Boolean>()

        try {
            worker.start(
                bookId = bookId,
                chapterIndex = chapterIndex,
                fileUri = fileUri,
                modelId = modelId,
                lang = lang,
                startMs = 0L,
                lookaheadSec = maxSec,
                onCue = { _, _, _, _ -> },
                onStatus = { status, _ ->
                    if (status == "done") done.complete(true)
                    else if (status == "error" || status == "paused") done.complete(false)
                }
            )
            val ok = done.await()
            return if (ok) Result.success() else Result.retry()
        } finally {
            worker.release()
        }
    }

    companion object {
        const val KEY_BOOK_ID = "bookId"
        const val KEY_CHAPTER_INDEX = "chapterIndex"
        const val KEY_FILE_URI = "fileUri"
        const val KEY_MODEL_ID = "modelId"
        const val KEY_LANG = "lang"
        const val KEY_MAX_SEC = "maxSec"
    }
}
