package com.okjudge.judge.core.push

import com.okjudge.judge.core.display.UiError
import com.okjudge.judge.core.api.ApiResult
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Test

class PushClientTest {
    private class FakeTokens(var token: String? = "tok-1") : PushTokens {
        var fetched = 0
        var released = 0
        var releaseOk = true
        override suspend fun fetch(): String? = token.also { fetched++ }
        override suspend fun release(): Boolean { released++; return releaseOk }
    }

    private val sent = mutableListOf<Pair<String, String>>()
    private var active = true
    private var allowed = true
    private var lang = "en"
    private var answer: ApiResult<Unit> = ApiResult.Ok(Unit)

    private var prepared = 0
    private val pending = ReleasePending.Memory()

    private fun client(tokens: PushTokens, pending: ReleasePending = this.pending) = PushClient(
        tokens, { active }, { allowed },
        { token, locale -> sent += token to locale; answer },
        { lang },
        { prepared++ },
        pending,
    )

    @Test
    fun noTokenIsMadeUnlessSignedInWithPushOnAndAllowed() = runBlocking {
        val tokens = FakeTokens()
        val c = client(tokens)
        active = false
        c.sync()
        active = true
        allowed = false
        c.sync()
        assertEquals(0, tokens.fetched)
        assertEquals(emptyList<Pair<String, String>>(), sent)
    }

    @Test
    fun registersOnceAndAgainForANewTokenOrLanguage() = runBlocking {
        val tokens = FakeTokens()
        val c = client(tokens)
        c.sync()
        c.sync()
        assertEquals(listOf("tok-1" to "en"), sent)
        c.onNewToken("tok-2")
        assertEquals("tok-2" to "en", sent.last())
        lang = "tr"
        c.onNewToken("tok-2")
        assertEquals("tok-2" to "tr", sent.last())
        assertEquals(3, sent.size)
    }

    @Test
    fun aRefusedRegistrationIsTriedAgain() = runBlocking {
        val c = client(FakeTokens())
        answer = ApiResult.Err(UiError.Offline)
        c.sync()
        answer = ApiResult.Ok(Unit)
        c.sync()
        assertEquals(2, sent.size)
        c.sync()
        assertEquals(2, sent.size)
    }

    @Test
    fun aNewTokenWhileSignedOutIsNotSent() = runBlocking {
        val c = client(FakeTokens())
        active = false
        c.onNewToken("tok-9")
        assertEquals(0, sent.size)
    }

    @Test
    fun aQuickSwitchToAnotherAccountRegistersAgain() = runBlocking {
        val c = client(FakeTokens())
        c.accountChanged(true)
        c.reset()
        c.accountChanged(true)
        assertEquals(2, sent.size)
    }

    @Test
    fun forgetDropsTheTokenAndRegistersAgainNextTime() = runBlocking {
        val tokens = FakeTokens()
        val c = client(tokens)
        c.sync()
        c.forget()
        assertEquals(1, tokens.released)
        c.sync()
        assertEquals(2, sent.size)
    }

    @Test
    fun theChannelIsMadeBeforeTheTokenIsFetched() = runBlocking {
        var preparedAtFetch = -1
        val tokens = object : PushTokens {
            override suspend fun fetch(): String? { preparedAtFetch = prepared; return "t" }
            override suspend fun release() = true
        }
        client(tokens).sync()
        assertEquals(1, preparedAtFetch)
        active = false
        client(tokens).sync()
        assertEquals(1, prepared)
    }

    @Test
    fun leavingTheAccountForgetsOnce() = runBlocking {
        val tokens = FakeTokens()
        val c = client(tokens)
        c.accountChanged(true)
        c.accountChanged(false)
        c.accountChanged(false)
        assertEquals(1, tokens.released)
    }

    @Test
    fun aColdStartSignedOutDoesNotForget() = runBlocking {
        val tokens = FakeTokens()
        client(tokens).accountChanged(false)
        assertEquals(0, tokens.released)
    }

    @Test
    fun aFailedDeleteIsRetriedOnTheNextStart() = runBlocking {
        val tokens = FakeTokens().apply { releaseOk = false }
        val first = client(tokens)
        first.accountChanged(true)
        first.accountChanged(false)
        assertEquals(true, pending.value)
        tokens.releaseOk = true
        client(tokens).accountChanged(false)
        assertEquals(2, tokens.released)
        assertEquals(false, pending.value)
        client(tokens).accountChanged(false)
        assertEquals(2, tokens.released)
    }
}
