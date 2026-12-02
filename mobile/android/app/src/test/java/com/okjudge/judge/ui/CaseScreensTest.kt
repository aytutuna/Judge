package com.okjudge.judge.ui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertContentDescriptionEquals
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.okjudge.judge.FakeHistory
import com.okjudge.judge.Fixtures
import com.okjudge.judge.core.display.PartyNames
import com.okjudge.judge.core.display.UiError
import com.okjudge.judge.core.model.AppealGate
import com.okjudge.judge.core.model.CaseLiveSide
import com.okjudge.judge.core.model.CaseView
import com.okjudge.judge.core.model.Side
import com.okjudge.judge.core.model.WireJson
import com.okjudge.judge.i18n.AppLang
import com.okjudge.judge.ui.cases.CaseActions
import com.okjudge.judge.ui.cases.CaseOverlay
import com.okjudge.judge.ui.cases.CaseScreen
import com.okjudge.judge.ui.cases.CaseTags
import com.okjudge.judge.ui.cases.CaseUiState
import com.okjudge.judge.ui.cases.CaseViewModel
import com.okjudge.judge.ui.premium.EvidenceTags
import com.okjudge.judge.ui.verdict.CantJudgeTags
import com.okjudge.judge.ui.verdict.VerdictRoute
import com.okjudge.judge.ui.verdict.VerdictTags
import com.okjudge.judge.ui.verdict.VerdictViewModel
import okhttp3.OkHttpClient
import com.okjudge.judge.core.api.JudgeApi
import kotlinx.coroutines.runBlocking
import java.util.Locale
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36], qualifiers = "w400dp-h2600dp-xhdpi")
class CaseScreensTest {
    @get:Rule
    val compose = createComposeRule()

    private val en = UiTestSupport.s(AppLang.EN)

    private fun view(name: String): CaseView = WireJson.json.decodeFromString(
        CaseView.serializer(),
        Fixtures.verdicts["cases"]!!.jsonObject["views"]!!.jsonObject[name].toString(),
    )

    private fun stateOf(name: String): CaseUiState {
        val v = view(name)
        val base = CaseViewModel.preview(v)
        return if (v.statusRaw == "judging") base.copy(overlay = CaseOverlay(false)) else base
    }

    @Test
    fun namesSwitch_isHiddenForATeen() {
        var teen by mutableStateOf(false)
        compose.setContent {
            Themed(AppLang.EN) { CaseScreen(stateOf("judged"), evidenceOn = true, actions = CaseActions(), reducedMotion = true, teen = teen) }
        }
        compose.onNodeWithTag(CaseTags.NAMES_SWITCH).assertExists()
        teen = true
        compose.waitForIdle()
        compose.onNodeWithTag(CaseTags.NAMES_SWITCH).assertDoesNotExist()
    }

