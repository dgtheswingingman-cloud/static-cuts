package com.staticcuts.app

import android.content.Context
import android.content.Intent
import android.media.MediaScannerConnection
import android.os.Environment
import android.net.Uri
import android.provider.DocumentsContract
import android.provider.DocumentsContract.Document
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.InputStream

// Local Cuts on the phone (owner, 2 Dec): the two folders of the desktop app,
// picked with Android's folder picker. Songs are read from the first ("where
// new music arrives") and either tidy copies are written into a
// "Static-Cuts" folder in the second (mode "copy", originals untouched), or
// (mode "replace", owner 2 Dec) each song is fixed where it is: the tidied
// file replaces the original, renamed to its clean name. Replacing writes the
// new file in full first and only then removes the old one, so a failed save
// never leaves a broken song. The tidying itself is the website's
// Local Cuts page (app/local), as in the desktop app; this only reads, writes
// and notices new songs.
object LocalFolders {
    private val AUDIO = setOf("mp3", "flac", "m4a", "mp4", "aac", "alac", "wav", "ogg", "oga", "opus", "aif", "aiff", "wma")
    private val lock = Any()
    // rel path -> file, from the last look through the folder.
    private var index: Map<String, Entry> = emptyMap()

    data class Entry(val uri: Uri, val size: Long, val parentId: String, val name: String)

    private fun prefs(ctx: Context) = ctx.getSharedPreferences("localcuts", Context.MODE_PRIVATE)

    fun tree(ctx: Context, which: String): Uri? = prefs(ctx).getString(which, null)?.let(Uri::parse)

    fun mode(ctx: Context): String = prefs(ctx).getString("mode", "copy") ?: "copy"
    fun setMode(ctx: Context, mode: String) { if (mode == "copy" || mode == "replace") prefs(ctx).edit().putString("mode", mode).apply() }
    // Set up enough to tidy new songs.
    fun ready(ctx: Context) = tree(ctx, "watch") != null && (mode(ctx) == "replace" || tree(ctx, "library") != null)

    // {watch, library, mode}: names to show ("Download", "Music"), or null.
    fun folders(ctx: Context): JSONObject {
        val p = prefs(ctx)
        return JSONObject()
            .put("watch", p.getString("watchName", null) ?: JSONObject.NULL)
            .put("library", p.getString("libraryName", null) ?: JSONObject.NULL)
            .put("mode", mode(ctx))
    }

