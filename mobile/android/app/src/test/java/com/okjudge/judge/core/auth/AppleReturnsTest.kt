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
    fun theAuthActivityHasItsOwnTaskThatLeavesRecentsWhenDone() {
        val manifest = java.io.File("src/main/AndroidManifest.xml").readText()
        val tag = Regex("<activity[^>]*.AppleAuthActivity\"[^>]*>").find(manifest)!!.value
        assertTrue(tag.contains("android:launchMode=\"singleTask\""))
        assertTrue(tag.contains("android:taskAffinity=\"\""))
        assertTrue(tag.contains("android:autoRemoveFromRecents=\"true\""))
        assertFalse(tag.contains("excludeFromRecents"))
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

    private fun pendingStore() = ApplePendingStore.Prefs(
        ApplicationProvider.getApplicationContext<JudgeApp>().getSharedPreferences(ApplePendingStore.FILE, android.content.Context.MODE_PRIVATE),
    )

    private fun begin() = kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.Dispatchers.Unconfined).async(start = CoroutineStart.UNDISPATCHED) {
        CustomTabApple(container.appleReturns).run(host, "https://okjudge.com/api/v1/auth/apple/android/start?challenge=x")
    }

    @Test
    fun theActivityOpensTheTabAndStaysUntilTheLink() = runBlocking {
        val result = begin()
        shadowOf(host).nextStartedActivity // the caller's own launch of the activity
        val ctl = Robolectric.buildActivity(AppleAuthActivity::class.java).create().start().resume()
        val tab = shadowOf(ctl.get()).nextStartedActivity
        assertEquals("https://okjudge.com/api/v1/auth/apple/android/start?challenge=x", tab.data.toString())
        assertFalse(ctl.get().isFinishing)

        ctl.pause().newIntent(Intent(Intent.ACTION_VIEW, Uri.parse("$link?code=xyz"))).resume()
        assertEquals(AppleWebResult.Code("xyz"), withTimeout(5_000) { result.await() })
        assertTrue(ctl.get().isFinishing)
        // It only finishes: the app's own screen and its sign-in are not restarted.
        assertNull(shadowOf(ctl.get()).nextStartedActivity)
    }

    @Test
    fun comingBackWithoutALinkIsCancelled() = runBlocking {
        val result = begin()
        val ctl = Robolectric.buildActivity(AppleAuthActivity::class.java).create().start().resume()
        assertFalse(ctl.get().isFinishing)
        ctl.pause()
        ctl.resume()
        assertEquals(AppleWebResult.Cancelled, withTimeout(5_000) { result.await() })
        assertTrue(ctl.get().isFinishing)
    }

    @Test
    fun aConfigChangeKeepsTheStartedState() {
        begin()
        shadowOf(host).nextStartedActivity // the caller's own launch of the activity
        val ctl = Robolectric.buildActivity(AppleAuthActivity::class.java).create().start().resume()
        assertNotNull(shadowOf(ctl.get()).nextStartedActivity)
        val saved = android.os.Bundle()
        ctl.pause().saveInstanceState(saved).stop().destroy()
        val again = Robolectric.buildActivity(AppleAuthActivity::class.java).create(saved).start().resume()
        // The tab is still out: the new instance must not open a second one.
        assertNull(shadowOf(again.get()).nextStartedActivity)
    }

    @Test
    fun aRestoredInstanceStillTakesTheLinkAfterTheProcessWasRebuilt() {
        val state = android.os.Bundle().apply { putBoolean("started", true) }
        // No sign-in is waiting in this process; the verifier is on disk.
        val pending = pendingStore()
        pending.save("verifier", System.currentTimeMillis())
        val ctl = Robolectric.buildActivity(AppleAuthActivity::class.java).create(state).start()
        assertFalse(ctl.get().isFinishing)
        ctl.newIntent(Intent(Intent.ACTION_VIEW, Uri.parse("$link?code=late")))
        ctl.resume()
        assertTrue(ctl.get().isFinishing)
        assertNull(pending.take(System.currentTimeMillis()))
    }

    @Test
    fun aRestoredInstanceWithNoLinkGivesUpAndForgetsTheVerifier() {
        val state = android.os.Bundle().apply { putBoolean("started", true) }
        val pending = pendingStore()
        pending.save("verifier", System.currentTimeMillis())
        val ctl = Robolectric.buildActivity(AppleAuthActivity::class.java).create(state).start().resume()
        assertTrue(ctl.get().isFinishing)
        assertNull(pending.take(System.currentTimeMillis()))
    }

    @Test
    fun aCraftedLinkWithNothingPendingDoesNothing() {
        val ctl = Robolectric.buildActivity(AppleAuthActivity::class.java, Intent(Intent.ACTION_VIEW, Uri.parse("$link?code=evil"))).create().start().resume()
        assertTrue(ctl.get().isFinishing)
        assertTrue(container.account.state.value !is com.okjudge.judge.core.auth.Account.State.SignedIn)
        assertFalse(container.account.appleResumed.value)
    }

    @Test
    fun anActivityWithNoSignInWaitingJustFinishes() {
        val ctl = Robolectric.buildActivity(AppleAuthActivity::class.java).create().start().resume()
        assertTrue(ctl.get().isFinishing)
        assertNull(shadowOf(ctl.get()).nextStartedActivity)
    }

    @Test
    fun swipedOutOfRecentsWithNothingHandedOverCancelsAndForgetsTheVerifier() = runBlocking {
        val result = begin()
        val pending = pendingStore()
        pending.save("verifier", System.currentTimeMillis())
        val ctl = Robolectric.buildActivity(AppleAuthActivity::class.java).create().start().resume()
        assertFalse(ctl.get().isFinishing)
        ctl.get().finish()
        ctl.pause().stop().destroy()
        assertEquals(AppleWebResult.Cancelled, withTimeout(5_000) { result.await() })
        assertNull(pending.take(System.currentTimeMillis()))
    }

    @Test
    fun aStartReachingALeftoverInstanceOpensAFreshTabAndKeepsItsVerifier() {
        begin()
        val pending = pendingStore()
        val ctl = Robolectric.buildActivity(AppleAuthActivity::class.java).create().start().resume()
        assertNotNull(shadowOf(ctl.get()).nextStartedActivity)
        pending.save("fresh", System.currentTimeMillis())
        ctl.pause().newIntent(Intent(host, AppleAuthActivity::class.java)).resume()
        assertFalse(ctl.get().isFinishing)
        assertNotNull(shadowOf(ctl.get()).nextStartedActivity)
        assertEquals("fresh", pending.take(System.currentTimeMillis()))
    }
}
