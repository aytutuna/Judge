package com.okjudge.judge.ui.report

import com.okjudge.judge.core.api.JudgeApi
import com.okjudge.judge.core.auth.Routes
import com.okjudge.judge.core.display.UiError
import com.okjudge.judge.core.model.BlockRow
import com.okjudge.judge.core.model.BlockTarget
import com.okjudge.judge.core.model.REPORT_NOTE_MAX
import com.okjudge.judge.core.model.ReportTarget
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import mockwebserver3.MockWebServer
import okhttp3.OkHttpClient
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class ReportFormTest {
    private lateinit var server: MockWebServer
    private val routes = Routes()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

    @Before
    fun setUp() {
        Dispatchers.setMain(Dispatchers.Unconfined)
        server = MockWebServer()
        server.dispatcher = routes
        server.start()
    }

    @After
    fun tearDown() {
        scope.cancel()
        server.close()
        Dispatchers.resetMain()
    }

    private fun api() = JudgeApi(server.url("/").toString(), OkHttpClient(), "ua")

    private suspend fun <T> StateFlow<T>.until(predicate: (T) -> Boolean): T = withTimeout(5_000) { first(predicate) }

    @Test
    fun report_needsAReasonBeforeItSends() = runBlocking {
        val form = ReportForm(api(), ReportTarget.Verdict("v1"), scope)
        assertFalse(form.state.value.canSend)
        form.send()
        assertTrue(routes.requestsTo("POST /api/v1/reports").isEmpty())
    }

    @Test
    fun report_sendsTheReasonAndNoteForAVerdict() = runBlocking {
        routes.on("POST /api/v1/reports", Routes.json(200, """{"reported":true}"""))
        val form = ReportForm(api(), ReportTarget.Verdict("v1"), scope)
        form.pick("spam")
        form.note(" looks like an ad ")
        form.send()
        assertTrue(form.state.until { it.sent }.sent)
        val sent = Json.parseToJsonElement(routes.requestsTo("POST /api/v1/reports").single().body!!.utf8()).jsonObject
        assertEquals("spam", sent["reason"]!!.jsonPrimitive.content)
        assertEquals("looks like an ad", sent["note"]!!.jsonPrimitive.content)
        assertEquals("v1", sent["target"]!!.jsonObject["id"]!!.jsonPrimitive.content)
    }

    @Test
    fun report_theNoteStopsAtTheLimit() {
        val form = ReportForm(api(), ReportTarget.Verdict("v1"), scope)
        form.note("x".repeat(REPORT_NOTE_MAX + 50))
        assertEquals(REPORT_NOTE_MAX, form.state.value.note.length)
    }

    @Test
    fun report_aSecondTapWhileItSendsIsIgnored() = runBlocking {
        routes.on("POST /api/v1/reports", Routes.json(200, """{"reported":true}"""))
        val form = ReportForm(api(), ReportTarget.Verdict("v1"), scope)
        form.pick("hate")
        form.send()
        form.send()
        form.state.until { it.sent }
        form.send()
        assertEquals(1, routes.requestsTo("POST /api/v1/reports").size)
    }

    @Test
    fun report_aFailureKeepsTheFormForAnotherTry() = runBlocking {
        routes.on("POST /api/v1/reports", Routes.json(429, """{"code":"rate_limited","error":"Slow","retryAfterSec":3600}"""))
        val form = ReportForm(api(), ReportTarget.Username("sam"), scope)
        form.pick("username")
        form.send()
        val s = form.state.until { it.error != null }
        assertFalse(s.sent)
        assertEquals("username", s.reason)
        assertTrue(s.canSend)
        assertEquals("rate_limited", (s.error as UiError.Api).code)
    }

    @Test
    fun report_onlyAPersonMayUseTheUsernameReason() {
        assertTrue(ReportTarget.Friend("f1").isPerson)
        assertTrue(ReportTarget.Request("r1").isPerson)
        assertTrue(ReportTarget.Username("sam").isPerson)
        assertFalse(ReportTarget.Verdict("v1").isPerson)
        assertFalse(ReportTarget.Side("c1", "b").isPerson)
    }

    @Test
    fun block_asksTheServerOnceAndSaysDone() = runBlocking {
        routes.on("POST /api/v1/blocks", Routes.json(200, """{"blocked":true,"id":"b1"}"""))
        val form = BlockForm(api(), BlockAsk(BlockTarget.Side("c1", "b"), "Party B"), scope)
        assertTrue(form.ask.fromCase)
        form.block()
        form.block()
        assertTrue(form.state.until { it.done }.done)
        assertEquals(1, routes.requestsTo("POST /api/v1/blocks").size)
    }

    @Test
    fun block_aFailureCanBeTriedAgain() = runBlocking {
        routes.on("POST /api/v1/blocks", Routes.json(503, """{"code":"unavailable","error":"Later"}"""))
        routes.on("POST /api/v1/blocks", Routes.json(200, """{"blocked":true,"id":"b1"}"""))
        val form = BlockForm(api(), BlockAsk(BlockTarget.Friend("f1"), "sam"), scope)
        assertFalse(form.ask.fromCase)
        form.block()
        assertTrue(form.state.until { it.error != null }.error is UiError.Api)
        form.block()
        assertTrue(form.state.until { it.done }.done)
    }

    @Test
    fun blocked_listsRowsAndUnblocksOne() = runBlocking {
        routes.on("GET /api/v1/blocks", Routes.json(200, """{"blocks":[{"id":"b1","label":"sam","createdAt":"2026-12-01T00:00:00.000Z"},{"id":"b2","label":null,"createdAt":"2026-12-01T00:00:00.000Z"}]}"""))
        routes.on("DELETE /api/v1/blocks/b1", Routes.json(200, """{"removed":true}"""))
        val vm = BlockedViewModel(api())
        val loaded = vm.state.until { !it.loading }
        assertEquals(2, loaded.rows.size)
        vm.unblock(BlockRow("b1", "sam", ""))
        val after = vm.state.until { it.unblocked }
        assertEquals(listOf("b2"), after.rows.map { it.id })
        assertNull(after.error)
    }

    @Test
    fun blocked_aFailedUnblockKeepsTheRow() = runBlocking {
        routes.on("GET /api/v1/blocks", Routes.json(200, """{"blocks":[{"id":"b1","label":"sam","createdAt":"2026-12-01T00:00:00.000Z"}]}"""))
        routes.on("DELETE /api/v1/blocks/b1", Routes.json(500, """{"code":"unavailable","error":"x"}"""))
        val vm = BlockedViewModel(api())
        vm.state.until { !it.loading }
        vm.unblock(BlockRow("b1", "sam", ""))
        val s = vm.state.until { it.error != null }
        assertEquals(1, s.rows.size)
        assertFalse(s.unblocked)
    }

    @Test
    fun blocked_aFailedLoadOffersRetry() = runBlocking {
        routes.on("GET /api/v1/blocks", Routes.json(503, """{"code":"unavailable","error":"x"}"""))
        val vm = BlockedViewModel(api())
        assertTrue(vm.state.until { !it.loading }.failed)
    }
}
