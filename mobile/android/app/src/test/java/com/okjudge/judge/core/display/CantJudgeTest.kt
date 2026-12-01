package com.okjudge.judge.core.display

import com.okjudge.judge.core.cases.CaseLogic
import com.okjudge.judge.core.model.VerdictResult
import com.okjudge.judge.core.model.WireJson
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class CantJudgeTest {
    private fun result(json: String): VerdictResult = WireJson.json.decodeFromString(VerdictResult.serializer(), json)

    @Test
    fun aRealVerdict_hasNoCard() {
        assertNull(CantJudge.of(result("""{"verdict":"side_a"}""")))
    }

    @Test
    fun eachReason_hasItsCard() {
        assertEquals(CantJudge.NOT_ARGUMENT, CantJudge.of(result("""{"verdict":"too_close","model_refused":true,"cant_judge":"not_argument"}""")))
        assertEquals(CantJudge.REFUSED, CantJudge.of(result("""{"verdict":"too_close","model_refused":true,"cant_judge":"refused"}""")))
        assertEquals(CantJudge.SUPPORT, CantJudge.of(result("""{"verdict":"too_close","model_refused":true,"cant_judge":"support"}""")))
    }

    @Test
    fun anOlderRefusal_orAnUnknownReason_isTheRefusedCard() {
        assertEquals(CantJudge.REFUSED, CantJudge.of(result("""{"verdict":"too_close","model_refused":true}""")))
        assertEquals(CantJudge.REFUSED, CantJudge.of(result("""{"verdict":"too_close","model_refused":true,"cant_judge":"later"}""")))
    }

    @Test
    fun aFailedAppealRound_showsSupportOnlyWhenTheServerSaysSo() {
        assertEquals("support", CaseLogic.appealFailure("refused", "support"))
        assertEquals("refused", CaseLogic.appealFailure("refused", null))
        assertEquals("failed", CaseLogic.appealFailure("quota", null))
        assertEquals("failed", CaseLogic.appealFailure("unavailable", "support"))
        assertEquals(CantJudge.SUPPORT, CantJudge.ofAppeal("support"))
        assertEquals(CantJudge.REFUSED, CantJudge.ofAppeal("refused"))
        assertNull(CantJudge.ofAppeal("failed"))
        assertNull(CantJudge.ofAppeal(null))
    }
}
