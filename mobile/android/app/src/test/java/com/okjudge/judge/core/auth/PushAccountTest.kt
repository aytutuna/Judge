package com.okjudge.judge.core.auth

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import com.okjudge.judge.core.api.JudgeApi
import com.okjudge.judge.core.api.TokenStore
import com.okjudge.judge.core.auth.Routes.Companion.CONFIG
import com.okjudge.judge.core.auth.Routes.Companion.DELETE_ME
import com.okjudge.judge.core.auth.Routes.Companion.ME
import com.okjudge.judge.core.auth.Routes.Companion.SIGN_OUT
import com.okjudge.judge.core.auth.Routes.Companion.json
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import mockwebserver3.MockWebServer
import okhttp3.OkHttpClient
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class PushAccountTest {
    private lateinit var server: MockWebServer
    private val routes = Routes()
    private val context: Context = ApplicationProvider.getApplicationContext()
    private val prefs by lazy { context.getSharedPreferences(KeystoreTokenStore.FILE, Context.MODE_PRIVATE) }
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)

    private val seen = "POST /api/v1/me/push/seen"
    private val device = "DELETE /api/v1/me/push/device"
    private val put = "PUT /api/v1/me/push/device"

    @Before
    fun setUp() {
        prefs.edit().clear().commit()
        server = MockWebServer()
        server.dispatcher = routes
        server.start()
        routes.always(seen, json(200, "{}")).always(device, json(200, "{}")).always(put, json(200, "{}"))
    }

    @After
    fun tearDown() {
        scope.cancel()
        server.close()
    }

    private fun tokens(signedIn: Boolean): TokenStore = KeystoreTokenStore(prefs, FakeCipher()).apply { if (signedIn) set("session-1") }

    private fun api(tokens: TokenStore, deviceId: String? = "dev-1") =
        JudgeApi(server.url("/").toString(), OkHttpClient(), "ua", tokens, deviceId = deviceId)

    private fun account(tokens: TokenStore, deviceId: String? = "dev-1"): Account {
        val account = Account(api(tokens, deviceId), tokens, FakeGoogle(GoogleIdResult.Token("t")), scope, io = Dispatchers.IO, apple = FakeApple(AppleWebResult.Code("c")))
        runBlocking { account.state.first { it !is Account.State.Loading } }
        return account
    }

    private fun config(push: Boolean) = json(
        200,
        """{"signIn":{"google":true,"emailCode":true},"features":{"push":$push}}""",
    )

    private suspend fun Account.ready() {
        loadProviders()
        withTimeout(10_000) { providers.first { it is Account.Providers.Ready } }
    }

    @Test
    fun opening_marksSeen_onlyWhenSignedInAndPushIsOn() = runBlocking {
        routes.always(ME, Routes.me()).always(CONFIG, config(push = true))
        val account = account(tokens(signedIn = true))
        account.ready()
        account.pushSeen()
        assertEquals(1, routes.requestsTo(seen).size)
    }

    @Test
    fun opening_doesNothing_whenPushIsOff() = runBlocking {
        routes.always(ME, Routes.me()).always(CONFIG, config(push = false))
        val account = account(tokens(signedIn = true))
        account.ready()
        account.pushSeen()
        assertTrue(routes.requestsTo(seen).isEmpty())
    }

    @Test
    fun opening_doesNothing_whenSignedOut() = runBlocking {
        routes.always(CONFIG, config(push = true))
        val account = account(tokens(signedIn = false))
        account.ready()
        account.pushSeen()
        assertTrue(routes.requestsTo(seen).isEmpty())
    }

    @Test
    fun opening_doesNothing_whenTheConfigNeverLoaded() = runBlocking {
        routes.always(ME, Routes.me()).always(CONFIG, json(500, "{}"))
        val account = account(tokens(signedIn = true))
        account.ready2()
        account.pushSeen()
        assertTrue(routes.requestsTo(seen).isEmpty())
    }

    private suspend fun Account.ready2() {
        loadProviders()
        withTimeout(10_000) { providers.first { it is Account.Providers.Failed } }
    }

    @Test
    fun signOut_removesTheDeviceBeforeTheSession() = runBlocking {
        routes.always(ME, Routes.me()).always(CONFIG, config(push = true)).on(SIGN_OUT, json(200, """{"success":true}"""))
        val account = account(tokens(signedIn = true))
        account.ready()
        account.signOut()
        val order = routes.requests.map { "${it.method} ${it.url.encodedPath}" }.filter { it == device || it == SIGN_OUT }
        assertEquals(listOf(device, SIGN_OUT), order)
        val del = routes.requestsTo(device).single()
        assertEquals("dev-1", del.headers["Device-Id"])
        assertEquals("Bearer session-1", del.headers["Authorization"])
    }

    @Test
    fun signOut_stillEnds_whenTheDeviceCallFails() = runBlocking {
        routes.always(ME, Routes.me()).always(CONFIG, config(push = true))
        routes.on(device, json(500, "{}")).on(SIGN_OUT, json(200, """{"success":true}"""))
        val account = account(tokens(signedIn = true))
        account.ready()
        account.signOut()
        assertEquals(Account.State.SignedOut, account.state.value)
    }

    @Test
    fun deleteAccount_makesNoDeviceCall() = runBlocking {
        routes.always(ME, Routes.me()).always(CONFIG, config(push = true)).on(DELETE_ME, json(200, """{"success":true}"""))
        val account = account(tokens(signedIn = true))
        account.ready()
        assertTrue(account.deleteAccount())
        assertTrue(routes.requestsTo(device).isEmpty())
    }

    @Test
    fun signOut_makesNoDeviceCall_whenPushIsOff() = runBlocking {
        routes.always(ME, Routes.me()).always(CONFIG, config(push = false)).on(SIGN_OUT, json(200, """{"success":true}"""))
        val account = account(tokens(signedIn = true))
        account.ready()
        account.signOut()
        assertTrue(routes.requestsTo(device).isEmpty())
    }

    @Test
    fun signOut_makesNoDeviceCall_beforeTheConfigLoaded() = runBlocking {
        routes.on(SIGN_OUT, json(200, """{"success":true}"""))
        account(tokens(signedIn = true)).signOut()
        assertTrue(routes.requestsTo(device).isEmpty())
    }

    @Test
    fun noDeviceId_meansNoDeviceCall() = runBlocking {
        routes.always(ME, Routes.me()).always(CONFIG, config(push = true)).on(SIGN_OUT, json(200, """{"success":true}"""))
        val account = account(tokens(signedIn = true), deviceId = null)
        account.ready()
        account.signOut()
        assertTrue(routes.requestsTo(device).isEmpty())
    }

    @Test
    fun theJobAndTheTokenCalls() = runBlocking {
        val api = api(tokens(signedIn = true))
        val id = "0123456789abcdef0123456789abcdef"
        routes.on("GET /api/v1/me/jobs/$id", json(200, """{"verdictId":"v9","status":"done"}"""))
        val job = (api.pushJob(id) as com.okjudge.judge.core.api.ApiResult.Ok).value
        assertEquals("v9", job.verdictId)
        api.registerPushDevice("tok", "1.0", "en")
        val sent = routes.requestsTo(put).single()
        assertEquals("dev-1", sent.headers["Device-Id"])
        assertTrue(sent.body!!.utf8().contains("\"platform\":\"android\""))
    }
}
