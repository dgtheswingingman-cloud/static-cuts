package com.staticcuts.app

import android.content.Context
import com.google.firebase.messaging.FirebaseMessaging
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import org.json.JSONObject
import kotlin.concurrent.thread

// Instant notifications (owner, 2 Dec): Static-Cuts sends each new
// notification to this phone through Firebase as soon as it happens (the
// send-push function). The 15-minute check (SyncJob) still runs as a back-up;
// each notification is only ever shown once.
class PushService : FirebaseMessagingService() {
    override fun onNewToken(token: String) {
        Push.sync(applicationContext)
    }

    override fun onMessageReceived(msg: RemoteMessage) {
        val d = msg.data
        if (!PlayQueue.prefs(this).getBoolean("notify", false)) return
        Notifier.postOnce(applicationContext, d["id"] ?: return, d["title"] ?: return, d["body"]?.ifBlank { null }, d["url"] ?: "/notifications")
    }
}

object Push {
    // Tells Static-Cuts where to send this phone's notifications (or to stop).
    fun sync(ctx: Context) {
        val app = ctx.applicationContext
        if (Phone.key(app) == null) return
        val on = PlayQueue.prefs(app).getBoolean("notify", false)
        try {
            FirebaseMessaging.getInstance().token.addOnSuccessListener { token ->
                thread(isDaemon = true) {
                    val r = Phone.call(app, JSONObject().put("action", "push_token").put("token", token).put("on", on))
                    if (r != null) PlayQueue.prefs(app).edit().putBoolean("pushOn", on).apply()
                }
            }
        } catch (_: Exception) { /* no Google Play services: the 15-minute check still works */ }
    }
}
