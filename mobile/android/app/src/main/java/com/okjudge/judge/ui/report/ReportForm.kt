package com.okjudge.judge.ui.report

import com.okjudge.judge.core.api.ApiResult
import com.okjudge.judge.core.api.JudgeApi
import com.okjudge.judge.core.display.UiError
import com.okjudge.judge.core.model.BlockTarget
import com.okjudge.judge.core.model.REPORT_NOTE_MAX
import com.okjudge.judge.core.model.ReportTarget
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

data class ReportUiState(
    val reason: String? = null,
    val note: String = "",
    val sending: Boolean = false,
    val sent: Boolean = false,
    val error: UiError? = null,
) {
    val canSend: Boolean get() = reason != null && !sending
}

/** One report in progress: the reason, an optional note, and the send. */
class ReportForm(
    private val api: JudgeApi,
    val target: ReportTarget,
    private val scope: CoroutineScope,
    initial: ReportUiState = ReportUiState(),
) {
    private val _state = MutableStateFlow(initial)
    val state: StateFlow<ReportUiState> = _state.asStateFlow()

    fun pick(reason: String) = _state.update { it.copy(reason = reason, error = null) }

    fun note(text: String) = _state.update { it.copy(note = text.take(REPORT_NOTE_MAX)) }

    fun send() {
        val s = _state.value
        val reason = s.reason ?: return
        if (s.sending || s.sent) return
        _state.update { it.copy(sending = true, error = null) }
        scope.launch {
            when (val r = api.report(target, reason, s.note.trim().ifEmpty { null })) {
                is ApiResult.Err -> _state.update { it.copy(sending = false, error = r.error) }
                is ApiResult.Ok -> _state.update { it.copy(sending = false, sent = true) }
            }
        }
    }
}

data class BlockUiState(val sending: Boolean = false, val done: Boolean = false, val error: UiError? = null)

/** What the confirm asks about: [name] is the username or the side's label. */
data class BlockAsk(val target: BlockTarget, val name: String) {
    val fromCase: Boolean get() = target is BlockTarget.Side
}

class BlockForm(private val api: JudgeApi, val ask: BlockAsk, private val scope: CoroutineScope) {
    private val _state = MutableStateFlow(BlockUiState())
    val state: StateFlow<BlockUiState> = _state.asStateFlow()

    fun block() {
        if (_state.value.sending || _state.value.done) return
        _state.update { BlockUiState(sending = true) }
        scope.launch {
            when (val r = api.block(ask.target)) {
                is ApiResult.Err -> _state.update { BlockUiState(error = r.error) }
                is ApiResult.Ok -> _state.update { BlockUiState(done = true) }
            }
        }
    }
}

/** What the open report sheet is about; [name] is the username for a person. */
data class ReportAsk(val target: ReportTarget, val name: String? = null)
