package com.okjudge.judge.ui.friends

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.ui.unit.dp
import com.okjudge.judge.core.display.Errors
import com.okjudge.judge.core.model.FriendCaseRow
import com.okjudge.judge.core.model.FriendRow
import com.okjudge.judge.core.model.IncomingRequest
import com.okjudge.judge.core.model.OutgoingRequest
import com.okjudge.judge.i18n.LocalLang
import com.okjudge.judge.i18n.LocalStrings
import com.okjudge.judge.i18n.Strings
import com.okjudge.judge.ui.components.GhostButton
import com.okjudge.judge.ui.components.Kicker
import com.okjudge.judge.ui.components.LabeledField
import com.okjudge.judge.ui.components.PrimaryButton
import com.okjudge.judge.ui.components.TextAction
import com.okjudge.judge.ui.components.TopBar
import com.okjudge.judge.ui.theme.JudgeShapes
import com.okjudge.judge.ui.theme.JudgeType
import com.okjudge.judge.ui.theme.Palette

object FriendsTags {
    const val NOTICE = "friends.notice"
    const val GATE = "friends.gate"
    const val AGE_STEP = "friends.ageStep"
    fun manageRequest(id: String) = "friends.manageRequest.$id"
    fun blockRequest(id: String) = "friends.blockRequest.$id"
    fun reportRequest(id: String) = "friends.reportRequest.$id"
    const val RETRY = "friends.retry"
    const val USERNAME = "friends.username"
    const val NAME = "friends.name"
    const val JOIN = "friends.join"
    const val SAVE = "friends.save"
    const val AVAILABLE = "friends.available"
    const val PROFILE_ERROR = "friends.profileError"
    const val EDIT = "friends.edit"
    const val ADD = "friends.add"
    const val CODE = "friends.code"
    const val COPY = "friends.copy"
    const val SHARE = "friends.share"
    const val RESET = "friends.reset"
    const val RESET_YES = "friends.resetYes"
    const val LEAVE = "friends.leave"
    const val LEAVE_YES = "friends.leaveYes"
    const val COUNT = "friends.count"
    const val EMPTY = "friends.empty"
    const val REQUESTS_EMPTY = "friends.requestsEmpty"
    const val CASES_EMPTY = "friends.casesEmpty"
    const val UNFRIEND_YES = "friends.unfriendYes"
    fun accept(id: String) = "friends.accept.$id"
    fun decline(id: String) = "friends.decline.$id"
    fun cancel(id: String) = "friends.cancel.$id"
    fun openCase(id: String) = "friends.openCase.$id"
    fun declineCase(id: String) = "friends.declineCase.$id"
    fun manage(id: String) = "friends.manage.$id"
    fun remove(id: String) = "friends.remove.$id"
    fun block(id: String) = "friends.block.$id"
    fun report(id: String) = "friends.report.$id"
    fun sendCase(id: String) = "friends.sendCase.$id"
    fun friend(id: String) = "friends.friend.$id"
    fun pickCase(id: String) = "friends.pickCase.$id"
}

/** A case of the account's own that still waits for someone, as the Send a case picker lists it. */
data class WaitingCase(val id: String, val title: String)

data class FriendsActions(
    val onBack: () -> Unit = {},
    val onRetry: () -> Unit = {},
    val onSave: (username: String, name: String) -> Unit = { _, _ -> },
    val onCheckUsername: (String) -> Unit = {},
    val onProfileShown: () -> Unit = {},
    val onAdd: () -> Unit = {},
    val onCheckCode: () -> Unit = {},
    val onMakeCode: () -> Unit = {},
    val onCopyCode: (String) -> Unit = {},
    val onShareCode: (url: String) -> Unit = {},
    val onAccept: (String) -> Unit = {},
    val onDecline: (String) -> Unit = {},
    val onCancel: (String) -> Unit = {},
    val onOpenCase: (String) -> Unit = {},
    val onDeclineCase: (String) -> Unit = {},
    val onUnfriend: (String) -> Unit = {},
    val onBlock: (FriendRow) -> Unit = {},
    val onReport: (FriendRow) -> Unit = {},
    val onBlockRequest: (IncomingRequest) -> Unit = {},
    val onReportRequest: (IncomingRequest) -> Unit = {},
    /** Friends needs a date of birth: read the account again so the date step shows. */
    val onAgeStep: () -> Unit = {},
    val onSendCase: (friend: FriendRow, caseId: String) -> Unit = { _, _ -> },
    val onLeave: () -> Unit = {},
    val onClearNotice: () -> Unit = {},
)

