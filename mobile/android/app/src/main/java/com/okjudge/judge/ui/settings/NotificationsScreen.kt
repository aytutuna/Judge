package com.okjudge.judge.ui.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.okjudge.judge.i18n.LocalStrings
import com.okjudge.judge.i18n.Strings
import androidx.compose.foundation.layout.Spacer
import com.okjudge.judge.ui.components.ActionRow
import com.okjudge.judge.ui.components.GhostButton
import com.okjudge.judge.ui.components.Kicker
import com.okjudge.judge.ui.components.CardInset
import com.okjudge.judge.ui.components.ListInset
import com.okjudge.judge.ui.components.ListSection
import com.okjudge.judge.ui.components.TopBar
import com.okjudge.judge.ui.theme.JudgeShapes
import com.okjudge.judge.ui.theme.JudgeType
import com.okjudge.judge.ui.theme.Palette

object NotifyTags {
    const val DENIED = "notify.denied"
    const val OPEN_SETTINGS = "notify.openSettings"
    const val FOOTER = "notify.footer"
    const val BADGE = "notify.badge"
    const val SAVE_FAILED = "notify.saveFailed"
    const val PERMISSION_ON = "notify.permission.on"
    const val PERMISSION_LATER = "notify.permission.later"
    const val RETRY = "notify.retry"
    const val HEAD_PUSH = "notify.head.push"
    const val HEAD_EMAIL = "notify.head.email"
    fun push(row: NotifyRow) = "notify.${row.name}.push"
    fun email(row: NotifyRow) = "notify.${row.name}.email"
}

internal fun NotifyRow.label(s: Strings): String = when (this) {
    NotifyRow.ANSWERED -> s.notifyAnswered
    NotifyRow.VERDICT -> s.notifyVerdict
    NotifyRow.FAILED -> s.notifyFailed
    NotifyRow.FRIEND_REQUEST -> s.notifyFriendRequest
    NotifyRow.FRIEND_CASE -> s.notifyFriendCase
}

/**
 * Settings > Notifications: each event with a Push and an Email switch, then the icon count.
 * [pushColumn] follows the server's push feature; [denied] says the system blocks notifications
 * after the person was asked.
 */
