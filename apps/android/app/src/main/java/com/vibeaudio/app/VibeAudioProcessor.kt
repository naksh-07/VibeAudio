package com.vibeaudio.app

import androidx.media3.common.C
import androidx.media3.common.audio.AudioProcessor
import androidx.media3.common.audio.BaseAudioProcessor
import androidx.media3.common.util.UnstableApi
import com.vibeaudio.app.ai.VibeAiPlugin
import java.nio.ByteBuffer
import java.util.concurrent.atomic.AtomicLong
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sqrt

/**
 * Custom Media3 BaseAudioProcessor for audiobook mastering without OEM audiofx quirks:
 * - Proportional Smart Speed pause compression (`off` | `gentle` | `normal` | `aggressive`) with real `skippedSilenceMs` counter
 * - Mono downmix (L+R)/2
 * - Smooth L/R stereo balance (-1.0 .. +1.0)
 * - Lock-free XorShift32 ultra-low-level keepalive noise (-72 dBFS) preventing BT A2DP word clipping on mono & stereo
 */
@UnstableApi
class VibeAudioProcessor : BaseAudioProcessor() {
    data class Config(
        val monoEnabled: Boolean = false,
        val balance: Float = 0f,
        val antiBtClipEnabled: Boolean = false,
        val isBluetoothActive: Boolean = false,
        val smartSpeedLevel: String = "off"
    )

    @Volatile private var config: Config = Config()
    private val skippedSilenceSamples = AtomicLong(0L)
    @Volatile private var activeSampleRate: Int = 44_100
    private var smartFrameAccumSq = 0.0
    private var smartFrameCount = 0
    private var silenceRunFrames = 0
    private var keepPauseRatio = 1f
    private var skipResidue = 0f
    private var pinkState: Float = 0f
    private var rngState: Int = 0x5A3C7E19
    private var slowDenoiseStreak: Int = 0
    private var denoiseRetryCount: Int = 0
    private val maxDenoiseRetries: Int = 2
    @Volatile private var denoiseBypassed: Boolean = false
    private var denoiseBypassedUntilNanos: Long = 0L
    private var scratchMono = FloatArray(0)
    private var scratchL = FloatArray(0)
    private var scratchR = FloatArray(0)

    fun getTotalSkippedSilenceMs(): Long {
        val sr = activeSampleRate.coerceAtLeast(8_000)
        return (skippedSilenceSamples.get() * 1000L) / sr.toLong()
    }

    fun updateConfig(
        monoEnabled: Boolean = config.monoEnabled,
        balance: Float = config.balance,
        antiBtClipEnabled: Boolean = config.antiBtClipEnabled,
        isBluetoothActive: Boolean = config.isBluetoothActive,
        smartSpeedLevel: String = config.smartSpeedLevel
    ) {
        val normSmart = when (smartSpeedLevel) {
            "gentle", "normal", "aggressive" -> smartSpeedLevel
            else -> "off"
        }
        config = Config(monoEnabled, balance.coerceIn(-1f, 1f), antiBtClipEnabled, isBluetoothActive, normSmart)
    }

    var smartSpeedLevel: String
        get() = config.smartSpeedLevel
        set(value) { updateConfig(smartSpeedLevel = value) }

    var monoEnabled: Boolean
        get() = config.monoEnabled
        set(value) { updateConfig(monoEnabled = value) }

    var balance: Float
        get() = config.balance
        set(value) { updateConfig(balance = value) }

    var antiBtClipEnabled: Boolean
        get() = config.antiBtClipEnabled
        set(value) { updateConfig(antiBtClipEnabled = value) }

    var isBluetoothActive: Boolean
        get() = config.isBluetoothActive
        set(value) { updateConfig(isBluetoothActive = value) }

    // Fast lock-free XorShift32 returning [-1f, 1f]
    private fun nextNoiseSample(): Float {
        var x = rngState
        x = x xor (x shl 13)
        x = x xor (x ushr 17)
        x = x xor (x shl 5)
        rngState = x
        return (x.toFloat() / Int.MAX_VALUE.toFloat()) * 8.0f
    }

    fun resetDenoiseBypass() {
        slowDenoiseStreak = 0
        denoiseRetryCount = 0
        denoiseBypassed = false
        denoiseBypassedUntilNanos = 0L
    }

    private fun triggerDenoiseBypass() {
        denoiseBypassed = true
        val backoffSec = 15L * (1L shl denoiseRetryCount.coerceAtMost(4))
        denoiseBypassedUntilNanos = System.nanoTime() + backoffSec * 1_000_000_000L
    }

