package com.okjudge.judge.ui.answer

import com.okjudge.judge.Fixtures
import com.okjudge.judge.core.cases.RespondStage
import com.okjudge.judge.core.model.CaseView
import com.okjudge.judge.core.model.WireJson
import com.okjudge.judge.ui.answer.InviteViews.flag
import com.okjudge.judge.ui.answer.InviteViews.str
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** What each case view means for the invited person (respondStage in RespondScreen.tsx). */
class RespondStageTest {
    private fun stage(vararg over: Pair<String, JsonElement>) = RespondStage.of(InviteViews.view(*over))

    private val answered = InviteViews.answered()

    @Test
    fun waitingForAnswers_isTheForm_untilThisAccountAnswers() {
        assertEquals(RespondStage.FORM, stage())
        assertEquals(RespondStage.WAITING, stage(*answered))
        // Answered, but through another account: the invite is not theirs.
        assertEquals(RespondStage.FORM, stage("respondentAnswered" to flag(true)))
    }

    @Test
    fun anOwnInvite_isTheOwnersNote() {
        assertEquals(RespondStage.OWN_INVITE, stage("ownInvite" to flag(true)))
        assertEquals(RespondStage.OWN_INVITE, stage("ownInvite" to flag(true), "status" to str("judged")))
    }

    @Test
    fun expired_depends_onWhoAnswered() {
        assertEquals(RespondStage.EXPIRED, stage("status" to str("expired")))
        assertEquals(RespondStage.EXPIRED_ANSWERED, stage("status" to str("expired"), *answered))
    }

    @Test
    fun judgingAndFailed_areForTheAnsweringAccountOnly() {
        assertEquals(RespondStage.JUDGING, stage("status" to str("judging"), *answered))
        assertEquals(RespondStage.CLOSED, stage("status" to str("judging")))
        assertEquals(RespondStage.FAILED, stage("status" to str("failed"), *answered))
        assertEquals(RespondStage.CLOSED, stage("status" to str("failed")))
    }

    @Test
    fun aCaseSettledWithoutThem_saysSo() {
        for (status in listOf("judging", "judged", "failed")) {
            assertEquals(status, RespondStage.WITHOUT_YOU, stage("mode" to str("one_sided"), "status" to str(status), *answered))
        }
    }

    @Test
    fun judged_isTheVerdictForEveryone_andClosedWithoutOne() {
        val judged = Fixtures.verdicts["cases"]!!.jsonObject["views"]!!.jsonObject["judged"]!!.jsonObject
        fun judgedView(vararg over: Pair<String, JsonElement>): CaseView = WireJson.json.decodeFromString(
            CaseView.serializer(),
            JsonObject(judged + mapOf("role" to str("respondent"), "yourParty" to str("b")) + over).toString(),
        )
        assertEquals(RespondStage.VERDICT, RespondStage.of(judgedView(*answered)))
        // Someone who took a seat but never wrote, or came through another account, reads it as the website does.
        assertEquals(RespondStage.VERDICT, RespondStage.of(judgedView("respondentAnswered" to flag(false), "inAccount" to flag(false))))
        assertEquals(RespondStage.CLOSED, RespondStage.of(judgedView("verdicts" to JsonArray(emptyList()), *answered)))
    }

    @Test
    fun theStagesThatTakeThePerson_handOverToTheCaseScreen() {
        assertTrue(RespondStage.WAITING.answered)
        assertTrue(RespondStage.VERDICT.answered)
        assertTrue(RespondStage.EXPIRED_ANSWERED.answered)
        assertFalse(RespondStage.FORM.answered)
        assertTrue(RespondStage.CLOSED.shut)
        assertTrue(RespondStage.WITHOUT_YOU.shut)
        assertFalse(RespondStage.OWN_INVITE.shut)
    }
}
