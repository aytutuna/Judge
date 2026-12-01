package com.okjudge.judge.ui.friends

import androidx.lifecycle.viewModelScope
import com.okjudge.judge.core.api.JudgeApi
import com.okjudge.judge.core.auth.Routes
import com.okjudge.judge.core.display.UiError
import com.okjudge.judge.i18n.AppLang
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import okhttp3.OkHttpClient
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.util.concurrent.TimeUnit

@OptIn(ExperimentalCoroutinesApi::class)
class FriendsViewModelTest {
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

    private val joined = """{"profile":{"username":"ada","displayName":"Ada L","canChangeAt":null},
        "friends":[{"id":"f1","username":"sam","displayName":null,"since":"2026-11-30T10:00:00.000Z"}],
        "counts":{"incoming":1,"casesWaiting":1}}"""
    private val requests = """{"incoming":[{"id":"r1","username":"kim","displayName":null,"via":"code","createdAt":"2026-12-01T00:00:00.000Z","expiresAt":"2026-12-31T00:00:00.000Z"}],
        "outgoing":[{"id":"r2","username":"lee","displayName":"Lee","createdAt":"2026-12-01T00:00:00.000Z","expiresAt":"2026-12-31T00:00:00.000Z"}]}"""
    private val cases = """{"cases":[{"id":"d1","from":"sam","fromDisplayName":null,"sides":3,"expiresAt":"2026-12-05T00:00:00.000Z","createdAt":"2026-12-01T00:00:00.000Z"}]}"""

    private fun joinedPage() {
        routes.always("GET /api/v1/friends", Routes.json(200, joined))
        routes.always("GET /api/v1/friends/requests", Routes.json(200, requests))
        routes.always("GET /api/v1/friends/cases", Routes.json(200, cases))
    }

    @Test
    fun load_beforeJoining_readsOnlyTheProfile() = runBlocking {
        routes.on("GET /api/v1/friends", Routes.json(200, """{"profile":null,"friends":[],"counts":{"incoming":0,"casesWaiting":0}}"""))
        val vm = FriendsViewModel(api()) { AppLang.EN }
        vm.load()
        val s = vm.state.until { it.load == FriendsLoad.READY }
        assertFalse(s.joined)
        assertTrue(routes.requestsTo("GET /api/v1/friends/requests").isEmpty())
    }

    @Test
    fun load_whenJoined_readsRequestsAndCasesToo() = runBlocking {
        joinedPage()
        val vm = FriendsViewModel(api()) { AppLang.EN }
        vm.load()
        val s = vm.state.until { it.load == FriendsLoad.READY }
        assertTrue(s.joined)
        assertEquals("kim", s.requests.incoming.single().username)
        assertEquals("lee", s.requests.outgoing.single().username)
        assertEquals(3, s.cases.single().sides)
        assertEquals("sam", s.home!!.friends.single().username)
    }

    @Test
    fun load_anAccountWithoutADateOfBirthSeesTheGate() = runBlocking {
        routes.on("GET /api/v1/friends", Routes.json(403, """{"code":"age_unconfirmed","error":"Add your date of birth"}"""))
        val vm = FriendsViewModel(api()) { AppLang.EN }
        vm.load()
        assertEquals(FriendsLoad.NEED_DOB, vm.state.until { it.load != FriendsLoad.LOADING }.load)
    }

    @Test
    fun load_aHeldAccountIsToldItCannotUseFriends() = runBlocking {
        routes.on("GET /api/v1/friends", Routes.json(403, """{"code":"age_parent_pending","error":"Waiting"}"""))
        val vm = FriendsViewModel(api()) { AppLang.EN }
        vm.load()
        assertEquals(FriendsLoad.HELD, vm.state.until { it.load != FriendsLoad.LOADING }.load)
    }

    @Test
    fun load_aServerErrorOffersARetry() = runBlocking {
        routes.on("GET /api/v1/friends", Routes.json(503, """{"code":"unavailable","error":"Later"}"""))
        val vm = FriendsViewModel(api()) { AppLang.EN }
        vm.load()
        assertEquals(FriendsLoad.FAILED, vm.state.until { it.load != FriendsLoad.LOADING }.load)
    }

