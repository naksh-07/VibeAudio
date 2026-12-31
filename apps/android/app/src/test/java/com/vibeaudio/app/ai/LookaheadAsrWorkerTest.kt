package com.vibeaudio.app.ai

import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class LookaheadAsrWorkerTest {
    @Test
    fun rejectsUrduAndCyrillicHallucinationsForHindiAndAuto() {
        // Real hallucinations captured on Poco F5 during The Dhammapada Ch 1 audit
        assertTrue(LookaheadAsrWorker.isHallucinatedScript("Екранты", "auto"))
        assertTrue(LookaheadAsrWorker.isHallucinatedScript("Екранты", "hi"))
        assertTrue(LookaheadAsrWorker.isHallucinatedScript("بھت کے وچنوں کا انوٹھہ سنگ رہے دھا مپد", "hi"))
        assertTrue(LookaheadAsrWorker.isHallucinatedScript("ہتری بیٹھک کے خودھک نکائے کا ان", "en"))

        // Valid Devanagari, English, and Roman Hinglish must pass untouched
        assertFalse(LookaheadAsrWorker.isHallucinatedScript("बुद्ध के वचनों का अनूठा संग्रह धम्मपद", "hi"))
        assertFalse(LookaheadAsrWorker.isHallucinatedScript("True political democracy cannot endure without social democracy.", "en"))
        assertFalse(LookaheadAsrWorker.isHallucinatedScript("Yeh kitab manavta ka guide to humanity hai.", "auto"))
        assertFalse(LookaheadAsrWorker.isHallucinatedScript("   ", "hi"))
    }

    @Test
    fun onlyAllowsDestructiveReplaceOnCleanOkOutcome() {
        // R5-05: BATTERY_LOW must never wipe existing full-chapter .srt under replaceExisting=true
        assertTrue(LookaheadAsrWorker.shouldAllowDestructiveReplace(true, PcmLookaheadDecoder.DecodeOutcome.OK))
        assertFalse(LookaheadAsrWorker.shouldAllowDestructiveReplace(true, PcmLookaheadDecoder.DecodeOutcome.BATTERY_LOW))
        assertFalse(LookaheadAsrWorker.shouldAllowDestructiveReplace(true, PcmLookaheadDecoder.DecodeOutcome.CANCELLED))
        assertFalse(LookaheadAsrWorker.shouldAllowDestructiveReplace(true, PcmLookaheadDecoder.DecodeOutcome.STALL))
        assertFalse(LookaheadAsrWorker.shouldAllowDestructiveReplace(false, PcmLookaheadDecoder.DecodeOutcome.OK))
    }

    @Test
    fun producesCollisionFreeCachePrefixesForDevanagariBookIds() {
        // R5-15: pure ASCII stays unchanged; distinct equal-length Devanagari IDs get distinct SHA-256 suffixes
        assertEquals("hp1_book-01.en", LookaheadAsrWorker.safeCachePrefix("hp1_book-01.en"))
        val p1 = LookaheadAsrWorker.safeCachePrefix("सिद्धार्थ")
        val p2 = LookaheadAsrWorker.safeCachePrefix("गोदानहिंदी")
        assertNotEquals(p1, p2)
    }
}
