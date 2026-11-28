package com.okjudge.judge.ui.answer

import android.app.Application
import android.content.Context
import android.net.Uri
import android.os.Looper
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.navigation3.runtime.NavKey
import androidx.test.core.app.ApplicationProvider
import com.okjudge.judge.AppConfig
import com.okjudge.judge.AppContainer
import com.okjudge.judge.core.auth.Routes
import com.okjudge.judge.core.auth.Routes.Companion.json
import com.okjudge.judge.i18n.AppLang
import com.okjudge.judge.ui.CaseKey
import com.okjudge.judge.ui.HomeKey
import com.okjudge.judge.ui.InviteKey
import com.okjudge.judge.ui.JudgeRoot
import com.okjudge.judge.ui.SignInKey
import com.okjudge.judge.ui.UiTestSupport
import com.okjudge.judge.ui.answer.InviteViews.TOKEN
import com.okjudge.judge.ui.answer.InviteViews.flag
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import mockwebserver3.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/** An invite link inside the app shell: deep link, sign-in on the way, sign-out, expiry and switching account. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36], qualifiers = "en-rUS-w393dp-h852dp")
class InviteRoutingTest {
    @get:Rule
    val compose = createComposeRule()

    private lateinit var server: MockWebServer
    private val routes = Routes()
    private lateinit var container: AppContainer
    private var stack: List<NavKey> = emptyList()
    private val en = UiTestSupport.s(AppLang.EN)

    private val invite = "/api/v1/respond/$TOKEN"
    private val get = "GET $invite"
    private val open = "POST $invite/open"
    private val post = "POST $invite"
    private val text = "He promised to pay me back last month and still has not said a word about it."

    @Before
    fun setUp() {
        server = MockWebServer()
        server.dispatcher = routes
        server.start()
        routes.always(Routes.CONFIG, Routes.config(google = false, emailCode = true))
        routes.always(Routes.ME, Routes.signedOutMe)
        routes.always(Routes.SIGN_OUT, json(200, "{}"))
        routes.always(get, json(200, InviteViews.body()))
        routes.always(open, json(200, """{"case":${InviteViews.json("inAccount" to flag(true))},"respondent_claim":null}"""))
        val context: Context = ApplicationProvider.getApplicationContext()
        container = AppContainer(context, AppConfig(server.url("/").toString(), "https://okjudge.com", "", versionName = "test", versionCode = 1))
        container.start()
    }

    @After
    fun tearDown() = server.close()

    private fun await(cond: () -> Boolean) {
        val end = System.currentTimeMillis() + 30_000
        while (!cond()) {
            check(System.currentTimeMillis() < end) { "timed out, stack=$stack user=${container.historyUser.value} state=${container.account.state.value}" }
            androidx.compose.runtime.snapshots.Snapshot.sendApplyNotifications()
            shadowOf(Looper.getMainLooper()).idle()
            compose.waitForIdle()
            Thread.sleep(10)
        }
    }

    /** Lets effects that watch the back stack and the account run before the next step. */
    private fun settle() = repeat(10) {
        androidx.compose.runtime.snapshots.Snapshot.sendApplyNotifications()
        shadowOf(Looper.getMainLooper()).idle()
        compose.waitForIdle()
        Thread.sleep(20)
    }

    private fun awaitText(text: String) = await {
        compose.onAllNodesWithTextCount(text) > 0
    }

    private fun androidx.compose.ui.test.junit4.ComposeContentTestRule.onAllNodesWithTextCount(text: String): Int =
        onAllNodes(androidx.compose.ui.test.hasText(text)).fetchSemanticsNodes().size

    private fun awaitTag(tag: String) = await {
        compose.onAllNodes(androidx.compose.ui.test.hasTestTag(tag)).fetchSemanticsNodes().isNotEmpty()
    }

    private fun me(id: String) = json(
        200,
        """{"user":{"id":"$id","email":"$id@example.com","name":"Ada","image":null},
           "entitlement":{"canUsePremium":false,"blockedReason":"premium_required","credits":0,"subscription":null,"resetsAt":null},
           "hasPassword":true,"needsPassword":false}""",
    )

    private fun signIn(id: String) {
        routes.on(Routes.VERIFY_CODE, Routes.grant("session-$id", "$id@example.com"))
        routes.always(Routes.ME, me(id))
        container.appScope.launch { container.account.verifyCode("$id@example.com", "123456") }
        await { container.historyUser.value == id }
    }

    /** What the sign-in screen does by itself once the sign-in is done; here the sign-in goes through the API. */
    private fun closeSignInScreen() {
        await { stack.any { it is SignInKey } }
        // The screen is drawn for a moment before it closes, as it is on a phone.
        settle()
        (stack as MutableList<NavKey>).removeAll { it is SignInKey }
    }

    private fun openWithInviteLink(link: String = "https://okjudge.com/r/$TOKEN") {
        val uri = MutableStateFlow<Uri?>(Uri.parse(link))
        compose.setContent { JudgeRoot(container, uri, onLinkHandled = { uri.value = null }, stackProbe = { stack = it }) }
        await { stack.any { it is InviteKey } }
    }

    private fun invites() = stack.filterIsInstance<InviteKey>()

    @Test
    fun anInviteLink_opensTheAnswerScreen_notABrowser() {
        openWithInviteLink()
        assertEquals(TOKEN, invites().single().token)
        assertNull(shadowOf(ApplicationProvider.getApplicationContext<Application>()).nextStartedActivity)
        awaitText(en.respondLang(en.respondLangEn))
        // Looking at it takes nothing: only the reading of the invite went out.
        assertTrue(routes.requestsTo(open).isEmpty())
        assertTrue(routes.requestsTo(post).isEmpty())
    }

    @Test
    fun theSameLinkTwice_opensOneScreen() {
        openWithInviteLink()
        (stack as MutableList<NavKey>).let { assertTrue(it.first() is HomeKey) }
        assertEquals(2, stack.size)
    }

    @Test
    fun aSignedOutPerson_signsInFirst_andComesBackToTheSameInvite() {
        openWithInviteLink()
        awaitTag(AnswerTags.SIGN_IN)
        val reads = routes.requestsTo(get).size
        compose.onNodeWithTag(AnswerTags.SIGN_IN).performClick()
        await { stack.any { it is SignInKey } }
        signIn("a")
        closeSignInScreen()
        // The same invite, read again as the account, and now with Answer as.
        awaitText(en.respondAnswerAs("Ada"))
        assertEquals(TOKEN, invites().single().token)
        await { routes.requestsTo(get).size > reads }
        assertTrue(routes.requestsTo(get).last().headers["Authorization"]!!.startsWith("Bearer "))
        assertTrue(routes.requestsTo(open).isEmpty())
    }

    @Test
    fun aSignedInPerson_answers_andLandsOnTheCase() {
        signIn("a")
        openWithInviteLink()
        awaitText(en.respondAnswerAs("Ada"))
        compose.onNodeWithTag(AnswerTags.ANSWER_AS).performClick()
        awaitTag(AnswerTags.TEXT)
        assertEquals(1, routes.requestsTo(open).size)
        compose.onNodeWithTag(AnswerTags.TEXT).performTextInput(text)
        routes.on(
            post,
            json(202, """{"case":${InviteViews.json(*InviteViews.answered("ownerSideMissing" to flag(true)))},"name_map":[]}"""),
        )
        compose.onNodeWithTag(AnswerTags.SUBMIT).performClick()
        awaitText(en.respondSentWaiting)
        assertEquals(1, routes.requestsTo(post).size)
        assertTrue(compose.onAllNodes(androidx.compose.ui.test.hasTestTag(AnswerTags.TEXT)).fetchSemanticsNodes().isEmpty())
    }

    @Test
    fun anInviteAlreadyAnswered_opensStraightOnTheCase() {
        signIn("a")
        routes.always(get, json(200, InviteViews.body(*InviteViews.answered("ownerSideMissing" to flag(true)))))
        openWithInviteLink()
        awaitText(en.respondSentWaiting)
        assertTrue(routes.requestsTo(open).isEmpty())
    }

    @Test
    fun aClosedInvite_isShownCalmly() {
        routes.always(get, json(409, """{"error":"closed","code":"case_closed"}"""))
        signIn("a")
        openWithInviteLink()
        awaitText(en.respondClosed)
    }

    @Test
    fun signingOut_popsTheInvite_andDoesNotBringItBack() {
        signIn("a")
        openWithInviteLink()
        container.appScope.launch { container.account.signOut() }
        await { stack.none { it is InviteKey } }
        assertTrue(stack.first() is HomeKey)
        await { !container.account.working.value && container.historyUser.value == null }
        routes.always(Routes.ME, Routes.signedOutMe)
        signIn("a")
        compose.waitForIdle()
        assertTrue(stack.none { it is InviteKey })
    }

    @Test
    fun anExpiredSession_popsTheInvite_andItOpensAgainForTheSameAccount() {
        signIn("a")
        openWithInviteLink()
        container.account.onSessionExpired()
        await { stack.none { it is InviteKey } }
        await { stack.any { it is SignInKey } }
        signIn("a")
        closeSignInScreen()
        await { stack.any { it is InviteKey } }
        assertEquals(TOKEN, invites().single().token)
        assertTrue(stack.none { it is CaseKey })
    }

    @Test
    fun aHalfTypedSide_doesNotSurviveAnExpiry_theInviteComesBackEmpty() {
        signIn("a")
        openWithInviteLink()
        awaitText(en.respondAnswerAs("Ada"))
        compose.onNodeWithTag(AnswerTags.ANSWER_AS).performClick()
        awaitTag(AnswerTags.TEXT)
        compose.onNodeWithTag(AnswerTags.TEXT).performTextInput(text)
        container.account.onSessionExpired()
        await { stack.none { it is InviteKey } }
        await { stack.any { it is SignInKey } }
        signIn("a")
        closeSignInScreen()
        await { stack.any { it is InviteKey } }
        awaitText(en.respondAnswerAs("Ada"))
        compose.onNodeWithTag(AnswerTags.ANSWER_AS).performClick()
        awaitTag(AnswerTags.TEXT)
        compose.onNodeWithText(text).assertDoesNotExist()
        compose.onNodeWithText(en.respondPlaceholder).assertExists()
    }

    @Test
    fun anExpiredSession_doesNotOpenTheInviteForAnotherAccount() {
        signIn("a")
        openWithInviteLink()
        container.account.onSessionExpired()
        await { stack.none { it is InviteKey } }
        await { stack.any { it is SignInKey } }
        signIn("b")
        closeSignInScreen()
        settle()
        assertTrue(stack.none { it is InviteKey })
    }

    @Test
    fun anExpiredSession_forgetsTheScreen_whenTheSignInClosesWithNobody() {
        signIn("a")
        openWithInviteLink()
        container.account.onSessionExpired()
        routes.always(Routes.ME, Routes.signedOutMe)
        await { stack.none { it is InviteKey } }
        await { stack.any { it is SignInKey } }
        await { container.historyUser.value == null }
        closeSignInScreen()
        settle()
        signIn("a")
        settle()
        assertTrue(stack.none { it is InviteKey })
    }

    @Test
    fun notYou_signsOut_asksForASignIn_andReturnsToTheInvite() {
        signIn("a")
        openWithInviteLink()
        awaitText(en.respondAnswerAs("Ada"))
        compose.onNodeWithTag(AnswerTags.SWITCH).performClick()
        await { stack.none { it is InviteKey } && stack.any { it is SignInKey } }
        await { !container.account.working.value && container.historyUser.value == null }
        signIn("b")
        await { stack.any { it is InviteKey } }
        assertEquals(TOKEN, invites().single().token)
        assertTrue(stack.none { it is SignInKey })
        assertTrue(routes.requestsTo(open).isEmpty())
    }

    @Test
    fun notYou_signingBackInAsTheSameAccount_pushesNothing_andLeavesNothingBehind() {
        signIn("a")
        openWithInviteLink()
        awaitText(en.respondAnswerAs("Ada"))
        compose.onNodeWithTag(AnswerTags.SWITCH).performClick()
        await { stack.any { it is SignInKey } }
        await { !container.account.working.value && container.historyUser.value == null }
        signIn("a")
        closeSignInScreen()
        settle()
        assertTrue(stack.none { it is InviteKey })
        // A later sign-out or expiry opens no sign-in page and no old invite.
        container.appScope.launch { container.account.signOut() }
        await { !container.account.working.value && container.historyUser.value == null }
        settle()
        assertTrue(stack.none { it is InviteKey || it is SignInKey })
        signIn("b")
        settle()
        assertTrue(stack.none { it is InviteKey || it is SignInKey })
    }

    @Test
    fun notYou_tappedBeforeMeNamesTheAccount_stillEndsOnSignIn_andReturnsForAnotherAccount() {
        routes.on(Routes.VERIFY_CODE, Routes.grant("session-a", "a@example.com"))
        // /me answers late: the account is signed in but not named yet when the person taps.
        routes.always(Routes.ME, me("a").newBuilder().headersDelay(3, java.util.concurrent.TimeUnit.SECONDS).build())
        container.appScope.launch { container.account.verifyCode("a@example.com", "123456") }
        await { container.account.state.value is com.okjudge.judge.core.auth.Account.State.SignedIn }
        openWithInviteLink()
        awaitText(en.respondAnswerAs(""))
        compose.onNodeWithTag(AnswerTags.SWITCH).performClick()
        await { stack.any { it is SignInKey } }
        await { !container.account.working.value }
        signIn("b")
        await { stack.any { it is InviteKey } }
        assertEquals(TOKEN, invites().single().token)
        assertTrue(stack.none { it is SignInKey })
    }

    @Test
    fun notYou_thenBackingOutOfSignIn_doesNotReopenTheInviteLater() {
        signIn("a")
        openWithInviteLink()
        awaitText(en.respondAnswerAs("Ada"))
        compose.onNodeWithTag(AnswerTags.SWITCH).performClick()
        await { stack.any { it is SignInKey } }
        await { !container.account.working.value && container.historyUser.value == null }
        // The back button of the sign-in screen: it forgets the invite as it closes.
        (stack as MutableList<NavKey>).removeAll { it is SignInKey }
        compose.waitForIdle()
        signIn("b")
        compose.waitForIdle()
        assertTrue(stack.none { it is InviteKey })
    }

    @Test
    fun notYou_survivesARecreationWhileTheSignOutIsInFlight() {
        signIn("a")
        routes.always(Routes.SIGN_OUT, Routes.json(200, "{}").newBuilder().headersDelay(1, java.util.concurrent.TimeUnit.SECONDS).build())
        val uri = MutableStateFlow<Uri?>(Uri.parse("https://okjudge.com/r/$TOKEN"))
        // A recreation: the saved values go to a new registry and the whole app is composed again.
        var saved: Map<String, List<Any?>>? = null
        var registry: androidx.compose.runtime.saveable.SaveableStateRegistry? = null
        var generation by androidx.compose.runtime.mutableIntStateOf(0)
        var alive by androidx.compose.runtime.mutableStateOf(true)
        compose.setContent {
            val current = androidx.compose.runtime.remember(generation) {
                androidx.compose.runtime.saveable.SaveableStateRegistry(saved) { true }.also { registry = it }
            }
            androidx.compose.runtime.CompositionLocalProvider(androidx.compose.runtime.saveable.LocalSaveableStateRegistry provides current) {
                if (alive) JudgeRoot(container, uri, onLinkHandled = { uri.value = null }, stackProbe = { stack = it })
            }
        }
        await { stack.any { it is InviteKey } }
        awaitText(en.respondAnswerAs("Ada"))
        compose.onNodeWithTag(AnswerTags.SWITCH).performClick()
        saved = registry!!.performSave()
        alive = false
        compose.waitForIdle()
        generation++
        alive = true
        compose.waitForIdle()
        await { stack.none { it is InviteKey } && stack.any { it is SignInKey } }
        await { !container.account.working.value && container.historyUser.value == null }
        routes.always(Routes.SIGN_OUT, Routes.json(200, "{}"))
        signIn("b")
        await { stack.any { it is InviteKey } }
        assertEquals(TOKEN, invites().single().token)
    }
}
