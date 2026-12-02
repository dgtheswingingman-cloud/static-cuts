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
import java.time.Instant

// Notices what music apps are playing (Spotify, local files in Spotify, other
// players) through Android's media sessions, and logs a play once you've
// listened long enough: half the song or 4 minutes, and only songs over 30
// seconds (the usual scrobbling rule). Runs while the app has notification
// access; it reads only what's playing, never notification text.
class PlayListener : NotificationListenerService() {
    private var sessions: MediaSessionManager? = null
    // By session (Android hands out new controller objects for the same session).
    private val watched = mutableMapOf<MediaSession.Token, Pair<MediaController, MediaController.Callback>>()
    private val tracks = mutableMapOf<String, Current>() // by player app
    private val main = Handler(Looper.getMainLooper())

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

    private fun changed(c: MediaController) {
        val app = c.packageName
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
        PlayQueue.add(this, t.artist, t.title, t.album, t.durationMs, heard, t.startedAt, app)
    }

    private fun finish(app: String) {
        check(app)
        tracks.remove(app)
    }
}
