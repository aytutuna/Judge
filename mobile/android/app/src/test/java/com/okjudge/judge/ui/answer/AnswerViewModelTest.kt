package com.okjudge.judge.ui.answer

import com.okjudge.judge.core.api.JudgeApi
import com.okjudge.judge.core.auth.Routes
import com.okjudge.judge.core.cases.MemoryCaseNames
import com.okjudge.judge.core.cases.RespondStage
import com.okjudge.judge.core.display.UiError
import com.okjudge.judge.ui.answer.InviteViews.TOKEN
import com.okjudge.judge.ui.answer.InviteViews.flag
import com.okjudge.judge.ui.answer.InviteViews.str
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.yield
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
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
import java.util.Collections

/** The invite's loading, the seat and the answer, against MockWebServer. */
@OptIn(ExperimentalCoroutinesApi::class)
class AnswerViewModelTest {
    private lateinit var server: MockWebServer
    private val routes = Routes()
    private val names = MemoryCaseNames()
    private val refreshes = Collections.synchronizedList(mutableListOf<Unit>())
    private var keys = 0
    private var clock = 10_000L

    private val base = "/api/v1/respond/$TOKEN"
    private val get = "GET $base"
    private val open = "POST $base/open"
    private val post = "POST $base"
    private val typing = "POST $base/typing"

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

    private fun vm() = AnswerViewModel(
        TOKEN, JudgeApi(server.url("/").toString(), OkHttpClient(), "ua"), names,
        refreshAccount = { refreshes += Unit },
        now = { clock },
        newKey = { "k-${++keys}" },
    )

    private suspend fun AnswerViewModel.until(predicate: (AnswerUiState) -> Boolean): AnswerUiState =
        withTimeout(5_000) { state.first(predicate) }

    private fun bodyOf(route: String, i: Int = 0): JsonObject =
        Json.parseToJsonElement(routes.requestsTo(route)[i].body!!.utf8()).jsonObject

    private val text = "He promised to pay me back last month and still has not said a word about it."

    private fun openBody(vararg over: Pair<String, kotlinx.serialization.json.JsonElement>) =
        """{"case":${InviteViews.json("inAccount" to flag(true), *over)},"respondent_claim":null}"""

    @Test
    fun opening_readsTheInvite_andTakesNoSeat() = runBlocking {
        routes.on(get, Routes.json(200, InviteViews.body()))
        val s = vm().until { it.load == InviteLoad.READY }
        assertEquals(RespondStage.FORM, s.stage)
        assertFalse(s.seated)
        assertTrue(routes.requestsTo(open).isEmpty())
        assertTrue(routes.requestsTo(post).isEmpty())
    }

    @Test
    fun aLinkThatDoesNotWork_aClosedInviteAndAFailedLoad_readAsSuch() = runBlocking {
        routes.on(get, Routes.json(404, """{"error":"No invite with that link.","code":"not_found"}"""))
        assertEquals(InviteLoad.MISSING, vm().until { it.load != InviteLoad.LOADING }.load)
        routes.on(get, Routes.json(409, """{"error":"closed","code":"case_closed"}"""))
        assertEquals(InviteLoad.CLOSED, vm().until { it.load != InviteLoad.LOADING }.load)
        routes.on(get, Routes.json(500, "oops"))
        assertEquals(InviteLoad.ERROR, vm().until { it.load != InviteLoad.LOADING }.load)
    }

    @Test
    fun reload_afterAFailedLoad_showsTheInvite() = runBlocking {
        routes.on(get, Routes.json(500, "oops"))
        val vm = vm()
        vm.until { it.load == InviteLoad.ERROR }
        routes.on(get, Routes.json(200, InviteViews.body()))
        vm.reload()
        assertEquals(RespondStage.FORM, vm.until { it.load == InviteLoad.READY }.stage)
    }

    @Test
    fun theInviteIsReadAgain_afterASignInAndAfterTheAgeStep_butNotOtherwise() = runBlocking {
        routes.always(get, Routes.json(200, InviteViews.body()))
        val vm = vm()
        vm.until { it.load == InviteLoad.READY }
        vm.onAccount(signedIn = null, gated = false)
        vm.onAccount(signedIn = false, gated = false)
        vm.onAccount(signedIn = false, gated = false)
        assertEquals(1, routes.requestsTo(get).size)
        vm.onAccount(signedIn = true, gated = false)
        withTimeout(5_000) { while (routes.requestsTo(get).size < 2) yield() }
        vm.onAccount(signedIn = true, gated = true)
        vm.onAccount(signedIn = true, gated = false)
        withTimeout(5_000) { while (routes.requestsTo(get).size < 3) yield() }
        assertEquals(3, routes.requestsTo(get).size)
    }

    @Test
    fun answer_takesTheSeat() = runBlocking {
        routes.on(get, Routes.json(200, InviteViews.body()))
        routes.on(open, Routes.json(200, openBody()))
        val vm = vm()
        vm.until { it.load == InviteLoad.READY }
        vm.answer()
        val s = vm.until { it.seated }
        assertFalse(s.opening)
        assertNull(s.openError)
        assertEquals(1, routes.requestsTo(open).size)
    }

    @Test
    fun answer_whenEverySideIsTaken_closesTheInvite() = runBlocking {
        routes.on(get, Routes.json(200, InviteViews.body()))
        routes.on(open, Routes.json(409, """{"error":"closed","code":"case_closed"}"""))
        val vm = vm()
        vm.until { it.load == InviteLoad.READY }
        vm.answer()
        val s = vm.until { it.full }
        assertFalse(s.seated)
    }

