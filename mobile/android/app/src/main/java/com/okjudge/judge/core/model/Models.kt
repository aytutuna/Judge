package com.okjudge.judge.core.model

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.Transient

/*
 * Wire models for /api/v1 (lib/types.ts). Enum-valued fields are kept as raw
 * strings and read through the typed accessors below, so a value a newer
 * server adds decodes to UNKNOWN instead of failing the whole verdict.
 */

@Serializable
data class NameMapping(val original: String = "", val replacement: String = "")

@Serializable
data class Claim(val claim: String = "", val kind: String = "") {
    val claimKind: ClaimKind get() = ClaimKind.of(kind)
}

@Serializable
data class ArgumentMap(
    @SerialName("side_a") val sideA: List<Claim> = emptyList(),
    @SerialName("side_b") val sideB: List<Claim> = emptyList(),
    @SerialName("bedrock_a") val bedrockA: String = "",
    @SerialName("bedrock_b") val bedrockB: String = "",
)

@Serializable
data class SplitPoint(val party: String = "", val point: String = "")

@Serializable
data class ConditionalBranch(@SerialName("if_value") val ifValue: String = "", val then: String = "")

@Serializable
data class LeanTally(@SerialName("for") val forVotes: Int = 0, val against: Int = 0)

@Serializable
data class Lean(
    val party: String = "a",
    val unanimous: Boolean = false,
    val reason: String = "",
    val tally: LeanTally? = null,
)

@Serializable
data class CruxTrial(val attack: String = "", val outcome: String = "", val reasoning: String = "") {
    val trialOutcome: TrialOutcome get() = TrialOutcome.of(outcome)
}

@Serializable
data class FactSource(val title: String = "", val url: String = "")

@Serializable
data class FactClaim(
    val claim: String = "",
    val status: String = "",
    val summary: String = "",
    val sources: List<FactSource> = emptyList(),
)

@Serializable
data class FactCheck(val status: String = "", val claims: List<FactClaim> = emptyList())

@Serializable
data class Panel(val models: List<String> = emptyList())

/** A fact the parties disagree on (two-sided verdicts). `finding`: "a", "b" or "unsettled". */
@Serializable
data class DisputedFact(
    val fact: String = "",
    @SerialName("party_a") val partyA: String = "",
    @SerialName("party_b") val partyB: String = "",
    val finding: String = "unsettled",
    val decisive: Boolean = false,
)

/** Images each party attached that the judges read; [c] and [d] only count on cases with more than two sides. */
@Serializable
data class EvidenceUsed(val a: Int = 0, val b: Int = 0, val c: Int = 0, val d: Int = 0)

/** A party of a case: A and B, then C and D when there are more than two sides. */
enum class Side(val raw: String) {
    A("a"), B("b"), C("c"), D("d");

    /** "A" to "D". */
    val letter: String get() = raw.uppercase()

    companion object {
        /** Null for a party this build does not know: it is never shown as A. */
        fun of(raw: String?): Side? = entries.firstOrNull { it.raw == raw }

        /** The first [count] sides: A and B, then C and D. */
        fun first(count: Int): List<Side> = entries.take(count.coerceIn(2, 4))
    }
}

/** One side of a verdict with three or four sides: what it claimed and what it stands on. */
@Serializable
data class SideSummary(val party: String = "", val claims: List<Claim> = emptyList(), val bedrock: String = "")

/** Where a side that did not win fell short. */
@Serializable
data class OtherLine(val party: String = "", val line: String = "")

@Serializable
data class DisputePosition(val party: String = "", val says: String = "")

/** A fact separate accounts disagree about, on a verdict with more than two sides. `finding`: a side or "unsettled". */
@Serializable
data class Dispute(
    val fact: String = "",
    val positions: List<DisputePosition> = emptyList(),
    val finding: String = "unsettled",
    val decisive: Boolean = false,
)

/** On a verdict produced by an appeal: how it compares to the one before (AppealInfo). */
@Serializable
data class AppealInfo(
    val by: String = "a",
    val outcome: String = "",
    @SerialName("previous_id") val previousId: String = "",
    @SerialName("previous_verdict") val previousVerdict: String = "",
    @SerialName("previous_confidence") val previousConfidence: Int = 1,
    @SerialName("confidence_change") val confidenceChange: Int = 0,
    val summary: String = "",
) {
    val appealOutcome: AppealOutcome get() = AppealOutcome.of(outcome)
}

enum class AppealOutcome(val raw: String) {
    UPHELD("upheld"), OVERTURNED("overturned"), CHANGED("changed"), UNKNOWN("");

    companion object {
        fun of(raw: String?): AppealOutcome = entries.firstOrNull { it.raw == raw && it != UNKNOWN } ?: UNKNOWN
    }
}

