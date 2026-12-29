package com.vibeaudio.app.widget

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.widget.RemoteViews
import com.vibeaudio.app.MainActivity
import com.vibeaudio.app.Media3AudioPlugin
import com.vibeaudio.app.R

object VibeWidgetUpdater {
    private const val PREFS = "vibeaudio_widget_prefs"
    const val ACTION_WIDGET = "com.vibeaudio.app.WIDGET_ACTION"
    const val EXTRA_CMD = "cmd"

    fun saveAndRefresh(
        context: Context,
        title: String,
        author: String,
        chapterName: String,
        isPlaying: Boolean,
        progressRatio: Float
    ) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .putString("title", title)
            .putString("author", author)
            .putString("chapter", chapterName)
            .putBoolean("playing", isPlaying)
            .putInt("progress", (progressRatio * 100f).toInt().coerceIn(0, 100))
            .apply()
        refreshAll(context)
    }

    fun refreshAll(context: Context) {
        val manager = AppWidgetManager.getInstance(context)
        val compactIds = manager.getAppWidgetIds(ComponentName(context, VibeAudioWidgetCompact::class.java))
        val wideIds = manager.getAppWidgetIds(ComponentName(context, VibeAudioWidgetWide::class.java))
        if (compactIds.isNotEmpty()) updateCompact(context, manager, compactIds)
        if (wideIds.isNotEmpty()) updateWide(context, manager, wideIds)
    }

    private fun actionPendingIntent(context: Context, cmd: String, reqCode: Int): PendingIntent {
        val intent = Intent(context, VibeAudioWidgetCompact::class.java).apply {
            action = ACTION_WIDGET
            putExtra(EXTRA_CMD, cmd)
        }
        return PendingIntent.getBroadcast(
            context,
            reqCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
    }

    private fun openAppIntent(context: Context): PendingIntent {
        val intent = Intent(context, MainActivity::class.java)
        return PendingIntent.getActivity(
            context,
            100,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
    }

    fun updateCompact(context: Context, manager: AppWidgetManager, ids: IntArray) {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val title = prefs.getString("title", "VibeAudio") ?: "VibeAudio"
        val chapter = prefs.getString("chapter", "Tap to listen") ?: "Tap to listen"
        val playing = prefs.getBoolean("playing", false)

        for (id in ids) {
            val rv = RemoteViews(context.packageName, R.layout.widget_compact)
            rv.setTextViewText(R.id.widget_title, title)
            rv.setTextViewText(R.id.widget_subtitle, chapter)
            rv.setImageViewResource(R.id.widget_play_btn, if (playing) android.R.drawable.ic_media_pause else android.R.drawable.ic_media_play)
            rv.setOnClickPendingIntent(R.id.widget_root, openAppIntent(context))
            rv.setOnClickPendingIntent(R.id.widget_play_btn, actionPendingIntent(context, "playPause", 1))
            manager.updateAppWidget(id, rv)
        }
    }

    fun updateWide(context: Context, manager: AppWidgetManager, ids: IntArray) {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val title = prefs.getString("title", "VibeAudio") ?: "VibeAudio"
        val author = prefs.getString("author", "") ?: ""
        val chapter = prefs.getString("chapter", "Ready to play") ?: "Ready to play"
        val playing = prefs.getBoolean("playing", false)
        val progress = prefs.getInt("progress", 0)

        for (id in ids) {
            val rv = RemoteViews(context.packageName, R.layout.widget_wide)
            rv.setTextViewText(R.id.widget_title, title)
            rv.setTextViewText(R.id.widget_subtitle, if (author.isNotBlank()) "$author · $chapter" else chapter)
            rv.setProgressBar(R.id.widget_progress, 100, progress, false)
            rv.setImageViewResource(R.id.widget_play_btn, if (playing) android.R.drawable.ic_media_pause else android.R.drawable.ic_media_play)
            rv.setOnClickPendingIntent(R.id.widget_root, openAppIntent(context))
            rv.setOnClickPendingIntent(R.id.widget_rew_btn, actionPendingIntent(context, "seekBack", 2))
            rv.setOnClickPendingIntent(R.id.widget_play_btn, actionPendingIntent(context, "playPause", 3))
            rv.setOnClickPendingIntent(R.id.widget_fwd_btn, actionPendingIntent(context, "seekForward", 4))
            manager.updateAppWidget(id, rv)
        }
    }
}

class VibeAudioWidgetCompact : AppWidgetProvider() {
    override fun onUpdate(context: Context, manager: AppWidgetManager, appWidgetIds: IntArray) {
        VibeWidgetUpdater.updateCompact(context, manager, appWidgetIds)
    }

    override fun onReceive(context: Context, intent: Intent) {
        super.onReceive(context, intent)
        if (intent.action == VibeWidgetUpdater.ACTION_WIDGET) {
            val cmd = intent.getStringExtra(VibeWidgetUpdater.EXTRA_CMD) ?: return
            Media3AudioPlugin.instance?.dispatchRemoteCommand(cmd)
        }
    }
}

class VibeAudioWidgetWide : AppWidgetProvider() {
    override fun onUpdate(context: Context, manager: AppWidgetManager, appWidgetIds: IntArray) {
        VibeWidgetUpdater.updateWide(context, manager, appWidgetIds)
    }

    override fun onReceive(context: Context, intent: Intent) {
        super.onReceive(context, intent)
        if (intent.action == VibeWidgetUpdater.ACTION_WIDGET) {
            val cmd = intent.getStringExtra(VibeWidgetUpdater.EXTRA_CMD) ?: return
            Media3AudioPlugin.instance?.dispatchRemoteCommand(cmd)
        }
    }
}
