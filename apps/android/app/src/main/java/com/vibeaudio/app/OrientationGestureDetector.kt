package com.vibeaudio.app

import android.content.Context
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager

/**
 * Accelerometer orientation gesture detector with neutral hysteresis:
 * - Flip face-down (z < -8.0) -> auto-pause; face-up (z > 8.0) -> auto-resume
 * - Tilt Left/Right (x > +7.5 / x < -7.5) -> fires once until phone returns near neutral (|x| < 3.5)
 */
class OrientationGestureDetector(
    context: Context,
    private val onGesture: (String) -> Unit
) : SensorEventListener {
    private val sensorManager = context.applicationContext.getSystemService(Context.SENSOR_SERVICE) as SensorManager
    private val accelerometer: Sensor? = sensorManager.getDefaultSensor(Sensor.TYPE_ACCELEROMETER)

    private var active = false
    private var paused = false
    private var gravX = 0f
    private var gravZ = 9.8f
    private var lastFaceDown = false
    private var tiltLatched = false
    private var lastTriggerMs = 0L

    @Volatile var flipToPause: Boolean = false
    @Volatile var tiltLeftAction: String = "none"
    @Volatile var tiltRightAction: String = "none"

    @Synchronized
    fun setPaused(isPaused: Boolean) {
        if (paused == isPaused) return
        paused = isPaused
        refreshRegistration()
    }

    @Synchronized
    fun refreshRegistration() {
        val shouldListen = !paused && (flipToPause || tiltLeftAction != "none" || tiltRightAction != "none")
        if (shouldListen == active || accelerometer == null) return
        active = shouldListen
        if (shouldListen) {
            gravX = 0f
            gravZ = 9.8f
            lastFaceDown = false
            tiltLatched = false
            sensorManager.registerListener(this, accelerometer, SensorManager.SENSOR_DELAY_NORMAL)
        } else {
            sensorManager.unregisterListener(this)
        }
    }

    @Synchronized
    fun release() {
        if (active) {
            sensorManager.unregisterListener(this)
            active = false
        }
    }

    override fun onSensorChanged(event: SensorEvent?) {
        event ?: return
        val alpha = 0.85f
        gravX = alpha * gravX + (1f - alpha) * event.values[0]
        gravZ = alpha * gravZ + (1f - alpha) * event.values[2]

        // Reset tilt latch only after returning close to neutral orientation
        if (tiltLatched && kotlin.math.abs(gravX) < 3.5f) {
            tiltLatched = false
        }

        val now = System.currentTimeMillis()
        if (now - lastTriggerMs < 1400L) return

        if (flipToPause) {
            if (gravZ < -8.0f && !lastFaceDown) {
                lastFaceDown = true
                lastTriggerMs = now
                onGesture("flip_pause")
                return
            } else if (gravZ > 8.0f && lastFaceDown) {
                lastFaceDown = false
                lastTriggerMs = now
                onGesture("flip_resume")
                return
            }
        }

        if (!tiltLatched) {
            if (gravX > 7.5f && tiltLeftAction != "none") {
                tiltLatched = true
                lastTriggerMs = now
                onGesture(tiltLeftAction)
            } else if (gravX < -7.5f && tiltRightAction != "none") {
                tiltLatched = true
                lastTriggerMs = now
                onGesture(tiltRightAction)
            }
        }
    }

    override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) = Unit
}
