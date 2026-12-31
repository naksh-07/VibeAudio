package com.vibeaudio.app.ai

import org.junit.Assert.assertFalse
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
}
