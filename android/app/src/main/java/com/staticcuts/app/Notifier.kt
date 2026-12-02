package com.staticcuts.app

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build

// The app's own notifications: archive updates (what the bell shows), the
// quiet "now playing" card, and Local Cuts ("new songs to tidy").
object Notifier {
    const val UPDATES = "updates"
    const val NOW = "now_playing"
    const val LOCAL = "local_cuts"
    const val NOW_ID = 7
    const val LOCAL_ID = 8

    fun channels(ctx: Context) {
        val nm = ctx.getSystemService(NotificationManager::class.java) ?: return
        nm.createNotificationChannel(NotificationChannel(UPDATES, "Archive updates", NotificationManager.IMPORTANCE_DEFAULT).apply {
            description = "New leaks, snippets and releases from artists you follow, messages and more."
        })
        nm.createNotificationChannel(NotificationChannel(NOW, "Now playing", NotificationManager.IMPORTANCE_LOW).apply {
            description = "What's playing, in the archive."
            setShowBadge(false)
        })
        nm.createNotificationChannel(NotificationChannel(LOCAL, "Local Cuts", NotificationManager.IMPORTANCE_LOW).apply {
            description = "New songs in your music folder, ready to tidy."
        })
    }

    // Allowed by Android (and, from Android 13, by the person).
    fun allowed(ctx: Context): Boolean {
        val nm = ctx.getSystemService(NotificationManager::class.java) ?: return false
        if (!nm.areNotificationsEnabled()) return false
        return Build.VERSION.SDK_INT < 33 || ctx.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
    }

    // Opens a Static-Cuts page in the app.
    fun open(ctx: Context, path: String): PendingIntent {
        val url = if (path.startsWith("http")) path else "https://static-cuts.com" + (if (path.startsWith("/")) path else "/$path")
        val i = Intent(Intent.ACTION_VIEW, Uri.parse(url), ctx, MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        return PendingIntent.getActivity(ctx, url.hashCode(), i, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    }

    fun post(ctx: Context, id: Int, channel: String, title: String, text: String?, path: String, ongoing: Boolean = false) {
        if (!allowed(ctx)) return
        channels(ctx)
        val n = Notification.Builder(ctx, channel)
            .setSmallIcon(R.drawable.ic_stat)
            .setContentTitle(title)
            .setContentText(text)
            .setStyle(Notification.BigTextStyle().bigText(text))
            .setContentIntent(open(ctx, path))
            .setAutoCancel(!ongoing)
            .setOnlyAlertOnce(true)
            .setColor(0xFF8B7CF6.toInt())
            .build()
        try { ctx.getSystemService(NotificationManager::class.java)?.notify(id, n) } catch (_: SecurityException) { /* not allowed */ }
    }

    // A Static-Cuts notification (from the instant push or the 15-minute
    // check), shown once only, however it arrives.
    fun postOnce(ctx: Context, notificationId: String, title: String, text: String?, path: String) {
        val p = ctx.getSharedPreferences("shown", Context.MODE_PRIVATE)
        synchronized(this) {
            val seen = p.getString("ids", "")!!.split(',').filter { it.isNotBlank() }
            if (notificationId in seen) return
            p.edit().putString("ids", (seen.takeLast(199) + notificationId).joinToString(",")).apply()
        }
        post(ctx, notificationId.hashCode(), UPDATES, title, text, path)
    }

    fun cancel(ctx: Context, id: Int) {
        ctx.getSystemService(NotificationManager::class.java)?.cancel(id)
    }
}