/**
 * The verdict as shown and stored (VerdictResult in lib/types.ts).
 *
 * `lean` has three states on the wire: absent (no forced ruling), `null`
 * (the judges split even when forced) and an object. kotlinx.serialization
 * folds the first two into `null`, so the decoder records whether the key
 * was present in [leanPresent]; read it through [leanState].
 */
@Serializable
data class VerdictResult(
    val verdict: String = "",
    @SerialName("dispute_type") val disputeType: String = "",
    val headline: String = "",
    /** What decided it; null on rows stored before it existed. */
    val why: String? = null,
    val crux: String = "",
    @SerialName("split_points") val splitPoints: List<SplitPoint>? = null,
    val conditional: List<ConditionalBranch>? = null,
    @SerialName("argument_map") val argumentMap: ArgumentMap = ArgumentMap(),
    @SerialName("facts_relied_on") val factsReliedOn: List<String> = emptyList(),
    @SerialName("losing_side_best_point") val losingSideBestPoint: String = "",
    val confidence: Int = 1,
    val runs: List<String> = emptyList(),
    val demo: Boolean = false,
    @SerialName("model_refused") val modelRefused: Boolean? = null,
    /** not_argument | refused | support: no ruling, the unit went back. Also sets [modelRefused]. */
    @SerialName("cant_judge") val cantJudge: String? = null,
    @SerialName("crux_trial") val cruxTrial: CruxTrial? = null,
    val lean: Lean? = null,
    val escalated: Boolean? = null,
    val lang: String? = null,
    val tier: String? = null,
    @SerialName("fact_check") val factCheck: FactCheck? = null,
    val panel: Panel? = null,
    @SerialName("two_sided") val twoSided: Boolean? = null,
    @SerialName("agreed_facts") val agreedFacts: List<String>? = null,
    @SerialName("disputed_facts") val disputedFacts: List<DisputedFact>? = null,
    @SerialName("would_change") val wouldChange: List<String>? = null,
    @SerialName("evidence_used") val evidenceUsed: EvidenceUsed? = null,
    val appeal: AppealInfo? = null,
    /** Three or four sides only: [verdict] and [runs] are then the older two-sided projection. */
    val parties: List<String>? = null,
    /** The winning side of a verdict with more than two; null is too close. */
    val winner: String? = null,
    /** One entry per judge run: a side's letter, or "other" for too close. */
    val votes: List<String>? = null,
    val sides: List<SideSummary>? = null,
    val others: List<OtherLine>? = null,
    val disputes: List<Dispute>? = null,
    @Transient val leanPresent: Boolean = false,
) {
    val isTwoSided: Boolean get() = twoSided == true

    /** The sides of a verdict with three or four; a list with two known sides or fewer reads as a two-sided verdict. */
    val manySides: List<Side>? get() = parties?.mapNotNull { Side.of(it) }?.takeIf { it.size > 2 }
    val isMany: Boolean get() = manySides != null
    val sideCount: Int get() = manySides?.size ?: 2

    /** Who won a verdict with more than two sides; null when it was too close or this build does not know the side. */
    val winnerSide: Side? get() = if (isMany) Side.of(winner) else null

    val finalVerdict: FinalVerdict get() = FinalVerdict.of(verdict)
    val dispute: DisputeType get() = DisputeType.of(disputeType)
    val refused: Boolean get() = modelRefused == true
    val premium: Boolean get() = tier == "premium"

    val leanState: LeanState
        get() = when {
            lean != null -> LeanState.Leans(lean)
            leanPresent -> LeanState.Tie
            else -> LeanState.None
        }
}

sealed interface LeanState {
    data object None : LeanState
    data object Tie : LeanState
    data class Leans(val lean: Lean) : LeanState
}

enum class FinalVerdict(val raw: String) {
    SIDE_A("side_a"), SIDE_B("side_b"), SPLIT("split"), CONDITIONAL("conditional"),
    DISSOLVED("dissolved"), TOO_CLOSE("too_close"), UNKNOWN("");

    companion object {
        fun of(raw: String?): FinalVerdict = entries.firstOrNull { it.raw == raw && it != UNKNOWN } ?: UNKNOWN
    }
}

enum class DisputeType(val raw: String) {
    FACTUAL("factual"), LOGICAL("logical"), DEFINITIONAL("definitional"), VALUES("values"),
    MIXED("mixed"), UNKNOWN("");

    companion object {
        fun of(raw: String?): DisputeType = entries.firstOrNull { it.raw == raw && it != UNKNOWN } ?: UNKNOWN
    }
}

enum class ClaimKind(val raw: String) {
    FACT("fact"), VALUE("value"), DEFINITION("definition"), LOGIC("logic"), UNKNOWN("");