    @Test
    fun saveProfile_joinsWithTheUsernameAndReadsThePageAgain() = runBlocking {
        routes.on("GET /api/v1/friends", Routes.json(200, """{"profile":null,"friends":[],"counts":{}}"""))
        routes.on("PUT /api/v1/friends/profile", Routes.json(200, """{"profile":{"username":"ada","displayName":null}}"""))
        routes.on("GET /api/v1/friends", Routes.json(200, joined))
        routes.always("GET /api/v1/friends/requests", Routes.json(200, requests))
        routes.always("GET /api/v1/friends/cases", Routes.json(200, cases))
        val vm = FriendsViewModel(api()) { AppLang.EN }
        vm.load()
        vm.state.until { it.load == FriendsLoad.READY }
        vm.saveProfile("@Ada", "")
        val s = vm.state.until { it.profileSaved && it.joined }
        assertEquals(FriendNotice.Kind.SAVED, s.notice!!.kind)
        val sent = Json.parseToJsonElement(routes.requestsTo("PUT /api/v1/friends/profile").single().body!!.utf8()).jsonObject
        assertEquals("ada", sent["username"]!!.jsonPrimitive.content)
    }

    @Test
    fun saveProfile_aBadUsernameNeverLeavesThePhone() = runBlocking {
        routes.on("GET /api/v1/friends", Routes.json(200, """{"profile":null,"friends":[],"counts":{}}"""))
        val vm = FriendsViewModel(api()) { AppLang.EN }
        vm.load()
        vm.state.until { it.load == FriendsLoad.READY }
        vm.saveProfile("a1", "")
        vm.saveProfile("ada", "x".repeat(31))
        assertTrue(routes.requestsTo("PUT /api/v1/friends/profile").isEmpty())
    }

    @Test
    fun saveProfile_changingOnlyTheNameLeavesTheUsernameOut() = runBlocking {
        joinedPage()
        routes.on("PUT /api/v1/friends/profile", Routes.json(200, """{"profile":{"username":"ada","displayName":"New"}}"""))
        val vm = FriendsViewModel(api()) { AppLang.EN }
        vm.load()
        vm.state.until { it.joined }
        vm.saveProfile("ada", "New")
        vm.state.until { it.profileSaved }
        val sent = Json.parseToJsonElement(routes.requestsTo("PUT /api/v1/friends/profile").single().body!!.utf8()).jsonObject
        assertFalse("username" in sent)
        assertEquals("New", sent["displayName"]!!.jsonPrimitive.content)
    }

    @Test
    fun saveProfile_aTakenNameShowsTheServersAnswer() = runBlocking {
        routes.on("GET /api/v1/friends", Routes.json(200, """{"profile":null,"friends":[],"counts":{}}"""))
        routes.on("PUT /api/v1/friends/profile", Routes.json(409, """{"code":"username_taken","error":"Taken"}"""))
        val vm = FriendsViewModel(api()) { AppLang.EN }
        vm.load()
        vm.state.until { it.load == FriendsLoad.READY }
        vm.saveProfile("ada", "")
        val err = vm.state.until { it.profileError != null }.profileError as UiError.Api
        assertEquals("username_taken", err.code)
    }

    @Test
    fun checkUsername_asksOnlyForAShapeTheServerCouldTake() = runBlocking {
        routes.always("GET /api/v1/friends/username", Routes.json(200, """{"available":false}"""))
        val vm = FriendsViewModel(api()) { AppLang.EN }
        vm.checkUsername("no")
        assertTrue(routes.requestsTo("GET /api/v1/friends/username").isEmpty())
        vm.checkUsername("Ada")
        assertEquals("ada" to false, vm.state.until { it.available != null }.available)
    }

    @Test
    fun accept_announcesItAndReadsTheListsAgain() = runBlocking {
        joinedPage()
        routes.on("POST /api/v1/friends/requests/r1/accept", Routes.json(200, """{"friend":{"id":"f2","username":"kim","since":"2026-12-01T00:00:00.000Z"}}"""))
        val vm = FriendsViewModel(api()) { AppLang.EN }
        vm.load()
        vm.state.until { it.joined }
        vm.accept("r1")
        vm.state.until { it.notice?.kind == FriendNotice.Kind.ACCEPTED && !it.busy }
        withTimeout(5_000) { while (routes.requestsTo("GET /api/v1/friends").size < 2) delay(10) }
    }

