package com.okjudge.judge.ui.history

import kotlinx.coroutines.CancellationException
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.okjudge.judge.core.api.ApiResult
import com.okjudge.judge.core.api.JudgeApi
import com.okjudge.judge.core.data.HistoryRepository
import com.okjudge.judge.core.data.SavedVerdict
import com.okjudge.judge.core.data.isoMillis
import com.okjudge.judge.core.display.UiError
import com.okjudge.judge.core.model.HistoryItem
import com.okjudge.judge.core.model.HistoryOrder
import com.okjudge.judge.core.model.HistoryPage
import com.okjudge.judge.core.model.HistoryState
import com.okjudge.judge.core.model.LiveState
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/** A row of the menu's lists: one from the account, or a verdict the account doesn't have that is kept on this phone. */
sealed interface HistoryEntry {
    val key: String
    val at: String

    data class Account(val item: HistoryItem) : HistoryEntry {
        override val key: String get() = item.key
        override val at: String get() = item.at
    }

    data class Phone(val verdict: SavedVerdict) : HistoryEntry {
        override val key: String get() = "v:${verdict.id}"
        override val at: String = isoMillis(verdict.createdAt)
    }

    /** The menu can remove it: phone rows, and account rows whose own page offers Remove. */
    val removable: Boolean get() = when (this) {
        is Account -> item.removable
        is Phone -> true
    }

    /** A case, sent or received; the rest are verdicts. */
    val isCase: Boolean get() = this is Account && item.isCase

    /** The id of one of the viewer's own links that still waits on someone; those rows are read live. */
    val waitingLinkId: String? get() = (this as? Account)?.item?.takeIf { it.isCase && !it.isRespondent && it.historyState == HistoryState.WAITING }?.id
}

/**
 * The account's rows and the phone's own, newest first. A row the viewer
 * removed is left out; one the other side removed stays, as it tells them
 * something. A phone row older than [cutoff] (the last account row loaded this session) waits until the
 * account's list is loaded that far: the account may have it.
 */
fun mergeHistory(cached: List<HistoryItem>, saved: List<SavedVerdict>, user: String?, cutoff: String? = null): List<HistoryEntry> {
    val listed = cached.map { it.key }.toSet()
    val phone = saved
        .filter { (it.ownerUserId == null || it.ownerUserId == user) && "v:${it.id}" !in listed }
        .map { HistoryEntry.Phone(it) }
        .filter { cutoff == null || it.at >= cutoff }
    val shown = cached.filter { it.historyState != HistoryState.REMOVED }
    return (shown.map { HistoryEntry.Account(it) } + phone).sortedWith { x, y -> HistoryOrder.compare(x.at to x.key, y.at to y.key) }
}

/** Paging of the account's list in this session. */
data class HistoryPaging(
    val loading: Boolean = false,
    val failed: Boolean = false,
    /** The cursor of the next page; null once there is none (or before the first load). */
    val next: String? = null,
    val loadingMore: Boolean = false,
    /** The last row loaded this session. */
    val last: HistoryItem? = null,
    /** Key of the newest row loaded, to tell a page 1 that joins the list from one with a gap. */
    val top: String? = null,
    val loadedAll: Boolean = false,
    /** When page 1 was last loaded; null: not this session. */
    val loadedAt: Long? = null,
) {
    /** Phone rows older than this wait (see [mergeHistory]); null shows them all. */
    val cutoff: String? get() = if (loadedAt == null || loadedAll) null else last?.at
}

sealed interface HistoryNotice {
    data object Offline : HistoryNotice
    data class RemoveFailed(val count: Int) : HistoryNotice
    data class RateLimited(val error: UiError) : HistoryNotice
    data object OpenFailed : HistoryNotice
    data object LoadMoreFailed : HistoryNotice
}

