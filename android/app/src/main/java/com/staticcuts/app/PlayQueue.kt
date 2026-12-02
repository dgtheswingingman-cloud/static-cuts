package com.staticcuts.app

import android.content.Context
import android.content.SharedPreferences
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.time.Instant
import java.util.concurrent.Executors

// Plays waiting to be sent, kept on the phone until Static-Cuts has them (so
// nothing is lost offline). Sent to the scrobble function in batches.
object PlayQueue {
    private const val ENDPOINT = "https://pcuyzaamcsegblrauxsa.supabase.co/functions/v1/scrobble"
    private const val MAX_QUEUE = 5000
    private val worker = Executors.newSingleThreadExecutor()
    private val lock = Any()

    fun prefs(ctx: Context): SharedPreferences = ctx.getSharedPreferences("scrobbling", Context.MODE_PRIVATE)

    fun queued(ctx: Context): Int = synchronized(lock) { load(ctx).length() }

    fun add(ctx: Context, artist: String, title: String, album: String?, durationMs: Long, listenedMs: Long, startedAt: Instant, app: String) {
        synchronized(lock) {
            val q = load(ctx)
            q.put(JSONObject()
                .put("played_at", startedAt.toString())
                .put("artist", artist).put("title", title)
                .put("album", album ?: JSONObject.NULL)
                .put("duration_ms", if (durationMs > 0) durationMs else JSONObject.NULL)
                .put("listened_ms", listenedMs)
                .put("app", app))
            // Never grow without end if it can't send for a long time.
            while (q.length() > MAX_QUEUE) q.remove(0)
            save(ctx, q)
        }
        flush(ctx)
    }

    // Sends what's waiting, if this phone is linked. Safe to call any time.
    fun flush(ctx: Context) {
        val app = ctx.applicationContext
        worker.execute {
            val key = prefs(app).getString("key", null) ?: return@execute
            while (true) {
                val batch = synchronized(lock) {
                    val q = load(app)
                    JSONArray().also { b -> for (i in 0 until minOf(200, q.length())) b.put(q.get(i)) }
                }
                if (batch.length() == 0) return@execute
                val (code, body) = post(JSONObject().put("key", key).put("plays", batch).toString())
                if (code == 200) {
                    synchronized(lock) {
                        val q = load(app)
                        val rest = JSONArray()
                        for (i in batch.length() until q.length()) rest.put(q.get(i))
                        save(app, rest)
                    }
                    val saved = try { JSONObject(body).optInt("saved", 0) } catch (_: Exception) { 0 }
                    val p = prefs(app)
                    p.edit().putInt("sent", p.getInt("sent", 0) + saved)
                        .putString("lastSentAt", Instant.now().toString()).remove("lastError").apply()
                } else {
                    val msg = try { JSONObject(body).optString("error") } catch (_: Exception) { "" }
                    prefs(app).edit().putString("lastError", msg.ifEmpty { if (code == 0) "No connection. Will try again." else "Couldn't send ($code)." }).apply()
                    // An unlinked phone: stop until it's linked again.
                    if (code == 401) prefs(app).edit().remove("key").apply()
                    return@execute
                }
            }
        }
    }

    private fun post(json: String): Pair<Int, String> = try {
        val c = URL(ENDPOINT).openConnection() as HttpURLConnection
        c.requestMethod = "POST"
        c.connectTimeout = 15_000
        c.readTimeout = 20_000
        c.doOutput = true
        c.setRequestProperty("Content-Type", "application/json")
        c.outputStream.use { it.write(json.toByteArray()) }
        val code = c.responseCode
        val body = (if (code in 200..299) c.inputStream else c.errorStream)?.bufferedReader()?.use { it.readText() } ?: ""
        c.disconnect()
        code to body
    } catch (_: Exception) { 0 to "" }

    private fun load(ctx: Context): JSONArray = try { JSONArray(prefs(ctx).getString("queue", "[]")) } catch (_: Exception) { JSONArray() }
    private fun save(ctx: Context, q: JSONArray) = prefs(ctx).edit().putString("queue", q.toString()).apply()
}
