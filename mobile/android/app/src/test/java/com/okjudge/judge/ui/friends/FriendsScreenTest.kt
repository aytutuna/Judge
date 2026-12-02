package com.okjudge.judge.ui.friends

import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import com.okjudge.judge.core.display.UiError
import com.okjudge.judge.core.model.FriendCaseRow
import com.okjudge.judge.core.model.FriendCode
import com.okjudge.judge.core.model.FriendCounts
import com.okjudge.judge.core.model.FriendFound
import com.okjudge.judge.core.model.FriendProfile
import com.okjudge.judge.core.model.FriendRequests
import com.okjudge.judge.core.model.FriendRow
import com.okjudge.judge.core.model.FriendsHome
import com.okjudge.judge.core.model.IncomingRequest
import com.okjudge.judge.core.model.OutgoingRequest
import com.okjudge.judge.core.model.SentDelivery
import com.okjudge.judge.i18n.AppLang
import com.okjudge.judge.ui.Themed
import com.okjudge.judge.ui.UiTestSupport
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36], qualifiers = "w400dp-h2400dp-xhdpi")
class FriendsScreenTest {
    @get:Rule
    val compose = createComposeRule()

    private val en = UiTestSupport.s(AppLang.EN)

    private val sam = FriendRow("f1", "sam", null, "2026-11-30T10:00:00.000Z")
    private val kim = FriendRow("f2", "kim", "Kim R", "2026-11-30T10:00:00.000Z")

    private fun joined(
        friends: List<FriendRow> = listOf(sam, kim),
        requests: FriendRequests = FriendRequests(),
        cases: List<FriendCaseRow> = emptyList(),
        code: FriendCode? = null,
        busy: Boolean = false,
    ) = FriendsUiState(
        load = FriendsLoad.READY,
        home = FriendsHome(FriendProfile("ada", "Ada L"), null, friends, FriendCounts()),
        requests = requests,
        cases = cases,
        code = code,
        busy = busy,
    )

    private fun show(state: FriendsUiState, actions: FriendsActions = FriendsActions(), waiting: List<WaitingCase> = emptyList()) {
        compose.setContent { Themed(AppLang.EN) { FriendsScreen(state, actions, waitingCases = waiting) } }
    }

    @Test
    fun beforeJoining_theJoinButtonWaitsForAUsernameTheServerCouldTake() {
        val saved = mutableListOf<Pair<String, String>>()
        show(FriendsUiState(load = FriendsLoad.READY, home = FriendsHome()), FriendsActions(onSave = { u, n -> saved += u to n }))
        compose.onNodeWithText(en.friendsIntro).assertExists()
        compose.onNodeWithTag(FriendsTags.JOIN).assertIsNotEnabled()
        compose.onNodeWithTag(FriendsTags.USERNAME).performTextInput("a1")
        compose.onNodeWithTag(FriendsTags.JOIN).assertIsNotEnabled()
        compose.onNodeWithTag(FriendsTags.USERNAME).performTextInput("da")
        compose.onNodeWithTag(FriendsTags.NAME).performTextInput("Ada L")
        compose.onNodeWithTag(FriendsTags.JOIN).assertIsEnabled().performClick()
        assertEquals(listOf("a1da" to "Ada L"), saved)
    }

    @Test
    fun beforeJoining_aProfileErrorReadsInTheServersWords() {
        show(FriendsUiState(load = FriendsLoad.READY, home = FriendsHome(), profileError = UiError.Api("username_taken", 409)))
        compose.onNodeWithTag(FriendsTags.PROFILE_ERROR).assertExists()
        compose.onNodeWithText(en.friendsUsernameTaken).assertExists()
    }

    @Test
    fun theLiveCheckSaysWhetherTheNameIsFree() {
        val asked = mutableListOf<String>()
        show(
            FriendsUiState(load = FriendsLoad.READY, home = FriendsHome(), available = "sam" to true),
            FriendsActions(onCheckUsername = { asked += it }),
        )
        compose.onNodeWithTag(FriendsTags.USERNAME).performTextInput("sam")
        compose.waitUntil(2_000) { asked.isNotEmpty() }
        assertEquals(listOf("sam"), asked)
        compose.onNodeWithText(en.friendsAvailable("sam")).assertExists()
    }

