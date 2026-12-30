package com.vibeaudio.app

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.ActivityInfo
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.view.WindowManager
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.PlaybackParameters
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.session.MediaController
import androidx.media3.session.SessionToken
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.google.common.util.concurrent.ListenableFuture
import com.vibeaudio.app.widget.VibeWidgetUpdater
import org.json.JSONArray
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.atomic.AtomicInteger

@UnstableApi
@CapacitorPlugin(name = "Media3Audio")
class Media3AudioPlugin : Plugin() {
    private val mainHandler = Handler(Looper.getMainLooper())
    private var controllerFuture: ListenableFuture<MediaController>? = null
    private var controller: MediaController? = null
    private var orientationDetector: OrientationGestureDetector? = null
    private var currentOffsetMs: Long = 0L
    private var currentTrackDurationMs: Long = 0L
    private var currentChapterIndex: Int = 0
    private var progressTickRunnable: Runnable? = null
    private var isResumed: Boolean = true
    private val loadRequestSeq = AtomicInteger(0)
    private var pendingLoadRunnable: Runnable? = null
    private var pendingLoadCall: PluginCall? = null
    private var pendingEffects: (() -> Unit)? = null
    private var currentErrorMsg: String? = null

    private val serviceListener = object : Media3AudioService.ServiceEventListener {
        override fun onStateChanged() {
            mainHandler.post { emitPlaybackState() }
        }

        override fun onPlaybackReady() {
            currentErrorMsg = null
            pendingEffects?.let { fn ->
                pendingEffects = null
                mainHandler.post { fn() }
            }
        }

        override fun onChapterEnded() {
            mainHandler.post { notifyListeners("chapterEnded", JSObject()) }
        }

        override fun onRemoteAction(cmd: String) {
            mainHandler.post { notifyListeners("remoteCommand", JSObject().put("command", cmd)) }
        }

        override fun onHistoryEvent(entry: Media3AudioService.HistoryRecord) {
            val iso = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US).apply {
                timeZone = java.util.TimeZone.getTimeZone("UTC")
            }.format(Date(entry.timestamp))
            mainHandler.post {
                notifyListeners("historyEvent", JSObject().apply {
                    put("bookId", entry.bookId)
                    put("chapterIndex", entry.chapterIndex)
                    put("positionMs", entry.positionMs)
                    put("reason", entry.reason)
                    put("timestamp", iso)
                })
            }
        }

        override fun onAutoRewindApplied(rewindMs: Long, pauseGapMs: Long) {
            mainHandler.post {
                notifyListeners("autoRewindApplied", JSObject().apply {
                    put("rewindMs", rewindMs)
                    put("pauseGapMs", pauseGapMs)
                })
            }
        }

        override fun onHeadsetMultiPress(count: Int, action: String) {
            mainHandler.post {
                notifyListeners("headsetMultiPress", JSObject().apply {
                    put("count", count)
                    put("action", action)
                })
            }
        }

        override fun onSleepStateChanged(active: Boolean, mode: String, endsAtMs: Long, graceUntilMs: Long) {
            mainHandler.post {
                notifyListeners("sleepStateChanged", JSObject().apply {
                    put("active", active)
                    put("mode", mode)
                    put("endsAtMs", endsAtMs)
                    put("graceUntilMs", graceUntilMs)
                })
            }
        }

        override fun onShakeReset() {
            mainHandler.post { notifyListeners("shakeDetected", JSObject()) }
        }