    @Test
    fun everyFixtureView_renders_withItsStatus() {
        var state by mutableStateOf(stateOf("waiting_for_respondent"))
        compose.setContent { Themed(AppLang.EN) { CaseScreen(state, evidenceOn = true, actions = CaseActions(), reducedMotion = true) } }
        val names = Fixtures.verdicts["cases"]!!.jsonObject["views"]!!.jsonObject.keys
        assertEquals(18, names.size)
        for (name in names) {
            state = stateOf(name)
            compose.waitForIdle()
            val v = view(name)
            if (v.statusRaw == "awaiting_respondent" && v.ownerSideMissing && v.role == "owner") {
                compose.onNodeWithText(en.caseWriteTitle).assertExists()
                compose.onNodeWithTag(CaseTags.STATUS).assertDoesNotExist()
            } else if (v.statusRaw == "awaiting_respondent" && !(v.ownerSideMissing && v.respondentAnswered)) {
                compose.onNodeWithText(en.appCaseWaitingKicker.uppercase(Locale.US)).assertExists()
            } else if (name == "waiting_to_write_answered") {
                compose.onNodeWithTag(CaseTags.STATUS).assertDoesNotExist()
            } else {
                compose.onNodeWithTag(CaseTags.STATUS).assertTextContains(en.text(v.status.key)!!)
            }
            when (name) {
                "waiting_for_respondent" -> compose.onNodeWithTag(CaseTags.SHARE).assertExists()
                "respondent_answered" -> compose.onNodeWithText(en.caseAnswered).assertExists()
                "judging" -> compose.onNodeWithText(en.caseAnswered).assertExists()
                "failed" -> compose.onNodeWithTag(CaseTags.BANNER).assertTextContains(en.errorQuota)
                "expired" -> compose.onNodeWithTag(CaseTags.BANNER).assertTextContains(en.caseExpiredBody)
                "waiting_free" -> compose.onNodeWithTag(CaseTags.SHARE).assertExists()
                "waiting_to_write" -> compose.onNodeWithText(en.caseWriteLead).assertExists()
                "waiting_to_write_answered" -> compose.onNodeWithText(en.caseWriteLeadAnswered).assertExists()
                "respondent_waiting_for_owner" -> compose.onNodeWithText(en.respondSentWaiting).assertExists()
                "removed" -> compose.onNodeWithTag(CaseTags.BANNER).assertTextContains(en.caseRemovedBanner)
                "judged_one_sided" -> compose.onNodeWithText(en.caseOneSided).assertExists()
                "appeal_judging" -> compose.onNodeWithTag(CaseTags.APPEAL_NOTE).assertTextContains(en.appealBusy)
                "appeal_upheld" -> compose.onNodeWithText(en.appealOutcomeUpheld).assertExists()
                "appeal_changed" -> compose.onNodeWithText(en.appealOutcomeChanged).assertExists()
                else -> Unit
            }
            if (v.statusRaw == "judged") {
                compose.onNodeWithTag(CaseTags.VERDICT).assertExists()
                if (v.verdicts.size > 1) compose.onNodeWithTag(CaseTags.HISTORY).assertExists()
            }
        }
    }

    @Test
    fun awaiting_shareResetAndJudgeNow_goThroughTheirConfirms() {
        val calls = mutableListOf<String>()
        val actions = CaseActions(
            onShareInvite = { calls += "share:$it" },
            onResetInvite = { calls += "reset" },
            onJudgeNow = { calls += "judgeNow" },
        )
        compose.setContent { Themed(AppLang.EN) { CaseScreen(stateOf("waiting_for_respondent"), true, actions, true) } }
        val url = view("waiting_for_respondent").inviteUrl!!
        compose.onNodeWithTag(CaseTags.SHARE).performClick()
        compose.onNodeWithTag(CaseTags.RESET).performClick()
        compose.onNodeWithText(en.caseInviteResetConfirm).assertExists()
        compose.onNodeWithTag(CaseTags.CONFIRM).performClick()
        compose.onNodeWithTag(CaseTags.JUDGE_NOW).performClick()
        compose.onNodeWithText(en.caseJudgeNowConfirm).assertExists()
        compose.onNodeWithTag(CaseTags.CONFIRM).performClick()
        assertEquals(listOf("share:$url", "reset", "judgeNow"), calls)
    }

    @Test
    fun awaiting_isSlim_oneRowPerLiveSide_withNoLinkText() {
        val base = stateOf("waiting_for_respondent")
        val live = listOf(CaseLiveSide("b", "typing"), CaseLiveSide("c", "opened"), CaseLiveSide("d", "answered"), CaseLiveSide("e", "waiting"))
        compose.setContent { Themed(AppLang.EN) { CaseScreen(base.copy(view = base.view!!.copy(live = live)), true, CaseActions(), true) } }
        compose.onNodeWithText(en.caseSideTyping).assertExists()
        compose.onNodeWithText(en.caseSideOpened).assertExists()
        compose.onNodeWithText(en.caseSideAnswered).assertExists()
        compose.onNodeWithText(en.caseSideWaiting).assertDoesNotExist()
        compose.onNodeWithTag(CaseTags.live(Side.B)).assertContentDescriptionEquals("${PartyNames.label(Side.B, en)}, ${en.caseSideTyping}")
        compose.onNodeWithTag(CaseTags.live(Side.C)).assertExists()
        compose.onNodeWithTag(CaseTags.live(Side.D)).assertExists()
        compose.onNodeWithText(en.caseInviteShare).assertExists()
        compose.onNodeWithText(en.caseInviteReset).assertExists()
    }

