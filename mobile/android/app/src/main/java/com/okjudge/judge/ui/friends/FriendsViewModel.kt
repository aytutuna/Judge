package com.okjudge.judge.ui.friends

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.okjudge.judge.core.api.ApiResult
import com.okjudge.judge.core.api.JudgeApi
import com.okjudge.judge.core.display.UiError
import com.okjudge.judge.core.model.FriendCaseRow
import com.okjudge.judge.core.model.FriendCode
import com.okjudge.judge.core.model.FriendFound
import com.okjudge.judge.core.model.FriendRequests
import com.okjudge.judge.core.model.FriendsHome
import com.okjudge.judge.i18n.AppLang
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

enum class FriendsLoad { LOADING, READY, NEED_DOB, HELD, FAILED }

/** A line under the page after something happened: a toast in the web app. */
data class FriendNotice(val kind: Kind, val arg: String? = null, val error: UiError? = null, val call: FriendCall? = null) {
    enum class Kind { SAVED, SENT, SENT_CASE, NOW_FRIENDS, CODE_RESET, ACCEPTED, DECLINED, CANCELLED, REMOVED, CASE_DECLINED, ERROR }
}

data class FriendsUiState(
    val load: FriendsLoad = FriendsLoad.LOADING,
    val home: FriendsHome? = null,
    val requests: FriendRequests = FriendRequests(),
    val cases: List<FriendCaseRow> = emptyList(),
    val code: FriendCode? = null,
    /** Whether a code is on already (its value is only shown when it is made); null until known. */
    val codeActive: Boolean? = null,
    /** A write is in flight. */
    val busy: Boolean = false,
    val notice: FriendNotice? = null,
    /** Join or edit form: the last failure, and whether a name is free (null while unknown). */
    val profileError: UiError? = null,
    val profileSaved: Boolean = false,
    val available: Pair<String, Boolean>? = null,
    val leaveError: Boolean = false,
    /** The invite of a friend's case just opened; the shell goes to the invite screen with it. */
    val opened: String? = null,
) {
    val joined: Boolean get() = home?.profile != null
}

class FriendsViewModel(private val api: JudgeApi, private val lang: () -> AppLang) : ViewModel() {
    private val _state = MutableStateFlow(FriendsUiState())
    val state: StateFlow<FriendsUiState> = _state.asStateFlow()
    private var loading: Job? = null

    /** Reads the page again; [quiet] keeps what is shown meanwhile. */
    fun load(quiet: Boolean = false) {
        loading?.cancel()
        if (!quiet) _state.update { it.copy(load = FriendsLoad.LOADING) }
        loading = viewModelScope.launch {
            when (val home = api.friends(lang())) {
                is ApiResult.Err -> _state.update { it.copy(load = failure(home.error)) }
                is ApiResult.Ok -> {
                    val joined = home.value.profile != null
                    val requests = if (joined) (api.friendRequests() as? ApiResult.Ok)?.value else null
                    val cases = if (joined) (api.friendCases() as? ApiResult.Ok)?.value?.cases else null
                    _state.update {
                        it.copy(
                            load = FriendsLoad.READY,
                            home = home.value,
                            requests = requests ?: if (joined) it.requests else FriendRequests(),
                            cases = cases ?: if (joined) it.cases else emptyList(),
                        )
                    }
                }
            }
        }
    }

    private fun failure(error: UiError): FriendsLoad {
        val code = (error as? UiError.Api)?.takeIf { it.status == 403 }?.code
        return when (code) {
            "age_unconfirmed" -> FriendsLoad.NEED_DOB
            "age_blocked", "age_region", "age_parent_pending" -> FriendsLoad.HELD
            else -> FriendsLoad.FAILED
        }
    }

    fun clearNotice() = _state.update { it.copy(notice = null) }

    fun clearOpened() = _state.update { it.copy(opened = null) }

    private fun fail(call: FriendCall, error: UiError) =
        _state.update { it.copy(busy = false, notice = FriendNotice(FriendNotice.Kind.ERROR, error = error, call = call)) }

    /** Join (the first save) or change the username or the display name. An empty name clears it. */
    fun saveProfile(username: String, displayName: String) {
        val name = FriendRules.normalize(username)
        val shown = displayName.trim()
        if (_state.value.busy) return
        if (!FriendRules.usernameValid(name) || FriendRules.nameLength(shown) > FriendRules.NAME_MAX) return
        _state.update { it.copy(busy = true, profileError = null, profileSaved = false) }
        viewModelScope.launch {
            val current = _state.value.home?.profile
            // Sending the unchanged username would count as a change and start the wait.
            val sendName = name.takeIf { current == null || current.username != name }
            when (val r = withContext(NonCancellable) { api.saveFriendProfile(sendName, shown, lang()) }) {
                is ApiResult.Err -> _state.update { it.copy(busy = false, profileError = r.error) }
                is ApiResult.Ok -> {
                    _state.update { it.copy(busy = false, profileSaved = true, notice = FriendNotice(FriendNotice.Kind.SAVED)) }
                    load(quiet = true)
                }
            }
        }
    }

