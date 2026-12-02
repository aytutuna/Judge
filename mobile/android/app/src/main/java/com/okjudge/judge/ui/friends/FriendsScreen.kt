package com.okjudge.judge.ui.friends

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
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
import androidx.compose.ui.unit.sp
import androidx.compose.ui.text.font.FontFamily
import com.okjudge.judge.ui.components.ListInset
import com.okjudge.judge.ui.components.ListSection
import androidx.compose.foundation.layout.offset
import com.okjudge.judge.ui.components.OverflowMenu
import com.okjudge.judge.ui.components.PillRow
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
import com.okjudge.judge.ui.components.FormField
import com.okjudge.judge.ui.components.SheetDialog
import com.okjudge.judge.ui.components.SheetHeader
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
        TopBar(onBack = actions.onBack, backLabel = s.appClose, title = s.friendsTitle)
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = ListInset),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Column(
                Modifier.widthIn(max = 640.dp).fillMaxWidth().padding(top = if (state.load == FriendsLoad.READY && !state.joined) 22.dp else 36.dp, bottom = 40.dp),
                verticalArrangement = Arrangement.spacedBy(28.dp),
            ) {
                val notice = state.notice
                if (notice != null) {
                    NoticeLine(notice, s, lang) { actions.onClearNotice() }
                }
                when (state.load) {
                    FriendsLoad.LOADING -> CircularProgressIndicator(Modifier.padding(8.dp), color = Palette.ink, strokeWidth = 2.dp)
                    FriendsLoad.NEED_DOB -> {
                        ListSection {
                            row { Text(s.friendsNeedDob, style = JudgeType.body.copy(color = Palette.ink2), modifier = Modifier.testTag(FriendsTags.GATE)) }
                            action(s.appAgeContinue, actions.onAgeStep, Modifier.testTag(FriendsTags.AGE_STEP))
                        }
                    }
                    FriendsLoad.HELD -> ListSection {
                        row { Text(s.friendsGateHeld, style = JudgeType.body.copy(color = Palette.ink2), modifier = Modifier.testTag(FriendsTags.GATE)) }
                        action(s.friendsLeave, { ask = Ask.LEAVE }, Modifier.testTag(FriendsTags.LEAVE), danger = true, enabled = !state.busy)
                    }
                    FriendsLoad.FAILED -> {
                        Text(s.friendsLoadFailed, style = JudgeType.body.copy(color = Palette.danger))
                        GhostButton(s.appRetry, null, actions.onRetry, Modifier.testTag(FriendsTags.RETRY))
                    }
                    FriendsLoad.READY -> if (!state.joined) {
                        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                            Text(s.friendsIntro, style = JudgeType.lead)
                            ProfileForm(state, "", "", join = true, actions)
                        }
                    } else {
                        val profile = state.home!!.profile!!
                        ListSection {
                            row { Text(FriendText.label(s, profile.username, profile.displayName), style = JudgeType.bodyMedium.copy(color = Palette.ink)) }
                            action(s.friendsProfileEdit, { editing = true }, Modifier.testTag(FriendsTags.EDIT))
                            action(s.friendsAdd, actions.onAdd, Modifier.testTag(FriendsTags.ADD), enabled = !state.busy)
                        }
                        if (editing) {
                            SheetDialog({ editing = false }) {
                                Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(16.dp)) {
                                    SheetHeader(s.friendsProfileEdit, s.appClose, { editing = false })
                                    ProfileForm(state, profile.username, profile.displayName.orEmpty(), join = false, actions)
                                }
                            }
                        }
                        CodeSection(state, actions) { if (state.code != null || state.codeActive == true) ask = Ask.RESET else actions.onMakeCode() }
                        RequestsSection(state, actions)
                        CasesSection(state.cases, state.busy, actions)
                        FriendList(state, actions, canSend = waitingCases.isNotEmpty(), onUnfriend = { unfriending = it }, onSend = { picking = it })
                        ListSection {
                            action(s.friendsLeave, { ask = Ask.LEAVE }, Modifier.testTag(FriendsTags.LEAVE), danger = true, enabled = !state.busy)
                        }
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
        SheetDialog({ picking = null }) {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                SheetHeader(s.friendsSendTitle, s.appClose, { picking = null })
                Text(s.friendsSendLead, style = JudgeType.slotText)
                waitingCases.forEach { c ->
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
                        Text(c.title, style = JudgeType.body.copy(color = Palette.ink), maxLines = 3, modifier = Modifier.weight(1f))
                        GhostButton(
                            s.friendsSendAction, null,
                            {
                                picking = null
                                actions.onSendCase(friend, c.id)
                            },
                            Modifier.testTag(FriendsTags.pickCase(c.id)),
                        )
                    }
                }
            }
        }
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

