package com.okjudge.judge.core.display

import com.okjudge.judge.core.model.VerdictResult

const val HELPLINE_URL = "https://findahelpline.com"

/** The card shown in place of a ruling when the judges could not give one. */
enum class CantJudge {
    NOT_ARGUMENT,
    REFUSED,
    SUPPORT;

    companion object {
        /** A result without a ruling: its reason, or the refused card for an older server that sends only model_refused. */
        fun of(result: VerdictResult): CantJudge? {
            if (!result.refused) return null
            return when (result.cantJudge) {
                "not_argument" -> NOT_ARGUMENT
                "support" -> SUPPORT
                else -> REFUSED
            }
        }

        /** A failed appeal round: only the support card is told apart. */
        fun ofAppeal(failed: String?): CantJudge? = when (failed) {
            "support" -> SUPPORT
            "refused" -> REFUSED
            else -> null
        }
    }
}
