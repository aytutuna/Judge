package com.okjudge.judge.core.cases

import com.okjudge.judge.core.model.CaseStatus
import com.okjudge.judge.core.model.CaseView

/** What the invited person's screen shows for a case view (respondStage in components/case/RespondScreen.tsx). */
enum class RespondStage {
    OWN_INVITE,
    FORM,
    WAITING,
    JUDGING,
    VERDICT,
    WITHOUT_YOU,
    EXPIRED,
    EXPIRED_ANSWERED,
    CLOSED,
    FAILED;

    /** The person took part: the case screen takes over. */
    val answered: Boolean get() = this == WAITING || this == JUDGING || this == VERDICT || this == FAILED || this == EXPIRED_ANSWERED

    /** A calm note and a way to start their own case. */
    val shut: Boolean get() = this == EXPIRED || this == CLOSED || this == WITHOUT_YOU

    companion object {
        fun of(view: CaseView): RespondStage {
            if (view.ownInvite) return OWN_INVITE
            // Only the account that answered is spoken to as that side; anyone else meets a closed invite, or the verdict from the neutral side.
            val answered = view.respondentAnswered && view.inAccount == true
            val oneSided = view.mode == "one_sided"
            return when (view.status) {
                CaseStatus.AWAITING -> if (answered) WAITING else FORM
                CaseStatus.EXPIRED -> if (answered) EXPIRED_ANSWERED else EXPIRED
                CaseStatus.JUDGING -> if (oneSided) WITHOUT_YOU else if (answered) JUDGING else CLOSED
                CaseStatus.JUDGED -> if (oneSided) WITHOUT_YOU else if (view.verdicts.isNotEmpty()) VERDICT else CLOSED
                CaseStatus.FAILED -> if (oneSided) WITHOUT_YOU else if (answered) FAILED else CLOSED
            }
        }
    }
}
