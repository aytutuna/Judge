package com.okjudge.judge.core.display

import com.okjudge.judge.core.model.VerdictResult

const val HELPLINE_URL = "https://findahelpline.com"

/** The card shown in place of a ruling when the judges could not give one. */
enum class CantJudge {
    NOT_ARGUMENT,
    REFUSED,
    SUPPORT;

    companion object {
        /** A result without a ruling and its reason. Older refused results carry no reason and keep the old card, as on the web and iOS. */
        fun of(result: VerdictResult): CantJudge? {
            return when (result.cantJudge) {
                "not_argument" -> NOT_ARGUMENT
                "support" -> SUPPORT
                "refused" -> REFUSED
                else -> null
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
