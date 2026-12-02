package com.staticcuts.app

import android.app.Activity
import android.content.ComponentName
import android.content.Intent
import android.provider.Settings
import android.webkit.JavascriptInterface
import org.json.JSONObject

// window.StaticCutsApp, for the site. Only static-cuts.com pages are loaded in
// the app (others open in the browser), so only the site can call this.
class Bridge(private val activity: Activity) {

    @JavascriptInterface
    fun version(): String = BuildConfig.VERSION_NAME

    // {linked, access, queued, sent, lastError, lastSentAt, nowPlaying}
    @JavascriptInterface
    fun scrobbleStatus(): String {
        val p = PlayQueue.prefs(activity)
        return JSONObject()
            .put("linked", p.getString("key", null) != null)
            .put("access", hasAccess())
            .put("queued", PlayQueue.queued(activity))
            .put("sent", p.getInt("sent", 0))
            .put("lastError", p.getString("lastError", null) ?: JSONObject.NULL)
            .put("lastSentAt", p.getString("lastSentAt", null) ?: JSONObject.NULL)
            .put("nowPlaying", p.getString("nowPlaying", null) ?: JSONObject.NULL)
            .toString()
    }

    // The phone key made in Settings (rpc_scrobble_key_create).
    @JavascriptInterface
    fun linkScrobbling(key: String) {
        if (!key.startsWith("scp_")) return
        PlayQueue.prefs(activity).edit().putString("key", key).remove("lastError").apply()
        PlayQueue.flush(activity)
    }

    @JavascriptInterface
    fun unlinkScrobbling() {
        PlayQueue.prefs(activity).edit().remove("key").apply()
    }

    // Android's own screen for giving the app notification access.
    @JavascriptInterface
    fun openAccessSettings() {
        activity.runOnUiThread {
            activity.startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS))
        }
    }

    @JavascriptInterface
    fun flush() = PlayQueue.flush(activity)

    private fun hasAccess(): Boolean {
        val flat = Settings.Secure.getString(activity.contentResolver, "enabled_notification_listeners") ?: return false
        val me = ComponentName(activity, PlayListener::class.java)
        return flat.split(":").any { ComponentName.unflattenFromString(it) == me }
    }
}
