package com.vibeaudio.app

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Handler
import android.os.Looper
import androidx.core.content.ContextCompat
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

@UnstableApi
@CapacitorPlugin(name = "Media3Audio")
class Media3AudioPlugin : Plugin() {
    private val mainHandler = Handler(Looper.getMainLooper())
    private var controllerFuture: ListenableFuture<MediaController>? = null
    private var controller: MediaController? = null
    private var shakeDetector: ShakeDetector? = null
    private var currentOffsetMs: Long = 0L
    private var currentTrackDurationMs: Long = 0L
    private var currentChapterIndex: Int = 0
    private var progressTickRunnable: Runnable? = null

    override fun load() {
        super.load()
        instance = this
        shakeDetector = ShakeDetector(context) {
            mainHandler.post {
                notifyListeners("shakeDetected", JSObject())
            }
        }
        Media3AudioService.eventListener = object : Media3AudioService.ServiceEventListener {
            override fun onStateChanged() {
                mainHandler.post { emitPlaybackState() }
            }

            override fun onChapterEnded() {
                mainHandler.post { notifyListeners("chapterEnded", JSObject()) }
            }
        }
        ensureServiceStarted()
        startProgressLoop()
    }

    private fun ensureServiceStarted() {
        val intent = Intent(context, Media3AudioService::class.java)
        try {
            ContextCompat.startForegroundService(context, intent)
        } catch (_: Throwable) {
            context.startService(intent)
        }
        if (controllerFuture == null) {
            val token = SessionToken(context, ComponentName(context, Media3AudioService::class.java))
            val future = MediaController.Builder(context, token).buildAsync()
            controllerFuture = future
            future.addListener({
                try {
                    controller = future.get()
                } catch (_: Throwable) {}
            }, ContextCompat.getMainExecutor(context))
        }
    }

    private fun activePlayer(): Player? = Media3AudioService.instance?.player ?: controller

    private fun startProgressLoop() {
        val runnable = object : Runnable {
            override fun run() {
                val p = activePlayer()
                if (p != null && p.isPlaying) {
                    emitPlaybackState()
                }
                mainHandler.postDelayed(this, 750L)
            }
        }
        progressTickRunnable = runnable
        mainHandler.postDelayed(runnable, 750L)
    }

    private fun emitPlaybackState() {
        val p = activePlayer() ?: return
        val rawPos = p.currentPosition.coerceAtLeast(0L)
        val rawDur = p.duration.takeIf { it > 0 } ?: 0L
        val posMs = (rawPos - currentOffsetMs).coerceAtLeast(0L)
        val durMs = if (currentTrackDurationMs > 0L) currentTrackDurationMs else (rawDur - currentOffsetMs).coerceAtLeast(0L)

        val obj = JSObject().apply {
            put("isPlaying", p.isPlaying)
            put("isBuffering", p.playbackState == Player.STATE_BUFFERING)
            put("positionMs", posMs)
            put("durationMs", durMs)
            put("speed", p.playbackParameters.speed.toDouble())
            put("chapterIndex", currentChapterIndex)
        }
        notifyListeners("playbackState", obj)
    }

    @PluginMethod
    fun loadAndPlay(call: PluginCall) {
        val url = call.getString("url") ?: return call.reject("Missing url")
        val title = call.getString("title", "Audiobook") ?: "Audiobook"
        val author = call.getString("author", "") ?: ""
        val chapterName = call.getString("chapterName", "") ?: ""
        val coverUrl = call.getString("coverUrl", "") ?: ""
        val startOffsetMs = call.getLong("startOffsetMs", 0L) ?: 0L
        val durationMs = call.getLong("durationMs", 0L) ?: 0L
        val startMs = call.getLong("startMs", 0L) ?: 0L
        val autoPlay = call.getBoolean("autoPlay", true) ?: true
        currentChapterIndex = call.getInt("chapterIndex", 0) ?: 0
        currentOffsetMs = startOffsetMs
        currentTrackDurationMs = durationMs

        mainHandler.post {
            ensureServiceStarted()
            val p = activePlayer()
            if (p == null) {
                mainHandler.postDelayed({ loadAndPlay(call) }, 180L)
                return@post
            }
            val metaBuilder = MediaMetadata.Builder()
                .setTitle(title)
                .setArtist(author)
                .setAlbumTitle(chapterName)
            if (coverUrl.startsWith("http") || coverUrl.startsWith("content://") || coverUrl.startsWith("file://")) {
                metaBuilder.setArtworkUri(Uri.parse(coverUrl))
            }
            val item = MediaItem.Builder()
                .setUri(Uri.parse(url))
                .setMediaMetadata(metaBuilder.build())
                .build()

            p.setMediaItem(item, (startOffsetMs + startMs).coerceAtLeast(0L))
            p.prepare()
            p.playWhenReady = autoPlay
            emitPlaybackState()
            call.resolve()
        }
    }