    // After Android's folder picker: keep access to it for good.
    fun chosen(ctx: Context, which: String, uri: Uri) {
        try {
            ctx.contentResolver.takePersistableUriPermission(uri,
                Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
        } catch (_: SecurityException) { /* still works for now */ }
        val id = DocumentsContract.getTreeDocumentId(uri)
        val name = id.substringAfter(':').ifBlank { "Phone storage" }
        val e = prefs(ctx).edit().putString(which, uri.toString()).putString("${which}Name", name)
        // A new watched folder: start fresh (what's already there is tidied
        // with "Tidy what's already in the folder").
        if (which == "watch") e.remove("known").putBoolean("primed", false)
        e.apply()
    }

    private fun isAudio(name: String) = name.substringAfterLast('.', "").lowercase() in AUDIO

    // Every song in the watched folder and its sub-folders (not the tidy
    // "Static-Cuts" folder, if it's inside).
    fun list(ctx: Context): Map<String, Entry> {
        val tree = tree(ctx, "watch") ?: return emptyMap()
        val out = LinkedHashMap<String, Entry>()
        fun walk(docId: String, prefix: String, depth: Int) {
            if (depth > 8 || out.size > 20000) return
            val kids = DocumentsContract.buildChildDocumentsUriUsingTree(tree, docId)
            ctx.contentResolver.query(kids, arrayOf(Document.COLUMN_DOCUMENT_ID, Document.COLUMN_DISPLAY_NAME, Document.COLUMN_MIME_TYPE, Document.COLUMN_SIZE),
                null, null, null)?.use { c ->
                while (c.moveToNext()) {
                    val id = c.getString(0) ?: continue
                    val name = c.getString(1) ?: continue
                    if (name.startsWith(".")) continue
                    if (c.getString(2) == Document.MIME_TYPE_DIR) {
                        if (name != "Static-Cuts") walk(id, "$prefix$name/", depth + 1)
                    } else if (isAudio(name)) {
                        out["$prefix$name"] = Entry(DocumentsContract.buildDocumentUriUsingTree(tree, id), if (c.isNull(3)) 0 else c.getLong(3), docId, name)
                    }
                }
            }
        }
        try { walk(DocumentsContract.getTreeDocumentId(tree), "", 0) } catch (_: Exception) { /* access lost or folder gone */ }
        synchronized(lock) { index = out }
        return out
    }

    fun open(ctx: Context, rel: String): InputStream? {
        val e = synchronized(lock) { index[rel] } ?: list(ctx)[rel] ?: return null
        return try { ctx.contentResolver.openInputStream(e.uri) } catch (_: Exception) { null }
    }

    // ---- writing tidy copies, a piece at a time from the page
    private fun temp(ctx: Context, path: String) = File(ctx.cacheDir, "lcw-" + Integer.toHexString(path.hashCode()) + "-" + path.length)

    // "" when fine, otherwise what went wrong. target: "library" (tidy
    // copies) or "watch" (the changes list, when fixing songs in place).
    fun writePart(ctx: Context, path: String, bytes: ByteArray, first: Boolean, last: Boolean, target: String = "library"): String {
        val lib = tree(ctx, target) ?: return "Choose where the tidy copies go first."
        val t = temp(ctx, "$target:$path")
        try {
            if (first) t.delete()
            t.appendBytes(bytes)
            if (!last) return ""
            val parts = path.split('/').filter { it.isNotBlank() && it != "." && it != ".." }
            if (parts.isEmpty()) return "No file name."
            var dir = DocumentsContract.buildDocumentUriUsingTree(lib, DocumentsContract.getTreeDocumentId(lib))
            for (seg in parts.dropLast(1)) dir = child(ctx, lib, dir, seg, true) ?: return "Couldn't make the folder $seg."
            val name = parts.last()
            val target = child(ctx, lib, dir, name, false)
                ?: DocumentsContract.createDocument(ctx.contentResolver, dir, mime(name), name)
                ?: return "Couldn't save $name."
            ctx.contentResolver.openOutputStream(target, "wt")?.use { out -> t.inputStream().use { it.copyTo(out) } }
                ?: return "Couldn't save $name."
            return ""
        } catch (e: Exception) {
            return e.message ?: "Couldn't save."
        } finally {
            if (last) t.delete()
        }
    }

    // Fixing a song where it is: the tidied file (sent in pieces) replaces
    // the original, under its clean name, in the same folder. Answers
    // {"rel", "size"} for the new file, or {"error"}.
    // Android's own list of music (what Spotify and other players read) skips
    // hidden files, and a fixed song starts under a hidden ".sc-" name. So
    // each fixed song is pointed out to Android by its real path (3 Dec: after
    // Spotify's cache was cleared it found no songs at all).
    private fun realPath(uri: Uri): String? = try {
        val id = DocumentsContract.getDocumentId(uri)
        val vol = id.substringBefore(':'); val rest = id.substringAfter(':', "")
        when {
            vol.equals("primary", true) -> File(Environment.getExternalStorageDirectory(), rest).path
            vol.isNotEmpty() && !vol.contains('/') -> "/storage/$vol/$rest"
            else -> null
        }
    } catch (_: Exception) { null }

    fun scan(ctx: Context, uris: List<Uri>) {
        val paths = uris.mapNotNull { realPath(it) }.distinct()
        if (paths.isEmpty()) return
        try { MediaScannerConnection.scanFile(ctx.applicationContext, paths.toTypedArray(), null, null) } catch (_: Exception) {}
    }

    // Once per app version that needs it: every song in the music folder,
    // so songs fixed before this was added show up in Spotify again.
    fun scanAllOnce(ctx: Context) {
        val p = prefs(ctx)
        if (p.getInt("scannedVersion", 0) >= 1 || tree(ctx, "watch") == null) return
        val all = try { list(ctx).values.map { it.uri } } catch (_: Exception) { return }
        for (chunk in all.chunked(200)) scan(ctx, chunk)
        p.edit().putInt("scannedVersion", 1).apply()
    }

    fun replacePart(ctx: Context, rel: String, newName: String, bytes: ByteArray, first: Boolean, last: Boolean): String {
        val t = temp(ctx, "replace:$rel")
        try {
            if (first) t.delete()
            t.appendBytes(bytes)
            if (!last) return "{}"
            val tree = tree(ctx, "watch") ?: return err("Choose the music folder first.")
            val old = synchronized(lock) { index[rel] } ?: list(ctx)[rel] ?: return err("$rel isn't there any more.")
            val name = newName.replace('/', '-').trim().ifBlank { old.name }
            val parent = DocumentsContract.buildDocumentUriUsingTree(tree, old.parentId)
            val cr = ctx.contentResolver
            // 1. The tidied song in full, under a hidden name.
            val fresh = DocumentsContract.createDocument(cr, parent, mime(name), ".sc-$name") ?: return err("Couldn't save $name.")
            try {
                cr.openOutputStream(fresh, "wt")?.use { out -> t.inputStream().use { it.copyTo(out) } } ?: throw Exception("Couldn't save $name.")
            } catch (e: Exception) {
                try { DocumentsContract.deleteDocument(cr, fresh) } catch (_: Exception) {}
                return err(e.message ?: "Couldn't save $name.")
            }
            // 2. Only then the original goes, and the new one takes the name.
            DocumentsContract.deleteDocument(cr, old.uri)
            // Another song already has that name: "Song (2).mp3".
            val base = name.substringBeforeLast('.'); val ext = name.substringAfterLast('.', "")
            var named: Uri? = null; var finalName = ".sc-$name"
            for (n in listOf(name) + (2..9).map { if (ext.isEmpty()) "$base ($it)" else "$base ($it).$ext" }) {
                named = try { DocumentsContract.renameDocument(cr, fresh, n) } catch (_: Exception) { null }
                if (named != null) { finalName = n; break }
            }
            val dir = rel.substringBeforeLast('/', "")
            val newRel = if (dir.isEmpty()) finalName else "$dir/$finalName"
            // Tell Android: the old song is gone, the fixed one is here.
            scan(ctx, listOf(named ?: fresh, old.uri))
            val size = t.length()
            // Not "new" next time the folder is checked.
            synchronized(lock) {
                val p = prefs(ctx)
                val known = (p.getStringSet("known", emptySet()) ?: emptySet()).toMutableSet()
                known.remove("$rel|${old.size}"); known.add("$newRel|$size")
                p.edit().putStringSet("known", known).apply()
                index = index - rel + (newRel to Entry(named ?: fresh, size, old.parentId, finalName))
            }
            return JSONObject().put("rel", newRel).put("size", size).toString()
        } catch (e: Exception) {
            return err(e.message ?: "Couldn't save.")
        } finally {
            if (last) t.delete()
        }
    }

    private fun err(m: String) = JSONObject().put("error", m).toString()

    private val dirs = HashMap<String, Uri>()

    // A file or folder inside a folder, by name (made if asked and missing).
    private fun child(ctx: Context, tree: Uri, parent: Uri, name: String, makeDir: Boolean): Uri? {
        val cacheKey = "$parent/$name"
        if (makeDir) synchronized(dirs) { dirs[cacheKey]?.let { return it } }
        val parentId = DocumentsContract.getDocumentId(parent)
        val kids = DocumentsContract.buildChildDocumentsUriUsingTree(tree, parentId)
        var found: Uri? = null
        ctx.contentResolver.query(kids, arrayOf(Document.COLUMN_DOCUMENT_ID, Document.COLUMN_DISPLAY_NAME), null, null, null)?.use { c ->
            while (c.moveToNext()) if (c.getString(1) == name) { found = DocumentsContract.buildDocumentUriUsingTree(tree, c.getString(0)); break }
        }
        if (found == null && makeDir) found = DocumentsContract.createDocument(ctx.contentResolver, parent, Document.MIME_TYPE_DIR, name)
        if (makeDir && found != null) synchronized(dirs) { dirs[cacheKey] = found!! }
        return found
    }

    private fun mime(name: String) = when (name.substringAfterLast('.', "").lowercase()) {
        "mp3" -> "audio/mpeg"; "flac" -> "audio/flac"; "m4a", "mp4", "alac", "aac" -> "audio/mp4"
        "wav" -> "audio/wav"; "ogg", "oga", "opus" -> "audio/ogg"; "csv" -> "text/csv"
        else -> "application/octet-stream"
    }

    // ---- new songs
    // Songs that arrived since the last look ("rel|size"), waiting for the
    // Local Cuts page to take them. The first look only remembers what's
    // there. With notify, says so in a notification (the app isn't open).
    fun checkNew(ctx: Context, notify: Boolean): Int {
        val p = prefs(ctx)
        if (!ready(ctx)) return 0
        val now = list(ctx)
        val keys = now.map { (rel, e) -> "$rel|${e.size}" }.toSet()
        val known = p.getStringSet("known", emptySet()) ?: emptySet()
        if (!p.getBoolean("primed", false)) {
            p.edit().putStringSet("known", keys).putBoolean("primed", true).apply()
            return 0
        }
        val fresh = now.filter { (rel, e) -> "$rel|${e.size}" !in known }.keys
        if (fresh.isEmpty()) return 0
        synchronized(lock) {
            val pending = pending(ctx)
            fresh.forEach { if (!pending.contains(it)) pending.put(it) }
            p.edit().putString("pending", pending.toString()).putStringSet("known", keys).apply()
        }
        val waiting = pending(ctx).length()
        if (notify && waiting > 0) {
            Notifier.post(ctx, Notifier.LOCAL_ID, Notifier.LOCAL,
                "$waiting new song${if (waiting == 1) "" else "s"} to fix",
                "Open Static-Cuts and they're fixed right where they are.", "/local")
        }
        return fresh.size
    }

    private fun JSONArray.contains(s: String): Boolean { for (i in 0 until length()) if (optString(i) == s) return true; return false }

    private fun pending(ctx: Context): JSONArray = try { JSONArray(prefs(ctx).getString("pending", "[]")) } catch (_: Exception) { JSONArray() }

    // The page takes what's waiting (once).
    fun takePending(ctx: Context): String = synchronized(lock) {
        val s = pending(ctx).toString()
        prefs(ctx).edit().putString("pending", "[]").apply()
        Notifier.cancel(ctx, Notifier.LOCAL_ID)
        s
    }
}
