package com.okjudge.judge.ui.friends

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import com.okjudge.judge.core.model.FriendFound
import com.okjudge.judge.core.model.FriendRow
import com.okjudge.judge.i18n.LocalLang
import com.okjudge.judge.i18n.LocalStrings
import com.okjudge.judge.ui.components.GhostButton
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.ui.draw.clip
import com.okjudge.judge.ui.components.TextAction
import com.okjudge.judge.ui.components.FormField
import com.okjudge.judge.ui.components.OverflowMenu
import com.okjudge.judge.ui.components.PrimaryButton
import com.okjudge.judge.ui.components.SheetHeader
import com.okjudge.judge.ui.theme.JudgeShapes
import com.okjudge.judge.ui.components.SheetDialog
import com.okjudge.judge.ui.theme.JudgeType
import com.okjudge.judge.ui.theme.Palette

object FriendSheetTags {
    const val SEARCH_FIELD = "addFriend.field"
    const val SEARCH = "addFriend.search"
    const val ENTER_CODE = "addFriend.enterCode"
    const val CODE_FIELD = "addFriend.codeField"
    const val CODE_SUBMIT = "addFriend.codeSubmit"
    const val NONE = "addFriend.none"
    const val ERROR = "addFriend.error"
    const val RESULT = "addFriend.result"
    const val SEND = "addFriend.send"
    const val ACCEPT = "addFriend.accept"
    const val BADGE = "addFriend.badge"
    const val SELF = "addFriend.self"
    const val BLOCK = "addFriend.block"
    const val REPORT = "addFriend.report"
    const val DONE = "addFriend.done"
    const val SEND_LOADING = "sendFriend.loading"
    const val SEND_EMPTY = "sendFriend.empty"
    const val SEND_ERROR = "sendFriend.error"
    const val SEND_NOTICE = "sendFriend.notice"
    fun send(username: String) = "sendFriend.send.$username"
    fun withdraw(username: String) = "sendFriend.withdraw.$username"
}

/** The Add a friend sheet in a dialog; [AddFriendSheet] is the content. */
@Composable
fun AddFriendDialog(
    state: AddFriendUiState,
    isSelf: (String) -> Boolean,
    onSearch: (String) -> Unit,
    onLookup: (String) -> Unit,
    onSend: () -> Unit,
    onAccept: () -> Unit,
    onDismiss: () -> Unit,
    atFriendCap: Boolean = false,
    onBlock: (FriendFound) -> Unit = {},
    onReport: (FriendFound) -> Unit = {},
    canAccept: Boolean = true,
) {
    SheetDialog(onDismiss) { AddFriendSheet(state, isSelf, onSearch, onLookup, onSend, onAccept, onDismiss, atFriendCap, onBlock, onReport, canAccept) }
}

/** An exact username, or a friend code behind "Have a code?". */
@Composable
fun AddFriendSheet(
    state: AddFriendUiState,
    isSelf: (String) -> Boolean,
    onSearch: (String) -> Unit,
    onLookup: (String) -> Unit,
    onSend: () -> Unit,
    onAccept: () -> Unit,
    onDismiss: () -> Unit,
    atFriendCap: Boolean = false,
    onBlock: (FriendFound) -> Unit = {},
    onReport: (FriendFound) -> Unit = {},
    canAccept: Boolean = true,
) {
    val s = LocalStrings.current
    val lang = LocalLang.current
    var query by rememberSaveable { mutableStateOf("") }
    var code by rememberSaveable { mutableStateOf("") }
    var byCode by rememberSaveable { mutableStateOf(false) }
    Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(16.dp)) {
        SheetHeader(s.friendsAdd, s.appClose, onDismiss, FriendSheetTags.DONE)
        val result = state.result
        if (result != null) {
            val text = when (result) {
                AddFriendUiState.Result.Sent -> s.friendsSentToast
                is AddFriendUiState.Result.NowFriends -> s.friendsNowFriends(result.username)
            }
            Text(text, style = JudgeType.body, modifier = Modifier.testTag(FriendSheetTags.RESULT))
        } else {
            FormField(
                label = s.friendsSearchLabel,
                value = query,
                onChange = { query = it },
                placeholder = s.friendsSearchPlaceholder,
                tag = FriendSheetTags.SEARCH_FIELD,
                trailing = {
                    GhostButton(s.friendsSearch, null, { onSearch(query) }, Modifier.testTag(FriendSheetTags.SEARCH), enabled = query.isNotBlank() && !state.searching)
                },
            )
            if (!byCode) {
                TextAction(s.friendsCodeEnter, { byCode = true }, Modifier.offset(x = (-10).dp).testTag(FriendSheetTags.ENTER_CODE))
            } else {
                FormField(
                    label = s.friendsCodeEntryLabel,
                    value = code,
                    onChange = { code = it },
                    tag = FriendSheetTags.CODE_FIELD,
                    trailing = {
                        GhostButton(s.friendsCodeEntrySubmit, null, { onLookup(code) }, Modifier.testTag(FriendSheetTags.CODE_SUBMIT), enabled = code.isNotBlank() && !state.searching)
                    },
                )
            }
            if (state.searching) CircularProgressIndicator(Modifier.padding(4.dp), color = Palette.ink, strokeWidth = 2.dp)
            if (state.none) Text(s.friendsNotFound, style = JudgeType.body.copy(color = Palette.muted), modifier = Modifier.testTag(FriendSheetTags.NONE))
            state.error?.let { e ->
                Text(
                    FriendText.error(s, lang, state.errorCall ?: FriendCall.REQUEST, e, atFriendCap),
                    style = JudgeType.body.copy(color = Palette.danger),
                    modifier = Modifier.testTag(FriendSheetTags.ERROR),
                )
            }
            state.found?.let { Found(it, state, isSelf(it.username), canAccept, onSend, onAccept, onBlock, onReport) }
        }
    }
}

