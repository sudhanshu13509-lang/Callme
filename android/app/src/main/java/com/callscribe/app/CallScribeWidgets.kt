package com.callscribe.app

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.os.Build
import android.widget.RemoteViews

object CallScribeWidgetUpdater {
    fun buildSyncPendingIntent(context: Context, requestCode: Int): PendingIntent {
        val intent = Intent(context, FolderWatchService::class.java).apply {
            action = FolderWatchService.ACTION_SYNC_NOW
        }
        val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            PendingIntent.getForegroundService(context, requestCode, intent, flags)
        } else {
            PendingIntent.getService(context, requestCode, intent, flags)
        }
    }

    fun buildOpenPendingIntent(context: Context, requestCode: Int): PendingIntent {
        val intent = Intent(context, MainActivity::class.java).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
        }
        val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        return PendingIntent.getActivity(context, requestCode, intent, flags)
    }

    fun refreshAll(context: Context) {
        val mgr = AppWidgetManager.getInstance(context)
        val prefs = context.getSharedPreferences("callscribe", Context.MODE_PRIVATE)
        val watching = prefs.getBoolean("is_watching", false)
        val cooling = prefs.getBoolean("cooling_down", false)

        val iconIds = mgr.getAppWidgetIds(ComponentName(context, CallScribeIconWidget::class.java))
        for (id in iconIds) {
            val rv = RemoteViews(context.packageName, R.layout.widget_icon)
            rv.setOnClickPendingIntent(R.id.widget_icon_root, buildSyncPendingIntent(context, 100 + id))
            mgr.updateAppWidget(id, rv)
        }

        val actionIds = mgr.getAppWidgetIds(ComponentName(context, CallScribeActionWidget::class.java))
        for (id in actionIds) {
            val rv = RemoteViews(context.packageName, R.layout.widget_action)
            val statusLabel = when {
                cooling -> "Cooling down — auto-resumes"
                watching -> "Watching live"
                else -> "Paused — tap Resume"
            }
            rv.setTextViewText(R.id.widget_status_text, statusLabel)
            rv.setTextColor(R.id.widget_status_text, Color.parseColor(if (watching && !cooling) "#2DD4BF" else "#FCD34D"))
            rv.setOnClickPendingIntent(R.id.widget_open_icon, buildOpenPendingIntent(context, 200 + id))
            rv.setOnClickPendingIntent(R.id.widget_btn_resume, buildSyncPendingIntent(context, 300 + id))
            rv.setOnClickPendingIntent(R.id.widget_btn_sync, buildSyncPendingIntent(context, 400 + id))
            mgr.updateAppWidget(id, rv)
        }
    }
}

class CallScribeIconWidget : AppWidgetProvider() {
    override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
        CallScribeWidgetUpdater.refreshAll(context)
    }
}

class CallScribeActionWidget : AppWidgetProvider() {
    override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
        CallScribeWidgetUpdater.refreshAll(context)
    }
}
