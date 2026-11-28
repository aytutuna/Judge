package com.okjudge.judge

import android.content.Context
import android.os.Looper
import androidx.test.core.app.ApplicationProvider
import com.okjudge.judge.core.auth.Routes
import com.okjudge.judge.core.auth.Routes.Companion.json
import com.okjudge.judge.core.display.UiError
import com.okjudge.judge.core.session.Draft
import com.okjudge.judge.ui.CaseKey
import com.okjudge.judge.ui.HomeKey
import com.okjudge.judge.ui.SettingsKey
import com.okjudge.judge.ui.VerdictKey
import com.okjudge.judge.ui.isAccountBound
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import com.okjudge.judge.core.feedback.DataExport
import com.okjudge.judge.core.model.NameMapping
import com.okjudge.judge.core.session.VerdictFlow
import com.okjudge.judge.i18n.AppLang
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.jsonObject
import java.util.concurrent.TimeUnit
import mockwebserver3.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class AppContainerWiringTest {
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

    private fun container(): AppContainer {
        val context: Context = ApplicationProvider.getApplicationContext()
        return AppContainer(
            context,
            AppConfig(server.url("/").toString(), "https://okjudge.com", "", versionName = "test", versionCode = 1),
        ).also { it.start() }
    }

    // The app scope runs on the main looper, which a blocked test thread never serves.
    private fun settle(ms: Long) {
        val end = System.currentTimeMillis() + ms
        while (System.currentTimeMillis() < end) {
            shadowOf(Looper.getMainLooper()).idle()
            Thread.sleep(10)
        }
    }

    private fun await(cond: () -> Boolean) {
        val end = System.currentTimeMillis() + 5000
        while (!cond()) {
            check(System.currentTimeMillis() < end) { "timed out" }
            settle(10)
        }
    }

    @Test
    fun theAccountLeaving_clearsTheParentRequest() = runBlocking {
        routes.always(
            "GET /api/v1/me/parent",
            json(200, """{"status":"pending","sent":true,"emailHint":"m***@example.com","expired":false,"resendsLeft":3,"changesLeft":3}"""),
        )
        val container = container()
        container.parentConsent.load()
        assertNotNull(container.parentConsent.state.value.view)
        container.account.onLeaving()
        assertNull(container.parentConsent.state.value.view)
    }

    @Test
    fun theAccountLeaving_dropsAnExportThatIsStillFetching() = runBlocking {
        routes.always("GET /api/v1/me/export", json(200, """{"a":1}""").newBuilder().headersDelay(300, TimeUnit.MILLISECONDS).build())
        val container = container()
        container.dataExport.start()
        container.account.onLeaving()
        settle(1000)
        assertEquals(DataExport.State.Idle, container.dataExport.state.value)
    }

    @Test
    fun theAccountLeaving_dropsAnExportAlreadyFetched() = runBlocking {
        routes.always("GET /api/v1/me/export", json(200, """{"a":1}"""))
        val container = container()
        container.dataExport.start()
        await { container.dataExport.state.value is DataExport.State.Ready }
        container.account.onLeaving()
        assertEquals(DataExport.State.Idle, container.dataExport.state.value)
    }

    @Test
    fun theAccountEndedByTheUser_forgetsTheCaseNames_butAnExpiredSessionKeepsThem() = runBlocking {
        val container = container()
        container.caseNames.save("c1", listOf(NameMapping("Party A", "Sam")))
        container.caseNames.saveOtherName("c1", "Kim")
        container.account.onLeaving()
        assertEquals(1, container.caseNames.get("c1").size)
        container.account.onEndedByUser()
        assertTrue(container.caseNames.get("c1").isEmpty())
        assertNull(container.caseNames.otherName("c1"))
    }

    @Test
    fun aVerdictFinishingAfterTheAccountLeft_isNotSaved() = runBlocking {
        routes.always("POST /api/v1/clarify", json(200, Fixtures.verdicts["clarifyResponse"]!!.jsonObject["none"]!!.toString()))
        routes.always(
            "POST /api/v1/verdict",
            json(200, Fixtures.sampleJson("win_a_self")).newBuilder().headersDelay(500, TimeUnit.MILLISECONDS).build(),
        )
        val container = container()
        container.verdictFlow.startPremium("My friend Sam says a hot dog is a sandwich.", AppLang.EN, emptyList())
        await { container.verdictFlow.state.value is VerdictFlow.State.Running }
        container.account.onLeaving()
        settle(1500)
        assertTrue(container.history.observeAll().first().isEmpty())
        assertEquals(VerdictFlow.State.Idle, container.verdictFlow.state.value)
    }

    @Test
    fun theAccountLeaving_clearsACreatingCaseAndTheErrorsOfTheLastPerson() = runBlocking {
        routes.always(
            "POST /api/v1/cases",
            json(200, "{}").newBuilder().headersDelay(500, TimeUnit.MILLISECONDS).build(),
        )
        val container = container()
        val flow = container.verdictFlow
        flow.createCase("My friend Sam says a hot dog is a sandwich.", AppLang.EN, emptyList(), null)
        assertTrue(flow.creating.value)
        flow.report(UiError.Api("rate_limited", 429, retryAfterSec = 120.0))
        assertNotNull(flow.blockedUntil.value)
        container.account.onLeaving()
        assertFalse(flow.creating.value)
        assertNull(flow.lastError.value)
        assertNull(flow.blockedUntil.value)
        assertTrue(flow.canStart())
    }

    @Test
    fun typedTextStaysForTheSamePersonAfterAnExpiry_andGoesForAnotherOrUnknownOne() = runBlocking {
        val container = container()
        container.settleDraftOwner("a")
        container.drafts.save(Draft(argument = "A's side"))
        container.account.onLeaving()
        container.settleDraftOwner("a")
        assertEquals("A's side", container.drafts.load()?.argument)
        container.account.onLeaving()
        container.settleDraftOwner("b")
        assertNull(container.drafts.load())
    }

    @Test
    fun typedTextIsDroppedWhenTheExpiredAccountWasNeverKnown() = runBlocking {
        val container = container()
        container.drafts.save(Draft(argument = "someone's side"))
        container.account.onLeaving()
        container.settleDraftOwner("a")
        assertNull(container.drafts.load())
    }

    @Test
    fun theAccountLeaving_tellsTheScreensBoundToIt() = runBlocking {
        val container = container()
        val heard = async(Dispatchers.Unconfined) { container.accountLeft.first() }
        container.account.onLeaving()
        assertEquals(Unit, heard.await())
        assertTrue(isAccountBound(CaseKey("c1")))
        assertTrue(isAccountBound(VerdictKey("v1")))
        assertFalse(isAccountBound(HomeKey))
        assertFalse(isAccountBound(SettingsKey))
    }

    @Test
    fun aVerdictForAnUnknownAccount_isNotSaved() = runBlocking {
        routes.always("POST /api/v1/clarify", json(200, Fixtures.verdicts["clarifyResponse"]!!.jsonObject["none"]!!.toString()))
        routes.always("POST /api/v1/verdict", json(200, Fixtures.sampleJson("win_a_self")))
        val container = container()
        container.verdictFlow.startPremium("My friend Sam says a hot dog is a sandwich.", AppLang.EN, emptyList())
        await { container.verdictFlow.state.value is VerdictFlow.State.Succeeded }
        assertTrue(container.history.observeAll().first().isEmpty())
    }

    @Test
    fun aVerdictForAnUnknownAccount_showsFromMemory_andIsGoneWhenTheAccountLeaves() = runBlocking {
        routes.always("POST /api/v1/clarify", json(200, Fixtures.verdicts["clarifyResponse"]!!.jsonObject["none"]!!.toString()))
        routes.always("POST /api/v1/verdict", json(200, Fixtures.sampleJson("win_a_self")))
        val container = container()
        container.verdictFlow.startPremium("My friend Sam says a hot dog is a sandwich.", AppLang.EN, emptyList())
        await { container.verdictFlow.state.value is VerdictFlow.State.Succeeded }
        val id = (container.verdictFlow.state.value as VerdictFlow.State.Succeeded).outcome.id
        assertEquals(id, container.history.observe(id).first()?.id)
        assertTrue(container.history.observeAll().first().isEmpty())
        container.account.onLeaving()
        assertNull(container.history.observe(id).first())
    }

    @Test
    fun theDraftIsHeldUntilTheAccountIsKnown() = runBlocking {
        val context: Context = ApplicationProvider.getApplicationContext()
        context.getSharedPreferences("draft_owner", Context.MODE_PRIVATE).edit().putString("owner", "a").commit()
        val container = container()
        assertTrue(container.draftHeld.value)
        container.settleDraftOwner("a")
        assertFalse(container.draftHeld.value)
    }
}