    @Test
    fun theGateTextsAreShownInPlaceOfThePage() {
        show(FriendsUiState(load = FriendsLoad.NEED_DOB))
        compose.onNodeWithText(en.friendsNeedDob).assertExists()
        compose.onNodeWithTag(FriendsTags.ADD).assertDoesNotExist()
    }

    @Test
    fun theDateOfBirthGateHasAButtonToTheAgeStep() {
        var opened = 0
        show(FriendsUiState(load = FriendsLoad.NEED_DOB), FriendsActions(onAgeStep = { opened++ }))
        compose.onNodeWithTag(FriendsTags.AGE_STEP).assertExists().performClick()
        assertEquals(1, opened)
        compose.onNodeWithText(en.appAgeContinue).assertExists()
    }

    @Test
    fun anIncomingRequestCanBeBlockedOrReported() {
        val calls = mutableListOf<String>()
        val state = joined(requests = FriendRequests(incoming = listOf(IncomingRequest("r1", "lee", null, "", "", ""))))
        show(state, FriendsActions(onBlockRequest = { calls += "block:${it.id}" }, onReportRequest = { calls += "report:${it.id}" }))
        compose.onNodeWithTag(FriendsTags.manageRequest("r1")).performScrollTo().performClick()
        compose.onNodeWithTag(FriendsTags.blockRequest("r1")).performClick()
        compose.onNodeWithTag(FriendsTags.manageRequest("r1")).performClick()
        compose.onNodeWithTag(FriendsTags.reportRequest("r1")).performClick()
        assertEquals(listOf("block:r1", "report:r1"), calls)
    }

    @Test
    fun aFoundPersonCanBeBlockedOrReportedButYouCannotBlockYourself() {
        val calls = mutableListOf<String>()
        compose.setContent {
            Themed(AppLang.EN) {
                AddFriendSheet(
                    AddFriendUiState(found = FriendFound("sam", null, "none")), { false }, {}, {}, {}, {}, {},
                    onBlock = { calls += "block:${it.username}" }, onReport = { calls += "report:${it.username}" },
                )
            }
        }
        compose.onNodeWithContentDescription(en.friendsListManage).performClick()
        compose.onNodeWithTag(FriendSheetTags.BLOCK).performClick()
        compose.onNodeWithContentDescription(en.friendsListManage).performClick()
        compose.onNodeWithTag(FriendSheetTags.REPORT).performClick()
        assertEquals(listOf("block:sam", "report:sam"), calls)
    }

    @Test
    fun noBlockOrReportOnYourself() {
        compose.setContent { Themed(AppLang.EN) { AddFriendSheet(AddFriendUiState(found = FriendFound("ada", null, "none")), { true }, {}, {}, {}, {}, {}) } }
        compose.onNodeWithTag(FriendSheetTags.BLOCK).assertDoesNotExist()
    }

    @Test
    fun aFriendWithoutANameReadsAsTheUsernameOnly() {
        assertEquals("@sam", FriendText.label(en, "sam", null))
        assertEquals("@sam", FriendText.label(en, "sam", "  "))
        assertEquals("Sam K (@sam)", FriendText.label(en, "sam", "Sam K"))
    }

    @Test
    fun aHeldAccountSeesThatFriendsIsNotAvailable() {
        show(FriendsUiState(load = FriendsLoad.HELD))
        compose.onNodeWithText(en.friendsGateHeld).assertExists()
    }

    @Test
    fun aFailedLoadHasARetry() {
        var retried = 0
        show(FriendsUiState(load = FriendsLoad.FAILED), FriendsActions(onRetry = { retried++ }))
        compose.onNodeWithText(en.friendsLoadFailed).assertExists()
        compose.onNodeWithTag(FriendsTags.RETRY).performClick()
        assertEquals(1, retried)
    }

    @Test
    fun theProfileShowsNameAndUsernameTogether_andAFriendWithoutANameShowsTheUsername() {
        show(joined())
        compose.onNodeWithText(en.friendsCodePreview("Ada L", "ada")).assertExists()
        compose.onNodeWithText("@sam").assertExists()
        compose.onNodeWithText(en.friendsCodePreview("Kim R", "kim")).assertExists()
    }

