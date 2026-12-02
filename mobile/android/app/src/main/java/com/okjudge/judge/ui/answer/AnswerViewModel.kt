package com.okjudge.judge.ui.answer

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.okjudge.judge.core.api.ApiResult
import com.okjudge.judge.core.api.JudgeApi
import com.okjudge.judge.core.cases.CaseNamesStore
import com.okjudge.judge.core.cases.RespondStage
import com.okjudge.judge.core.display.ArgumentRules
import com.okjudge.judge.core.display.UiError
import com.okjudge.judge.core.evidence.EvidenceController
import com.okjudge.judge.core.evidence.EvidenceState
import com.okjudge.judge.core.evidence.ImageSource
import com.okjudge.judge.core.model.CaseView
import com.okjudge.judge.core.model.VerdictResult
import com.okjudge.judge.i18n.AppLang
import com.okjudge.judge.ui.home.MAX_EVIDENCE_PER_SIDE
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.util.UUID

enum class InviteLoad { LOADING, READY, MISSING, CLOSED, ERROR }

data class AnswerUiState(
    val load: InviteLoad = InviteLoad.LOADING,
    val view: CaseView? = null,
    /** The seat is taken only by tapping Answer, never by opening the link. */
    val seated: Boolean = false,
    val opening: Boolean = false,
    val openError: UiError? = null,
    /** Every side is taken: the link shows the case as closed. */
    val full: Boolean = false,
    val text: String = "",
    val typedName: String? = null,
    val sending: Boolean = false,
    val error: UiError? = null,
    /** The seat was lost and a new one taken: the text is kept, to be sent again. */
    val moved: Boolean = false,
    val evidence: EvidenceState = EvidenceState(max = MAX_EVIDENCE_PER_SIDE),
    /** The shown verdict in the app's language, for a visitor who took no part; [translatedKey] says which one. */
    val translated: VerdictResult? = null,
    val translatedKey: String? = null,
) {
    val stage: RespondStage? get() = view?.let(RespondStage::of)

    val canSubmit: Boolean get() = ArgumentRules.canSubmit(text) && !sending && !evidence.busy
}

/**
 * One invite link for the person it was sent to (components/case/RespondScreen.tsx):
 * GET /respond/{token} shows it and takes nothing, POST .../open takes the seat when
 * the signed-in person taps Answer, and POST /respond/{token} sends their side.
 */
