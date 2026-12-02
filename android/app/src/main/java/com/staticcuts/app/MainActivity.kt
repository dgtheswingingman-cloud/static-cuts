package com.staticcuts.app

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient

// The Static-Cuts app: the website in a full-screen window, plus a bridge
// (window.StaticCutsApp) the site uses to switch phone scrobbling on.
class MainActivity : Activity() {
    private lateinit var web: WebView
    private var filePick: ValueCallback<Array<Uri>>? = null

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        web = WebView(this)
        setContentView(web)
        with(web.settings) {
            javaScriptEnabled = true
            domStorageEnabled = true
            mediaPlaybackRequiresUserGesture = false
            userAgentString = "$userAgentString StaticCutsApp/Android/${BuildConfig.VERSION_NAME}"
        }
        web.addJavascriptInterface(Bridge(this), "StaticCutsApp")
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
        }
        web.webChromeClient = object : WebChromeClient() {
            // File picking (e.g. your Spotify data download on Your Year).
            override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
                filePick?.onReceiveValue(null)
                filePick = callback
                return try { startActivityForResult(params.createIntent(), PICK); true } catch (_: Exception) { filePick = null; false }
            }
        }
        val start = intent?.data?.takeIf { it.host == "static-cuts.com" }?.toString() ?: "https://static-cuts.com/"
        if (savedInstanceState == null) web.loadUrl(start) else web.restoreState(savedInstanceState)
        PlayQueue.flush(this)
        if (savedInstanceState == null) Updater.check(this)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        intent.data?.takeIf { it.host == "static-cuts.com" }?.let { web.loadUrl(it.toString()) }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        web.saveState(outState)
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        if (requestCode == PICK) {
            filePick?.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(resultCode, data))
            filePick = null
            return
        }
        @Suppress("DEPRECATION")
        super.onActivityResult(requestCode, resultCode, data)
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        if (web.canGoBack()) web.goBack() else @Suppress("DEPRECATION") super.onBackPressed()
    }

    override fun onResume() {
        super.onResume()
        // Tell the page (e.g. Settings) when you come back from Android's
        // notification-access screen, so it can update.
        web.evaluateJavascript("window.dispatchEvent(new Event('staticcuts-app-resume'))", null)
    }

    companion object {
        private const val PICK = 41
        // Spotify's log-in and "allow access" pages.
        private val LOGIN_HOSTS = setOf("accounts.spotify.com", "challenge.spotify.com", "login.spotify.com", "partner-accounts.spotify.com")
    }
}
