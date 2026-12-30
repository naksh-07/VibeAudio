package com.vibeaudio.app

import com.getcapacitor.PluginCall

/**
 * Safely reads a numeric timestamp / byte-count from Capacitor's PluginCall as a Long.
 * Capacitor's built-in `call.getLong()` checks `value instanceof Long` only, silently returning
 * `defaultValue` for every JS integer parsed by `org.json.JSONObject` as `Integer` (< 2^31) or `Double`.
 */
fun PluginCall.optLongSafe(name: String, defaultValue: Long = 0L): Long {
    val raw = this.data?.opt(name) ?: return defaultValue
    return when (raw) {
        is Long -> raw
        is Number -> {
            val d = raw.toDouble()
            if (d.isFinite()) d.toLong() else defaultValue
        }
        is String -> raw.trim().toLongOrNull()
            ?: raw.trim().toDoubleOrNull()?.takeIf { it.isFinite() }?.toLong()
            ?: defaultValue
        else -> defaultValue
    }
}

/**
 * Safely reads a numeric value from Capacitor's PluginCall as an Int.
 * Handles Integer, Long, Double, Float, and String while ignoring NaN/Infinity.
 */
fun PluginCall.optIntSafe(name: String, defaultValue: Int = 0): Int {
    val raw = this.data?.opt(name) ?: return defaultValue
    return when (raw) {
        is Int -> raw
        is Long -> raw.coerceIn(Int.MIN_VALUE.toLong(), Int.MAX_VALUE.toLong()).toInt()
        is Number -> {
            val d = raw.toDouble()
            if (d.isFinite()) d.toLong().coerceIn(Int.MIN_VALUE.toLong(), Int.MAX_VALUE.toLong()).toInt()
            else defaultValue
        }
        is String -> {
            val trimmed = raw.trim()
            trimmed.toIntOrNull()
                ?: trimmed.toDoubleOrNull()?.takeIf { it.isFinite() }?.toLong()
                    ?.coerceIn(Int.MIN_VALUE.toLong(), Int.MAX_VALUE.toLong())?.toInt()
                ?: defaultValue
        }
        else -> defaultValue
    }
}
