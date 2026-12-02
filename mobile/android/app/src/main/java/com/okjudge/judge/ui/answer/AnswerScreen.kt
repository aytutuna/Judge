package com.okjudge.judge.ui.answer

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.unit.dp
import com.okjudge.judge.core.cases.RespondStage
import com.okjudge.judge.core.display.ArgumentRules
import com.okjudge.judge.core.display.ContentLang
import com.okjudge.judge.core.display.PartyNames
import com.okjudge.judge.core.evidence.ImageSource
import com.okjudge.judge.core.model.CaseView
import com.okjudge.judge.i18n.LocalLang
import com.okjudge.judge.i18n.LocalStrings
import com.okjudge.judge.i18n.AppLang
import com.okjudge.judge.i18n.languageName
import com.okjudge.judge.ui.cases.AppealText
import com.okjudge.judge.ui.cases.ErrorLine
import com.okjudge.judge.ui.cases.Note
import com.okjudge.judge.ui.components.GhostButton
import com.okjudge.judge.ui.components.PrimaryButton
import com.okjudge.judge.ui.components.TextAction
import com.okjudge.judge.ui.components.TopBar
import com.okjudge.judge.ui.components.clearFocusOnTap
import com.okjudge.judge.ui.components.dragDismissesKeyboard
import com.okjudge.judge.ui.components.neonEdge
import com.okjudge.judge.ui.judging.rememberReducedMotion
import com.okjudge.judge.ui.premium.AddContextButton
import com.okjudge.judge.ui.report.ReportLink
import com.okjudge.judge.ui.premium.EvidenceRows
import com.okjudge.judge.ui.premium.rememberEvidencePicker
import com.okjudge.judge.ui.theme.JudgeShapes
import com.okjudge.judge.ui.theme.JudgeType
import com.okjudge.judge.ui.theme.LocalSides
import com.okjudge.judge.ui.theme.Palette
import com.okjudge.judge.ui.theme.Sides
import com.okjudge.judge.ui.verdict.CardActions
import com.okjudge.judge.ui.verdict.RulingSummary
import com.okjudge.judge.ui.verdict.TranslationStatus
import com.okjudge.judge.ui.verdict.TranslationView
import com.okjudge.judge.ui.verdict.VerdictDetails
import java.text.NumberFormat

object AnswerTags {
    const val MESSAGE = "answer.message"
    const val RETRY = "answer.retry"
    const val SIGN_IN = "answer.signIn"
    const val ANSWER_AS = "answer.answerAs"
    const val SWITCH = "answer.switch"
    const val TEXT = "answer.text"
    const val NAME = "answer.name"
    const val SUBMIT = "answer.submit"
    const val MOVED = "answer.moved"
    const val START_OWN = "answer.startOwn"
}

/** What the answer screen can ask for; the route wires these to [AnswerViewModel] and the app shell. */
data class AnswerActions(
    val onBack: (() -> Unit)? = null,
    val onReload: () -> Unit = {},
    val onSignIn: () -> Unit = {},
    val onAnswer: () -> Unit = {},
    val onSwitch: () -> Unit = {},
    val onText: (String) -> Unit = {},
    val onName: (String) -> Unit = {},
    val onAddEvidence: (List<ImageSource>) -> Unit = {},
    val onRemoveEvidence: (String) -> Unit = {},
    val onSubmit: () -> Unit = {},
    val onStartOwn: () -> Unit = {},
    val onTranslate: (String, AppLang) -> Unit = { _, _ -> },
    val onShareVerdict: (String, String) -> Unit = { _, _ -> },
    val onCopyVerdict: (String) -> Unit = {},
    /** Report the ruling a bystander reads; null leaves the link out. */
    val onReportVerdict: ((String) -> Unit)? = null,
)

/**
 * The invited person's page before they have answered (components/case/RespondScreen.tsx),
 * stateless. [signedIn] is null until the account is known. Once the person has answered,
 * the case screen takes over, so the stages after the answer are not drawn here.
 */
