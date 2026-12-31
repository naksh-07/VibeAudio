package com.vibeaudio.app.ai

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class PcmLookaheadDecoderTest {
    @Test
    fun sanitizesNaNAndInfinityFloatSamplesAndPreventsLpfPoisoning() {
        // R5-10: NaN / Infinity in malformed float32 PCM must never latch lpState = NaN
        assertEquals(0f, PcmLookaheadDecoder.sanitizeFloatPcmSample(Float.NaN), 0f)
        assertEquals(0f, PcmLookaheadDecoder.sanitizeFloatPcmSample(Float.POSITIVE_INFINITY), 0f)
        assertEquals(0f, PcmLookaheadDecoder.sanitizeFloatPcmSample(Float.NEGATIVE_INFINITY), 0f)
        assertEquals(1f, PcmLookaheadDecoder.sanitizeFloatPcmSample(2.5f), 0f)
        assertEquals(-1f, PcmLookaheadDecoder.sanitizeFloatPcmSample(-3.0f), 0f)

        val mono = floatArrayOf(0.5f, Float.NaN, Float.POSITIVE_INFINITY, -0.4f, 0.2f)
        val endState = PcmLookaheadDecoder.applyLowPassInPlace(mono, Float.NaN, 0.3f)
        assertTrue(endState.isFinite())
        for (sample in mono) {
            assertTrue("sample must be finite: $sample", sample.isFinite())
            assertTrue("sample must be clamped in [-1, 1]: $sample", sample in -1f..1f)
        }
    }
}
