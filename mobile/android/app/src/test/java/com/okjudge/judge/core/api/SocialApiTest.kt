package com.okjudge.judge.core.api

import com.okjudge.judge.core.auth.Routes
import com.okjudge.judge.core.display.UiError
import com.okjudge.judge.core.model.BlockTarget
import com.okjudge.judge.core.model.EventChange
import com.okjudge.judge.core.model.EventSwitch
import com.okjudge.judge.core.model.ReportTarget
import com.okjudge.judge.i18n.AppLang
import kotlinx.coroutines.runBlocking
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

/** The calls behind Friends, Report, Block, Notifications and Billing: paths, bodies and what comes back. */
class SocialApiTest {
    private lateinit var server: MockWebServer
    private val routes = Routes()

    @Before
    fun setUp() {
        server = MockWebServer()
        server.dispatcher = routes
        server.start()
    }

    @After
    fun tearDown() = server.close()

    private val tokens = MemoryTokenStore("tok")

    private fun api() = JudgeApi(server.url("/").toString(), OkHttpClient(), "ua", tokens)

    private fun body(route: String): JsonObject = Json.parseToJsonElement(routes.requestsTo(route).single().body!!.utf8()).jsonObject

    @Test
    fun friends_readsTheProfileFriendsAndCounts() = runBlocking {
        routes.on(
            "GET /api/v1/friends",
            Routes.json(
                200,
                """{"profile":{"username":"ada","displayName":null,"canChangeAt":"2026-12-20T00:00:00.000Z"},
                   "friends":[{"id":"f1","username":"sam","displayName":"Sam K","since":"2026-11-30T10:00:00.000Z"}],
                   "counts":{"incoming":2,"casesWaiting":1}}""",
            ),
        )
        val home = (api().friends(AppLang.TR) as ApiResult.Ok).value
        assertEquals("ada", home.profile?.username)
        assertNull(home.profile?.displayName)
        assertEquals("Sam K", home.friends.single().displayName)
        assertEquals(2, home.counts.incoming)
        assertEquals("Bearer tok", routes.requestsTo("GET /api/v1/friends").single().headers["Authorization"])
    }

    @Test
    fun friends_beforeJoining_hasNoProfile() = runBlocking {
        routes.on("GET /api/v1/friends", Routes.json(200, """{"profile":null,"friends":[],"counts":{"incoming":0,"casesWaiting":0},"canJoinAt":null}"""))
        val home = (api().friends(AppLang.TR) as ApiResult.Ok).value
        assertNull(home.profile)
        assertTrue(home.friends.isEmpty())
    }

    @Test
    fun saveFriendProfile_sendsOnlyWhatChanged() = runBlocking {
        routes.on("PUT /api/v1/friends/profile", Routes.json(200, """{"profile":{"username":"ada","displayName":null}}"""))
        api().saveFriendProfile(null, "", AppLang.TR)
        val sent = body("PUT /api/v1/friends/profile")
        assertFalse("username" in sent)
        assertEquals("", sent["displayName"]!!.jsonPrimitive.content)
        assertEquals("tr", routes.requestsTo("PUT /api/v1/friends/profile").single().url.queryParameter("lang"))
    }

    @Test
    fun usernameWait_keepsTheServerWait() = runBlocking {
        routes.on("PUT /api/v1/friends/profile", Routes.json(429, """{"code":"username_wait","error":"Wait","retryAfterSec":86400}"""))
        val err = (api().saveFriendProfile("ada2", null, AppLang.TR) as ApiResult.Err).error as UiError.Api
        assertEquals("username_wait", err.code)
        assertEquals(86400.0, err.retryAfterSec!!, 0.0)
    }

    @Test
    fun findFriend_putsTheNameInTheQuery() = runBlocking {
        routes.on("GET /api/v1/friends/search", Routes.json(200, """{"results":[{"username":"sam","displayName":null,"relation":"received"}]}"""))
        val hit = (api().findFriend("sam") as ApiResult.Ok).value.results.single()
        assertEquals("received", hit.relation)
        assertEquals("sam", routes.requestsTo("GET /api/v1/friends/search").single().url.queryParameter("q"))
    }

