package com.vibeaudio.app

import android.media.audiofx.DynamicsProcessing
import android.media.audiofx.Equalizer
import android.media.audiofx.LoudnessEnhancer
import android.os.Build
import kotlin.math.roundToInt

/**
 * Thread-safe native Android DSP rack attached directly to ExoPlayer's audioSessionId.
 * - 5-band Equalizer tuned to speech frequencies (60, 230, 910, 4000, 14000 Hz, ±15 dB)
 * - LoudnessEnhancer (0..+15 dB)
 * - DynamicsProcessing (API 28+): Voice Boost 2 MBC + ALWAYS-ON brickwall safety limiter whenever boostDb > 0 or voiceBoost enabled
 */
class AudioDspManager {
    private var equalizer: Equalizer? = null
    private var loudnessEnhancer: LoudnessEnhancer? = null
    private var dynamicsProcessing: DynamicsProcessing? = null
    private var attachedSessionId: Int = 0

    private var lastBandsDb: List<Double> = listOf(0.0, 0.0, 0.0, 0.0, 0.0)
    private var lastBoostDb: Double = 0.0
    private var lastVoiceBoost: Boolean = true

    @Synchronized
    fun attachToSession(audioSessionId: Int, force: Boolean = false) {
        if (audioSessionId == 0) {
            release()
            return
        }
        if (!force && audioSessionId == attachedSessionId) return
        release()
        var anyAttached = false
        try {
            equalizer = Equalizer(0, audioSessionId).apply { enabled = true }
            applyBands(lastBandsDb)
            anyAttached = true
        } catch (_: Throwable) {
            equalizer = null
        }
        try {
            loudnessEnhancer = LoudnessEnhancer(audioSessionId).apply { enabled = lastBoostDb > 0.0 }
            applyBoost(lastBoostDb)
            anyAttached = true
        } catch (_: Throwable) {
            loudnessEnhancer = null
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            try {
                val cfg = DynamicsProcessing.Config.Builder(
                    DynamicsProcessing.VARIANT_FAVOR_FREQUENCY_RESOLUTION,
                    2,
                    false, 0,
                    true, 1, // Single broadband speech MBC stage
                    false, 0,
                    true // Brickwall safety limiter always provisioned
                ).build()
                dynamicsProcessing = DynamicsProcessing(0, audioSessionId, cfg).apply {
                    val limiter = DynamicsProcessing.Limiter(true, true, 0, 1.5f, 60f, 10f, -1.5f, 0f)
                    setLimiterAllChannelsTo(limiter)
                    syncDynamicsStateLocked()
                }
                anyAttached = true
            } catch (_: Throwable) {
                dynamicsProcessing = null
            }
        }
        attachedSessionId = if (anyAttached) audioSessionId else 0
    }

    @Synchronized
    fun reattachIfNeeded(audioSessionId: Int) {
        if (audioSessionId == 0) return
        val needsReattach = try {
            attachedSessionId != audioSessionId ||
                equalizer?.hasControl() == false ||
                loudnessEnhancer?.hasControl() == false ||
                (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P && dynamicsProcessing?.hasControl() == false)
        } catch (_: Throwable) {
            true
        }
        if (needsReattach) {
            attachToSession(audioSessionId, force = true)
        }
    }

    @Synchronized
    private fun syncDynamicsStateLocked() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) return
        val dp = dynamicsProcessing ?: return
        try {
            val mbcBand = DynamicsProcessing.MbcBand(
                lastVoiceBoost,
                18000f,
                8f,
                160f,
                3.2f,
                -26f,
                8f,
                -55f,
                1.0f,
                3.0f,
                2.5f
            )
            dp.setMbcBandAllChannelsTo(0, mbcBand)
            // Keep brickwall safety limiter active whenever boost > 0 dB, Voice Boost 2 is on, OR any EQ band boosts > 0 dB
            dp.enabled = lastVoiceBoost || lastBoostDb > 0.0 || lastBandsDb.any { it > 0.05 }
        } catch (_: Throwable) {}
    }

    @Synchronized
    fun applyBands(bandsDb: List<Double>) {
        lastBandsDb = bandsDb
        val eq = equalizer
        if (eq != null) {
            try {
                val range = eq.bandLevelRange
                val minMb = range[0].toInt()
                val maxMb = range[1].toInt()
                val count = eq.numberOfBands.toInt()
                val targetFreqsHz = listOf(60, 230, 910, 4000, 14000)

                for (i in 0 until count) {
                    val bandCenterHz = eq.getCenterFreq(i.toShort()) / 1000
                    val closestIdx = targetFreqsHz.indices.minByOrNull { kotlin.math.abs(targetFreqsHz[it] - bandCenterHz) } ?: 0
                    val db = bandsDb.getOrElse(closestIdx) { 0.0 }
                    val mb = (db * 100.0).roundToInt().coerceIn(minMb, maxMb)
                    eq.setBandLevel(i.toShort(), mb.toShort())
                }
                eq.enabled = bandsDb.any { kotlin.math.abs(it) > 0.05 }
            } catch (_: Throwable) {}
        }
        syncDynamicsStateLocked()
    }

    @Synchronized
    fun applyBoost(boostDb: Double) {
        lastBoostDb = boostDb.coerceIn(0.0, 15.0)
        loudnessEnhancer?.let { le ->
            try {
                val gainMb = (lastBoostDb * 100.0).roundToInt()
                le.setTargetGain(gainMb)
                le.enabled = gainMb > 0
            } catch (_: Throwable) {}
        }
        syncDynamicsStateLocked()
    }

    @Synchronized
    fun applyVoiceBoost(enabled: Boolean) {
        lastVoiceBoost = enabled
        syncDynamicsStateLocked()
    }

    @Synchronized
    fun release() {
        try { equalizer?.release() } catch (_: Throwable) {}
        try { loudnessEnhancer?.release() } catch (_: Throwable) {}
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            try { dynamicsProcessing?.release() } catch (_: Throwable) {}
        }
        equalizer = null
        loudnessEnhancer = null
        dynamicsProcessing = null
        attachedSessionId = 0
    }
}