/**
 * The Verdicts list: the account's rows from GET /api/v1/me/history, cached
 * on the phone (shown at once and offline, the server wins on refresh),
 * plus verdicts kept only on this phone. [user] is the account the list
 * belongs to (null signed out); [syncOn] says the server offers the list.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class HistoryViewModel(
    private val history: HistoryRepository,
    private val api: JudgeApi,
    private val user: StateFlow<String?>,
    private val syncOn: () -> Boolean,
    private val clock: () -> Long = System::currentTimeMillis,
) : ViewModel() {
    private val _paging = MutableStateFlow(HistoryPaging())
    val paging: StateFlow<HistoryPaging> = _paging.asStateFlow()

    private val _notice = MutableStateFlow<HistoryNotice?>(null)
    val notice: StateFlow<HistoryNotice?> = _notice.asStateFlow()

    private val _live = MutableStateFlow<Map<String, LiveState>>(emptyMap())

    /** The menu's waiting link rows by case id: typing or opened, else waiting. */
    val live: StateFlow<Map<String, LiveState>> = _live.asStateFlow()

    private var seenAnswered: Map<String, Int> = emptyMap()

    /** Null until the first read from the database. */
    val entries: StateFlow<List<HistoryEntry>?> = user.flatMapLatest { id ->
        val cached = if (id == null) flowOf(emptyList()) else history.observeCached(id)
        combine(cached, history.observeAll(), _paging) { rows, saved, paging -> mergeHistory(rows, saved, id, paging.cutoff) }
    }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), null)

    init {
        viewModelScope.launch {
            var seen: String? = null
            user.collect { id ->
                if (id != seen) {
                    seen = id
                    _paging.value = HistoryPaging()
                    refresh(force = true)
                }
            }
        }
    }

    /** Page 1 again, at most once a minute unless [force]d. */
    fun refresh(force: Boolean = false) {
        val id = user.value ?: return
        val p = _paging.value
        if (!syncOn() || p.loading) return
        if (!force && p.loadedAt != null && clock() - p.loadedAt < REFRESH_MS) return
        _paging.update { it.copy(loading = true, failed = false) }
        viewModelScope.launch {
            when (val res = api.history(LIMIT)) {
                is ApiResult.Ok -> {
                    if (user.value != id) return@launch
                    val page = res.value
                    history.applyPage(id, page, above = null)
                    _paging.update { now -> afterFirstPage(now, page) }
                }
                is ApiResult.Err -> _paging.update { it.copy(loading = false, failed = true) }
            }
        }
    }

    /** Page 1 reloaded keeps what Show more loaded below it. */
    private fun afterFirstPage(now: HistoryPaging, page: HistoryPage): HistoryPaging {
        val pageLast = page.items.lastOrNull()
        val top = page.items.firstOrNull()?.key
        // Once everything is loaded, a page 1 full of new rows only joins the list if it reaches the old top.
        val deeper = now.loadedAt != null && page.next != null &&
            now.last != null && pageLast != null && HistoryOrder.compare(pageLast.at to pageLast.key, now.last.at to now.last.key) < 0 &&
            (!now.loadedAll || page.items.any { it.key == now.top })
        if (deeper) return now.copy(loading = false, failed = false, top = top, loadedAt = clock())
        return HistoryPaging(next = page.next, last = pageLast, top = top, loadedAll = page.next == null, loadedAt = clock())
    }

    fun loadMore() {
        val p = _paging.value
        if (p.loading || p.loadingMore) return
        viewModelScope.launch { loadNext() }
    }

    /** Every page of the account's list, for Remove all; stops at the first page that fails. */
    suspend fun loadAll() {
        while (loadNext()) Unit
    }

    /**
     * Every page, then the rows the list holds, read from the database and merged here, so the
     * answer does not wait on [entries] catching up with the last page.
     */
    suspend fun loadAllEntries(): List<HistoryEntry> {
        loadAll()
        val id = user.value
        val cached = if (id == null) emptyList() else history.observeCached(id).first()
        return mergeHistory(cached, history.observeAll().first(), id, _paging.value.cutoff)
    }

    /** One more page; false when there is none or it failed. */
    private suspend fun loadNext(): Boolean {
        val id = user.value ?: return false
        _paging.first { !it.loading && !it.loadingMore }
        val p = _paging.value
        val cursor = p.next ?: return false
        _paging.update { it.copy(loadingMore = true) }
        if (_notice.value == HistoryNotice.LoadMoreFailed) _notice.value = null
        val res = try {
            api.history(LIMIT, cursor)
        } catch (e: CancellationException) {
            _paging.update { it.copy(loadingMore = false) }
            throw e
        }
        return when (res) {
            is ApiResult.Ok -> {
                if (user.value != id) return false
                history.applyPage(id, res.value, above = p.last)
                _paging.update {
                    it.copy(loadingMore = false, next = res.value.next, last = res.value.items.lastOrNull() ?: it.last, loadedAll = res.value.next == null)
                }
                true
            }
            is ApiResult.Err -> {
                _paging.update { it.copy(loadingMore = false) }
                _notice.value = HistoryNotice.LoadMoreFailed
                false
            }
        }
    }

    /**
     * Removes [picked]: account rows through the server (as each one's page
     * does), phone rows from the phone. [done] gets the keys that failed, which
     * stay picked.
     */
    fun remove(picked: List<HistoryEntry>, done: (Set<String>) -> Unit = {}) {
        val id = user.value
        viewModelScope.launch {
            _notice.value = null
            picked.filterIsInstance<HistoryEntry.Phone>().forEach { history.delete(it.verdict.id) }
            val failed = linkedSetOf<String>()
            var offline = false
            var limited: UiError? = null
            var stale = false
            for (entry in picked.filterIsInstance<HistoryEntry.Account>()) {
                if (offline || limited != null || id == null) {
                    failed += entry.key
                    continue
                }
                val error = removeOne(entry.item)
                when {
                    error == null -> markRemoved(id, entry.item)
                    error == UiError.Offline -> {
                        offline = true
                        failed += entry.key
                    }
                    error is UiError.Api && (error.code == "rate_limited" || error.status == 429) -> {
                        limited = error
                        failed += entry.key
                    }
                    // Removed meanwhile (or not this account's any more): the list catches up.
                    error is UiError.Api && error.code in GONE -> stale = true
                    else -> failed += entry.key
                }
            }
            _notice.value = when {
                offline -> HistoryNotice.Offline
                limited != null -> HistoryNotice.RateLimited(limited)
                failed.isNotEmpty() -> HistoryNotice.RemoveFailed(failed.size)
                else -> null
            }
            if (stale) refresh(force = true)
            done(failed)
        }
    }

    private suspend fun removeOne(item: HistoryItem): UiError? {
        val res: ApiResult<*> = when {
            !item.isCase -> api.removeVerdict(item.id)
            item.isRespondent -> item.inviteToken?.let { api.removeAnsweredCase(it) } ?: return UiError.Unknown
            else -> api.removeCase(item.id)
        }
        return (res as? ApiResult.Err)?.error
    }

    private suspend fun markRemoved(user: String, item: HistoryItem) {
        val removed = item.copy(
            state = HistoryState.REMOVED.raw,
            removed = true,
            removable = false,
            yourMove = false,
            verdict = null,
            contextAdded = false,
            headline = null,
            excerpt = null,
            nameMap = emptyList(),
            expiresAt = null,
        )
        history.updateCached(user, removed)
        if (!item.isCase) history.delete(item.id)
    }

    /** An account verdict: opens from the phone when kept there, else it is read from the account first. */
    fun openVerdict(item: HistoryItem, onFailed: () -> Unit = {}, onReady: (String) -> Unit) {
        val id = user.value ?: return
        viewModelScope.launch {
            _notice.value = null
            if (history.observe(item.id).first() != null) return@launch onReady(item.id)
            val mine = api.mineVerdict(item.id)
            if (mine is ApiResult.Ok && mine.value.result != null) {
                history.keep(id, item, mine.value)
                onReady(item.id)
            } else {
                _notice.value = HistoryNotice.OpenFailed
                onFailed()
            }
        }
    }

    /**
     * GET /api/v1/cases/live once for the open menu's link rows. A case that was in the previous response and
     * left it, or gained an answered side, has changed state for real: the history is read again. A waiting case
     * that never made the capped list is not a change.
     */
    suspend fun pollLive() {
        val res = api.liveCases() as? ApiResult.Ok ?: return
        val byId = res.value.cases.associateBy { it.id }
        val answered = byId.mapValues { (_, c) -> c.sides.count { it.liveState == LiveState.ANSWERED } }
        val changed = seenAnswered.any { (id, n) -> id !in byId || answered.getValue(id) > n }
        seenAnswered = answered
        _live.value = byId.mapValues { (_, c) -> LiveState.forRow(c.sides) }
        if (changed) refresh(force = true)
    }

    fun clearLive() {
        _live.value = emptyMap()
        seenAnswered = emptyMap()
    }

    fun clearNotice() {
        _notice.value = null
    }

    companion object {
        const val LIMIT = 20
        const val REFRESH_MS = 60_000L
        const val POLL_MS = 20_000L
        const val LIVE_POLL_MS = 3_000L
        private val GONE = setOf("not_found", "removed")
    }
}
