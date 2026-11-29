package com.okjudge.judge.ui

import android.content.Context
import android.net.Uri
import android.os.Looper
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.navigation3.runtime.NavKey
import androidx.test.core.app.ApplicationProvider
import com.okjudge.judge.AppConfig
import com.okjudge.judge.AppContainer
import com.okjudge.judge.core.auth.ApplePendingStore
import com.okjudge.judge.core.auth.Routes
import com.okjudge.judge.core.auth.Routes.Companion.json
import com.okjudge.judge.core.auth.SignInMethod
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import mockwebserver3.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/** What the back stack keeps when the account is left: sign-out pops its screens, an expired session keeps them. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36], qualifiers = "en-rUS-w393dp-h852dp")
class AccountExitStackTest {
    @get:Rule
    val compose = createComposeRule()

    private lateinit var server: MockWebServer
    private val routes = Routes()
    private lateinit var container: AppContainer
    private var stack: List<NavKey> = emptyList()

    @Before
    fun setUp() {
        server = MockWebServer()
        server.dispatcher = routes
        server.start()
        routes.always(Routes.CONFIG, Routes.config(google = false, emailCode = true))
        routes.always(Routes.ME, me("a"))
        routes.always(Routes.SIGN_OUT, json(200, "{}"))
        routes.always("GET /api/v1/cases/abc", json(404, """{"error":"x","code":"not_found"}"""))
        val context: Context = ApplicationProvider.getApplicationContext()
        container = AppContainer(context, AppConfig(server.url("/").toString(), "https://okjudge.com", "", versionName = "test", versionCode = 1))
        container.start()
    }

    @After
    fun tearDown() = server.close()

    // The network answers on other threads and the app scope runs on the main looper, which has to be served by hand.
    private fun await(cond: () -> Boolean) {
        val end = System.currentTimeMillis() + 30_000
        while (!cond()) {
            check(System.currentTimeMillis() < end) { "timed out" }
            shadowOf(Looper.getMainLooper()).idle()
            compose.waitForIdle()
            Thread.sleep(10)
        }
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

    /** What the sign-in screen does by itself when its sign-in is done; here the sign-in goes through the API. */
    private fun closeSignInScreen() {
        await { stack.any { it is SignInKey } }
        (stack as MutableList<NavKey>).removeAll { it is SignInKey }
    }

    /** The app opened on a case link, as a push does. */
    private fun openWithCaseLink() {
        val link = MutableStateFlow<Uri?>(Uri.parse("https://okjudge.com/c/abc"))
        compose.setContent { JudgeRoot(container, link, onLinkHandled = { link.value = null }, stackProbe = { stack = it }) }
        await { stack.any { it is CaseKey } }
    }

    @Test
    fun signingOut_popsTheAccountScreens_andDoesNotBringThemBack() {
        signIn("a")
        openWithCaseLink()
        container.appScope.launch { container.account.signOut() }
        await { stack.none { it is CaseKey } }
        assertTrue(stack.first() is HomeKey)
        // The sign-out call must be finished, or it could end the next session.
        await { !container.account.working.value && container.historyUser.value == null }
        signIn("a")
        compose.waitForIdle()
        assertTrue(stack.none { it is CaseKey })
    }

    @Test
    fun anExpiredSession_popsTheScreens_andTheCaseLinkOpensAgainAfterSignIn() {
        signIn("a")
        openWithCaseLink()
        container.account.onSessionExpired()
        await { stack.none { it is CaseKey } }
        signIn("b")
        closeSignInScreen()
        await { stack.any { it is CaseKey } }
        assertEquals("abc", stack.filterIsInstance<CaseKey>().single().id)
    }

    @Test
    fun aSavedVerdict_isPoppedOnExpiry_andNeverShownToAnotherAccount() {
        signIn("a")
        openWithCaseLink()
        (stack as MutableList<NavKey>).add(VerdictKey("v1"))
        compose.waitForIdle()
        container.account.onSessionExpired()
        await { stack.none { it is VerdictKey } }
        signIn("b")
        closeSignInScreen()
        compose.waitForIdle()
        assertTrue(stack.none { it is VerdictKey })
    }

    @Test
    fun aSavedVerdict_comesBackForTheSameAccount() {
        signIn("a")
        openWithCaseLink()
        (stack as MutableList<NavKey>).apply { remove(single { it is CaseKey }); add(VerdictKey("v1")) }
        compose.waitForIdle()
        container.account.onSessionExpired()
        await { stack.none { it is VerdictKey } }
        signIn("a")
        closeSignInScreen()
        await { stack.any { it is VerdictKey } }
    }

    @Test
    fun aRebuiltProcessAppleSignIn_closesTheScreenAndRemembersTheMethod() {
        val link = MutableStateFlow<Uri?>(null)
        compose.setContent { JudgeRoot(container, link, stackProbe = { stack = it }) }
        await { stack.isNotEmpty() }
        (stack as MutableList<NavKey>).add(SignInKey(thenVerdict = false))
        await { stack.any { it is SignInKey } }
        routes.on(Routes.APPLE_EXCHANGE, Routes.grant("session-apple", "a@example.com"))
        ApplePendingStore.Prefs(
            ApplicationProvider.getApplicationContext<Context>().getSharedPreferences(ApplePendingStore.FILE, Context.MODE_PRIVATE),
        ).save("verifier", System.currentTimeMillis())
        container.account.resumeApple(Uri.parse("https://okjudge.com/api/v1/auth/apple/android/return?code=late"))
        await { stack.none { it is SignInKey } }
        assertEquals(SignInMethod.APPLE, container.lastSignIn.method)
    }
}
