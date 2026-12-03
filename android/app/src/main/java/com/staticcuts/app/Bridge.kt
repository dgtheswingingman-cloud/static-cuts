package com.staticcuts.app

import android.content.ComponentName
import android.content.Intent
import android.provider.Settings
import android.util.Base64
import android.webkit.JavascriptInterface
import org.json.JSONArray
import org.json.JSONObject
import kotlin.concurrent.thread

// window.StaticCutsApp, for the site. Only static-cuts.com pages are loaded in
// the app (others open in the browser), so only the site can call this.
class Bridge(private val activity: MainActivity) {

    @JavascriptInterface
    fun version(): String = BuildConfig.VERSION_NAME

    // {linked, scrobbling, access, queued, sent, lastError, lastSentAt,
    //  nowPlaying, notify, notifyAllowed, nowInfo}
    @JavascriptInterface
    fun scrobbleStatus(): String {
        val p = PlayQueue.prefs(activity)
        return JSONObject()
            .put("linked", p.getString("key", null) != null)
            .put("scrobbling", p.getBoolean("scrobbleOn", true))
            .put("access", hasAccess())
            .put("queued", PlayQueue.queued(activity))
            .put("sent", p.getInt("sent", 0))
            .put("lastError", p.getString("lastError", null) ?: JSONObject.NULL)
            .put("lastSentAt", p.getString("lastSentAt", null) ?: JSONObject.NULL)
            .put("nowPlaying", p.getString("nowPlaying", null) ?: JSONObject.NULL)
            .put("notify", p.getBoolean("notify", false))
            .put("notifyAllowed", Notifier.allowed(activity))
            .put("nowInfo", p.getBoolean("nowInfo", false))
            .toString()
    }

    // The phone key made in Settings (rpc_scrobble_key_create). Links this
    // phone for scrobbling, notifications, now playing and the widget.
    @JavascriptInterface
    fun linkScrobbling(key: String) {
        if (!key.startsWith("scp_")) return
        PlayQueue.prefs(activity).edit().putString("key", key).remove("lastError").apply()
        PlayQueue.flush(activity)
        thread(isDaemon = true) { try { SyncJob.feed(activity.applicationContext) } catch (_: Exception) {} }
        Push.sync(activity)
    }

    // Unlinks this phone completely.
    @JavascriptInterface
    fun unlinkScrobbling() {
        PlayQueue.prefs(activity).edit().remove("key").apply()
        TopWidget.update(activity)
    }

    @JavascriptInterface
    fun setScrobbling(on: Boolean) {
        PlayQueue.prefs(activity).edit().putBoolean("scrobbleOn", on).apply()
    }

    @JavascriptInterface
    fun setNotify(on: Boolean) {
        PlayQueue.prefs(activity).edit().putBoolean("notify", on).apply()
        if (on) activity.runOnUiThread { activity.askNotifications() }
        Push.sync(activity)
    }

    @JavascriptInterface
    fun setNowInfo(on: Boolean) {
        PlayQueue.prefs(activity).edit().putBoolean("nowInfo", on).apply()
        if (on) activity.runOnUiThread { activity.askNotifications() } else Notifier.cancel(activity, Notifier.NOW_ID)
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

    // The "No signal" screen's Try again.
    @JavascriptInterface
    fun retry() = activity.retry()

    // ---- Local Cuts (app/local/desktop.ts)
    @JavascriptInterface
    fun lcFolders(): String = LocalFolders.folders(activity).toString()

    @JavascriptInterface
    fun lcChoose(which: String, id: String) {
        if (which != "watch" && which != "library") return activity.answer(id, false, null, "Unknown folder.")
        activity.runOnUiThread { activity.pickFolder(which, id) }
    }

    @JavascriptInterface
    fun lcList(id: String) {
        thread(isDaemon = true) {
            val rels = try { LocalFolders.list(activity).keys.toList() } catch (e: Exception) { return@thread activity.answer(id, false, null, e.message) }
            activity.answer(id, true, JSONArray(rels).toString(), null)
        }
    }

    @JavascriptInterface
    fun lcWrite(path: String, b64: String, first: Boolean, last: Boolean): String =
        try { LocalFolders.writePart(activity, path, Base64.decode(b64, Base64.DEFAULT), first, last) } catch (e: Exception) { e.message ?: "Couldn't save." }

    @JavascriptInterface
    fun lcTakePending(): String = LocalFolders.takePending(activity)

    // The changes list, into the music folder (when fixing songs in place).
    @JavascriptInterface
    fun lcWriteWatch(path: String, b64: String, first: Boolean, last: Boolean): String =
        try { LocalFolders.writePart(activity, path, Base64.decode(b64, Base64.DEFAULT), first, last, "watch") } catch (e: Exception) { e.message ?: "Couldn't save." }

    // "copy" (tidy copies in another folder) or "replace" (fix songs in place).
    @JavascriptInterface
    fun lcSetMode(mode: String): String { LocalFolders.setMode(activity, mode); return LocalFolders.folders(activity).toString() }

    @JavascriptInterface
    fun lcReplace(rel: String, newName: String, b64: String, first: Boolean, last: Boolean): String =
        try { LocalFolders.replacePart(activity, rel, newName, Base64.decode(b64, Base64.DEFAULT), first, last) }
        catch (e: Exception) { JSONObject().put("error", e.message ?: "Couldn't save.").toString() }

    // Local Cuts working through a folder: keep going in the background and
    // keep the screen awake while the app is open (WorkService).
    @JavascriptInterface
    fun workStart(title: String, done: Int, total: Int) {
        WorkService.start(activity.applicationContext, title.take(80), done, total)
        activity.keepAwake(true)
    }

    // The page asks: does this app keep Local Cuts going in the background?
    @JavascriptInterface
    fun workInBackground(): Boolean = true

    @JavascriptInterface
    fun workProgress(title: String, done: Int, total: Int) = WorkService.progress(activity.applicationContext, title.take(80), done, total)

    @JavascriptInterface
    fun workStop() {
        WorkService.stop(activity.applicationContext)
        activity.keepAwake(false)
        activity.workEnded()
    }

    @JavascriptInterface
    fun lcTidied(count: Int, failed: Int) {
        if (MainActivity.visible || count <= 0) return
        Notifier.post(activity, Notifier.LOCAL_ID, Notifier.LOCAL, "Tidied $count new song${if (count == 1) "" else "s"}",
            if (failed > 0) "$failed couldn't be saved." else "They're in the Static-Cuts folder.", "/local")
    }

    private fun hasAccess(): Boolean {
        val flat = Settings.Secure.getString(activity.contentResolver, "enabled_notification_listeners") ?: return false
        val me = ComponentName(activity, PlayListener::class.java)
        return flat.split(":").any { ComponentName.unflattenFromString(it) == me }
    }
}