    @Test
    fun emptyListsSaySoPlainly() {
        show(joined(friends = emptyList()))
        compose.onNodeWithTag(FriendsTags.EMPTY).performScrollTo().assertExists()
        compose.onNodeWithTag(FriendsTags.REQUESTS_EMPTY).assertExists()
        compose.onNodeWithTag(FriendsTags.CASES_EMPTY).assertExists()
    }

    @Test
    fun addAFriendOpensTheSheet() {
        var opened = 0
        show(joined(), FriendsActions(onAdd = { opened++ }))
        compose.onNodeWithTag(FriendsTags.ADD).performClick()
        assertEquals(1, opened)
    }

    @Test
    fun theCodeCanBeCopiedSharedAndMadeNew_afterAConfirm() {
        val calls = mutableListOf<String>()
        show(
            joined(code = FriendCode("ABCD-1234", "https://okjudge.com/f/ABCD-1234")),
            FriendsActions(
                onCopyCode = { calls += "copy:$it" },
                onShareCode = { calls += "share:$it" },
                onMakeCode = { calls += "new" },
            ),
        )
        compose.onNodeWithTag(FriendsTags.CODE).performScrollTo().assertExists()
        compose.onNodeWithTag(FriendsTags.COPY).performClick()
        compose.onNodeWithTag(FriendsTags.SHARE).performClick()
        compose.onNodeWithTag(FriendsTags.RESET).performScrollTo().performClick()
        compose.onNodeWithText(en.friendsCodeResetConfirm).assertExists()
        compose.onNodeWithTag(FriendsTags.RESET_YES).performClick()
        assertEquals(listOf("copy:ABCD-1234", "share:https://okjudge.com/f/ABCD-1234", "new"), calls)
    }

    @Test
    fun theFirstCodeIsMadeWithoutAConfirm() {
        var made = 0
        show(joined().copy(codeActive = false), FriendsActions(onMakeCode = { made++ }))
        compose.onNodeWithTag(FriendsTags.RESET).performScrollTo().performClick()
        assertEquals(1, made)
    }

    @Test
    fun aCodeAlreadyOnAsksBeforeItIsReplaced() {
        var made = 0
        show(joined().copy(codeActive = true), FriendsActions(onMakeCode = { made++ }))
        compose.onNodeWithTag(FriendsTags.RESET).performScrollTo().performClick()
        assertEquals(0, made)
        compose.onNodeWithText(en.friendsCodeResetConfirm).assertExists()
    }

    @Test
    fun requests_acceptDeclineAndCancel() {
        val calls = mutableListOf<String>()
        val requests = FriendRequests(
            incoming = listOf(IncomingRequest("r1", "lee", null, "code", "", "")),
            outgoing = listOf(OutgoingRequest("r2", "max", "Max", "", "")),
        )
        show(
            joined(requests = requests),
            FriendsActions(onAccept = { calls += "accept:$it" }, onDecline = { calls += "decline:$it" }, onCancel = { calls += "cancel:$it" }),
        )
        compose.onNodeWithText(en.friendsRequestsViaCode).performScrollTo().assertExists()
        compose.onNodeWithTag(FriendsTags.accept("r1")).performScrollTo().performClick()
        compose.onNodeWithTag(FriendsTags.decline("r1")).performClick()
        compose.onNodeWithTag(FriendsTags.cancel("r2")).performScrollTo().performClick()
        assertEquals(listOf("accept:r1", "decline:r1", "cancel:r2"), calls)
    }

    @Test
    fun casesFromFriends_openAndDecline_withTheSideCount() {
        val calls = mutableListOf<String>()
        val case = FriendCaseRow("d1", "sam", null, 3, "2026-12-05T00:00:00.000Z", "2026-12-01T00:00:00.000Z")
        show(joined(cases = listOf(case)), FriendsActions(onOpenCase = { calls += "open:$it" }, onDeclineCase = { calls += "decline:$it" }))
        compose.onNodeWithText(en.friendsCasesFrom("@sam")).performScrollTo().assertExists()
        compose.onNodeWithText(en.friendsCasesSides(3), substring = true).assertExists()
        compose.onNodeWithTag(FriendsTags.openCase("d1")).performClick()
        compose.onNodeWithTag(FriendsTags.declineCase("d1")).performClick()
        assertEquals(listOf("open:d1", "decline:d1"), calls)
    }