private enum class Ask { RESET, LEAVE }

/** Friends: join, the code, requests, the friends and the cases they sent. Stateless; [FriendsViewModel] feeds it. */
@Composable
fun FriendsScreen(
    state: FriendsUiState,
    actions: FriendsActions,
    modifier: Modifier = Modifier,
    waitingCases: List<WaitingCase> = emptyList(),
) {
    val s = LocalStrings.current
    val lang = LocalLang.current
    var ask by rememberSaveable { mutableStateOf<Ask?>(null) }
    var editing by rememberSaveable { mutableStateOf(false) }
    var unfriending by remember { mutableStateOf<FriendRow?>(null) }
    var picking by remember { mutableStateOf<FriendRow?>(null) }
    LaunchedEffect(state.profileSaved) {
        if (state.profileSaved) {
            editing = false
            actions.onProfileShown()
        }
    }
    Column(modifier.fillMaxSize()) {
        TopBar(onBack = actions.onBack, backLabel = s.appClose)
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 20.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Column(
                Modifier.widthIn(max = 640.dp).fillMaxWidth().padding(top = 8.dp, bottom = 40.dp),
                verticalArrangement = Arrangement.spacedBy(20.dp),
            ) {
                Text(s.friendsTitle, style = JudgeType.sectionTitle, modifier = Modifier.semantics { heading() })
                val notice = state.notice
                if (notice != null) {
                    NoticeLine(notice, s, lang) { actions.onClearNotice() }
                }
                when (state.load) {
                    FriendsLoad.LOADING -> CircularProgressIndicator(Modifier.padding(8.dp), color = Palette.ink, strokeWidth = 2.dp)
                    FriendsLoad.NEED_DOB -> {
                        Text(s.friendsNeedDob, style = JudgeType.body, modifier = Modifier.testTag(FriendsTags.GATE))
                        PrimaryButton(s.appAgeContinue, true, actions.onAgeStep, Modifier.fillMaxWidth().testTag(FriendsTags.AGE_STEP))
                    }
                    FriendsLoad.HELD -> Text(s.friendsGateHeld, style = JudgeType.body, modifier = Modifier.testTag(FriendsTags.GATE))
                    FriendsLoad.FAILED -> {
                        Text(s.friendsLoadFailed, style = JudgeType.body.copy(color = Palette.danger))
                        GhostButton(s.appRetry, null, actions.onRetry, Modifier.testTag(FriendsTags.RETRY))
                    }
                    FriendsLoad.READY -> if (!state.joined) {
                        Text(s.friendsIntro, style = JudgeType.lead)
                        ProfileForm(state, "", "", join = true, actions)
                    } else {
                        val profile = state.home!!.profile!!
                        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                            Text(FriendText.label(s, profile.username, profile.displayName), style = JudgeType.bodyStrong)
                            if (editing) {
                                ProfileForm(state, profile.username, profile.displayName.orEmpty(), join = false, actions)
                            } else {
                                TextAction(s.friendsProfileEdit, { editing = true }, Modifier.testTag(FriendsTags.EDIT))
                            }
                        }
                        PrimaryButton(s.friendsAdd, !state.busy, actions.onAdd, Modifier.fillMaxWidth().testTag(FriendsTags.ADD))
                        CodeSection(state, actions) { if (state.code != null || state.codeActive == true) ask = Ask.RESET else actions.onMakeCode() }
                        RequestsSection(state, actions)
                        CasesSection(state.cases, state.busy, actions)
                        FriendList(state, actions, canSend = waitingCases.isNotEmpty(), onUnfriend = { unfriending = it }, onSend = { picking = it })
                        TextAction(
                            s.friendsLeave, { ask = Ask.LEAVE }, Modifier.testTag(FriendsTags.LEAVE),
                            color = Palette.danger, enabled = !state.busy,
                        )
                        if (state.leaveError) Text(s.friendsLeaveFailed, style = JudgeType.footnote.copy(color = Palette.danger))
                    }
                }
            }
        }
    }
    when (ask) {
        Ask.RESET -> Confirm(s.friendsCodeResetConfirm, s.friendsCodeResetYes, FriendsTags.RESET_YES, { ask = null }) {
            ask = null
            actions.onMakeCode()
        }
        Ask.LEAVE -> Confirm(s.friendsLeaveConfirm, s.friendsLeaveYes, FriendsTags.LEAVE_YES, { ask = null }, danger = true) {
            ask = null
            actions.onLeave()
        }
        null -> Unit
    }
    unfriending?.let { friend ->
        Confirm(
            s.friendsListUnfriendConfirm(friend.username), s.friendsListUnfriendYes, FriendsTags.UNFRIEND_YES, { unfriending = null },
            body = s.friendsListUnfriendBody, danger = true,
        ) {
            unfriending = null
            actions.onUnfriend(friend.id)
        }
    }
    picking?.let { friend ->
        AlertDialog(
            onDismissRequest = { picking = null },
            title = { Text(s.friendsSendTitle, style = JudgeType.sectionTitle) },
            text = {
                Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(s.friendsSendLead, style = JudgeType.footnote)
                    waitingCases.forEach { c ->
                        Text(
                            c.title,
                            style = JudgeType.body,
                            maxLines = 2,
                            modifier = Modifier
                                .fillMaxWidth()
                                .testTag(FriendsTags.pickCase(c.id))
                                .clickable(role = Role.Button) {
                                    picking = null
                                    actions.onSendCase(friend, c.id)
                                }
                                .padding(vertical = 12.dp),
                        )
                    }
                }
            },
            confirmButton = { TextButton(onClick = { picking = null }) { Text(s.appCancel, color = Palette.ink) } },
            containerColor = Palette.paper,
        )
    }
}

