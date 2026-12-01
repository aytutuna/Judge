package com.okjudge.judge.ui.settings

import com.okjudge.judge.core.api.JudgeApi
import com.okjudge.judge.core.auth.Routes
import com.okjudge.judge.ui.premium.BillingViewModel
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.delay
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
class NotificationsViewModelTest {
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

    private fun api() = JudgeApi(server.url("/").toString(), OkHttpClient(), "ua")

    private suspend fun <T> StateFlow<T>.until(predicate: (T) -> Boolean): T = withTimeout(5_000) { first(predicate) }

    private val allOn = """{"switches":{},"events":{
        "answered":{"push":true,"email":true},"verdict":{"push":true,"email":true},"failed":{"push":true,"email":true},
        "friend_request":{"push":true,"email":true},"accepted":{"push":true,"email":true},"friend_case":{"push":true,"email":true}},
        "badge":true,"devices":0}"""

    @Test
    fun load_readsTheSwitchesPerChannel() = runBlocking {
        routes.on("GET /api/v1/me/push", Routes.json(200, allOn.replace(""""answered":{"push":true,"email":true}""", """"answered":{"push":false,"email":true}""")))
        val vm = NotificationsViewModel(api())
        val s = vm.state.until { !it.loading }
        assertFalse(s.on(NotifyRow.ANSWERED, Channel.PUSH))
        assertTrue(s.on(NotifyRow.ANSWERED, Channel.EMAIL))
        assertTrue(s.on(NotifyRow.VERDICT, Channel.PUSH))
    }

    @Test
    fun theFriendRequestRowIsOnOnlyWhenTheAcceptedNoticeIsToo() = runBlocking {
        routes.on("GET /api/v1/me/push", Routes.json(200, allOn.replace(""""accepted":{"push":true,"email":true}""", """"accepted":{"push":false,"email":true}""")))
        val vm = NotificationsViewModel(api())
        val s = vm.state.until { !it.loading }
        assertFalse(s.on(NotifyRow.FRIEND_REQUEST, Channel.PUSH))
        assertTrue(s.on(NotifyRow.FRIEND_REQUEST, Channel.EMAIL))
    }

    @Test
    fun turningTheFriendRequestRowOffWritesBothEvents() = runBlocking {
        routes.on("GET /api/v1/me/push", Routes.json(200, allOn))
        routes.on("PATCH /api/v1/me/push", Routes.json(200, allOn.replace(""""friend_request":{"push":true,"email":true}""", """"friend_request":{"push":true,"email":false}""").replace(""""accepted":{"push":true,"email":true}""", """"accepted":{"push":true,"email":false}""")))
        val vm = NotificationsViewModel(api())
        vm.state.until { !it.loading }
        vm.set(NotifyRow.FRIEND_REQUEST, Channel.EMAIL, false)
        // The switch moves at once, before the server answers.
        assertFalse(vm.state.value.on(NotifyRow.FRIEND_REQUEST, Channel.EMAIL))
        withTimeout(5_000) { while (routes.requestsTo("PATCH /api/v1/me/push").isEmpty()) delay(10) }
        val events = Json.parseToJsonElement(routes.requestsTo("PATCH /api/v1/me/push").single().body!!.utf8()).jsonObject["events"]!!.jsonObject
        assertEquals(setOf("friend_request", "accepted"), events.keys)
        assertEquals("false", events["accepted"]!!.jsonObject["email"]!!.jsonPrimitive.content)
        assertEquals("true", events["accepted"]!!.jsonObject["push"]!!.jsonPrimitive.content)
    }

    @Test
    fun aFailedSavePutsTheSwitchBack() = runBlocking {
        routes.on("GET /api/v1/me/push", Routes.json(200, allOn))
        routes.on("PATCH /api/v1/me/push", Routes.json(503, """{"code":"unavailable","error":"x"}"""))
        val vm = NotificationsViewModel(api())
        vm.state.until { !it.loading }
        vm.set(NotifyRow.FAILED, Channel.PUSH, false)
        val s = vm.state.until { it.saveFailed }
        assertTrue(s.on(NotifyRow.FAILED, Channel.PUSH))
    }

    @Test
    fun theBadgeHasItsOwnSwitchAndSendsOnlyTheBadge() = runBlocking {
        routes.on("GET /api/v1/me/push", Routes.json(200, allOn))
        routes.on("PATCH /api/v1/me/push", Routes.json(200, allOn.replace(""""badge":true""", """"badge":false""")))
        val vm = NotificationsViewModel(api())
        vm.state.until { !it.loading }
        vm.setBadge(false)
        vm.state.until { !it.settings.badge }
        withTimeout(5_000) { while (routes.requestsTo("PATCH /api/v1/me/push").isEmpty()) delay(10) }
        val sent = Json.parseToJsonElement(routes.requestsTo("PATCH /api/v1/me/push").single().body!!.utf8()).jsonObject
        assertEquals(setOf("badge"), sent.keys)
    }

    @Test
    fun aFailedLoadOffersRetry() = runBlocking {
        routes.on("GET /api/v1/me/push", Routes.json(503, """{"code":"unavailable","error":"x"}"""))
        val vm = NotificationsViewModel(api())
        assertTrue(vm.state.until { !it.loading }.failed)
        routes.on("GET /api/v1/me/push", Routes.json(200, allOn))
        vm.load()
        assertFalse(vm.state.until { !it.loading && !it.failed }.failed)
    }

    @Test
    fun billing_loadsThePlanForBothPages() = runBlocking {
        routes.on("GET /api/v1/me/billing", Routes.json(200, """{"plan":{"source":"google","status":"active","periodEnd":"2026-12-20T00:00:00.000Z","used":5,"cap":35},"credits":2}"""))
        val vm = BillingViewModel(api())
        val s = vm.state.until { !it.loading }
        assertEquals(5, s.view!!.plan!!.used)
        assertEquals(2, s.view!!.credits)
    }

    @Test
    fun billing_aFailedReloadKeepsWhatWasShown() = runBlocking {
        routes.on("GET /api/v1/me/billing", Routes.json(200, """{"plan":null,"credits":4}"""))
        val vm = BillingViewModel(api())
        vm.state.until { !it.loading }
        routes.on("GET /api/v1/me/billing", Routes.json(503, """{"code":"unavailable","error":"x"}"""))
        vm.load()
        val s = vm.state.until { !it.loading && it.failed }
        assertNull(s.view!!.plan)
        assertEquals(4, s.view!!.credits)
    }
}