@Composable
fun NotificationsScreen(
    state: NotificationsUiState,
    pushColumn: Boolean,
    denied: Boolean,
    onSet: (NotifyRow, Channel, Boolean) -> Unit,
    onBadge: (Boolean) -> Unit,
    onOpenSettings: () -> Unit,
    onRetry: () -> Unit,
    onBack: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val s = LocalStrings.current
    Column(modifier.fillMaxSize()) {
        TopBar(onBack = onBack, backLabel = s.appTabSettings, title = s.settingsNotifications)
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState()),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Column(
                Modifier.widthIn(max = 640.dp).fillMaxWidth().padding(start = ListInset, top = 24.dp, end = ListInset, bottom = 24.dp),
                verticalArrangement = Arrangement.spacedBy(24.dp),
            ) {
                when {
                    state.loading -> Text(s.respondLoading, style = JudgeType.body.copy(color = Palette.ink2))
                    state.failed -> {
                        Text(s.errorFallback, style = JudgeType.body.copy(color = Palette.danger))
                        GhostButton(s.appRetry, null, onRetry, Modifier.testTag(NotifyTags.RETRY))
                    }
                    else -> {
                        if (pushColumn && denied) {
                            ListSection {
                                row { Text(s.notifyDenied, style = JudgeType.body.copy(color = Palette.ink2), modifier = Modifier.testTag(NotifyTags.DENIED)) }
                                row { ActionRow(s.notifyOpenSettings, onOpenSettings, Modifier.testTag(NotifyTags.OPEN_SETTINGS)) }
                            }
                        }
                        Column {
                            Row(Modifier.fillMaxWidth().padding(start = CardInset, end = CardInset, bottom = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                                Spacer(Modifier.weight(1f))
                                if (pushColumn) Kicker(s.notifyColumnPush, Modifier.width(COLUMN).testTag(NotifyTags.HEAD_PUSH), textAlign = TextAlign.Center)
                                Kicker(s.notifyColumnEmail, Modifier.width(COLUMN).testTag(NotifyTags.HEAD_EMAIL), textAlign = TextAlign.Center)
                            }
                            ListSection(footer = s.notifyFooter, footerModifier = Modifier.testTag(NotifyTags.FOOTER)) {
                                NotifyRow.entries.forEach { row ->
                                    // With push off this row would have no control at all.
                                    if (row == NotifyRow.FAILED && !pushColumn) return@forEach
                                    row {
                                        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                                            Text(row.label(s), style = JudgeType.body.copy(color = Palette.ink), modifier = Modifier.weight(1f).padding(end = 8.dp))
                                            if (pushColumn) Cell(state.on(row, Channel.PUSH), NotifyTags.push(row), "${row.label(s)}, ${s.notifyColumnPush}") { onSet(row, Channel.PUSH, it) }
                                            // Verdicts that couldn't finish have no email.
                                            if (row == NotifyRow.FAILED) {
                                                Spacer(Modifier.width(COLUMN))
                                            } else {
                                                Cell(state.on(row, Channel.EMAIL), NotifyTags.email(row), "${row.label(s)}, ${s.notifyColumnEmail}") { onSet(row, Channel.EMAIL, it) }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                        if (pushColumn) ListSection(footer = s.notifyBadgeNote) {
                            row {
                                Row(
                                    Modifier
                                        .fillMaxWidth()
                                        .testTag(NotifyTags.BADGE)
                                        .toggleable(value = state.settings.badge, role = Role.Switch, onValueChange = onBadge),
                                    verticalAlignment = Alignment.CenterVertically,
                                ) {
                                    Text(s.notifyBadge, style = JudgeType.body.copy(color = Palette.ink), modifier = Modifier.weight(1f))
                                    Switch(checked = state.settings.badge, onCheckedChange = null, colors = switchColors())
                                }
                            }
                        }
                        if (state.saveFailed) Text(s.notifyFailedSave, style = JudgeType.footnote.copy(color = Palette.danger), modifier = Modifier.testTag(NotifyTags.SAVE_FAILED))
                    }
                }
            }
        }
    }
}

private val COLUMN = 76.dp

@Composable
private fun switchColors() = SwitchDefaults.colors(checkedTrackColor = Palette.terraInk, checkedThumbColor = Palette.paper)

@Composable
private fun Cell(on: Boolean, tag: String, description: String, onChange: (Boolean) -> Unit) {
    Row(Modifier.width(COLUMN), horizontalArrangement = Arrangement.Center) {
        Switch(
            checked = on,
            onCheckedChange = onChange,
            colors = switchColors(),
            modifier = Modifier.testTag(tag).semanticsLabel(description),
        )
    }
}

private fun Modifier.semanticsLabel(text: String): Modifier =
    this.then(Modifier.semantics { contentDescription = text })

/** Asked once, before the system's own prompt: what the pings are for. */
@Composable
fun NotifyPermissionDialog(onTurnOn: () -> Unit, onLater: () -> Unit) {
    val s = LocalStrings.current
    AlertDialog(
        onDismissRequest = onLater,
        title = { Text(s.notifyPermissionTitle, style = JudgeType.sectionTitle) },
        text = { Text(s.notifyPermissionBody, style = JudgeType.body) },
        confirmButton = { TextButton(onClick = onTurnOn, modifier = Modifier.testTag(NotifyTags.PERMISSION_ON)) { Text(s.notifyPermissionOn, color = Palette.ink) } },
        dismissButton = { TextButton(onClick = onLater, modifier = Modifier.testTag(NotifyTags.PERMISSION_LATER)) { Text(s.notifyPermissionLater, color = Palette.ink2) } },
        containerColor = Palette.paper,
    )
}
