package com.okjudge.judge

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import androidx.browser.customtabs.CustomTabsIntent
import com.okjudge.judge.core.auth.AppleReturns

/**
 * Opens Apple's sign-in tab and is where its https return link comes back.
 * Whether the tab was started lives in the saved state, so a rebuilt instance
 * reads the same story: back in front with the link means hand it over, back
 * in front without one means the tab was closed. It has no affinity, so it
 * sits in a task of its own that finishes back to whichever task started it.
 */
class AppleAuthActivity : Activity() {
    private val container get() = (application as JudgeApp).container
    private var started = false
    private var settled = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        started = savedInstanceState?.getBoolean(STARTED) == true
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        outState.putBoolean(STARTED, started)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        // A new start reaching a leftover instance gets its own tab.
        if (!AppleReturns.isReturn(intent.data)) started = false
    }

    override fun onDestroy() {
        // Swiped out of Recents: nothing came back, so end the wait here.
        if (isFinishing && !settled) {
            container.appleReturns.back()
            container.account.dropApple()
        }
        super.onDestroy()
    }

    override fun onResume() {
        super.onResume()
        val link = intent?.data?.takeIf { AppleReturns.isReturn(it) }
        when {
            link != null -> {
                // Nobody waiting means the process was rebuilt while the browser was open.
                if (!container.appleReturns.link(link)) container.account.resumeApple(link)
                settled = true
                finish()
            }
            !started -> {
                started = true
                openTab()
            }
            else -> {
                container.appleReturns.back()
                container.account.dropApple()
                settled = true
                finish()
            }
        }
    }

    private fun openTab() {
        val url = container.appleReturns.startUrl
        if (url == null) {
            settled = true
            finish()
            return
        }
        try {
            CustomTabsIntent.Builder().build().launchUrl(this, Uri.parse(url))
        } catch (_: ActivityNotFoundException) {
            container.appleReturns.unavailable()
            settled = true
            finish()
        }
    }

    private companion object {
        const val STARTED = "started"
    }
}
