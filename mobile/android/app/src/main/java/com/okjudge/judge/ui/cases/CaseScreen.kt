package com.okjudge.judge.ui.cases

import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.collapse
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.expand
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.okjudge.judge.core.cases.AppealArea
import com.okjudge.judge.core.cases.CaseLogic
import com.okjudge.judge.core.display.ArgumentRules
import com.okjudge.judge.core.display.ContentLang
import com.okjudge.judge.core.display.Errors
import com.okjudge.judge.core.display.PartyNames
import com.okjudge.judge.core.display.UiError
import com.okjudge.judge.core.display.Venues
import com.okjudge.judge.core.evidence.ImageSource
import com.okjudge.judge.core.model.CaseAppealView
import com.okjudge.judge.core.model.CaseEvidenceView
import com.okjudge.judge.core.model.CaseLiveSide
import com.okjudge.judge.core.model.CaseSideView
import com.okjudge.judge.core.model.CaseStatus
import com.okjudge.judge.core.model.CaseVerdictView
import com.okjudge.judge.core.model.CaseView
import com.okjudge.judge.core.model.LiveState
import com.okjudge.judge.core.model.NameMapping
import com.okjudge.judge.core.model.Rating
import com.okjudge.judge.core.model.Side
import com.okjudge.judge.i18n.LocalLang
import com.okjudge.judge.i18n.LocalStrings
import com.okjudge.judge.i18n.Strings
import com.okjudge.judge.ui.components.dragDismissesKeyboard
import com.okjudge.judge.ui.components.Balance
import com.okjudge.judge.ui.components.GhostButton
import com.okjudge.judge.ui.components.OverflowMenu
import com.okjudge.judge.ui.components.JudgeIcons
import com.okjudge.judge.ui.components.Kicker
import com.okjudge.judge.ui.components.PrimaryButton
import com.okjudge.judge.ui.components.TextAction
import com.okjudge.judge.ui.components.TintedIcon
import com.okjudge.judge.ui.components.TopBar
import com.okjudge.judge.ui.components.clearFocusOnTap
import com.okjudge.judge.ui.components.neonEdge
import com.okjudge.judge.ui.components.rememberIcon
import com.okjudge.judge.ui.home.SendButton
import com.okjudge.judge.ui.judging.JudgingScreen
import com.okjudge.judge.ui.premium.AddContextButton
import com.okjudge.judge.ui.premium.EvidencePicker
import com.okjudge.judge.ui.premium.EvidenceRows
import com.okjudge.judge.ui.premium.rememberEvidencePicker
import com.okjudge.judge.ui.theme.JudgeShapes
import com.okjudge.judge.ui.theme.JudgeType
import com.okjudge.judge.ui.theme.LocalSides
import com.okjudge.judge.ui.theme.Palette
import com.okjudge.judge.ui.theme.Sides
import com.okjudge.judge.core.display.CantJudge
import com.okjudge.judge.ui.verdict.CantJudgeCard
import com.okjudge.judge.ui.verdict.CardActions
import com.okjudge.judge.ui.verdict.VerdictBarActions
import com.okjudge.judge.ui.verdict.RatingRow
import com.okjudge.judge.ui.verdict.RulingSummary
import com.okjudge.judge.ui.verdict.showsRating
import com.okjudge.judge.ui.verdict.ShareActions
import com.okjudge.judge.ui.verdict.TranslationStatus
import com.okjudge.judge.ui.verdict.TranslationView
import com.okjudge.judge.ui.verdict.VerdictDetails
import java.text.NumberFormat
import kotlinx.coroutines.delay

object CaseTags {
    const val STATUS = "case.status"
    const val MESSAGE = "case.message"
    const val SHARE = "case.share"
    const val RESET = "case.reset"
    const val JUDGE_NOW = "case.judgeNow"
    const val JUDGE_ANSWERED = "case.judgeAnswered"


    /** The status row of one invited side. */
    fun live(side: Side): String = "case.live.${side.raw}"
    const val RETRY = "case.retry"
    const val START_OVER = "case.startOver"
    const val REMOVE = "case.remove"
    const val CONFIRM = "case.confirm"
    const val ERROR = "case.error"
    const val PRICING = "case.pricing"
    const val BANNER = "case.banner"
    const val APPEAL_TEXT = "case.appealText"
    const val APPEAL_SUBMIT = "case.appealSubmit"
    const val APPEAL_NOTE = "case.appealNote"
    const val APPEAL_COUNTER = "case.appealCounter"
    const val APPEAL_SIGN_IN = "case.appealSignIn"
    const val APPEAL_PRICING = "case.appealPricing"
    const val WRITE_TEXT = "case.writeText"
    const val WRITE_SUBMIT = "case.writeSubmit"
    const val NAMES_SWITCH = "case.namesSwitch"
    const val NAME_FIELD = "case.nameField"
    const val NAME_SAVE = "case.nameSave"
    const val NAMES_NOTE = "case.namesNote"
    const val VERDICT = "case.verdict"
    const val HISTORY = "case.history"
    const val SEND_FRIEND = "case.sendFriend"
    fun sideMenu(party: String) = "case.sideMenu.$party"
    fun reportSide(party: String) = "case.reportSide.$party"
    fun blockSide(party: String) = "case.blockSide.$party"
}

/** Everything the case screen can ask for; the route wires these to [CaseViewModel] and the app shell. */
data class CaseActions(
    val onBack: (() -> Unit)? = null,
    val onReload: () -> Unit = {},
    val onSignIn: () -> Unit = {},
    val onPricing: () -> Unit = {},
    val onStartOver: () -> Unit = {},
    val onJudgeNow: () -> Unit = {},
    val onRetry: () -> Unit = {},
    val onJudgeAnswered: () -> Unit = {},
    val onResetInvite: () -> Unit = {},
    val onRemove: () -> Unit = {},
    val onShareInvite: (String) -> Unit = {},
    val onOverlayFinished: () -> Unit = {},
    val onAppealText: (String) -> Unit = {},
    val onAddAppealEvidence: (List<ImageSource>) -> Unit = {},
    val onRemoveAppealEvidence: (String) -> Unit = {},
    val onSubmitAppeal: () -> Unit = {},
    val onSideText: (String) -> Unit = {},
    val onAddSideEvidence: (List<ImageSource>) -> Unit = {},
    val onRemoveSideEvidence: (String) -> Unit = {},
    val onSubmitSide: () -> Unit = {},
    val onTypedName: (String) -> Unit = {},
    val onSaveName: () -> Unit = {},
    val onNamesVisible: (Boolean) -> Unit = {},
    val onShareVerdict: ((id: String, headline: String) -> Unit)? = null,
    val onCopyVerdict: ((id: String) -> Unit)? = null,
    val onLoadRating: (verdictId: String) -> Unit = {},
    val onRate: (Rating) -> Unit = {},
    /** Report the case's current verdict; null leaves the link out. */
    val onReportVerdict: ((verdictId: String) -> Unit)? = null,
    /** Report or block another side by its letter. */
    val onReportSide: ((party: String) -> Unit)? = null,
    val onBlockSide: ((party: String) -> Unit)? = null,
    /** Opens "Send to a friend" for this case while it waits for answers. */
    val onSendToFriend: (() -> Unit)? = null,
)