    @Test
    fun accept_aVanishedRequestSaysSoAndRefreshes() = runBlocking {
        joinedPage()
        routes.on("POST /api/v1/friends/requests/r1/accept", Routes.json(404, """{"code":"not_found","error":"Gone"}"""))
        val vm = FriendsViewModel(api()) { AppLang.EN }
        vm.load()
        vm.state.until { it.joined }
        vm.accept("r1")
        val notice = vm.state.until { it.notice != null }.notice!!
        assertEquals(FriendNotice.Kind.ERROR, notice.kind)
        assertEquals(FriendCall.REQUEST_ACTION, notice.call)
        assertEquals("not_found", (notice.error as UiError.Api).code)
    }

    @Test
    fun openCase_handsTheInviteToTheShell() = runBlocking {
        joinedPage()
        routes.on("POST /api/v1/friends/cases/d1/open", Routes.json(200, """{"invite":"inv-77"}"""))
        val vm = FriendsViewModel(api()) { AppLang.EN }
        vm.load()
        vm.state.until { it.joined }
        vm.openCase("d1")
        assertEquals("inv-77", vm.state.until { it.opened != null }.opened)
        vm.clearOpened()
        assertNull(vm.state.value.opened)
    }

    @Test
    fun openCase_aClosedCaseIsAnErrorNotAnInvite() = runBlocking {
        joinedPage()
        routes.on("POST /api/v1/friends/cases/d1/open", Routes.json(410, """{"code":"case_expired","error":"Over"}"""))
        val vm = FriendsViewModel(api()) { AppLang.EN }
        vm.load()
        vm.state.until { it.joined }
        vm.openCase("d1")
        val s = vm.state.until { it.notice != null }
        assertNull(s.opened)
        assertEquals(FriendCall.OPEN_CASE, s.notice!!.call)
    }

    @Test
    fun unfriend_sendsTheFriendshipId() = runBlocking {
        joinedPage()
        routes.on("DELETE /api/v1/friends/f1", Routes.json(200, """{"removed":true}"""))
        val vm = FriendsViewModel(api()) { AppLang.EN }
        vm.load()
        vm.state.until { it.joined }
        vm.unfriend("f1")
        assertEquals(FriendNotice.Kind.REMOVED, vm.state.until { it.notice != null }.notice!!.kind)
    }

    @Test
    fun leave_dropsBackToTheJoinScreen() = runBlocking {
        joinedPage()
        routes.on("DELETE /api/v1/friends/profile", Routes.json(200, """{"left":true}"""))
        val vm = FriendsViewModel(api()) { AppLang.EN }
        vm.load()
        vm.state.until { it.joined }
        routes.always("GET /api/v1/friends", Routes.json(200, """{"profile":null,"friends":[],"counts":{}}"""))
        vm.leave()
        val s = vm.state.until { it.load == FriendsLoad.READY && !it.joined }
        assertTrue(s.requests.incoming.isEmpty())
    }

    @Test
    fun makeCode_theFirstOneShowsNoNoticeAboutAnOldOne() = runBlocking {
        routes.on("GET /api/v1/friends/code", Routes.json(200, """{"active":false}"""))
        routes.on("POST /api/v1/friends/code", Routes.json(200, """{"code":"ABCD-1234","url":"https://okjudge.com/f/ABCD-1234"}"""))
        val vm = FriendsViewModel(api()) { AppLang.EN }
        vm.checkCode()
        assertEquals(false, vm.state.until { it.codeActive != null }.codeActive)
        vm.makeCode()
        val s = vm.state.until { it.code != null }
        assertEquals("ABCD-1234", s.code!!.code)
        assertNull(s.notice)
    }

    @Test
    fun makeCode_replacingOneSaysTheOldOneIsOff() = runBlocking {
        routes.on("GET /api/v1/friends/code", Routes.json(200, """{"active":true}"""))
        routes.on("POST /api/v1/friends/code", Routes.json(200, """{"code":"WXYZ-9999","url":"https://okjudge.com/f/WXYZ-9999"}"""))
        val vm = FriendsViewModel(api()) { AppLang.EN }
        vm.checkCode()
        vm.state.until { it.codeActive == true }
        vm.makeCode()
        assertEquals(FriendNotice.Kind.CODE_RESET, vm.state.until { it.code != null }.notice!!.kind)
    }

