package com.vibeaudio.app

import androidx.media3.common.C
import androidx.media3.common.audio.AudioProcessor
import androidx.media3.common.audio.BaseAudioProcessor
import androidx.media3.common.util.UnstableApi
import java.nio.ByteBuffer
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min

/**
 * Custom Media3 BaseAudioProcessor for audiobook mastering without OEM audiofx quirks:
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
        val isBluetoothActive: Boolean = false
    )

    @Volatile private var config: Config = Config()
    private var pinkState: Float = 0f
    private var rngState: Int = 0x5A3C7E19

    fun updateConfig(
        monoEnabled: Boolean = config.monoEnabled,
        balance: Float = config.balance,
        antiBtClipEnabled: Boolean = config.antiBtClipEnabled,
        isBluetoothActive: Boolean = config.isBluetoothActive
    ) {
        config = Config(monoEnabled, balance.coerceIn(-1f, 1f), antiBtClipEnabled, isBluetoothActive)
    }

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

    override fun onConfigure(inputAudioFormat: AudioProcessor.AudioFormat): AudioProcessor.AudioFormat {
        if (inputAudioFormat.encoding != C.ENCODING_PCM_16BIT) {
            return AudioProcessor.AudioFormat.NOT_SET
        }
        return inputAudioFormat
    }

    override fun queueInput(inputBuffer: ByteBuffer) {
        val remaining = inputBuffer.remaining()
        if (remaining == 0) return

        val snap = config
        val channels = inputAudioFormat.channelCount
        val addKeepalive = snap.antiBtClipEnabled && snap.isBluetoothActive
        val applyStereo = channels == 2 && (snap.monoEnabled || abs(snap.balance) > 0.02f)

        val out = replaceOutputBuffer(remaining)
        if (!addKeepalive && !applyStereo) {
            out.put(inputBuffer)
            out.flip()
            return
        }

        if (channels == 1) {
            while (inputBuffer.remaining() >= 2) {
                var sample = inputBuffer.short.toFloat()
                if (addKeepalive) {
                    val white = nextNoiseSample()
                    pinkState = 0.92f * pinkState + 0.08f * white
                    sample += pinkState
                }
                out.putShort(min(32767f, max(-32768f, sample)).toInt().toShort())
            }
            if (inputBuffer.hasRemaining()) out.put(inputBuffer)
            out.flip()
            return
        }

        if (channels == 2) {
            val leftGain = if (snap.balance > 0f) max(0f, 1f - snap.balance) else 1f
            val rightGain = if (snap.balance < 0f) max(0f, 1f + snap.balance) else 1f

            while (inputBuffer.remaining() >= 4) {
                var left = inputBuffer.short.toFloat()
                var right = inputBuffer.short.toFloat()

                if (snap.monoEnabled) {
                    val mid = (left + right) * 0.5f
                    left = mid
                    right = mid
                }

                left *= leftGain
                right *= rightGain

                if (addKeepalive) {
                    val white = nextNoiseSample()
                    pinkState = 0.92f * pinkState + 0.08f * white
                    left += pinkState
                    right += pinkState
                }

                out.putShort(min(32767f, max(-32768f, left)).toInt().toShort())
                out.putShort(min(32767f, max(-32768f, right)).toInt().toShort())
            }
            if (inputBuffer.hasRemaining()) out.put(inputBuffer)
            out.flip()
            return
        }

        out.put(inputBuffer)
        out.flip()
    }
}