private enum class Confirm { JUDGE_NOW, JUDGE_ANSWERED, RESET, REMOVE }

/**
 * The owner's case screen (components/case/CaseScreen.tsx), stateless: the
 * status of the case decides the body (waiting with the invite link,
 * judging, the ruling with appeals and history, failed, expired), with
 * the removed banner, the owner's names, the accounts as the judges read
 * them and removal below. The ruling's details replace the page while open.
 * [otherName] is who the case waits for, as typed on Home. The viewer's
 * party is drawn green throughout.
 */
@Composable
fun CaseScreen(
    state: CaseUiState,
    evidenceOn: Boolean,
    actions: CaseActions,
    reducedMotion: Boolean,
    modifier: Modifier = Modifier,
    otherName: String? = null,
    teen: Boolean = false,
) {
    CompositionLocalProvider(LocalSides provides Sides.forViewer(state.view?.yourParty, Palette)) {
        CaseScreenBody(state, evidenceOn, actions, reducedMotion, modifier, otherName, teen)
    }
}

@Composable
private fun CaseScreenBody(
    state: CaseUiState,
    evidenceOn: Boolean,
    actions: CaseActions,
    reducedMotion: Boolean,
    modifier: Modifier,
    otherName: String?,
    teen: Boolean,
) {
    val s = LocalStrings.current
    val view = state.view
    var confirm by rememberSaveable { mutableStateOf<Confirm?>(null) }
    var details by rememberSaveable { mutableStateOf(false) }
    var appealOpen by rememberSaveable { mutableStateOf(false) }
    val current = view?.current?.takeIf { view.status == CaseStatus.JUDGED }
    val area = view?.let(CaseLogic::appealArea) ?: AppealArea.None
    var wasJudging by remember { mutableStateOf(false) }
    LaunchedEffect(area) {
        // Sent, or locked in the meantime: the sheet has nothing left to do.
        if (!area.opensSheet) appealOpen = false
        // The round failed: back to the form, which says why.
        if (wasJudging && area is AppealArea.Form && area.failed != null) appealOpen = true
        wasJudging = area == AppealArea.Judging
    }
    val addContext: (() -> Unit)? = if (area.opensSheet) ({ appealOpen = true }) else null

    Column(modifier.fillMaxSize()) {
        if (details && current != null) {
            BackHandler { details = false }
            val shareActions = caseCardActions(current, view.removed == null, actions, addContext)
            TopBar(
                onBack = { details = false }, backLabel = s.appVerdictBack, backText = s.appVerdictBack,
                trailing = { VerdictBarActions(shareActions, actions.onReportVerdict?.let { report -> { report(current.id) } }) },
            )
            Column(
                Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                CaseVerdict(
                    current, state.names, linked = view.removed == null, actions, addContext,
                    details = true,
                    onDetails = {},
                    reducedMotion = reducedMotion,
                    showShare = false,
                    modifier = Modifier.widthIn(max = 640.dp).fillMaxWidth().padding(top = 4.dp, bottom = 32.dp),
                )
            }
            return@Column
        }
        val shown = view?.current?.takeIf { view.removed == null }
        TopBar(
            onBack = actions.onBack, backLabel = s.navVerdicts, title = "",
            trailing = shown?.let { v -> { VerdictBarActions(CardActions(null, null, false), actions.onReportVerdict?.let { report -> { report(v.id) } }) } },
        )
        if (view == null) {
            Column(Modifier.fillMaxSize().padding(horizontal = 20.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
                Header(null)
                val message = when (state.status) {
                    CaseLoadStatus.LOADING -> s.caseLoading
                    CaseLoadStatus.MISSING -> s.caseNotFound
                    CaseLoadStatus.SIGNIN -> s.caseSignIn
                    else -> s.caseLoadFailed
                }
                Text(
                    message,
                    style = JudgeType.body.copy(color = if (state.status == CaseLoadStatus.ERROR) Palette.danger else Palette.ink2),
                    modifier = Modifier.testTag(CaseTags.MESSAGE).semantics { liveRegion = LiveRegionMode.Polite },
                )
                when (state.status) {
                    CaseLoadStatus.SIGNIN -> PrimaryButton(s.navSignIn, true, actions.onSignIn, Modifier.fillMaxWidth())
                    CaseLoadStatus.ERROR -> GhostButton(s.appRetry, null, actions.onReload)
                    else -> Unit
                }
            }
            return@Column
        }

        val overlay = state.overlay
        if (overlay != null) {
            Column(Modifier.fillMaxSize().padding(horizontal = 20.dp)) {
                Header(view.status)
                Text(
                    if (view.respondentAnswered) s.caseAnswered else s.caseJudgingAlone,
                    style = JudgeType.body.copy(color = Palette.sageInk),
                    modifier = Modifier.padding(top = 12.dp).semantics { liveRegion = LiveRegionMode.Polite },
                )
                JudgingScreen(
                    done = overlay.done,
                    result = if (overlay.done) view.current?.result else null,
                    names = state.names,
                    startedAt = remember { System.currentTimeMillis() },
                    reducedMotion = reducedMotion,
                    onFinished = actions.onOverlayFinished,
                    onCancel = { actions.onBack?.invoke() },
                    showCancel = false,
                    sideCount = view.sideCount,
                    venue = view.venue ?: Venues.COURT,
                    modifier = Modifier.weight(1f),
                )
            }
            return@Column
        }

        // With three or four sides the case waits for several people: the invites name them.
        val waitingFor = if (view.isMany) null else otherName?.trim()?.takeIf { it.isNotEmpty() } ?: view.display.b?.trim()?.takeIf { it.isNotEmpty() }
        val scroll = rememberScrollState()
        Column(
            Modifier.fillMaxSize().clearFocusOnTap().dragDismissesKeyboard().verticalScroll(scroll, enabled = scroll.canScrollForward || scroll.canScrollBackward).imePadding().padding(horizontal = 16.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Column(
                Modifier.widthIn(max = 640.dp).fillMaxWidth().padding(top = 11.dp, bottom = 40.dp),
                verticalArrangement = Arrangement.spacedBy(20.dp),
            ) {
                val theyWrote = view.status == CaseStatus.AWAITING && view.ownerSideMissing && view.respondentAnswered
                val writing = view.status == CaseStatus.AWAITING && view.ownerSideMissing && view.role == "owner"
                if (writing) {
                    WriteHead(view.respondentAnswered)
                } else if (view.status == CaseStatus.AWAITING && !theyWrote) {
                    WaitingHeader(waitingFor, view.isMany)
                } else {
                    // The owner is who everyone waits for now, not the other side.
                    Header(view.status.takeUnless { theyWrote && view.role == "owner" })
                }
                if (view.removed != null) {
                    Banner(if (state.removedNow) s.caseRemoved else s.caseRemovedBanner)
                }
                Body(state, view, waitingFor, evidenceOn, actions, addContext, onDetails = { details = true }, reducedMotion) { confirm = it }
                if (view.verdicts.isNotEmpty() && view.removed == null) NamesTools(state, view, actions, teen)
                val bothRead = view.sides.size > 1
                AccountsRead(
                    title = if (bothRead) s.caseAccounts else s.caseYourSide,
                    sides = if (bothRead) view.sides else view.sides.filter { it.party == view.yourParty },
                    appeals = if (bothRead || view.oneSided) view.appeals else emptyList(),
                    yourParty = view.yourParty,
                    sideCount = view.sideCount,
                    onReport = actions.onReportSide,
                    onBlock = actions.onBlockSide,
                )
                val canRemove = view.status != CaseStatus.JUDGING && !view.appealJudging && view.removed == null
                if (canRemove) {
                    TextAction(if (view.role == "respondent") s.respondRemove else s.caseRemove, { confirm = Confirm.REMOVE }, Modifier.testTag(CaseTags.REMOVE), color = Palette.danger, flush = true)
                }
            }
        }
    }

    if (appealOpen && area.opensSheet && view != null) {
        AppealSheet(
            area = area,
            draft = state.appealDraft,
            // The server refuses evidence on a free case's appeal.
            evidenceOn = evidenceOn && view.premium,
            cost = s.appAppealCostCase,
            actions = AppealFormActions(
                onText = actions.onAppealText,
                onAddEvidence = actions.onAddAppealEvidence,
                onRemoveEvidence = actions.onRemoveAppealEvidence,
                onSubmit = actions.onSubmitAppeal,
                onSignIn = actions.onSignIn,
                onPricing = actions.onPricing,
            ),
            onClose = { appealOpen = false },
        )
    }

    val shown = confirm
    if (shown != null && view != null) {
        val expired = view.status == CaseStatus.EXPIRED
        val (title, text, yes) = when (shown) {
            // Expired: the held unit went back, so a new one is spent.
            Confirm.JUDGE_NOW -> Triple(
                s.caseJudgeNow,
                if (expired) s.caseJudgeExpiredConfirm else s.caseJudgeNowConfirm,
                if (expired) s.caseJudgeExpiredYes else s.caseJudgeNowYes,
            )
            Confirm.JUDGE_ANSWERED -> Triple(s.caseJudgeAnswered, s.caseJudgeAnsweredConfirm, if (expired) s.caseJudgeExpiredYes else s.caseJudgeNowYes)
            Confirm.RESET -> Triple(s.caseInviteReset, s.caseInviteResetConfirm, s.caseInviteResetYes)
            Confirm.REMOVE ->
                if (view.role == "respondent") Triple(s.respondRemove, s.respondRemoveConfirm, s.caseRemoveYes)
                else Triple(s.caseRemove, s.caseRemoveConfirm, s.caseRemoveYes)
        }
        AlertDialog(
            onDismissRequest = { confirm = null },
            title = { Text(title, style = JudgeType.sectionTitle) },
            text = { Text(text, style = JudgeType.body) },
            confirmButton = {
                TextButton(
                    onClick = {
                        confirm = null
                        when (shown) {
                            Confirm.JUDGE_NOW -> actions.onJudgeNow()
                            Confirm.JUDGE_ANSWERED -> actions.onJudgeAnswered()
                            Confirm.RESET -> actions.onResetInvite()
                            Confirm.REMOVE -> actions.onRemove()
                        }
                    },
                    modifier = Modifier.testTag(CaseTags.CONFIRM),
                ) { Text(yes, color = if (shown == Confirm.REMOVE) Palette.danger else Palette.ink) }
            },
            dismissButton = { TextButton(onClick = { confirm = null }) { Text(s.caseCancel, color = Palette.ink) } },
            containerColor = Palette.paper,
        )
    }
}

/** The invite link's Share: filled ink, as the iPhone draws it. */
@Composable
private fun InviteButton(text: String, onClick: () -> Unit, modifier: Modifier = Modifier) {
    val shape = RoundedCornerShape(14.dp)
    Row(
        modifier
            .heightIn(min = 46.dp)
            .clip(shape)
            .background(Palette.ink)
            .semantics { role = Role.Button }
            .clickable(onClick = onClick)
            .padding(horizontal = 10.dp, vertical = 6.dp),
        horizontalArrangement = Arrangement.spacedBy(6.dp, Alignment.CenterHorizontally),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        TintedIcon(rememberIcon(Palette.paper) { JudgeIcons.share(it) }, 16)
        Text(text, style = JudgeType.slotTitle.copy(color = Palette.paper), textAlign = TextAlign.Center)
    }
}

/** While the judges work: the rocking balance and the helper line for the case tier. */
@Composable
private fun CaseJudgingCard(premium: Boolean, reducedMotion: Boolean) {
    val s = LocalStrings.current
    val angle = if (reducedMotion) 0f else {
        rememberInfiniteTransition(label = "rock").animateFloat(
            -4f, 4f, infiniteRepeatable(tween(1200, easing = FastOutSlowInEasing), RepeatMode.Reverse), label = "rock",
        ).value
    }
    Column(
        Modifier
            .fillMaxWidth()
            .clip(JudgeShapes.card)
            .background(Palette.paper)
            .border(1.dp, Palette.line, JudgeShapes.card)
            .padding(20.dp)
            .semantics(mergeDescendants = true) {},
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(18.dp),
    ) {
        Balance(angle, Modifier.size(180.dp, 140.dp))
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            CircularProgressIndicator(Modifier.size(16.dp), color = Palette.muted, strokeWidth = 2.dp)
            Text(s.caseStatusJudging, style = JudgeType.slotTitle.copy(color = Palette.ink))
        }
        if (!premium) Text(s.thinkingHelper, style = JudgeType.slotText, textAlign = TextAlign.Center)
    }
}

/** "Case · waiting" and who for. */
@Composable
private fun WaitingHeader(name: String?, many: Boolean) {
    val s = LocalStrings.current
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Kicker(s.appCaseWaitingKicker, color = Palette.sageInk)
        Text(
            if (many) s.shellCaseWaiting else if (name != null) s.appCaseWaitingFor(name) else s.caseStatusAwaiting,
            style = JudgeType.caseTitle.copy(fontSize = 34.sp, lineHeight = (34 * 1.04).sp),
            modifier = Modifier.semantics { heading() },
        )
    }
}

