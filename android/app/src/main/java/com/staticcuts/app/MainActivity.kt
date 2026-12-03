package com.staticcuts.app

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import org.json.JSONObject
import java.net.URLEncoder
import kotlin.concurrent.thread

// The Static-Cuts app: the website in a full-screen window, plus a bridge
// (window.StaticCutsApp) the site uses for phone scrobbling, notifications,
// now playing and Local Cuts. Songs shared to the app open /share.
class MainActivity : Activity() {
    private lateinit var web: WebView
    private var filePick: ValueCallback<Array<Uri>>? = null
    private var folderPick: Pair<String, String>? = null // which, answer id
    private val main = Handler(Looper.getMainLooper())
    // The page to go back to after "No signal".
    private var lastUrl = "https://static-cuts.com/"
    private val pullJs by lazy { try { assets.open("pull.js").bufferedReader().use { it.readText() } } catch (_: Exception) { "" } }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        web = KeepAliveWebView(this)
        setContentView(web)
        with(web.settings) {
            javaScriptEnabled = true
            domStorageEnabled = true
            mediaPlaybackRequiresUserGesture = false
            // "StaticCutsApp/Android-Play" in the Play Store version: the site
            // hides buying premium there.
            userAgentString = "$userAgentString StaticCutsApp/" + (if (BuildConfig.STORE == "play") "Android-Play/" else "Android/") + BuildConfig.VERSION_NAME
        }
        web.addJavascriptInterface(Bridge(this), "StaticCutsApp")
        // The page keeps running at full speed when the app isn't on screen,
        // so Local Cuts carries on (with WorkService keeping the phone awake).
        if (Build.VERSION.SDK_INT >= 26) web.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false)
        web.webViewClient = object : WebViewClient() {
            // Static-Cuts pages, and Spotify's log-in pages, stay in the app (so
            // "Log in with Spotify" signs you in here, not in your browser).
            // Anything else (Spotify songs, YouTube...) opens outside it.
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val url = request.url
                val scheme = url.scheme ?: return false
                if (scheme != "http" && scheme != "https") {
                    // App links like intent:// or spotify:
                    return try {
                        val i = if (scheme == "intent") Intent.parseUri(url.toString(), Intent.URI_INTENT_SCHEME) else Intent(Intent.ACTION_VIEW, url)
                        i.addCategory(Intent.CATEGORY_BROWSABLE); i.component = null; i.selector = null
                        startActivity(i); true
                    } catch (_: Exception) { true }
                }
                val host = url.host ?: return false
                if (host == "static-cuts.com" || host.endsWith(".static-cuts.com") || host.endsWith(".supabase.co")) return false
                if (host in LOGIN_HOSTS) return false
                return try { startActivity(Intent(Intent.ACTION_VIEW, url)); true } catch (_: Exception) { false }
            }

            override fun onPageFinished(view: WebView, url: String) {
                if (url.startsWith("https://static-cuts.com")) {
                    lastUrl = url
                    view.evaluateJavascript(pullJs, null)
                }
            }

            // No internet: a "No signal" screen instead of Android's error page.
            override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                if (!request.isForMainFrame) return
                request.url?.toString()?.takeIf { it.startsWith("https://static-cuts.com") }?.let { lastUrl = it }
                view.loadUrl("file:///android_asset/offline.html")
            }

            // Local Cuts reads songs from your chosen folder through the app:
            // static-cuts.com/__app/watched?rel=<path in the folder>.
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
                val u = request.url
                if (u.host != "static-cuts.com" || u.path != "/__app/watched") return null
                val rel = u.getQueryParameter("rel") ?: return notFound()
                val stream = LocalFolders.open(applicationContext, rel) ?: return notFound()
                return WebResourceResponse("application/octet-stream", null, 200, "OK", mapOf("Cache-Control" to "no-store"), stream)
            }
        }
        web.webChromeClient = object : WebChromeClient() {
            // File picking (e.g. your Spotify data download on Unwrapped).
            override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
                filePick?.onReceiveValue(null)
                filePick = callback
                return try { startActivityForResult(params.createIntent(), PICK); true } catch (_: Exception) { filePick = null; false }
            }
        }
        val start = startUrl(intent) ?: "https://static-cuts.com/"
        if (savedInstanceState == null) web.loadUrl(start) else web.restoreState(savedInstanceState)
        Notifier.channels(this)
        PlayQueue.flush(this)
        SyncJob.schedule(this)
        Push.sync(this)
        // Songs fixed before the app pointed them out to Android (see
        // LocalFolders.scan): once, in the background.
        val appCtx = applicationContext
        thread(isDaemon = true) { try { LocalFolders.scanAllOnce(appCtx) } catch (_: Exception) {} }
        // The Play Store updates its own version.
        if (savedInstanceState == null && BuildConfig.STORE == "direct") Updater.check(this)
    }

    private fun notFound() = WebResourceResponse("text/plain", "utf-8", 404, "Not found", emptyMap(), null)

    // A static-cuts.com link, or a song shared from another app.
    private fun startUrl(i: Intent?): String? {
        if (i == null) return null
        if (i.action == Intent.ACTION_SEND) {
            val text = i.getStringExtra(Intent.EXTRA_TEXT) ?: return null
            return "https://static-cuts.com/share?u=" + URLEncoder.encode(text.take(2000), "UTF-8")
        }
        return i.data?.takeIf { it.host == "static-cuts.com" }?.toString()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        startUrl(intent)?.let { web.loadUrl(it) }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        web.saveState(outState)
    }

    // ---- answers to the page (window "staticcuts-app-result" events)
    fun answer(id: String, ok: Boolean, valueJson: String?, error: String?) {
        val detail = JSONObject().put("id", id).put("ok", ok).put("error", error ?: JSONObject.NULL).toString()
        // The value is already JSON; spliced in so it arrives as a value, not a string.
        val js = "(function(){var d=$detail;d.value=${valueJson ?: "null"};window.dispatchEvent(new CustomEvent('staticcuts-app-result',{detail:d}));})()"
        main.post { web.evaluateJavascript(js, null) }
    }

    // The screen stays on while Local Cuts works through a folder.
    // A Local Cuts job ended (maybe while the app was in the background).
    fun workEnded() = main.post { (web as? KeepAliveWebView)?.jobEnded() }

    fun keepAwake(on: Boolean) = main.post {
        if (on) window.addFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        else window.clearFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    }

    // "Try again" on the No signal screen.
    fun retry() = main.post { web.loadUrl(lastUrl) }

    fun pickFolder(which: String, id: String) {
        folderPick = which to id
        try {
            startActivityForResult(Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).addFlags(
                Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION), TREE)
        } catch (_: Exception) {
            folderPick = null
            answer(id, false, null, "This phone can't pick a folder.")
        }
    }

    // Phone notifications need the person's yes (Android 13 and later). If
    // they said no before, Android won't ask again: open the app's
    // notification settings instead.
    fun askNotifications() {
        if (Notifier.allowed(this)) return
        val p = PlayQueue.prefs(this)
        if (Build.VERSION.SDK_INT >= 33 && (!p.getBoolean("askedNotify", false) || shouldShowRequestPermissionRationale(Manifest.permission.POST_NOTIFICATIONS))) {
            p.edit().putBoolean("askedNotify", true).apply()
            requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), NOTIFY)
        } else {
            try { startActivity(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, packageName)) } catch (_: Exception) {}
        }
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        resumeEvent()
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        if (requestCode == PICK) {
            filePick?.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(resultCode, data))
            filePick = null
            return
        }
        if (requestCode == TREE) {
            val (which, id) = folderPick ?: return
            folderPick = null
            val uri = data?.data
            if (resultCode == RESULT_OK && uri != null) LocalFolders.chosen(this, which, uri)
            answer(id, true, LocalFolders.folders(this).toString(), null)
            return
        }
        @Suppress("DEPRECATION")
        super.onActivityResult(requestCode, resultCode, data)
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        if (web.canGoBack()) web.goBack() else @Suppress("DEPRECATION") super.onBackPressed()
    }

    private fun resumeEvent() = web.evaluateJavascript("window.dispatchEvent(new Event('staticcuts-app-resume'))", null)

    // While the app is open: look for new songs for Local Cuts every minute.
    private val lookForSongs = object : Runnable {
        override fun run() {
            val app = applicationContext
            thread(isDaemon = true) {
                val n = try { LocalFolders.checkNew(app, notify = false) } catch (_: Exception) { 0 }
                if (n > 0) main.post { web.evaluateJavascript("window.dispatchEvent(new Event('staticcuts-new-files'))", null) }
            }
            main.postDelayed(this, 60_000)
        }
    }

    override fun onResume() {
        super.onResume()
        visible = true
        // Tell the page (e.g. Settings) when you come back from Android's
        // settings screens, so it can update.
        resumeEvent()
        main.post(lookForSongs)
    }

    override fun onPause() {
        visible = false
        main.removeCallbacks(lookForSongs)
        super.onPause()
    }

    companion object {
        private const val PICK = 41
        private const val TREE = 43
        private const val NOTIFY = 44
        @Volatile var visible = false
        // Spotify's log-in and "allow access" pages.
        private val LOGIN_HOSTS = setOf("accounts.spotify.com", "challenge.spotify.com", "login.spotify.com", "partner-accounts.spotify.com")
    }
}
