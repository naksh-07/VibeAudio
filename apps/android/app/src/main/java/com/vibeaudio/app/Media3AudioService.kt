package com.vibeaudio.app

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.Process
import android.view.KeyEvent
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.ForwardingPlayer
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.PlaybackException
import androidx.media3.common.PlaybackParameters
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.audio.AudioSink
import androidx.media3.exoplayer.audio.DefaultAudioSink
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.extractor.DefaultExtractorsFactory
import androidx.media3.extractor.mp3.Mp3Extractor
import androidx.media3.session.CommandButton
import androidx.media3.session.DefaultMediaNotificationProvider
import androidx.media3.session.LibraryResult
import androidx.media3.session.MediaLibraryService
import androidx.media3.session.MediaSession
import androidx.media3.session.SessionCommand
import androidx.media3.session.SessionResult
import com.google.common.collect.ImmutableList
import com.google.common.util.concurrent.Futures
import com.google.common.util.concurrent.ListenableFuture
import com.vibeaudio.app.ai.VibeAiPlugin
import org.json.JSONArray
import org.json.JSONObject
import java.util.ArrayDeque

/**
 * Hardened Foreground Media3 1.8.0 MediaLibraryService:
 * - Immediate startForeground() guard against Android 15 ForegroundServiceDidNotStartInTimeException
 * - Native sleep timer + 15s smooth fadeout + fadeout chime + 60s shake grace window (survives HyperOS Doze!)
 * - Native skipOutroSec enforcement + dynamic seekBack/seekForward increments via ForwardingPlayer
 * - Android Auto allowlist check (allowed_media_browser_callers) + onAddMediaItems/onSetMediaItems resolution
 * - Notification sessionActivity launchIntent + custom Rew/Fwd notification buttons
 * - onPlayerError reporting to JS + VibeAudioProcessor + AudioDspManager
 */
@UnstableApi
class Media3AudioService : MediaLibraryService() {
    var player: ExoPlayer? = null
        private set
    private var mediaLibrarySession: MediaLibrarySession? = null
    val dsp = AudioDspManager()
    val audioProcessor = VibeAudioProcessor()
    private var serviceShakeDetector: ShakeDetector? = null

    fun setSmartSpeedLevel(level: String) {
        audioProcessor.smartSpeedLevel = level
    }

    fun getTotalSkippedSilenceMs(): Long = audioProcessor.getTotalSkippedSilenceMs()

    private val mainHandler = Handler(Looper.getMainLooper())
    private val historyRing = ArrayDeque<HistoryRecord>(50)

    @Volatile var autoRewindEnabled: Boolean = true
    @Volatile var autoRewindMaxSec: Int = 30
    @Volatile var skipBackSec: Int = 15
    @Volatile var skipForwardSec: Int = 30
    @Volatile var skipBigBackSec: Int = 60
    @Volatile var skipBigForwardSec: Int = 120
    @Volatile var skipIntroSec: Int = 0
    @Volatile var currentTrackDurationMs: Long = 0L
    @Volatile var skipOutroSec: Int = 0
    @Volatile var repeatModeStr: String = "off"
    @Volatile var repeatCountLimit: Int = 0 // 0 = infinite
    private var fileRepeatDone: Int = 0
    @Volatile var currentBookId: String = ""
    @Volatile var currentChapterIndex: Int = 0
    @Volatile var currentOffsetMs: Long = 0L
    @Volatile var currentIsClipped: Boolean = false
    @Volatile var clipStartOffsetMs: Long = 0L
    @Volatile var headsetDoubleAction: String = "seek_back"
    @Volatile var headsetTripleAction: String = "seek_fwd"
    @Volatile var headsetQuadAction: String = "bookmark"
    @Volatile var btSwapButtons: Boolean = false
    @Volatile var shakeToResetSleep: Boolean = true
    @Volatile var shakeWindow: String = "fadeout"
    @Volatile var sleepOffInAuto: Boolean = false
    @Volatile var sleepScheduleEnabled: Boolean = false
    @Volatile var sleepStartHHMM: String = "22:30"
    @Volatile var sleepEndHHMM: String = "06:30"
    @Volatile private var sleepScheduleDismissedUntilMs: Long = 0L

    // Native sleep timer state
    @Volatile var sleepActive: Boolean = false
        private set
    @Volatile var sleepMode: String = "minutes"
        private set
    @Volatile var sleepEndsAtMs: Long = 0L
        private set
    @Volatile var sleepGraceUntilMs: Long = 0L
        private set
    private var fadeoutChimePlayed: Boolean = false
    private var sleepTickRunnable: Runnable? = null
    private var outroTickRunnable: Runnable? = null
    private var autoSessionConnected: Boolean = false

    private var lastPausedAtMs: Long = 0L
    private var headsetClickCount = 0
    private var headsetFlushRunnable: Runnable? = null
    private var headsetWakeLock: PowerManager.WakeLock? = null
    private var isForegroundStarted = false
    private var lastOutroSkippedPos = -1L

    @Volatile var currentAudioRoute: String = "speaker"
        private set
    private var cachedBooksJsonRaw: String? = null
    private var cachedBooksList: List<JSONObject> = emptyList()
    private val audioDeviceCallback = object : AudioDeviceCallback() {
        override fun onAudioDevicesAdded(addedDevices: Array<out AudioDeviceInfo>?) {
            refreshBluetoothRouting()
            player?.audioSessionId?.let { if (it != 0) dsp.reattachIfNeeded(it) }
        }
        override fun onAudioDevicesRemoved(removedDevices: Array<out AudioDeviceInfo>?) {
            refreshBluetoothRouting()
            player?.audioSessionId?.let { if (it != 0) dsp.reattachIfNeeded(it) }
        }
    }

    data class HistoryRecord(val bookId: String, val chapterIndex: Int, val positionMs: Long, val reason: String, val timestamp: Long)

