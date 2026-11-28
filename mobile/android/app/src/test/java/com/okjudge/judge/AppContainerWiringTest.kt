package com.okjudge.judge

import android.content.Context
import android.os.Looper
import androidx.test.core.app.ApplicationProvider
import com.okjudge.judge.core.auth.Routes
import com.okjudge.judge.core.auth.Routes.Companion.json
import com.okjudge.judge.core.display.UiError
import com.okjudge.judge.core.session.Draft
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import com.okjudge.judge.core.feedback.DataExport
import com.okjudge.judge.core.model.NameMapping
import com.okjudge.judge.core.session.VerdictFlow
import com.okjudge.judge.i18n.AppLang
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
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
        val end = System.currentTimeMillis() + 30_000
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


    private fun meJson(id: String) = json(
        200,
        """{"user":{"id":"$id","email":"$id@example.com","name":"Ada","image":null},
           "entitlement":{"canUsePremium":false,"blockedReason":"premium_required","credits":0,"subscription":null,"resetsAt":null},
           "hasPassword":true,"needsPassword":false}""",
    )

    private fun signIn(container: AppContainer, id: String) {
        routes.on(Routes.VERIFY_CODE, Routes.grant("session-$id", "$id@example.com"))
        routes.always(Routes.ME, meJson(id))
        container.appScope.launch { container.account.verifyCode("$id@example.com", "123456") }
        await { container.historyUser.value == id }
    }

    private fun expire(container: AppContainer) {
        container.account.onSessionExpired()
        settle(50)
    }

    @Test
    fun anExpiredSession_putsTheDraftAside_andTheSamePersonGetsItBackOnAnEmptyForm() = runBlocking {
        val container = container()
        signIn(container, "a")
        container.drafts.save(Draft(argument = "A's side"))
        val restored = async(Dispatchers.Unconfined) { container.formRestored.first() }
        val cleared = async(Dispatchers.Unconfined) { container.formCleared.first() }
        expire(container)
        assertNull(container.drafts.load())
        assertEquals(Unit, cleared.await())
        signIn(container, "a")
        assertEquals("A's side", container.drafts.load()?.argument)
        assertEquals("A's side", restored.await().argument)
    }

    @Test
    fun anotherPersonSigningInDropsThePutAsideDraft_forGood() = runBlocking {
        val container = container()
        signIn(container, "a")
        container.drafts.save(Draft(argument = "A's side"))
        expire(container)
        signIn(container, "b")
        assertNull(container.drafts.load())
        container.account.onSessionExpired()
        settle(50)
        signIn(container, "a")
        assertNull(container.drafts.load())
    }

    @Test
    fun textTypedAfterTheExpiry_staysWithWhoeverTypedIt() = runBlocking {
        val container = container()
        signIn(container, "a")
        container.drafts.save(Draft(argument = "A's side"))
        expire(container)
        container.drafts.save(Draft(argument = "typed since"))
        signIn(container, "a")
        assertEquals("typed since", container.drafts.load()?.argument)
    }

    @Test
    fun aDraftWithNoKnownOwner_isNeverHandedToAnAccount() = runBlocking {
        val container = container()
        container.drafts.save(Draft(argument = "someone's side"))
        container.account.onLeaving()
        signIn(container, "a")
        assertNull(container.drafts.load())
    }

    @Test
    fun signingOut_dropsThePutAsideDraft() = runBlocking {
        routes.on(Routes.SIGN_OUT, json(200, "{}"))
        val container = container()
        signIn(container, "a")
        container.drafts.save(Draft(argument = "A's side"))
        container.appScope.launch { container.account.signOut() }
        await { container.historyUser.value == null }
        signIn(container, "a")
        assertNull(container.drafts.load())
    }

    @Test
    fun everyExitCountsAsAClearOfTheForm() = runBlocking {
        val container = container()
        val before = container.formGeneration
        container.account.onLeaving()
        assertEquals(before + 1, container.formGeneration)
    }

    @Test
    fun whatHomeShowsNow_isWhatIsPutAside_notTheStoredDraft() = runBlocking {
        val container = container()
        signIn(container, "a")
        container.liveForm = Draft(argument = "still on screen")
        expire(container)
        signIn(container, "a")
        assertEquals("still on screen", container.drafts.load()?.argument)
    }

    @Test
    fun aFormWithoutText_isClearedButNotPutAside() = runBlocking {
        val container = container()
        signIn(container, "a")
        val cleared = async(Dispatchers.Unconfined) { container.formCleared.first() }
        container.liveForm = Draft(theirsOpen = true)
        expire(container)
        assertEquals(Unit, cleared.await())
        signIn(container, "a")
        assertNull(container.drafts.load())
    }

    @Test
    fun aHeldVerdict_isKeptForTheAccountWhenItBecomesKnown() = runBlocking {
        routes.always("POST /api/v1/clarify", json(200, Fixtures.verdicts["clarifyResponse"]!!.jsonObject["none"]!!.toString()))
        routes.always("POST /api/v1/verdict", json(200, Fixtures.sampleJson("win_a_self")))
        val container = container()
        container.verdictFlow.startPremium("My friend Sam says a hot dog is a sandwich.", AppLang.EN, emptyList())
        await { container.verdictFlow.state.value is VerdictFlow.State.Succeeded }
        signIn(container, "a")
        await { runBlocking { container.history.observeAll().first() }.isNotEmpty() }
        assertEquals("a", container.history.observeAll().first().single().ownerUserId)
    }

    private fun ageTheStash(hours: Long) {
        val context: Context = ApplicationProvider.getApplicationContext()
        context.getSharedPreferences("draft_stash", Context.MODE_PRIVATE).edit()
            .putLong("saved_at", System.currentTimeMillis() - hours * 60 * 60 * 1000).commit()
    }

    @Test
    fun aPutAsideDraftOlderThanADay_isNotBroughtBack() = runBlocking {
        val container = container()
        signIn(container, "a")
        container.drafts.save(Draft(argument = "A's side"))
        expire(container)
        ageTheStash(25)
        signIn(container, "a")
        assertNull(container.drafts.load())
    }

    @Test
    fun aPutAsideDraftWithinADay_isBroughtBack() = runBlocking {
        val container = container()
        signIn(container, "a")
        container.drafts.save(Draft(argument = "A's side"))
        expire(container)
        ageTheStash(23)
        signIn(container, "a")
        assertEquals("A's side", container.drafts.load()?.argument)
    }

    @Test
    fun atLaunch_aStalePutAsideDraftIsDeleted() = runBlocking {
        val container = container()
        signIn(container, "a")
        container.drafts.save(Draft(argument = "A's side"))
        expire(container)
        ageTheStash(25)
        val context: Context = ApplicationProvider.getApplicationContext()
        val stash = context.getSharedPreferences("draft_stash", Context.MODE_PRIVATE)
        assertFalse(stash.all.isEmpty())
        container()
        assertTrue(stash.all.isEmpty())
    }
}
