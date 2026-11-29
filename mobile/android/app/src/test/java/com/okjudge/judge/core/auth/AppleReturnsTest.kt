package com.okjudge.judge.core.auth

import android.app.Activity
import android.content.Intent
import android.net.Uri
import androidx.test.core.app.ApplicationProvider
import android.content.pm.ActivityInfo
import com.okjudge.judge.AppleAuthActivity
import com.okjudge.judge.JudgeApp
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.withTimeout
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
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
    fun theTabIsOpenedFromTheAuthActivity_notFromTheCaller() {
        waiting()
        val started = shadowOf(host).nextStartedActivity
        assertEquals(AppleAuthActivity::class.java.name, started.component?.className)
        assertEquals("https://okjudge.com/api/v1/auth/apple/android/start?challenge=x", returns.startUrl)
    }

    @Test
    fun theAuthActivityIsSingleTaskSoTheReturnReachesItWhereverMainActivityIs() {
        val info = host.packageManager.getActivityInfo(
            android.content.ComponentName(host, AppleAuthActivity::class.java), 0,
        )
        assertEquals(ActivityInfo.LAUNCH_SINGLE_TASK, info.launchMode)
        assertEquals(host.packageManager.getActivityInfo(android.content.ComponentName(host, "com.okjudge.judge.MainActivity"), 0).taskAffinity, info.taskAffinity)
    }

    @Test
    fun noBrowserIsAnExistingError() = runBlocking {
        val result = waiting()
        returns.unavailable()
        assertEquals(AppleWebResult.Unavailable, withTimeout(5_000) { result.await() })
    }

    @Test
    fun aSignInNobodyFinishesEnds() = runTest {
        val result = async(start = CoroutineStart.UNDISPATCHED) { CustomTabApple(returns).run(host, "https://okjudge.com/x") }
        advanceTimeBy(AppleReturns.WAIT_LIMIT_MS + 1)
        assertEquals(AppleWebResult.Cancelled, result.await())
        assertFalse(returns.isWaiting)
        assertNull(returns.startUrl)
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

    private val container get() = ApplicationProvider.getApplicationContext<JudgeApp>().container

    private fun begin() = kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.Dispatchers.Unconfined).async(start = CoroutineStart.UNDISPATCHED) {
        CustomTabApple(container.appleReturns).run(host, "https://okjudge.com/api/v1/auth/apple/android/start?challenge=x")
    }

    @Test
    fun theActivityOpensTheTabAndStaysUntilTheLink() = runBlocking {
        val result = begin()
        shadowOf(host).nextStartedActivity // the caller's own launch of the activity
        val ctl = Robolectric.buildActivity(AppleAuthActivity::class.java).create()
        val tab = shadowOf(ctl.get()).nextStartedActivity
        assertEquals("https://okjudge.com/api/v1/auth/apple/android/start?challenge=x", tab.data.toString())
        assertFalse(ctl.get().isFinishing)

        ctl.newIntent(Intent(Intent.ACTION_VIEW, Uri.parse("$link?code=xyz")))
        assertEquals(AppleWebResult.Code("xyz"), withTimeout(5_000) { result.await() })
        assertTrue(ctl.get().isFinishing)
        // It only finishes: the app's own screen and its sign-in are not restarted.
        assertNull(shadowOf(ctl.get()).nextStartedActivity)
    }

    @Test
    fun comingBackWithoutALinkIsBack_evenIfTheCallerNeverStopped() = runBlocking {
        val result = begin()
        val ctl = Robolectric.buildActivity(AppleAuthActivity::class.java).create().start().resume()
        ctl.pause()
        ctl.resume()
        assertEquals(AppleWebResult.Cancelled, withTimeout(5_000) { result.await() })
        assertTrue(ctl.get().isFinishing)
    }

    @Test
    fun aLinkWithNobodyWaitingIsHandedToTheResume_notDropped() {
        val ctl = Robolectric.buildActivity(AppleAuthActivity::class.java, Intent(Intent.ACTION_VIEW, Uri.parse("$link?code=late"))).create()
        assertTrue(ctl.get().isFinishing)
        assertNotNull(container)
    }

    @Test
    fun anActivityWithNoSignInWaitingJustFinishes() {
        val ctl = Robolectric.buildActivity(AppleAuthActivity::class.java).create()
        assertTrue(ctl.get().isFinishing)
        assertNull(shadowOf(ctl.get()).nextStartedActivity)
    }
}
