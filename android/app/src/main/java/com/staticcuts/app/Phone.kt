package com.staticcuts.app

import android.content.Context
import org.json.JSONObject

// The app's requests to Static-Cuts with this phone's key (the scrobble
// function): what's playing in the archive, and new notifications plus this
// week's top songs. The key is made in Settings inside the app.
object Phone {
    fun key(ctx: Context): String? = PlayQueue.prefs(ctx).getString("key", null)

    // Blocking: call from a background thread. Null when offline or unlinked.
    fun call(ctx: Context, body: JSONObject): JSONObject? {
        val key = key(ctx) ?: return null
        val (code, text) = PlayQueue.post(body.put("key", key).toString())
        if (code == 401) { PlayQueue.prefs(ctx).edit().remove("key").apply(); return null }
        if (code != 200) return null
        return try { JSONObject(text) } catch (_: Exception) { null }
    }
}
