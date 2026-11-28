package com.okjudge.judge.ui.answer

import com.okjudge.judge.Fixtures
import com.okjudge.judge.core.model.CaseView
import com.okjudge.judge.core.model.WireJson
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject

/** An invite's case views, made from the web fixture of the other side waiting for the owner. */
object InviteViews {
    const val TOKEN = "Xk3pQ9vLm2Rt7YbN4cWd0A"

    private fun base(): JsonObject =
        Fixtures.verdicts["cases"]!!.jsonObject["views"]!!.jsonObject["respondent_waiting_for_owner"]!!.jsonObject

    /** What GET /respond/{token} gives a person who has not answered: the next open side, nothing taken. */
    fun json(vararg over: Pair<String, JsonElement>): JsonObject = JsonObject(
        base() + mapOf(
            "respondentAnswered" to JsonPrimitive(false),
            "ownerSideMissing" to JsonPrimitive(false),
            "inAccount" to JsonPrimitive(false),
        ) + over,
    )

    fun body(vararg over: Pair<String, JsonElement>): String = JsonObject(mapOf("case" to json(*over))).toString()

    fun view(vararg over: Pair<String, JsonElement>): CaseView =
        WireJson.json.decodeFromString(CaseView.serializer(), json(*over).toString())

    fun str(v: String) = JsonPrimitive(v)

    fun flag(v: Boolean) = JsonPrimitive(v)

    /** The account's own answer, as GET and POST return it afterwards. */
    fun answered(vararg over: Pair<String, JsonElement>) =
        arrayOf<Pair<String, JsonElement>>("respondentAnswered" to flag(true), "inAccount" to flag(true)) + over
}
