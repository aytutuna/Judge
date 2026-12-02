package com.okjudge.judge.ui.premium

import androidx.compose.foundation.layout.offset
import androidx.compose.ui.draw.alpha
import com.okjudge.judge.core.premium.Tiers
import com.okjudge.judge.i18n.LocalLang
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.size
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.ui.draw.clip
import androidx.compose.ui.unit.sp
import com.okjudge.judge.ui.components.GhostButton
import com.okjudge.judge.ui.theme.JudgeShapes
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.okjudge.judge.core.model.PricingInfo
import com.okjudge.judge.core.purchases.PurchaseController
import com.okjudge.judge.core.purchases.StoreProducts
import com.okjudge.judge.i18n.LocalStrings
import com.okjudge.judge.ui.components.TextAction
import com.okjudge.judge.ui.components.TopBar
import com.okjudge.judge.ui.theme.JudgeType
import com.okjudge.judge.ui.theme.Palette

object UpgradeTags {
    const val PLAN = "upgrade.plan"
    const val PLAN_BUY = "upgrade.plan.buy"
    const val PACK_BUY = "upgrade.pack.buy"
    const val UNAVAILABLE = "upgrade.unavailable"
    const val CAP = "upgrade.cap"
}

/**
 * Upgrade for a signed-in account without a plan: the monthly plan first, the packs under it,
 * every price from the store ([store]); nothing but Back above the cards.
 */
@Composable
fun UpgradeScreen(
    pricing: PricingInfo,
    store: StoreUi,
    onBack: (() -> Unit)?,
    onBuy: (productId: String) -> Unit,
    modifier: Modifier = Modifier,
    onOpenTerms: () -> Unit = {},
    onOpenPrivacy: () -> Unit = {},
) {
    val s = LocalStrings.current
    val storeOn = pricing.purchasesEnabled && store.available
    val monthlyId = pricing.monthly.id.ifEmpty { StoreProducts.MONTHLY }
    val monthly = if (storeOn) store.offers[monthlyId] else null
    Column(modifier.fillMaxSize()) {
        TopBar(onBack = onBack, backLabel = s.appClose, title = s.upgradeTitle)
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 20.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Column(
                Modifier.widthIn(max = 640.dp).fillMaxWidth().padding(top = 8.dp, bottom = 40.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp),
            ) {
                OfferCard(
                    name = s.upgradePlanTitle,
                    buyLabel = s.upgradePlanCta,
                    enabled = monthly != null && store.buying == null,
                    buying = store.buying == monthlyId,
                    buyingLabel = s.appPurchaseBuying,
                    onBuy = { onBuy(monthlyId) },
                    buyTag = UpgradeTags.PLAN_BUY,
                    modifier = Modifier.testTag(UpgradeTags.PLAN),
                ) {
                    if (monthly != null) Text(s.upgradePlanPrice(monthly.price), style = JudgeType.slotText)
                    Text(s.upgradePlanCap(pricing.monthly.fairUseCap.toString()), style = JudgeType.slotText, modifier = Modifier.testTag(UpgradeTags.CAP))
                }
                PackOffers(pricing, store, onBuy)
                StoreNotice(store)

                Column {
                    Text(s.appPricingAutoRenew, style = JudgeType.footnote, modifier = Modifier.fillMaxWidth())
                    Row(Modifier.fillMaxWidth().offset(x = (-10).dp), horizontalArrangement = Arrangement.spacedBy(0.dp)) {
                        TextAction(s.appLegalTerms, onClick = onOpenTerms, color = Palette.terraInk)
                        TextAction(s.appLegalPrivacy, onClick = onOpenPrivacy, color = Palette.terraInk)
                    }
                }
            }
        }
    }
}

