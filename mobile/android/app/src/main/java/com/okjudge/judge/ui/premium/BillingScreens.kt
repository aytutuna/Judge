package com.okjudge.judge.ui.premium

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.okjudge.judge.core.api.ApiResult
import com.okjudge.judge.core.api.JudgeApi
import com.okjudge.judge.core.display.Errors
import com.okjudge.judge.core.model.BillingPlan
import com.okjudge.judge.core.model.BillingView
import com.okjudge.judge.core.model.PricingInfo
import com.okjudge.judge.i18n.LocalLang
import com.okjudge.judge.i18n.LocalStrings
import com.okjudge.judge.ui.components.GhostButton
import com.okjudge.judge.ui.components.Kicker
import com.okjudge.judge.ui.components.TopBar
import com.okjudge.judge.ui.theme.JudgeShapes
import com.okjudge.judge.ui.theme.JudgeType
import com.okjudge.judge.ui.theme.Palette
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

data class BillingUiState(val loading: Boolean = true, val failed: Boolean = false, val view: BillingView? = null)

/** GET /api/v1/me/billing, for the Billing and Usage pages. */
class BillingViewModel(private val api: JudgeApi) : ViewModel() {
    private val _state = MutableStateFlow(BillingUiState())
    val state: StateFlow<BillingUiState> = _state.asStateFlow()

    init {
        load()
    }

    fun load() {
        _state.update { it.copy(loading = true, failed = false) }
        viewModelScope.launch {
            when (val r = api.billing()) {
                is ApiResult.Err -> _state.update { BillingUiState(loading = false, failed = true, view = it.view) }
                is ApiResult.Ok -> _state.update { BillingUiState(loading = false, view = r.value) }
            }
        }
    }
}

object BillingTags {
    const val STATUS = "billing.status"
    const val RENEWS = "billing.renews"
    const val SOURCE = "billing.source"
    const val MANAGE = "billing.manage"
    const val OTHER_PLATFORM = "billing.otherPlatform"
    const val ERROR = "billing.error"
    const val USED = "usage.used"
    const val LEFT = "usage.left"
    const val BAR = "usage.bar"
    const val EXTRA = "usage.extra"
    const val RENEWS_ROW = "usage.renews"
    const val RESETS = "usage.resets"
    const val FULL = "usage.full"
    const val FULL_EXTRA = "usage.fullExtra"
}

/** What the person can do about the plan here: Google Play's own screen for a Play plan, nothing for the rest. */
internal fun canManageHere(plan: BillingPlan): Boolean = plan.source == "google"

/** Settings > Billing, for a subscriber. [onManage] opens Google Play's subscriptions. */
@Composable
fun BillingScreen(state: BillingUiState, onManage: () -> Unit, onRetry: () -> Unit, onBack: () -> Unit, modifier: Modifier = Modifier) {
    val s = LocalStrings.current
    val lang = LocalLang.current
    Page(s.billingTitle, onBack, modifier) {
        val plan = state.view?.plan
        when {
            state.loading && state.view == null -> Text(s.respondLoading, style = JudgeType.body.copy(color = Palette.ink2))
            state.failed && state.view == null -> LoadFailed(s.billingLoadFailed, onRetry)
            plan == null -> Unit
            else -> {
                val date = Errors.formatDate(lang, plan.periodEnd) ?: plan.periodEnd
                Card {
                    Fact(s.billingPlan, when (plan.status) {
                        "cancelling" -> s.billingStatusCancelling(date)
                        "payment_failed" -> s.billingStatusPast
                        else -> s.billingStatusActive
                    }, BillingTags.STATUS)
                    if (plan.status == "active") {
                        HorizontalDivider(color = Palette.line)
                        Fact(s.billingRenews(date), null, BillingTags.RENEWS)
                    }
                    sourceLabel(plan)?.let {
                        HorizontalDivider(color = Palette.line)
                        Fact(it, null, BillingTags.SOURCE)
                    }
                }
                if (canManageHere(plan)) {
                    GhostButton(s.billingManageGoogle, null, onManage, Modifier.testTag(BillingTags.MANAGE))
                } else if (plan.source != "other") {
                    // A plan we granted has nothing to manage anywhere; a store or web plan is managed where it was bought.
                    Text(s.billingOtherPlatform, style = JudgeType.footnote, modifier = Modifier.testTag(BillingTags.OTHER_PLATFORM))
                }
            }
        }
    }
}

@Composable
private fun sourceLabel(plan: BillingPlan): String? {
    val s = LocalStrings.current
    return when (plan.source) {
        "stripe" -> s.billingSourceStripe
        "apple" -> s.billingSourceApple
        "google" -> s.billingSourceGoogle
        else -> null
    }
}

