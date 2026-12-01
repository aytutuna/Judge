package com.okjudge.judge.core.model

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject

/*
 * Two-sided cases (lib/case-types.ts). Enum-valued fields stay raw strings,
 * read through the typed accessors, so a value a newer server adds never
 * fails the whole case.
 */

@Serializable
data class CaseEvidenceView(val id: String = "", val kind: String = "", val transcript: String = "")

@Serializable
data class CaseSideView(
    val party: String = "a",
    /** Anonymized, as the judges read it. Empty once that party removed their side. */
    val text: String = "",
    val evidence: List<CaseEvidenceView> = emptyList(),
    val submittedAt: String = "",
    val removed: Boolean = false,
)

@Serializable
data class CaseAppealView(
    val id: String = "",
    val party: String = "a",
    /** judging | judged | failed */
    val status: String = "",
    /** quota | unavailable | refused */
    val error: String? = null,
    /** With error refused: "support" when the context was a matter for a support card. */
    val reason: String? = null,
    val text: String = "",
    val evidence: List<CaseEvidenceView> = emptyList(),
    val outcome: String? = null,
    val verdictId: String? = null,
    val createdAt: String = "",
    val removed: Boolean = false,
)

/** One verdict of a case; [result] is decoded the way verdicts are (lean absent vs null kept). */
@Serializable
data class CaseVerdictView(
    val seq: Int = 0,
    val id: String = "",
    @SerialName("result") val rawResult: JsonObject = JsonObject(emptyMap()),
    val appealId: String? = null,
    val createdAt: String = "",
) {
    val result: VerdictResult by lazy { WireJson.decodeResult(rawResult).result }
}

@Serializable
data class AppealGate(val allowed: Boolean = false, val blockedBy: String? = null)

/** C and D only come with more than two sides. */
@Serializable
data class CaseDisplay(
    val namesVisible: Boolean = false,
    val a: String? = null,
    val b: String? = null,
    val c: String? = null,
    val d: String? = null,
) {
    fun name(side: Side): String? = when (side) {
        Side.A -> a
        Side.B -> b
        Side.C -> c
        Side.D -> d
    }
}

/** One invited side of a case with more than two sides, for its owner: B to D. */
@Serializable
data class CaseInvite(
    val party: String = "",
    /** waiting | answered | closed */
    val status: String = "",
    /** The owner's link while the side waits; null once answered or closed. */
    val inviteUrl: String? = null,
    val answeredAt: String? = null,
) {
    val side: Side? get() = Side.of(party)
    val waiting: Boolean get() = status == "waiting"
    val answered: Boolean get() = status == "answered"
}

/** Where one invited side stands, as the owner sees it live. [state] stays raw so a state a newer server adds never fails the case. */
@Serializable
data class CaseLiveSide(val party: String = "", val state: String = "", val name: String? = null) {
    val side: Side? get() = Side.of(party)
    val liveState: LiveState get() = LiveState.of(state)
}

enum class LiveState(val raw: String) {
    WAITING("waiting"),
    OPENED("opened"),
    TYPING("typing"),
    ANSWERED("answered");

    companion object {
        /** An unknown state reads as waiting: the side has not answered. */
        fun of(raw: String?): LiveState = entries.firstOrNull { it.raw == raw } ?: WAITING

        /** What a case row says in the menu: typing beats opened, which beats the plain waiting text. */
        fun forRow(sides: List<CaseLiveSide>): LiveState = when {
            sides.any { it.liveState == TYPING } -> TYPING
            sides.any { it.liveState == OPENED } -> OPENED
            else -> WAITING
        }
    }
}

@Serializable
data class CaseRemoved(val at: String = "", val parties: List<String> = emptyList())

enum class CaseStatus(val raw: String, val key: String) {
    AWAITING("awaiting_respondent", "case.status.awaiting"),
    JUDGING("judging", "case.status.judging"),
    JUDGED("judged", "case.status.judged"),
    FAILED("failed", "case.status.failed"),
    EXPIRED("expired", "case.status.expired");

    companion object {
        /** Unknown statuses read as judging: the screen keeps polling instead of offering actions. */
        fun of(raw: String?): CaseStatus = entries.firstOrNull { it.raw == raw } ?: JUDGING
    }
}