    @Test
    fun awaiting_withoutALink_hasNoShareOrReset() {
        val base = stateOf("waiting_for_respondent")
        compose.setContent { Themed(AppLang.EN) { CaseScreen(base.copy(view = base.view!!.copy(inviteUrl = null)), true, CaseActions(), true) } }
        compose.onNodeWithTag(CaseTags.SHARE).assertDoesNotExist()
        compose.onNodeWithTag(CaseTags.RESET).assertDoesNotExist()
    }

    private fun sideMissing(name: String = "waiting_for_respondent", edit: (CaseView) -> CaseView = { it }): CaseUiState {
        val base = stateOf(name)
        return base.copy(view = edit(base.view!!.copy(ownerSideMissing = true)))
    }

    @Test
    fun writeForm_showsTheLinkAndTheForm_andHidesJudgeNow() {
        var state by mutableStateOf(sideMissing { it.copy(canJudgeNow = true) })
        var sent = 0
        compose.setContent {
            Themed(AppLang.EN) {
                CaseScreen(state, evidenceOn = true, actions = CaseActions(onSideText = { state = state.copy(sideText = it) }, onSubmitSide = { sent++ }), reducedMotion = true)
            }
        }
        compose.onNodeWithTag(CaseTags.SHARE).assertExists()
        compose.onNodeWithText(en.caseWriteLead).assertExists()
        compose.onNodeWithText(en.caseWritePlaceholder).assertExists()
        compose.onNodeWithTag(CaseTags.JUDGE_NOW).assertDoesNotExist()
        compose.onAllNodesWithTag(EvidenceTags.ADD).assertCountEquals(1)
        compose.onNodeWithTag(CaseTags.WRITE_SUBMIT).assertIsNotEnabled()
        state = state.copy(sideText = "x".repeat(19))
        compose.onNodeWithTag(CaseTags.WRITE_SUBMIT).assertIsNotEnabled()
        state = state.copy(sideText = "x".repeat(20))
        compose.onNodeWithTag(CaseTags.WRITE_SUBMIT).assertIsEnabled().performClick()
        assertEquals(1, sent)
    }

    @Test
    fun writeForm_afterTheyAnswered_hasNoLink_andLeadsWithTheirReply() {
        compose.setContent {
            Themed(AppLang.EN) {
                CaseScreen(sideMissing { it.copy(inviteUrl = null, respondentAnswered = true) }, evidenceOn = false, actions = CaseActions(), reducedMotion = true)
            }
        }
        compose.onNodeWithTag(CaseTags.SHARE).assertDoesNotExist()
        compose.onNodeWithText(en.caseWriteLeadAnswered).assertExists()
        compose.onNodeWithText(en.appCaseWaitingLeadAnon).assertDoesNotExist()
        compose.onNodeWithTag(CaseTags.WRITE_SUBMIT).assertExists()
        compose.onAllNodesWithTag(EvidenceTags.ADD).assertCountEquals(0)
    }

    @Test
    fun writeForm_isNotForARespondent_whoSeesTheyAreWaiting() {
        compose.setContent {
            Themed(AppLang.EN) {
                CaseScreen(sideMissing { it.copy(role = "respondent", inviteUrl = null, respondentAnswered = true) }, true, CaseActions(), true)
            }
        }
        compose.onNodeWithTag(CaseTags.WRITE_SUBMIT).assertDoesNotExist()
        compose.onNodeWithText(en.respondSentWaiting).assertExists()
    }

