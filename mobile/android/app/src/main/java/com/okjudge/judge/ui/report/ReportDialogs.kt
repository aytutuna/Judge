package com.okjudge.judge.ui.report

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import com.okjudge.judge.core.display.Errors
import com.okjudge.judge.core.display.UiError
import com.okjudge.judge.core.model.REPORT_REASONS
import com.okjudge.judge.core.model.ReportTarget
import com.okjudge.judge.i18n.LocalLang
import com.okjudge.judge.i18n.LocalStrings
import com.okjudge.judge.i18n.Strings
import com.okjudge.judge.ui.components.GhostButton
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.heightIn
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.StrokeCap
import com.okjudge.judge.ui.components.FormField
import com.okjudge.judge.ui.components.PrimaryButton
import com.okjudge.judge.ui.components.SheetHeader
import com.okjudge.judge.ui.theme.JudgeShapes
import com.okjudge.judge.ui.components.SheetDialog
import com.okjudge.judge.ui.theme.JudgeType
import com.okjudge.judge.ui.theme.Palette

object ReportTags {
    const val SHEET = "report.sheet"
    const val NOTE = "report.note"
    const val SEND = "report.send"
    const val SENT = "report.sent"
    const val ERROR = "report.error"
    const val HELP = "report.help"
    const val LINK = "report.link"
    const val BLOCK_LINK = "report.blockLink"
    const val BLOCK_YES = "block.yes"
    const val BLOCK_ERROR = "block.error"
    fun reason(key: String) = "report.reason.$key"
}

internal fun reasonLabel(s: Strings, key: String): String = when (key) {
    "harassment" -> s.reportReasonHarassment
    "hate" -> s.reportReasonHate
    "sexual" -> s.reportReasonSexual
    "intimate_image" -> s.reportReasonIntimateImage
    "self_harm" -> s.reportReasonSelfHarm
    "violence" -> s.reportReasonViolence
    "spam" -> s.reportReasonSpam
    "username" -> s.reportReasonUsername
    else -> s.reportReasonOther
}

internal fun reportError(s: Strings, lang: com.okjudge.judge.i18n.AppLang, error: UiError): String {
    val api = error as? UiError.Api
    return when {
        api?.code == "rate_limited" -> s.reportLimit
        api?.code == "not_found" -> s.reportUnavailable
        api == null -> Errors.message(error, s, lang)
        else -> s.reportFailed
    }
}

/** The report sheet in a dialog; [ReportSheet] is the content. */
@Composable
fun ReportDialog(form: ReportForm, name: String?, onOpenHelp: () -> Unit, onDismiss: () -> Unit) {
    SheetDialog(onDismiss) { ReportSheet(form, name, onOpenHelp, onDismiss) }
}

/**
 * The report sheet for a verdict, another side's text or a person. [name] is the username for a
 * person. The help for "Self-harm" and the "we'll look at this first" line follow the reason.
 */
@Composable
fun ReportSheet(form: ReportForm, name: String?, onOpenHelp: () -> Unit, onDismiss: () -> Unit) {
    val s = LocalStrings.current
    val lang = LocalLang.current
    val state = form.state.collectAsState().value
    val person = form.target.isPerson
    val reasons = REPORT_REASONS.filter { it != "username" || person }
    Column(Modifier.testTag(ReportTags.SHEET).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(16.dp)) {
        SheetHeader(if (person && name != null) s.reportTitlePerson(name) else s.reportTitle, s.appClose, onDismiss)
        if (state.sent) {
            Text(s.reportSent, style = JudgeType.slotTitle.copy(color = Palette.ink), modifier = Modifier.testTag(ReportTags.SENT))
            Text(s.reportSentHelp, style = JudgeType.slotText)
            when (state.reason) {
                "self_harm" -> SelfHarmHelp(onOpenHelp)
                "intimate_image" -> Text(s.reportIntimateHelp, style = JudgeType.slotText.copy(color = Palette.ink2))
            }
            GhostButton(s.appClose, null, onDismiss)
        } else {
            Text(s.reportLead, style = JudgeType.slotTitle.copy(color = Palette.ink))
            Column(
                Modifier
                    .fillMaxWidth()
                    .clip(JudgeShapes.branch)
                    .background(Palette.paper)
                    .border(1.dp, Palette.line2, JudgeShapes.branch),
            ) {
                reasons.forEach { key ->
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .heightIn(min = 48.dp)
                            .testTag(ReportTags.reason(key))
                            .selectable(selected = state.reason == key, role = Role.RadioButton, enabled = !state.sending) { form.pick(key) }
                            .padding(horizontal = 14.dp, vertical = 8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(reasonLabel(s, key), style = JudgeType.body.copy(color = Palette.ink), modifier = Modifier.weight(1f))
                        if (state.reason == key) Check()
                    }
                }
            }
            if (state.reason == "self_harm") SelfHarmHelp(onOpenHelp)
            if (state.reason == "intimate_image") Text(s.reportIntimateHelp, style = JudgeType.slotText.copy(color = Palette.ink2))
            FormField(
                label = s.reportNoteLabel,
                value = state.note,
                onChange = form::note,
                placeholder = s.reportNotePlaceholder,
                hint = s.reportNoteCount(state.note.length.toString()),
                singleLine = false,
                minHeight = 80,
                hintAtEnd = true,
                enabled = !state.sending,
                tag = ReportTags.NOTE,
            )
            state.error?.let {
                Text(reportError(s, lang, it), style = JudgeType.slotText.copy(color = Palette.danger), modifier = Modifier.testTag(ReportTags.ERROR))
            }
            Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
                PrimaryButton(
                    if (state.sending) s.reportSending else s.reportSubmit, state.canSend, form::send,
                    Modifier.fillMaxWidth().testTag(ReportTags.SEND),
                )
                if (state.sending) CircularProgressIndicator(Modifier.align(Alignment.CenterStart).padding(start = 20.dp).size(16.dp), color = Palette.paper, strokeWidth = 2.dp)
            }
        }
    }
}

