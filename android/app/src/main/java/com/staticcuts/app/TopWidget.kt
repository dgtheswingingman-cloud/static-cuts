package com.staticcuts.app

import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.view.View
import android.widget.RemoteViews
import org.json.JSONObject
import kotlin.concurrent.thread

// Home screen widget: your top songs this week (from the plays the app logs).
// Tapping it opens Your listening.
class TopWidget : AppWidgetProvider() {
    override fun onUpdate(ctx: Context, mgr: AppWidgetManager, ids: IntArray) {
        render(ctx, mgr, ids)
        val app = ctx.applicationContext
        thread(isDaemon = true) { try { SyncJob.feed(app) } catch (_: Exception) {} }
    }

    companion object {
        private val ROWS = intArrayOf(R.id.w_row1, R.id.w_row2, R.id.w_row3, R.id.w_row4, R.id.w_row5)

        fun update(ctx: Context) {
            val mgr = AppWidgetManager.getInstance(ctx) ?: return
            val ids = mgr.getAppWidgetIds(ComponentName(ctx, TopWidget::class.java))
            if (ids.isNotEmpty()) render(ctx, mgr, ids)
        }

        fun render(ctx: Context, mgr: AppWidgetManager, ids: IntArray) {
            val v = RemoteViews(ctx.packageName, R.layout.widget_top)
            val data = try { JSONObject(PlayQueue.prefs(ctx).getString("widget", "{}") ?: "{}") } catch (_: Exception) { JSONObject() }
            val top = data.optJSONArray("top")
            val week = data.optInt("week", 0)
            v.setTextViewText(R.id.w_sub, if (week > 0) "$week play${if (week == 1) "" else "s"} this week" else "")
            val linked = Phone.key(ctx) != null
            v.setTextViewText(R.id.w_empty, if (!linked) "Open Static-Cuts and turn on phone scrobbling in Settings." else "Play some music: your top songs this week show up here.")
            v.setViewVisibility(R.id.w_empty, if (top == null || top.length() == 0) View.VISIBLE else View.GONE)
            for ((i, id) in ROWS.withIndex()) {
                val s = top?.optJSONObject(i)
                if (s == null) { v.setViewVisibility(id, View.GONE); continue }
                v.setViewVisibility(id, View.VISIBLE)
                val n = s.optInt("plays")
                v.setTextViewText(id, "${i + 1}  ${s.optString("title")} · ${s.optString("artist")}  ($n)")
            }
            v.setOnClickPendingIntent(R.id.w_root, Notifier.open(ctx, "/listening"))
            mgr.updateAppWidget(ids, v)
        }
    }
}