@Composable
private fun NoticeLine(notice: FriendNotice, s: Strings, lang: com.okjudge.judge.i18n.AppLang, onDone: () -> Unit) {
    val text = when (notice.kind) {
        FriendNotice.Kind.SAVED -> s.friendsProfileSaved
        FriendNotice.Kind.SENT -> s.friendsSentToast
        FriendNotice.Kind.SENT_CASE -> s.friendsSendSent(notice.arg.orEmpty())
        FriendNotice.Kind.NOW_FRIENDS -> s.friendsNowFriends(notice.arg.orEmpty())
        FriendNotice.Kind.CODE_RESET -> s.friendsCodeResetDone
        FriendNotice.Kind.ACCEPTED -> s.friendsRequestsAccepted
        FriendNotice.Kind.DECLINED -> s.friendsRequestsDeclined
        FriendNotice.Kind.CANCELLED -> s.friendsRequestsCancelled
        FriendNotice.Kind.REMOVED -> s.friendsListRemoved
        FriendNotice.Kind.CASE_DECLINED -> s.friendsCasesDeclined
        FriendNotice.Kind.ERROR -> notice.error?.let { e -> FriendText.error(s, lang, notice.call ?: FriendCall.LOAD, e) } ?: s.errorFallback
    }
    val failed = notice.kind == FriendNotice.Kind.ERROR
    Row(
        Modifier
            .fillMaxWidth()
            .clip(JudgeShapes.field)
            .background(Palette.paper)
            .border(1.dp, if (failed) Palette.danger.copy(alpha = 0.5f) else Palette.line, JudgeShapes.field)
            .clickable(onClick = onDone)
            .testTag(FriendsTags.NOTICE)
            .padding(horizontal = 14.dp, vertical = 10.dp),
    ) {
        Text(text, style = JudgeType.body.copy(color = if (failed) Palette.danger else Palette.ink2))
    }
}