class AnswerViewModel(
    private val token: String,
    private val api: JudgeApi,
    private val names: CaseNamesStore,
    private val refreshAccount: suspend () -> Unit = {},
    private val now: () -> Long = System::currentTimeMillis,
    private val newKey: () -> String = { UUID.randomUUID().toString() },
    private val saved: SavedStateHandle = SavedStateHandle(),
) : ViewModel() {

    private val _state = MutableStateFlow(AnswerUiState(text = saved[KEY_TEXT] ?: ""))

    val evidence = EvidenceController(viewModelScope, MAX_EVIDENCE_PER_SIDE) { api.uploadRespondEvidence(token, it) }

    val state: StateFlow<AnswerUiState> = combine(_state, evidence.state) { s, ev -> s.copy(evidence = ev) }
        .stateIn(viewModelScope, SharingStarted.Eagerly, _state.value)

    private var sendKey: Pair<String, String>? = null
    private var lastBeat = 0L

    init {
        reload()
    }

    fun translate(id: String, lang: AppLang) {
        val key = "$id/${lang.tag}"
        if (_state.value.translatedKey == key) return
        _state.update { it.copy(translatedKey = key, translated = null) }
        viewModelScope.launch {
            val res = api.translate(id, lang)
            if (res is ApiResult.Ok && res.value.translated) _state.update { if (it.translatedKey == key) it.copy(translated = res.value.result.result) else it }
        }
    }

    /** Reads the invite again: also "Try again", and the way back from sign-in or the age step. */
    fun reload() {
        viewModelScope.launch {
            when (val res = api.respondView(token)) {
                is ApiResult.Ok -> _state.update { it.copy(load = InviteLoad.READY, view = res.value) }
                is ApiResult.Err -> {
                    val e = res.error as? UiError.Api
                    _state.update {
                        when {
                            e?.code == "case_closed" -> it.copy(load = InviteLoad.CLOSED, view = null)
                            e?.status == 404 || e?.code == "not_found" -> it.copy(load = InviteLoad.MISSING, view = null)
                            it.view != null -> it
                            else -> it.copy(load = InviteLoad.ERROR)
                        }
                    }
                }
            }
        }
    }

    private var seenSignedIn: Boolean? = null
    private var seenGated = false

    /**
     * The account as the screen sees it (null while it is read). The invite is read again for the
     * account after a sign-in, and after the age step: this model outlives the screen under a
     * sign-in page, so the last values are kept here.
     */
    fun onAccount(signedIn: Boolean?, gated: Boolean) {
        val signInChanged = signedIn != null && seenSignedIn != null && seenSignedIn != signedIn
        val gateLifted = seenGated && !gated
        if (signedIn != null) seenSignedIn = signedIn
        seenGated = gated
        if (signInChanged || gateLifted) reload()
    }

    /** "Answer as ...": takes the next open side for this account. */
    fun answer() {
        if (_state.value.opening) return
        _state.update { it.copy(opening = true, openError = null) }
        viewModelScope.launch {
            open(keepForm = false)
            _state.update { it.copy(opening = false) }
        }
    }

    /** Null once a seat is held; else why it could not be taken. */
    private suspend fun open(keepForm: Boolean): UiError? =
        when (val res = api.respondOpen(token)) {
            is ApiResult.Ok -> {
                _state.update { it.copy(view = res.value, seated = true, load = InviteLoad.READY) }
                null
            }
            is ApiResult.Err -> {
                val e = res.error
                val code = e as? UiError.Api
                when {
                    code?.status == 401 -> refreshAccount()
                    (code?.status == 409 || code?.code == "case_closed") && !keepForm -> _state.update { it.copy(full = true) }
                    else -> _state.update { it.copy(openError = e) }
                }
                e
            }
        }

    fun onText(text: String) {
        val value = text.take(ArgumentRules.MAX)
        saved[KEY_TEXT] = value
        _state.update { it.copy(text = value) }
        // The owner sees "typing" for a few seconds after the last beat; it carries nothing else.
        val t = now()
        if (_state.value.seated && t - lastBeat >= TYPING_BEAT_MS) {
            lastBeat = t
            viewModelScope.launch { api.respondTyping(token) }
        }
    }

    fun onName(name: String) = _state.update { it.copy(typedName = name.take(MAX_NAME)) }

    fun onAddEvidence(sources: List<ImageSource>) = evidence.add(sources)

    fun onRemoveEvidence(id: String) = evidence.remove(id)

    /** Sends their side under one Idempotency-Key for as long as the body stays the same. */
    fun submit(suggestedName: String?) {
        val s = _state.value.copy(evidence = evidence.state.value)
        val view = s.view
        if (view == null || !s.canSubmit) return
        val shownName = (s.typedName ?: suggestedName ?: "").trim()
        val tokens = s.evidence.tokens
        val body = buildJsonObject {
            put("text", s.text.trim())
            if (tokens.isNotEmpty()) put("evidence", JsonArray(tokens.map(::JsonPrimitive)))
            if (shownName.isNotEmpty()) put("displayName", shownName)
            if (view.yourParty != "a") put("party", view.yourParty)
        }.toString()
        val key = sendKey?.takeIf { it.first == body }?.second ?: newKey().also { sendKey = body to it }
        _state.update { it.copy(sending = true, error = null, moved = false) }
        viewModelScope.launch {
            when (val res = api.respondSubmit(token, body, key)) {
                is ApiResult.Ok -> {
                    sendKey = null
                    val sent = res.value
                    names.save(sent.case.id, sent.nameMap)
                    evidence.clear()
                    saved[KEY_TEXT] = ""
                    _state.update { it.copy(sending = false, text = "", view = sent.case) }
                }
                is ApiResult.Err -> {
                    val e = res.error
                    val code = (e as? UiError.Api)?.code
                    // The side moved: a new seat keeps the text; if none can be taken, the reason for that is shown.
                    val reopened = if (code == "seat_moved") open(keepForm = true) else e
                    if (code == "seat_moved" && reopened == null) {
                        _state.update { it.copy(sending = false, moved = true) }
                    } else {
                        _state.update { it.copy(sending = false, error = reopened ?: e) }
                        if (code == "evidence_invalid") evidence.invalidateTokens()
                    }
                }
            }
        }
    }

    companion object {
        private const val KEY_TEXT = "answer_text"
        private const val TYPING_BEAT_MS = 3000L
        private const val MAX_NAME = 40
    }
}