internal fun waitSeconds(canChangeAt: String?): Double? {
    val at = try { java.time.Instant.parse(canChangeAt ?: return null) } catch (_: java.time.format.DateTimeParseException) { return null }
    val seconds = (at.toEpochMilli() - System.currentTimeMillis()) / 1000.0
    return seconds.takeIf { it > 0 }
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
    val wait = remember(state.home) { waitSeconds(state.home?.profile?.canChangeAt) }
    LaunchedEffect(normal) {
        if (normal != username && valid) {
            kotlinx.coroutines.delay(400)
            actions.onCheckUsername(normal)
        }
    }
    val avail = state.available?.takeIf { it.first == normal }?.second
    Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
        FormField(
            label = s.friendsUsernameLabel,
            value = user,
            onChange = { user = it },
            placeholder = s.friendsUsernameLabel,
            hint = if (wait == null) s.friendsUsernameHint else s.friendsWait(Errors.formatWait(s, wait)),
            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.None),
            enabled = !state.busy && wait == null,
            dimmed = wait != null,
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
        FormField(
            label = s.friendsNameLabel,
            value = shown,
            onChange = { shown = it },
            placeholder = s.friendsNameLabel,
            hint = s.friendsNameHint,
            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Words),
            enabled = !state.busy,
            tag = FriendsTags.NAME,
        )
        Text(s.friendsNameNote, style = JudgeType.footnote)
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
    ListSection(header = s.friendsCodeTitle, lead = s.friendsCodeLead) {
        val code = state.code
        if (code != null) {
            row {
                Text(
                    code.code,
                    style = JudgeType.body.copy(fontFamily = FontFamily.Monospace, fontSize = 20.sp, color = Palette.ink),
                    modifier = Modifier.testTag(FriendsTags.CODE),
                )
            }
            row {
                PillRow {
                    GhostButton(s.friendsCodeCopy, null, { actions.onCopyCode(code.code) }, Modifier.testTag(FriendsTags.COPY))
                    GhostButton(s.friendsCodeShare, null, { actions.onShareCode(code.url) }, Modifier.testTag(FriendsTags.SHARE))
                }
            }
        }
        if (state.code != null || state.codeActive != null) action(s.friendsCodeReset, onReset, Modifier.testTag(FriendsTags.RESET), enabled = !state.busy)
    }
}

@Composable
private fun RequestsSection(state: FriendsUiState, actions: FriendsActions) {
    val s = LocalStrings.current
    val incoming = state.requests.incoming
    ListSection(header = s.friendsRequestsTitle) {
        if (incoming.isEmpty()) {
            row { Text(s.friendsRequestsEmpty, style = JudgeType.body.copy(color = Palette.muted), modifier = Modifier.testTag(FriendsTags.REQUESTS_EMPTY)) }
        }
        incoming.forEach { r -> row { IncomingRow(r, state.busy, actions) } }
    }
    if (state.requests.outgoing.isNotEmpty()) {
        ListSection(header = s.friendsRequestsSentTitle) {
            state.requests.outgoing.forEach { r -> row { OutgoingRow(r, state.busy, actions) } }
        }
    }
}