@Composable
fun AnswerScreen(
    state: AnswerUiState,
    signedIn: Boolean?,
    userName: String,
    suggestedName: String,
    canAnswer: Boolean,
    evidenceOn: Boolean,
    actions: AnswerActions,
    modifier: Modifier = Modifier,
) {
    val s = LocalStrings.current
    val view = state.view
    val stage = state.stage
    val closed = state.full || state.load == InviteLoad.CLOSED
    val shut = closed || stage?.shut == true
    val bystander = stage == RespondStage.VERDICT && view?.inAccount != true
    Column(modifier.fillMaxSize()) {
        TopBar(onBack = actions.onBack, backLabel = s.navVerdicts)
        val scroll = rememberScrollState()
        Column(
            Modifier
                .fillMaxSize()
                .clearFocusOnTap()
                .dragDismissesKeyboard()
                .verticalScroll(scroll)
                .imePadding()
                .padding(horizontal = 16.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Column(
                Modifier.widthIn(max = 640.dp).fillMaxWidth().padding(top = 4.dp, bottom = 40.dp),
                verticalArrangement = Arrangement.spacedBy(16.dp),
            ) {
                Text(
                    if (shut || bystander || stage == RespondStage.OWN_INVITE) s.respondInviteTitle else s.respondTitle,
                    style = JudgeType.sectionTitle.copy(fontSize = JudgeType.sectionTitle.fontSize * 1.3f),
                    modifier = Modifier.semantics { heading() },
                )
                when {
                    closed -> Closed(actions)
                    view == null || signedIn == null -> Unavailable(state, actions)
                    stage == RespondStage.OWN_INVITE -> Note(s.respondOwnInvite, Modifier.testTag(AnswerTags.MESSAGE))
                    stage?.shut == true -> Closed(actions, if (stage == RespondStage.EXPIRED) s.respondExpired else if (stage == RespondStage.WITHOUT_YOU) s.respondWithoutYou else s.respondClosed)
                    stage == RespondStage.FORM -> {
                        Note(s.respondLang(languageName(AppLang.fromTag(view.lang) ?: AppLang.EN, LocalLang.current, s)))
                        when {
                            !signedIn -> PrimaryButton(s.navSignIn, true, actions.onSignIn, Modifier.fillMaxWidth().testTag(AnswerTags.SIGN_IN))
                            !state.seated -> Seat(state, userName, canAnswer, actions)
                            else -> Form(state, suggestedName, evidenceOn, actions)
                        }
                    }
                    // Someone who took no part reads the ruling from the neutral side.
                    stage == RespondStage.VERDICT && view.inAccount != true -> Bystander(view, state, actions)
                    // Taking part: the case screen is drawn instead.
                    else -> Unit
                }
            }
        }
    }
}

@Composable
private fun Bystander(view: CaseView, state: AnswerUiState, answer: AnswerActions) {
    val current = view.current ?: return
    val s = LocalStrings.current
    var details by rememberSaveable { mutableStateOf(false) }
    var copied by remember { mutableStateOf(false) }
    val source = ContentLang.verdictLang(current.result)
    val uiLang = LocalLang.current
    LaunchedEffect(current.id, uiLang) { if (source != uiLang) answer.onTranslate(current.id, uiLang) }
    val translated = state.translated.takeIf { state.translatedKey == "${current.id}/${uiLang.tag}" }
    val lang = if (source == uiLang || translated != null) uiLang else source
    val shown = remember(current.result, translated) {
        if (translated != null) TranslationView(translated, TranslationStatus.TRANSLATED, source)
        else TranslationView(current.result, TranslationStatus.ORIGINAL, source)
    }
    val parties = PartyNames.partyNames(emptyList(), lang, s, current.result.sideCount)
    val shareable = view.removed == null
    val actions = CardActions(
        onShare = if (shareable) ({ answer.onShareVerdict(current.id, current.result.headline) }) else null,
        onCopy = if (shareable) ({ answer.onCopyVerdict(current.id); copied = true }) else null,
        copied = copied,
    )
    CompositionLocalProvider(LocalSides provides Sides.forViewer(null, Palette)) {
        if (details) {
            VerdictDetails(shown, parties, emptyList(), actions, showShare = shareable)
        } else {
            RulingSummary(shown, parties, actions, onDetails = { details = true }, reducedMotion = rememberReducedMotion(), showShare = shareable)
        }
        answer.onReportVerdict?.let { report -> ReportLink({ report(current.id) }) }
    }
}

@Composable
private fun Closed(actions: AnswerActions, text: String = LocalStrings.current.respondClosed) {
    val s = LocalStrings.current
    Note(text, Modifier.semantics { liveRegion = LiveRegionMode.Polite }.testTag(AnswerTags.MESSAGE))
    Note(s.respondStartOwn)
    GhostButton(s.respondStartOwnCta, null, actions.onStartOwn, Modifier.testTag(AnswerTags.START_OWN))
}

/** Loading, a link that does not work, or a load that failed. */
@Composable
private fun Unavailable(state: AnswerUiState, actions: AnswerActions) {
    val s = LocalStrings.current
    val failed = state.load == InviteLoad.ERROR
    val text = when {
        state.load == InviteLoad.MISSING -> s.respondNotFound
        failed -> s.caseLoadFailed
        else -> s.respondLoading
    }
    Text(
        text,
        style = JudgeType.body.copy(color = if (failed || state.load == InviteLoad.MISSING) Palette.danger else Palette.ink2),
        modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite }.testTag(AnswerTags.MESSAGE),
    )
    if (failed) GhostButton(s.appRetry, null, actions.onReload, Modifier.testTag(AnswerTags.RETRY))
}