@Composable
private fun Header(status: CaseStatus?) {
    val s = LocalStrings.current
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        HeadTitle(s.caseTitle)
        if (status != null) StatusChip(status, Modifier.testTag(CaseTags.STATUS))
    }
}

@Composable
private fun HeadTitle(text: String) {
    Text(
        text,
        style = JudgeType.sectionTitle.copy(fontSize = JudgeType.sectionTitle.fontSize * 1.3f),
        modifier = Modifier.semantics { heading() },
    )
}

/** The owner's side is still to be written, on a case the link started. */
@Composable
private fun WriteHead(answered: Boolean) {
    val s = LocalStrings.current
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        HeadTitle(s.caseWriteTitle)
        Text(if (answered) s.caseWriteLeadAnswered else s.caseWriteLead, style = JudgeType.body.copy(fontSize = 14.sp, lineHeight = (14 * 1.45).sp, color = Palette.ink2))
    }
}

@Composable
fun StatusChip(status: CaseStatus, modifier: Modifier = Modifier) {
    val s = LocalStrings.current
    val dot = when (status) {
        CaseStatus.AWAITING -> Palette.terra
        CaseStatus.JUDGING -> Palette.sageStrong
        CaseStatus.JUDGED -> Palette.ink
        CaseStatus.FAILED -> Palette.danger
        CaseStatus.EXPIRED -> Palette.muted
    }
    Row(
        modifier
            .clip(JudgeShapes.chip)
            .background(Palette.paper)
            .border(1.dp, Palette.line2, JudgeShapes.chip)
            .semantics(mergeDescendants = true) {}
            .padding(horizontal = 11.dp, vertical = 5.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Box(Modifier.size(8.dp).clip(CircleShape).background(dot))
        Text(s.text(status.key) ?: status.raw, style = JudgeType.small.copy(fontSize = 12.5.sp, color = Palette.ink))
    }
}

@Composable
private fun Banner(text: String) {
    Text(
        text,
        style = JudgeType.slotTitle.copy(color = Palette.ink),
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(16.dp))
            .background(Palette.strata.copy(alpha = 0.6f))
            .border(1.dp, Palette.stone, RoundedCornerShape(16.dp))
            .semantics { liveRegion = LiveRegionMode.Polite }
            .testTag(CaseTags.BANNER)
            .padding(14.dp),
    )
}

