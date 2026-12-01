package com.okjudge.judge.ui

/**
 * What a notification's `p` path may open. Only the paths lib/push/payload.ts sends are
 * accepted, whole and exactly; anything else is dropped.
 */
object PushLink {
    fun parse(path: String): DeepLinks.Target? {
        val parts = path.split("/")
        if (parts.firstOrNull() != "") return null
        val rest = parts.drop(1)
        return when {
            rest == listOf("friends") || rest == listOf("friends", "requests") -> DeepLinks.Target.Friends
            rest.size == 3 && rest[0] == "friends" && rest[1] == "cases" && DeepLinks.ID.matches(rest[2]) -> DeepLinks.Target.Friends
            rest.size == 2 && rest[0] == "c" && DeepLinks.ID.matches(rest[1]) -> DeepLinks.Target.Case(rest[1])
            rest.size == 2 && rest[0] == "j" && DeepLinks.JOB_ID.matches(rest[1]) -> DeepLinks.Target.Job(rest[1])
            else -> null
        }
    }
}
