package com.vibeaudio.app

import androidx.media3.common.C
import androidx.media3.common.audio.AudioProcessor
import androidx.media3.common.audio.BaseAudioProcessor
import androidx.media3.common.util.UnstableApi
import com.vibeaudio.app.ai.VibeAiPlugin
import java.nio.ByteBuffer
import java.util.concurrent.atomic.AtomicLong
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sqrt

/**
 * Custom Media3 BaseAudioProcessor for audiobook mastering without OEM audiofx quirks:
 * - Frame-based proportional Smart Speed pause compression (`off` | `gentle` | `normal` | `aggressive`)
 *   skipping contiguous 20 ms silence frames with raised-cosine splice crossfade (zero sample decimation aliasing/clicks)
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
    private val skippedSilenceUs = AtomicLong(0L)
    @Volatile private var activeSampleRate: Int = 44_100
    // 20 ms frame-based Smart Speed state (eliminates per-sample decimation aliasing & clicks)
    private var smartFrameSize = 882
    private var smartFadeLen = 264 // ~6 ms raised-cosine crossfade across splice boundaries
    private var smartFrameL = FloatArray(882)
    private var smartFrameR = FloatArray(882)
    private var smartFramePos = 0
    private var smartFrameAccumSq = 0.0
    private var smartSilenceRunFrames = 0
    private var smartKeepRatio = 1f
    private var smartSkipAccum = 0f
    private var smartJustSkipped = false
    private var smartLastTailL = 0f
    private var smartLastTailR = 0f
    private var smartHasTail = false
    private var pinkState: Float = 0f
    private var rngState: Int = 0x5A3C7E19
    private var slowDenoiseStreak: Int = 0
    private var denoiseRetryCount: Int = 0
    private val maxDenoiseRetries: Int = 2
    @Volatile private var denoiseBypassed: Boolean = false
    private var denoiseBypassedUntilNanos: Long = 0L
    private var scratchMono = FloatArray(0)
    private var scratchL = FloatArray(0)
    private var lastDenoiseMono: Boolean = false
    private var lastDenoiseChannels: Int = 0
    private var scratchR = FloatArray(0)

    fun getTotalSkippedSilenceMs(): Long = skippedSilenceUs.get() / 1_000L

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

    private fun resetSmartFrameState(sampleRate: Int) {
        smartFrameSize = (sampleRate / 50).coerceAtLeast(160) // 20 ms contiguous analysis frame
        smartFadeLen = (sampleRate * 6 / 1000).coerceIn(32, smartFrameSize / 2) // 6 ms cosine crossfade
        if (smartFrameL.size != smartFrameSize) {
            smartFrameL = FloatArray(smartFrameSize)
            smartFrameR = FloatArray(smartFrameSize)
        }
        smartFramePos = 0
        smartFrameAccumSq = 0.0
        smartSilenceRunFrames = 0
        smartKeepRatio = 1f
        smartSkipAccum = 0f
        smartJustSkipped = false
        smartLastTailL = 0f
        smartLastTailR = 0f
        smartHasTail = false
    }

    private fun emitSample(out: ByteBuffer, left: Float, right: Float, isStereo: Boolean, addKeepalive: Boolean) {
        var l = left
        var r = right
        if (addKeepalive) {
            val white = nextNoiseSample()
            pinkState = 0.92f * pinkState + 0.08f * white
            l += pinkState
            r += pinkState
        }
        out.putShort(min(32767f, max(-32768f, l)).toInt().toShort())
        if (isStereo) {
            out.putShort(min(32767f, max(-32768f, r)).toInt().toShort())
        }
    }

    /** Evaluates one complete 20 ms frame: keeps speech/natural pauses or skips whole silence frames with cosine splice. */
    private fun flushSmartFrame(out: ByteBuffer, level: String, isStereo: Boolean, addKeepalive: Boolean) {
        val count = smartFramePos
        if (count <= 0) return
        val rms = sqrt(smartFrameAccumSq / count)
        smartFramePos = 0
        smartFrameAccumSq = 0.0

        val threshold: Double
        val minPauseMs: Int
        val dropFraction: Float
        when (level) {
            "gentle" -> { threshold = 0.0079; minPauseMs = 380; dropFraction = 0.45f }   // ~-42 dBFS
            "normal" -> { threshold = 0.0126; minPauseMs = 280; dropFraction = 0.65f }   // ~-38 dBFS
            "aggressive" -> { threshold = 0.0200; minPauseMs = 200; dropFraction = 0.80f } // ~-34 dBFS
            else -> { threshold = 0.0; minPauseMs = Int.MAX_VALUE; dropFraction = 0f }
        }

        val isFullFrame = count == smartFrameSize
        val keepFrame: Boolean
        if (isFullFrame && rms < threshold) {
            smartSilenceRunFrames += 1
            val minFrames = (minPauseMs / 20).coerceAtLeast(5)
            smartKeepRatio = if (smartSilenceRunFrames > minFrames) {
                val extra = ((smartSilenceRunFrames - minFrames) / 15f).coerceIn(0f, 1f)
                1f - (dropFraction * (0.5f + 0.5f * extra))
            } else {
                1f
            }
            if (smartKeepRatio >= 0.999f) {
                keepFrame = true
            } else {
                smartSkipAccum += smartKeepRatio
                if (smartSkipAccum >= 1f) {
                    smartSkipAccum -= 1f
                    keepFrame = true
                } else {
                    keepFrame = false
                }
            }
        } else {
            smartSilenceRunFrames = 0
            smartKeepRatio = 1f
            smartSkipAccum = 0f
            keepFrame = true
        }

        if (!keepFrame) {
            val sr = activeSampleRate.coerceAtLeast(8_000).toLong()
            skippedSilenceUs.addAndGet((count.toLong() * 1_000_000L) / sr)
            smartJustSkipped = true
            return
        }

        val fade = if (smartJustSkipped && smartHasTail) min(smartFadeLen, count) else 0
        for (i in 0 until count) {
            var l = smartFrameL[i]
            var r = smartFrameR[i]
            if (i < fade) {
                // Raised-cosine splice from previous kept tail into resumed frame (zero click/step)
                val w = (0.5 * (1.0 - cos(PI * i / fade.coerceAtLeast(1)))).toFloat()
                l = smartLastTailL * (1f - w) + l * w
                r = smartLastTailR * (1f - w) + r * w
            }
            emitSample(out, l, r, isStereo, addKeepalive)
        }
        smartLastTailL = smartFrameL[count - 1]
        smartLastTailR = smartFrameR[count - 1]
        smartHasTail = true
        smartJustSkipped = false
    }

    private fun pushSmartSample(out: ByteBuffer, left: Float, right: Float, level: String, isStereo: Boolean, addKeepalive: Boolean) {
        val norm = (if (isStereo) max(abs(left), abs(right)) else abs(left)) / 32768f
        smartFrameL[smartFramePos] = left
        smartFrameR[smartFramePos] = right
        smartFrameAccumSq += (norm * norm).toDouble()
        smartFramePos += 1
        if (smartFramePos >= smartFrameSize) {
            flushSmartFrame(out, level, isStereo, addKeepalive)
        }
    }

    override fun onFlush() {
        pinkState = 0f
        resetSmartFrameState(activeSampleRate)
        VibeAiPlugin.activeDenoiser?.resetFilterState()
    }

    override fun onConfigure(inputAudioFormat: AudioProcessor.AudioFormat): AudioProcessor.AudioFormat {
        if (inputAudioFormat.encoding != C.ENCODING_PCM_16BIT) {
            return AudioProcessor.AudioFormat.NOT_SET
        }
        activeSampleRate = inputAudioFormat.sampleRate.coerceAtLeast(8_000)
        resetDenoiseBypass()
        pinkState = 0f
        resetSmartFrameState(activeSampleRate)
        return inputAudioFormat
    }

    override fun onQueueEndOfStream() {
        // Flush any partial trailing Smart Speed frame cleanly when stream finishes
        if (smartFramePos > 0) {
            val snap = config
            val channels = inputAudioFormat.channelCount
            val isStereo = channels == 2
            val out = replaceOutputBuffer(smartFramePos * (if (isStereo) 4 else 2))
            flushSmartFrame(out, "off", isStereo, snap.antiBtClipEnabled && snap.isBluetoothActive)
            out.flip()
        }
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
            VibeAiPlugin.activeDenoiser?.resetFilterState()
        }
        val denoiser = if (!denoiseBypassed) VibeAiPlugin.activeDenoiser else null
        val useDenoise = denoiser != null && denoiser.getMode() != "off"
        val addKeepalive = snap.antiBtClipEnabled && snap.isBluetoothActive
        val useSmart = snap.smartSpeedLevel != "off"
        val applyStereo = channels == 2 && (snap.monoEnabled || abs(snap.balance) > 0.02f)

        if (useDenoise && denoiser != null && (lastDenoiseMono != snap.monoEnabled || lastDenoiseChannels != channels)) {
            denoiser.resetFilterState()
            lastDenoiseMono = snap.monoEnabled
            lastDenoiseChannels = channels
        }

        val bytesPerFrame = if (channels == 2) 4 else 2
        val hasResidualSmart = smartFramePos > 0
        val extraFrameBytes = if (useSmart || hasResidualSmart) smartFrameSize * bytesPerFrame else 0
        val out = replaceOutputBuffer(remaining + extraFrameBytes)
        // Flush residual Smart Speed frame BEFORE reading new input (prevents reversed audio & BufferOverflowException)
        if (!useSmart && hasResidualSmart && (channels == 1 || channels == 2)) {
            flushSmartFrame(out, "off", isStereo = channels == 2, addKeepalive = addKeepalive)
        }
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
                    val sample = (if (i < cleaned.size) cleaned[i] else pcmF[i]) * 32768f
                    if (useSmart) {
                        pushSmartSample(out, sample, sample, snap.smartSpeedLevel, isStereo = false, addKeepalive = addKeepalive)
                    } else {
                        emitSample(out, sample, sample, isStereo = false, addKeepalive = addKeepalive)
                    }
                }
            } else {
                while (inputBuffer.remaining() >= 2) {
                    val sample = inputBuffer.short.toFloat()
                    if (useSmart) {
                        pushSmartSample(out, sample, sample, snap.smartSpeedLevel, isStereo = false, addKeepalive = addKeepalive)
                    } else {
                        emitSample(out, sample, sample, isStereo = false, addKeepalive = addKeepalive)
                    }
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

                if (useSmart) {
                    pushSmartSample(out, left, right, snap.smartSpeedLevel, isStereo = true, addKeepalive = addKeepalive)
                } else {
                    emitSample(out, left, right, isStereo = true, addKeepalive = addKeepalive)
                }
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