        override fun onError(message: String) {
            currentErrorMsg = message
            mainHandler.post {
                notifyListeners("playbackError", JSObject().put("message", message))
                emitPlaybackState()
            }
        }
    }

    override fun load() {
        super.load()
        instance = this
        orientationDetector = OrientationGestureDetector(context) { action ->
            val svc = Media3AudioService.instance
            mainHandler.post {
                when (action) {
                    "flip_pause" -> svc?.player?.pause()
                    "flip_resume" -> svc?.applySmartResume()
                }
                notifyListeners("gestureTriggered", JSObject().put("action", action))
            }
        }
        Media3AudioService.eventListener = serviceListener
        bindControllerIfNeeded()
        startProgressLoop()
    }

    private fun bindControllerIfNeeded() {
        if (controllerFuture == null) {
            val token = SessionToken(context, ComponentName(context, Media3AudioService::class.java))
            val future = MediaController.Builder(context, token).buildAsync()
            controllerFuture = future
            future.addListener({
                try {
                    controller = future.get()
                    pendingEffects?.let { fn ->
                        if (Media3AudioService.instance != null) {
                            pendingEffects = null
                            fn()
                        }
                    }
                } catch (_: Throwable) {
                    controller = null
                    controllerFuture = null
                }
            }, ContextCompat.getMainExecutor(context))
        }
    }

    private fun ensureServiceStartedForPlayback() {
        val intent = Intent(context, Media3AudioService::class.java)
        try {
            ContextCompat.startForegroundService(context, intent)
        } catch (_: Throwable) {
            try { context.startService(intent) } catch (_: Throwable) {}
        }
        bindControllerIfNeeded()
    }

    private fun activePlayer(): Player? = Media3AudioService.instance?.player ?: controller

    private fun startProgressLoop() {
        if (progressTickRunnable != null) return
        val runnable = object : Runnable {
            override fun run() {
                if (!isResumed) {
                    progressTickRunnable = null
                    return
                }
                val p = activePlayer()
                if (p != null && p.isPlaying) emitPlaybackState()
                mainHandler.postDelayed(this, 750L)
            }
        }
        progressTickRunnable = runnable
        mainHandler.postDelayed(runnable, 750L)
    }

    override fun handleOnPause() {
        isResumed = false
        progressTickRunnable?.let { mainHandler.removeCallbacks(it) }
        progressTickRunnable = null
        orientationDetector?.setPaused(true)
        super.handleOnPause()
    }

    override fun handleOnResume() {
        isResumed = true
        orientationDetector?.setPaused(false)
        startProgressLoop()
        emitPlaybackState()
        super.handleOnResume()
    }

    private fun emitPlaybackState() {
        val p = activePlayer() ?: return
        val rawPos = p.currentPosition.coerceAtLeast(0L)
        val rawDur = p.duration.takeIf { it > 0 } ?: 0L
        val posMs = (rawPos - currentOffsetMs).coerceAtLeast(0L)
        val durMs = if (currentTrackDurationMs > 0L) currentTrackDurationMs else (rawDur - currentOffsetMs).coerceAtLeast(0L)

        notifyListeners("playbackState", JSObject().apply {
            put("isPlaying", p.isPlaying)
            put("isBuffering", p.playbackState == Player.STATE_BUFFERING)
            put("positionMs", posMs)
            put("durationMs", durMs)
            put("speed", p.playbackParameters.speed.toDouble())
            put("chapterIndex", currentChapterIndex)
            if (currentErrorMsg != null) put("error", currentErrorMsg)
        })
    }

    @PluginMethod
    fun loadAndPlay(call: PluginCall) {
        val url = call.getString("url") ?: return call.reject("Missing url")
        val bookId = call.getString("bookId", "") ?: ""
        val title = call.getString("title", "Audiobook") ?: "Audiobook"
        val author = call.getString("author", "") ?: ""
        val chapterName = call.getString("chapterName", "") ?: ""
        val coverUrl = call.getString("coverUrl", "") ?: ""
        val startOffsetMs = call.getLong("startOffsetMs", 0L) ?: 0L
        val durationMs = call.getLong("durationMs", 0L) ?: 0L
        val startMs = call.getLong("startMs", 0L) ?: 0L
        val autoPlay = call.getBoolean("autoPlay", true) ?: true
        val chapterIndex = call.getInt("chapterIndex", 0) ?: 0

        val seq = loadRequestSeq.incrementAndGet()
        mainHandler.post {
            pendingLoadRunnable?.let { mainHandler.removeCallbacks(it) }
            pendingLoadCall?.resolve(JSObject().put("superseded", true))
            pendingLoadCall = call

            fun attempt(triesLeft: Int) {
                if (loadRequestSeq.get() != seq) {
                    return
                }
                if (autoPlay) ensureServiceStartedForPlayback() else bindControllerIfNeeded()
                val p = activePlayer()
                if (p == null) {
                    if (triesLeft <= 0) {
                        if (pendingLoadCall === call) pendingLoadCall = null
                        call.reject("Audio service timed out")
                        return
                    }
                    val r = Runnable { attempt(triesLeft - 1) }
                    pendingLoadRunnable = r
                    mainHandler.postDelayed(r, 180L)
                    return
                }
                currentChapterIndex = chapterIndex
                currentOffsetMs = startOffsetMs
                currentTrackDurationMs = durationMs
                currentErrorMsg = null
                Media3AudioService.instance?.let {
                    it.currentBookId = bookId
                    it.currentChapterIndex = chapterIndex
                    it.currentOffsetMs = startOffsetMs
                    it.currentTrackDurationMs = durationMs
                    it.clearPauseTimestamp()
                    it.resetOutroGuard()
                }
                val metaBuilder = MediaMetadata.Builder()
                    .setTitle(title)
                    .setArtist(author)
                    .setAlbumTitle(chapterName)
                if (coverUrl.startsWith("https://") || coverUrl.startsWith("content://") ||
                    (coverUrl.startsWith("file://") && SafeUriResolver.resolveAllowedCoverFile(context, coverUrl) != null)
                ) {
                    metaBuilder.setArtworkUri(Uri.parse(coverUrl))
                }
                val item = MediaItem.Builder()
                    .setUri(Uri.parse(url))
                    .setMediaMetadata(metaBuilder.build())
                    .build()

                p.setMediaItem(item, (startOffsetMs + startMs).coerceAtLeast(0L))
                p.prepare()
                p.playWhenReady = autoPlay
                if (Media3AudioService.instance != null) {
                    pendingEffects?.let { fn ->
                        pendingEffects = null
                        fn()
                    }
                }
                emitPlaybackState()
                if (pendingLoadCall === call) pendingLoadCall = null
                call.resolve()
            }

            attempt(20)
        }
    }

    @PluginMethod
    fun play(call: PluginCall) {
        mainHandler.post {
            currentErrorMsg = null
            ensureServiceStartedForPlayback()
            val svc = Media3AudioService.instance
            if (svc != null) svc.applySmartResume() else activePlayer()?.play()
            emitPlaybackState()
            call.resolve()
        }
    }

    @PluginMethod
    fun pause(call: PluginCall) {
        mainHandler.post {
            activePlayer()?.pause()
            Media3AudioService.instance?.recordHistory("pause")
            emitPlaybackState()
            call.resolve()
        }
    }

    @PluginMethod
    fun seekTo(call: PluginCall) {
        val ms = call.getLong("ms", 0L) ?: 0L
        mainHandler.post {
            currentErrorMsg = null
            Media3AudioService.instance?.let {
                it.clearPauseTimestamp()
                it.resetOutroGuard()
                it.recordHistory("seek")
            }
            activePlayer()?.seekTo((currentOffsetMs + ms).coerceAtLeast(0L))
            emitPlaybackState()
            call.resolve()
        }
    }

    @PluginMethod
    fun previewSeek(call: PluginCall) {
        val deltaMs = call.getLong("deltaMs", 0L) ?: 0L
        mainHandler.post {
            val p = activePlayer()
            if (p != null) {
                Media3AudioService.instance?.clearPauseTimestamp()
                p.seekTo((p.currentPosition + deltaMs).coerceAtLeast(currentOffsetMs))
                emitPlaybackState()
            }
            call.resolve()
        }
    }

    @PluginMethod
    fun setScrubbingMode(call: PluginCall) {
        val enabled = call.getBoolean("enabled", false) ?: false
        mainHandler.post {
            try {
                Media3AudioService.instance?.player?.setScrubbingModeEnabled(enabled)
            } catch (_: Throwable) {}
            call.resolve()
        }
    }

    @PluginMethod
    fun setSpeed(call: PluginCall) {
        val speed = (call.getDouble("speed", 1.0) ?: 1.0).toFloat().coerceIn(0.5f, 3.0f)
        val pitch = (call.getDouble("pitch", 1.0) ?: 1.0).toFloat().coerceIn(0.65f, 1.5f)
        mainHandler.post {
            activePlayer()?.playbackParameters = PlaybackParameters(speed, pitch)
            emitPlaybackState()
            call.resolve()
        }
    }

    @PluginMethod
    fun setVolume(call: PluginCall) {
        val vol = (call.getDouble("volume", 1.0) ?: 1.0).toFloat().coerceIn(0f, 1f)
        mainHandler.post {
            activePlayer()?.volume = vol
            call.resolve()
        }
    }

    @PluginMethod
    fun applyEffects(call: PluginCall) {
        val bandsJson: JSONArray = call.getArray("bands") ?: JSONArray()
        val bands = MutableList(bandsJson.length()) { bandsJson.optDouble(it, 0.0) }
        val boostDb = call.getDouble("volumeBoostDb", 0.0) ?: 0.0
        val voiceBoost = call.getBoolean("voiceBoost", true) ?: true
        val mono = call.getBoolean("mono", false) ?: false
        val balance = (call.getDouble("balance", 0.0) ?: 0.0).toFloat().coerceIn(-1f, 1f)
        val antiBtClip = call.getBoolean("antiBtClip", false) ?: false
        val skipSilence = call.getString("skipSilence", "off") ?: "off"
        val autoRewindEnabled = call.getBoolean("autoRewindEnabled", true) ?: true
        val autoRewindMaxSec = call.getInt("autoRewindMaxSec", 30) ?: 30
        val shakeToResetSleep = call.getBoolean("shakeToResetSleep", true) ?: true
        val shakeG = call.getDouble("shakeSensitivityG", 2.25) ?: 2.25
        val shakeWindow = call.getString("shakeWindow", "fadeout") ?: "fadeout"
        val flipToPause = call.getBoolean("flipToPause", false) ?: false
        val tiltLeft = call.getString("tiltLeftAction", "none") ?: "none"
        val tiltRight = call.getString("tiltRightAction", "none") ?: "none"
        val fadeoutChime = call.getBoolean("fadeoutChime", true) ?: true
        val skipBackSec = call.getInt("skipBackSec", 15) ?: 15
        val skipForwardSec = call.getInt("skipForwardSec", 30) ?: 30
        val skipBigBackSec = call.getInt("skipBigBackSec", 60) ?: 60
        val skipBigForwardSec = call.getInt("skipBigForwardSec", 120) ?: 120
        val headsetMap = call.getObject("headsetMap")
        val sleepSchedule = call.getObject("sleepSchedule")

        val applyNow = {
            TactileChimes.enabled = fadeoutChime
            orientationDetector?.let {
                it.flipToPause = flipToPause
                it.tiltLeftAction = tiltLeft
                it.tiltRightAction = tiltRight
                it.refreshRegistration()
            }
            Media3AudioService.instance?.let { svc ->
                svc.dsp.applyBands(bands)
                svc.dsp.applyBoost(boostDb)
                svc.dsp.applyVoiceBoost(voiceBoost)
                svc.audioProcessor.updateConfig(
                    monoEnabled = mono,
                    balance = balance,
                    antiBtClipEnabled = antiBtClip
                )
                svc.autoRewindEnabled = autoRewindEnabled
                svc.autoRewindMaxSec = autoRewindMaxSec
                svc.shakeToResetSleep = shakeToResetSleep
                svc.shakeWindow = shakeWindow
                svc.setShakeThreshold(shakeG)
                svc.skipBackSec = skipBackSec
                svc.skipForwardSec = skipForwardSec
                svc.skipBigBackSec = skipBigBackSec
                svc.skipBigForwardSec = skipBigForwardSec
                if (headsetMap != null) {
                    svc.headsetDoubleAction = headsetMap.getString("doubleTap") ?: "seek_back"
                    svc.headsetTripleAction = headsetMap.getString("tripleTap") ?: "seek_fwd"
                    svc.headsetQuadAction = headsetMap.getString("quadTap") ?: "bookmark"
                    svc.btSwapButtons = headsetMap.optBoolean("btSwap", false)
                }
                if (sleepSchedule != null) {
                    svc.sleepScheduleEnabled = sleepSchedule.optBoolean("enabled", false)
                    svc.sleepStartHHMM = sleepSchedule.getString("startHHMM") ?: "22:30"
                    svc.sleepEndHHMM = sleepSchedule.getString("endHHMM") ?: "06:30"
                    svc.sleepOffInAuto = sleepSchedule.optBoolean("offInAuto", false)
                }
                svc.player?.skipSilenceEnabled = skipSilence != "off"
            }
        }
        mainHandler.post {
            if (Media3AudioService.instance != null) {
                pendingEffects = null
                applyNow()
            } else {
                // Buffer effects until cold service finishes starting
                pendingEffects = { applyNow() }
                TactileChimes.enabled = fadeoutChime
                orientationDetector?.let {
                    it.flipToPause = flipToPause
                    it.tiltLeftAction = tiltLeft
                    it.tiltRightAction = tiltRight
                    it.refreshRegistration()
                }
            }
            call.resolve()
        }
    }

    @PluginMethod
    fun setSleepTimer(call: PluginCall) {
        val minutes = call.getInt("minutes", 15) ?: 15
        val endOfChapter = call.getBoolean("endOfChapter", false) ?: false
        mainHandler.post {
            ensureServiceStartedForPlayback()
            Media3AudioService.instance?.startNativeSleepTimer(minutes, endOfChapter)
            call.resolve()
        }
    }

    @PluginMethod
    fun extendSleepTimer(call: PluginCall) {
        val extra = call.getInt("extraMinutes", 5) ?: 5
        mainHandler.post {
            Media3AudioService.instance?.extendNativeSleepTimer(extra)
            call.resolve()
        }
    }

    @PluginMethod
    fun cancelSleepTimer(call: PluginCall) {
        mainHandler.post {
            Media3AudioService.instance?.cancelNativeSleepTimer(fromUser = true)
            call.resolve()
        }
    }

    @PluginMethod
    fun setOrientationLock(call: PluginCall) {
        val locked = call.getBoolean("locked", true) ?: true
        context.getSharedPreferences(VibeServiceActions.AUTO_PREFS, Context.MODE_PRIVATE)
            .edit()
            .putBoolean("lock_portrait", locked)
            .apply()
        mainHandler.post {
            activity?.requestedOrientation = if (locked) {
                ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
            } else {
                ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
            }
            call.resolve()
        }
    }

    @PluginMethod
    fun getSystemInsets(call: PluginCall) {
        mainHandler.post {
            val view = activity?.findViewById<android.view.View>(android.R.id.content)
            val insets = view?.let { ViewCompat.getRootWindowInsets(it) }
            val bars = insets?.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
            val density = context.resources.displayMetrics.density.coerceAtLeast(1f)
            call.resolve(JSObject().apply {
                put("top", Math.round((bars?.top ?: 0) / density))
                put("bottom", Math.round((bars?.bottom ?: 0) / density))
            })
        }
    }

    @PluginMethod
    fun setBookRules(call: PluginCall) {
        val skipIntro = call.getInt("skipIntroSec", 0) ?: 0
        val skipOutro = call.getInt("skipOutroSec", 0) ?: 0
        val repeatMode = call.getString("repeatMode", "off") ?: "off"
        val repeatCount = call.getInt("repeatCount", 0) ?: 0
        mainHandler.post {
            Media3AudioService.instance?.let {
                it.skipIntroSec = skipIntro
                it.skipOutroSec = skipOutro
                it.repeatModeStr = repeatMode
                it.repeatCountLimit = repeatCount
                it.resetFileRepeatCounter()
            }
            call.resolve()
        }
    }

    @PluginMethod
    fun setKeepScreenOn(call: PluginCall) {
        val enabled = call.getBoolean("enabled", false) ?: false
        mainHandler.post {
            val win = activity?.window
            if (enabled) win?.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            else win?.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            call.resolve()
        }
    }

    @PluginMethod
    fun syncLibrarySnapshot(call: PluginCall) {
        val booksJson = call.getString("booksJson", "[]") ?: "[]"
        context.getSharedPreferences(Media3AudioService.AUTO_PREFS, Context.MODE_PRIVATE)
            .edit()
            .putString("books_json", booksJson)
            .apply()
        call.resolve()
    }

    @PluginMethod
    fun getState(call: PluginCall) {
        mainHandler.post {
            val p = activePlayer()
            val rawPos = (p?.currentPosition ?: 0L).coerceAtLeast(0L)
            val rawDur = p?.duration?.takeIf { it > 0 } ?: 0L
            call.resolve(JSObject().apply {
                put("isPlaying", p?.isPlaying ?: false)
                put("isBuffering", p?.playbackState == Player.STATE_BUFFERING)
                put("positionMs", (rawPos - currentOffsetMs).coerceAtLeast(0L))
                put("durationMs", if (currentTrackDurationMs > 0L) currentTrackDurationMs else (rawDur - currentOffsetMs).coerceAtLeast(0L))
                put("speed", (p?.playbackParameters?.speed ?: 1f).toDouble())
                put("chapterIndex", currentChapterIndex)
                if (currentErrorMsg != null) put("error", currentErrorMsg)
            })
        }
    }

    @PluginMethod
    fun updateWidget(call: PluginCall) {
        val title = call.getString("title", "VibeAudio") ?: "VibeAudio"
        val author = call.getString("author", "") ?: ""
        val chapterName = call.getString("chapterName", "") ?: ""
        val coverUrl = call.getString("coverUrl", "") ?: ""
        val isPlaying = call.getBoolean("isPlaying", false) ?: false
        val progress = (call.getDouble("progressRatio", 0.0) ?: 0.0).toFloat().coerceIn(0f, 1f)
        val remainingText = call.getString("remainingText", "") ?: ""
        VibeWidgetUpdater.saveAndRefresh(context, title, author, chapterName, coverUrl, isPlaying, progress, remainingText)
        call.resolve()
    }

    override fun handleOnDestroy() {
        loadRequestSeq.incrementAndGet()
        pendingLoadRunnable?.let { mainHandler.removeCallbacks(it) }
        pendingLoadCall?.resolve(JSObject().put("cancelled", true))
        pendingLoadCall = null
        pendingEffects = null
        progressTickRunnable?.let { mainHandler.removeCallbacks(it) }
        progressTickRunnable = null
        orientationDetector?.release()
        orientationDetector = null
        if (Media3AudioService.eventListener === serviceListener) {
            Media3AudioService.eventListener = null
        }
        controllerFuture?.let { MediaController.releaseFuture(it) }
        controllerFuture = null
        controller = null
        if (instance === this) instance = null
        super.handleOnDestroy()
    }

    companion object {
        @Volatile var instance: Media3AudioPlugin? = null
    }
}