@Composable
internal fun Note(text: String, modifier: Modifier = Modifier, color: Color = Palette.ink2) {
    Text(text, style = JudgeType.body.copy(color = color), modifier = modifier)
}

@Composable
internal fun ErrorLine(error: UiError?, onPricing: () -> Unit) {
    if (error == null) return
    val s = LocalStrings.current
    val lang = LocalLang.current
    Text(
        Errors.message(error, s, lang),
        style = JudgeType.body.copy(fontSize = 15.sp, color = Palette.danger),
        modifier = Modifier.semantics { liveRegion = LiveRegionMode.Assertive }.testTag(CaseTags.ERROR),
    )
    if (Errors.opens(error) == Errors.Opens.PRICING) {
        GhostButton(s.tierGetPremium, null, onPricing, Modifier.testTag(CaseTags.PRICING))
    }
}

@Composable
private fun Card(modifier: Modifier = Modifier, shape: Shape = JudgeShapes.block, pad: Dp = 16.dp, content: @Composable ColumnScope.() -> Unit) {
    Column(
        modifier
            .fillMaxWidth()
            .clip(shape)
            .background(Palette.paper)
            .border(1.dp, Palette.line, shape)
            .padding(pad),
        verticalArrangement = Arrangement.spacedBy(12.dp),
        content = content,
    )
}

