package com.okjudge.judge.ui.premium

import androidx.compose.foundation.layout.Arrangement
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
import com.okjudge.judge.ui.components.Kicker
import com.okjudge.judge.ui.components.PrimaryButton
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
        TopBar(onBack = onBack, backLabel = s.appClose)
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 20.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Column(
                Modifier.widthIn(max = 640.dp).fillMaxWidth().padding(top = 8.dp, bottom = 40.dp),
                verticalArrangement = Arrangement.spacedBy(16.dp),
            ) {
                PlanCard {
                    Row(Modifier.testTag(UpgradeTags.PLAN), verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) {
                            Text(s.upgradePlanTitle, style = JudgeType.slotTitle)
                            Text(s.upgradePlanCap(pricing.monthly.fairUseCap.toString()), style = JudgeType.slotText, modifier = Modifier.testTag(UpgradeTags.CAP))
                        }
                        if (monthly != null) Text(s.upgradePlanPrice(monthly.price), style = JudgeType.bodyStrong, textAlign = TextAlign.End)
                    }
                    PrimaryButton(
                        text = if (store.buying == monthlyId) s.appPurchaseBuying else s.upgradePlanCta,
                        enabled = monthly != null && store.buying == null,
                        onClick = { onBuy(monthlyId) },
                        modifier = Modifier.fillMaxWidth().testTag(UpgradeTags.PLAN_BUY),
                    )
                }

                PackOffers(pricing, store, onBuy)
                StoreNotice(store)

                Kicker(s.upgradeTitle)
                Text(s.appPricingAutoRenew, style = JudgeType.footnote, textAlign = TextAlign.Center, modifier = Modifier.fillMaxWidth())
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(20.dp, Alignment.CenterHorizontally)) {
                    TextAction(s.appLegalTerms, onClick = onOpenTerms, color = Palette.terraInk)
                    TextAction(s.appLegalPrivacy, onClick = onOpenPrivacy, color = Palette.terraInk)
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
    Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(s.upgradePacksTitle, style = JudgeType.sectionTitle, modifier = Modifier.semantics { heading() })
            Text(s.upgradePacksLead, style = JudgeType.slotText)
        }
        PlanCard {
            pricing.packs.forEach { pack ->
                val offer = if (storeOn) store.offers[pack.id] else null
                Offer(
                    name = s.pricingPack(pack.credits),
                    meta = null,
                    price = offer?.price.orEmpty(),
                    buyLabel = s.upgradePackBuy,
                    enabled = offer != null && store.buying == null,
                    buying = store.buying == pack.id,
                    buyingLabel = s.appPurchaseBuying,
                    onBuy = { onBuy(pack.id) },
                    buyTag = UpgradeTags.PACK_BUY,
                )
            }
        }
        if (noOffers) Text(s.upgradeUnavailable, style = JudgeType.footnote, modifier = Modifier.testTag(UpgradeTags.UNAVAILABLE))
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
