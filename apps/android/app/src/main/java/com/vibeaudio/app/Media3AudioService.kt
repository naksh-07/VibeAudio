package com.vibeaudio.app

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.media.AudioManager
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.PlaybackParameters
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.session.MediaSession
import androidx.media3.session.MediaSessionService

/**
 * Foreground MediaSessionService running native AndroidX Media3 ExoPlayer.
 * Survives screen-off, app minimization, and OEM battery savers.
 * Handles AudioFocus (calls/ducking), headset unplug (ACTION_AUDIO_BECOMING_NOISY),
 * pitch-preserved speed, Skip Silence, Equalizer, and LoudnessEnhancer.
 */
@UnstableApi
class Media3AudioService : MediaSessionService() {
    var player: ExoPlayer? = null
        private set
    private var mediaSession: MediaSession? = null
    val dsp = AudioDspManager()

    private val noisyReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            if (intent?.action == AudioManager.ACTION_AUDIO_BECOMING_NOISY) {
                player?.pause()
            }
        }
    }

    override fun onCreate() {
        super.onCreate()
        instance = this

        val audioAttrs = AudioAttributes.Builder()
            .setUsage(C.USAGE_MEDIA)
            .setContentType(C.AUDIO_CONTENT_TYPE_SPEECH)
            .build()

        val exo = ExoPlayer.Builder(this)
            .setAudioAttributes(audioAttrs, true) // Automatic AudioFocus handling
            .setHandleAudioBecomingNoisy(true)
            .setSeekBackIncrementMs(15_000L)
            .setSeekForwardIncrementMs(30_000L)
            .build()

        exo.addListener(object : Player.Listener {
            override fun onAudioSessionIdChanged(audioSessionId: Int) {
                dsp.attachToSession(audioSessionId)
            }

            override fun onPlaybackStateChanged(playbackState: Int) {
                if (playbackState == Player.STATE_ENDED) {
                    eventListener?.onChapterEnded()
                }
                eventListener?.onStateChanged()
            }

            override fun onIsPlayingChanged(isPlaying: Boolean) {
                eventListener?.onStateChanged()
            }

            override fun onPlaybackParametersChanged(playbackParameters: PlaybackParameters) {
                eventListener?.onStateChanged()
            }
        })

        player = exo
        mediaSession = MediaSession.Builder(this, exo).build()

        try {
            registerReceiver(noisyReceiver, IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY))
        } catch (_: Throwable) {}
    }

    override fun onGetSession(controllerInfo: MediaSession.ControllerInfo): MediaSession? {
        return mediaSession
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        val p = player
        if (p == null || !p.playWhenReady || p.mediaItemCount == 0) {
            stopSelf()
        }
    }

    override fun onDestroy() {
        try {
            unregisterReceiver(noisyReceiver)
        } catch (_: Throwable) {}
        dsp.release()
        mediaSession?.release()
        mediaSession = null
        player?.release()
        player = null
        if (instance === this) instance = null
        super.onDestroy()
    }

    interface ServiceEventListener {
        fun onStateChanged()
        fun onChapterEnded()
    }

    companion object {
        @Volatile
        var instance: Media3AudioService? = null
        @Volatile
        var eventListener: ServiceEventListener? = null
    }
}