@Composable
private fun Found(found: FriendFound, state: AddFriendUiState, self: Boolean, canAccept: Boolean, onSend: () -> Unit, onAccept: () -> Unit, onBlock: (FriendFound) -> Unit, onReport: (FriendFound) -> Unit) {
    val s = LocalStrings.current
    if (self) {
        Text(s.friendsAddSelf, style = JudgeType.body.copy(color = Palette.muted), modifier = Modifier.testTag(FriendSheetTags.SELF))
        return
    }
    Column(
        Modifier
            .fillMaxWidth()
            .clip(JudgeShapes.branch)
            .background(Palette.paper)
            .border(1.dp, Palette.line2, JudgeShapes.branch)
            .padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(FriendText.label(s, found), style = JudgeType.bodyMedium.copy(color = Palette.ink), modifier = Modifier.weight(1f))
            OverflowMenu(s.friendsListManage) { close ->
                DropdownMenuItem(
                    text = { Text(s.reportAction, style = JudgeType.body) },
                    onClick = { close(); onReport(found) },
                    modifier = Modifier.testTag(FriendSheetTags.REPORT),
                )
                DropdownMenuItem(
                    text = { Text(s.blockAction, style = JudgeType.body.copy(color = Palette.danger)) },
                    onClick = { close(); onBlock(found) },
                    modifier = Modifier.testTag(FriendSheetTags.BLOCK),
                )
            }
        }
        when (found.relation) {
            "friend" -> Text(s.friendsAddFriends, style = JudgeType.chip.copy(color = Palette.sageInk), modifier = Modifier.testTag(FriendSheetTags.BADGE))
            "sent" -> GhostButton(s.friendsAddSent, null, {}, Modifier.testTag(FriendSheetTags.BADGE), enabled = false)
            "received" -> {
                Text(s.friendsAddReceived, style = JudgeType.chip.copy(color = Palette.terraInk), modifier = Modifier.testTag(FriendSheetTags.BADGE))
                if (canAccept) PrimaryButton(s.friendsRequestsAccept, !state.sending, onAccept, Modifier.fillMaxWidth().testTag(FriendSheetTags.ACCEPT))
            }
            else -> PrimaryButton(s.friendsAddButton, !state.sending, onSend, Modifier.fillMaxWidth().testTag(FriendSheetTags.SEND))
        }
    }
}

/** "Send to a friend": the friends with Send, or Withdraw where the case already went. */
@Composable
fun SendToFriendDialog(state: SendToFriendUiState, onSend: (FriendRow) -> Unit, onWithdraw: (com.okjudge.judge.core.model.SentDelivery) -> Unit, onRetry: () -> Unit, onDismiss: () -> Unit) {
    val s = LocalStrings.current
    val lang = LocalLang.current
    SheetDialog(onDismiss) {
        Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            SheetHeader(s.friendsSendTitle, s.appClose, onDismiss)
            Text(s.friendsSendLead, style = JudgeType.slotText)
            when {
                state.loading -> CircularProgressIndicator(Modifier.padding(4.dp).testTag(FriendSheetTags.SEND_LOADING), color = Palette.ink, strokeWidth = 2.dp)
                state.failed -> {
                    Text(s.friendsLoadFailed, style = JudgeType.body.copy(color = Palette.danger))
                    GhostButton(s.appRetry, null, onRetry)
                }
                state.friends.isEmpty() -> Text(s.friendsSendEmpty, style = JudgeType.body.copy(color = Palette.muted), modifier = Modifier.testTag(FriendSheetTags.SEND_EMPTY))
                else -> state.friends.forEach { f ->
                    val delivery = state.sent[f.username]
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .clip(JudgeShapes.branch)
                            .background(Palette.paper)
                            .border(1.dp, Palette.line2, JudgeShapes.branch)
                            .padding(14.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        Column(Modifier.weight(1f)) {
                            Text(FriendText.label(s, f.username, f.displayName), style = JudgeType.bodyMedium.copy(color = Palette.ink))
                            if (delivery != null) Text(s.friendsSendAlreadySent(f.username), style = JudgeType.footnote)
                        }
                        if (delivery != null) {
                            GhostButton(s.friendsSendWithdraw, null, { onWithdraw(delivery) }, Modifier.testTag(FriendSheetTags.withdraw(f.username)), enabled = !state.busy)
                        } else {
                            GhostButton(s.friendsSendAction, null, { onSend(f) }, Modifier.testTag(FriendSheetTags.send(f.username)), enabled = !state.busy)
                        }
                    }
                }
            }
            when (val n = state.notice) {
                is SendToFriendUiState.Notice.Sent -> Text(s.friendsSendSent(n.username), style = JudgeType.footnote.copy(color = Palette.sageInk), modifier = Modifier.testTag(FriendSheetTags.SEND_NOTICE))
                SendToFriendUiState.Notice.Withdrawn -> Text(s.friendsSendWithdrawn, style = JudgeType.footnote.copy(color = Palette.sageInk), modifier = Modifier.testTag(FriendSheetTags.SEND_NOTICE))
                null -> Unit
            }
            state.error?.let {
                Text(FriendText.error(s, lang, FriendCall.SEND, it), style = JudgeType.footnote.copy(color = Palette.danger), modifier = Modifier.testTag(FriendSheetTags.SEND_ERROR))
            }
        }
    }
}