    @Test
    fun checkCode_neverMakesACode() = runBlocking {
        routes.on("GET /api/v1/friends/code", Routes.json(200, """{"active":true}"""))
        val vm = FriendsViewModel(api()) { AppLang.EN }
        vm.checkCode()
        vm.state.until { it.codeActive == true }
        assertTrue(routes.requestsTo("POST /api/v1/friends/code").isEmpty())
    }

    @Test
    fun sendCase_fromTheListNamesTheFriendAndTheCase() = runBlocking {
        routes.on("POST /api/v1/friends/cases/c9/send", Routes.json(200, """{"sent":true,"id":"d5"}"""))
        val vm = FriendsViewModel(api()) { AppLang.EN }
        vm.sendCase("f1", "sam", "c9")
        val s = vm.state.until { it.notice != null }
        assertEquals(FriendNotice.Kind.SENT_CASE, s.notice!!.kind)
        assertEquals("sam", s.notice!!.arg)
    }

    @Test
    fun aWriteStillReachesTheServerAfterTheViewModelIsCleared() = runBlocking {
        joinedPage()
        routes.on("POST /api/v1/friends/requests/r1/decline", Routes.json(200, """{"ok":true}"""))
        val vm = FriendsViewModel(api()) { AppLang.EN }
        vm.load()
        vm.state.until { it.load == FriendsLoad.READY }
        vm.decline("r1")
        vm.viewModelScope.cancel()
        withTimeout(5_000) { while (routes.requestsTo("POST /api/v1/friends/requests/r1/decline").isEmpty()) delay(20) }
    }

    @Test
    fun addFriend_noMatchSaysNoOneHasThatUsername() = runBlocking {
        routes.on("GET /api/v1/friends/search", Routes.json(200, """{"results":[]}"""))
        val vm = AddFriendViewModel(api(), "ada")
        vm.search("@Sam")
        assertTrue(vm.state.until { !it.searching }.none)
        assertEquals("sam", routes.requestsTo("GET /api/v1/friends/search").single().url.queryParameter("q"))
    }

    @Test
    fun addFriend_sendsTheRequestByUsername() = runBlocking {
        routes.on("GET /api/v1/friends/search", Routes.json(200, """{"results":[{"username":"sam","displayName":"Sam","relation":"none"}]}"""))
        routes.on("POST /api/v1/friends/requests", Routes.json(200, """{"state":"sent","id":"r5"}"""))
        val vm = AddFriendViewModel(api(), "ada")
        vm.search("sam")
        vm.state.until { it.found != null }
        vm.send()
        assertEquals(AddFriendUiState.Result.Sent, vm.state.until { it.result != null }.result)
        val sent = Json.parseToJsonElement(routes.requestsTo("POST /api/v1/friends/requests").single().body!!.utf8()).jsonObject
        assertEquals("sam", sent["username"]!!.jsonPrimitive.content)
    }

    @Test
    fun addFriend_aCodeSendsTheCodeAndAMutualRequestMakesFriends() = runBlocking {
        routes.on("POST /api/v1/friends/code/lookup", Routes.json(200, """{"username":"sam","displayName":null,"relation":"none"}"""))
        routes.on("POST /api/v1/friends/requests", Routes.json(200, """{"state":"friends","id":"x"}"""))
        val vm = AddFriendViewModel(api(), "ada")
        vm.lookup(" WXYZ-1 ")
        vm.state.until { it.found != null }
        vm.send()
        assertEquals(AddFriendUiState.Result.NowFriends("sam"), vm.state.until { it.result != null }.result)
        val sent = Json.parseToJsonElement(routes.requestsTo("POST /api/v1/friends/requests").single().body!!.utf8()).jsonObject
        assertEquals("WXYZ-1", sent["code"]!!.jsonPrimitive.content)
        assertFalse("username" in sent)
    }

    @Test
    fun addFriend_yourOwnCodeIsRefused() = runBlocking {
        routes.on("POST /api/v1/friends/code/lookup", Routes.json(400, """{"code":"own_code","error":"Yours"}"""))
        val vm = AddFriendViewModel(api(), "ada")
        vm.lookup("MINE")
        val s = vm.state.until { it.error != null }
        assertEquals(FriendCall.CODE, s.errorCall)
        assertEquals("own_code", (s.error as UiError.Api).code)
    }

