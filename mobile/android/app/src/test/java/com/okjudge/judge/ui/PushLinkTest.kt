package com.okjudge.judge.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class PushLinkTest {
    private val job = "0123456789abcdef0123456789abcdef"

    @Test
    fun theAllowedPathsOpenTheirScreens() {
        assertEquals(DeepLinks.Target.Friends, PushLink.parse("/friends"))
        assertEquals(DeepLinks.Target.Friends, PushLink.parse("/friends/requests"))
        assertEquals(DeepLinks.Target.Friends, PushLink.parse("/friends/cases/abc_123-X"))
        assertEquals(DeepLinks.Target.Case("case0000001"), PushLink.parse("/c/case0000001"))
        assertEquals(DeepLinks.Target.Job(job), PushLink.parse("/j/$job"))
    }

    @Test
    fun anythingElseIsDropped() {
        listOf(
            "", "/", "friends", "/friends/", "/friends/other", "/friends/cases", "/friends/cases/a/b",
            "/c", "/c/", "/c/a/b", "/c/a b", "/c/${"a".repeat(65)}", "/j/short", "/j/${job.uppercase()}",
            "/j/$job/", "/r/token", "/c/abc?x=1", "//evil.example/c/abc", "https://okjudge.com/c/abc", "/api/v1/me",
        ).forEach { assertNull(it, PushLink.parse(it)) }
    }

    @Test
    fun appLinksFollowTheSameIds() {
        assertEquals(DeepLinks.Target.Job(job), DeepLinks.parse("https://okjudge.com/j/$job"))
        assertNull(DeepLinks.parse("https://okjudge.com/j/short"))
        assertNull(DeepLinks.parse("https://example.com/j/$job"))
        assertNull(DeepLinks.parse("http://okjudge.com/j/$job"))
    }
}