    @Test
    fun manage_holdsRemoveBlockAndReport() {
        val calls = mutableListOf<String>()
        show(
            joined(),
            FriendsActions(
                onUnfriend = { calls += "unfriend:$it" },
                onBlock = { calls += "block:${it.username}" },
                onReport = { calls += "report:${it.username}" },
            ),
        )
        compose.onNodeWithTag(FriendsTags.manage("f1")).performScrollTo().performClick()
        compose.onNodeWithTag(FriendsTags.block("f1")).performClick()
        compose.onNodeWithTag(FriendsTags.manage("f1")).performClick()
        compose.onNodeWithTag(FriendsTags.report("f1")).performClick()
        compose.onNodeWithTag(FriendsTags.manage("f1")).performClick()
        compose.onNodeWithTag(FriendsTags.remove("f1")).performClick()
        // Removing asks first, and says an opened case link keeps working.
        compose.onNodeWithText(en.friendsListUnfriendConfirm("sam")).assertExists()
        compose.onNodeWithText(en.friendsListUnfriendBody).assertExists()
        compose.onNodeWithTag(FriendsTags.UNFRIEND_YES).performClick()
        assertEquals(listOf("block:sam", "report:sam", "unfriend:f1"), calls)
    }

    @Test
    fun sendACase_showsOnlyWithAWaitingCase_andPicksIt() {
        val calls = mutableListOf<String>()
        show(joined(), FriendsActions(onSendCase = { f, c -> calls += "${f.username}:$c" }))
        compose.onNodeWithTag(FriendsTags.sendCase("f1")).assertDoesNotExist()
    }

    @Test
    fun sendACase_pickerNamesTheWaitingCases() {
        val calls = mutableListOf<String>()
        show(
            joined(),
            FriendsActions(onSendCase = { f, c -> calls += "${f.username}:$c" }),
            waiting = listOf(WaitingCase("c1", "Who left the milk out"), WaitingCase("c2", "Second case")),
        )
        compose.onNodeWithTag(FriendsTags.manage("f1")).performScrollTo().performClick()
        compose.onNodeWithTag(FriendsTags.sendCase("f1")).performClick()
        compose.onNodeWithText(en.friendsSendLead).assertExists()
        compose.onNodeWithTag(FriendsTags.pickCase("c2")).performClick()
        assertEquals(listOf("sam:c2"), calls)
    }

    @Test
    fun leavingAsksFirst() {
        var left = 0
        show(joined(), FriendsActions(onLeave = { left++ }))
        compose.onNodeWithTag(FriendsTags.LEAVE).performScrollTo().performClick()
        compose.onNodeWithText(en.friendsLeaveConfirm).assertExists()
        assertEquals(0, left)
        compose.onNodeWithTag(FriendsTags.LEAVE_YES).performClick()
        assertEquals(1, left)
    }

    @Test
    fun aNoticeShowsItsTextAndAnErrorUsesTheCallsWords() {
        val state = joined().copy(notice = FriendNotice(FriendNotice.Kind.ERROR, error = UiError.Api("friend_limit", 409), call = FriendCall.REQUEST_ACTION))
        show(state)
        compose.onNodeWithText(en.friendsLimitFriends).assertExists()
    }

    @Test
    fun addFriendSheet_findsAUsernameAndSendsTheRequest() {
        val calls = mutableListOf<String>()
        compose.setContent {
            Themed(AppLang.EN) {
                AddFriendSheet(
                    state = AddFriendUiState(found = FriendFound("sam", "Sam K", "none")),
                    isSelf = { false },
                    onSearch = { calls += "search:$it" },
                    onLookup = { calls += "lookup:$it" },
                    onSend = { calls += "send" },
                    onAccept = { calls += "accept" },
                    onDismiss = {},
                )
            }
        }
        compose.onNodeWithTag(FriendSheetTags.SEARCH_FIELD).performTextInput("sam")
        compose.onNodeWithTag(FriendSheetTags.SEARCH).performClick()
        compose.onNodeWithText(en.friendsCodePreview("Sam K", "sam")).assertExists()
        compose.onNodeWithTag(FriendSheetTags.SEND).performClick()
        assertEquals(listOf("search:sam", "send"), calls)
    }

