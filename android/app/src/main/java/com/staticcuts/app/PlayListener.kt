package com.staticcuts.app

import android.content.ComponentName
import android.media.MediaMetadata
import android.media.session.MediaController
import android.media.session.MediaSession
import android.media.session.MediaSessionManager
import android.media.session.PlaybackState
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.service.notification.NotificationListenerService
import org.json.JSONObject
import java.time.Instant
import java.util.concurrent.Executors

// Notices what music apps are playing (Spotify, local files in Spotify, other
// players) through Android's media sessions, and logs a play once you've
// listened long enough: half the song or 4 minutes, and only songs over 30
// seconds (the usual scrobbling rule). Runs while the app has notification
// access; it reads only what's playing, never notification text.
// With "now playing info" on, it also shows a quiet notification saying what
// the song is in the archive ("Leaked 2019 · 3 other versions").
class PlayListener : NotificationListenerService() {
    private var sessions: MediaSessionManager? = null
    // By session (Android hands out new controller objects for the same session).
    private val watched = mutableMapOf<MediaSession.Token, Pair<MediaController, MediaController.Callback>>()
    private val tracks = mutableMapOf<String, Current>() // by player app
    private val main = Handler(Looper.getMainLooper())
    private val lookups = Executors.newSingleThreadExecutor()
    // "artist|title" -> the song in the archive (or not found), so a song
    // played again isn't looked up again.
    private val cards = object : LinkedHashMap<String, JSONObject>(64, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, JSONObject>?) = size > 200
    }
    private var shown: String? = null

    private data class Current(
        val artist: String, val title: String, val album: String?, val durationMs: Long,
        val startedAt: Instant, var listenedMs: Long = 0, var playingSince: Long = -1, var logged: Boolean = false,
    )

    private val onSessions = MediaSessionManager.OnActiveSessionsChangedListener { list -> watch(list ?: emptyList()) }

    override fun onListenerConnected() {
        super.onListenerConnected()
        val msm = getSystemService(MediaSessionManager::class.java) ?: return
        sessions = msm
        val me = ComponentName(this, PlayListener::class.java)
        try {
            msm.addOnActiveSessionsChangedListener(onSessions, me, main)
            watch(msm.getActiveSessions(me))
        } catch (_: SecurityException) { /* access was taken away */ }
        main.postDelayed(tick, 15_000)
    }

    override fun onListenerDisconnected() {
        tracks.keys.toList().forEach { finish(it) }
        sessions?.removeOnActiveSessionsChangedListener(onSessions)
        watched.values.forEach { (c, cb) -> c.unregisterCallback(cb) }
        watched.clear()
        main.removeCallbacks(tick)
        super.onListenerDisconnected()
    }

    // Checks the playing song every 15 seconds, so a long song is logged as soon
    // as it counts (not only when it ends).
    private val tick = object : Runnable {
        override fun run() {
            tracks.keys.toList().forEach { check(it) }
            main.postDelayed(this, 15_000)
        }
    }

    private fun watch(list: List<MediaController>) {
        val now = list.map { it.sessionToken }.toSet()
        watched.keys.filter { it !in now }.forEach { token ->
            watched.remove(token)?.let { (c, cb) -> c.unregisterCallback(cb); finish(c.packageName) }
        }
        for (c in list) {
            if (c.sessionToken in watched || c.packageName == packageName) continue
            val cb = object : MediaController.Callback() {
                override fun onMetadataChanged(metadata: MediaMetadata?) = changed(c)
                override fun onPlaybackStateChanged(state: PlaybackState?) = changed(c)
            }
            c.registerCallback(cb, main)
            watched[c.sessionToken] = c to cb
            changed(c)
        }
    }

    // Videos, browsers and social apps aren't music (4 Dec: YouTube videos were
    // being logged as plays). YouTube Music still counts.
    private val notMusic = Regex("^(com\\.google\\.android\\.youtube(\\.tv|\\.tvkids)?|com\\.google\\.android\\.apps\\.youtube\\.(kids|creator)|com\\.android\\.chrome|com\\.chrome\\..*|org\\.mozilla\\..*|com\\.sec\\.android\\.app\\.sbrowser|com\\.microsoft\\.emmx|com\\.opera\\..*|com\\.brave\\.browser|com\\.duckduckgo\\..*|com\\.netflix\\..*|tv\\.twitch\\..*|com\\.zhiliaoapp\\.musically|com\\.ss\\.android\\.ugc\\..*|com\\.instagram\\..*|com\\.facebook\\..*|com\\.twitter\\.android|com\\.reddit\\.frontpage|com\\.snapchat\\.android|com\\.discord|com\\.amazon\\.avod\\..*|com\\.disney\\..*|com\\.google\\.android\\.apps\\.photos|com\\.google\\.android\\.videos|com\\.whatsapp)$", RegexOption.IGNORE_CASE)

    private fun changed(c: MediaController) {
        val app = c.packageName
        if (notMusic.matches(app)) return
        val md = c.metadata
        val title = md?.getString(MediaMetadata.METADATA_KEY_TITLE)?.trim().orEmpty()
        val artist = (md?.getString(MediaMetadata.METADATA_KEY_ARTIST)
            ?: md?.getString(MediaMetadata.METADATA_KEY_ALBUM_ARTIST))?.trim().orEmpty()
        val playing = c.playbackState?.state == PlaybackState.STATE_PLAYING
        val cur = tracks[app]
        // Something other than a song (no artist), or the song changed: close the old one.
        if (cur != null && (title.isEmpty() || artist.isEmpty() || cur.title != title || cur.artist != artist)) finish(app)
        if (title.isEmpty() || artist.isEmpty()) return
        val t = tracks.getOrPut(app) {
            Current(artist, title, md?.getString(MediaMetadata.METADATA_KEY_ALBUM)?.trim()?.ifEmpty { null },
                md?.getLong(MediaMetadata.METADATA_KEY_DURATION) ?: 0L, Instant.now())
        }
        val clock = SystemClock.elapsedRealtime()
        if (playing && t.playingSince < 0) t.playingSince = clock
        if (!playing && t.playingSince >= 0) { t.listenedMs += clock - t.playingSince; t.playingSince = -1 }
        PlayQueue.prefs(this).edit().putString("nowPlaying", if (playing) "$artist — $title" else null).apply()
        if (playing) nowInfo(artist, title) else if (shown == "$artist|$title") hideInfo()
        check(app)
    }

    private fun listened(t: Current): Long =
        t.listenedMs + if (t.playingSince >= 0) SystemClock.elapsedRealtime() - t.playingSince else 0

    // Logs the song once it counts.
    private fun check(app: String) {
        val t = tracks[app] ?: return
        if (t.logged) return
        val heard = listened(t)
        val enough = if (t.durationMs > 0) t.durationMs > 30_000 && heard >= minOf(t.durationMs / 2, 240_000)
                     else heard >= 60_000 // length unknown: a minute counts
        if (!enough) return
        t.logged = true
        // Scrobbling switched off in Settings (the phone stays linked for the rest).
        if (!PlayQueue.prefs(this).getBoolean("scrobbleOn", true)) return
        PlayQueue.add(this, t.artist, t.title, t.album, t.durationMs, heard, t.startedAt, app)
    }

    // ---- now playing info
    private fun nowInfo(artist: String, title: String) {
        val k = "$artist|$title"
        if (!PlayQueue.prefs(this).getBoolean("nowInfo", false) || Phone.key(this) == null) { if (shown != null) hideInfo(); return }
        if (shown == k) return
        shown = k
        val ctx = applicationContext
        lookups.execute {
            val card = synchronized(cards) { cards[k] } ?: (Phone.call(ctx, JSONObject().put("action", "lookup").put("artist", artist).put("title", title))
                ?.also { c -> synchronized(cards) { cards[k] = c } } ?: return@execute)
            main.post {
                if (shown != k) return@post
                if (!card.optBoolean("found")) { Notifier.cancel(ctx, Notifier.NOW_ID); return@post }
                Notifier.post(ctx, Notifier.NOW_ID, Notifier.NOW, "${card.optString("title")} · ${card.optString("artist")}",
                    describe(card), "/song/" + card.optString("track_id"), ongoing = true)
            }
        }
    }

    private fun hideInfo() {
        shown = null
        Notifier.cancel(this, Notifier.NOW_ID)
    }

    // "Leaked 2019 · 3 other versions · in the archive"
    private fun describe(c: JSONObject): String {
        val status = c.optString("status").replaceFirstChar { it.uppercase() }
        val year = if (c.isNull("year")) null else c.optInt("year")
        val v = c.optInt("versions")
        return listOfNotNull(
            if (year != null && year > 0) "$status $year" else status,
            if (v > 0) "$v other version${if (v == 1) "" else "s"}" else null,
            c.optString("album").takeIf { it.isNotBlank() && !c.isNull("album") },
        ).joinToString(" · ")
    }

    private fun finish(app: String) {
        tracks[app]?.let { if (shown == "${it.artist}|${it.title}") hideInfo() }
        check(app)
        tracks.remove(app)
    }
}