    companion object {
        fun of(raw: String?): ClaimKind = entries.firstOrNull { it.raw == raw && it != UNKNOWN } ?: UNKNOWN
    }
}

enum class TrialOutcome(val raw: String) {
    SURVIVED("survived"), OVERTURNED("overturned"), UNCERTAIN("uncertain"), MINOR("minor"), UNKNOWN("");

    companion object {
        fun of(raw: String?): TrialOutcome = entries.firstOrNull { it.raw == raw && it != UNKNOWN } ?: UNKNOWN
    }
}

// --- Requests -----------------------------------------------------------------

@Serializable
data class Clarification(val question: String, val answer: String)

/**
 * POST /api/v1/verdict. `tier`, `clarifications` and `evidence` (signed
 * tokens from POST /api/v1/evidence) are the premium slots; null fields are
 * left out of the body.
 */
@Serializable
data class VerdictRequest(
    val argument: String,
    val lang: String = "en",
    val tier: String = "premium",
    val clarifications: List<Clarification>? = null,
    val evidence: List<String>? = null,
    /** Tokens of sides B, C and D in that order, one list per side after A; [evidence] is side A's. */
    val otherEvidence: List<List<String>>? = null,
    /** Sides A to C or D as typed, when there are more than two; [argument] is then all of them joined. */
    val sides: List<VerdictSide>? = null,
    /** The place the court is drawn in, picked on the phone (core/display/Venues.kt). */
    val venue: String? = null,
)

/** One typed side of a request with three or four. */
@Serializable
data class VerdictSide(val text: String, val name: String? = null)

/** POST /api/v1/clarify. */
@Serializable
data class ClarifyRequest(val argument: String, val lang: String = "en")

@Serializable
data class ClarifyQuestion(val id: String = "", val text: String = "", val options: List<String> = emptyList())

@Serializable
data class ClarifyResponse(val questions: List<ClarifyQuestion> = emptyList())

/** One image's answer from POST /api/v1/evidence (EvidenceItemResult). */
@Serializable
data class EvidenceItemResult(
    val index: Int = 0,
    val status: String = "failed",
    val kind: String? = null,
    val token: String? = null,
    val preview: String? = null,
    val expiresAt: String? = null,
)

@Serializable
data class EvidenceUploadResponse(val items: List<EvidenceItemResult> = emptyList())

/** Error body of every /api/v1 failure. */
@Serializable
data class ApiErrorBody(
    val error: String? = null,
    val code: String? = null,
    val retryAfterSec: Double? = null,
    val resetsAt: String? = null,
)

// --- Decoded responses (domain) -----------------------------------------------

/** A decoded result next to the exact JSON it came from, so history keeps
 * fields a newer server adds. */
data class ParsedResult(val result: VerdictResult, val rawJson: String)

data class VerdictOutcome(
    val id: String,
    val result: ParsedResult,
    val nameMap: List<NameMapping>,
    val replayed: Boolean = false,
    /** Signed-out writers only, returned once with the verdict (or its 202). */
    val ownerToken: String? = null,
    /** Premium: the account's entitlement after this verdict. */
    val entitlement: Entitlement? = null,
    /** Where the court is drawn; null is the court (old servers and verdicts). */
    val venue: String? = null,
)

/**
 * 202 from POST /api/v1/verdict sent with `Prefer: respond-async`
 * (VerdictAcceptedResponse in lib/verdict-poll.ts). The poll answer does not
 * repeat `name_map` or `owner_token`, so they are kept from here.
 */
data class VerdictAccepted(
    val id: String,
    val pollAfterMs: Long,
    val nameMap: List<NameMapping>,
    val ownerToken: String? = null,
    val replayed: Boolean = false,
    /** Premium: the entitlement right after the unit was reserved. */
    val entitlement: Entitlement? = null,
)

/** What POST /api/v1/verdict answered: the verdict itself (200) or a job to poll (202). */
sealed interface VerdictSubmission {
    data class Done(val outcome: VerdictOutcome) : VerdictSubmission
    data class Accepted(val accepted: VerdictAccepted) : VerdictSubmission
}

/** GET /api/v1/verdicts/{id} for an async verdict (VerdictPollResponse). */
sealed interface VerdictPoll {
    data class Judging(val pollAfterMs: Long?) : VerdictPoll
    data class Failed(val code: String, val error: String?) : VerdictPoll
    data class Ready(val id: String, val result: ParsedResult, val venue: String? = null) : VerdictPoll
}

data class TranslateOutcome(
    val id: String,
    val lang: String,
    val source: String,
    val translated: Boolean,
    val result: ParsedResult,
)

data class StoredVerdict(val id: String, val result: ParsedResult, val createdAt: String, val venue: String? = null)