/** Signed in, seat not taken: only Answer takes it. */
@Composable
private fun Seat(state: AnswerUiState, userName: String, canAnswer: Boolean, actions: AnswerActions) {
    val s = LocalStrings.current
    PrimaryButton(
        s.respondAnswerAs(userName),
        canAnswer && !state.opening,
        actions.onAnswer,
        Modifier.fillMaxWidth().testTag(AnswerTags.ANSWER_AS),
    )
    ErrorLine(state.openError) {}
    TextAction(s.respondSwitchAccount, actions.onSwitch, Modifier.testTag(AnswerTags.SWITCH))
}

@Composable
private fun Form(state: AnswerUiState, suggestedName: String, evidenceOn: Boolean, actions: AnswerActions) {
    val s = LocalStrings.current
    val lang = LocalLang.current
    val nf = remember(lang) { NumberFormat.getIntegerInstance(lang.locale) }
    var focused by remember { mutableStateOf(false) }
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        if (state.moved) Note(s.respondMoved, Modifier.testTag(AnswerTags.MOVED))
        Column(
            Modifier
                .fillMaxWidth()
                .neonEdge(LocalSides.current.mine.strong, focused, JudgeShapes.block)
                .onFocusChanged { focused = it.hasFocus }
                .padding(horizontal = 16.dp, vertical = 14.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            BasicTextField(
                value = state.text,
                onValueChange = actions.onText,
                readOnly = state.sending,
                textStyle = AppealText,
                cursorBrush = SolidColor(Palette.terraInk),
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(min = 130.dp)
                    .semantics { contentDescription = s.respondLabel }
                    .testTag(AnswerTags.TEXT),
                decorationBox = { inner ->
                    if (state.text.isEmpty()) Text(s.respondPlaceholder, style = AppealText.copy(color = Palette.placeholder))
                    inner()
                },
            )
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                if (evidenceOn && !state.evidence.full) {
                    AddContextButton(!state.sending, rememberEvidencePicker(state.evidence.room, actions.onAddEvidence))
                }
                Spacer(Modifier.weight(1f))
                Text(s.appInputCounter(nf.format(state.text.length), nf.format(ArgumentRules.MAX)), style = JudgeType.footnote.copy(textDirection = TextDirection.Ltr))
            }
        }
        if (evidenceOn && state.evidence.hasRows) {
            EvidenceRows(state.evidence, disabled = state.sending, onRemove = actions.onRemoveEvidence)
        }
        ErrorLine(state.error) {}
        Text(s.caseDisplayName, style = JudgeType.slotTitle)
        Box(
            Modifier
                .fillMaxWidth()
                .clip(JudgeShapes.field)
                .background(Palette.ivory)
                .border(1.dp, Palette.line2, JudgeShapes.field)
                .padding(horizontal = 14.dp, vertical = 12.dp),
        ) {
            BasicTextField(
                value = state.typedName ?: suggestedName,
                onValueChange = actions.onName,
                readOnly = state.sending,
                singleLine = true,
                textStyle = JudgeType.body,
                cursorBrush = SolidColor(Palette.terraInk),
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Words),
                modifier = Modifier.fillMaxWidth().testTag(AnswerTags.NAME),
            )
        }
        PrimaryButton(
            if (state.sending) s.caseCreating else s.respondSubmit,
            state.canSubmit,
            actions.onSubmit,
            Modifier.fillMaxWidth().testTag(AnswerTags.SUBMIT),
        )
    }
}
