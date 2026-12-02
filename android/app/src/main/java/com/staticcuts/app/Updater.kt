package com.staticcuts.app

import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.net.Uri
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import kotlin.concurrent.thread

// Checks for a newer build when the app opens. If there is one, asks to
// update; "Update" downloads the new APK, and you tap it to install over this
// one (Android always asks before installing an app from outside the Play
// Store). "Later" skips that version until a newer one comes out.
object Updater {
    private const val BASE = "https://github.com/dgtheswingingman-cloud/static-cuts/releases/download/android-latest/"

    fun check(activity: Activity) {
        thread(isDaemon = true) {
            val latest = try {
                val c = URL(BASE + "version.json").openConnection() as HttpURLConnection
                c.connectTimeout = 10_000; c.readTimeout = 10_000
                val body = c.inputStream.bufferedReader().use { it.readText() }
                c.disconnect()
                JSONObject(body).optInt("versionCode", 0)
            } catch (_: Exception) { 0 }
            val prefs = activity.getSharedPreferences("updates", Activity.MODE_PRIVATE)
            if (latest <= BuildConfig.VERSION_CODE || latest <= prefs.getInt("skipped", 0)) return@thread
            activity.runOnUiThread {
                if (activity.isFinishing) return@runOnUiThread
                AlertDialog.Builder(activity)
                    .setTitle("Update available")
                    .setMessage("A new version of Static-Cuts is ready (0.1.$latest). Download it, then tap the file to install.")
                    .setPositiveButton("Update") { _, _ ->
                        try { activity.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(BASE + "Static-Cuts.apk"))) } catch (_: Exception) {}
                    }
                    .setNegativeButton("Later") { _, _ -> prefs.edit().putInt("skipped", latest).apply() }
                    .show()
            }
        }
    }
}
