package com.okjudge.judge.ui.settings

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.okjudge.judge.core.api.ApiResult
import com.okjudge.judge.core.api.JudgeApi
import com.okjudge.judge.core.model.EventSwitch
import com.okjudge.judge.core.model.PushSettings
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/** A row of the Notifications page and the server events it switches. Friend requests carry the accepted notice too. */
enum class NotifyRow(val events: List<String>) {
    ANSWERED(listOf("answered")),
    VERDICT(listOf("verdict")),
    FAILED(listOf("failed")),
    FRIEND_REQUEST(listOf("friend_request", "accepted")),
    FRIEND_CASE(listOf("friend_case")),
}

enum class Channel { PUSH, EMAIL }

data class NotificationsUiState(
    val loading: Boolean = true,
    val failed: Boolean = false,
    val settings: PushSettings = PushSettings(),
    val saveFailed: Boolean = false,
) {
    /** A row is on only when every event it covers is on. */
    fun on(row: NotifyRow, channel: Channel): Boolean = row.events.all { e ->
        val sw = settings.events[e] ?: EventSwitch()
        if (channel == Channel.PUSH) sw.push else sw.email
    }
}

class NotificationsViewModel(private val api: JudgeApi) : ViewModel() {
    private val _state = MutableStateFlow(NotificationsUiState())
    val state: StateFlow<NotificationsUiState> = _state.asStateFlow()

    init {
        load()
    }

    fun load() {
        _state.update { it.copy(loading = true, failed = false) }
        viewModelScope.launch {
            when (val r = api.pushSettings()) {
                is ApiResult.Err -> _state.update { it.copy(loading = false, failed = true) }
                is ApiResult.Ok -> _state.update { it.copy(loading = false, settings = r.value) }
            }
        }
    }

    /** Flips one switch at once and tells the server; a failed save puts it back. */
    fun set(row: NotifyRow, channel: Channel, on: Boolean) {
        val before = _state.value.settings
        val changed = row.events.associateWith { e ->
            val sw = before.events[e] ?: EventSwitch()
            if (channel == Channel.PUSH) sw.copy(push = on) else sw.copy(email = on)
        }
        _state.update { it.copy(settings = before.copy(events = before.events + changed), saveFailed = false) }
        save(before) { api.changePushSettings(events = changed) }
    }

    fun setBadge(on: Boolean) {
        val before = _state.value.settings
        _state.update { it.copy(settings = before.copy(badge = on), saveFailed = false) }
        save(before) { api.changePushSettings(badge = on) }
    }

    private fun save(before: PushSettings, call: suspend () -> ApiResult<PushSettings>) {
        viewModelScope.launch {
            when (val r = call()) {
                is ApiResult.Err -> _state.update { it.copy(settings = before, saveFailed = true) }
                is ApiResult.Ok -> _state.update { it.copy(settings = r.value) }
            }
        }
    }
}