@Composable
private fun Body(
    state: CaseUiState,
    view: CaseView,
    waitingFor: String?,
    evidenceOn: Boolean,
    actions: CaseActions,
    onAddContext: (() -> Unit)?,
    onDetails: () -> Unit,
    reducedMotion: Boolean,
    ask: (Confirm) -> Unit,
) {
    val s = LocalStrings.current
    val lang = LocalLang.current
    when (view.status) {
        CaseStatus.AWAITING -> {
            val sideMissing = view.ownerSideMissing
            val writing = sideMissing && view.role == "owner"
            if (writing) {
                WriteSide(state.sideDraft, evidenceOn && view.premium, actions)
            } else if (sideMissing && view.respondentAnswered) {
                Note(s.respondSentWaiting, Modifier.semantics { liveRegion = LiveRegionMode.Polite })
            }
            view.live.orEmpty().forEach { LiveRow(it) }
            view.inviteUrl?.let { url ->
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    InviteButton(s.caseInviteShare, { actions.onShareInvite(url) }, Modifier.fillMaxWidth().testTag(CaseTags.SHARE))
                    if (view.canRotate) {
                        TextAction(s.caseInviteReset, { if (!state.busy) ask(Confirm.RESET) }, Modifier.testTag(CaseTags.RESET), color = Palette.terraInk, flush = true)
                    }
                    if (state.resetDone) {
                        Text(s.caseInviteResetDone, style = JudgeType.slotText.copy(color = Palette.sageInk), modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite })
                    }
                }
                if (!writing) {
                    actions.onSendToFriend?.let { send ->
                        GhostButton(s.friendsSendAction, null, send, Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag(CaseTags.SEND_FRIEND))
                    }
                }
            }
            ErrorLine(state.actionError, actions.onPricing)
            val judgeAnswered = view.isMany && view.canJudgeAnswered && !sideMissing
            if (judgeAnswered || (view.canJudgeNow && !sideMissing && !view.isMany)) {
                GhostButton(
                    if (judgeAnswered) s.caseJudgeAnswered else if (waitingFor != null) s.appCaseJudgeNowWithout(waitingFor) else s.caseJudgeNow,
                    null,
                    { if (!state.busy) ask(if (judgeAnswered) Confirm.JUDGE_ANSWERED else Confirm.JUDGE_NOW) },
                    Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag(if (judgeAnswered) CaseTags.JUDGE_ANSWERED else CaseTags.JUDGE_NOW),
                )
            }
        }
        CaseStatus.JUDGING -> {
            // Normally covered by the judging animation; shown after it was dismissed.
            Note(if (view.respondentAnswered) s.caseAnswered else s.caseJudgingAlone, Modifier.semantics { liveRegion = LiveRegionMode.Polite })
            CaseJudgingCard(view.premium, reducedMotion)
        }
        CaseStatus.JUDGED -> {
            val current = view.current
            if (current != null) {
                if (view.oneSided) Note(s.caseOneSided)
                CaseVerdict(
                    current, state.names, linked = view.removed == null, actions, onAddContext,
                    details = false,
                    onDetails = onDetails,
                    reducedMotion = reducedMotion,
                    modifier = Modifier.testTag(CaseTags.VERDICT),
                )
                if (view.removed == null) {
                    // The case's current verdict, an appeal round's included; the viewer is always signed in here.
                    LaunchedEffect(current.id) { actions.onLoadRating(current.id) }
                    if (showsRating(signedOut = false, canRate = state.canRate)) RatingRow(state.rating, actions.onRate)
                }
                AppealNote(CaseLogic.appealArea(view))
                VerdictHistory(view, state.names, reducedMotion)
            }
        }
        CaseStatus.FAILED -> if (view.role == "respondent") {
            // Only the person who invited can try again.
            Banner(s.respondFailed)
        } else {
            Banner(
                when {
                    view.lastError == "quota" -> s.errorQuota
                    view.premium -> s.caseFailedBody
                    else -> s.caseFailedBodyFree
                },
            )
            ErrorLine(state.actionError, actions.onPricing)
            PrimaryButton(s.caseRetry, !state.busy, actions.onRetry, Modifier.fillMaxWidth().testTag(CaseTags.RETRY))
        }
        CaseStatus.EXPIRED -> if (view.role == "respondent") {
            Banner(s.respondExpired)
        } else {
            Banner(if (view.premium) s.caseExpiredBody else s.caseExpiredBodyFree)
            ErrorLine(state.actionError, actions.onPricing)
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                if (view.isMany && view.canJudgeAnswered && !view.ownerSideMissing) {
                    PrimaryButton(s.caseJudgeAnswered, !state.busy, { ask(Confirm.JUDGE_ANSWERED) }, Modifier.testTag(CaseTags.JUDGE_ANSWERED))
                } else if (view.canJudgeNow && !view.ownerSideMissing) {
                    PrimaryButton(s.caseJudgeNow, !state.busy, { ask(Confirm.JUDGE_NOW) }, Modifier.testTag(CaseTags.JUDGE_NOW))
                }
                GhostButton(s.caseStartOver, null, actions.onStartOver, Modifier.testTag(CaseTags.START_OVER))
            }
        }
    }
}

/** One invited side: its letter on its colour, the name it chose once it has answered, and where it stands. */
@Composable
private fun LiveRow(live: CaseLiveSide) {
    val s = LocalStrings.current
    val side = live.side ?: return
    val shown = live.name?.trim()?.takeIf { it.isNotEmpty() }
    val name = shown ?: PartyNames.label(side, s)
    val (label, color) = when (live.liveState) {
        LiveState.WAITING -> s.caseSideWaiting to Palette.ink
        LiveState.OPENED -> s.caseSideOpened to Palette.ink
        LiveState.TYPING -> s.caseSideTyping to Palette.ink
        LiveState.ANSWERED -> s.caseSideAnswered to Palette.sageInk
    }
    Row(
        Modifier.fillMaxWidth().semantics(mergeDescendants = true) { contentDescription = "$name, $label" }.testTag(CaseTags.live(side)),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        SideAvatar(side)
        if (shown != null) Text(shown, style = JudgeType.slotTitle.copy(color = Palette.ink), modifier = Modifier.weight(1f), maxLines = 1)
        Text(label, style = JudgeType.slotTitle.copy(color = color))
    }
}

/** The owner's own side, for a case whose link was made first; the other person may have written theirs already. */
@Composable
private fun WriteSide(draft: SideDraft, evidenceOn: Boolean, actions: CaseActions) {
    val s = LocalStrings.current
    val lang = LocalLang.current
    val nf = remember(lang) { NumberFormat.getIntegerInstance(lang.locale) }
    var focused by remember { mutableStateOf(false) }
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Column(
            Modifier
                .fillMaxWidth()
                .neonEdge(LocalSides.current.mine.strong, focused, JudgeShapes.block)
                .onFocusChanged { focused = it.hasFocus }
                .padding(horizontal = 16.dp, vertical = 14.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            BasicTextField(
                value = draft.text,
                onValueChange = actions.onSideText,
                readOnly = draft.sending,
                textStyle = AppealText,
                cursorBrush = SolidColor(Palette.terraInk),
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(min = 130.dp)
                    .semantics { contentDescription = s.caseWritePlaceholder }
                    .testTag(CaseTags.WRITE_TEXT),
                decorationBox = { inner ->
                    if (draft.text.isEmpty()) Text(s.caseWritePlaceholder, style = AppealText.copy(color = Palette.placeholder))
                    inner()
                },
            )
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                if (evidenceOn && !draft.evidence.full) {
                    AddContextButton(!draft.sending, rememberEvidencePicker(draft.evidence.room, actions.onAddSideEvidence))
                }
                Spacer(Modifier.weight(1f))
                Text(s.appInputCounter(nf.format(draft.text.length), nf.format(ArgumentRules.MAX)), style = JudgeType.footnote.copy(textDirection = TextDirection.Ltr))
            }
        }
        if (evidenceOn && draft.evidence.hasRows) {
            EvidenceRows(draft.evidence, disabled = draft.sending, onRemove = actions.onRemoveSideEvidence)
        }
        ErrorLine(draft.error, actions.onPricing)
        PrimaryButton(
            if (draft.sending) s.appealSending else s.caseWriteSubmit,
            draft.canSubmit,
            actions.onSubmitSide,
            Modifier.fillMaxWidth().testTag(CaseTags.WRITE_SUBMIT),
        )
    }
}