@Composable
private fun ProfileForm(state: FriendsUiState, username: String, name: String, join: Boolean, actions: FriendsActions) {
    val s = LocalStrings.current
    val lang = LocalLang.current
    var user by rememberSaveable(username) { mutableStateOf(username) }
    var shown by rememberSaveable(name) { mutableStateOf(name) }
    val normal = FriendRules.normalize(user)
    val valid = FriendRules.usernameValid(normal)
    val tooLong = FriendRules.nameLength(shown) > FriendRules.NAME_MAX
    LaunchedEffect(normal) {
        if (normal != username && valid) {
            kotlinx.coroutines.delay(400)
            actions.onCheckUsername(normal)
        }
    }
    val avail = state.available?.takeIf { it.first == normal }?.second
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        LabeledField(
            label = s.friendsUsernameLabel,
            value = user,
            onChange = { user = it },
            hint = s.friendsUsernameHint,
            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.None),
            enabled = !state.busy,
            tag = FriendsTags.USERNAME,
        )
        if (normal != username && valid && avail != null) {
            Text(
                if (avail) s.friendsAvailable(normal) else s.friendsUsernameTaken,
                style = JudgeType.footnote.copy(color = if (avail) Palette.sageInk else Palette.danger),
                modifier = Modifier.testTag(FriendsTags.AVAILABLE),
            )
        } else if (user.isNotEmpty() && !valid) {
            Text(s.friendsUsernameInvalid, style = JudgeType.footnote.copy(color = Palette.danger))
        }
        LabeledField(
            label = s.friendsNameLabel,
            value = shown,
            onChange = { shown = it },
            hint = s.friendsNameHint + " " + s.friendsNameNote,
            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Words),
            enabled = !state.busy,
            tag = FriendsTags.NAME,
        )
        if (tooLong) Text(s.friendsNameTooLong(FriendRules.NAME_MAX.toString()), style = JudgeType.footnote.copy(color = Palette.danger))
        state.profileError?.let {
            Text(FriendText.error(s, lang, FriendCall.PROFILE, it), style = JudgeType.footnote.copy(color = Palette.danger), modifier = Modifier.testTag(FriendsTags.PROFILE_ERROR))
        }
        val changed = join || normal != username || shown.trim() != name
        PrimaryButton(
            if (join) s.friendsJoin else s.friendsSave,
            valid && !tooLong && changed && !state.busy && avail != false,
            { actions.onSave(user, shown) },
            Modifier.fillMaxWidth().testTag(if (join) FriendsTags.JOIN else FriendsTags.SAVE),
        )
    }
}

@Composable
private fun CodeSection(state: FriendsUiState, actions: FriendsActions, onReset: () -> Unit) {
    val s = LocalStrings.current
    LaunchedEffect(Unit) { actions.onCheckCode() }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Kicker(s.friendsCodeTitle)
        Text(s.friendsCodeLead, style = JudgeType.footnote)
        val code = state.code
        if (code != null) {
            Text(code.code, style = JudgeType.sectionTitle, modifier = Modifier.testTag(FriendsTags.CODE))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                GhostButton(s.friendsCodeCopy, null, { actions.onCopyCode(code.code) }, Modifier.testTag(FriendsTags.COPY))
                GhostButton(s.friendsCodeShare, null, { actions.onShareCode(code.url) }, Modifier.testTag(FriendsTags.SHARE))
            }
        }
        TextAction(s.friendsCodeReset, onReset, Modifier.testTag(FriendsTags.RESET), color = Palette.ink2, enabled = !state.busy)
    }
}

