package com.staticcuts.app

import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import kotlin.concurrent.thread

// Runs about every 15 minutes (Android decides exactly, to save battery),
// also after restarts: sends any plays still waiting, shows new notifications,
// refreshes the home screen widget and looks for new songs for Local Cuts.
class SyncJob : JobService() {
    override fun onStartJob(params: JobParameters): Boolean {
        thread(isDaemon = true) {
            try { runOnce(applicationContext) } catch (_: Exception) { /* next time */ }
            jobFinished(params, false)
        }
        return true
    }

    override fun onStopJob(params: JobParameters): Boolean = true

    companion object {
        private const val ID = 42

        fun schedule(ctx: Context) {
            val js = ctx.getSystemService(JobScheduler::class.java) ?: return
            if (js.getPendingJob(ID) != null) return
            js.schedule(JobInfo.Builder(ID, ComponentName(ctx, SyncJob::class.java))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .setPeriodic(15 * 60 * 1000L)
                .setPersisted(true)
                .build())
        }

        fun runOnce(ctx: Context) {
            PlayQueue.flush(ctx)
            feed(ctx)
            LocalFolders.checkNew(ctx, notify = !MainActivity.visible)
        }

        // New notifications since last time, and this week's top songs.
        fun feed(ctx: Context) {
            val p = PlayQueue.prefs(ctx)
            val body = JSONObject().put("action", "feed")
            p.getString("feedSince", null)?.let { body.put("since", it) }
            val r = Phone.call(ctx, body) ?: return
            p.edit().putString("feedSince", r.optString("now"))
                .putString("widget", JSONObject().put("top", r.optJSONArray("top") ?: JSONArray()).put("week", r.optInt("week")).toString())
                .apply()
            TopWidget.update(ctx)
            if (!p.getBoolean("notify", false)) return
            val list = r.optJSONArray("notifications") ?: return
            for (i in 0 until list.length()) {
                val n = list.optJSONObject(i) ?: continue
                Notifier.post(ctx, n.optString("id").hashCode(), Notifier.UPDATES,
                    n.optString("title"), n.optString("body").ifBlank { null }, n.optString("link").ifBlank { "/notifications" })
            }
        }
    }
}