/** A side's letter on its colour. */
@Composable
private fun SideAvatar(side: Side) {
    Box(
        Modifier.size(28.dp).clip(CircleShape).background(LocalSides.current.of(side.raw).ink).clearAndSetSemantics { },
        contentAlignment = Alignment.Center,
    ) {
        Text(side.letter, style = JudgeType.micro.copy(fontSize = 12.sp, color = Palette.paper, letterSpacing = 0.sp))
    }
}

@Composable
private fun caseCardActions(verdict: CaseVerdictView, linked: Boolean, actions: CaseActions, onAddContext: (() -> Unit)?): CardActions {
    var copied by remember { mutableStateOf(false) }
    LaunchedEffect(copied) {
        if (copied) {
            delay(2000)
            copied = false
        }
    }
    return CardActions(
        onShare = if (linked) actions.onShareVerdict?.let { share -> { share(verdict.id, verdict.result.headline) } } else null,
        onCopy = if (linked) actions.onCopyVerdict?.let { copy -> { copy(verdict.id); copied = true } } else null,
        copied = copied,
        onAddContext = onAddContext,
    )
}

/**
 * A case ruling with the owner's names restored: the summary, or its
 * details when [details]. Share and copy only while the case's links are open.
 */
@Composable
private fun CaseVerdict(
    verdict: CaseVerdictView,
    names: List<NameMapping>,
    linked: Boolean,
    actions: CaseActions,
    onAddContext: (() -> Unit)?,
    details: Boolean,
    onDetails: () -> Unit,
    reducedMotion: Boolean,
    modifier: Modifier = Modifier,
    showShare: Boolean = true,
) {
    val s = LocalStrings.current
    val result = verdict.result
    val selfLang = ContentLang.verdictLang(result)
    val view = remember(result, names) { TranslationView(result, TranslationStatus.ORIGINAL, selfLang).personalized(names, selfLang) }
    val cardActions = caseCardActions(verdict, linked, actions, onAddContext)
    val parties = PartyNames.partyNames(names, selfLang, s, result.sideCount)
    val restored = PartyNames.restoredNames(names, selfLang, result.sideCount)
    if (details) {
        VerdictDetails(view, parties, restored, cardActions, modifier, showShare = showShare)
    } else {
        RulingSummary(view, parties, cardActions, onDetails, reducedMotion, modifier, restoredNames = restored)
    }
}

/** Earlier rulings of the case, newest first, each collapsed until opened in full (VerdictHistory). */
@Composable
private fun VerdictHistory(view: CaseView, names: List<NameMapping>, reducedMotion: Boolean) {
    val earlier = view.verdicts.dropLast(1).reversed()
    if (earlier.isEmpty()) return
    val s = LocalStrings.current
    val lang = LocalLang.current
    Column(Modifier.testTag(CaseTags.HISTORY), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Kicker(s.appealHistory, Modifier.semantics { heading() })
        earlier.forEach { v ->
            var open by rememberSaveable(v.id) { mutableStateOf(false) }
            Column(
                Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(18.dp))
                    .background(Palette.paper)
                    .border(1.dp, Palette.line, RoundedCornerShape(18.dp))
                    .padding(horizontal = 14.dp),
            ) {
                Row(
                    Modifier.fillMaxWidth().heightIn(min = 48.dp).foldToggle(open) { open = !open },
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Text(s.appealPrevious, style = JudgeType.slotTitle.copy(color = Palette.ink), modifier = Modifier.weight(1f))
                    Text(Errors.formatDate(lang, v.createdAt) ?: "", style = JudgeType.footnote)
                    TintedIcon(rememberIcon(Palette.ink2) { JudgeIcons.chevron(it) }, 16, Modifier.rotate(if (open) 90f else 0f))
                }
                if (open) {
                    CaseVerdict(v, names, linked = false, CaseActions(), null, details = true, onDetails = {}, reducedMotion = reducedMotion, modifier = Modifier.padding(bottom = 14.dp))
                }
            }
        }
    }
}

/** A fold-out header: tappable across its whole height and announced as expanded or collapsed. */
private fun Modifier.foldToggle(open: Boolean, onToggle: () -> Unit): Modifier = this
    .semantics { if (open) collapse { onToggle(); true } else expand { onToggle(); true } }
    .clickable(role = Role.Button, onClick = onToggle)

/** What the appeal form can ask for. */
data class AppealFormActions(
    val onText: (String) -> Unit = {},
    val onAddEvidence: (List<ImageSource>) -> Unit = {},
    val onRemoveEvidence: (String) -> Unit = {},
    val onSubmit: () -> Unit = {},
    val onSignIn: () -> Unit = {},
    val onPricing: () -> Unit = {},
)

/** The appeal area's inline notes: re-judging, or why no more context can be added. Nothing for the others. */
@Composable
fun AppealNote(area: AppealArea, modifier: Modifier = Modifier) {
    val s = LocalStrings.current
    when (area) {
        AppealArea.Judging -> Row(
            modifier.semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite }.testTag(CaseTags.APPEAL_NOTE),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            CircularProgressIndicator(Modifier.size(14.dp), color = Palette.sageInk, strokeWidth = 1.5.dp)
            Note(s.appealJudging, color = Palette.sageInk)
        }
        AppealArea.Busy, AppealArea.Used, AppealArea.Limit -> Note(
            when (area) {
                AppealArea.Busy -> s.appealBusy
                AppealArea.Limit -> s.appAppealLimit
                else -> s.appAppealUsed
            },
            modifier.testTag(CaseTags.APPEAL_NOTE),
        )
        else -> Unit
    }
}

/** Whether "Add context & appeal" has a sheet to open: the form, or why it is locked. */
val AppealArea.opensSheet: Boolean
    get() = this is AppealArea.Form || this is AppealArea.Upsell || this is AppealArea.Blocked

