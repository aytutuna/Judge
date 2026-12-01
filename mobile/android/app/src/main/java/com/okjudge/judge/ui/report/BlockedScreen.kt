package com.okjudge.judge.ui.report

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.okjudge.judge.core.api.ApiResult
import com.okjudge.judge.core.api.JudgeApi
import com.okjudge.judge.core.display.Errors
import com.okjudge.judge.core.display.UiError
import com.okjudge.judge.core.model.BlockRow
import com.okjudge.judge.i18n.LocalLang
import com.okjudge.judge.i18n.LocalStrings
import com.okjudge.judge.ui.components.GhostButton
import com.okjudge.judge.ui.components.TopBar
import com.okjudge.judge.ui.theme.JudgeShapes
import com.okjudge.judge.ui.theme.JudgeType
import com.okjudge.judge.ui.theme.Palette
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

data class BlockedUiState(
    val loading: Boolean = true,
    val failed: Boolean = false,
    val rows: List<BlockRow> = emptyList(),
    val busy: Boolean = false,
    val unblocked: Boolean = false,
    val error: UiError? = null,
)

class BlockedViewModel(private val api: JudgeApi) : ViewModel() {
    private val _state = MutableStateFlow(BlockedUiState())
    val state: StateFlow<BlockedUiState> = _state.asStateFlow()

    init {
        load()
    }

    fun load() {
        _state.update { it.copy(loading = true, failed = false) }
        viewModelScope.launch {
            when (val r = api.blocks()) {
                is ApiResult.Err -> _state.update { it.copy(loading = false, failed = true) }
                is ApiResult.Ok -> _state.update { it.copy(loading = false, rows = r.value.blocks) }
            }
        }
    }

    fun unblock(row: BlockRow) {
        if (_state.value.busy) return
        _state.update { it.copy(busy = true, error = null, unblocked = false) }
        viewModelScope.launch {
            when (val r = api.unblock(row.id)) {
                is ApiResult.Err -> _state.update { it.copy(busy = false, error = r.error) }
                is ApiResult.Ok -> _state.update { it.copy(busy = false, unblocked = true, rows = it.rows.filter { b -> b.id != row.id }) }
            }
        }
    }
}

object BlockedTags {
    const val EMPTY = "blocked.empty"
    const val UNBLOCK = "blocked.unblock"
    const val CONFIRM = "blocked.confirm"
    const val NOTICE = "blocked.notice"
    fun row(id: String) = "blocked.row.$id"
}

/** Settings > Blocked: who is blocked, and Unblock behind a confirm. */
@Composable
fun BlockedScreen(state: BlockedUiState, onUnblock: (BlockRow) -> Unit, onRetry: () -> Unit, onBack: () -> Unit, modifier: Modifier = Modifier) {
    val s = LocalStrings.current
    val lang = LocalLang.current
    var asking by remember { mutableStateOf<BlockRow?>(null) }
    Column(modifier.fillMaxSize()) {
        TopBar(onBack = onBack, backLabel = s.appTabSettings)
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState()),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Column(
                Modifier.widthIn(max = 640.dp).fillMaxWidth().padding(start = 20.dp, top = 8.dp, end = 20.dp, bottom = 24.dp),
                verticalArrangement = Arrangement.spacedBy(16.dp),
            ) {
                Text(s.blockListTitle, style = JudgeType.sectionTitle)
                if (state.unblocked) Text(s.blockUnblocked, style = JudgeType.footnote.copy(color = Palette.sageInk), modifier = Modifier.testTag(BlockedTags.NOTICE))
                state.error?.let {
                    val text = if (it is UiError.Api) s.blockUnblockFailed else Errors.message(it, s, lang)
                    Text(text, style = JudgeType.footnote.copy(color = Palette.danger), modifier = Modifier.testTag(BlockedTags.NOTICE))
                }
                when {
                    state.loading -> Text(s.respondLoading, style = JudgeType.body.copy(color = Palette.ink2))
                    state.failed -> {
                        Text(s.errorFallback, style = JudgeType.body.copy(color = Palette.danger))
                        GhostButton(s.appRetry, null, onRetry)
                    }
                    state.rows.isEmpty() -> Text(s.blockListEmpty, style = JudgeType.body.copy(color = Palette.ink2), modifier = Modifier.testTag(BlockedTags.EMPTY))
                    else -> Column(
                        Modifier
                            .fillMaxWidth()
                            .clip(JudgeShapes.block)
                            .background(Palette.paper)
                            .border(1.dp, Palette.line, JudgeShapes.block),
                    ) {
                        state.rows.forEachIndexed { i, row ->
                            if (i > 0) HorizontalDivider(color = Palette.line)
                            Row(
                                Modifier.fillMaxWidth().testTag(BlockedTags.row(row.id)).padding(horizontal = 16.dp, vertical = 10.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Column(Modifier.weight(1f)) {
                                    Text(row.label ?: s.blockListFrom, style = JudgeType.body)
                                    com.okjudge.judge.core.display.Errors.formatDate(lang, row.createdAt)?.let {
                                        Text(s.blockSince(it), style = JudgeType.footnote)
                                    }
                                }
                                TextButton(onClick = { asking = row }, enabled = !state.busy, modifier = Modifier.testTag(BlockedTags.UNBLOCK)) {
                                    Text(s.blockUnblock, color = Palette.ink)
                                }
                            }
                        }
                    }
                }
            }
        }
    }
    asking?.let { row ->
        AlertDialog(
            onDismissRequest = { asking = null },
            title = { Text(s.blockUnblockConfirm(row.label ?: s.blockListFrom), style = JudgeType.sectionTitle) },
            text = { Text(s.blockUnblockBody, style = JudgeType.body) },
            confirmButton = {
                TextButton(onClick = { asking = null; onUnblock(row) }, modifier = Modifier.testTag(BlockedTags.CONFIRM)) {
                    Text(s.blockUnblock, color = Palette.ink)
                }
            },
            dismissButton = { TextButton(onClick = { asking = null }) { Text(s.appCancel, color = Palette.ink) } },
            containerColor = Palette.paper,
        )
    }
}
