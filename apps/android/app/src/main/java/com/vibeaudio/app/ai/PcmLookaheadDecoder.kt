package com.vibeaudio.app.ai

import android.content.Context
import android.media.AudioFormat
import android.media.MediaCodec
import android.media.MediaExtractor
import android.media.MediaFormat
import android.net.Uri
import com.vibeaudio.app.SafeUriResolver
import java.nio.ByteOrder
import kotlin.math.PI
import kotlin.math.floor
import kotlin.math.min

/**
 * Decodes allowlisted local `file://` or `content://` (SAF) audio segments into 16 kHz mono float32 PCM (`[-1f, 1f]`)
 * for sherpa-onnx Whisper / IndicConformer + Silero VAD without loading whole books into RAM.
 * - Enforces `SafeUriResolver` on `file://` URIs
 * - Handles both `ENCODING_PCM_16BIT` and `ENCODING_PCM_FLOAT`
 * - Applies a 1-pole low-pass anti-aliasing filter before downsampling above 16 kHz
 * - Guards against malformed formats (`sampleRate`/`channels` = 0) and stalled codec loops
 */
object PcmLookaheadDecoder {
    enum class DecodeOutcome { OK, CANCELLED, BATTERY_LOW, STALL, BAD_SOURCE }

    const val TARGET_SAMPLE_RATE = 16_000
    private const val MAX_STALL_ITERS = 250

    internal fun sanitizeFloatPcmSample(v: Float): Float =
        if (v.isFinite()) v.coerceIn(-1f, 1f) else 0f

    internal fun applyLowPassInPlace(mono: FloatArray, initialState: Float, alpha: Float): Float {
        var state = if (initialState.isFinite()) initialState else 0f
        for (i in mono.indices) {
            val s = sanitizeFloatPcmSample(mono[i])
            state += alpha * (s - state)
            if (!state.isFinite()) state = 0f
            mono[i] = state
        }
        return state
    }