@Composable
private fun IncomingRow(r: IncomingRequest, busy: Boolean, actions: FriendsActions) {
    val s = LocalStrings.current
    Column(Modifier.padding(vertical = 4.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(FriendText.label(s, r.username, r.displayName), style = JudgeType.bodyMedium.copy(color = Palette.ink))
        if (r.via == "code") Text(s.friendsRequestsViaCode, style = JudgeType.footnote)
        PillRow {
            GhostButton(s.friendsRequestsAccept, null, { actions.onAccept(r.id) }, Modifier.testTag(FriendsTags.accept(r.id)), enabled = !busy)
            GhostButton(s.friendsRequestsDecline, null, { actions.onDecline(r.id) }, Modifier.testTag(FriendsTags.decline(r.id)), enabled = !busy)
            Spacer(Modifier.weight(1f))
            OverflowMenu(s.friendsListManage, Modifier.testTag(FriendsTags.manageRequest(r.id))) { close ->
                DropdownMenuItem(
                    text = { Text(s.reportAction, style = JudgeType.body) },
                    onClick = { close(); actions.onReportRequest(r) },
                    modifier = Modifier.testTag(FriendsTags.reportRequest(r.id)),
                )
                DropdownMenuItem(
                    text = { Text(s.blockAction, style = JudgeType.body.copy(color = Palette.danger)) },
                    onClick = { close(); actions.onBlockRequest(r) },
                    modifier = Modifier.testTag(FriendsTags.blockRequest(r.id)),
                )
            }
        }
    }
}

@Composable
private fun OutgoingRow(r: OutgoingRequest, busy: Boolean, actions: FriendsActions) {
    val s = LocalStrings.current
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text(FriendText.label(s, r.username, r.displayName), style = JudgeType.body.copy(color = Palette.ink), modifier = Modifier.weight(1f))
        GhostButton(s.friendsRequestsCancel, null, { actions.onCancel(r.id) }, Modifier.testTag(FriendsTags.cancel(r.id)), enabled = !busy)
    }
}

@Composable
private fun CasesSection(cases: List<FriendCaseRow>, busy: Boolean, actions: FriendsActions) {
    val s = LocalStrings.current
    val lang = LocalLang.current
    ListSection(header = s.friendsCasesTitle) {
        if (cases.isEmpty()) {
            row { Text(s.friendsCasesEmpty, style = JudgeType.body.copy(color = Palette.muted), modifier = Modifier.testTag(FriendsTags.CASES_EMPTY)) }
        }
        cases.forEach { c ->
            val date = Errors.formatDate(lang, c.expiresAt)
            row {
                Column(Modifier.padding(vertical = 4.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(s.friendsCasesFrom(FriendText.label(s, c.from, c.fromDisplayName)), style = JudgeType.bodyMedium.copy(color = Palette.ink))
                    Text(listOfNotNull(s.friendsCasesSides(c.sides), date?.let { s.friendsCasesExpires(it) }).joinToString(" · "), style = JudgeType.footnote)
                    PillRow {
                        GhostButton(s.friendsCasesOpen, null, { actions.onOpenCase(c.id) }, Modifier.testTag(FriendsTags.openCase(c.id)), enabled = !busy)
                        GhostButton(s.friendsCasesDecline, null, { actions.onDeclineCase(c.id) }, Modifier.testTag(FriendsTags.declineCase(c.id)), enabled = !busy)
                    }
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
    val counted = friends.size >= FriendRules.COUNT_FROM
    ListSection(
        header = if (counted) s.friendsListTitle + " · " + s.friendsListCount(friends.size.toString()) else s.friendsListTitle,
        headerModifier = if (counted) Modifier.testTag(FriendsTags.COUNT) else Modifier,
    ) {
        if (friends.isEmpty()) {
            row { Text(s.friendsListEmpty, style = JudgeType.body.copy(color = Palette.muted), modifier = Modifier.testTag(FriendsTags.EMPTY)) }
        }
        friends.forEach { f ->
            val since = Errors.formatDate(lang, f.since)
            row {
                var menu by remember { mutableStateOf(false) }
                Row(Modifier.testTag(FriendsTags.friend(f.id)), verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Text(FriendText.label(s, f.username, f.displayName), style = JudgeType.bodyMedium.copy(color = Palette.ink))
                        since?.let { Text(s.friendsListSince(it), style = JudgeType.footnote) }
                    }
                    Box {
                        TextAction(s.friendsListManage, { menu = true }, Modifier.offset(x = 10.dp).testTag(FriendsTags.manage(f.id)))
                        DropdownMenu(expanded = menu, onDismissRequest = { menu = false }, containerColor = Palette.paper) {
                            if (canSend) {
                                DropdownMenuItem(
                                    text = { Text(s.friendsListSendCase, style = JudgeType.body) },
                                    onClick = { menu = false; onSend(f) },
                                    enabled = !state.busy,
                                    modifier = Modifier.testTag(FriendsTags.sendCase(f.id)),
                                )
                            }
                            DropdownMenuItem(
                                text = { Text(s.friendsListUnfriend, style = JudgeType.body.copy(color = Palette.danger)) },
                                onClick = { menu = false; onUnfriend(f) },
                                modifier = Modifier.testTag(FriendsTags.remove(f.id)),
                            )
                            DropdownMenuItem(
                                text = { Text(s.blockAction, style = JudgeType.body.copy(color = Palette.danger)) },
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