    fun profileShown() = _state.update { it.copy(profileSaved = false, profileError = null, available = null) }

    fun checkUsername(username: String) {
        val name = FriendRules.normalize(username)
        if (!FriendRules.usernameValid(name)) {
            _state.update { it.copy(available = null) }
            return
        }
        viewModelScope.launch {
            val free = (api.usernameFree(name) as? ApiResult.Ok)?.value?.available
            _state.update { it.copy(available = free?.let { f -> name to f }) }
        }
    }

    fun leave() {
        if (_state.value.busy) return
        _state.update { it.copy(busy = true, leaveError = false) }
        viewModelScope.launch {
            when (withContext(NonCancellable) { api.leaveFriends() }) {
                is ApiResult.Err -> _state.update { it.copy(busy = false, leaveError = true) }
                is ApiResult.Ok -> {
                    _state.update { FriendsUiState(load = FriendsLoad.READY, home = FriendsHome()) }
                    load(quiet = true)
                }
            }
        }
    }

    /** A new code kills the old one, so the page says so only when there was one. */
    fun makeCode() {
        if (_state.value.busy) return
        val had = _state.value.codeActive == true || _state.value.code != null
        _state.update { it.copy(busy = true) }
        viewModelScope.launch {
            when (val r = withContext(NonCancellable) { api.makeFriendCode() }) {
                is ApiResult.Err -> fail(FriendCall.CODE, r.error)
                is ApiResult.Ok -> _state.update {
                    it.copy(busy = false, code = r.value, codeActive = true, notice = if (had) FriendNotice(FriendNotice.Kind.CODE_RESET) else null)
                }
            }
        }
    }

    /** Reads whether a code is on, without making one. */
    fun checkCode() {
        viewModelScope.launch {
            (api.friendCodeActive() as? ApiResult.Ok)?.let { r -> _state.update { it.copy(codeActive = r.value.active) } }
        }
    }

    private fun act(call: FriendCall, kind: FriendNotice.Kind, run: suspend () -> ApiResult<*>) {
        if (_state.value.busy) return
        _state.update { it.copy(busy = true) }
        viewModelScope.launch {
            when (val r = withContext(NonCancellable) { run() }) {
                is ApiResult.Err -> {
                    fail(call, r.error)
                    if ((r.error as? UiError.Api)?.code == "not_found") load(quiet = true)
                }
                is ApiResult.Ok -> {
                    _state.update { it.copy(busy = false, notice = FriendNotice(kind)) }
                    load(quiet = true)
                }
            }
        }
    }

    fun accept(requestId: String) = act(FriendCall.REQUEST_ACTION, FriendNotice.Kind.ACCEPTED) { api.acceptFriendRequest(requestId) }
    fun decline(requestId: String) = act(FriendCall.REQUEST_ACTION, FriendNotice.Kind.DECLINED) { api.declineFriendRequest(requestId) }
    fun cancel(requestId: String) = act(FriendCall.REQUEST_ACTION, FriendNotice.Kind.CANCELLED) { api.cancelFriendRequest(requestId) }
    fun unfriend(friendshipId: String) = act(FriendCall.REQUEST_ACTION, FriendNotice.Kind.REMOVED) { api.removeFriend(friendshipId) }
    fun declineCase(deliveryId: String) = act(FriendCall.OPEN_CASE, FriendNotice.Kind.CASE_DECLINED) { api.declineFriendCase(deliveryId) }

    /** Sends one of the account's waiting cases to a friend from the list. */
    fun sendCase(friendshipId: String, username: String, caseId: String) {
        if (_state.value.busy) return
        _state.update { it.copy(busy = true) }
        viewModelScope.launch {
            when (val r = withContext(NonCancellable) { api.sendCaseToFriend(caseId, friendshipId) }) {
                is ApiResult.Err -> fail(FriendCall.SEND, r.error)
                is ApiResult.Ok -> _state.update { it.copy(busy = false, notice = FriendNotice(FriendNotice.Kind.SENT_CASE, username)) }
            }
        }
    }

    /** Opens a friend's case: the answer is the normal invite, where "Answer as" still takes the seat. */
    fun openCase(deliveryId: String) {
        if (_state.value.busy) return
        _state.update { it.copy(busy = true) }
        viewModelScope.launch {
            when (val r = withContext(NonCancellable) { api.openFriendCase(deliveryId) }) {
                is ApiResult.Err -> {
                    fail(FriendCall.OPEN_CASE, r.error)
                    load(quiet = true)
                }
                is ApiResult.Ok -> _state.update { it.copy(busy = false, opened = r.value.invite.takeIf { t -> t.isNotEmpty() }) }
            }
        }
    }

