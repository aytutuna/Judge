package com.okjudge.judge.core.auth

import android.app.Activity
import android.content.Intent
import android.net.Uri
import androidx.test.core.app.ApplicationProvider
import com.okjudge.judge.AppleReturnActivity
import com.okjudge.judge.JudgeApp
import com.okjudge.judge.MainActivity
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class AppleReturnsTest {
    private val returns = AppleReturns()
    private val host = Robolectric.buildActivity(Activity::class.java).setup().get()
    private val link = "https://okjudge.com/api/v1/auth/apple/android/return"

    /** Starts a sign-in and leaves it waiting on the browser. */
    private fun waiting() = kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.Dispatchers.Unconfined).async(start = CoroutineStart.UNDISPATCHED) {
        CustomTabApple(returns).run(host, "https://okjudge.com/api/v1/auth/apple/android/start?challenge=x")
    }

    @Test
    fun opensTheStartUrlInTheBrowser() {
        waiting()
        val started = shadowOf(host).nextStartedActivity
        assertEquals("https://okjudge.com/api/v1/auth/apple/android/start?challenge=x", started.data.toString())
    }

    @Test
    fun theReturnLinkGivesTheCode() = runBlocking {
        val result = waiting()
        returns.link(Uri.parse("$link?code=abc"))
        returns.back()
        assertEquals(AppleWebResult.Code("abc"), withTimeout(5_000) { result.await() })
    }

    @Test
    fun cancelAtAppleIsCancelled() = runBlocking {
        val result = waiting()
        returns.link(Uri.parse("$link?error=cancelled"))
        assertEquals(AppleWebResult.Cancelled, withTimeout(5_000) { result.await() })
    }

    @Test
    fun closingTheTabIsCancelled() = runBlocking {
        val result = waiting()
        returns.back()
        assertEquals(AppleWebResult.Cancelled, withTimeout(5_000) { result.await() })
    }

    @Test
    fun otherLinksAreNotTheReturn() = runBlocking {
        val result = waiting()
        returns.link(Uri.parse("https://okjudge.com/c/abc?code=zzz"))
        returns.link(Uri.parse("http://okjudge.com/api/v1/auth/apple/android/return?code=zzz"))
        returns.link(null)
        returns.back()
        assertEquals(AppleWebResult.Cancelled, withTimeout(5_000) { result.await() })
    }

    @Test
    fun theReceiverFeedsTheWaitingSignInAndReturnsToTheRunningApp() = runBlocking {
        val container = ApplicationProvider.getApplicationContext<JudgeApp>().container
        val result = async(start = CoroutineStart.UNDISPATCHED) {
            CustomTabApple(container.appleReturns).run(host, "https://okjudge.com/api/v1/auth/apple/android/start?challenge=x")
        }
        val receiver = Robolectric.buildActivity(AppleReturnActivity::class.java, Intent(Intent.ACTION_VIEW, Uri.parse("$link?code=xyz")))
            .create().get()
        assertEquals(AppleWebResult.Code("xyz"), withTimeout(5_000) { result.await() })
        val next = shadowOf(receiver).nextStartedActivity
        assertNotNull(next)
        assertEquals(MainActivity::class.java.name, next.component?.className)
        assertTrue(next.flags and Intent.FLAG_ACTIVITY_CLEAR_TOP != 0)
        assertTrue(next.flags and Intent.FLAG_ACTIVITY_SINGLE_TOP != 0)
        assertTrue(receiver.isFinishing)
    }
}