@Composable
private fun RequestsSection(state: FriendsUiState, actions: FriendsActions) {
    val s = LocalStrings.current
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Kicker(s.friendsRequestsTitle)
        val incoming = state.requests.incoming
        if (incoming.isEmpty()) {
            Text(s.friendsRequestsEmpty, style = JudgeType.body.copy(color = Palette.ink2), modifier = Modifier.testTag(FriendsTags.REQUESTS_EMPTY))
        }
        incoming.forEach { r -> IncomingRow(r, state.busy, actions) }
        if (state.requests.outgoing.isNotEmpty()) {
            Kicker(s.friendsRequestsSentTitle, Modifier.padding(top = 8.dp))
            state.requests.outgoing.forEach { r -> OutgoingRow(r, state.busy, actions) }
        }
    }
}

@Composable
private fun PersonRow(title: String, subtitle: String?, tag: String?, trailing: @Composable () -> Unit) {
    Row(
        Modifier
            .fillMaxWidth()
            .clip(JudgeShapes.field)
            .background(Palette.paper)
            .border(1.dp, Palette.line, JudgeShapes.field)
            .then(if (tag != null) Modifier.testTag(tag) else Modifier)
            .padding(horizontal = 14.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            Text(title, style = JudgeType.body)
            if (subtitle != null) Text(subtitle, style = JudgeType.footnote)
        }
        trailing()
    }
}

@Composable
private fun IncomingRow(r: IncomingRequest, busy: Boolean, actions: FriendsActions) {
    val s = LocalStrings.current
    var menu by remember { mutableStateOf(false) }
    PersonRow(FriendText.label(s, r.username, r.displayName), if (r.via == "code") s.friendsRequestsViaCode else null, null) {
        TextButton(onClick = { actions.onAccept(r.id) }, enabled = !busy, modifier = Modifier.testTag(FriendsTags.accept(r.id))) {
            Text(s.friendsRequestsAccept, color = Palette.ink)
        }
        TextButton(onClick = { actions.onDecline(r.id) }, enabled = !busy, modifier = Modifier.testTag(FriendsTags.decline(r.id))) {
            Text(s.friendsRequestsDecline, color = Palette.ink2)
        }
        Box {
            TextButton(onClick = { menu = true }, modifier = Modifier.testTag(FriendsTags.manageRequest(r.id))) {
                Text(s.friendsListManage, color = Palette.ink2)
            }
            DropdownMenu(expanded = menu, onDismissRequest = { menu = false }, containerColor = Palette.paper) {
                DropdownMenuItem(
                    text = { Text(s.blockAction, style = JudgeType.body) },
                    onClick = { menu = false; actions.onBlockRequest(r) },
                    modifier = Modifier.testTag(FriendsTags.blockRequest(r.id)),
                )
                DropdownMenuItem(
                    text = { Text(s.reportAction, style = JudgeType.body) },
                    onClick = { menu = false; actions.onReportRequest(r) },
                    modifier = Modifier.testTag(FriendsTags.reportRequest(r.id)),
                )
            }
        }
    }
}

@Composable
private fun OutgoingRow(r: OutgoingRequest, busy: Boolean, actions: FriendsActions) {
    val s = LocalStrings.current
    PersonRow(FriendText.label(s, r.username, r.displayName), null, null) {
        TextButton(onClick = { actions.onCancel(r.id) }, enabled = !busy, modifier = Modifier.testTag(FriendsTags.cancel(r.id))) {
            Text(s.friendsRequestsCancel, color = Palette.ink2)
        }
    }
}