    @PluginMethod
    fun play(call: PluginCall) {
        mainHandler.post {
            activePlayer()?.play()
            emitPlaybackState()
            call.resolve()
        }
    }

    @PluginMethod
    fun pause(call: PluginCall) {
        mainHandler.post {
            activePlayer()?.pause()
            emitPlaybackState()
            call.resolve()
        }
    }

    @PluginMethod
    fun seekTo(call: PluginCall) {
        val ms = call.getLong("ms", 0L) ?: 0L
        mainHandler.post {
            activePlayer()?.seekTo((currentOffsetMs + ms).coerceAtLeast(0L))
            emitPlaybackState()
            call.resolve()
        }
    }

    @PluginMethod
    fun setSpeed(call: PluginCall) {
        val speed = (call.getDouble("speed", 1.0) ?: 1.0).toFloat().coerceIn(0.5f, 3.0f)
        mainHandler.post {
            activePlayer()?.playbackParameters = PlaybackParameters(speed, 1.0f)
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
        val bands = mutableListOf<Double>()
        for (i in 0 until bandsJson.length()) {
            bands.add(bandsJson.optDouble(i, 0.0))
        }
        val boostDb = call.getDouble("volumeBoostDb", 0.0) ?: 0.0
        val skipSilence = call.getString("skipSilence", "off") ?: "off"

        mainHandler.post {
            val svc = Media3AudioService.instance
            svc?.dsp?.applyBands(bands)
            svc?.dsp?.applyBoost(boostDb)
            svc?.player?.skipSilenceEnabled = skipSilence != "off"
            call.resolve()
        }
    }

    @PluginMethod
    fun setSleepShakeActive(call: PluginCall) {
        val active = call.getBoolean("active", false) ?: false
        mainHandler.post {
            shakeDetector?.setActive(active)
            call.resolve()
        }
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
            })
        }
    }

    @PluginMethod
    fun updateWidget(call: PluginCall) {
        val title = call.getString("title", "VibeAudio") ?: "VibeAudio"
        val author = call.getString("author", "") ?: ""
        val chapterName = call.getString("chapterName", "") ?: ""
        val isPlaying = call.getBoolean("isPlaying", false) ?: false
        val progress = (call.getDouble("progressRatio", 0.0) ?: 0.0).toFloat().coerceIn(0f, 1f)
        VibeWidgetUpdater.saveAndRefresh(context, title, author, chapterName, isPlaying, progress)
        call.resolve()
    }

    fun dispatchRemoteCommand(command: String) {
        val p = activePlayer()
        when (command) {
            "playPause" -> {
                if (p?.isPlaying == true) p.pause() else p?.play()
                emitPlaybackState()
            }
            "seekBack" -> {
                p?.seekBack()
                emitPlaybackState()
            }
            "seekForward" -> {
                p?.seekForward()
                emitPlaybackState()
            }
        }
        mainHandler.post {
            notifyListeners("remoteCommand", JSObject().put("command", command))
        }
    }

    override fun handleOnDestroy() {
        progressTickRunnable?.let { mainHandler.removeCallbacks(it) }
        shakeDetector?.setActive(false)
        controllerFuture?.let { MediaController.releaseFuture(it) }
        if (instance === this) instance = null
        super.handleOnDestroy()
    }

    companion object {
        @Volatile
        var instance: Media3AudioPlugin? = null
    }
}