    /**
     * Streams decoded 16 kHz mono float chunks from `[startMs, endMs)` via [onChunk].
     * Return `false` from [onChunk] to stop early (cancellation / lookahead cap reached).
     */
    fun decodeSegment(
        context: Context,
        uriStr: String,
        startMs: Long,
        endMs: Long,
        shouldAbort: () -> DecodeOutcome? = { null },
        onChunk: (samples: FloatArray, chunkStartMs: Long) -> Boolean
    ): DecodeOutcome {
        val extractor = MediaExtractor()
        var codec: MediaCodec? = null
        try {
            val uri = Uri.parse(uriStr)
            when (uri.scheme?.lowercase()) {
                "file" -> {
                    val safeFile = SafeUriResolver.resolveAllowedLocalFile(context, uriStr) ?: return DecodeOutcome.BAD_SOURCE
                    extractor.setDataSource(safeFile.absolutePath)
                }
                "content" -> {
                    if (!SafeUriResolver.isUnderPersistedSafTree(context, uri, requireWrite = false)) {
                        return DecodeOutcome.BAD_SOURCE
                    }
                    extractor.setDataSource(context, uri, null)
                }
                else -> return DecodeOutcome.BAD_SOURCE // Only local / SAF / cached offline files
            }

            var audioTrack = -1
            var format: MediaFormat? = null
            for (i in 0 until extractor.trackCount) {
                val f = extractor.getTrackFormat(i)
                val mime = f.getString(MediaFormat.KEY_MIME) ?: continue
                if (mime.startsWith("audio/")) {
                    audioTrack = i
                    format = f
                    break
                }
            }
            if (audioTrack < 0 || format == null) return DecodeOutcome.BAD_SOURCE

            extractor.selectTrack(audioTrack)
            if (startMs > 0L) {
                extractor.seekTo(startMs * 1000L, MediaExtractor.SEEK_TO_PREVIOUS_SYNC)
            }

            val mime = format.getString(MediaFormat.KEY_MIME) ?: return DecodeOutcome.BAD_SOURCE
            var srcSampleRate = (if (format.containsKey(MediaFormat.KEY_SAMPLE_RATE)) format.getInteger(MediaFormat.KEY_SAMPLE_RATE) else TARGET_SAMPLE_RATE).coerceAtLeast(8000)
            var srcChannels = (if (format.containsKey(MediaFormat.KEY_CHANNEL_COUNT)) format.getInteger(MediaFormat.KEY_CHANNEL_COUNT) else 1).coerceAtLeast(1)
            var pcmEncoding = if (format.containsKey(MediaFormat.KEY_PCM_ENCODING)) format.getInteger(MediaFormat.KEY_PCM_ENCODING) else AudioFormat.ENCODING_PCM_16BIT

            codec = MediaCodec.createDecoderByType(mime)
            codec.configure(format, null, null, 0)
            codec.start()

            val info = MediaCodec.BufferInfo()
            var inputEos = false
            var outputEos = false
            var currentOutMs = startMs
            val accum = FloatArray(TARGET_SAMPLE_RATE * 2) // 2s emission buffer
            var accumLen = 0
            var accumStartMs = startMs
            var resamplePhase = 0.0
            var prevSample = 0f
            var hasPrevSample = false
            var lpState = 0f
            var stallIters = 0

            while (!outputEos) {
                shouldAbort()?.let { return it }
                var progressed = false
                if (!inputEos) {
                    val inIdx = codec.dequeueInputBuffer(10_000L)
                    if (inIdx >= 0) {
                        val inBuf = codec.getInputBuffer(inIdx)
                        if (inBuf != null) {
                            progressed = true
                            val sampleSize = extractor.readSampleData(inBuf, 0)
                            val sampleTimeUs = extractor.sampleTime
                            if (sampleSize < 0 || (endMs > startMs && sampleTimeUs > (endMs + 2000L) * 1000L)) {
                                codec.queueInputBuffer(inIdx, 0, 0, 0L, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
                                inputEos = true
                            } else {
                                codec.queueInputBuffer(inIdx, 0, sampleSize, sampleTimeUs.coerceAtLeast(0L), 0)
                                extractor.advance()
                            }
                        }
                    }
                }

                val outIdx = codec.dequeueOutputBuffer(info, 10_000L)
                when {
                    outIdx == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED -> {
                        progressed = true
                        val outFmt = codec.outputFormat
                        if (outFmt.containsKey(MediaFormat.KEY_SAMPLE_RATE)) {
                            srcSampleRate = outFmt.getInteger(MediaFormat.KEY_SAMPLE_RATE).coerceAtLeast(8000)
                        }
                        if (outFmt.containsKey(MediaFormat.KEY_CHANNEL_COUNT)) {
                            srcChannels = outFmt.getInteger(MediaFormat.KEY_CHANNEL_COUNT).coerceAtLeast(1)
                        }
                        if (outFmt.containsKey(MediaFormat.KEY_PCM_ENCODING)) {
                            pcmEncoding = outFmt.getInteger(MediaFormat.KEY_PCM_ENCODING)
                        }
                    }
                    outIdx >= 0 -> {
                        progressed = true
                        val ptsMs = info.presentationTimeUs / 1000L
                        val outBuf = codec.getOutputBuffer(outIdx)
                        if (outBuf != null && info.size > 0 && ptsMs >= startMs - 200L) {
                            outBuf.position(info.offset)
                            outBuf.limit(info.offset + info.size)
                            outBuf.order(ByteOrder.LITTLE_ENDIAN)

                            val mono: FloatArray = if (pcmEncoding == AudioFormat.ENCODING_PCM_FLOAT) {
                                val floatBuf = outBuf.asFloatBuffer()
                                val totalFrames = floatBuf.remaining() / srcChannels
                                FloatArray(totalFrames) {
                                    var sum = 0f
                                    for (c in 0 until srcChannels) sum += sanitizeFloatPcmSample(floatBuf.get())
                                    (sum / srcChannels).coerceIn(-1f, 1f)
                                }
                            } else {
                                val shortBuf = outBuf.asShortBuffer()
                                val totalFrames = shortBuf.remaining() / srcChannels
                                FloatArray(totalFrames) {
                                    var sum = 0f
                                    for (c in 0 until srcChannels) sum += shortBuf.get().toFloat() / 32768f
                                    (sum / srcChannels).coerceIn(-1f, 1f)
                                }
                            }

                            val totalFrames = mono.size
                            if (totalFrames > 0) {
                                // 1-pole low-pass anti-aliasing filter (~7 kHz) before downsampling > 16 kHz
                                if (srcSampleRate > TARGET_SAMPLE_RATE) {
                                    val rc = 1.0 / (2.0 * PI * 7000.0)
                                    val dt = 1.0 / srcSampleRate.toDouble()
                                    val alpha = (dt / (rc + dt)).toFloat().coerceIn(0.05f, 1f)
                                    lpState = applyLowPassInPlace(mono, lpState, alpha)
                                }

                                val step = srcSampleRate.toDouble() / TARGET_SAMPLE_RATE.toDouble()
                                var pos = resamplePhase
                                var frameMs = ptsMs.coerceAtLeast(currentOutMs)
                                fun emitSample(sample: Float): DecodeOutcome? {
                                    if (accumLen == 0) accumStartMs = frameMs
                                    accum[accumLen++] = sample
                                    if (accumLen >= accum.size) {
                                        shouldAbort()?.let { return it }
                                        val keepGoing = onChunk(accum.copyOf(accumLen), accumStartMs)
                                        accumLen = 0
                                        if (!keepGoing) return shouldAbort() ?: DecodeOutcome.CANCELLED
                                    }
                                    return null
                                }
                                if (totalFrames == 1) {
                                    // Preserve single-frame decoder buffers via last-sample carry instead of dropping
                                    while (pos < 1.0) {
                                        val frac = pos.toFloat().coerceIn(0f, 1f)
                                        val sample = if (hasPrevSample) prevSample * (1f - frac) + mono[0] * frac else mono[0]
                                        emitSample(sample)?.let { return it }
                                        pos += step
                                        frameMs = ptsMs + ((pos / srcSampleRate.toDouble()) * 1000.0).toLong()
                                    }
                                } else {
                                    while (pos < totalFrames - 1) {
                                        val i0 = floor(pos).toInt()
                                        val sample = if (i0 < 0) {
                                            val frac = (pos + 1.0).toFloat().coerceIn(0f, 1f)
                                            if (hasPrevSample) prevSample * (1f - frac) + mono[0] * frac else mono[0]
                                        } else {
                                            val frac = (pos - i0).toFloat()
                                            mono[i0] * (1f - frac) + mono[i0 + 1] * frac
                                        }
                                        emitSample(sample)?.let { return it }
                                        pos += step
                                        frameMs = ptsMs + ((pos / srcSampleRate.toDouble()) * 1000.0).toLong()
                                    }
                                }
                                prevSample = mono[totalFrames - 1]
                                hasPrevSample = true
                                resamplePhase = (pos - totalFrames).coerceIn(-1.0, step)
                                currentOutMs = frameMs
                            }
                        }

                        val isEos = (info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0
                        codec.releaseOutputBuffer(outIdx, false)
                        if (isEos) outputEos = true
                        if (endMs > startMs && currentOutMs >= endMs) outputEos = true
                    }
                }

                if (progressed) {
                    stallIters = 0
                } else {
                    stallIters += 1
                    if (stallIters >= MAX_STALL_ITERS) return DecodeOutcome.STALL
                }
            }

            if (accumLen > 0) {
                shouldAbort()?.let { return it }
                val keepGoing = onChunk(accum.copyOf(accumLen), accumStartMs)
                if (!keepGoing) return shouldAbort() ?: DecodeOutcome.CANCELLED
            }
            return DecodeOutcome.OK
        } finally {
            try { codec?.stop() } catch (_: Throwable) {}
            try { codec?.release() } catch (_: Throwable) {}
            try { extractor.release() } catch (_: Throwable) {}
        }
    }
}