@Composable
private fun SelfHarmHelp(onOpenHelp: () -> Unit) {
    val s = LocalStrings.current
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(s.reportSelfHarmHelp, style = JudgeType.body)
        GhostButton(s.cantJudgeSupportAction, null, onOpenHelp, Modifier.testTag(ReportTags.HELP))
    }
}

/** Confirm before blocking: what changes, and that the person is not told. */
@Composable
fun BlockDialog(form: BlockForm, onDismiss: () -> Unit) {
    val s = LocalStrings.current
    val lang = LocalLang.current
    val state = form.state.collectAsState().value
    val ask = form.ask
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(if (ask.fromCase) s.blockConfirmTitleSide(ask.name) else s.blockConfirmTitle(ask.name), style = JudgeType.sectionTitle) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(if (ask.fromCase) s.blockConfirmBodySide else s.blockConfirmBody, style = JudgeType.body)
                state.error?.let {
                    val text = if (it is UiError.Api) s.blockFailed else Errors.message(it, s, lang)
                    Text(text, style = JudgeType.footnote.copy(color = Palette.danger), modifier = Modifier.testTag(ReportTags.BLOCK_ERROR))
                }
            }
        },
        confirmButton = {
            TextButton(onClick = form::block, enabled = !state.sending, modifier = Modifier.testTag(ReportTags.BLOCK_YES)) {
                Text(s.blockYes, color = Palette.danger)
            }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text(s.appCancel, color = Palette.ink) } },
        containerColor = Palette.paper,
    )
}

@Composable
private fun Check() {
    val color = Palette.terraInk
    Canvas(Modifier.size(18.dp)) {
        val w = 2.dp.toPx()
        drawLine(color, Offset(size.width * 0.12f, size.height * 0.55f), Offset(size.width * 0.4f, size.height * 0.8f), w, StrokeCap.Round)
        drawLine(color, Offset(size.width * 0.4f, size.height * 0.8f), Offset(size.width * 0.9f, size.height * 0.2f), w, StrokeCap.Round)
    }
}

@Composable
internal fun Radio(selected: Boolean) {
    Box(
        Modifier.size(20.dp).clip(CircleShape).border(1.5.dp, if (selected) Palette.ink else Palette.line2, CircleShape),
        contentAlignment = Alignment.Center,
    ) {
        if (selected) Box(Modifier.size(10.dp).clip(CircleShape).background(Palette.ink))
    }
}

/** A quiet "Report" link under a verdict or a side's text. */
@Composable
fun ReportLink(onClick: () -> Unit, modifier: Modifier = Modifier) {
    val s = LocalStrings.current
    Box(modifier, contentAlignment = Alignment.CenterStart) {
        Text(
            s.reportAction,
            style = JudgeType.footnote.copy(color = Palette.ink2),
            modifier = Modifier
                .testTag(ReportTags.LINK)
                .clip(CircleShape)
                .clickable(role = Role.Button, onClick = onClick)
                .padding(horizontal = 8.dp, vertical = 10.dp),
        )
    }
}
