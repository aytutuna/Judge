package com.okjudge.judge.ui.settings

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.okjudge.judge.core.api.ApiResult
import com.okjudge.judge.core.api.JudgeApi
import com.okjudge.judge.core.model.EventChange
import com.okjudge.judge.core.model.EventSwitch
import com.okjudge.judge.core.model.PushSettings
import kotlinx.coroutines.Job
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

    /** What the server last said; a failed save goes back to it. */
    private var confirmed = PushSettings()
    private var saving: Job? = null

    init {
        load()
    }

    fun load() {
        _state.update { it.copy(loading = true, failed = false) }
        viewModelScope.launch {
            when (val r = api.pushSettings()) {
                is ApiResult.Err -> _state.update { it.copy(loading = false, failed = true) }
                is ApiResult.Ok -> {
                    confirmed = r.value
                    _state.update { it.copy(loading = false, settings = r.value) }
                }
            }
        }
    }

    /** Flips one switch at once; saves go one at a time and each sends the latest state. */
    fun set(row: NotifyRow, channel: Channel, on: Boolean) {
        val now = _state.value.settings
        val changed = row.events.associateWith { e ->
            val sw = now.events[e] ?: EventSwitch()
            if (channel == Channel.PUSH) sw.copy(push = on) else sw.copy(email = on)
        }
        _state.update { it.copy(settings = now.copy(events = now.events + changed), saveFailed = false) }
        flush()
    }

    fun setBadge(on: Boolean) {
        _state.update { it.copy(settings = it.settings.copy(badge = on), saveFailed = false) }
        flush()
    }

    private fun flush() {
        if (saving?.isActive == true) return
        saving = viewModelScope.launch {
            while (true) {
                val want = _state.value.settings
                val events = changes(confirmed, want)
                val badge = want.badge.takeIf { it != confirmed.badge }
                if (events.isEmpty() && badge == null) break
                when (val r = api.changePushSettings(events = events.takeIf { it.isNotEmpty() }, badge = badge)) {
                    is ApiResult.Err -> {
                        _state.update { it.copy(settings = confirmed, saveFailed = true) }
                        break
                    }
                    is ApiResult.Ok -> {
                        confirmed = r.value
                        // A tap made while this one was in flight stays on screen and goes out next.
                        if (_state.value.settings == want) _state.update { it.copy(settings = r.value) }
                    }
                }
            }
        }
    }

    private fun changes(from: PushSettings, to: PushSettings): Map<String, EventChange> {
        val out = linkedMapOf<String, EventChange>()
        for ((name, sw) in to.events) {
            val old = from.events[name] ?: EventSwitch()
            if (sw != old) out[name] = EventChange(push = sw.push.takeIf { it != old.push }, email = sw.email.takeIf { it != old.email })
        }
        return out
    }
}