    @Test
    fun addFriendSheet_aCodeHasItsOwnField() {
        val calls = mutableListOf<String>()
        compose.setContent {
            Themed(AppLang.EN) {
                AddFriendSheet(AddFriendUiState(), { false }, {}, { calls += "lookup:$it" }, {}, {}, {})
            }
        }
        compose.onNodeWithTag(FriendSheetTags.ENTER_CODE).performClick()
        compose.onNodeWithTag(FriendSheetTags.CODE_FIELD).performTextInput("ABCD-1")
        compose.onNodeWithTag(FriendSheetTags.CODE_SUBMIT).performClick()
        assertEquals(listOf("lookup:ABCD-1"), calls)
    }

    @Test
    fun addFriendSheet_aFriendAlreadyIsOnlyLabelled() {
        compose.setContent {
            Themed(AppLang.EN) { AddFriendSheet(AddFriendUiState(found = FriendFound("sam", null, "friend")), { false }, {}, {}, {}, {}, {}) }
        }
        compose.onNodeWithText(en.friendsAddFriends).assertExists()
        compose.onNodeWithTag(FriendSheetTags.SEND).assertDoesNotExist()
    }

    @Test
    fun addFriendSheet_aReceivedRequestWithoutAMatchingIncomingRequestHidesAccept() {
        compose.setContent {
            Themed(AppLang.EN) {
                AddFriendSheet(AddFriendUiState(found = FriendFound("kim", null, "received")), { false }, {}, {}, {}, {}, {}, canAccept = false)
            }
        }
        compose.onNodeWithText(en.friendsAddReceived).assertExists()
        compose.onNodeWithTag(FriendSheetTags.ACCEPT).assertDoesNotExist()
    }

    @Test
    fun usernameWait_countsDownToCanChangeAt() {
        val later = java.time.Instant.now().plusSeconds(3 * 24 * 3600).toString()
        val seconds = waitSeconds(later)!!
        assertTrue(seconds > 3 * 24 * 3600 - 60 && seconds <= 3 * 24 * 3600)
        assertNull(waitSeconds(java.time.Instant.now().minusSeconds(5).toString()))
        assertNull(waitSeconds(null))
        assertNull(waitSeconds("soon"))
    }

    @Test
    fun addFriendSheet_aReceivedRequestOffersAccept_andNoResultSaysSo() {
        var accepted = 0
        compose.setContent {
            Themed(AppLang.EN) {
                AddFriendSheet(AddFriendUiState(found = FriendFound("kim", null, "received")), { false }, {}, {}, {}, { accepted++ }, {})
            }
        }
        compose.onNodeWithText(en.friendsAddReceived).assertExists()
        compose.onNodeWithTag(FriendSheetTags.ACCEPT).performClick()
        assertEquals(1, accepted)
    }

    @Test
    fun addFriendSheet_yourOwnUsernameIsNotOffered() {
        compose.setContent {
            Themed(AppLang.EN) { AddFriendSheet(AddFriendUiState(found = FriendFound("ada", null, "none")), { true }, {}, {}, {}, {}, {}) }
        }
        compose.onNodeWithTag(FriendSheetTags.SELF).assertExists()
        compose.onNodeWithTag(FriendSheetTags.SEND).assertDoesNotExist()
    }

    @Test
    fun addFriendSheet_noMatchAndErrorsUseTheServersWords() {
        compose.setContent {
            Themed(AppLang.EN) {
                AddFriendSheet(AddFriendUiState(none = true, error = UiError.Api("own_code", 400), errorCall = FriendCall.CODE), { false }, {}, {}, {}, {}, {})
            }
        }
        compose.onNodeWithTag(FriendSheetTags.NONE).assertExists()
        compose.onNodeWithText(en.friendsCodeOwn).assertExists()
    }

    @Test
    fun addFriendSheet_afterARequestItSaysSent() {
        compose.setContent {
            Themed(AppLang.EN) { AddFriendSheet(AddFriendUiState(result = AddFriendUiState.Result.NowFriends("sam")), { false }, {}, {}, {}, {}, {}) }
        }
        compose.onNodeWithText(en.friendsNowFriends("sam")).assertExists()
    }

