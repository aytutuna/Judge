package com.okjudge.judge.ui.friends

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.okjudge.judge.core.api.ApiResult
import com.okjudge.judge.core.api.JudgeApi
import com.okjudge.judge.core.display.UiError
import com.okjudge.judge.core.model.FriendRow
import com.okjudge.judge.core.model.SentDelivery
import com.okjudge.judge.i18n.AppLang
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

data class SendToFriendUiState(
    val loading: Boolean = true,
    val failed: Boolean = false,
    val friends: List<FriendRow> = emptyList(),
    /** Deliveries of this case by the friend's username. */
    val sent: Map<String, SentDelivery> = emptyMap(),
    val busy: Boolean = false,
    /** The last thing that happened, for the line under the list. */
    val notice: Notice? = null,
    val error: UiError? = null,
) {
    sealed interface Notice {
        data class Sent(val username: String) : Notice
        data object Withdrawn : Notice
    }
}

/** "Send to a friend" on a case that waits for answers: the friends, and who already has it. */
class SendToFriendViewModel(private val api: JudgeApi, private val caseId: String, private val lang: () -> AppLang) : ViewModel() {
    private val _state = MutableStateFlow(SendToFriendUiState())
    val state: StateFlow<SendToFriendUiState> = _state.asStateFlow()

    private var loaded = false
    private var readJob: Job? = null

    /** Bumped by clear(): a write that finishes later no longer touches the state. */
    private var generation = 0

    init {
        load()
    }

    /** The dialog was closed: nothing of this case or this friend list stays in memory. */
    fun clear() {
        readJob?.cancel()
        generation++
        _state.value = SendToFriendUiState()
        loaded = false
    }

    /** The dialog opened again: read the friends and deliveries afresh if they were cleared. */
    fun ensureLoaded() {
        if (!loaded) load()
    }

    fun load() {
        loaded = true
        _state.update { it.copy(loading = true, failed = false) }
        readJob = viewModelScope.launch {
            val home = api.friends(lang())
            if (home !is ApiResult.Ok) {
                _state.update { it.copy(loading = false, failed = true) }
                return@launch
            }
            val sent = (api.sentToFriends(caseId) as? ApiResult.Ok)?.value?.sent.orEmpty()
            _state.update { it.copy(loading = false, friends = home.value.friends, sent = sent.associateBy { d -> d.friend }) }
        }
    }

    fun send(friend: FriendRow) {
        if (_state.value.busy) return
        _state.update { it.copy(busy = true, error = null, notice = null) }
        val gen = generation
        viewModelScope.launch {
            when (val r = withContext(NonCancellable) { api.sendCaseToFriend(caseId, friend.id) }) {
                is ApiResult.Err -> if (gen == generation) _state.update { it.copy(busy = false, error = r.error) }
                is ApiResult.Ok -> {
                    val sent = (api.sentToFriends(caseId) as? ApiResult.Ok)?.value?.sent
                    // A hidden recipient is not in the list: still shown as sent.
                    val kept = sent?.associateBy { d -> d.friend }
                        ?: (withDelivery(friend.username, r.value.id))
                    if (gen == generation) _state.update { it.copy(busy = false, sent = kept, notice = SendToFriendUiState.Notice.Sent(friend.username)) }
                }
            }
        }
    }

    private fun withDelivery(username: String, id: String): Map<String, SentDelivery> =
        _state.value.sent + (username to SentDelivery(id = id, friend = username))

    fun withdraw(delivery: SentDelivery) {
        if (_state.value.busy) return
        _state.update { it.copy(busy = true, error = null, notice = null) }
        val gen = generation
        viewModelScope.launch {
            when (val r = withContext(NonCancellable) { api.withdrawFromFriend(caseId, delivery.id) }) {
                is ApiResult.Err -> if (gen == generation) _state.update { it.copy(busy = false, error = r.error) }
                is ApiResult.Ok -> if (gen == generation) _state.update {
                    it.copy(busy = false, sent = it.sent - delivery.friend, notice = SendToFriendUiState.Notice.Withdrawn)
                }
            }
        }
    }
}