@Composable
private fun CasesSection(cases: List<FriendCaseRow>, busy: Boolean, actions: FriendsActions) {
    val s = LocalStrings.current
    val lang = LocalLang.current
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Kicker(s.friendsCasesTitle)
        if (cases.isEmpty()) Text(s.friendsCasesEmpty, style = JudgeType.body.copy(color = Palette.ink2), modifier = Modifier.testTag(FriendsTags.CASES_EMPTY))
        cases.forEach { c ->
            val date = Errors.formatDate(lang, c.expiresAt)
            PersonRow(
                s.friendsCasesFrom(FriendText.label(s, c.from, c.fromDisplayName)),
                listOfNotNull(s.friendsCasesSides(c.sides), date?.let { s.friendsCasesExpires(it) }).joinToString(" · "),
                null,
            ) {
                TextButton(onClick = { actions.onOpenCase(c.id) }, enabled = !busy, modifier = Modifier.testTag(FriendsTags.openCase(c.id))) {
                    Text(s.friendsCasesOpen, color = Palette.ink)
                }
                TextButton(onClick = { actions.onDeclineCase(c.id) }, enabled = !busy, modifier = Modifier.testTag(FriendsTags.declineCase(c.id))) {
                    Text(s.friendsCasesDecline, color = Palette.ink2)
                }
            }
        }
    }
}

@Composable
private fun FriendList(state: FriendsUiState, actions: FriendsActions, canSend: Boolean, onUnfriend: (FriendRow) -> Unit, onSend: (FriendRow) -> Unit) {
    val s = LocalStrings.current
    val lang = LocalLang.current
    val friends = state.home?.friends.orEmpty()
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Kicker(s.friendsListTitle)
        if (friends.size >= FriendRules.COUNT_FROM) {
            Text(s.friendsListCount(friends.size.toString()), style = JudgeType.footnote, modifier = Modifier.testTag(FriendsTags.COUNT))
        }
        if (friends.isEmpty()) Text(s.friendsListEmpty, style = JudgeType.body.copy(color = Palette.ink2), modifier = Modifier.testTag(FriendsTags.EMPTY))
        friends.forEach { f ->
            var menu by remember { mutableStateOf(false) }
            val since = Errors.formatDate(lang, f.since)
            PersonRow(FriendText.label(s, f.username, f.displayName), since?.let { s.friendsListSince(it) }, FriendsTags.friend(f.id)) {
                if (canSend) {
                    TextButton(onClick = { onSend(f) }, enabled = !state.busy, modifier = Modifier.testTag(FriendsTags.sendCase(f.id))) {
                        Text(s.friendsListSendCase, color = Palette.ink)
                    }
                }
                Box {
                    TextButton(onClick = { menu = true }, modifier = Modifier.testTag(FriendsTags.manage(f.id))) {
                        Text(s.friendsListManage, color = Palette.ink2)
                    }
                    DropdownMenu(expanded = menu, onDismissRequest = { menu = false }, containerColor = Palette.paper) {
                        DropdownMenuItem(
                            text = { Text(s.friendsListUnfriend, style = JudgeType.body) },
                            onClick = { menu = false; onUnfriend(f) },
                            modifier = Modifier.testTag(FriendsTags.remove(f.id)),
                        )
                        DropdownMenuItem(
                            text = { Text(s.blockAction, style = JudgeType.body) },
                            onClick = { menu = false; actions.onBlock(f) },
                            modifier = Modifier.testTag(FriendsTags.block(f.id)),
                        )
                        DropdownMenuItem(
                            text = { Text(s.reportAction, style = JudgeType.body) },
                            onClick = { menu = false; actions.onReport(f) },
                            modifier = Modifier.testTag(FriendsTags.report(f.id)),
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun Confirm(text: String, yes: String, yesTag: String, onDismiss: () -> Unit, body: String? = null, danger: Boolean = false, onYes: () -> Unit) {
    val s = LocalStrings.current
    AlertDialog(
        onDismissRequest = onDismiss,
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(text, style = JudgeType.body)
                if (body != null) Text(body, style = JudgeType.footnote)
            }
        },
        confirmButton = { TextButton(onClick = onYes, modifier = Modifier.testTag(yesTag)) { Text(yes, color = if (danger) Palette.danger else Palette.ink) } },
        dismissButton = { TextButton(onClick = onDismiss) { Text(s.appCancel, color = Palette.ink) } },
        containerColor = Palette.paper,
    )
}