    @Test
    fun sendFriendRequest_byCodeSendsTheCodeOnly() = runBlocking {
        routes.on("POST /api/v1/friends/requests", Routes.json(200, """{"state":"friends","id":"r1"}"""))
        val sent = (api().sendFriendRequest(code = "ABCD-EFGH") as ApiResult.Ok).value
        assertEquals("friends", sent.state)
        val sentBody = body("POST /api/v1/friends/requests")
        assertEquals("ABCD-EFGH", sentBody["code"]!!.jsonPrimitive.content)
        assertFalse("username" in sentBody)
    }

    @Test
    fun friendRequestActions_useThePathsOfTheServer() = runBlocking {
        for (route in listOf(
            "POST /api/v1/friends/requests/r1/accept",
            "POST /api/v1/friends/requests/r1/decline",
            "DELETE /api/v1/friends/requests/r1",
            "DELETE /api/v1/friends/f1",
            "POST /api/v1/friends/cases/d1/decline",
            "DELETE /api/v1/friends/cases/c1/send/d1",
            "DELETE /api/v1/friends/profile",
            "DELETE /api/v1/blocks/b1",
        )) routes.on(route, Routes.json(200, "{}"))
        val api = api()
        assertTrue(api.acceptFriendRequest("r1") is ApiResult.Ok)
        assertTrue(api.declineFriendRequest("r1") is ApiResult.Ok)
        assertTrue(api.cancelFriendRequest("r1") is ApiResult.Ok)
        assertTrue(api.removeFriend("f1") is ApiResult.Ok)
        assertTrue(api.declineFriendCase("d1") is ApiResult.Ok)
        assertTrue(api.withdrawFromFriend("c1", "d1") is ApiResult.Ok)
        assertTrue(api.leaveFriends() is ApiResult.Ok)
        assertTrue(api.unblock("b1") is ApiResult.Ok)
    }

    @Test
    fun friendCodeActive_asksWithoutMakingACode() = runBlocking {
        routes.on("GET /api/v1/friends/code", Routes.json(200, """{"active":true}"""))
        assertTrue((api().friendCodeActive() as ApiResult.Ok).value.active)
        assertTrue(routes.requestsTo("POST /api/v1/friends/code").isEmpty())
    }

    @Test
    fun openFriendCase_returnsTheInviteToken() = runBlocking {
        routes.on("POST /api/v1/friends/cases/d1/open", Routes.json(200, """{"invite":"tok-123"}"""))
        assertEquals("tok-123", (api().openFriendCase("d1") as ApiResult.Ok).value.invite)
    }

    @Test
    fun sendCaseToFriend_namesTheFriendship() = runBlocking {
        routes.on("POST /api/v1/friends/cases/c1/send", Routes.json(200, """{"sent":true,"id":"d9"}"""))
        assertEquals("d9", (api().sendCaseToFriend("c1", "f1") as ApiResult.Ok).value.id)
        assertEquals("f1", body("POST /api/v1/friends/cases/c1/send")["friend"]!!.jsonPrimitive.content)
    }

    @Test
    fun report_aSideCarriesCaseAndParty_andLeavesOutABlankNote() = runBlocking {
        routes.on("POST /api/v1/reports", Routes.json(200, """{"reported":true}"""))
        assertTrue(api().report(ReportTarget.Side("c1", "b"), "harassment", "  ") is ApiResult.Ok)
        val sent = body("POST /api/v1/reports")
        assertEquals("harassment", sent["reason"]!!.jsonPrimitive.content)
        assertFalse("note" in sent)
        val target = sent["target"]!!.jsonObject
        assertEquals("side", target["type"]!!.jsonPrimitive.content)
        assertEquals("c1", target["case"]!!.jsonPrimitive.content)
        assertEquals("b", target["party"]!!.jsonPrimitive.content)
    }

    @Test
    fun report_aPersonByFriendshipAndByUsername() = runBlocking {
        routes.always("POST /api/v1/reports", Routes.json(200, """{"reported":true}"""))
        api().report(ReportTarget.Friend("f1"), "username", "odd name")
        api().report(ReportTarget.Username("sam"), "spam", null)
        val sent = routes.requestsTo("POST /api/v1/reports").map { Json.parseToJsonElement(it.body!!.utf8()).jsonObject }
        assertEquals("f1", sent[0]["target"]!!.jsonObject["friend"]!!.jsonPrimitive.content)
        assertEquals("person", sent[0]["target"]!!.jsonObject["type"]!!.jsonPrimitive.content)
        assertEquals("odd name", sent[0]["note"]!!.jsonPrimitive.content)
        assertEquals("sam", sent[1]["target"]!!.jsonObject["username"]!!.jsonPrimitive.content)
    }

