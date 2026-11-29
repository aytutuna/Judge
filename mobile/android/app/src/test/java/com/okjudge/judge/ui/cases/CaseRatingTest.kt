package com.okjudge.judge.ui.cases

import com.okjudge.judge.Fixtures
import com.okjudge.judge.core.api.JudgeApi
import com.okjudge.judge.core.auth.Routes
import com.okjudge.judge.core.cases.MemoryCaseNames
import com.okjudge.judge.core.model.CaseView
import com.okjudge.judge.core.model.Rating
import com.okjudge.judge.core.model.WireJson
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.jsonObject
import mockwebserver3.MockWebServer
import okhttp3.OkHttpClient
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Before
import org.junit.Test

/** "Fair verdict?" under a case verdict: the id read is the case's current verdict, appeal rounds included. */
@OptIn(ExperimentalCoroutinesApi::class)
class CaseRatingTest {
    private lateinit var server: MockWebServer
    private val routes = Routes()

    @Before
    fun setUp() {
        Dispatchers.setMain(Dispatchers.Unconfined)
        server = MockWebServer()
        server.dispatcher = routes
        server.start()
    }

    @After
    fun tearDown() {
        server.close()
        Dispatchers.resetMain()
    }

    private fun view(name: String): CaseView {
        val json = Fixtures.verdicts["cases"]!!.jsonObject["views"]!!.jsonObject[name]!!.toString()
        return WireJson.json.decodeFromString(CaseView.serializer(), json)
    }

    private fun vm(view: CaseView) = CaseViewModel(
        "case1", JudgeApi(server.url("/").toString(), OkHttpClient(), "ua"), MemoryCaseNames(), first = view,
    )

    @Test
    fun theCurrentVerdictOfAnAppealedCaseIsTheOneRated() = runBlocking<Unit> {
        val view = view("appeal_upheld")
        val current = view.current!!.id
        assertEquals(true, view.verdicts.size > 1)
        routes.on("GET /api/v1/verdicts/$current", Routes.json(200, """{"id":"$current","rating":"down","canRate":true}"""))
        val vm = vm(view)
        vm.loadRating(current)
        val state = withTimeout(10_000) { vm.state.first { it.canRate } }
        assertEquals(Rating.DOWN, state.rating)
        assertEquals(1, routes.requestsTo("GET /api/v1/verdicts/$current").size)
    }

    @Test
    fun aBoundRespondentRatesToo() = runBlocking<Unit> {
        val view = view("respondent_waiting_for_owner")
        val vm = vm(view)
        routes.on("GET /api/v1/verdicts/x", Routes.json(200, """{"id":"x","canRate":true}"""))
        routes.on("PUT /api/v1/verdicts/x/rating", Routes.json(200, """{"rating":"up"}"""))
        vm.loadRating("x")
        withTimeout(10_000) { vm.state.first { it.canRate } }
        vm.rate(Rating.UP)
        assertEquals(Rating.UP, vm.state.value.rating)
        withTimeout(10_000) { while (routes.requestsTo("PUT /api/v1/verdicts/x/rating").isEmpty()) delay(20) }
        assertEquals("""{"rating":"up"}""", routes.requestsTo("PUT /api/v1/verdicts/x/rating").single().body!!.utf8())
    }

    @Test
    fun notPartyHidesTheRowAndAnotherRefusalPutsTheThumbBack() = runBlocking<Unit> {
        val vm = vm(view("judged"))
        routes.on("GET /api/v1/verdicts/x", Routes.json(200, """{"id":"x","rating":"down","canRate":true}"""))
        routes.on("PUT /api/v1/verdicts/x/rating", Routes.json(503, "{}"))
        routes.on("PUT /api/v1/verdicts/x/rating", Routes.json(403, """{"error":"x","code":"not_party"}"""))
        vm.loadRating("x")
        withTimeout(10_000) { vm.state.first { it.canRate } }
        vm.rate(Rating.UP)
        withTimeout(10_000) { vm.state.first { it.rating == Rating.DOWN } }
        vm.rate(Rating.UP)
        val state = withTimeout(10_000) { vm.state.first { !it.canRate } }
        assertNull(state.rating)
    }
}
