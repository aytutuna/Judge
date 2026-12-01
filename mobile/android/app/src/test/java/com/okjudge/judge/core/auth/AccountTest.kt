package com.okjudge.judge.core.auth

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import com.okjudge.judge.core.api.JudgeApi
import com.okjudge.judge.core.api.TokenStore
import com.okjudge.judge.core.display.UiError
import com.okjudge.judge.core.auth.Routes.Companion.APPLE_EXCHANGE
import com.okjudge.judge.core.auth.Routes.Companion.CONFIG
import com.okjudge.judge.core.auth.Routes.Companion.DELETE_ME
import com.okjudge.judge.core.auth.Routes.Companion.GOOGLE
import com.okjudge.judge.core.auth.Routes.Companion.LOOKUP
import com.okjudge.judge.core.auth.Routes.Companion.ME
import com.okjudge.judge.core.auth.Routes.Companion.SEND_CODE
import com.okjudge.judge.core.auth.Routes.Companion.SIGN_OUT
import com.okjudge.judge.core.auth.Routes.Companion.VERIFY_CODE
import com.okjudge.judge.core.auth.Routes.Companion.json
import com.okjudge.judge.core.model.EmailMethod
import com.okjudge.judge.core.model.MeResponse
import com.okjudge.judge.core.model.WireJson
import com.okjudge.judge.i18n.AppLang
import com.okjudge.judge.ui.signin.SignInUiState
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.withTimeoutOrNull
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
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.util.concurrent.TimeUnit

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class AccountTest {
    private lateinit var server: MockWebServer
    private val routes = Routes()
    private val context: Context = ApplicationProvider.getApplicationContext()
    private val prefs by lazy { context.getSharedPreferences(KeystoreTokenStore.FILE, Context.MODE_PRIVATE) }
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
    private val google = FakeGoogle(GoogleIdResult.Token("google-id-token"))
    private val apple = FakeApple(AppleWebResult.Code("one-time-code"))

    @Before
    fun setUp() {
        prefs.edit().clear().commit()
        server = MockWebServer()
        server.dispatcher = routes
        server.start()
    }

    @After
    fun tearDown() {
        scope.cancel()
        server.close()
    }

    private fun store(): TokenStore = KeystoreTokenStore(prefs, FakeCipher())

    /** Wired as in AppContainer: JudgeApi's 401 hook ends the Account's session. */
    private fun account(
        tokens: TokenStore = store(),
        base: String = server.url("/").toString(),
        timeouts: JudgeApi.Timeouts = JudgeApi.Timeouts(),
        source: AppleWebSource = apple,
        pending: ApplePendingStore = ApplePendingStore.Memory(),
        clock: () -> Long = System::currentTimeMillis,
    ): Account {
        lateinit var account: Account
        val api = JudgeApi(base, OkHttpClient(), "Judge-Android/test (1)", tokens, onSignedOut = { account.onSessionExpired() }, timeouts = timeouts)
        account = Account(api, tokens, google, scope, io = Dispatchers.IO, apple = source, applePending = pending, clock = clock)
        runBlocking { account.state.first { it !is Account.State.Loading } }
        return account
    }

    private fun bodyOf(route: String, index: Int = 0) =
        Json.parseToJsonElement(routes.requestsTo(route)[index].body!!.utf8()).jsonObject

    private suspend fun Account.awaitMe(): MeResponse =
        withTimeout(10_000) { (state.first { (it as? Account.State.SignedIn)?.me != null } as Account.State.SignedIn).me!! }

    private suspend fun Account.nextNotice(): Account.Notice? = withTimeoutOrNull(5_000) { notices.first() }

    // --- config gating ---

    @Test
    fun config_showsOnlyTheProvidersTheServerOffers() = runBlocking {
        routes.on(CONFIG, Routes.config(google = true, emailCode = false, apple = true))
        val account = account()
        account.loadProviders()
        val ready = withTimeout(10_000) { account.providers.first { it is Account.Providers.Ready } } as Account.Providers.Ready
        assertTrue(ready.config.signIn.apple)
        val ui = SignInUiState(providers = ready)
        assertTrue(ui.showApple)
        assertTrue(ui.showGoogle)
        assertFalse(ui.showEmail)
        assertFalse(ui.noneAvailable)

        val emailOnly = SignInUiState(providers = Account.Providers.Ready(WireJson.json.decodeFromString(
            com.okjudge.judge.core.model.ServerConfig.serializer(),
            """{"signIn":{"apple":true,"appleWeb":true,"google":false,"email":true,"emailCode":true,"dev":false},"premiumEnabled":false}""",
        )))
        assertFalse(emailOnly.showGoogle)
        assertTrue(emailOnly.showEmail)

        // Apple alone is enough, and a server that does not offer it hides the button.
        val appleOnly = SignInUiState(providers = Account.Providers.Ready(
            com.okjudge.judge.core.model.ServerConfig(com.okjudge.judge.core.model.SignInProviders(appleWeb = true)),
        ))
        assertTrue(appleOnly.showApple)
        assertFalse(appleOnly.noneAvailable)
        val noApple = SignInUiState(providers = Account.Providers.Ready(
            com.okjudge.judge.core.model.ServerConfig(com.okjudge.judge.core.model.SignInProviders(google = true)),
        ))
        assertFalse(noApple.showApple)
        // A server that has the website's Apple but not the Android hand-off routes says apple without appleWeb.
        val olderServer = WireJson.json.decodeFromString(
            com.okjudge.judge.core.model.ServerConfig.serializer(),
            """{"signIn":{"apple":true,"google":false,"email":true,"emailCode":true,"dev":false},"premiumEnabled":false}""",
        )
        assertFalse(SignInUiState(providers = Account.Providers.Ready(olderServer)).showApple)
        val appleNoOthers = com.okjudge.judge.core.model.ServerConfig(com.okjudge.judge.core.model.SignInProviders(apple = true))
        assertFalse(appleNoOthers.signInOffered)
        val none = SignInUiState(providers = Account.Providers.Ready(com.okjudge.judge.core.model.ServerConfig()))
        assertTrue(none.noneAvailable)
        assertFalse(SignInUiState(providers = Account.Providers.Loading).noneAvailable)
    }

    @Test
    fun config_failure_isFailed_andALaterSuccessRecovers() = runBlocking {
        routes.on(CONFIG, json(503, """{"error":"down","code":"unavailable"}"""))
        routes.on(CONFIG, Routes.config(google = false, emailCode = true))
        val account = account()
        account.loadProviders()
        withTimeout(10_000) { account.providers.first { it is Account.Providers.Failed } }
        account.loadProviders(force = true)
        val ready = withTimeout(10_000) { account.providers.first { it is Account.Providers.Ready } } as Account.Providers.Ready
        assertTrue(ready.config.signIn.emailCode)
    }

    // --- Google ---

    @Test
    fun google_exchangesTheIdToken_andPersistsTheSession() = runBlocking {
        routes.on(GOOGLE, Routes.grant("session-g"))
        routes.always(ME, Routes.me(credits = 2))
        val account = account()
        assertFalse(account.isSignedIn)

        assertEquals(SignInResult.Success, account.signInWithGoogle(context))
        assertEquals(1, google.calls)
        val body = bodyOf(GOOGLE)
        assertEquals("google", body["provider"]!!.jsonPrimitive.content)
        assertEquals("google-id-token", body["idToken"]!!.jsonObject["token"]!!.jsonPrimitive.content)
        assertNull(routes.requestsTo(GOOGLE)[0].headers["Authorization"])

        assertTrue(account.isSignedIn)
        assertEquals("ada@example.com", account.awaitMe().user!!.email)
        assertEquals("Bearer session-g", routes.requestsTo(ME).last().headers["Authorization"])

        // Persisted encrypted, and a fresh store (next launch) reads it back.
        assertEquals("sealed:" + "session-g".reversed(), prefs.getString(KeystoreTokenStore.KEY, null))
        assertEquals("session-g", store().get())
        assertTrue(account(store()).isSignedIn)
        assertEquals("the account /me named, for the next launch", "u1", store().user())
    }

    // --- Apple (web sign-in in the browser) ---

    @Test
    fun apple_tradesTheCodeWithTheVerifierThatMadeTheChallenge_andPersistsTheSession() = runBlocking {
        routes.on(APPLE_EXCHANGE, Routes.grant("session-a"))
        routes.always(ME, Routes.me(credits = 1))
        val account = account()

        assertEquals(SignInResult.Success, account.signInWithApple(context))
        assertEquals(1, apple.calls)
        val start = android.net.Uri.parse(apple.startUrl)
        assertEquals("/api/v1/auth/apple/android/start", start.path)
        val body = bodyOf(APPLE_EXCHANGE)
        assertEquals("one-time-code", body["code"]!!.jsonPrimitive.content)
        val verifier = body["verifier"]!!.jsonPrimitive.content
        assertEquals(Pkce.challenge(verifier), apple.challenge)
        assertTrue(verifier.length >= 43)
        assertNull(routes.requestsTo(APPLE_EXCHANGE)[0].headers["Authorization"])

        assertTrue(account.isSignedIn)
        assertEquals("session-a", store().get())
        assertEquals("ada@example.com", account.grantEmail)
    }

    @Test
    fun apple_makesAFreshVerifierEachTime() = runBlocking {
        routes.on(APPLE_EXCHANGE, json(400, "{}"))
        routes.on(APPLE_EXCHANGE, json(400, "{}"))
        val account = account()
        account.signInWithApple(context)
        account.signInWithApple(context)
        val verifiers = (0..1).map { bodyOf(APPLE_EXCHANGE, it)["verifier"]!!.jsonPrimitive.content }
        assertTrue(verifiers[0] != verifiers[1])
    }

    @Test
    fun apple_closedTab_sendsNothing() = runBlocking {
        apple.result = AppleWebResult.Cancelled
        val account = account()
        assertEquals(SignInResult.Cancelled, account.signInWithApple(context))
        assertTrue(routes.requestsTo(APPLE_EXCHANGE).isEmpty())
        assertFalse(account.isSignedIn)
    }

    @Test
    fun apple_failuresReuseTheSignInErrors() = runBlocking {
        val account = account()
        apple.result = AppleWebResult.Unavailable
        assertEquals(SignInResult.Error(SignInError.PROVIDER_UNAVAILABLE), account.signInWithApple(context))
        apple.result = AppleWebResult.RateLimited
        assertEquals(SignInResult.Error(SignInError.RATE_LIMITED), account.signInWithApple(context))
        apple.result = AppleWebResult.Failed
        assertEquals(SignInResult.Error(SignInError.FAILED), account.signInWithApple(context))

        apple.result = AppleWebResult.Code("used")
        routes.on(APPLE_EXCHANGE, json(400, """{"error":"no","code":"invalid"}"""))
        assertEquals(SignInResult.Error(SignInError.FAILED), account.signInWithApple(context))
        assertNull(store().get())
        assertFalse(account.isSignedIn)
    }

    /** A sign-in left waiting on the browser for good, as when the process is killed meanwhile. */
    private class Stuck : AppleWebSource {
        var startUrl: String? = null
        override suspend fun run(host: Context, startUrl: String): AppleWebResult {
            this.startUrl = startUrl
            kotlinx.coroutines.awaitCancellation()
        }
    }

    private val returnLink = android.net.Uri.parse("https://okjudge.com/api/v1/auth/apple/android/return?code=late-code")

    @Test
    fun apple_aRebuiltProcessTradesTheReturnCodeWithTheKeptVerifier_once() = runBlocking {
        routes.on(APPLE_EXCHANGE, Routes.grant("session-late"))
        routes.always(ME, Routes.me(credits = 1))
        val pending = ApplePendingStore.Memory()
        val stuck = Stuck()
        account(source = stuck, pending = pending).also { old -> scope.launch { old.signInWithApple(context) } }
        val challenge = android.net.Uri.parse(stuck.startUrl).getQueryParameter("challenge")

        val reborn = account(pending = pending)
        reborn.resumeApple(returnLink)
        reborn.awaitMe()
        assertEquals("session-late", store().get())
        kotlinx.coroutines.withTimeout(5_000) { reborn.appleResumed.first { it } }
        val body = bodyOf(APPLE_EXCHANGE)
        assertEquals("late-code", body["code"]!!.jsonPrimitive.content)
        assertEquals(challenge, Pkce.challenge(body["verifier"]!!.jsonPrimitive.content))

        reborn.resumeApple(returnLink)
        assertEquals(1, routes.requestsTo(APPLE_EXCHANGE).size)
    }

    @Test
    fun apple_aLateReturnDoesNotReplaceAnAccountSignedInSince() = runBlocking {
        routes.on(APPLE_EXCHANGE, Routes.grant("session-late"))
        routes.always(ME, Routes.me(credits = 1))
        val pending = ApplePendingStore.Memory()
        val stuck = Stuck()
        account(source = stuck, pending = pending).also { old -> scope.launch { old.signInWithApple(context) } }
        store().set("session-email")

        val reborn = account(pending = pending)
        assertTrue(reborn.isSignedIn)
        reborn.resumeApple(returnLink)
        assertTrue(routes.requestsTo(APPLE_EXCHANGE).isEmpty())
        assertEquals("session-email", store().get())
        assertFalse(reborn.appleResumed.value)
        reborn.resumeApple(returnLink)
        assertTrue("the kept verifier is gone after one try", routes.requestsTo(APPLE_EXCHANGE).isEmpty())
    }

    @Test
    fun apple_signOutAndDeletionForgetAKeptVerifier() = runBlocking {
        val pending = ApplePendingStore.Memory()
        val stuck = Stuck()
        account(source = stuck, pending = pending).also { old -> scope.launch { old.signInWithApple(context) } }
        account(pending = pending).signOut()
        account(pending = pending).resumeApple(returnLink)
        assertTrue(routes.requestsTo(APPLE_EXCHANGE).isEmpty())
    }

    @Test
    fun apple_aKeptVerifierExpiresAndIsNotKeptAfterAnEndedSignIn() = runBlocking {
        var now = 1_000_000L
        val pending = ApplePendingStore.Memory()
        val stuck = Stuck()
        account(source = stuck, pending = pending, clock = { now }).also { old -> scope.launch { old.signInWithApple(context) } }
        now += ApplePendingStore.TTL_MS + 1
        account(pending = pending, clock = { now }).resumeApple(returnLink)

        apple.result = AppleWebResult.Cancelled
        account(pending = pending, clock = { now }).also { it.signInWithApple(context); it.resumeApple(returnLink) }
        assertTrue(routes.requestsTo(APPLE_EXCHANGE).isEmpty())
    }

    @Test
    fun google_cancelled_sendsNothing() = runBlocking {
        google.result = GoogleIdResult.Cancelled
        val account = account()
        assertEquals(SignInResult.Cancelled, account.signInWithGoogle(context))
        assertTrue(routes.requests.isEmpty())
        assertFalse(account.isSignedIn)
    }

    @Test
    fun google_unavailableOnTheDevice_orRejectedByTheServer() = runBlocking {
        google.result = GoogleIdResult.Unavailable
        val account = account()
        assertEquals(SignInResult.Error(SignInError.PROVIDER_UNAVAILABLE), account.signInWithGoogle(context))

        google.result = GoogleIdResult.Token("bad")
        routes.on(GOOGLE, json(401, """{"message":"Invalid token","code":"INVALID_TOKEN"}"""))
        assertEquals(SignInResult.Error(SignInError.FAILED), account.signInWithGoogle(context))
        assertNull(store().get())
        assertFalse(account.isSignedIn)
    }

    // --- email code ---

    @Test
    fun emailCode_happyPath() = runBlocking {
        routes.on(SEND_CODE, json(200, """{"success":true}"""))
        routes.on(VERIFY_CODE, Routes.grant("session-e", "coder@example.com"))
        routes.always(ME, Routes.me("coder@example.com"))
        val account = account()

        assertNull(account.sendCode("  coder@example.com ", AppLang.TR))
        val send = routes.requestsTo(SEND_CODE).single()
        assertEquals("tr", send.url.queryParameter("lang"))
        assertEquals("coder@example.com", bodyOf(SEND_CODE)["email"]!!.jsonPrimitive.content)
        assertEquals("sign-in", bodyOf(SEND_CODE)["type"]!!.jsonPrimitive.content)

        assertEquals(SignInResult.Success, account.verifyCode("coder@example.com", "482913"))
        assertEquals("482913", bodyOf(VERIFY_CODE)["otp"]!!.jsonPrimitive.content)
        assertEquals("coder@example.com", bodyOf(VERIFY_CODE)["email"]!!.jsonPrimitive.content)
        assertEquals("session-e", store().get())
        assertEquals("coder@example.com", account.awaitMe().user!!.email)
    }

    @Test
    fun emailCode_wrongCode_isInvalid_andNothingIsStored() = runBlocking {
        routes.on(VERIFY_CODE, json(400, """{"message":"Invalid OTP","code":"INVALID_OTP"}"""))
        val account = account()
        assertEquals(SignInResult.Error(SignInError.CODE_INVALID), account.verifyCode("a@example.com", "000000"))
        assertNull(store().get())
        assertFalse(account.isSignedIn)
    }

    @Test
    fun emailCode_expiredAndTooManyAttempts() = runBlocking {
        routes.on(VERIFY_CODE, json(400, """{"message":"OTP expired","code":"OTP_EXPIRED"}"""))
        routes.on(VERIFY_CODE, json(403, """{"message":"Too many attempts","code":"TOO_MANY_ATTEMPTS"}"""))
        val account = account()
        assertEquals(SignInResult.Error(SignInError.CODE_EXPIRED), account.verifyCode("a@example.com", "111111"))
        assertEquals(SignInResult.Error(SignInError.CODE_TOO_MANY), account.verifyCode("a@example.com", "111111"))
        assertNull(store().get())
    }

    @Test
    fun emailCode_rateLimited_onSendAndOnVerify() = runBlocking {
        routes.on(SEND_CODE, json(429, """{"message":"Too many requests. Please try again later."}"""))
        routes.on(VERIFY_CODE, json(429, """{"message":"Too many requests. Please try again later."}"""))
        val account = account()
        assertEquals(SignInError.RATE_LIMITED, account.sendCode("a@example.com", AppLang.EN))
        assertEquals(SignInResult.Error(SignInError.RATE_LIMITED), account.verifyCode("a@example.com", "123456"))
    }

    @Test
    fun emailCode_offOnTheServer_orABadAddress() = runBlocking {
        routes.on(SEND_CODE, json(404, ""))
        routes.on(SEND_CODE, json(400, """{"message":"Invalid email","code":"INVALID_EMAIL"}"""))
        val account = account()
        assertEquals(SignInError.UNAVAILABLE, account.sendCode("a@example.com", AppLang.EN))
        assertEquals(SignInError.INVALID_EMAIL, account.sendCode("a@b", AppLang.EN))
        assertFalse(Account.looksLikeEmail("a@b"))
        assertTrue(Account.looksLikeEmail(" coder@example.com "))
    }

    @Test
    fun lookup_picksTheScreenAndFallsBackToThePassword() = runBlocking {
        routes.on(LOOKUP, json(200, """{"method":"new"}"""))
        routes.on(LOOKUP, json(200, """{"method":"code"}"""))
        routes.on(LOOKUP, json(404, """{"code":"not_found"}"""))
        routes.on(LOOKUP, json(429, """{"code":"rate_limited"}"""))
        routes.on(LOOKUP, json(200, """{"method":"password"}"""))
        val account = account()
        assertEquals(EmailMethod.NEW, account.emailMethod(" a@example.com "))
        assertEquals("a@example.com", bodyOf(LOOKUP)["email"]!!.jsonPrimitive.content)
        assertEquals(EmailMethod.CODE, account.emailMethod("a@example.com"))
        assertEquals(EmailMethod.CODE, account.emailMethod("a@example.com"))
        assertEquals(EmailMethod.PASSWORD, account.emailMethod("a@example.com"))
        assertEquals(EmailMethod.PASSWORD, account.emailMethod("a@example.com"))
    }

    // --- /me ---

    @Test
    fun me_parsesTheAccountAndEntitlement() = runBlocking {
        routes.on(
            ME,
            json(
                200,
                """{"user":{"id":"u9","email":"sub@example.com","name":"","image":null},
                   "entitlement":{"canUsePremium":true,"blockedReason":null,"credits":0,
                   "subscription":{"source":"play_store","productId":"monthly","periodStart":"2026-10-01T00:00:00.000Z",
                   "periodEnd":"2026-11-01T00:00:00.000Z","willRenew":true,"used":12,"cap":100},"resetsAt":null}}""",
            ),
        )
        val tokens = store().apply { set("session-m") }
        val account = account(tokens)
        account.refresh()
        val me = (account.state.value as Account.State.SignedIn).me!!
        assertEquals("u9", me.user!!.id)
        assertEquals("sub@example.com", me.user.email)
        val e = me.entitlement!!
        assertTrue(e.canUsePremium)
        assertTrue("a subscription makes the plan Premium", e.isPremium)
        assertEquals(12, e.subscription!!.used)
        assertEquals(100, e.subscription.cap)
        assertTrue(e.subscription.willRenew)
        assertEquals("2026-11-01T00:00:00.000Z", e.subscription.periodEnd)
        assertEquals("Bearer session-m", routes.requestsTo(ME).single().headers["Authorization"])
    }

    @Test
    fun password_configAndMeParseLeniently() = runBlocking {
        val absent = WireJson.json.decodeFromString(
            com.okjudge.judge.core.model.ServerConfig.serializer(),
            """{"signIn":{"google":true,"emailCode":true}}""",
        )
        assertFalse("an older server has no passwords", absent.passwordSignIn)
        val on = WireJson.json.decodeFromString(
            com.okjudge.judge.core.model.ServerConfig.serializer(),
            """{"signIn":{"emailCode":true,"password":true}}""",
        )
        assertTrue(on.passwordSignIn)
        val noCode = WireJson.json.decodeFromString(
            com.okjudge.judge.core.model.ServerConfig.serializer(),
            """{"signIn":{"emailCode":false,"password":true}}""",
        )
        assertFalse("a password needs the code", noCode.passwordSignIn)

        routes.on(ME, json(200, """{"user":{"id":"u1","email":"a@example.com","name":"","image":null},"entitlement":null,"hasPassword":true}"""))
        routes.on(ME, json(200, """{"user":{"id":"u1","email":"a@example.com","name":"","image":null},"entitlement":null}"""))
        val account = account(store().apply { set("session-p") })
        account.refresh()
        assertEquals(true, (account.state.value as Account.State.SignedIn).me!!.hasPassword)
        account.refresh()
        assertNull("older servers send none", (account.state.value as Account.State.SignedIn).me!!.hasPassword)
    }

    @Test
    fun setPassword_sendsTheBearer_andMarksTheAccount() = runBlocking {
        routes.on(ME, json(200, """{"user":{"id":"u1","email":"a@example.com","name":"","image":null},"entitlement":null,"hasPassword":false}"""))
        routes.on(Routes.SET_PASSWORD, json(200, """{"ok":true}"""))
        val account = account(store().apply { set("session-p") })
        account.refresh()
        assertNull(account.setPassword("made-up-pass", "old-made-up", AppLang.TR))
        val request = routes.requestsTo(Routes.SET_PASSWORD).single()
        assertEquals("Bearer session-p", request.headers["Authorization"])
        val body = Json.parseToJsonElement(request.body!!.utf8()).jsonObject
        assertEquals("made-up-pass", body["password"]!!.jsonPrimitive.content)
        assertEquals("old-made-up", body["current"]!!.jsonPrimitive.content)
        assertEquals("tr", request.url.queryParameter("lang"))
        assertEquals(true, (account.state.value as Account.State.SignedIn).me!!.hasPassword)
    }

    @Test
    fun setPassword_mapsTheServerCodes() = runBlocking {
        val account = account(store().apply { set("session-p") })
        suspend fun answer(status: Int, code: String): SignInError? {
            routes.on(Routes.SET_PASSWORD, json(status, """{"code":"$code"}"""))
            return account.setPassword("made-up-pass", null, AppLang.EN)
        }
        assertEquals(SignInError.PASSWORD_SHORT, answer(400, "too_short"))
        assertEquals(SignInError.PASSWORD_SHORT, answer(400, "too_long"))
        assertEquals(SignInError.CURRENT_PASSWORD_REQUIRED, answer(403, "password_required"))
        assertEquals(SignInError.CURRENT_PASSWORD_WRONG, answer(403, "password_wrong"))
        assertEquals(SignInError.RATE_LIMITED, answer(429, "rate_limited"))
        assertEquals(SignInError.UNAVAILABLE, answer(503, "unavailable"))
        assertEquals(SignInError.PASSWORD_SAVE_FAILED, answer(400, "invalid"))
        assertEquals(SignInError.PASSWORD_NOT_TAKEN, answer(403, "invalid"))
    }

    @Test
    fun passwordSignInError_mapsTheStatus() {
        fun api(status: Int) = UiError.Api(code = null, status = status)
        assertEquals(SignInError.PASSWORD_WRONG, Account.passwordSignInError(api(401)))
        assertEquals(SignInError.UNAVAILABLE, Account.passwordSignInError(api(404)))
        assertEquals(SignInError.RATE_LIMITED, Account.passwordSignInError(api(429)))
        assertEquals(SignInError.FAILED, Account.passwordSignInError(api(400)))
    }

    @Test
    fun me_failure_keepsTheSession_andFlagsTheLoad() = runBlocking {
        routes.on(ME, json(503, """{"error":"Your account is unavailable right now.","code":"unavailable"}"""))
        val tokens = store().apply { set("session-m") }
        val account = account(tokens)
        account.refresh()
        assertEquals(Account.State.SignedIn(me = null, loadFailed = true), account.state.value)
        assertEquals("session-m", tokens.get())
    }

    @Test
    fun me_withoutAUser_endsAStaleSession() = runBlocking {
        routes.on(ME, Routes.signedOutMe)
        val tokens = store().apply { set("stale") }
        val account = account(tokens)
        account.refresh()
        assertEquals(Account.State.SignedOut, account.state.value)
        assertNull(tokens.get())
        assertNull(prefs.getString(KeystoreTokenStore.KEY, null))
        assertEquals(Account.Notice.SESSION_EXPIRED, account.nextNotice())
    }

    @Test
    fun signedOut_refresh_makesNoRequest() = runBlocking {
        account().refresh()
        assertTrue(routes.requests.isEmpty())
    }

    // --- sign-out ---

    @Test
    fun signOut_tellsTheServer_withTheBearer_thenClears() = runBlocking {
        routes.on(SIGN_OUT, json(200, """{"success":true}"""))
        val tokens = store().apply { set("session-o") }
        val account = account(tokens)
        account.signOut()
        assertEquals("Bearer session-o", routes.requestsTo(SIGN_OUT).single().headers["Authorization"])
        assertEquals(Account.State.SignedOut, account.state.value)
        assertNull(tokens.get())
        assertNull(store().get())
        assertEquals(Account.Notice.SIGNED_OUT, account.nextNotice())
    }

    @Test
    fun aLateSignOut_leavesASessionThatBeganDuringTheCallAlone() = runBlocking {
        routes.on(SIGN_OUT, json(200, """{"success":true}""").newBuilder().headersDelay(400, java.util.concurrent.TimeUnit.MILLISECONDS).build())
        val tokens = store().apply { set("session-old") }
        val account = account(tokens)
        var left = 0
        var ended = 0
        account.onLeaving = { left++ }
        account.onEndedByUser = { ended++ }
        val out = scope.launch { account.signOut() }
        while (routes.requestsTo(SIGN_OUT).isEmpty()) delay(10)
        tokens.set("session-new")
        out.join()
        assertEquals("session-new", tokens.get())
        assertEquals(0, left)
        assertEquals(0, ended)
        assertFalse(account.working.value)
    }

    @Test
    fun aSignOutThatOutlivesAnExpiry_stillEndsTheAccount() = runBlocking {
        routes.on(SIGN_OUT, json(200, """{"success":true}""").newBuilder().headersDelay(400, java.util.concurrent.TimeUnit.MILLISECONDS).build())
        val tokens = store().apply { set("session-old") }
        val account = account(tokens)
        var ended = 0
        account.onEndedByUser = { ended++ }
        val out = scope.launch { account.signOut() }
        while (routes.requestsTo(SIGN_OUT).isEmpty()) delay(10)
        tokens.clear()
        out.join()
        assertEquals(1, ended)
        assertEquals(Account.State.SignedOut, account.state.value)
    }

    @Test
    fun signOut_clearsTheToken_evenOnANetworkError() = runBlocking {
        routes.on(SIGN_OUT, Routes.dropped())
        val tokens = store().apply { set("session-o") }
        val account = account(tokens)
        account.signOut()
        assertNull(tokens.get())
        assertNull(store().get())
        assertEquals(Account.State.SignedOut, account.state.value)
        assertEquals(Account.Notice.SIGNED_OUT, account.nextNotice())
    }

    @Test
    fun signOut_clearsTheToken_whenTheServerIsUnreachable() = runBlocking {
        val tokens = store().apply { set("session-o") }
        val account = account(tokens, base = "http://127.0.0.1:1/")
        account.signOut()
        assertNull(tokens.get())
        assertEquals(Account.State.SignedOut, account.state.value)
    }

    // --- delete account ---

    @Test
    fun deleteAccount_confirmsWithTheServer_andClearsTheSession() = runBlocking {
        routes.on(DELETE_ME, json(200, """{"deleted":true}"""))
        val tokens = store().apply { set("session-d") }
        val account = account(tokens)

        assertTrue(account.deleteAccount())
        val req = routes.requestsTo(DELETE_ME).single()
        assertEquals("Bearer session-d", req.headers["Authorization"])
        assertEquals("delete", Json.parseToJsonElement(req.body!!.utf8()).jsonObject["confirm"]!!.jsonPrimitive.content)
        assertNull(tokens.get())
        assertEquals(Account.State.SignedOut, account.state.value)
        assertEquals(Account.Notice.DELETED, account.nextNotice())
    }

    @Test
    fun deleteAccount_sendsTheReauthHeader_andThePasswordWhenGiven() = runBlocking {
        routes.on(DELETE_ME, json(200, """{"deleted":true}"""))
        routes.on(DELETE_ME, json(200, """{"deleted":true}"""))
        val account = account(store().apply { set("session-d") })
        assertTrue(account.deleteAccount("made-up-pass"))
        val withPassword = routes.requestsTo(DELETE_ME).single()
        assertEquals("1", withPassword.headers["Judge-Reauth"])
        assertEquals("made-up-pass", Json.parseToJsonElement(withPassword.body!!.utf8()).jsonObject["password"]!!.jsonPrimitive.content)

        val second = account(store().apply { set("session-e") })
        assertTrue(second.deleteAccount())
        val without = routes.requestsTo(DELETE_ME).last()
        assertEquals("1", without.headers["Judge-Reauth"])
        assertNull(Json.parseToJsonElement(without.body!!.utf8()).jsonObject["password"])
    }

    @Test
    fun deleteAccount_refusalsThePersonCanFix_landInDeleteProblem() = runBlocking {
        val tokens = store().apply { set("session-d") }
        val account = account(tokens)
        suspend fun answer(status: Int, code: String): DeleteProblem? {
            routes.on(DELETE_ME, json(status, """{"error":"x","code":"$code"}"""))
            assertFalse(account.deleteAccount())
            return account.deleteProblem.value
        }
        assertEquals(DeleteProblem.REAUTH_REQUIRED, answer(403, "reauth_required"))
        assertEquals(DeleteProblem.PASSWORD_WRONG, answer(403, "password_wrong"))
        assertEquals(DeleteProblem.RATE_LIMITED, answer(429, "rate_limited"))
        assertEquals("the session stays", "session-d", tokens.get())
        assertFalse("not the generic failure", account.deleteFailed.value)
        assertNull("another failure clears it", answer(503, "unavailable"))
        assertTrue(account.deleteFailed.value)
        account.clearDeleteProblem()
        assertNull(account.deleteProblem.value)
    }

    @Test
    fun deleteAccount_afterAFreshSignIn_deletes() = runBlocking {
        routes.on(DELETE_ME, json(403, """{"error":"x","code":"reauth_required"}"""))
        routes.on(DELETE_ME, json(200, """{"deleted":true}"""))
        val account = account(store().apply { set("session-d") })
        assertFalse(account.deleteAccount())
        assertEquals(DeleteProblem.REAUTH_REQUIRED, account.deleteProblem.value)
        assertTrue(account.deleteAccount())
        assertNull(account.deleteProblem.value)
    }

    @Test
    fun aReauthRefusal_doesNotSurviveSigningOutAndIn() = runBlocking {
        routes.on(DELETE_ME, json(403, """{"error":"x","code":"reauth_required"}"""))
        routes.on(SIGN_OUT, json(200, """{"success":true}"""))
        routes.on(VERIFY_CODE, Routes.grant("fresh"))
        routes.on(ME, Routes.me())
        val account = account(store().apply { set("old") })
        assertFalse(account.deleteAccount())
        assertEquals(DeleteProblem.REAUTH_REQUIRED, account.deleteProblem.value)
        account.signOut()
        assertNull("gone with the session", account.deleteProblem.value)

        account.verifyCode("ada@example.com", "123456")
        routes.on(DELETE_ME, json(200, """{"deleted":true}"""))
        assertTrue("after a fresh sign-in the delete goes through", account.deleteAccount())
        assertNull(account.deleteProblem.value)
    }

    @Test
    fun aFailedDelete_isForgottenWhenTheSessionExpires() = runBlocking {
        routes.on(DELETE_ME, json(503, """{"error":"x","code":"unavailable"}"""))
        routes.on(DELETE_ME, json(401, """{"error":"x","code":"signin_required"}"""))
        val account = account(store().apply { set("s") })
        assertFalse(account.deleteAccount())
        assertTrue(account.deleteFailed.value)
        assertFalse(account.deleteAccount())
        assertFalse(account.deleteFailed.value)
    }

    @Test
    fun deleteAccount_failure_keepsTheSession() = runBlocking {
        routes.on(DELETE_ME, json(503, """{"error":"Deleting the account failed. Try again.","code":"unavailable"}"""))
        val tokens = store().apply { set("session-d") }
        val account = account(tokens)
        assertFalse(account.deleteAccount())
        assertEquals("session-d", tokens.get())
        assertTrue(account.isSignedIn)
        assertEquals(Account.Notice.DELETE_FAILED, account.nextNotice())
    }

    @Test
    fun deleteAccount_timedOut_butTheServerFinished_countsAsDeleted() = runBlocking {
        routes.on(DELETE_ME, json(200, """{"deleted":true}""").newBuilder().headersDelay(3, TimeUnit.SECONDS).build())
        routes.on(ME, Routes.signedOutMe)
        val tokens = store().apply { set("session-d") }
        val account = account(tokens, timeouts = JudgeApi.Timeouts(deleteSec = 1))
        assertTrue(account.deleteAccount())
        assertNull(tokens.get())
        assertEquals(Account.Notice.DELETED, account.nextNotice())
        assertFalse(account.working.value)
    }

    @Test
    fun deleteAccount_timedOut_andTheAccountStillThere_failed() = runBlocking {
        routes.on(DELETE_ME, json(200, """{"deleted":true}""").newBuilder().headersDelay(3, TimeUnit.SECONDS).build())
        routes.on(ME, Routes.me())
        val tokens = store().apply { set("session-d") }
        val account = account(tokens, timeouts = JudgeApi.Timeouts(deleteSec = 1))
        assertFalse(account.deleteAccount())
        assertEquals("session-d", tokens.get())
        assertEquals(Account.Notice.DELETE_FAILED, account.nextNotice())
    }

    @Test
    fun aSecondDelete_whileOneIsInFlight_isIgnored() = runBlocking {
        routes.on(DELETE_ME, json(200, """{"deleted":true}""").newBuilder().headersDelay(1, TimeUnit.SECONDS).build())
        val tokens = store().apply { set("session-d") }
        val account = account(tokens)
        val first = async(Dispatchers.IO) { account.deleteAccount() }
        withTimeout(5_000) { account.working.first { it } }
        assertFalse(account.deleteAccount())
        assertTrue(first.await())
        assertEquals(1, routes.requestsTo(DELETE_ME).size)
    }

    @Test
    fun aStaleMeAnswer_doesNotTouchANewerSession() = runBlocking {
        routes.on(ME, Routes.signedOutMe.newBuilder().headersDelay(1, TimeUnit.SECONDS).build())
        val tokens = store().apply { set("old") }
        val account = account(tokens)
        val refresh = async(Dispatchers.IO) { account.refresh() }
        withTimeout(5_000) { while (routes.requestsTo(ME).isEmpty()) kotlinx.coroutines.delay(10) }
        tokens.set("new")
        refresh.await()
        assertEquals("new", tokens.get())
        assertTrue(account.isSignedIn)
    }

    // --- restore sync ---

    @Test
    fun syncPurchases_showsTheBalanceTheServerAnswers() = runBlocking {
        routes.on(ME, Routes.me(credits = 0))
        routes.on(
            "POST /api/v1/me/purchases/sync",
            json(200, """{"synced":1,"entitlement":{"canUsePremium":true,"blockedReason":null,"credits":7,"subscription":null,"resetsAt":null}}"""),
        )
        val account = account(store().apply { set("session-s") })
        account.refresh()
        account.syncPurchases()
        assertEquals(7, (account.state.value as Account.State.SignedIn).me!!.entitlement!!.credits)
        assertEquals("Bearer session-s", routes.requestsTo("POST /api/v1/me/purchases/sync").single().headers["Authorization"])
    }

    @Test
    fun syncPurchases_notConfigured_isSilent() = runBlocking {
        routes.on(ME, Routes.me(credits = 3))
        routes.on("POST /api/v1/me/purchases/sync", json(503, """{"error":"x","code":"not_configured"}"""))
        val account = account(store().apply { set("session-s") })
        account.refresh()
        account.syncPurchases()
        val state = account.state.value as Account.State.SignedIn
        assertEquals(3, state.me!!.entitlement!!.credits)
        assertFalse(state.loadFailed)
        assertNull(account.nextNoticeQuick())
    }

    // --- 401 ---

    @Test
    fun signinRequired401_signsOut_andAnnouncesIt() = runBlocking {
        routes.on(DELETE_ME, json(401, """{"error":"Sign in first.","code":"signin_required"}"""))
        val tokens = store().apply { set("expired") }
        val account = account(tokens)
        assertFalse(account.deleteAccount())
        assertEquals(Account.State.SignedOut, account.state.value)
        assertNull(tokens.get())
        assertNull(store().get())
        assertEquals("only the expiry is announced", Account.Notice.SESSION_EXPIRED, account.nextNotice())
        assertNull(account.nextNoticeQuick())
    }

    private suspend fun Account.nextNoticeQuick(): Account.Notice? = withTimeoutOrNull(300) { notices.first() }
}