@Serializable
data class CaseView(
    val id: String = "",
    val role: String = "owner",
    val yourParty: String = "a",
    @SerialName("status") val statusRaw: String = "",
    /** two_sided | one_sided | null */
    val mode: String? = null,
    /** free | premium: only a premium case holds a unit and takes evidence. */
    val tier: String = "premium",
    val lang: String = "en",
    val createdAt: String = "",
    val expiresAt: String = "",
    val judgedAt: String? = null,
    val respondentAnswered: Boolean = false,
    val inviteUrl: String? = null,
    val ownInvite: Boolean = false,
    val sides: List<CaseSideView> = emptyList(),
    /** Oldest first; the last one is current. */
    val verdicts: List<CaseVerdictView> = emptyList(),
    val appeals: List<CaseAppealView> = emptyList(),
    val canJudgeNow: Boolean = false,
    val appeal: AppealGate = AppealGate(),
    /** quota | unavailable */
    val lastError: String? = null,
    /** Poll GET again after this many ms while something is judging; null otherwise. */
    val pollAfterMs: Long? = null,
    /** The viewer's own name map from the server's encrypted copy, or null. */
    val names: List<NameMapping>? = null,
    val display: CaseDisplay = CaseDisplay(),
    val removed: CaseRemoved? = null,
    val yourOriginal: String? = null,
    /** The owner has not written their side yet: the link was made first. */
    val ownerSideMissing: Boolean = false,
    /** Only with three or four sides: A to C or A to D. */
    val parties: List<String>? = null,
    /** Only with three or four sides, for the owner: sides B to D; every entry carries the case's one link. */
    val invites: List<CaseInvite>? = null,
    /** Owner only: each invited side's live state. */
    val live: List<CaseLiveSide>? = null,
    /** Owner only: a new link can still be made (some side has no seat yet). */
    val canRotate: Boolean = true,
    /** Only with three or four sides, for the owner: the answers in so far are enough to judge without the rest. */
    val canJudgeAnswered: Boolean = false,
    /** Where the court is drawn, set when the case was made; null is the court. */
    val venue: String? = null,
    /** An invite's view: this side is linked to the signed-in account. Only that account is spoken to as the side. */
    val inAccount: Boolean? = null,
) {
    /** The sides of a case with more than two; a list with two known sides or fewer reads as a two-sided case. */
    val manySides: List<Side>? get() = parties?.mapNotNull { Side.of(it) }?.takeIf { it.size > 2 }
    val isMany: Boolean get() = manySides != null
    val sideCount: Int get() = manySides?.size ?: 2

    /** The viewer's own side; null for a party this build does not know. */
    val yourSide: Side? get() = Side.of(yourParty)
    val status: CaseStatus get() = CaseStatus.of(statusRaw)
    val current: CaseVerdictView? get() = verdicts.lastOrNull()
    val oneSided: Boolean get() = mode == "one_sided"
    val premium: Boolean get() = tier != "free"
    val appealJudging: Boolean get() = appeals.any { it.status == "judging" }
}

@Serializable
data class CaseSummary(
    val id: String = "",
    @SerialName("status") val statusRaw: String = "",
    val mode: String? = null,
    val createdAt: String = "",
    val expiresAt: String = "",
    val respondentAnswered: Boolean = false,
    val verdict: String? = null,
    val headline: String? = null,
    val excerpt: String? = null,
    val removed: Boolean = false,
    /** Only with three or four sides. */
    val parties: List<String>? = null,
    val venue: String? = null,
) {
    val status: CaseStatus get() = CaseStatus.of(statusRaw)
    val sideCount: Int get() = parties?.mapNotNull { Side.of(it) }?.size?.takeIf { it > 2 } ?: 2
}

@Serializable
data class CaseListResponse(val cases: List<CaseSummary> = emptyList(), val next: String? = null)

/** GET /api/v1/cases/live: the owner's cases that wait on someone. */
@Serializable
data class LiveCase(val id: String = "", val sides: List<CaseLiveSide> = emptyList())

@Serializable
data class LiveCasesResponse(val cases: List<LiveCase> = emptyList())

@Serializable
data class CaseResponse(@SerialName("case") val case: CaseView)

/** POST /api/v1/cases, /side and /appeals (CreateCaseResponse, AppealResponse). */
@Serializable
data class CaseWithNames(
    @SerialName("case") val case: CaseView,
    @SerialName("name_map") val nameMap: List<NameMapping> = emptyList(),
    val entitlement: Entitlement? = null,
    val replayed: Boolean = false,
)

@Serializable
data class InviteResponse(val inviteUrl: String = "", val party: String? = null)

@Serializable
data class CaseRemovalResponse(val removed: Boolean = false, val removedAt: String = "", @SerialName("case") val case: CaseView? = null)

/** POST /api/v1/cases (CreateCaseRequest). Null fields are left out; no [text] makes a case without the owner's side. */
@Serializable
data class CreateCaseRequest(
    val text: String? = null,
    val lang: String = "en",
    val tier: String = "premium",
    val evidence: List<String>? = null,
    val displayName: String? = null,
    /** 3 or 4 for a case with that many sides; left out for two. */
    val sides: Int? = null,
    /** The place the court is drawn in, picked on the phone. */
    val venue: String? = null,
)

/** POST /api/v1/cases/{id}/side (WriteSideRequest). */
@Serializable
data class WriteSideRequest(val text: String, val evidence: List<String>? = null, val displayName: String? = null)

/** POST /api/v1/cases/{id}/appeals and /api/v1/verdicts/{id}/appeals (AppealRequest). */
@Serializable
data class AppealRequest(val text: String, val evidence: List<String>? = null)

/** One round of context added to a one-sided verdict (VerdictAppealView); its id is also its verdict's. */
@Serializable
data class VerdictAppealView(
    val id: String = "",
    /** judging | judged | failed */
    val status: String = "",
    /** quota | unavailable | refused */
    val error: String? = null,
    /** With error refused: "support" when the context was a matter for a support card. */
    val reason: String? = null,
    val outcome: String? = null,
    val baseId: String = "",
    val createdAt: String = "",
)

/**
 * A one-sided verdict's rounds from GET /api/v1/verdicts/{id}, oldest first.
 * [gate] is the writer's `owner.appeal`, null for everyone else.
 */
data class VerdictRounds(val appeals: List<VerdictAppealView>, val gate: AppealGate?)

/** 202 from POST /api/v1/verdicts/{id}/appeals (VerdictAppealResponse): the round to poll. */
@Serializable
data class VerdictAppealResponse(
    val appeal: VerdictAppealView,
    val appeals: List<VerdictAppealView> = emptyList(),
    val pollAfterMs: Long = WireJson.DEFAULT_POLL_AFTER_MS,
    @SerialName("name_map") val nameMap: List<NameMapping> = emptyList(),
    val entitlement: Entitlement? = null,
    val replayed: Boolean = false,
) {
    /** The round as an accepted verdict: it is polled the same way. */
    fun accepted(): VerdictAccepted = VerdictAccepted(appeal.id, pollAfterMs, nameMap, replayed = replayed, entitlement = entitlement)
}