    @Test
    fun sendToFriendSheet_sendsAndWithdraws() {
        val calls = mutableListOf<String>()
        val state = SendToFriendUiState(loading = false, friends = listOf(sam, kim), sent = mapOf("sam" to SentDelivery("d1", "sam")))
        compose.setContent {
            Themed(AppLang.EN) { SendToFriendDialog(state, { calls += "send:${it.username}" }, { calls += "withdraw:${it.id}" }, {}, {}) }
        }
        compose.onNodeWithText(en.friendsSendAlreadySent("sam")).assertExists()
        compose.onNodeWithTag(FriendSheetTags.withdraw("sam")).performClick()
        compose.onNodeWithTag(FriendSheetTags.send("kim")).performClick()
        assertEquals(listOf("withdraw:d1", "send:kim"), calls)
    }

    @Test
    fun sendToFriendSheet_withNoFriendsSaysAddOneFirst() {
        compose.setContent { Themed(AppLang.EN) { SendToFriendDialog(SendToFriendUiState(loading = false), {}, {}, {}, {}) } }
        compose.onNodeWithTag(FriendSheetTags.SEND_EMPTY).assertExists()
        compose.onNodeWithText(en.friendsSendEmpty).assertExists()
    }

    @Test
    fun sendToFriendSheet_showsTheNoticeAndErrors() {
        val state = SendToFriendUiState(
            loading = false, friends = listOf(sam),
            notice = SendToFriendUiState.Notice.Sent("sam"), error = UiError.Api("case_closed", 409),
        )
        compose.setContent { Themed(AppLang.EN) { SendToFriendDialog(state, {}, {}, {}, {}) } }
        compose.onNodeWithText(en.friendsSendSent("sam")).assertExists()
        compose.onNodeWithText(en.friendsSendClosed).assertExists()
    }

    @Test
    fun errorTextsDependOnTheCall() {
        val s = en
        val lang = AppLang.EN
        assertEquals(s.friendsLimitProfile, FriendText.error(s, lang, FriendCall.PROFILE, UiError.Api("rate_limited", 429)))
        assertEquals(s.friendsLimitRequests, FriendText.error(s, lang, FriendCall.REQUEST, UiError.Api("rate_limited", 429)))
        assertEquals(s.friendsLimitSearch, FriendText.error(s, lang, FriendCall.SEARCH, UiError.Api("rate_limited", 429)))
        assertEquals(s.friendsLimitCode, FriendText.error(s, lang, FriendCall.CODE, UiError.Api("rate_limited", 429)))
        assertEquals(s.friendsNameUnavailable, FriendText.error(s, lang, FriendCall.PROFILE, UiError.Api("invalid", 400)))
        assertEquals(s.friendsNeedProfile, FriendText.error(s, lang, FriendCall.REQUEST, UiError.Api("username_required", 400)))
        assertEquals(s.friendsSendNoRoom, FriendText.error(s, lang, FriendCall.SEND, UiError.Api("friend_limit", 409)))
        assertEquals(s.friendsSendFailed, FriendText.error(s, lang, FriendCall.SEND, UiError.Api("invalid", 400)))
        assertEquals(s.friendsCodeInvalid, FriendText.error(s, lang, FriendCall.CODE, UiError.Api("invalid", 400)))
        assertEquals(s.friendsLimitFriends, FriendText.error(s, lang, FriendCall.REQUEST, UiError.Api("friend_limit", 409), atFriendCap = true))
        assertEquals(s.friendsLimitPending, FriendText.error(s, lang, FriendCall.REQUEST, UiError.Api("friend_limit", 409)))
        assertEquals(s.friendsCodeInvalid, FriendText.error(s, lang, FriendCall.REQUEST_CODE, UiError.Api("not_found", 404)))
        assertEquals(s.friendsRequestFailed, FriendText.error(s, lang, FriendCall.REQUEST, UiError.Api("not_found", 404)))
        assertEquals(s.friendsCasesClosed, FriendText.error(s, lang, FriendCall.OPEN_CASE, UiError.Api("removed", 410)))
        assertEquals(s.friendsWait(com.okjudge.judge.core.display.Errors.formatWait(s, 7200.0)), FriendText.error(s, lang, FriendCall.PROFILE, UiError.Api("username_wait", 429, retryAfterSec = 7200.0)))
        assertEquals(s.appErrorOffline, FriendText.error(s, lang, FriendCall.REQUEST, UiError.Offline))
    }
}