    @Test
    fun report_anUnknownTargetIsNotFound() = runBlocking {
        routes.on("POST /api/v1/reports", Routes.json(404, """{"code":"not_found","error":"No"}"""))
        val err = (api().report(ReportTarget.Verdict("v1"), "spam", null) as ApiResult.Err).error as UiError.Api
        assertEquals("not_found", err.code)
    }

    @Test
    fun block_bodiesAreTheCaseAndPartyTheFriendOrTheName() = runBlocking {
        routes.always("POST /api/v1/blocks", Routes.json(200, """{"blocked":true,"id":"b1"}"""))
        api().block(BlockTarget.Side("c1", "c"))
        api().block(BlockTarget.Friend("f1"))
        api().block(BlockTarget.Username("sam"))
        val sent = routes.requestsTo("POST /api/v1/blocks").map { Json.parseToJsonElement(it.body!!.utf8()).jsonObject }
        assertEquals(setOf("case", "party"), sent[0].keys)
        assertEquals(setOf("friend"), sent[1].keys)
        assertEquals("sam", sent[2]["username"]!!.jsonPrimitive.content)
    }

    @Test
    fun blocks_listsRowsWithoutALabelForACaseBlock() = runBlocking {
        routes.on("GET /api/v1/blocks", Routes.json(200, """{"blocks":[{"id":"b1","label":"sam","createdAt":"2026-12-01T00:00:00.000Z"},{"id":"b2","label":null,"createdAt":"2026-12-01T00:00:00.000Z"}]}"""))
        val rows = (api().blocks() as ApiResult.Ok).value.blocks
        assertEquals("sam", rows[0].label)
        assertNull(rows[1].label)
    }

    @Test
    fun pushSettings_readsEveryEventAndTheBadge() = runBlocking {
        routes.on(
            "GET /api/v1/me/push",
            Routes.json(
                200,
                """{"switches":{},"events":{"answered":{"push":true,"email":false},"accepted":{"push":false,"email":true}},"badge":false,"devices":1}""",
            ),
        )
        val settings = (api().pushSettings() as ApiResult.Ok).value
        assertEquals(EventSwitch(push = true, email = false), settings.events["answered"])
        assertFalse(settings.badge)
    }

    @Test
    fun changePushSettings_sendsOnlyTheChangedChannels() = runBlocking {
        routes.on("PATCH /api/v1/me/push", Routes.json(200, """{"events":{},"badge":true,"devices":0}"""))
        api().changePushSettings(events = mapOf("friend_request" to EventChange(push = false), "accepted" to EventChange(push = false)))
        val events = body("PATCH /api/v1/me/push")["events"]!!.jsonObject
        assertEquals(setOf("friend_request", "accepted"), events.keys)
        assertEquals("false", events["accepted"]!!.jsonObject["push"]!!.jsonPrimitive.content)
        assertFalse("email" in events["accepted"]!!.jsonObject)
        assertFalse("badge" in body("PATCH /api/v1/me/push"))
    }

    @Test
    fun billing_readsThePlanAndCredits() = runBlocking {
        routes.on(
            "GET /api/v1/me/billing",
            Routes.json(200, """{"plan":{"source":"google","status":"cancelling","periodEnd":"2026-12-20T00:00:00.000Z","used":12,"cap":35},"credits":3}"""),
        )
        val view = (api().billing() as ApiResult.Ok).value
        assertEquals("google", view.plan?.source)
        assertEquals("cancelling", view.plan?.status)
        assertEquals(35, view.plan?.cap)
        assertEquals(3, view.credits)
    }

    @Test
    fun billing_withoutAPlanIsNull() = runBlocking {
        routes.on("GET /api/v1/me/billing", Routes.json(200, """{"plan":null,"credits":0}"""))
        assertNull((api().billing() as ApiResult.Ok).value.plan)
    }
}