/** Settings > Usage, for a subscriber: this period's verdicts, extra credits and the dates, then the packs to buy more. */
@Composable
fun UsageScreen(
    state: BillingUiState,
    onRetry: () -> Unit,
    onBack: () -> Unit,
    modifier: Modifier = Modifier,
    pricing: PricingInfo = PricingInfo(),
    store: StoreUi = StoreUi(),
    onBuy: (productId: String) -> Unit = {},
) {
    val s = LocalStrings.current
    val lang = LocalLang.current
    Page(s.usageTitle, onBack, modifier) {
        val view = state.view
        val plan = view?.plan
        when {
            state.loading && view == null -> Text(s.respondLoading, style = JudgeType.body.copy(color = Palette.ink2))
            state.failed && view == null -> LoadFailed(s.usageLoadFailed, onRetry)
            view == null -> Unit
            plan == null -> {
                PackOffers(pricing, store, onBuy)
                StoreNotice(store)
            }
            else -> {
                val date = Errors.formatDate(lang, plan.periodEnd) ?: plan.periodEnd
                val used = plan.used.coerceAtLeast(0)
                val left = (plan.cap - used).coerceAtLeast(0)
                Kicker(s.usagePeriod)
                Card {
                    Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text(s.usageUsed(used.toString(), plan.cap.toString()), style = JudgeType.bodyStrong, modifier = Modifier.testTag(BillingTags.USED))
                        Bar(if (plan.cap > 0) (used.toFloat() / plan.cap).coerceIn(0f, 1f) else 0f)
                        Text(s.usageLeft(left), style = JudgeType.footnote, modifier = Modifier.testTag(BillingTags.LEFT))
                        if (plan.status == "active") Text(s.usageResets(date), style = JudgeType.footnote, modifier = Modifier.testTag(BillingTags.RESETS))
                        if (plan.cap > 0 && used >= plan.cap) {
                            Text(s.usageFull(date), style = JudgeType.body, modifier = Modifier.testTag(BillingTags.FULL))
                            if (view.credits > 0) Text(s.usageFullExtra, style = JudgeType.footnote, modifier = Modifier.testTag(BillingTags.FULL_EXTRA))
                        }
                    }
                    HorizontalDivider(color = Palette.line)
                    Fact(s.usageExtra, s.usageExtraValue(view.credits.toString()), BillingTags.EXTRA)
                    HorizontalDivider(color = Palette.line)
                    Fact(
                        when (plan.status) {
                            "cancelling" -> s.billingStatusCancelling(date)
                            "payment_failed" -> s.billingStatusPast
                            else -> s.usageRenews(date)
                        },
                        null, BillingTags.RENEWS_ROW,
                    )
                }
                PackOffers(pricing, store, onBuy)
                StoreNotice(store)
            }
        }
    }
}

@Composable
private fun Page(title: String, onBack: () -> Unit, modifier: Modifier, content: @Composable () -> Unit) {
    val s = LocalStrings.current
    Column(modifier.fillMaxSize()) {
        TopBar(onBack = onBack, backLabel = s.appTabSettings)
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 20.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Column(
                Modifier.widthIn(max = 640.dp).fillMaxWidth().padding(top = 8.dp, bottom = 40.dp),
                verticalArrangement = Arrangement.spacedBy(16.dp),
            ) {
                Text(title, style = JudgeType.sectionTitle, modifier = Modifier.semantics { heading() })
                content()
            }
        }
    }
}

@Composable
private fun LoadFailed(text: String, onRetry: () -> Unit) {
    val s = LocalStrings.current
    Text(text, style = JudgeType.body.copy(color = Palette.danger), modifier = Modifier.testTag(BillingTags.ERROR))
    GhostButton(s.appRetry, null, onRetry)
}

@Composable
private fun Card(content: @Composable () -> Unit) {
    Column(
        Modifier
            .fillMaxWidth()
            .clip(JudgeShapes.block)
            .background(Palette.paper)
            .border(1.dp, Palette.line, JudgeShapes.block),
    ) { content() }
}

@Composable
private fun Fact(label: String, value: String?, tag: String) {
    Row(
        Modifier.fillMaxWidth().testTag(tag).semantics(mergeDescendants = true) {}.padding(horizontal = 16.dp, vertical = 14.dp),
        verticalAlignment = Alignment.Top,
    ) {
        Text(label, style = JudgeType.body.copy(color = if (value == null) Palette.ink else Palette.ink2), modifier = Modifier.weight(1f))
        if (value != null) Text(value, style = JudgeType.bodyMedium.copy(color = Palette.ink), textAlign = TextAlign.End)
    }
}

@Composable
private fun Bar(fraction: Float) {
    Box(Modifier.fillMaxWidth().height(8.dp).clip(JudgeShapes.field).background(Palette.well).testTag(BillingTags.BAR)) {
        Box(Modifier.fillMaxHeight().fillMaxWidth(fraction).background(Palette.terraInk))
    }
}
