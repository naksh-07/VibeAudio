package com.vibeaudio.app

/**
 * Non-@UnstableApi shared constants for Media3AudioService, widgets, and Tasker intents.
 */
object VibeServiceActions {
    const val AUTO_PREFS = "vibeaudio_auto_library"
    const val ROOT_ID = "__ROOT__"
    const val STARTED_ID = "__STARTED__"
    const val NEW_ID = "__NEW__"
    const val FINISHED_ID = "__FINISHED__"

    const val NOTIFICATION_CHANNEL_ID = "vibeaudio_playback"
    // Matches Media3 DefaultMediaNotificationProvider.DEFAULT_NOTIFICATION_ID so zero duplicate notifications appear
    const val NOTIFICATION_ID = 1001

    // 14 Tasker / MacroDroid Intent Actions
    const val ACTION_PLAY_PAUSE = "com.vibeaudio.app.ACTION_PLAY_PAUSE"
    const val ACTION_PLAY = "com.vibeaudio.app.ACTION_PLAY"
    const val ACTION_PAUSE = "com.vibeaudio.app.ACTION_PAUSE"
    const val ACTION_REW_SMALL = "com.vibeaudio.app.ACTION_REW_SMALL"
    const val ACTION_REW_BIG = "com.vibeaudio.app.ACTION_REW_BIG"
    const val ACTION_FWD_SMALL = "com.vibeaudio.app.ACTION_FWD_SMALL"
    const val ACTION_FWD_BIG = "com.vibeaudio.app.ACTION_FWD_BIG"
    const val ACTION_PREV_CHAPTER = "com.vibeaudio.app.ACTION_PREV_CHAPTER"
    const val ACTION_NEXT_CHAPTER = "com.vibeaudio.app.ACTION_NEXT_CHAPTER"
    const val ACTION_ADD_BOOKMARK = "com.vibeaudio.app.ACTION_ADD_BOOKMARK"
    const val ACTION_SLEEP_ON = "com.vibeaudio.app.ACTION_SLEEP_ON"
    const val ACTION_SLEEP_OFF = "com.vibeaudio.app.ACTION_SLEEP_OFF"
    const val ACTION_TOGGLE_SPEED = "com.vibeaudio.app.ACTION_TOGGLE_SPEED"
    const val ACTION_EXIT = "com.vibeaudio.app.ACTION_EXIT"

    @Volatile var denoiseResetHook: (() -> Unit)? = null
}