    @Test
    fun addFriend_acceptsTheRequestThePersonAlreadySent() = runBlocking {
        routes.on("GET /api/v1/friends/search", Routes.json(200, """{"results":[{"username":"kim","displayName":null,"relation":"received"}]}"""))
        routes.on("GET /api/v1/friends/requests", Routes.json(200, requests))
        routes.on("POST /api/v1/friends/requests/r1/accept", Routes.json(200, """{"friend":{"id":"f3","username":"kim","since":"x"}}"""))
        val vm = AddFriendViewModel(api(), "ada")
        vm.search("kim")
        vm.state.until { it.found != null }
        vm.accept()
        assertEquals(AddFriendUiState.Result.NowFriends("kim"), vm.state.until { it.result != null }.result)
    }

    @Test
    fun addFriend_knowsItsOwnUsername() {
        val vm = AddFriendViewModel(api(), "ada")
        assertTrue(vm.isSelf("@Ada"))
        assertFalse(vm.isSelf("sam"))
    }

    @Test
    fun sendToFriend_listsFriendsMarksWhoHasItAndSends() = runBlocking {
        routes.on("GET /api/v1/friends", Routes.json(200, """{"profile":{"username":"ada"},"friends":[{"id":"f1","username":"sam","displayName":null,"since":"x"},{"id":"f2","username":"kim","displayName":null,"since":"x"}],"counts":{}}"""))
        routes.on("GET /api/v1/friends/cases/c1/send", Routes.json(200, """{"sent":[{"id":"d1","friend":"sam","friendDisplayName":null,"state":"sent"}]}"""))
        val vm = SendToFriendViewModel(api(), "c1") { AppLang.EN }
        val first = vm.state.until { !it.loading }
        assertEquals(2, first.friends.size)
        assertEquals(setOf("sam"), first.sent.keys)

        routes.on("POST /api/v1/friends/cases/c1/send", Routes.json(200, """{"sent":true,"id":"d2"}"""))
        routes.on("GET /api/v1/friends/cases/c1/send", Routes.json(200, """{"sent":[{"id":"d1","friend":"sam","friendDisplayName":null,"state":"sent"},{"id":"d2","friend":"kim","friendDisplayName":null,"state":"sent"}]}"""))
        vm.send(first.friends[1])
        val after = vm.state.until { it.notice is SendToFriendUiState.Notice.Sent }
        assertEquals(setOf("sam", "kim"), after.sent.keys)
    }

    @Test
    fun addFriend_resetStartsTheNextSheetEmpty() = runBlocking {
        routes.on("GET /api/v1/friends/search", Routes.json(200, """{"results":[{"username":"sam","displayName":"Sam","relation":"none"}]}"""))
        routes.on("POST /api/v1/friends/requests", Routes.json(200, """{"state":"sent","id":"r5"}"""))
        val vm = AddFriendViewModel(api(), "ada")
        vm.search("sam")
        vm.state.until { it.found != null }
        vm.send()
        vm.state.until { it.result != null }
        vm.reset()
        assertEquals(AddFriendUiState(), vm.state.value)
    }

    @Test
    fun addFriend_aDeadCodeSentByCodeReadsAsAnInvalidCode() = runBlocking {
        routes.on("POST /api/v1/friends/code/lookup", Routes.json(200, """{"username":"sam","displayName":null,"relation":"none"}"""))
        routes.on("POST /api/v1/friends/requests", Routes.json(404, """{"code":"not_found","error":"x"}"""))
        val vm = AddFriendViewModel(api(), "ada")
        vm.lookup("WXYZ-1")
        vm.state.until { it.found != null }
        vm.send()
        assertEquals(FriendCall.REQUEST_CODE, vm.state.until { it.error != null }.errorCall)
    }

    @Test
    fun sendToFriend_clearDropsWhatWasReadAndTheNextOpenReadsAgain() = runBlocking {
        routes.on("GET /api/v1/friends", Routes.json(200, """{"profile":{"username":"ada"},"friends":[{"id":"f1","username":"sam","displayName":null,"since":"x"}],"counts":{}}"""))
        routes.on("GET /api/v1/friends/cases/c1/send", Routes.json(200, """{"sent":[]}"""))
        val vm = SendToFriendViewModel(api(), "c1") { AppLang.EN }
        vm.state.until { !it.loading }
        vm.clear()
        assertTrue(vm.state.value.friends.isEmpty())
        routes.on("GET /api/v1/friends", Routes.json(200, """{"profile":{"username":"ada"},"friends":[{"id":"f1","username":"sam","displayName":null,"since":"x"},{"id":"f2","username":"kim","displayName":null,"since":"x"}],"counts":{}}"""))
        vm.ensureLoaded()
        assertEquals(2, vm.state.until { !it.loading }.friends.size)
    }