    @Test
    fun appealForm_waitsFor20Characters() {
        var state by mutableStateOf(stateOf("judged"))
        var sent = 0
        compose.setContent {
            Themed(AppLang.EN) {
                CaseScreen(state, false, CaseActions(onAppealText = { state = state.copy(appealText = it) }, onSubmitAppeal = { sent++ }), true)
            }
        }
        compose.onNodeWithTag(CaseTags.APPEAL_SUBMIT).assertDoesNotExist()
        compose.onNodeWithTag(VerdictTags.ADD_CONTEXT).performClick()
        compose.onNodeWithTag(CaseTags.APPEAL_SUBMIT).assertIsNotEnabled()
        compose.onNodeWithText(en.appAppealCostCase).assertExists()
        state = state.copy(appealText = "x".repeat(19))
        compose.onNodeWithTag(CaseTags.APPEAL_SUBMIT).assertIsNotEnabled()
        state = state.copy(appealText = "x".repeat(20))
        compose.onNodeWithText("20 / 2000").assertExists()
        compose.onNodeWithTag(CaseTags.APPEAL_SUBMIT).assertIsEnabled().performClick()
        assertEquals(1, sent)
    }

    @Test
    fun appealForm_offersAScreenshot_onlyOnAPremiumCase() {
        var state by mutableStateOf(stateOf("judged"))
        compose.setContent { Themed(AppLang.EN) { CaseScreen(state, evidenceOn = true, actions = CaseActions(), reducedMotion = true) } }
        compose.onNodeWithTag(VerdictTags.ADD_CONTEXT).performClick()
        compose.onNodeWithTag(CaseTags.APPEAL_SUBMIT).assertExists()
        compose.onAllNodesWithTag(EvidenceTags.ADD).assertCountEquals(1)
        state = stateOf("judged_free")
        compose.waitForIdle()
        compose.onNodeWithTag(CaseTags.APPEAL_SUBMIT).assertExists()
        compose.onAllNodesWithTag(EvidenceTags.ADD).assertCountEquals(0)
    }

    @Test
    fun appealBlocked_forTheOwner_saysWhy_andOffersPricing() {
        var pricing = 0
        compose.setContent { Themed(AppLang.EN) { CaseScreen(stateOf("judged_one_sided"), true, CaseActions(onPricing = { pricing++ }), true) } }
        compose.onNodeWithTag(VerdictTags.ADD_CONTEXT).performClick()
        compose.onNodeWithTag(CaseTags.APPEAL_NOTE).assertTextContains(en.errorPremiumRequired)
        compose.onNodeWithTag(CaseTags.APPEAL_PRICING).performClick()
        assertEquals(1, pricing)
    }

    @Test
    fun signedOut_theVerdictStillOffersAppeal_andTheTapAsksForSignIn() {
        val outcome = Fixtures.sample("win_a_self")
        val history = FakeHistory().also { runBlocking { it.save(outcome) } }
        val vm = VerdictViewModel(outcome.id, history, JudgeApi("http://localhost/", OkHttpClient(), "ua"))
        var signIn = 0
        compose.setContent {
            Themed(AppLang.EN) {
                VerdictRoute(outcome.id, vm, "https://example.test", {}, "Back", signedOut = true, onSignIn = { signIn++ })
            }
        }
        compose.onNodeWithTag(VerdictTags.ADD_CONTEXT).performClick()
        compose.onNodeWithTag(CaseTags.APPEAL_NOTE).assertTextContains(en.appAppealUpsell)
        compose.onNodeWithTag(CaseTags.APPEAL_SIGN_IN).performClick()
        assertEquals(1, signIn)
    }

