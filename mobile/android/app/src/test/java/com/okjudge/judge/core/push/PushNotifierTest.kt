package com.okjudge.judge.core.push

import android.app.Application
import android.app.NotificationManager
import android.content.Context
import androidx.test.core.app.ApplicationProvider
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class PushNotifierTest {
    private val context: Application = ApplicationProvider.getApplicationContext()
    private val manager get() = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    private val job = "0123456789abcdef0123456789abcdef"

    init {
        shadowOf(context).grantPermissions(PushPermission.PERMISSION)
        PushPermission.ensureChannel(context, "Judge updates")
    }

    @Test
    fun showsTheServersTextsAndOpensTheAllowedPath() {
        PushNotifier.show(context, "Verdict ready", "Tap to see it.", "/j/$job", "c1")
        val shown = shadowOf(manager).allNotifications.single()
        assertEquals("Verdict ready", shown.extras.getString("android.title"))
        assertEquals("Tap to see it.", shown.extras.getString("android.text"))
        assertEquals("https://okjudge.com/j/$job", shadowOf(shown.contentIntent).savedIntent.data.toString())
    }

    @Test
    fun aPathOutsideTheListJustOpensTheApp() {
        PushNotifier.show(context, "t", "b", "/api/v1/me", null)
        val shown = shadowOf(manager).allNotifications.single()
        assertNull(shadowOf(shown.contentIntent).savedIntent.data)
    }

    @Test
    fun nothingShowsWithoutTexts() {
        PushNotifier.show(context, null, " ", "/friends", null)
        assertEquals(0, shadowOf(manager).allNotifications.size)
    }

    @Test
    fun pushPathsBecomeSiteAddresses() {
        assertEquals("https://okjudge.com/friends/requests", PushNotifier.uri("/friends/requests").toString())
        assertNull(PushNotifier.uri("//evil.example/c/abc"))
        assertNull(PushNotifier.uri(null))
    }
}