    private fun shouldKeepSmartSample(absMonoNorm: Float, level: String, sampleRate: Int): Boolean {
        if (level == "off") return true
        // Threshold (linear RMS), minimum natural pause before compressing, and fraction of excess pause dropped
        val threshold: Double
        val minPauseMs: Int
        val dropFraction: Float
        when (level) {
            "gentle" -> { threshold = 0.0079; minPauseMs = 380; dropFraction = 0.45f }   // ~-42 dBFS
            "normal" -> { threshold = 0.0126; minPauseMs = 280; dropFraction = 0.65f }   // ~-38 dBFS
            "aggressive" -> { threshold = 0.0200; minPauseMs = 200; dropFraction = 0.80f } // ~-34 dBFS
            else -> return true
        }
        val windowSamples = (sampleRate / 100).coerceAtLeast(80) // 10 ms RMS analysis window
        smartFrameAccumSq += (absMonoNorm * absMonoNorm).toDouble()
        smartFrameCount += 1
        if (smartFrameCount >= windowSamples) {
            val rms = sqrt(smartFrameAccumSq / smartFrameCount)
            smartFrameAccumSq = 0.0
            smartFrameCount = 0
            if (rms < threshold) {
                silenceRunFrames += 1
                val minFrames = (minPauseMs / 10).coerceAtLeast(10)
                keepPauseRatio = if (silenceRunFrames > minFrames) {
                    // Progressive compression: longer pauses compress slightly harder toward dropFraction
                    val extra = ((silenceRunFrames - minFrames) / 30f).coerceIn(0f, 1f)
                    1f - (dropFraction * (0.5f + 0.5f * extra))
                } else {
                    1f
                }
            } else {
                silenceRunFrames = 0
                keepPauseRatio = 1f
                skipResidue = 0f
            }
        }
        if (keepPauseRatio >= 0.999f) return true
        skipResidue += keepPauseRatio
        return if (skipResidue >= 1f) {
            skipResidue -= 1f
            true
        } else {
            skippedSilenceSamples.incrementAndGet()
            false
        }
    }

    override fun onFlush() {
        pinkState = 0f
        smartFrameAccumSq = 0.0
        smartFrameCount = 0
        silenceRunFrames = 0
        keepPauseRatio = 1f
        skipResidue = 0f
        VibeAiPlugin.activeDenoiser?.resetFilterState()
    }

    override fun onConfigure(inputAudioFormat: AudioProcessor.AudioFormat): AudioProcessor.AudioFormat {
        if (inputAudioFormat.encoding != C.ENCODING_PCM_16BIT) {
            return AudioProcessor.AudioFormat.NOT_SET
        }
        activeSampleRate = inputAudioFormat.sampleRate.coerceAtLeast(8_000)
        resetDenoiseBypass()
        pinkState = 0f
        smartFrameAccumSq = 0.0
        smartFrameCount = 0
        silenceRunFrames = 0
        keepPauseRatio = 1f
        skipResidue = 0f
        return inputAudioFormat
    }

