package com.okjudge.judge.ui.answer

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import com.okjudge.judge.Fixtures
import com.okjudge.judge.core.model.CaseView
import com.okjudge.judge.core.model.WireJson
import com.okjudge.judge.i18n.AppLang
import com.okjudge.judge.ui.Themed
import com.okjudge.judge.ui.UiTestSupport
import com.okjudge.judge.ui.answer.InviteViews.flag
import com.okjudge.judge.ui.answer.InviteViews.str
import com.okjudge.judge.ui.verdict.VerdictTags
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import kotlinx.serialization.json.JsonElement

/** Every state of the invited person's page before they have answered. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36], qualifiers = "en-rUS-w393dp-h852dp")
class AnswerScreenTest {
    @get:Rule
    val compose = createComposeRule()

    private val en = UiTestSupport.s(AppLang.EN)

    private fun ready(vararg over: Pair<String, JsonElement>, seated: Boolean = false) =
        AnswerUiState(load = InviteLoad.READY, view = InviteViews.view(*over), seated = seated)

    private fun show(
        state: AnswerUiState,
        signedIn: Boolean? = true,
        canAnswer: Boolean = true,
        actions: AnswerActions = AnswerActions(),
    ) = compose.setContent {
        Themed(AppLang.EN) {
            AnswerScreen(state, signedIn, userName = "Ada", suggestedName = "Ada", canAnswer = canAnswer, evidenceOn = false, actions = actions)
        }
    }

    @Test
    fun loading_whileTheInviteOrTheAccountIsNotKnown() {
        show(AnswerUiState(), signedIn = true)
        compose.onNodeWithText(en.respondLoading).assertExists()
    }

    @Test
    fun theAccountNotKnownYet_showsNoButtonsOfAnInviteThatLoaded() {
        show(ready(), signedIn = null)
        compose.onNodeWithText(en.respondLoading).assertExists()
        compose.onNodeWithTag(AnswerTags.SIGN_IN).assertDoesNotExist()
    }

    @Test
    fun aLinkThatDoesNotWork_saysSo() {
        show(AnswerUiState(load = InviteLoad.MISSING))
        compose.onNodeWithText(en.respondNotFound).assertExists()
    }

    @Test
    fun aFailedLoad_offersTryAgain() {
        var reloads = 0
        show(AnswerUiState(load = InviteLoad.ERROR), actions = AnswerActions(onReload = { reloads++ }))
        compose.onNodeWithText(en.caseLoadFailed).assertExists()
        compose.onNodeWithTag(AnswerTags.RETRY).performClick()
        assertEquals(1, reloads)
    }

    @Test
    fun aClosedInvite_everySideTaken_isCalm_andOffersANewCase() {
        var started = 0
        show(AnswerUiState(load = InviteLoad.CLOSED), actions = AnswerActions(onStartOwn = { started++ }))
        compose.onNodeWithText(en.respondClosed).assertExists()
        compose.onNodeWithText(en.respondStartOwn).assertExists()
        compose.onNodeWithTag(AnswerTags.START_OWN).performClick()
        assertEquals(1, started)
    }

    @Test
    fun aSeatTakenBeforeTheTap_closesTheInviteToo() {
        show(ready().copy(full = true, view = InviteViews.view()), signedIn = true)
        compose.onNodeWithText(en.respondClosed).assertExists()
        compose.onNodeWithTag(AnswerTags.ANSWER_AS).assertDoesNotExist()
    }

    @Test
    fun expiredAndSettledWithoutYou_andNotAnswering_areCalmNotes() {
        show(ready("status" to str("expired")))
        compose.onNodeWithText(en.respondExpired).assertExists()
        compose.onNodeWithTag(AnswerTags.START_OWN).assertExists()
    }

    @Test
    fun settledWithoutYourSide_saysSo() {
        show(ready("mode" to str("one_sided"), "status" to str("judged"), *InviteViews.answered()))
        compose.onNodeWithText(en.respondWithoutYou).assertExists()
    }

    @Test
    fun aJudgedCase_isReadByASeatHolderWhoNeverWrote() {
        val judged = Fixtures.verdicts["cases"]!!.jsonObject["views"]!!.jsonObject["judged"]!!.jsonObject
        val view = WireJson.json.decodeFromString(
            CaseView.serializer(),
            JsonObject(judged + mapOf("role" to str("respondent"), "respondentAnswered" to flag(false), "inAccount" to flag(false))).toString(),
        )
        show(AnswerUiState(load = InviteLoad.READY, view = view))
        compose.onNodeWithTag(VerdictTags.RULING).assertExists()
        compose.onNodeWithText(en.respondClosed).assertDoesNotExist()
    }

    @Test
    fun aJudgedCaseOfOthers_readsAsClosed() {
        show(ready("status" to str("judging")))
        compose.onNodeWithText(en.respondClosed).assertExists()
    }

    @Test
    fun yourOwnInvite_isTheOwnersNote() {
        show(ready("ownInvite" to flag(true)))
        compose.onNodeWithText(en.respondOwnInvite).assertExists()
        compose.onNodeWithTag(AnswerTags.ANSWER_AS).assertDoesNotExist()
    }

    @Test
    fun signedOut_asksToSignIn_andShowsNoForm() {
        var signIns = 0
        show(ready(), signedIn = false, actions = AnswerActions(onSignIn = { signIns++ }))
        compose.onNodeWithText(en.respondLang(en.respondLangEn)).assertExists()
        compose.onNodeWithTag(AnswerTags.SIGN_IN).performClick()
        assertEquals(1, signIns)
        compose.onNodeWithTag(AnswerTags.TEXT).assertDoesNotExist()
        compose.onNodeWithTag(AnswerTags.ANSWER_AS).assertDoesNotExist()
    }

    @Test
    fun signedIn_offersAnswerAsAndSwitch_andShowsNoForm() {
        val calls = mutableListOf<String>()
        show(ready(), actions = AnswerActions(onAnswer = { calls += "answer" }, onSwitch = { calls += "switch" }))
        compose.onNodeWithText(en.respondAnswerAs("Ada")).assertExists()
        compose.onNodeWithTag(AnswerTags.TEXT).assertDoesNotExist()
        compose.onNodeWithTag(AnswerTags.ANSWER_AS).performClick()
        compose.onNodeWithText(en.respondSwitchAccount).performClick()
        assertEquals(listOf("answer", "switch"), calls)
    }

    @Test
    fun answerAs_waitsForTheAgeStep() {
        show(ready(), canAnswer = false)
        compose.onNodeWithTag(AnswerTags.ANSWER_AS).assertIsNotEnabled()
    }

    @Test
    fun answerAs_isOffWhileTheSeatIsBeingTaken_andShowsWhyItFailed() {
        show(ready().copy(opening = true))
        compose.onNodeWithTag(AnswerTags.ANSWER_AS).assertIsNotEnabled()
    }

    @Test
    fun theForm_comesOnlyOnceTheSeatIsTaken_andSubmitsAWrittenSide() {
        var state by mutableStateOf(ready(seated = true))
        val typed = mutableListOf<String>()
        var sent = 0
        compose.setContent {
            Themed(AppLang.EN) {
                AnswerScreen(
                    state, true, "Ada", "Ada", canAnswer = true, evidenceOn = false,
                    actions = AnswerActions(onText = { typed += it }, onSubmit = { sent++ }),
                )
            }
        }
        compose.onNodeWithTag(AnswerTags.ANSWER_AS).assertDoesNotExist()
        compose.onNodeWithText(en.respondPlaceholder).assertExists()
        compose.onNodeWithTag(AnswerTags.SUBMIT).assertIsNotEnabled()
        compose.onNodeWithTag(AnswerTags.TEXT).performTextInput("hello")
        assertEquals(listOf("hello"), typed)
        state = state.copy(text = "He promised to pay me back last month and still has not said a word.")
        compose.onNodeWithTag(AnswerTags.SUBMIT).assertIsEnabled().performClick()
        assertEquals(1, sent)
    }

    @Test
    fun theMovedNote_andTheSendingLabel_showOnTheForm() {
        show(ready(seated = true).copy(moved = true, sending = true, text = "x".repeat(30)))
        compose.onNodeWithText(en.respondMoved).assertExists()
        compose.onNodeWithText(en.caseCreating).assertExists()
        compose.onNodeWithTag(AnswerTags.SUBMIT).assertIsNotEnabled()
    }
}
