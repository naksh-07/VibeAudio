package com.vibeaudio.app

import android.media.audiofx.Equalizer
import android.media.audiofx.LoudnessEnhancer
import kotlin.math.roundToInt

/**
 * Native Android DSP rack attached directly to ExoPlayer's audioSessionId.
 * Provides 5-band Equalizer (60Hz, 250Hz, 1kHz, 4kHz, 16kHz) + Volume Boost (LoudnessEnhancer 0..+15 dB).
 */
class AudioDspManager {
    private var equalizer: Equalizer? = null
    private var loudnessEnhancer: LoudnessEnhancer? = null
    private var attachedSessionId: Int = 0

    private var lastBandsDb: List<Double> = listOf(0.0, 0.0, 0.0, 0.0, 0.0)
    private var lastBoostDb: Double = 0.0

    fun attachToSession(audioSessionId: Int) {
        if (audioSessionId == 0 || audioSessionId == attachedSessionId) return
        release()
        attachedSessionId = audioSessionId
        try {
            equalizer = Equalizer(0, audioSessionId).apply { enabled = true }
            applyBands(lastBandsDb)
        } catch (_: Throwable) {
            equalizer = null
        }
        try {
            loudnessEnhancer = LoudnessEnhancer(audioSessionId).apply { enabled = lastBoostDb > 0.0 }
            applyBoost(lastBoostDb)
        } catch (_: Throwable) {
            loudnessEnhancer = null
        }
    }

    fun applyBands(bandsDb: List<Double>) {
        lastBandsDb = bandsDb
        val eq = equalizer ?: return
        try {
            val range = eq.bandLevelRange // [minMb, maxMb]
            val minMb = range[0].toInt()
            val maxMb = range[1].toInt()
            val count = eq.numberOfBands.toInt()
            val targetFreqsHz = listOf(60, 250, 1000, 4000, 16000)

            for (i in 0 until count) {
                val bandCenterHz = eq.getCenterFreq(i.toShort()) / 1000
                // Find closest of our 5 target UI bands
                val closestIdx = targetFreqsHz.indices.minByOrNull { kotlin.math.abs(targetFreqsHz[it] - bandCenterHz) } ?: 0
                val db = bandsDb.getOrElse(closestIdx) { 0.0 }
                val mb = (db * 100.0).roundToInt().coerceIn(minMb, maxMb)
                eq.setBandLevel(i.toShort(), mb.toShort())
            }
            eq.enabled = bandsDb.any { kotlin.math.abs(it) > 0.05 }
        } catch (_: Throwable) {
            // Safe ignore on OEM devices that restrict audiofx
        }
    }

    fun applyBoost(boostDb: Double) {
        lastBoostDb = boostDb.coerceIn(0.0, 15.0)
        val le = loudnessEnhancer ?: return
        try {
            val gainMb = (lastBoostDb * 100.0).roundToInt()
            le.setTargetGain(gainMb)
            le.enabled = gainMb > 0
        } catch (_: Throwable) {
            // Safe ignore
        }
    }

    fun release() {
        try {
            equalizer?.release()
        } catch (_: Throwable) {}
        try {
            loudnessEnhancer?.release()
        } catch (_: Throwable) {}
        equalizer = null
        loudnessEnhancer = null
        attachedSessionId = 0
    }
}