    override fun queueInput(inputBuffer: ByteBuffer) {
        val remaining = inputBuffer.remaining()
        if (remaining == 0) return

        val snap = config
        val channels = inputAudioFormat.channelCount
        if (denoiseBypassed && denoiseRetryCount < maxDenoiseRetries && System.nanoTime() >= denoiseBypassedUntilNanos) {
            denoiseRetryCount += 1
            slowDenoiseStreak = 0
            denoiseBypassed = false
            denoiseBypassedUntilNanos = 0L
        }
        val denoiser = if (!denoiseBypassed) VibeAiPlugin.activeDenoiser else null
        val useDenoise = denoiser != null && denoiser.getMode() != "off"
        val addKeepalive = snap.antiBtClipEnabled && snap.isBluetoothActive
        val useSmart = snap.smartSpeedLevel != "off"
        val applyStereo = channels == 2 && (snap.monoEnabled || abs(snap.balance) > 0.02f)

        val out = replaceOutputBuffer(remaining)
        if (!addKeepalive && !applyStereo && !useDenoise && !useSmart) {
            out.put(inputBuffer)
            out.flip()
            return
        }

        if (channels == 1) {
            val frameCount = inputBuffer.remaining() / 2
            if (useDenoise && denoiser != null && frameCount > 0) {
                val t0 = System.nanoTime()
                if (scratchMono.size != frameCount) scratchMono = FloatArray(frameCount)
                val pcmF = scratchMono
                for (i in 0 until frameCount) pcmF[i] = inputBuffer.short.toFloat() / 32768f
                val cleaned = denoiser.process(pcmF, inputAudioFormat.sampleRate)
                val budgetMs = (frameCount * 1000.0) / inputAudioFormat.sampleRate.coerceAtLeast(8000)
                val tookMs = (System.nanoTime() - t0) / 1_000_000.0
                if (tookMs > budgetMs * 0.85) {
                    slowDenoiseStreak += 1
                    if (slowDenoiseStreak >= 3) {
                        triggerDenoiseBypass()
                    }
                } else {
                    slowDenoiseStreak = 0
                }
                for (i in 0 until frameCount) {
                    var sample = (if (i < cleaned.size) cleaned[i] else pcmF[i]) * 32768f
                    if (useSmart && !shouldKeepSmartSample(abs(sample) / 32768f, snap.smartSpeedLevel, activeSampleRate)) {
                        continue
                    }
                    if (addKeepalive) {
                        val white = nextNoiseSample()
                        pinkState = 0.92f * pinkState + 0.08f * white
                        sample += pinkState
                    }
                    out.putShort(min(32767f, max(-32768f, sample)).toInt().toShort())
                }
            } else {
                while (inputBuffer.remaining() >= 2) {
                    var sample = inputBuffer.short.toFloat()
                    if (useSmart && !shouldKeepSmartSample(abs(sample) / 32768f, snap.smartSpeedLevel, activeSampleRate)) {
                        continue
                    }
                    if (addKeepalive) {
                        val white = nextNoiseSample()
                        pinkState = 0.92f * pinkState + 0.08f * white
                        sample += pinkState
                    }
                    out.putShort(min(32767f, max(-32768f, sample)).toInt().toShort())
                }
            }
            if (inputBuffer.hasRemaining()) out.put(inputBuffer)
            out.flip()
            return
        }

        if (channels == 2) {
            val leftGain = if (snap.balance > 0f) max(0f, 1f - snap.balance) else 1f
            val rightGain = if (snap.balance < 0f) max(0f, 1f + snap.balance) else 1f
            val frameCount = inputBuffer.remaining() / 4
            var denoisedL: FloatArray? = null
            var denoisedR: FloatArray? = null
            var denoisedMid: FloatArray? = null

            if (useDenoise && denoiser != null && frameCount > 0) {
                val mark = inputBuffer.position()
                val t0 = System.nanoTime()
                if (snap.monoEnabled) {
                    if (scratchMono.size != frameCount) scratchMono = FloatArray(frameCount)
                    val midIn = scratchMono
                    for (i in 0 until frameCount) {
                        val l = inputBuffer.short.toFloat()
                        val r = inputBuffer.short.toFloat()
                        midIn[i] = ((l + r) * 0.5f) / 32768f
                    }
                    inputBuffer.position(mark)
                    denoisedMid = denoiser.process(midIn, inputAudioFormat.sampleRate)
                } else {
                    if (scratchL.size != frameCount) scratchL = FloatArray(frameCount)
                    if (scratchR.size != frameCount) scratchR = FloatArray(frameCount)
                    val lIn = scratchL
                    val rIn = scratchR
                    for (i in 0 until frameCount) {
                        lIn[i] = inputBuffer.short.toFloat() / 32768f
                        rIn[i] = inputBuffer.short.toFloat() / 32768f
                    }
                    inputBuffer.position(mark)
                    val pair = denoiser.processStereo(lIn, rIn, inputAudioFormat.sampleRate)
                    denoisedL = pair.first
                    denoisedR = pair.second
                }
                val budgetMs = (frameCount * 1000.0) / inputAudioFormat.sampleRate.coerceAtLeast(8000)
                val tookMs = (System.nanoTime() - t0) / 1_000_000.0
                if (tookMs > budgetMs * 0.90) {
                    slowDenoiseStreak += 1
                    if (slowDenoiseStreak >= 5) {
                        triggerDenoiseBypass()
                    }
                } else {
                    slowDenoiseStreak = 0
                }
            }

            var idx = 0
            while (inputBuffer.remaining() >= 4) {
                var left = inputBuffer.short.toFloat()
                var right = inputBuffer.short.toFloat()

                if (denoisedMid != null && idx < denoisedMid.size) {
                    val d = denoisedMid[idx] * 32768f
                    left = d
                    right = d
                } else if (denoisedL != null && denoisedR != null && idx < denoisedL.size && idx < denoisedR.size) {
                    left = denoisedL[idx] * 32768f
                    right = denoisedR[idx] * 32768f
                } else if (snap.monoEnabled) {
                    val mid = (left + right) * 0.5f
                    left = mid
                    right = mid
                }

                left *= leftGain
                right *= rightGain

                if (useSmart && !shouldKeepSmartSample(max(abs(left), abs(right)) / 32768f, snap.smartSpeedLevel, activeSampleRate)) {
                    idx += 1
                    continue
                }

                if (addKeepalive) {
                    val white = nextNoiseSample()
                    pinkState = 0.92f * pinkState + 0.08f * white
                    left += pinkState
                    right += pinkState
                }

                out.putShort(min(32767f, max(-32768f, left)).toInt().toShort())
                out.putShort(min(32767f, max(-32768f, right)).toInt().toShort())
                idx += 1
            }
            if (inputBuffer.hasRemaining()) out.put(inputBuffer)
            out.flip()
            return
        }

        out.put(inputBuffer)
        out.flip()
    }
}