    @Test
    fun sendToFriend_aHiddenRecipientStillReadsAsSent() = runBlocking {
        routes.on("GET /api/v1/friends", Routes.json(200, """{"profile":{"username":"ada"},"friends":[{"id":"f1","username":"sam","displayName":null,"since":"x"}],"counts":{}}"""))
        routes.on("GET /api/v1/friends/cases/c1/send", Routes.json(200, """{"sent":[]}"""))
        val vm = SendToFriendViewModel(api(), "c1") { AppLang.EN }
        val first = vm.state.until { !it.loading }
        routes.on("POST /api/v1/friends/cases/c1/send", Routes.json(200, """{"sent":true,"id":"d3"}"""))
        routes.on("GET /api/v1/friends/cases/c1/send", Routes.json(200, """{"sent":[]}"""))
        vm.send(first.friends.single())
        assertTrue(vm.state.until { it.notice != null }.notice is SendToFriendUiState.Notice.Sent)
    }

    @Test
    fun sendToFriend_withdrawTakesTheFriendOffTheSentList() = runBlocking {
        routes.on("GET /api/v1/friends", Routes.json(200, """{"profile":{"username":"ada"},"friends":[{"id":"f1","username":"sam","displayName":null,"since":"x"}],"counts":{}}"""))
        routes.on("GET /api/v1/friends/cases/c1/send", Routes.json(200, """{"sent":[{"id":"d1","friend":"sam","friendDisplayName":null,"state":"sent"}]}"""))
        routes.on("DELETE /api/v1/friends/cases/c1/send/d1", Routes.json(200, """{"withdrawn":true}"""))
        val vm = SendToFriendViewModel(api(), "c1") { AppLang.EN }
        val first = vm.state.until { !it.loading }
        vm.withdraw(first.sent.getValue("sam"))
        val after = vm.state.until { it.notice == SendToFriendUiState.Notice.Withdrawn }
        assertTrue(after.sent.isEmpty())
    }

    @Test
    fun sendToFriend_aClosedCaseKeepsTheError() = runBlocking {
        routes.on("GET /api/v1/friends", Routes.json(200, """{"profile":{"username":"ada"},"friends":[{"id":"f1","username":"sam","displayName":null,"since":"x"}],"counts":{}}"""))
        routes.on("GET /api/v1/friends/cases/c1/send", Routes.json(200, """{"sent":[]}"""))
        routes.on("POST /api/v1/friends/cases/c1/send", Routes.json(409, """{"code":"case_closed","error":"Closed"}"""))
        val vm = SendToFriendViewModel(api(), "c1") { AppLang.EN }
        val first = vm.state.until { !it.loading }
        vm.send(first.friends.single())
        assertEquals("case_closed", (vm.state.until { it.error != null }.error as UiError.Api).code)
    }

    @Test
    fun sendToFriend_aSendStillFinishesOnTheServerAfterClear() = runBlocking {
        routes.on("GET /api/v1/friends", Routes.json(200, """{"profile":{"username":"ada"},"friends":[{"id":"f1","username":"sam","displayName":null,"since":"x"}],"counts":{}}"""))
        routes.always("GET /api/v1/friends/cases/c1/send", Routes.json(200, """{"sent":[{"id":"d1","friend":"sam","friendDisplayName":null,"state":"sent"}]}"""))
        routes.on(
            "POST /api/v1/friends/cases/c1/send",
            MockResponse.Builder().code(200).addHeader("Content-Type", "application/json").body("""{"sent":true,"id":"d1"}""")
                .headersDelay(300, TimeUnit.MILLISECONDS).build(),
        )
        val vm = SendToFriendViewModel(api(), "c1") { AppLang.EN }
        val first = vm.state.until { !it.loading }
        vm.send(first.friends.single())
        vm.clear()
        withTimeout(5_000) { while (routes.requestsTo("GET /api/v1/friends/cases/c1/send").size < 2) delay(20) }
        delay(100)
        assertEquals(SendToFriendUiState(), vm.state.value)
    }

