package com.okjudge.judge.core.model

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/** GET /api/v1/friends. [profile] is null until the person joins; [canJoinAt] only then. */
@Serializable
data class FriendsHome(
    val profile: FriendProfile? = null,
    val canJoinAt: String? = null,
    val friends: List<FriendRow> = emptyList(),
    val counts: FriendCounts = FriendCounts(),
)

@Serializable
data class FriendProfile(val username: String = "", val displayName: String? = null, val canChangeAt: String? = null)

/** [id] is the friendship id that remove, block, report and send take. */
@Serializable
data class FriendRow(val id: String = "", val username: String = "", val displayName: String? = null, val since: String = "")

@Serializable
data class FriendCounts(val incoming: Int = 0, val casesWaiting: Int = 0)

@Serializable
data class ProfileAnswer(val profile: FriendProfile? = null)

@Serializable
data class UsernameCheck(val available: Boolean = false)

/** [relation]: none, friend, sent or received. */
@Serializable
data class FriendFound(val username: String = "", val displayName: String? = null, val relation: String = "none")

@Serializable
data class FriendSearchAnswer(val results: List<FriendFound> = emptyList())

/** GET /api/v1/friends/code: whether a code is on; the code itself is only shown when it is made. */
@Serializable
data class CodeActive(val active: Boolean = false)

@Serializable
data class FriendCode(val code: String = "", val url: String = "")

@Serializable
data class IncomingRequest(
    val id: String = "",
    val username: String = "",
    val displayName: String? = null,
    val via: String? = null,
    val createdAt: String = "",
    val expiresAt: String = "",
)

@Serializable
data class OutgoingRequest(
    val id: String = "",
    val username: String = "",
    val displayName: String? = null,
    val createdAt: String = "",
    val expiresAt: String = "",
)

@Serializable
data class FriendRequests(val incoming: List<IncomingRequest> = emptyList(), val outgoing: List<OutgoingRequest> = emptyList())

/** [state]: sent, or friends when the other side had asked first. */
@Serializable
data class RequestSent(val state: String = "sent", val id: String = "")

/** A case a friend sent. [sides] counts all sides, the sender's included. */
@Serializable
data class FriendCaseRow(
    val id: String = "",
    val from: String = "",
    val fromDisplayName: String? = null,
    val sides: Int = 2,
    val expiresAt: String = "",
    val createdAt: String = "",
)

@Serializable
data class FriendCasesAnswer(val cases: List<FriendCaseRow> = emptyList())

@Serializable
data class OpenedFriendCase(val invite: String = "")

@Serializable
data class SentDelivery(val id: String = "", val friend: String = "", val friendDisplayName: String? = null, val state: String = "sent")

@Serializable
data class SentDeliveries(val sent: List<SentDelivery> = emptyList())

@Serializable
data class SentCase(val sent: Boolean = true, val id: String = "")

/** [label] is null for someone blocked from a case, so no name leaks. */
@Serializable
data class BlockRow(val id: String = "", val label: String? = null, val createdAt: String = "")

@Serializable
data class BlockList(val blocks: List<BlockRow> = emptyList())

@Serializable
data class BlockedAnswer(val blocked: Boolean = true, val id: String = "")

@Serializable
data class EventSwitch(val push: Boolean = true, val email: Boolean = true)

/** One event's changed channels for PATCH /api/v1/me/push; a null channel is left as it is. */
data class EventChange(val push: Boolean? = null, val email: Boolean? = null)

/** GET and PATCH /api/v1/me/push: every event's channels, the badge, and how many phones are registered. */
@Serializable
data class PushSettings(
    val events: Map<String, EventSwitch> = emptyMap(),
    val badge: Boolean = true,
    val devices: Int = 0,
)

/** GET /api/v1/me/billing (BillingView in lib/billing-view.ts). */
@Serializable
data class BillingView(val plan: BillingPlan? = null, val credits: Int = 0)

/** [source]: stripe, apple, google or other; [status]: active, cancelling or payment_failed. */
@Serializable
data class BillingPlan(
    val source: String = "other",
    val status: String = "active",
    val periodEnd: String = "",
    val used: Int = 0,
    val cap: Int = 0,
)

/** What a report is about (the target of POST /api/v1/reports). */
sealed interface ReportTarget {
    fun json(): JsonObject

    data class Verdict(val id: String) : ReportTarget {
        override fun json() = buildJsonObject { put("type", "verdict"); put("id", id) }
    }

    /** One side of a case, by its letter a to d. */
    data class Side(val case: String, val party: String) : ReportTarget {
        override fun json() = buildJsonObject { put("type", "side"); put("case", case); put("party", party) }
    }

    data class Friend(val friendshipId: String) : ReportTarget {
        override fun json() = buildJsonObject { put("type", "person"); put("friend", friendshipId) }
    }

    data class Request(val requestId: String) : ReportTarget {
        override fun json() = buildJsonObject { put("type", "person"); put("request", requestId) }
    }

    data class Username(val username: String) : ReportTarget {
        override fun json() = buildJsonObject { put("type", "person"); put("username", username) }
    }

    /** Reports of a person may use the username reason; the rest may not. */
    val isPerson: Boolean get() = this is Friend || this is Request || this is Username
}

/** Who to block (the body of POST /api/v1/blocks). */
sealed interface BlockTarget {
    fun json(): JsonObject

    data class Side(val case: String, val party: String) : BlockTarget {
        override fun json() = buildJsonObject { put("case", case); put("party", party) }
    }

    data class Friend(val friendshipId: String) : BlockTarget {
        override fun json() = buildJsonObject { put("friend", friendshipId) }
    }

    data class Username(val username: String) : BlockTarget {
        override fun json() = buildJsonObject { put("username", username) }
    }
}

/** The reasons the server takes, in the order the sheet lists them. [username] is for people only. */
val REPORT_REASONS = listOf("harassment", "hate", "sexual", "intimate_image", "self_harm", "violence", "spam", "username", "other")

const val REPORT_NOTE_MAX = 1000
