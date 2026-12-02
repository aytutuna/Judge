package com.okjudge.judge

import android.content.Intent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class MainActivityLinkTest {
    @Test
    fun aTappedPushOpensItsAllowedPath() {
        val intent = Intent().putExtra("p", "/friends/requests")
        assertEquals("https://okjudge.com/friends/requests", MainActivity.linkOf(intent).toString())
    }

    @Test
    fun aPathOutsideTheListOpensNothing() {
        assertNull(MainActivity.linkOf(Intent().putExtra("p", "/api/x")))
    }
}
