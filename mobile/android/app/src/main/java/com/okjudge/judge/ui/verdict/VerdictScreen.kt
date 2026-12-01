package com.okjudge.judge.ui.verdict

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.okjudge.judge.core.cases.AppealArea
import com.okjudge.judge.core.display.CantJudge
import com.okjudge.judge.core.display.PartyNames
import com.okjudge.judge.i18n.LocalLang
import com.okjudge.judge.i18n.LocalStrings
import com.okjudge.judge.ui.report.ReportLink
import com.okjudge.judge.ui.cases.AppealDraft
import com.okjudge.judge.ui.cases.AppealFormActions
import com.okjudge.judge.ui.cases.AppealNote
import com.okjudge.judge.ui.cases.AppealSheet
import com.okjudge.judge.ui.cases.opensSheet
import com.okjudge.judge.ui.components.TopBar
import com.okjudge.judge.ui.judging.rememberReducedMotion
import com.okjudge.judge.ui.theme.JudgeType
import com.okjudge.judge.ui.theme.Palette
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** Share link for a verdict id: `{SHARE_BASE_URL}/v/<id>`. */
fun shareUrl(shareBaseUrl: String, id: String): String = "${shareBaseUrl.trimEnd('/')}/v/$id"

/**
 * The verdict screen, fed by a saved history row (fresh verdicts are saved
 * before the app navigates here, so this works offline and after process
 * death): the ruling, and its details pushed over it. With [appeal] the
 * writer can add context and appeal in a sheet; a round's verdict replaces
 * the saved one and the screen goes back up to its banner.
 */
