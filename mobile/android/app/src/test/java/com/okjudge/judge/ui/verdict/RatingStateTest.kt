package com.okjudge.judge.ui.verdict

import com.okjudge.judge.core.api.JudgeApi
import com.okjudge.judge.core.auth.Routes
import com.okjudge.judge.core.model.Rating
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import mockwebserver3.MockWebServer
import okhttp3.OkHttpClient
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test
import java.util.concurrent.TimeUnit

class RatingStateTest {
    private lateinit var server: MockWebServer
    private val routes = Routes()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

    @Before
    fun setUp() {
        server = MockWebServer()
        server.dispatcher = routes
        server.start()
    }

    @After
    fun tearDown() {
        scope.cancel()
        server.close()
    }

    private fun state() = RatingState(JudgeApi(server.url("/").toString(), OkHttpClient(), "ua"), scope)

    @Test
    fun aReadThatStartedBeforeATapNeverOverwritesIt() = runBlocking<Unit> {
        val slow = Routes.json(200, """{"id":"v","rating":"down","canRate":true}""").newBuilder().headersDelay(600, TimeUnit.MILLISECONDS).build()
        routes.on("GET /api/v1/verdicts/v", slow)
        routes.on("PUT /api/v1/verdicts/v/rating", Routes.json(200, """{"rating":"up"}"""))
        val r = state()
        r.load("v")
        r.rate(Rating.UP)
        assertEquals(Rating.UP, r.rating.value)
        withTimeout(10_000) { r.canRate.first { it } }
        assertEquals(Rating.UP, r.rating.value)
    }

    @Test
    fun aReloadOfTheSameVerdictKeepsTheRowWhileItReads() = runBlocking<Unit> {
        routes.on("GET /api/v1/verdicts/v", Routes.json(200, """{"id":"v","rating":"up","canRate":true}"""))
        val r = state()
        r.load("v")
        withTimeout(10_000) { r.canRate.first { it } }
        routes.on("GET /api/v1/verdicts/v", Routes.json(200, """{"id":"v","rating":"up","canRate":true}""").newBuilder().headersDelay(300, TimeUnit.MILLISECONDS).build())
        r.load("v")
        assertEquals(true, r.canRate.value)
        assertEquals(Rating.UP, r.rating.value)
    }

    @Test
    fun anotherVerdictStartsClean() = runBlocking<Unit> {
        routes.on("GET /api/v1/verdicts/v", Routes.json(200, """{"id":"v","rating":"up","canRate":true}"""))
        val r = state()
        r.load("v")
        withTimeout(10_000) { r.canRate.first { it } }
        routes.on("GET /api/v1/verdicts/w", Routes.json(200, """{"id":"w","canRate":false}""").newBuilder().headersDelay(300, TimeUnit.MILLISECONDS).build())
        r.load("w")
        assertEquals(false, r.canRate.value)
        assertEquals(null, r.rating.value)
    }
}