/** The packs under "Or buy verdicts": a price from the store on each, or the note that the store has none. */
@Composable
internal fun PackOffers(pricing: PricingInfo, store: StoreUi, onBuy: (productId: String) -> Unit) {
    val s = LocalStrings.current
    val storeOn = pricing.purchasesEnabled && store.available
    val noOffers = !storeOn || store.offers.isEmpty()
    Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
        Text(s.upgradePacksTitle, style = JudgeType.slotTitle.copy(color = Palette.ink), modifier = Modifier.padding(top = 6.dp).semantics { heading() })
        Text(s.upgradePacksLead, style = JudgeType.slotText)
        pricing.packs.forEach { pack ->
            val offer = if (storeOn) store.offers[pack.id] else null
            OfferCard(
                name = s.pricingPack(pack.credits),
                price = offer?.price,
                buyLabel = s.upgradePackBuy,
                enabled = offer != null && store.buying == null,
                buying = store.buying == pack.id,
                buyingLabel = s.appPurchaseBuying,
                onBuy = { onBuy(pack.id) },
                buyTag = UpgradeTags.PACK_BUY,
                meta = if (offer != null && pack.credits > 1) {
                    {
                        val each = Tiers.formatPrice(offer.amountMicros / 1_000_000.0 / pack.credits, LocalLang.current, offer.currencyCode)
                        Text(s.pricingPerVerdict(each), style = JudgeType.slotText)
                    }
                } else null,
            )
        }
        if (noOffers) Text(s.upgradeUnavailable, style = JudgeType.footnote, modifier = Modifier.testTag(UpgradeTags.UNAVAILABLE))
    }
}

/** The iPhone offer card: name (and meta) with the price at the end, the ghost buy button under it. */
@Composable
internal fun OfferCard(
    name: String,
    buyLabel: String,
    enabled: Boolean,
    buying: Boolean,
    buyingLabel: String,
    onBuy: () -> Unit,
    buyTag: String,
    modifier: Modifier = Modifier,
    price: String? = null,
    meta: (@Composable () -> Unit)? = null,
) {
    Column(
        modifier
            .fillMaxWidth()
            .clip(JudgeShapes.field)
            .background(Palette.well)
            .border(1.dp, Palette.line2, JudgeShapes.field)
            .padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Row(verticalAlignment = Alignment.Top) {
            Column(Modifier.weight(1f)) {
                Text(name, style = JudgeType.bodyMedium.copy(color = Palette.ink))
                meta?.invoke()
            }
            if (price != null) {
                Text(price, style = JudgeType.bodyStrong.copy(fontSize = 18.sp), textAlign = TextAlign.End)
            }
        }
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            if (buying) CircularProgressIndicator(Modifier.size(14.dp), color = Palette.ink2, strokeWidth = 1.5.dp)
            GhostButton(if (buying) buyingLabel else buyLabel, null, onBuy, Modifier.testTag(buyTag).then(if (!enabled && !buying) Modifier.alpha(0.6f) else Modifier), enabled = enabled)
        }
    }
}

/** What the last purchase did, under the offers. */
@Composable
internal fun StoreNotice(store: StoreUi) {
    val s = LocalStrings.current
    val notice = when (store.notice) {
        PurchaseController.Notice.ARRIVING, PurchaseController.Notice.ARRIVED -> s.appPurchaseSuccess
        PurchaseController.Notice.SLOW -> "${s.appPurchaseSuccess} ${s.appPurchaseSlow}"
        PurchaseController.Notice.FAILED -> s.upgradeFailed
        PurchaseController.Notice.AGE_UNCONFIRMED -> s.errorAgeUnconfirmed
        PurchaseController.Notice.AGE_CHECKING -> s.appPurchaseFailed
        PurchaseController.Notice.AGE_BLOCKED -> s.errorAgeBlocked
        null -> if (store.subscriptionPending) s.appPurchasePending else null
    }
    if (notice != null) {
        PurchaseNotice(
            text = notice,
            working = store.notice == PurchaseController.Notice.ARRIVING,
            failed = store.notice == PurchaseController.Notice.FAILED ||
                store.notice == PurchaseController.Notice.AGE_UNCONFIRMED ||
                store.notice == PurchaseController.Notice.AGE_BLOCKED,
        )
    }
}