    @Test
    fun answer_aFailure_isShown_andASignedOutOneRefreshesTheAccount() = runBlocking {
        routes.on(get, Routes.json(200, InviteViews.body()))
        routes.on(open, Routes.json(410, """{"error":"This invite has expired.","code":"case_expired"}"""))
        val vm = vm()
        vm.until { it.load == InviteLoad.READY }
        vm.answer()
        val shown = vm.until { it.openError != null }
        assertEquals("case_expired", (shown.openError as UiError.Api).code)
        assertFalse(shown.full)
        routes.on(open, Routes.json(401, """{"error":"Sign in","code":"signin_required"}"""))
        vm.answer()
        withTimeout(5_000) { while (refreshes.isEmpty()) yield() }
        assertEquals(1, refreshes.size)
    }

    /** A model that has read the invite and taken a seat; its routes are set up before it starts loading. */
    private suspend fun seatedVm(): AnswerViewModel {
        routes.on(get, Routes.json(200, InviteViews.body()))
        routes.on(open, Routes.json(200, openBody()))
        val vm = vm()
        vm.until { it.load == InviteLoad.READY }
        vm.answer()
        vm.until { it.seated }
        return vm
    }

    @Test
    fun submit_sendsTheSide_andHandsOverTheAnsweredCase() = runBlocking {
        val vm = seatedVm()
        routes.on(
            post,
            Routes.json(
                202,
                """{"case":${InviteViews.json(*InviteViews.answered())},"name_map":[{"original":"Sam","replacement":"Party B"}]}""",
            ),
        )
        vm.onText(text)
        vm.onName("Sam")
        vm.submit("Ada")
        val s = vm.until { it.stage == RespondStage.WAITING }
        assertEquals("", s.text)
        assertFalse(s.sending)
        val sent = bodyOf(post)
        assertEquals(text, sent["text"]!!.jsonPrimitive.content)
        assertEquals("Sam", sent["displayName"]!!.jsonPrimitive.content)
        assertEquals("b", sent["party"]!!.jsonPrimitive.content)
        assertEquals("k-1", routes.requestsTo(post)[0].headers["Idempotency-Key"])
        assertEquals("Party B", names.get(s.view!!.id).single().replacement)
    }

    @Test
    fun submit_usesTheSuggestedName_andRetriesUnderTheSameKey() = runBlocking {
        val vm = seatedVm()
        routes.on(post, Routes.json(503, """{"error":"busy","code":"unavailable"}"""))
        routes.on(post, Routes.json(202, """{"case":${InviteViews.json(*InviteViews.answered())},"name_map":[]}"""))
        vm.onText(text)
        vm.submit("Ada")
        vm.until { it.error != null }
        assertEquals("Ada", bodyOf(post)["displayName"]!!.jsonPrimitive.content)
        vm.submit("Ada")
        vm.until { it.stage == RespondStage.WAITING }
        assertEquals(listOf("k-1", "k-1"), routes.requestsTo(post).map { it.headers["Idempotency-Key"] })
    }

    @Test
    fun submit_needsAWrittenSide() = runBlocking {
        val vm = seatedVm()
        vm.onText("too short")
        vm.submit(null)
        assertTrue(routes.requestsTo(post).isEmpty())
    }

    @Test
    fun submit_whenTheSeatMoved_takesANewOne_andKeepsTheText() = runBlocking {
        val vm = seatedVm()
        routes.on(post, Routes.json(409, """{"error":"moved","code":"seat_moved"}"""))
        routes.on(open, Routes.json(200, openBody("yourParty" to str("c"))))
        vm.onText(text)
        vm.submit(null)
        val s = vm.until { it.moved }
        assertEquals(text, s.text)
        assertEquals("c", s.view!!.yourParty)
        assertNull(s.error)
        assertEquals(2, routes.requestsTo(open).size)
    }

    @Test
    fun submit_whenTheSeatMoved_andNoNewOneCanBeTaken_showsWhyNotTheMove() = runBlocking {
        val vm = seatedVm()
        routes.on(post, Routes.json(409, """{"error":"moved","code":"seat_moved"}"""))
        routes.on(open, Routes.json(409, """{"error":"closed","code":"case_closed"}"""))
        vm.onText(text)
        vm.submit(null)
        val s = vm.until { it.error != null }
        assertEquals("case_closed", (s.error as UiError.Api).code)
        assertFalse(s.moved)
        assertEquals(text, s.text)
    }

    @Test
    fun submit_whenTheCaseClosedMeanwhile_showsTheError() = runBlocking {
        val vm = seatedVm()
        routes.on(post, Routes.json(409, """{"error":"closed","code":"case_closed"}"""))
        vm.onText(text)
        vm.submit(null)
        val s = vm.until { it.error != null }
        assertEquals("case_closed", (s.error as UiError.Api).code)
        assertEquals(text, s.text)
    }

    @Test
    fun typing_sendsOneBeatEveryFewSeconds_onceSeated() = runBlocking {
        routes.on(get, Routes.json(200, InviteViews.body()))
        routes.always(typing, Routes.json(204, ""))
        routes.on(open, Routes.json(200, openBody()))
        val vm = vm()
        vm.until { it.load == InviteLoad.READY }
        vm.onText("a")
        assertTrue(routes.requestsTo(typing).isEmpty())
        vm.answer()
        vm.until { it.seated }
        vm.onText("ab")
        clock += 1_000
        vm.onText("abc")
        clock += 3_000
        vm.onText("abcd")
        withTimeout(5_000) { while (routes.requestsTo(typing).size < 2) yield() }
        assertEquals(2, routes.requestsTo(typing).size)
    }
}
