package com.okjudge.judge

import android.app.Activity
import android.content.Intent
import android.os.Bundle

/**
 * Where Apple's sign-in comes back: the https return link opens this, not the
 * app shell. It hands the link to the sign-in that is waiting and brings the
 * running MainActivity back to the front, which also removes the browser tab
 * and this activity from above it. Without it the link would start a second
 * MainActivity on top of the tab.
 */
class AppleReturnActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        (application as JudgeApp).container.appleReturns.link(intent?.data)
        startActivity(
            Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP),
        )
        finish()
    }
}
