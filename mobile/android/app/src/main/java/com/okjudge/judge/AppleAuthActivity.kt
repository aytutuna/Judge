package com.okjudge.judge

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import androidx.browser.customtabs.CustomTabsIntent

/**
 * Opens Apple's sign-in tab and is where its https return link comes back.
 * It is singleTask under the app's own affinity, so the tab always lives in the
 * app's task (never in the task of a messenger that opened a case link) and
 * the return link finds this instance wherever MainActivity is. Coming back
 * to it clears the tab off the task, and finishing hands the screen back to
 * whatever was there before. MainActivity and its sign-in are never touched.
 */
class AppleAuthActivity : Activity() {
    private val container get() = (application as JudgeApp).container
    private var paused = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (savedInstanceState == null) handle(intent) else if (!container.appleReturns.isWaiting) finish()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handle(intent)
    }

    override fun onPause() {
        super.onPause()
        paused = true
    }

    // Back here without a link: the tab was closed, or a chooser over it was dismissed.
    override fun onResume() {
        super.onResume()
        if (paused && !isFinishing) {
            container.appleReturns.back()
            finish()
        }
    }

    private fun handle(intent: Intent?) {
        val returns = container.appleReturns
        val link: Uri? = intent?.data
        if (link != null) {
            // Nobody waiting means the process was rebuilt while the browser was open.
            if (!returns.link(link)) container.account.resumeApple(link)
            finish()
            return
        }
        val url = returns.startUrl
        if (url == null) {
            finish()
            return
        }
        try {
            CustomTabsIntent.Builder().build().launchUrl(this, Uri.parse(url))
        } catch (_: ActivityNotFoundException) {
            returns.unavailable()
            finish()
        }
    }
}