    private val noisyReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            if (intent?.action == AudioManager.ACTION_AUDIO_BECOMING_NOISY) {
                lastPausedAtMs = System.currentTimeMillis()
                player?.pause()
            }
        }
    }

    private fun ensureNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            if (nm.getNotificationChannel(NOTIFICATION_CHANNEL_ID) == null) {
                val ch = NotificationChannel(
                    NOTIFICATION_CHANNEL_ID,
                    getString(R.string.notif_channel_name),
                    NotificationManager.IMPORTANCE_LOW
                ).apply {
                    setShowBadge(false)
                }
                nm.createNotificationChannel(ch)
            }
        }
    }

    private fun buildLaunchPendingIntent(): PendingIntent {
        val intent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        return PendingIntent.getActivity(
            this,
            0,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
    }

    private fun ensureForegroundPlaceholder() {
        if (isForegroundStarted) return
        ensureNotificationChannel()
        val meta = player?.mediaMetadata
        val title = meta?.title?.toString()?.takeIf { it.isNotBlank() } ?: getString(R.string.notif_default_title)
        val text = meta?.artist?.toString()?.takeIf { it.isNotBlank() } ?: getString(R.string.notif_default_text)
        val notification: Notification = NotificationCompat.Builder(this, NOTIFICATION_CHANNEL_ID)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle(title)
            .setContentText(text)
            .setContentIntent(buildLaunchPendingIntent())
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setCategory(NotificationCompat.CATEGORY_TRANSPORT)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .build()
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                ServiceCompat.startForeground(
                    this,
                    NOTIFICATION_ID,
                    notification,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
                )
            } else {
                startForeground(NOTIFICATION_ID, notification)
            }
            isForegroundStarted = true
        } catch (_: Throwable) {
            // Non-fatal fallback on restricted OEM background launch
        }
    }

    private fun refreshBluetoothRouting() {
        try {
            val am = getSystemService(Context.AUDIO_SERVICE) as AudioManager
            val outputs = am.getDevices(AudioManager.GET_DEVICES_OUTPUTS)
            var route = "speaker"
            var bt = false
            for (it in outputs) {
                val type = it.type
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
                    (type == AudioDeviceInfo.TYPE_BLE_HEADSET || type == AudioDeviceInfo.TYPE_BLE_SPEAKER)
                ) {
                    bt = true
                    route = "bt_le"
                } else if (type == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP || type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO) {
                    bt = true
                    if (route != "bt_le") route = "bt_a2dp"
                } else if (
                    type == AudioDeviceInfo.TYPE_WIRED_HEADSET ||
                    type == AudioDeviceInfo.TYPE_WIRED_HEADPHONES ||
                    (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && type == AudioDeviceInfo.TYPE_USB_HEADSET)
                ) {
                    if (!bt) route = "wired"
                }
            }
            audioProcessor.isBluetoothActive = bt
            currentAudioRoute = route
        } catch (_: Throwable) {}
    }

    private fun computeAutoRewindMs(pauseGapMs: Long): Long {
        if (!autoRewindEnabled || pauseGapMs < 15_000L) return 0L
        val capMs = autoRewindMaxSec.coerceIn(2, 60) * 1000L
        return when {
            pauseGapMs < 120_000L -> minOf(capMs, 3_000L)
            pauseGapMs < 1_800_000L -> minOf(capMs, 10_000L)
            else -> capMs
        }
    }

    fun recordHistory(reason: String, posMs: Long = player?.currentPosition ?: 0L) {
        val relativePos = (posMs - currentOffsetMs).coerceAtLeast(0L)
        val entry = HistoryRecord(currentBookId, currentChapterIndex, relativePos, reason, System.currentTimeMillis())
        synchronized(historyRing) {
            if (historyRing.size >= 50) historyRing.removeLast()
            historyRing.addFirst(entry)
        }
        eventListener?.onHistoryEvent(entry)
    }

    fun clearPauseTimestamp() {
        lastPausedAtMs = 0L
    }

    private fun isInsideSleepSchedule(): Boolean {
        if (!sleepScheduleEnabled) return false
        val nowMs = System.currentTimeMillis()
        if (nowMs < sleepScheduleDismissedUntilMs) return false
        val rx = Regex("^([01]\\d|2[0-3]):([0-5]\\d)$")
        fun parseMin(hhmm: String): Int? {
            val m = rx.matchEntire(hhmm.trim()) ?: return null
            return m.groupValues[1].toInt() * 60 + m.groupValues[2].toInt()
        }
        val start = parseMin(sleepStartHHMM) ?: return false
        val end = parseMin(sleepEndHHMM) ?: return false
        val cal = java.util.Calendar.getInstance()
        val now = cal.get(java.util.Calendar.HOUR_OF_DAY) * 60 + cal.get(java.util.Calendar.MINUTE)
        return if (start <= end) now in start..end else (now >= start || now <= end)
    }

    fun resetFileRepeatCounter() {
        fileRepeatDone = 0
    }

    fun resetOutroGuard() {
        lastOutroSkippedPos = -1L
    }

    fun persistLastPlaybackSnapshot() {
        val p = player ?: return
        val item = p.currentMediaItem ?: return
        val uri = item.localConfiguration?.uri?.toString().orEmpty()
        if (uri.isBlank() || uri == Uri.EMPTY.toString()) return
        val meta = item.mediaMetadata
        val obj = JSONObject().apply {
            put("url", uri)
            put("bookId", currentBookId)
            put("chapterIndex", currentChapterIndex)
            put("offsetMs", currentOffsetMs)
            put("durationMs", currentTrackDurationMs)
            put("isClipped", currentIsClipped)
            put("clipStartOffsetMs", clipStartOffsetMs)
            put("positionMs", p.currentPosition.coerceAtLeast(currentOffsetMs))
            put("title", meta.title?.toString() ?: "Audiobook")
            put("author", meta.artist?.toString() ?: "")
            put("chapterName", meta.albumTitle?.toString() ?: "")
            put("coverUrl", meta.artworkUri?.toString() ?: "")
        }
        getSharedPreferences(AUTO_PREFS, Context.MODE_PRIVATE).edit()
            .putString("last_media_json", obj.toString())
            .apply()
    }

    private fun restoreLastPlaybackItem(): MediaSession.MediaItemsWithStartPosition? {
        val raw = getSharedPreferences(AUTO_PREFS, Context.MODE_PRIVATE).getString("last_media_json", null) ?: return null
        return try {
            val obj = JSONObject(raw)
            val url = obj.optString("url", "")
            if (url.isBlank()) return null
            currentBookId = obj.optString("bookId", "")
            currentChapterIndex = obj.optInt("chapterIndex", 0)
            currentOffsetMs = obj.optLong("offsetMs", 0L).coerceAtLeast(0L)
            currentTrackDurationMs = obj.optLong("durationMs", 0L).coerceAtLeast(0L)
            currentIsClipped = obj.optBoolean("isClipped", false)
            clipStartOffsetMs = obj.optLong("clipStartOffsetMs", 0L).coerceAtLeast(0L)
            val posMs = obj.optLong("positionMs", currentOffsetMs).coerceAtLeast(currentOffsetMs)
            val meta = MediaMetadata.Builder()
                .setTitle(obj.optString("title", "Audiobook"))
                .setArtist(obj.optString("author", ""))
                .setAlbumTitle(obj.optString("chapterName", ""))
                .apply {
                    val cover = obj.optString("coverUrl", "")
                    if (cover.startsWith("https://") || cover.startsWith("content://") || cover.startsWith("file://")) {
                        setArtworkUri(Uri.parse(cover))
                    }
                }
                .build()
            val itemBuilder = MediaItem.Builder()
                .setMediaId(currentBookId.ifBlank { "last" })
                .setUri(Uri.parse(url))
                .setMediaMetadata(meta)
            if (currentIsClipped && currentTrackDurationMs > 0L) {
                itemBuilder.setClippingConfiguration(
                    MediaItem.ClippingConfiguration.Builder()
                        .setStartPositionMs(clipStartOffsetMs)
                        .setEndPositionMs(clipStartOffsetMs + currentTrackDurationMs)
                        .build()
                )
            }
            MediaSession.MediaItemsWithStartPosition(listOf(itemBuilder.build()), 0, posMs)
        } catch (_: Throwable) {
            null
        }
    }

    private fun sanitizeErrorMessage(raw: String): String {
        return raw.replace(Regex("(https?://[^\\s?]+)\\?[^\\s]+"), "$1?[redacted]")
            .replace(Regex("([?&](?:token|key|passkey|auth|signature)=)[^&\\s]+", RegexOption.IGNORE_CASE), "$1[redacted]")
    }

    fun applySmartResume() {
        val p = player ?: return
        refreshBluetoothRouting()
        if (lastPausedAtMs > 0L) {
            val gap = System.currentTimeMillis() - lastPausedAtMs
            val rewindMs = computeAutoRewindMs(gap)
            val minAllowed = currentOffsetMs
            if (rewindMs > 0L && (p.currentPosition - minAllowed) > 1000L) {
                val prevRelPos = (p.currentPosition - currentOffsetMs).coerceAtLeast(0L)
                val target = (p.currentPosition - rewindMs).coerceAtLeast(minAllowed)
                p.seekTo(target)
                recordHistory("auto_rewind", target)
                eventListener?.onAutoRewindApplied(rewindMs, gap, prevRelPos)
            }
            lastPausedAtMs = 0L
        }
        // Auto-engage bedtime sleep timer (30m) if enabled and inside configured schedule window
        if (!sleepActive && isInsideSleepSchedule() && !(sleepOffInAuto && autoSessionConnected)) {
            startNativeSleepTimer(30, false)
        }
        if (p.playbackState == Player.STATE_IDLE && p.mediaItemCount > 0) {
            p.prepare()
        }
        p.play()
        recordHistory("play", p.currentPosition)
    }

    // ── Native Sleep Timer (survives HyperOS 3 Doze & screen-off!) ──
    fun setShakeThreshold(gForce: Double) {
        serviceShakeDetector?.thresholdGForce = gForce
    }

    fun syncShakeDetectorState() {
        val now = System.currentTimeMillis()
        val inGrace = sleepGraceUntilMs > 0L && now < sleepGraceUntilMs
        val inFadeout = sleepActive && sleepMode == "minutes" && (sleepEndsAtMs - now) in 1..15_000L
        val shouldArm = shakeToResetSleep && (
            (sleepActive && shakeWindow == "always") ||
                inFadeout ||
                inGrace
            )
        serviceShakeDetector?.setActive(shouldArm)
    }

    fun startNativeSleepTimer(minutes: Int, endOfChapter: Boolean) {
        if (sleepOffInAuto && autoSessionConnected) {
            eventListener?.onSleepStateChanged(false, "minutes", 0L, 0L)
            return
        }
        stopSleepTicker()
        fadeoutChimePlayed = false
        sleepGraceUntilMs = 0L
        if (endOfChapter) {
            sleepActive = true
            sleepMode = "end_of_chapter"
            sleepEndsAtMs = 0L
            player?.volume = 1f
            syncShakeDetectorState()
            eventListener?.onSleepStateChanged(true, "end_of_chapter", 0L, 0L)
            return
        }
        val mins = minutes.coerceIn(1, 180)
        sleepActive = true
        sleepMode = "minutes"
        sleepEndsAtMs = System.currentTimeMillis() + mins * 60_000L
        player?.volume = 1f
        syncShakeDetectorState()
        eventListener?.onSleepStateChanged(true, "minutes", sleepEndsAtMs, 0L)
        ensureSleepTicker()
    }

    fun extendNativeSleepTimer(extraMinutes: Int) {
        val curRemainingMin = if (sleepActive && sleepMode == "minutes") {
            ((sleepEndsAtMs - System.currentTimeMillis()).coerceAtLeast(0L) / 60_000L).toInt() + 1
        } else 0
        startNativeSleepTimer((curRemainingMin + extraMinutes).coerceIn(1, 180), false)
    }

    fun cancelNativeSleepTimer(fromUser: Boolean = false) {
        stopSleepTicker()
        sleepActive = false
        sleepEndsAtMs = 0L
        sleepGraceUntilMs = 0L
        fadeoutChimePlayed = false
        if (fromUser && sleepScheduleEnabled) {
            sleepScheduleDismissedUntilMs = System.currentTimeMillis() + 8L * 60L * 60L * 1000L
        }
        player?.volume = 1f
        syncShakeDetectorState()
        eventListener?.onSleepStateChanged(false, "minutes", 0L, 0L)
    }

    private fun stopSleepTicker() {
        sleepTickRunnable?.let { mainHandler.removeCallbacks(it) }
        sleepTickRunnable = null
    }

    private fun ensureSleepTicker() {
        if (sleepTickRunnable != null) return
        val r = object : Runnable {
            override fun run() {
                val now = System.currentTimeMillis()
                if (sleepActive && sleepMode == "minutes") {
                    val leftMs = sleepEndsAtMs - now
                    if (leftMs in 1..15_000L) {
                        if (!fadeoutChimePlayed) {
                            fadeoutChimePlayed = true
                            TactileChimes.playFadeoutWarning()
                            syncShakeDetectorState()
                        }
                        player?.volume = (leftMs.toFloat() / 15_000f).coerceIn(0.05f, 1f)
                        mainHandler.postDelayed(this, 250L)
                        return
                    } else if (leftMs <= 0L) {
                        sleepActive = false
                        sleepEndsAtMs = 0L
                        sleepGraceUntilMs = now + 60_000L
                        player?.pause()
                        player?.volume = 1f
                        recordHistory("pause")
                        syncShakeDetectorState()
                        eventListener?.onSleepStateChanged(false, "minutes", 0L, sleepGraceUntilMs)
                        mainHandler.postDelayed(this, 5000L)
                        return
                    }
                    mainHandler.postDelayed(this, 1000L)
                    return
                }
                if (sleepGraceUntilMs > 0L) {
                    if (now >= sleepGraceUntilMs) {
                        sleepGraceUntilMs = 0L
                        syncShakeDetectorState()
                        stopSleepTicker()
                        return
                    }
                    mainHandler.postDelayed(this, 5000L)
                    return
                }
                stopSleepTicker()
            }
        }
        sleepTickRunnable = r
        mainHandler.post(r)
    }

    private fun handleChapterBoundaryReached(p: ExoPlayer) {
        if (sleepActive && sleepMode == "end_of_chapter") {
            cancelNativeSleepTimer(fromUser = false)
            p.pause()
            eventListener?.onStateChanged()
            return
        }
        if (repeatModeStr == "file" && (repeatCountLimit <= 0 || fileRepeatDone < repeatCountLimit - 1)) {
            fileRepeatDone += 1
            resetOutroGuard()
            val chapterDur = if (currentTrackDurationMs > 0L) {
                currentTrackDurationMs
            } else {
                p.duration.takeIf { it > 0L }?.let { (it - currentOffsetMs).coerceAtLeast(0L) } ?: 0L
            }
            val chapterEnd = currentOffsetMs + chapterDur
            val rawIntro = currentOffsetMs + skipIntroSec * 1000L
            val safeIntro = if (chapterDur > 1000L) rawIntro.coerceIn(currentOffsetMs, (chapterEnd - 1000L).coerceAtLeast(currentOffsetMs)) else currentOffsetMs
            p.seekTo(safeIntro)
            p.play()
        } else {
            fileRepeatDone = 0
            eventListener?.onChapterEnded()
        }
    }

    private fun startOutroMonitor() {
        outroTickRunnable?.let { mainHandler.removeCallbacks(it) }
        val r = object : Runnable {
            override fun run() {
                val p = player
                if (p != null && p.isPlaying) {
                    val chapterDur = if (currentTrackDurationMs > 0L) {
                        currentTrackDurationMs
                    } else {
                        p.duration.takeIf { it > 0L }?.let { (it - currentOffsetMs).coerceAtLeast(0L) } ?: 0L
                    }
                    val chapterEnd = currentOffsetMs + chapterDur

                    // Unclipped multi-chapter M4B/M4A fallback boundary detection (including Chapter 0!)
                    val isMultiChapterTrack = currentOffsetMs > 0L || (p.duration > 0L && p.duration > chapterDur + 1000L)
                    if (chapterDur > 0L && isMultiChapterTrack && !currentIsClipped &&
                        p.currentPosition >= chapterEnd - 250L && lastOutroSkippedPos != chapterEnd
                    ) {
                        lastOutroSkippedPos = chapterEnd
                        handleChapterBoundaryReached(p)
                    } else {
                        val skipOutroAllowed = repeatModeStr != "file" && !(sleepActive && sleepMode == "end_of_chapter")
                        if (skipOutroSec > 0 && skipOutroAllowed && chapterDur > skipOutroSec * 1000L + 5000L) {
                            val threshold = chapterEnd - skipOutroSec * 1000L
                            if (p.currentPosition >= threshold && lastOutroSkippedPos != chapterEnd) {
                                lastOutroSkippedPos = chapterEnd
                                eventListener?.onChapterEnded()
                            }
                        }
                    }
                }
                mainHandler.postDelayed(this, 1000L)
            }
        }
        outroTickRunnable = r
        mainHandler.postDelayed(r, 1000L)
    }

    private fun executeMappedAction(action: String) {
        val p = player ?: return
        when (action) {
            "play_pause" -> if (p.isPlaying) { lastPausedAtMs = System.currentTimeMillis(); p.pause(); recordHistory("pause") } else applySmartResume()
            "seek_back" -> { lastPausedAtMs = 0L; val t = (p.currentPosition - skipBackSec * 1000L).coerceAtLeast(currentOffsetMs); recordHistory("seek"); p.seekTo(t) }
            "seek_back_big" -> { lastPausedAtMs = 0L; val t = (p.currentPosition - skipBigBackSec * 1000L).coerceAtLeast(currentOffsetMs); recordHistory("seek"); p.seekTo(t) }
            "seek_fwd" -> { lastPausedAtMs = 0L; recordHistory("seek"); p.seekTo(p.currentPosition + skipForwardSec * 1000L) }
            "seek_fwd_big" -> { lastPausedAtMs = 0L; recordHistory("seek"); p.seekTo(p.currentPosition + skipBigForwardSec * 1000L) }
            "prev_chapter" -> eventListener?.onRemoteAction("prev")
            "next_chapter" -> eventListener?.onRemoteAction("next")
            "bookmark" -> eventListener?.onRemoteAction("bookmark")
            "toggle_speed" -> eventListener?.onRemoteAction("toggleSpeed")
        }
        eventListener?.onStateChanged()
    }

    private fun isAllowedBrowserCaller(controller: MediaSession.ControllerInfo): Boolean {
        if (controller.uid == Process.myUid()) return true
        val s = mediaLibrarySession
        if (s != null) {
            if (s.isMediaNotificationController(controller) ||
                s.isAutoCompanionController(controller) ||
                s.isAutomotiveController(controller)
            ) {
                return true
            }
        }
        val pkg = controller.packageName
        if (pkg in TRUSTED_SYSTEM_CONTROLLERS) return true
        return readAllowedCallersFromXml().contains(pkg)
    }

    private fun readAllowedCallersFromXml(): Set<String> {
        val out = mutableSetOf<String>()
        try {
            val parser = resources.getXml(R.xml.allowed_media_browser_callers)
            var event = parser.eventType
            while (event != org.xmlpull.v1.XmlPullParser.END_DOCUMENT) {
                if (event == org.xmlpull.v1.XmlPullParser.START_TAG && parser.name == "signature") {
                    parser.getAttributeValue(null, "package")?.let { out.add(it) }
                }
                event = parser.next()
            }
        } catch (_: Throwable) {}
        return out
    }

    override fun onCreate() {
        super.onCreate()
        instance = this
        VibeServiceActions.denoiseResetHook = { audioProcessor.resetDenoiseBypass() }
        ensureNotificationChannel()

        serviceShakeDetector = ShakeDetector(this) {
            if (sleepActive || (sleepGraceUntilMs > 0L && System.currentTimeMillis() < sleepGraceUntilMs)) {
                TactileChimes.playSleepReset()
                startNativeSleepTimer(15, false)
                if (player?.isPlaying != true) applySmartResume()
                eventListener?.onShakeReset()
            }
        }

        setMediaNotificationProvider(
            DefaultMediaNotificationProvider.Builder(this)
                .setNotificationId(NOTIFICATION_ID)
                .setChannelId(NOTIFICATION_CHANNEL_ID)
                .build()
        )
        val renderersFactory = object : DefaultRenderersFactory(this) {
            override fun buildAudioSink(
                context: Context,
                enableFloatOutput: Boolean,
                enableAudioTrackPlaybackParams: Boolean
            ): AudioSink {
                // Force PCM 16-bit so VibeAudioProcessor is never bypassed by float output
                return DefaultAudioSink.Builder(context)
                    .setAudioProcessors(arrayOf(audioProcessor))
                    .setEnableFloatOutput(false)
                    .setEnableAudioTrackPlaybackParams(enableAudioTrackPlaybackParams)
                    .build()
            }
        }

        val audioAttrs = AudioAttributes.Builder()
            .setUsage(C.USAGE_MEDIA)
            .setContentType(C.AUDIO_CONTENT_TYPE_SPEECH)
            .build()

        val extractorsFactory = DefaultExtractorsFactory()
            .setMp3ExtractorFlags(Mp3Extractor.FLAG_ENABLE_CONSTANT_BITRATE_SEEKING)
        val exo = ExoPlayer.Builder(this, renderersFactory)
            .setMediaSourceFactory(DefaultMediaSourceFactory(this, extractorsFactory))
            .setAudioAttributes(audioAttrs, true)
            .setHandleAudioBecomingNoisy(true)
            .setWakeMode(C.WAKE_MODE_NETWORK)
            .setSeekBackIncrementMs(skipBackSec * 1000L)
            .setSeekForwardIncrementMs(skipForwardSec * 1000L)
            .build()

        exo.addListener(object : Player.Listener {
            override fun onAudioSessionIdChanged(audioSessionId: Int) {
                dsp.attachToSession(audioSessionId)
            }

            override fun onMediaItemTransition(mediaItem: MediaItem?, reason: Int) {
                resetOutroGuard()
                persistLastPlaybackSnapshot()
            }

            override fun onPositionDiscontinuity(
                oldPosition: Player.PositionInfo,
                newPosition: Player.PositionInfo,
                reason: Int
            ) {
                if (reason == Player.DISCONTINUITY_REASON_SEEK || reason == Player.DISCONTINUITY_REASON_SEEK_ADJUSTMENT) {
                    resetOutroGuard()
                }
            }

            override fun onPlaybackStateChanged(playbackState: Int) {
                if (playbackState == Player.STATE_READY) {
                    eventListener?.onPlaybackReady()
                }
                if (playbackState == Player.STATE_ENDED) {
                    handleChapterBoundaryReached(exo)
                    eventListener?.onStateChanged()
                    return
                }
                eventListener?.onStateChanged()
            }

            override fun onIsPlayingChanged(isPlaying: Boolean) {
                if (!isPlaying && exo.playbackState == Player.STATE_READY) {
                    lastPausedAtMs = System.currentTimeMillis()
                }
                persistLastPlaybackSnapshot()
                refreshBluetoothRouting()
                eventListener?.onStateChanged()
            }

            override fun onPlaybackParametersChanged(playbackParameters: PlaybackParameters) {
                eventListener?.onStateChanged()
            }

            override fun onPlayerError(error: PlaybackException) {
                val safeMsg = sanitizeErrorMessage(error.localizedMessage ?: "Audio playback error (${error.errorCodeName})")
                eventListener?.onError(safeMsg)
                eventListener?.onStateChanged()
            }
        })

        player = exo

        val forwardingPlayer = object : ForwardingPlayer(exo) {
            override fun getSeekBackIncrement(): Long = skipBackSec * 1000L
            override fun getSeekForwardIncrement(): Long = skipForwardSec * 1000L
            override fun seekBack() = executeMappedAction("seek_back")
            override fun seekForward() = executeMappedAction("seek_fwd")
        }

        val rewButton = CommandButton.Builder(CommandButton.ICON_SKIP_BACK)
            .setDisplayName(getString(R.string.widget_rewind_desc))
            .setSessionCommand(SessionCommand(CMD_REWIND, Bundle.EMPTY))
            .build()
        val fwdButton = CommandButton.Builder(CommandButton.ICON_SKIP_FORWARD)
            .setDisplayName(getString(R.string.widget_forward_desc))
            .setSessionCommand(SessionCommand(CMD_FORWARD, Bundle.EMPTY))
            .build()

        mediaLibrarySession = MediaLibrarySession.Builder(this, forwardingPlayer, AutoLibraryCallback())
            .setSessionActivity(buildLaunchPendingIntent())
            .setMediaButtonPreferences(ImmutableList.of(rewButton, fwdButton))
            .build()

        try {
            registerReceiver(noisyReceiver, IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY))
        } catch (_: Throwable) {}
        try {
            val am = getSystemService(Context.AUDIO_SERVICE) as AudioManager
            am.registerAudioDeviceCallback(audioDeviceCallback, mainHandler)
            refreshBluetoothRouting()
        } catch (_: Throwable) {}
        startOutroMonitor()
    }

    private fun isAuthorizedServiceAction(intent: Intent, action: String): Boolean {
        val prefs = getSharedPreferences(AUTO_PREFS, Context.MODE_PRIVATE)
        val provided = intent.getStringExtra("token").orEmpty()
        val providedBytes = provided.toByteArray(Charsets.UTF_8)
        val internalSecret = prefs.getString("internal_widget_secret", "").orEmpty()
        if (internalSecret.isNotEmpty() &&
            java.security.MessageDigest.isEqual(providedBytes, internalSecret.toByteArray(Charsets.UTF_8))
        ) {
            return true
        }
        val requiredToken = prefs.getString("tasker_token", "").orEmpty().trim()
        if (requiredToken.isNotEmpty()) {
            return java.security.MessageDigest.isEqual(providedBytes, requiredToken.toByteArray(Charsets.UTF_8))
        }
        val requireTokenForAll = prefs.getBoolean("tasker_require_token", true)
        if (requireTokenForAll) return false
        // Fail closed for destructive ACTION_EXIT even if user explicitly opens non-exit actions
        return action != ACTION_EXIT
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        // Android 15 FGS crash guard: satisfy startForeground() before rejecting unauthorized intents
        ensureForegroundPlaceholder()

        val action = intent?.action
        val isTaskerAction = action != null && action.startsWith("com.vibeaudio.app.ACTION_")
        if (isTaskerAction && intent != null && !isAuthorizedServiceAction(intent, action!!)) {
            val sleepArmed = getSharedPreferences("vibeaudio_sleep", MODE_PRIVATE).getBoolean("active", false)
            if (isForegroundStarted && !sleepArmed && player?.isPlaying != true && player?.playWhenReady != true) {
                if (stopSelfResult(startId)) {
                    try {
                        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
                    } catch (_: Throwable) {}
                    isForegroundStarted = false
                }
            }
            return START_NOT_STICKY
        }

        val p = player
        if (action != null && p != null) {
            when (action) {
                ACTION_PLAY_PAUSE -> executeMappedAction("play_pause")
                ACTION_PLAY -> applySmartResume()
                ACTION_PAUSE -> { lastPausedAtMs = System.currentTimeMillis(); p.pause(); recordHistory("pause") }
                ACTION_REW_SMALL -> executeMappedAction("seek_back")
                ACTION_REW_BIG -> executeMappedAction("seek_back_big")
                ACTION_FWD_SMALL -> executeMappedAction("seek_fwd")
                ACTION_FWD_BIG -> executeMappedAction("seek_fwd_big")
                ACTION_PREV_CHAPTER -> executeMappedAction("prev_chapter")
                ACTION_NEXT_CHAPTER -> executeMappedAction("next_chapter")
                ACTION_ADD_BOOKMARK -> executeMappedAction("bookmark")
                ACTION_SLEEP_ON -> startNativeSleepTimer(30, false)
                ACTION_SLEEP_OFF -> cancelNativeSleepTimer(fromUser = true)
                ACTION_TOGGLE_SPEED -> executeMappedAction("toggle_speed")
                ACTION_EXIT -> {
                    cancelNativeSleepTimer(fromUser = false)
                    p.pause()
                    ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
                    isForegroundStarted = false
                    stopSelf()
                    return START_NOT_STICKY
                }
            }
        }
        return super.onStartCommand(intent, flags, startId)
    }

    private fun loadCachedBooks(): List<JSONObject> {
        val raw = getSharedPreferences(AUTO_PREFS, Context.MODE_PRIVATE).getString("books_json", "[]") ?: "[]"
        if (raw == cachedBooksJsonRaw) return cachedBooksList
        val parsed = mutableListOf<JSONObject>()
        try {
            val arr = JSONArray(raw)
            for (i in 0 until arr.length()) {
                arr.optJSONObject(i)?.let { parsed.add(it) }
            }
        } catch (_: Throwable) {}
        cachedBooksJsonRaw = raw
        cachedBooksList = parsed
        return parsed
    }

    private fun readAutoLibraryItems(
        categoryFilter: String?,
        query: String? = null,
        page: Int = 0,
        pageSize: Int = 50,
        unbounded: Boolean = false
    ): List<MediaItem> {
        val source = loadCachedBooks()
        val q = query?.trim()?.lowercase().orEmpty()
        val safePage = page.coerceAtLeast(0)
        val safeSize = if (unbounded) source.size.coerceAtLeast(1) else pageSize.coerceIn(1, 50)
        val filtered = source.filter { obj ->
            val status = obj.optString("status", "new")
            if (categoryFilter != null && status != categoryFilter) return@filter false
            if (q.isNotEmpty()) {
                val title = obj.optString("title", "").lowercase()
                val author = obj.optString("author", "").lowercase()
                if (!title.contains(q) && !author.contains(q)) return@filter false
            }
            true
        }
        val from = (safePage * safeSize).coerceAtMost(filtered.size)
        val to = (from + safeSize).coerceAtMost(filtered.size)
        val out = mutableListOf<MediaItem>()
        for (i in from until to) {
            val obj = filtered[i]
            val sourceKind = obj.optString("sourceKind", "cloud")
            val title = obj.optString("title", "Audiobook")
            val author = obj.optString("author", "")
            val url = obj.optString("url", "")
            val cover = obj.optString("cover", "")
            val meta = MediaMetadata.Builder()
                .setTitle(title)
                .setArtist(author)
                .setIsBrowsable(false)
                .setIsPlayable(url.isNotBlank())
                .apply {
                    if (cover.startsWith("https://") ||
                        cover.startsWith("content://") ||
                        (sourceKind != "cloud" && SafeUriResolver.resolveAllowedCoverFile(this@Media3AudioService, cover) != null)
                    ) {
                        setArtworkUri(Uri.parse(cover))
                    }
                }
                .build()
            out.add(
                MediaItem.Builder()
                    .setMediaId(obj.optString("bookId", "book_$i"))
                    .setUri(if (url.isNotBlank()) Uri.parse(url) else Uri.EMPTY)
                    .setMediaMetadata(meta)
                    .build()
            )
        }
        return out
    }

    private inner class AutoLibraryCallback : MediaLibrarySession.Callback {
        override fun onConnect(
            session: MediaSession,
            controller: MediaSession.ControllerInfo
        ): MediaSession.ConnectionResult {
            if (!isAllowedBrowserCaller(controller)) {
                return MediaSession.ConnectionResult.reject()
            }
            if (session.isAutoCompanionController(controller) || session.isAutomotiveController(controller)) {
                autoSessionConnected = true
                if (sleepOffInAuto && sleepActive) cancelNativeSleepTimer()
            }
            val sessionCommands = MediaSession.ConnectionResult.DEFAULT_SESSION_AND_LIBRARY_COMMANDS.buildUpon()
                .add(SessionCommand(CMD_REWIND, Bundle.EMPTY))
                .add(SessionCommand(CMD_FORWARD, Bundle.EMPTY))
                .build()
            return MediaSession.ConnectionResult.AcceptedResultBuilder(session)
                .setAvailableSessionCommands(sessionCommands)
                .build()
        }

        override fun onDisconnected(session: MediaSession, controller: MediaSession.ControllerInfo) {
            if (session.isAutoCompanionController(controller) || session.isAutomotiveController(controller)) {
                autoSessionConnected = false
            }
            super.onDisconnected(session, controller)
        }

        override fun onCustomCommand(
            session: MediaSession,
            controller: MediaSession.ControllerInfo,
            customCommand: SessionCommand,
            args: Bundle
        ): ListenableFuture<SessionResult> {
            when (customCommand.customAction) {
                CMD_REWIND -> executeMappedAction("seek_back")
                CMD_FORWARD -> executeMappedAction("seek_fwd")
            }
            return Futures.immediateFuture(SessionResult(SessionResult.RESULT_SUCCESS))
        }

        override fun onAddMediaItems(
            mediaSession: MediaSession,
            controller: MediaSession.ControllerInfo,
            mediaItems: MutableList<MediaItem>
        ): ListenableFuture<MutableList<MediaItem>> {
            val catalog = readAutoLibraryItems(null, null, 0, Int.MAX_VALUE, unbounded = true).associateBy { it.mediaId }
            val resolved = mediaItems.map { item ->
                if (item.localConfiguration?.uri != null && item.localConfiguration?.uri != Uri.EMPTY) item
                else catalog[item.mediaId] ?: item
            }.toMutableList()
            return Futures.immediateFuture(resolved)
        }

        override fun onSetMediaItems(
            mediaSession: MediaSession,
            controller: MediaSession.ControllerInfo,
            mediaItems: MutableList<MediaItem>,
            startIndex: Int,
            startPositionMs: Long
        ): ListenableFuture<MediaSession.MediaItemsWithStartPosition> {
            val catalog = readAutoLibraryItems(null, null, 0, Int.MAX_VALUE, unbounded = true).associateBy { it.mediaId }
            val resolved = mediaItems.map { item ->
                if (item.localConfiguration?.uri != null && item.localConfiguration?.uri != Uri.EMPTY) item
                else catalog[item.mediaId] ?: item
            }
            return Futures.immediateFuture(
                MediaSession.MediaItemsWithStartPosition(resolved, startIndex.coerceAtLeast(0), startPositionMs)
            )
        }

        override fun onGetLibraryRoot(
            session: MediaLibrarySession,
            browser: MediaSession.ControllerInfo,
            params: LibraryParams?
        ): ListenableFuture<LibraryResult<MediaItem>> {
            val root = MediaItem.Builder()
                .setMediaId(ROOT_ID)
                .setMediaMetadata(
                    MediaMetadata.Builder()
                        .setTitle("VibeAudio")
                        .setIsBrowsable(true)
                        .setIsPlayable(false)
                        .build()
                )
                .build()
            return Futures.immediateFuture(LibraryResult.ofItem(root, params))
        }

        override fun onPlaybackResumption(
            mediaSession: MediaSession,
            controller: MediaSession.ControllerInfo
        ): ListenableFuture<MediaSession.MediaItemsWithStartPosition> {
            val restored = restoreLastPlaybackItem()
                ?: return Futures.immediateFailedFuture(IllegalStateException("No previous playback item"))
            return Futures.immediateFuture(restored)
        }

        override fun onGetChildren(
            session: MediaLibrarySession,
            browser: MediaSession.ControllerInfo,
            parentId: String,
            page: Int,
            pageSize: Int,
            params: LibraryParams?
        ): ListenableFuture<LibraryResult<ImmutableList<MediaItem>>> {
            val items = when (parentId) {
                ROOT_ID -> listOf(
                    categoryItem(STARTED_ID, "Started Books"),
                    categoryItem(NEW_ID, "New Books"),
                    categoryItem(FINISHED_ID, "Finished Books")
                )
                STARTED_ID -> readAutoLibraryItems("started", null, page, pageSize)
                NEW_ID -> readAutoLibraryItems("new", null, page, pageSize)
                FINISHED_ID -> readAutoLibraryItems("finished", null, page, pageSize)
                else -> emptyList()
            }
            return Futures.immediateFuture(LibraryResult.ofItemList(ImmutableList.copyOf(items), params))
        }

        override fun onSearch(
            session: MediaLibrarySession,
            browser: MediaSession.ControllerInfo,
            query: String,
            params: LibraryParams?
        ): ListenableFuture<LibraryResult<Void>> {
            val count = readAutoLibraryItems(null, query, 0, Int.MAX_VALUE, unbounded = true).size
            session.notifySearchResultChanged(browser, query, count, params)
            return Futures.immediateFuture(LibraryResult.ofVoid(params))
        }

        override fun onGetSearchResult(
            session: MediaLibrarySession,
            browser: MediaSession.ControllerInfo,
            query: String,
            page: Int,
            pageSize: Int,
            params: LibraryParams?
        ): ListenableFuture<LibraryResult<ImmutableList<MediaItem>>> {
            val matches = readAutoLibraryItems(null, query, page, pageSize)
            return Futures.immediateFuture(LibraryResult.ofItemList(ImmutableList.copyOf(matches), params))
        }

        override fun onMediaButtonEvent(
            session: MediaSession,
            controllerInfo: MediaSession.ControllerInfo,
            mediaButtonEvent: Intent
        ): Boolean {
            val keyEvent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                mediaButtonEvent.getParcelableExtra(Intent.EXTRA_KEY_EVENT, KeyEvent::class.java)
            } else {
                @Suppress("DEPRECATION")
                mediaButtonEvent.getParcelableExtra(Intent.EXTRA_KEY_EVENT)
            } ?: return super.onMediaButtonEvent(session, controllerInfo, mediaButtonEvent)

            if (keyEvent.flags and KeyEvent.FLAG_CANCELED != 0) return true

            when (keyEvent.keyCode) {
                KeyEvent.KEYCODE_MEDIA_PLAY -> {
                    if (keyEvent.action == KeyEvent.ACTION_UP) return true
                    if (keyEvent.action == KeyEvent.ACTION_DOWN) {
                        if (keyEvent.repeatCount > 0) return true
                        if (player?.isPlaying != true) applySmartResume()
                        eventListener?.onStateChanged()
                        return true
                    }
                }
                KeyEvent.KEYCODE_HEADSETHOOK, KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE -> {
                    if (keyEvent.action == KeyEvent.ACTION_UP) return true
                    if (keyEvent.action == KeyEvent.ACTION_DOWN) {
                        if (keyEvent.repeatCount > 0) return true
                        headsetClickCount += 1
                        headsetFlushRunnable?.let { mainHandler.removeCallbacks(it) }
                        try {
                            if (headsetWakeLock == null) {
                                val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
                                headsetWakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "vibeaudio:headset").apply {
                                    setReferenceCounted(false)
                                }
                            }
                            headsetWakeLock?.acquire(600L)
                        } catch (_: Throwable) {}
                        val runnable = Runnable {
                            val count = headsetClickCount
                            headsetClickCount = 0
                            when (count) {
                                1 -> executeMappedAction("play_pause")
                                2 -> { TactileChimes.playHeadsetTick(2); executeMappedAction(headsetDoubleAction); eventListener?.onHeadsetMultiPress(2, headsetDoubleAction) }
                                3 -> { TactileChimes.playHeadsetTick(3); executeMappedAction(headsetTripleAction); eventListener?.onHeadsetMultiPress(3, headsetTripleAction) }
                                else -> { TactileChimes.playHeadsetTick(4); executeMappedAction(headsetQuadAction); eventListener?.onHeadsetMultiPress(4, headsetQuadAction) }
                            }
                            try { if (headsetWakeLock?.isHeld == true) headsetWakeLock?.release() } catch (_: Throwable) {}
                        }
                        headsetFlushRunnable = runnable
                        mainHandler.postDelayed(runnable, 420L)
                        return true
                    }
                }
                KeyEvent.KEYCODE_MEDIA_NEXT -> {
                    if (keyEvent.action == KeyEvent.ACTION_UP) return true
                    if (keyEvent.action == KeyEvent.ACTION_DOWN) {
                        if (keyEvent.repeatCount > 0) return true
                        val swap = btSwapButtons && audioProcessor.isBluetoothActive && !autoSessionConnected
                        executeMappedAction(if (swap) "seek_back" else "seek_fwd")
                        return true
                    }
                }
                KeyEvent.KEYCODE_MEDIA_PREVIOUS -> {
                    if (keyEvent.action == KeyEvent.ACTION_UP) return true
                    if (keyEvent.action == KeyEvent.ACTION_DOWN) {
                        if (keyEvent.repeatCount > 0) return true
                        val swap = btSwapButtons && audioProcessor.isBluetoothActive && !autoSessionConnected
                        executeMappedAction(if (swap) "seek_fwd" else "seek_back")
                        return true
                    }
                }
            }
            return super.onMediaButtonEvent(session, controllerInfo, mediaButtonEvent)
        }

        private fun categoryItem(id: String, title: String): MediaItem =
            MediaItem.Builder()
                .setMediaId(id)
                .setMediaMetadata(
                    MediaMetadata.Builder()
                        .setTitle(title)
                        .setIsBrowsable(true)
                        .setIsPlayable(false)
                        .build()
                )
                .build()
    }

    override fun onGetSession(controllerInfo: MediaSession.ControllerInfo): MediaLibrarySession? {
        return mediaLibrarySession
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        val p = player
        if (p == null || !p.playWhenReady || p.mediaItemCount == 0) {
            stopSelf()
        }
    }

    override fun onDestroy() {
        headsetFlushRunnable?.let { mainHandler.removeCallbacks(it) }
        outroTickRunnable?.let { mainHandler.removeCallbacks(it) }
        try { if (headsetWakeLock?.isHeld == true) headsetWakeLock?.release() } catch (_: Throwable) {}
        headsetWakeLock = null
        stopSleepTicker()
        serviceShakeDetector?.setActive(false)
        try { unregisterReceiver(noisyReceiver) } catch (_: Throwable) {}
        try {
            val am = getSystemService(Context.AUDIO_SERVICE) as AudioManager
            am.unregisterAudioDeviceCallback(audioDeviceCallback)
        } catch (_: Throwable) {}
        VibeServiceActions.denoiseResetHook = null
        synchronized(VibeAiPlugin.denoiserLock) {
            if (!VibeAiPlugin.isPluginAlive) {
                VibeAiPlugin.activeDenoiser?.release()
                VibeAiPlugin.activeDenoiser = null
            }
            if (instance === this) instance = null
        }
        dsp.release()
        mediaLibrarySession?.release()
        mediaLibrarySession = null
        player?.release()
        player = null
        isForegroundStarted = false
        super.onDestroy()
    }

    interface ServiceEventListener {
        fun onStateChanged()
        fun onPlaybackReady() {}
        fun onChapterEnded()
        fun onRemoteAction(cmd: String)
        fun onHistoryEvent(entry: HistoryRecord)
        fun onAutoRewindApplied(rewindMs: Long, pauseGapMs: Long, previousPosMs: Long)
        fun onHeadsetMultiPress(count: Int, action: String)
        fun onSleepStateChanged(active: Boolean, mode: String, endsAtMs: Long, graceUntilMs: Long)
        fun onShakeReset()
        fun onError(message: String)
    }

    companion object {
        const val AUTO_PREFS = VibeServiceActions.AUTO_PREFS
        const val ROOT_ID = VibeServiceActions.ROOT_ID
        const val STARTED_ID = VibeServiceActions.STARTED_ID
        const val NEW_ID = VibeServiceActions.NEW_ID
        const val FINISHED_ID = VibeServiceActions.FINISHED_ID
        const val NOTIFICATION_CHANNEL_ID = VibeServiceActions.NOTIFICATION_CHANNEL_ID
        const val NOTIFICATION_ID = VibeServiceActions.NOTIFICATION_ID

        const val CMD_REWIND = "com.vibeaudio.app.CMD_REWIND"
        const val CMD_FORWARD = "com.vibeaudio.app.CMD_FORWARD"

        const val ACTION_PLAY_PAUSE = VibeServiceActions.ACTION_PLAY_PAUSE
        const val ACTION_PLAY = VibeServiceActions.ACTION_PLAY
        const val ACTION_PAUSE = VibeServiceActions.ACTION_PAUSE
        const val ACTION_REW_SMALL = VibeServiceActions.ACTION_REW_SMALL
        const val ACTION_REW_BIG = VibeServiceActions.ACTION_REW_BIG
        const val ACTION_FWD_SMALL = VibeServiceActions.ACTION_FWD_SMALL
        const val ACTION_FWD_BIG = VibeServiceActions.ACTION_FWD_BIG
        const val ACTION_PREV_CHAPTER = VibeServiceActions.ACTION_PREV_CHAPTER
        const val ACTION_NEXT_CHAPTER = VibeServiceActions.ACTION_NEXT_CHAPTER
        const val ACTION_ADD_BOOKMARK = VibeServiceActions.ACTION_ADD_BOOKMARK
        const val ACTION_SLEEP_ON = VibeServiceActions.ACTION_SLEEP_ON
        const val ACTION_SLEEP_OFF = VibeServiceActions.ACTION_SLEEP_OFF
        const val ACTION_TOGGLE_SPEED = VibeServiceActions.ACTION_TOGGLE_SPEED
        const val ACTION_EXIT = VibeServiceActions.ACTION_EXIT

        private val TRUSTED_SYSTEM_CONTROLLERS = setOf(
            "com.android.systemui",
            "com.android.bluetooth",
            "com.google.android.bluetooth",
            "com.google.android.projection.gearhead",
            "com.android.car.media"
        )

        @Volatile var instance: Media3AudioService? = null
        @Volatile private var eventListenerRef: java.lang.ref.WeakReference<ServiceEventListener>? = null
        var eventListener: ServiceEventListener?
            get() = eventListenerRef?.get()
            set(value) {
                eventListenerRef = value?.let { java.lang.ref.WeakReference(it) }
            }
    }
}
