package com.staticcuts.app

import android.app.Notification
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.PowerManager

// Keeps Local Cuts going while it fixes or tidies a big folder (owner, 3 Dec:
// "so I have to keep it open the whole time?"). While the page is working it
// runs as a foreground service: a "Fixing songs: 240 of 2,984" notification,
// and the phone kept from sleeping (a partial wake lock, released when the
// work ends or after 3 hours at most), so leaving the app or locking the
// screen doesn't stop it. The screen itself is kept awake while the app is
// open (MainActivity). The page starts and stops it through the bridge
// (workStart / workProgress / workStop).
class WorkService : Service() {
    private var lock: PowerManager.WakeLock? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == STOP) {
            stop()
            return START_NOT_STICKY
        }
        val n = build(this, intent?.getStringExtra("title") ?: "Local Cuts is working", intent?.getIntExtra("done", 0) ?: 0, intent?.getIntExtra("total", 0) ?: 0)
        try {
            if (Build.VERSION.SDK_INT >= 29) startForeground(ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
            else startForeground(ID, n)
        } catch (_: Exception) {
            // Android refused (e.g. started from the background): the page
            // carries on while the app is open, as before.
            stopSelf()
            return START_NOT_STICKY
        }
        if (lock == null) {
            lock = (getSystemService(Context.POWER_SERVICE) as PowerManager)
                .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "StaticCuts:LocalCuts")
                .apply { setReferenceCounted(false); acquire(3 * 60 * 60 * 1000L) }
        }
        return START_NOT_STICKY
    }

    private fun stop() {
        try { lock?.release() } catch (_: Exception) {}
        lock = null
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    override fun onDestroy() {
        try { lock?.release() } catch (_: Exception) {}
        lock = null
        super.onDestroy()
    }

    companion object {
        const val ID = 9
        private const val STOP = "stop"
        @Volatile var running = false
            private set

        private fun build(ctx: Context, title: String, done: Int, total: Int): Notification {
            Notifier.channels(ctx)
            val text = if (total > 0) "%,d of %,d. You can leave the app; it carries on.".format(done, total) else "You can leave the app; it carries on."
            return Notification.Builder(ctx, Notifier.LOCAL)
                .setSmallIcon(R.drawable.ic_stat)
                .setContentTitle(title)
                .setContentText(text)
                .setProgress(total.coerceAtLeast(0), done.coerceIn(0, total.coerceAtLeast(0)), total <= 0)
                .setContentIntent(Notifier.open(ctx, "/local"))
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setColor(0xFF8B7CF6.toInt())
                .build()
        }

        fun start(ctx: Context, title: String, done: Int, total: Int) {
            running = true
            val i = Intent(ctx, WorkService::class.java).putExtra("title", title).putExtra("done", done).putExtra("total", total)
            try { ctx.startForegroundService(i) } catch (_: Exception) { running = false }
        }

        // Just the notification's numbers (no new service start each song).
        fun progress(ctx: Context, title: String, done: Int, total: Int) {
            if (!running) return start(ctx, title, done, total)
            if (!Notifier.allowed(ctx)) return
            try { ctx.getSystemService(NotificationManager::class.java)?.notify(ID, build(ctx, title, done, total)) } catch (_: SecurityException) {}
        }

        fun stop(ctx: Context) {
            if (!running) return
            running = false
            try { ctx.startService(Intent(ctx, WorkService::class.java).setAction(STOP)) } catch (_: Exception) {}
        }
    }
}