@Composable
fun VerdictRoute(
    id: String,
    viewModel: VerdictViewModel,
    shareBaseUrl: String,
    onBack: () -> Unit,
    backLabel: String,
    appeal: VerdictAppealViewModel? = null,
    signedOut: Boolean = false,
    evidenceOn: Boolean = false,
    onSignIn: () -> Unit = {},
    onPricing: () -> Unit = {},
    onShared: () -> Unit = {},
    /** Shows the "Fair verdict?" thumbs, and the consent card when the server says [askConsent]. */
    feedback: Boolean = false,
    askConsent: Boolean = false,
    onConsent: (Boolean) -> Unit = {},
    onConsentInfo: () -> Unit = {},
    /** Opens the report sheet for this verdict; null leaves the link out. */
    onReport: (() -> Unit)? = null,
) {
    val lang = LocalLang.current
    LaunchedEffect(lang) { viewModel.onUiLang(lang) }
    val state by viewModel.state.collectAsStateWithLifecycle()
    val rating by viewModel.rating.collectAsStateWithLifecycle()
    val canRate by viewModel.canRate.collectAsStateWithLifecycle()
    val written by viewModel.written.collectAsStateWithLifecycle()
    LaunchedEffect(id, signedOut) { viewModel.loadWritten(signedOut) }
    val appealState = appeal?.let { it.state.collectAsStateWithLifecycle().value }
    val context = LocalContext.current
    val s = LocalStrings.current
    val scroll = rememberScrollState()
    var details by rememberSaveable(id) { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    // Reset on the toggle itself: an effect keyed on details also runs after rotation and undoes the restored scroll.
    val showDetails = { on: Boolean ->
        details = on
        scope.launch { scroll.scrollTo(0) }
    }
    // Signed out there is no appeal model; the sheet only asks for sign-in.
    var signInSheet by rememberSaveable(id) { mutableStateOf(false) }
    var copied by remember { mutableStateOf(false) }
    LaunchedEffect(copied) {
        if (copied) {
            delay(2000)
            copied = false
        }
    }
    LaunchedEffect(appealState?.finished) {
        if (appealState?.finished == true) {
            details = false
            scroll.animateScrollTo(0)
            // After the scroll: clearing it first would cancel this effect mid-way.
            appeal?.consumeFinished()
        }
    }
    BackHandler(enabled = details) { showDetails(false) }
    val url = shareUrl(shareBaseUrl, id)

    Column(Modifier.fillMaxSize()) {
        val saved = state.saved
        val view = state.view
        if (saved == null || view == null) {
            TopBar(onBack = onBack, backLabel = backLabel)
            Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                if (state.loading) {
                    CircularProgressIndicator(color = Palette.ink)
                } else {
                    Text(s.notFoundTitle, style = JudgeType.body, modifier = Modifier.padding(24.dp))
                }
            }
            return@Column
        }
        val selfLang = saved.lang
        LaunchedEffect(saved.rulingId, signedOut, feedback) { if (feedback && !signedOut) viewModel.loadRating(saved.rulingId) }
        val parties = PartyNames.partyNames(saved.nameMap, selfLang, s, view.result.sideCount)
        val shown = remember(view, saved.nameMap, selfLang) { view.personalized(saved.nameMap, selfLang) }
        val area = appealState?.area ?: AppealArea.None
        val cant = CantJudge.of(view.result) != null
        val actions = CardActions(
            onShare = {
                onShared()
                shareVerdict(context, s.appShareTitle, view.result.headline, s.shareText, url)
            },
            onCopy = {
                copyLink(context, url)
                copied = true
            },
            copied = copied,
            onAddContext = when {
                cant -> null
                appeal != null && appealState?.offered == true -> appeal::open
                signedOut -> ({ signInSheet = true })
                else -> null
            },
        )
        val trailing: @Composable () -> Unit = { if (!cant) ShareActions(actions) }
        if (details) {
            TopBar(onBack = { showDetails(false) }, backLabel = s.appVerdictBack, backText = s.appVerdictBack, trailing = trailing)
        } else {
            TopBar(onBack = onBack, backLabel = backLabel, trailing = trailing)
        }
        val width = Modifier.widthIn(max = 640.dp).fillMaxWidth()
        Column(
            Modifier
                .weight(1f)
                .fillMaxWidth()
                // Nothing to scroll, nothing to drag: no stretch or empty scroll when the verdict fits.
                .verticalScroll(scroll, enabled = scroll.canScrollForward || scroll.canScrollBackward)
                .padding(horizontal = 16.dp, vertical = 4.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            val restored = remember(saved.nameMap, selfLang) { PartyNames.restoredNames(saved.nameMap, selfLang, view.result.sideCount) }
            if (details) {
                VerdictDetails(shown, parties, restored, actions, width.padding(bottom = 32.dp), showShare = false, written = written)
            } else {
                RulingSummary(
                    shown, parties, actions, onDetails = { showDetails(true) }, reducedMotion = rememberReducedMotion(), modifier = width,
                    restoredNames = restored, showShare = false, written = written,
                )
                // The sheet takes the form; re-judging, or why no more context fits, shows here.
                if (appealState?.panel == true) AppealNote(area, width.padding(top = 16.dp))
                Spacer(Modifier.height(32.dp))
            }
            if (feedback && !cant) {
                AnimatedVisibility(
                    visible = askConsent,
                    exit = fadeOut(tween(280, easing = FastOutSlowInEasing)) + shrinkVertically(tween(280, easing = FastOutSlowInEasing)),
                ) {
                    ConsentCard(onConsent, onConsentInfo, width.padding(bottom = 16.dp))
                }
                // The row waits for the consent card and takes its place once it is answered.
                AnimatedVisibility(
                    visible = !askConsent && showsRating(signedOut, canRate),
                    enter = fadeIn(tween(280, easing = FastOutSlowInEasing)) + expandVertically(tween(280, easing = FastOutSlowInEasing)),
                    exit = fadeOut(tween(280, easing = FastOutSlowInEasing)) + shrinkVertically(tween(280, easing = FastOutSlowInEasing)),
                ) {
                    RatingRow(rating, onRate = { if (signedOut) signInSheet = true else viewModel.rate(it) }, modifier = width.padding(bottom = 24.dp))
                }
            }
            if (onReport != null && !cant) ReportLink(onReport, width.padding(bottom = 24.dp))
        }
        if (appeal != null && appealState != null && appealState.open && area.opensSheet) {
            AppealSheet(
                area = area,
                draft = appealState.draft,
                evidenceOn = evidenceOn,
                cost = s.appAppealCost(appealState.left.toString()),
                actions = AppealFormActions(
                    onText = appeal::onText,
                    onAddEvidence = appeal::onAddEvidence,
                    onRemoveEvidence = appeal::onRemoveEvidence,
                    onSubmit = appeal::submit,
                    onSignIn = onSignIn,
                    onPricing = onPricing,
                ),
                onClose = appeal::close,
            )
        }
        if (signedOut && signInSheet) {
            AppealSheet(
                area = AppealArea.Upsell(signIn = true),
                draft = AppealDraft(),
                evidenceOn = false,
                cost = "",
                actions = AppealFormActions(onSignIn = { signInSheet = false; onSignIn() }),
                onClose = { signInSheet = false },
            )
        }
    }
}

/** Native share sheet with the web's share text and the anonymized headline as subject. */
fun shareVerdict(context: Context, chooserTitle: String, headline: String, shareText: String, url: String) {
    val send = Intent(Intent.ACTION_SEND).apply {
        type = "text/plain"
        putExtra(Intent.EXTRA_SUBJECT, headline)
        putExtra(Intent.EXTRA_TITLE, headline)
        putExtra(Intent.EXTRA_TEXT, "$shareText\n$url")
    }
    context.startActivity(Intent.createChooser(send, chooserTitle).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
}

fun copyLink(context: Context, url: String) {
    val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
    clipboard.setPrimaryClip(ClipData.newPlainText("Judge", url))
}
