package com.okjudge.judge.ui.friends

import com.okjudge.judge.core.display.Errors
import com.okjudge.judge.core.display.UiError
import com.okjudge.judge.core.model.FriendFound
import com.okjudge.judge.i18n.AppLang
import com.okjudge.judge.i18n.Strings

/** Which action failed; the same server code reads differently in each. */
enum class FriendCall { LOAD, PROFILE, REQUEST, REQUEST_ACTION, LEAVE, CODE, SEARCH, SEND, OPEN_CASE }

object FriendRules {
    const val NAME_MAX = 30
    const val FRIEND_MAX = 300

    /** Shown only near the cap. */
    const val COUNT_FROM = 250

    private val USERNAME = Regex("^[a-z][a-z0-9_]{2,19}$")

    fun normalize(username: String): String = username.trim().removePrefix("@").lowercase()

    /** The server's shape: 3 to 20 of a-z, 0-9 and _, a letter first, at least two letters. */
    fun usernameValid(username: String): Boolean =
        USERNAME.matches(username) && username.count { it in 'a'..'z' } >= 2
}

internal object FriendText {
    fun error(s: Strings, lang: AppLang, call: FriendCall, error: UiError): String {
        val api = error as? UiError.Api ?: return Errors.message(error, s, lang)
        val code = api.code
        return when (call) {
            FriendCall.PROFILE -> when (code) {
                "username_invalid" -> s.friendsUsernameInvalid
                "username_unavailable" -> s.friendsUsernameUnavailable
                "username_taken" -> s.friendsUsernameTaken
                "username_wait" -> s.friendsWait(Errors.formatWait(s, api.retryAfterSec))
                "invalid" -> s.friendsNameUnavailable
                "rate_limited" -> s.friendsLimitProfile
                else -> s.friendsRequestFailed
            }
            FriendCall.REQUEST -> when (code) {
                "friend_limit" -> s.friendsLimitFriends
                "username_required" -> s.friendsNeedProfile
                "rate_limited" -> s.friendsLimitRequests
                "pending_limit" -> s.friendsLimitPending
                else -> s.friendsRequestFailed
            }
            FriendCall.REQUEST_ACTION -> when (code) {
                "not_found" -> s.friendsRequestsGone
                "friend_limit" -> s.friendsLimitFriends
                else -> s.friendsRequestsFailed
            }
            FriendCall.LEAVE -> s.friendsLeaveFailed
            FriendCall.CODE -> when (code) {
                "not_found" -> s.friendsCodeInvalid
                "own_code" -> s.friendsCodeOwn
                "rate_limited" -> s.friendsLimitCode
                else -> s.friendsRequestFailed
            }
            FriendCall.SEARCH -> if (code == "rate_limited") s.friendsLimitSearch else s.friendsRequestFailed
            FriendCall.SEND -> when (code) {
                "case_closed", "not_found" -> s.friendsSendClosed
                "rate_limited" -> s.friendsSendLimit
                "invalid" -> s.friendsSendNoRoom
                else -> s.friendsSendFailed
            }
            FriendCall.OPEN_CASE -> when (code) {
                "case_closed", "case_expired", "removed", "not_found" -> s.friendsCasesClosed
                else -> s.friendsRequestsFailed
            }
            FriendCall.LOAD -> s.friendsLoadFailed
        }
    }

    /** "Name (@username)", or "@username" when there is no display name. */
    fun label(s: Strings, username: String, displayName: String?): String =
        displayName?.trim()?.takeIf { it.isNotEmpty() }?.let { s.friendsCodePreview(it, username) } ?: "@$username"

    fun label(s: Strings, found: FriendFound): String = label(s, found.username, found.displayName)
}