    @Test
    fun aRefusedRound_bringsTheSheetBack_withWhy() {
        val judging = stateOf("appeal_judging").let { st ->
            st.copy(view = st.view!!.copy(appeals = st.view!!.appeals.map { it.copy(party = "a") }))
        }
        var state by mutableStateOf(judging)
        compose.setContent { Themed(AppLang.EN) { CaseScreen(state, false, CaseActions(), true) } }
        compose.onNodeWithTag(CaseTags.APPEAL_NOTE).assertTextContains(en.appealJudging)
        val v = judging.view!!
        state = judging.copy(
            view = v.copy(appeals = v.appeals.map { it.copy(status = "failed", error = "refused") }, appeal = AppealGate(allowed = true)),
        )
        compose.onNodeWithText(en.cantJudgeRefusedHeadline).assertExists()
        compose.onNodeWithTag(CantJudgeTags.HELP).assertDoesNotExist()
    }

    @Test
    fun aSupportRound_showsTheHelplineCard() {
        val judging = stateOf("appeal_judging").let { st ->
            st.copy(view = st.view!!.copy(appeals = st.view!!.appeals.map { it.copy(party = "a") }))
        }
        var state by mutableStateOf(judging)
        compose.setContent { Themed(AppLang.EN) { CaseScreen(state, false, CaseActions(), true) } }
        val v = judging.view!!
        state = judging.copy(
            view = v.copy(appeals = v.appeals.map { it.copy(status = "failed", error = "refused", reason = "support") }, appeal = AppealGate(allowed = true)),
        )
        compose.onNodeWithText(en.cantJudgeSupportHeadline).assertExists()
        compose.onNodeWithText(en.cantJudgeSupportAction).assertExists()
    }

    @Test
    fun failedAndExpired_offerTheirWayOn() {
        val calls = mutableListOf<String>()
        var state by mutableStateOf(stateOf("failed"))
        compose.setContent {
            Themed(AppLang.EN) { CaseScreen(state, true, CaseActions(onRetry = { calls += "retry" }, onStartOver = { calls += "over" }), true) }
        }
        compose.onNodeWithTag(CaseTags.RETRY).performClick()
        state = stateOf("expired")
        compose.waitForIdle()
        compose.onAllNodesWithTag(CaseTags.JUDGE_NOW).assertCountEquals(0)
        compose.onNodeWithTag(CaseTags.START_OVER).performClick()
        assertEquals(listOf("retry", "over"), calls)
    }

    @Test
    fun awaiting_namesWhoItWaitsFor() {
        var judgeNow = 0
        compose.setContent {
            Themed(AppLang.EN) {
                CaseScreen(stateOf("waiting_for_respondent"), true, CaseActions(onJudgeNow = { judgeNow++ }), true, otherName = " Sam ")
            }
        }
        compose.onNodeWithText(en.appCaseWaitingFor("Sam")).assertExists()
        compose.onNodeWithTag(CaseTags.JUDGE_NOW).assertTextContains(en.appCaseJudgeNowWithout("Sam")).performClick()
        compose.onNodeWithTag(CaseTags.CONFIRM).performClick()
        assertEquals(1, judgeNow)
    }

    @Test
    fun judged_rowsOpenTheDetails_andBackReturns() {
        compose.setContent { Themed(AppLang.EN) { CaseScreen(stateOf("judged"), true, CaseActions(), true) } }
        compose.onNodeWithText(en.appVerdictBack).assertDoesNotExist()
        compose.onNodeWithTag(VerdictTags.CRUX_ROW).performClick()
        compose.onNodeWithText(en.appVerdictBack).assertExists().performClick()
        compose.onNodeWithTag(VerdictTags.CRUX_ROW).assertExists()
    }

    @Test
    fun freeCase_canStillBeJudgedNow() {
        compose.setContent { Themed(AppLang.EN) { CaseScreen(stateOf("waiting_free"), true, CaseActions(), true) } }
        compose.onNodeWithTag(CaseTags.JUDGE_NOW).performClick()
        compose.onNodeWithText(en.caseJudgeNowConfirm).assertExists()
    }