/** "Add context & appeal" as a bottom sheet over the ruling; see [AppealPanel]. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AppealSheet(
    area: AppealArea,
    draft: AppealDraft,
    evidenceOn: Boolean,
    cost: String,
    actions: AppealFormActions,
    onClose: () -> Unit,
) {
    ModalBottomSheet(
        onDismissRequest = onClose,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = Palette.paper,
        scrimColor = Palette.ink.copy(alpha = 0.42f),
        shape = RoundedCornerShape(topStart = 28.dp, topEnd = 28.dp),
        dragHandle = { Box(Modifier.padding(top = 10.dp).size(width = 40.dp, height = 5.dp).clip(JudgeShapes.chip).background(Palette.stone)) },
    ) {
        val scroll = rememberScrollState()
        AppealPanel(area, draft, evidenceOn, cost, actions, onClose, Modifier.clearFocusOnTap().dragDismissesKeyboard().verticalScroll(scroll).imePadding())
    }
}

/**
 * The sheet's content (AppealSection): the title and close, then the form
 * (what the judges missed, a screenshot, what it costs, "Rule again"), or
 * the sign-in or pricing way in while it is locked. Cases and the writer's
 * one-sided verdicts share it; [cost] says what one round spends.
 */
@Composable
fun AppealPanel(
    area: AppealArea,
    draft: AppealDraft,
    evidenceOn: Boolean,
    cost: String,
    actions: AppealFormActions,
    onClose: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val s = LocalStrings.current
    Column(
        modifier.fillMaxWidth().padding(start = 20.dp, end = 20.dp, top = 4.dp, bottom = 22.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(
                s.appAppealTitle,
                style = JudgeType.caseTitle.copy(fontSize = 28.sp, lineHeight = 32.sp),
                modifier = Modifier.weight(1f).semantics { heading() },
            )
            Box(
                Modifier
                    .size(44.dp)
                    .clip(CircleShape)
                    .semantics { contentDescription = s.appClose }
                    .clickable(role = Role.Button, onClick = onClose),
                contentAlignment = Alignment.Center,
            ) { TintedIcon(rememberIcon(Palette.ink2) { JudgeIcons.close(it) }, 18) }
        }
        when (area) {
            is AppealArea.Upsell, is AppealArea.Blocked -> {
                val text = when (area) {
                    is AppealArea.Upsell -> s.appAppealUpsell
                    is AppealArea.Blocked -> when (area.reason) {
                        // The web reads fair use without a date here (tWithDate with null).
                        "fair_use" -> s.errorFairUseSoon
                        "no_credits" -> s.errorNoCredits
                        else -> s.errorPremiumRequired
                    }
                    else -> ""
                }
                Note(text, Modifier.testTag(CaseTags.APPEAL_NOTE))
                if (area is AppealArea.Upsell && area.signIn) {
                    PrimaryButton(s.appAppealSignIn, true, actions.onSignIn, Modifier.fillMaxWidth().testTag(CaseTags.APPEAL_SIGN_IN))
                } else {
                    PrimaryButton(s.tierGetPremium, true, actions.onPricing, Modifier.fillMaxWidth().testTag(CaseTags.APPEAL_PRICING))
                }
            }
            is AppealArea.Form -> {
                area.failed?.let { failed ->
                    val card = CantJudge.ofAppeal(failed)
                    if (card != null) CantJudgeCard(card) else Banner(s.appealFailed)
                }
                Row(
                    Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(16.dp))
                        .background(Palette.ivory2)
                        .padding(horizontal = 14.dp, vertical = 12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    TintedIcon(rememberIcon(Palette.terra) { JudgeIcons.spark(it) }, 14)
                    Text(cost, style = AppealText.copy(fontSize = 13.sp, lineHeight = (13 * 1.4).sp, color = Palette.ink2))
                }
                Box(
                    Modifier
                        .fillMaxWidth()
                        .heightIn(min = 200.dp)
                        .clip(JudgeShapes.field)
                        .background(Palette.ivory)
                        .border(1.dp, Palette.line2, JudgeShapes.field),
                ) {
                    BasicTextField(
                        value = draft.text,
                        onValueChange = actions.onText,
                        readOnly = draft.sending,
                        textStyle = AppealText,
                        cursorBrush = SolidColor(Palette.terraInk),
                        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
                        modifier = Modifier
                            .fillMaxWidth()
                            .heightIn(min = 154.dp)
                            .padding(start = 14.dp, top = 14.dp, end = 14.dp, bottom = 52.dp)
                            .semantics { contentDescription = s.appAppealPlaceholder }
                            .testTag(CaseTags.APPEAL_TEXT),
                        decorationBox = { inner ->
                            if (draft.text.isEmpty()) Text(s.appAppealPlaceholder, style = AppealText.copy(color = Palette.placeholder))
                            inner()
                        },
                    )
                    Row(
                        Modifier.align(Alignment.BottomEnd).padding(end = 20.dp, bottom = 4.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        Text(
                            "${draft.text.length} / ${CaseLogic.MAX_APPEAL_CHARS}",
                            style = JudgeType.footnote,
                            modifier = Modifier.testTag(CaseTags.APPEAL_COUNTER),
                        )
                        SendButton(
                            description = if (draft.sending) s.appealSending else s.appAppealSubmit,
                            looksReady = draft.canSubmit,
                            waiting = draft.sending,
                            onClick = actions.onSubmit,
                            tag = CaseTags.APPEAL_SUBMIT,
                            enabled = draft.canSubmit,
                        )
                    }
                }
                if (evidenceOn) {
                    val pick = rememberEvidencePicker(draft.evidence.room, actions.onAddEvidence)
                    EvidencePicker(draft.evidence, disabled = draft.sending, onAdd = pick, onRemove = actions.onRemoveEvidence)
                }
                ErrorLine(draft.error, actions.onPricing)
            }
            else -> Unit
        }
    }
}

internal val AppealText: TextStyle
    @Composable
    @ReadOnlyComposable
    get() = JudgeType.body.copy(fontSize = 15.sp, lineHeight = (15 * 1.5).sp)

/** The owner's name on the share pages and the names switch (CaseNames). */
@Composable
private fun NamesTools(state: CaseUiState, view: CaseView, actions: CaseActions, teen: Boolean) {
    val s = LocalStrings.current
    val lang = LocalLang.current
    Card(shape = JudgeShapes.card, pad = 18.dp) {
        Text(s.namesTitle, style = JudgeType.slotTitle.copy(color = Palette.ink), modifier = Modifier.semantics { heading() })
        if (view.role == "owner" && !teen) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(s.namesShow, style = JudgeType.body, modifier = Modifier.weight(1f))
                Switch(
                    checked = view.display.namesVisible,
                    onCheckedChange = actions.onNamesVisible,
                    enabled = !state.namesBusy,
                    colors = SwitchDefaults.colors(checkedTrackColor = Palette.ink, checkedThumbColor = Palette.ivory),
                    modifier = Modifier.testTag(CaseTags.NAMES_SWITCH),
                )
            }
        }
        Text(s.caseDisplayName, style = JudgeType.slotText.copy(color = Palette.ink2))
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            val mine = view.yourSide?.let { view.display.name(it) }
            Box(
                Modifier
                    .weight(1f)
                    .clip(RoundedCornerShape(12.dp))
                    .background(Palette.paper)
                    .border(1.dp, Palette.line2, RoundedCornerShape(12.dp))
                    .padding(horizontal = 12.dp, vertical = 10.dp),
            ) {
                BasicTextField(
                    value = state.typedName ?: mine ?: "",
                    onValueChange = actions.onTypedName,
                    enabled = !state.namesBusy,
                    singleLine = true,
                    textStyle = JudgeType.body,
                    cursorBrush = SolidColor(Palette.terraInk),
                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Words),
                    modifier = Modifier.fillMaxWidth().testTag(CaseTags.NAME_FIELD),
                )
            }
            GhostButton(s.caseDisplaySave, null, { if (!state.namesBusy) actions.onSaveName() }, Modifier.testTag(CaseTags.NAME_SAVE))
        }
        val error = state.namesError
        val (text, color) = when {
            error == NamesError.Invalid -> s.namesInvalid to Palette.danger
            error == NamesError.Failed -> s.namesFailed to Palette.danger
            error is NamesError.Api -> Errors.message(error.error, s, lang) to Palette.danger
            state.namesSaved -> s.namesSaved to Palette.sageInk
            else -> null to Palette.ink
        }
        if (text != null) {
            Text(
                text,
                style = JudgeType.slotText.copy(color = color),
                modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite }.testTag(CaseTags.NAMES_NOTE),
            )
        }
    }
}

