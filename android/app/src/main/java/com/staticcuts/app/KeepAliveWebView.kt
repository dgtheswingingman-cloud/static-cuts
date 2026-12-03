package com.staticcuts.app

import android.content.Context
import android.view.View
import android.webkit.WebView

// Local Cuts keeps working with the app in the background (owner, 3 Dec: "it
// times out if I leave the app"). When the app leaves the screen, Android
// tells the WebView its window is hidden and the page stops running, so a
// big folder stalled. While a Local Cuts job is on (WorkService running: a
// foreground service with its notification and a wake lock), the WebView is
// told it's still visible, so the same page keeps going until the job ends.
// Once the job is over it behaves normally again.
class KeepAliveWebView(context: Context) : WebView(context) {
    override fun onWindowVisibilityChanged(visibility: Int) {
        if (visibility != View.VISIBLE && WorkService.running) {
            super.onWindowVisibilityChanged(View.VISIBLE)
            hiddenWhileWorking = true
            return
        }
        hiddenWhileWorking = false
        super.onWindowVisibilityChanged(visibility)
    }

    // The job finished while the app was in the background: now let Android
    // know the page is hidden, as it normally would.
    fun jobEnded() {
        if (hiddenWhileWorking) {
            hiddenWhileWorking = false
            super.onWindowVisibilityChanged(View.GONE)
        }
    }

    private var hiddenWhileWorking = false
}