    @Test
    fun friends_askForTheAppLanguage() = runBlocking {
        routes.on("GET /api/v1/friends", Routes.json(200, """{"profile":null,"friends":[],"counts":{"incoming":0,"casesWaiting":0},"canJoinAt":null}"""))
        val vm = FriendsViewModel(api()) { AppLang.TR }
        vm.load()
        vm.state.until { it.load == FriendsLoad.READY }
        assertEquals("tr", routes.requestsTo("GET /api/v1/friends").single().url.queryParameter("lang"))
    }

    @Test
    fun friendRules_followTheServersUsernameShape() {
        assertTrue(FriendRules.usernameValid("ada"))
        assertTrue(FriendRules.usernameValid("a_b_c_9"))
        assertFalse(FriendRules.usernameValid("ab"))
        assertFalse(FriendRules.usernameValid("9ada"))
        assertFalse(FriendRules.usernameValid("a__1"))
        assertFalse(FriendRules.usernameValid("a".repeat(21)))
        assertEquals("ada", FriendRules.normalize("  @Ada "))
    }

    @Test
    fun friendRules_countNamesLikeTheServer() {
        // 16 emoji are 16 code points (32 UTF-16 units).
        assertEquals(16, FriendRules.nameLength("\uD83D\uDE00".repeat(16)))
        // NFC folds a letter and its accent into one; extra spaces fold and the ends are trimmed.
        assertEquals(1, FriendRules.nameLength("e\u0301"))
        assertEquals(3, FriendRules.nameLength("  a   b "))
    }

    @Test
    fun saveProfile_sixteenEmojiAreAllowedAndThirtyOneAreNot() = runBlocking {
        routes.on("GET /api/v1/friends", Routes.json(200, """{"profile":null,"friends":[],"counts":{}}"""))
        routes.on("PUT /api/v1/friends/profile", Routes.json(200, """{"profile":{"username":"ada","displayName":null}}"""))
        val vm = FriendsViewModel(api()) { AppLang.EN }
        vm.load()
        vm.state.until { it.load == FriendsLoad.READY }
        vm.saveProfile("ada", "\uD83D\uDE00".repeat(31))
        assertTrue(routes.requestsTo("PUT /api/v1/friends/profile").isEmpty())
        vm.saveProfile("ada", "\uD83D\uDE00".repeat(16))
        withTimeout(5_000) { while (routes.requestsTo("PUT /api/v1/friends/profile").isEmpty()) delay(10) }
    }

    private fun slow(code: Int, body: String) = mockwebserver3.MockResponse.Builder().code(code).body(body).headersDelay(400, java.util.concurrent.TimeUnit.MILLISECONDS).build()

    @Test
    fun addFriend_aSendAnsweringAfterCloseDoesNotLandOnTheNextSheet() = runBlocking {
        routes.on("GET /api/v1/friends/search", Routes.json(200, """{"results":[{"username":"sam","displayName":"Sam","relation":"none"}]}"""))
        routes.on("POST /api/v1/friends/requests", slow(200, """{"state":"sent","id":"r5"}"""))
        val vm = AddFriendViewModel(api(), "ada")
        vm.search("sam")
        vm.state.until { it.found != null }
        vm.send()
        withTimeout(5_000) { while (routes.requestsTo("POST /api/v1/friends/requests").isEmpty()) delay(10) }
        vm.reset()
        delay(800)
        assertEquals(AddFriendUiState(), vm.state.value)
    }

    @Test
    fun sendToFriend_aSendAnsweringAfterCloseLeavesNoNotice() = runBlocking {
        routes.on("GET /api/v1/friends", Routes.json(200, """{"profile":{"username":"ada"},"friends":[{"id":"f1","username":"sam","displayName":null,"since":"x"}],"counts":{}}"""))
        routes.on("GET /api/v1/friends/cases/c1/send", Routes.json(200, """{"sent":[]}"""))
        routes.on("POST /api/v1/friends/cases/c1/send", slow(200, """{"sent":true,"id":"d2"}"""))
        val vm = SendToFriendViewModel(api(), "c1") { AppLang.EN }
        val first = vm.state.until { !it.loading }
        vm.send(first.friends.single())
        withTimeout(5_000) { while (routes.requestsTo("POST /api/v1/friends/cases/c1/send").isEmpty()) delay(10) }
        vm.clear()
        delay(800)
        assertEquals(SendToFriendUiState(), vm.state.value)
    }
}