/**
 * The accounts exactly as the judges read them (AccountsRead): anonymized
 * text and image transcripts, labels in the text's own language, the
 * viewer's own side marked as theirs. Names are deliberately not restored.
 */
@Composable
private fun AccountsRead(
    title: String,
    sides: List<CaseSideView>,
    appeals: List<CaseAppealView>,
    yourParty: String,
    sideCount: Int = 2,
    onReport: ((party: String) -> Unit)? = null,
    onBlock: ((party: String) -> Unit)? = null,
) {
    if (sides.isEmpty()) return
    val s = LocalStrings.current
    val label = { p: String -> Side.of(p)?.let { PartyNames.label(it, s) } ?: s.partyB }
    val accountTitle = { p: String ->
        when (p) {
            "a" -> s.caseAccountA
            "c" -> s.caseAccountC
            "d" -> s.caseAccountD
            else -> s.caseAccountB
        }
    }
    val contextTitle = { p: String ->
        when (p) {
            "a" -> s.caseContextA
            "c" -> s.caseContextC
            "d" -> s.caseContextD
            else -> s.caseContextB
        }
    }
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Kicker(title, Modifier.semantics { heading() })
        sides.sortedBy { it.party }.forEach { side ->
            Account(
                head = if (side.party == yourParty) s.caseAccountYou(label(side.party)) else accountTitle(side.party),
                party = side.party,
                text = if (side.removed) null else side.text,
                evidence = if (side.removed) emptyList() else side.evidence,
                s = s,
                sides = sideCount,
                onReport = if (side.party != yourParty && !side.removed) onReport?.let { r -> { r(side.party) } } else null,
                onBlock = if (side.party != yourParty && !side.removed) onBlock?.let { b -> { b(side.party) } } else null,
            )
        }
        appeals.filter { it.status != "failed" && it.text.isNotBlank() }.forEach { a ->
            Account(
                head = if (a.party == yourParty) s.caseContextYou(label(a.party)) else contextTitle(a.party),
                party = a.party,
                text = a.text,
                evidence = a.evidence,
                s = s,
                sides = sideCount,
            )
        }
    }
}

@Composable
private fun Account(
    head: String,
    party: String,
    text: String?,
    evidence: List<CaseEvidenceView>,
    s: Strings,
    sides: Int = 2,
    onReport: (() -> Unit)? = null,
    onBlock: (() -> Unit)? = null,
) {
    val side = LocalSides.current.of(party)
    var open by rememberSaveable(party, head) { mutableStateOf(false) }
    val shape = RoundedCornerShape(16.dp)
    val strip = side.strong
    Column(
        Modifier
            .fillMaxWidth()
            .clip(shape)
            .background(Palette.paper)
            .drawBehind {
                val w = 3.dp.toPx()
                drawRect(strip, Offset(if (layoutDirection == LayoutDirection.Rtl) size.width - w else 0f, 0f), Size(w, size.height))
            }
            .border(1.dp, Palette.line, shape)
            .padding(horizontal = 14.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(
                Modifier.weight(1f).heightIn(min = 48.dp).foldToggle(open) { open = !open },
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(head, style = JudgeType.slotTitle.copy(color = Palette.ink), modifier = Modifier.weight(1f))
                TintedIcon(rememberIcon(Palette.ink2) { JudgeIcons.chevron(it) }, 16, Modifier.rotate(if (open) 90f else 0f))
            }
            if (text != null && (onReport != null || onBlock != null)) {
                OverflowMenu(if (onBlock != null) s.friendsListManage else s.reportAction, Modifier.testTag(CaseTags.sideMenu(party))) { close ->
                    onReport?.let { r ->
                        DropdownMenuItem(text = { Text(s.reportAction, style = JudgeType.body) }, onClick = { close(); r() }, modifier = Modifier.testTag(CaseTags.reportSide(party)))
                    }
                    onBlock?.let { b ->
                        DropdownMenuItem(text = { Text(s.blockAction, style = JudgeType.body.copy(color = Palette.danger)) }, onClick = { close(); b() }, modifier = Modifier.testTag(CaseTags.blockSide(party)))
                    }
                }
            }
        }
        if (open) {
            Column(Modifier.padding(bottom = 14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                if (text == null) {
                    Text(s.caseSideRemoved, style = JudgeType.slotText)
                } else {
                    Text(CaseLogic.localizeLabelsAuto(text, sides), style = JudgeType.body.copy(fontSize = 15.sp, color = Palette.ink2))
                    evidence.forEachIndexed { i, ev ->
                        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            Text(s.caseEvidenceItem((i + 1).toString()), style = JudgeType.slotTitle.copy(color = Palette.ink2))
                            Text(
                                CaseLogic.localizeLabelsAuto(ev.transcript, sides),
                                style = JudgeType.slotText.copy(color = Palette.ink2, fontFamily = FontFamily.Monospace, fontSize = 12.sp),
                            )
                        }
                    }
                }
            }
        }
    }
}