    @Test
    fun oldFreeCase_bannersSkipCredits_butJudgingNowSpendsOne() {
        val free = { name: String -> stateOf(name).let { it.copy(view = it.view!!.copy(tier = "free")) } }
        var state by mutableStateOf(free("failed").let { it.copy(view = it.view!!.copy(lastError = null)) })
        compose.setContent { Themed(AppLang.EN) { CaseScreen(state, true, CaseActions(), true) } }
        compose.onNodeWithTag(CaseTags.BANNER).assertTextContains(en.caseFailedBodyFree)
        state = stateOf("failed").let { it.copy(view = it.view!!.copy(lastError = null)) }
        compose.onNodeWithTag(CaseTags.BANNER).assertTextContains(en.caseFailedBody)

        state = free("expired").let { it.copy(view = it.view!!.copy(canJudgeNow = true)) }
        compose.onNodeWithTag(CaseTags.BANNER).assertTextContains(en.caseExpiredBodyFree)
        compose.onNodeWithTag(CaseTags.JUDGE_NOW).performClick()
        compose.onNodeWithText(en.caseJudgeExpiredConfirm).assertExists()
        compose.onNodeWithTag(CaseTags.CONFIRM).assertTextContains(en.caseJudgeExpiredYes)
    }

    @Test
    fun premiumCase_expired_judgeNowSpendsAVerdict() {
        val state = stateOf("expired").let { it.copy(view = it.view!!.copy(canJudgeNow = true)) }
        compose.setContent { Themed(AppLang.EN) { CaseScreen(state, true, CaseActions(), true) } }
        compose.onNodeWithTag(CaseTags.BANNER).assertTextContains(en.caseExpiredBody)
        compose.onNodeWithTag(CaseTags.JUDGE_NOW).performClick()
        compose.onNodeWithText(en.caseJudgeExpiredConfirm).assertExists()
        compose.onNodeWithTag(CaseTags.CONFIRM).assertTextContains(en.caseJudgeExpiredYes)
    }

    @Test
    fun expired_judgeNowWithNothingLeft_offersPricing() {
        var pricing = 0
        val expired = stateOf("expired").let { it.copy(view = it.view!!.copy(canJudgeNow = true)) }
        var state by mutableStateOf(expired.copy(actionError = UiError.Api("no_credits", 402)))
        compose.setContent { Themed(AppLang.EN) { CaseScreen(state, true, CaseActions(onPricing = { pricing++ }), true) } }
        compose.onNodeWithTag(CaseTags.ERROR).assertTextContains(en.errorNoCredits)
        compose.onNodeWithTag(CaseTags.PRICING).performClick()
        assertEquals(1, pricing)

        state = expired.copy(actionError = UiError.Api("unavailable", 503))
        compose.onNodeWithTag(CaseTags.ERROR).assertExists()
        compose.onAllNodesWithTag(CaseTags.PRICING).assertCountEquals(0)
    }

    @Test
    fun loadStates_haveTheirMessages() {
        var state by mutableStateOf(CaseUiState())
        var signIn = 0
        compose.setContent { Themed(AppLang.EN) { CaseScreen(state, true, CaseActions(onSignIn = { signIn++ }), true) } }
        compose.onNodeWithTag(CaseTags.MESSAGE).assertTextContains(en.caseLoading)
        state = CaseUiState(status = com.okjudge.judge.ui.cases.CaseLoadStatus.MISSING)
        compose.onNodeWithTag(CaseTags.MESSAGE).assertTextContains(en.caseNotFound)
        state = CaseUiState(status = com.okjudge.judge.ui.cases.CaseLoadStatus.SIGNIN)
        compose.onNodeWithTag(CaseTags.MESSAGE).assertTextContains(en.caseSignIn)
        compose.onNodeWithText(en.navSignIn).performClick()
        assertEquals(1, signIn)
    }
}
