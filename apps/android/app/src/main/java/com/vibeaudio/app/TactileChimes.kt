package com.vibeaudio.app

import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioTrack
import java.util.concurrent.Executors
import kotlin.math.PI
import kotlin.math.exp
import kotlin.math.sin

/**
 * Clean-room procedural soft sine chime synthesizer (zero proprietary .ogg assets).
 * Uses a single daemon executor so rapid presses never spawn unbounded threads.
 */
object TactileChimes {
    @Volatile var enabled: Boolean = true
    private val executor = Executors.newSingleThreadExecutor { r ->
        Thread(r, "vibeaudio-chime").apply { isDaemon = true }
    }

    fun playFadeoutWarning() = playPattern(listOf(523.25 to 180))
    fun playSleepReset() = playPattern(listOf(440.0 to 110, 659.25 to 160))
    fun playHeadsetTick(count: Int) {
        val tones = List(count.coerceIn(1, 4)) { idx -> (587.33 + idx * 80.0) to 70 }
        playPattern(tones)
    }

    private fun playPattern(notes: List<Pair<Double, Int>>) {
        if (!enabled) return
        executor.execute {
            var track: AudioTrack? = null
            try {
                val sampleRate = 24_000
                val totalSamples = notes.sumOf { (it.second * sampleRate) / 1000 + 800 }
                val pcm = ShortArray(totalSamples)
                var cursor = 0
                for ((freq, durMs) in notes) {
                    val count = (durMs * sampleRate) / 1000
                    for (i in 0 until count) {
                        val t = i.toDouble() / sampleRate
                        val env = exp(-t * 14.0) * (i.toDouble() / 120.0).coerceAtMost(1.0)
                        val sample = sin(2.0 * PI * freq * t) * env * 0.24
                        if (cursor < pcm.size) pcm[cursor++] = (sample * 32767.0).toInt().toShort()
                    }
                    cursor = (cursor + 600).coerceAtMost(pcm.size)
                }
                track = AudioTrack.Builder()
                    .setAudioAttributes(
                        AudioAttributes.Builder()
                            .setUsage(AudioAttributes.USAGE_ASSISTANCE_SONIFICATION)
                            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                            .build()
                    )
                    .setAudioFormat(
                        AudioFormat.Builder()
                            .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                            .setSampleRate(sampleRate)
                            .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                            .build()
                    )
                    .setTransferMode(AudioTrack.MODE_STATIC)
                    .setBufferSizeInBytes(pcm.size * 2)
                    .build()
                if (track.state != AudioTrack.STATE_INITIALIZED) return@execute
                val written = track.write(pcm, 0, pcm.size)
                if (written <= 0) return@execute
                track.play()
                Thread.sleep(((written * 1000L) / sampleRate) + 60L)
            } catch (_: Throwable) {
                // Non-fatal tactile audio cue
            } finally {
                try {
                    track?.stop()
                } catch (_: Throwable) {}
                try {
                    track?.release()
                } catch (_: Throwable) {}
            }
        }
    }
}