    /** A blocked or reported person leaves the lists: read them again. */
    fun refreshed() = load(quiet = true)
}

data class AddFriendUiState(
    val searching: Boolean = false,
    val found: FriendFound? = null,
    /** The search ran and found nobody. */
    val none: Boolean = false,
    val error: UiError? = null,
    val errorCall: FriendCall? = null,
    val sending: Boolean = false,
    /** What a request or lookup ended with: sent, or friends at once. */
    val result: Result? = null,
    /** The code that was looked up, when [found] came from one. */
    val viaCode: String? = null,
) {
    sealed interface Result {
        data object Sent : Result
        data class NowFriends(val username: String) : Result
    }
}

/** The Add a friend sheet: an exact username, or a friend code. */
class AddFriendViewModel(private val api: JudgeApi, private val self: String?) : ViewModel() {
    private val _state = MutableStateFlow(AddFriendUiState())
    val state: StateFlow<AddFriendUiState> = _state.asStateFlow()

    private var readJob: Job? = null

    /** Bumped by reset(): a write that finishes later no longer touches the state. */
    private var generation = 0

    /** The sheet was closed: the next one starts empty, and an answer still on its way is dropped. */
    fun reset() {
        readJob?.cancel()
        generation++
        _state.value = AddFriendUiState()
    }

    fun search(query: String) {
        val name = FriendRules.normalize(query)
        if (name.isEmpty() || _state.value.searching) return
        _state.update { AddFriendUiState(searching = true) }
        readJob = viewModelScope.launch {
            when (val r = api.findFriend(name)) {
                is ApiResult.Err -> _state.update { AddFriendUiState(error = r.error, errorCall = FriendCall.SEARCH) }
                is ApiResult.Ok -> {
                    val hit = r.value.results.firstOrNull()
                    _state.update { AddFriendUiState(found = hit, none = hit == null) }
                }
            }
        }
    }

    fun lookup(code: String) {
        val text = code.trim()
        if (text.isEmpty() || _state.value.searching) return
        _state.update { AddFriendUiState(searching = true) }
        readJob = viewModelScope.launch {
            when (val r = api.lookupFriendCode(text)) {
                is ApiResult.Err -> _state.update { AddFriendUiState(error = r.error, errorCall = FriendCall.CODE) }
                is ApiResult.Ok -> _state.update { AddFriendUiState(found = r.value, viaCode = text) }
            }
        }
    }

    /** Sends the request to [AddFriendUiState.found], by code when it was found by one. */
    fun send() {
        val s = _state.value
        val found = s.found ?: return
        if (s.sending) return
        _state.update { it.copy(sending = true, error = null) }
        val gen = generation
        viewModelScope.launch {
            val r = withContext(NonCancellable) {
                if (s.viaCode != null) api.sendFriendRequest(code = s.viaCode) else api.sendFriendRequest(username = found.username)
            }
            if (gen != generation) return@launch
            when (r) {
                is ApiResult.Err -> _state.update { it.copy(sending = false, error = r.error, errorCall = if (s.viaCode != null) FriendCall.REQUEST_CODE else FriendCall.REQUEST) }
                is ApiResult.Ok -> _state.update {
                    it.copy(
                        sending = false,
                        result = if (r.value.state == "friends") AddFriendUiState.Result.NowFriends(found.username) else AddFriendUiState.Result.Sent,
                    )
                }
            }
        }
    }

    /** Accepts the request that person already sent (a search result has no request id, so it is looked up). */
    fun accept() {
        if (_state.value.sending) return
        val name = _state.value.found?.username ?: return
        _state.update { it.copy(sending = true, error = null) }
        val gen = generation
        viewModelScope.launch {
            val r = withContext(NonCancellable) {
                val id = (api.friendRequests() as? ApiResult.Ok)?.value?.incoming?.firstOrNull { it.username == name }?.id
                if (id == null) null else api.acceptFriendRequest(id)
            }
            if (gen != generation) return@launch
            when (r) {
                null -> _state.update { it.copy(sending = false, error = UiError.Api("not_found", 404), errorCall = FriendCall.REQUEST_ACTION) }
                is ApiResult.Err -> _state.update { it.copy(sending = false, error = r.error, errorCall = FriendCall.REQUEST_ACTION) }
                is ApiResult.Ok -> _state.update { it.copy(sending = false, result = AddFriendUiState.Result.NowFriends(name)) }
            }
        }
    }

    fun isSelf(username: String): Boolean = self != null && FriendRules.normalize(username) == self
}
