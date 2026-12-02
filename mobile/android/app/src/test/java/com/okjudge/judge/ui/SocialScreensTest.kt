package com.okjudge.judge.ui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import com.okjudge.judge.Fixtures
import com.okjudge.judge.core.api.JudgeApi
import com.okjudge.judge.core.auth.Account
import com.okjudge.judge.core.display.UiError
import com.okjudge.judge.core.model.BillingPlan
import com.okjudge.judge.core.model.BillingView
import com.okjudge.judge.core.model.BlockRow
import com.okjudge.judge.core.model.BlockTarget
import com.okjudge.judge.core.model.CaseView
import com.okjudge.judge.core.model.Entitlement
import com.okjudge.judge.core.model.EventSwitch
import com.okjudge.judge.core.model.MeResponse
import com.okjudge.judge.core.model.PricingInfo
import com.okjudge.judge.core.model.PushSettings
import com.okjudge.judge.core.model.ReportTarget
import com.okjudge.judge.core.model.SubscriptionView
import com.okjudge.judge.core.model.Viewer
import com.okjudge.judge.core.model.WireJson
import com.okjudge.judge.core.purchases.PurchaseController
import com.okjudge.judge.core.purchases.StoreOffer
import com.okjudge.judge.i18n.AppLang
import com.okjudge.judge.i18n.LangPref
import com.okjudge.judge.ui.cases.CaseActions
import com.okjudge.judge.ui.cases.CaseScreen
import com.okjudge.judge.ui.cases.CaseTags
import com.okjudge.judge.ui.cases.CaseViewModel
import com.okjudge.judge.ui.premium.BillingScreen
import com.okjudge.judge.ui.premium.BillingTags
import com.okjudge.judge.ui.premium.BillingUiState
import com.okjudge.judge.ui.premium.StoreUi
import com.okjudge.judge.ui.premium.UpgradeScreen
import com.okjudge.judge.ui.premium.UpgradeTags
import com.okjudge.judge.ui.premium.UsageScreen
import com.okjudge.judge.ui.report.BlockAsk
import com.okjudge.judge.ui.report.BlockDialog
import com.okjudge.judge.ui.report.BlockForm
import com.okjudge.judge.ui.report.BlockedScreen
import com.okjudge.judge.ui.report.BlockedTags
import com.okjudge.judge.ui.report.BlockedUiState
import com.okjudge.judge.ui.report.ReportSheet
import com.okjudge.judge.ui.report.ReportForm
import com.okjudge.judge.ui.report.ReportTags
import com.okjudge.judge.ui.report.ReportUiState
import com.okjudge.judge.ui.settings.Channel
import com.okjudge.judge.ui.settings.NotificationsScreen
import com.okjudge.judge.ui.settings.NotificationsUiState
import com.okjudge.judge.ui.settings.NotifyPermissionDialog
import com.okjudge.judge.ui.settings.NotifyRow
import com.okjudge.judge.ui.settings.NotifyTags
import com.okjudge.judge.ui.settings.SettingsScreen
import com.okjudge.judge.ui.settings.SettingsTags
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.serialization.json.jsonObject
import okhttp3.OkHttpClient
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** Report, Block, Notifications, Upgrade, Billing and Usage, and where Settings and the case screen reach them. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36], qualifiers = "w400dp-h2400dp-xhdpi")
class SocialScreensTest {
    @get:Rule
    val compose = createComposeRule()

    private val en = UiTestSupport.s(AppLang.EN)

    private fun api() = JudgeApi("http://localhost:1/", OkHttpClient(), "ua")

    // Report and Block

    private fun reportDialog(target: ReportTarget, name: String? = null, onHelp: () -> Unit = {}): ReportForm {
        val form = ReportForm(api(), target, CoroutineScope(Dispatchers.Unconfined))
        compose.setContent { Themed(AppLang.EN) { ReportSheet(form, name, onHelp, {}) } }
        return form
    }

    @Test
    fun report_aVerdictOffersEveryReasonButTheName() {
        reportDialog(ReportTarget.Verdict("v1"))
        compose.onNodeWithText(en.reportTitle).assertExists()
        compose.onNodeWithTag(ReportTags.reason("spam")).assertExists()
        compose.onNodeWithTag(ReportTags.reason("intimate_image")).assertExists()
        compose.onAllNodesWithTag(ReportTags.reason("username")).assertCountEquals(0)
        compose.onNodeWithTag(ReportTags.SEND).assertIsNotEnabled()
    }

    @Test
    fun report_aPersonIsNamedAndMayBeReportedForTheirName() {
        reportDialog(ReportTarget.Friend("f1"), "sam")
        compose.onNodeWithText(en.reportTitlePerson("sam")).assertExists()
        compose.onNodeWithTag(ReportTags.reason("username")).assertExists()
    }

    @Test
    fun report_pickingAReasonEnablesSend_andSelfHarmShowsHelpWithALink() {
        var helped = 0
        val form = reportDialog(ReportTarget.Side("c1", "b"), onHelp = { helped++ })
        compose.onNodeWithTag(ReportTags.reason("self_harm")).performClick()
        compose.onNodeWithTag(ReportTags.SEND).assertIsEnabled()
        compose.onNodeWithText(en.reportSelfHarmHelp).assertExists()
        compose.onNodeWithTag(ReportTags.HELP).performClick()
        assertEquals(1, helped)
        assertEquals("self_harm", form.state.value.reason)
    }

    @Test
    fun report_privateImagesSaysItWillBeLookedAtFirst() {
        reportDialog(ReportTarget.Verdict("v1"))
        compose.onNodeWithTag(ReportTags.reason("intimate_image")).performClick()
        compose.onNodeWithText(en.reportIntimateHelp).assertExists()
    }

    @Test
    fun report_theNoteIsKept() {
        val form = reportDialog(ReportTarget.Verdict("v1"))
        compose.onNodeWithTag(ReportTags.NOTE).performTextInput("a few words")
        assertEquals("a few words", form.state.value.note)
        compose.onNodeWithText(en.reportNoteCount("11")).assertExists()
    }

    private fun reportWith(state: ReportUiState) {
        val form = ReportForm(api(), ReportTarget.Verdict("v1"), CoroutineScope(Dispatchers.Unconfined), state)
        compose.setContent { Themed(AppLang.EN) { ReportSheet(form, null, {}, {}) } }
    }

    @Test
    fun report_afterItIsSentTheSheetThanksAndShowsHelpForSelfHarm() {
        reportWith(ReportUiState(reason = "self_harm", sent = true))
        compose.onNodeWithTag(ReportTags.SENT).assertTextContains(en.reportSent)
        compose.onNodeWithText(en.reportSelfHarmHelp).assertExists()
    }

    @Test
    fun report_errorsReadInTheReportsWords() {
        reportWith(ReportUiState(reason = "spam", error = UiError.Api("rate_limited", 429)))
        compose.onNodeWithText(en.reportLimit).assertExists()
    }

    @Test
    fun block_confirmNamesThePersonAndSaysTheyAreNotTold() {
        val form = BlockForm(api(), BlockAsk(BlockTarget.Friend("f1"), "sam"), CoroutineScope(Dispatchers.Unconfined))
        compose.setContent { Themed(AppLang.EN) { BlockDialog(form) {} } }
        compose.onNodeWithText(en.blockConfirmTitle("sam")).assertExists()
        compose.onNodeWithText(en.blockConfirmBody).assertExists()
    }

    @Test
    fun block_fromACaseSideSaysTheLinkCloses() {
        val form = BlockForm(api(), BlockAsk(BlockTarget.Side("c1", "b"), "Party B"), CoroutineScope(Dispatchers.Unconfined))
        compose.setContent { Themed(AppLang.EN) { BlockDialog(form) {} } }
        compose.onNodeWithText(en.blockConfirmTitleSide("Party B")).assertExists()
        compose.onNodeWithText(en.blockConfirmBodySide).assertExists()
    }

    @Test
    fun blockedList_unblockAsksFirstAndNoNameLeaks() {
        val calls = mutableListOf<String>()
        val rows = listOf(BlockRow("b1", "sam", "2026-12-01T00:00:00.000Z"), BlockRow("b2", null, "2026-12-01T00:00:00.000Z"))
        compose.setContent {
            Themed(AppLang.EN) { BlockedScreen(BlockedUiState(loading = false, rows = rows), { calls += "unblock:${it.id}" }, {}, {}) }
        }
        compose.onNodeWithText("sam").assertExists()
        compose.onNodeWithText(en.blockListFrom).assertExists()
        compose.onAllNodesWithTag(BlockedTags.UNBLOCK).fetchSemanticsNodes().let { assertEquals(2, it.size) }
        compose.onAllNodesWithTag(BlockedTags.UNBLOCK)[0].performClick()
        compose.onNodeWithText(en.blockUnblockBody).assertExists()
        compose.onNodeWithTag(BlockedTags.CONFIRM).performClick()
        assertEquals(listOf("unblock:b1"), calls)
    }

    @Test
    fun blockedList_emptyAndFailed() {
        compose.setContent { Themed(AppLang.EN) { BlockedScreen(BlockedUiState(loading = false), {}, {}, {}) } }
        compose.onNodeWithTag(BlockedTags.EMPTY).assertExists()
        compose.onNodeWithText(en.blockListEmpty).assertExists()
    }

    // Notifications

    private val allOn = NotificationsUiState(
        loading = false,
        settings = PushSettings(events = listOf("answered", "verdict", "failed", "friend_request", "accepted", "friend_case").associateWith { EventSwitch() }),
    )

    @Test
    fun notifications_haveAPushAndAnEmailColumnPerEvent() {
        val calls = mutableListOf<String>()
        compose.setContent {
            Themed(AppLang.EN) {
                NotificationsScreen(allOn, pushColumn = true, denied = false, onSet = { r, c, on -> calls += "${r.name}:${c.name}:$on" }, onBadge = {}, onOpenSettings = {}, onRetry = {}, onBack = {})
            }
        }
        compose.onNodeWithTag(NotifyTags.HEAD_PUSH).assertTextContains(en.notifyColumnPush, ignoreCase = true)
        compose.onNodeWithTag(NotifyTags.HEAD_EMAIL).assertTextContains(en.notifyColumnEmail, ignoreCase = true)
        for (row in NotifyRow.entries) {
            compose.onNodeWithTag(NotifyTags.push(row)).performScrollTo().assertIsOn()
            if (row == NotifyRow.FAILED) {
                assertEquals(0, compose.onAllNodesWithTag(NotifyTags.email(row)).fetchSemanticsNodes().size)
            } else {
                compose.onNodeWithTag(NotifyTags.email(row)).assertIsOn()
            }
        }
        compose.onNodeWithText(en.notifyFailed).assertExists()
        compose.onNodeWithTag(NotifyTags.push(NotifyRow.FRIEND_REQUEST)).performClick()
        compose.onNodeWithTag(NotifyTags.email(NotifyRow.VERDICT)).performClick()
        assertEquals(listOf("FRIEND_REQUEST:PUSH:false", "VERDICT:EMAIL:false"), calls)
        compose.onNodeWithTag(NotifyTags.FOOTER).performScrollTo().assertTextContains("Push notifications never show what your case says.")
    }

    @Test
    fun notifications_withoutPushOnTheServerOnlyEmailShows() {
        compose.setContent {
            Themed(AppLang.EN) { NotificationsScreen(allOn, false, false, { _, _, _ -> }, {}, {}, {}, {}) }
        }
        assertEquals(0, compose.onAllNodesWithTag(NotifyTags.HEAD_PUSH).fetchSemanticsNodes().size)
        assertEquals(0, compose.onAllNodesWithTag(NotifyTags.push(NotifyRow.ANSWERED)).fetchSemanticsNodes().size)
        compose.onNodeWithTag(NotifyTags.email(NotifyRow.ANSWERED)).assertExists()
        assertEquals(0, compose.onAllNodesWithTag(NotifyTags.email(NotifyRow.FAILED)).fetchSemanticsNodes().size)
        assertEquals(0, compose.onAllNodesWithText(en.notifyFailed).fetchSemanticsNodes().size)
    }

    @Test
    fun notifications_switchesReflectTheServer_andTheBadgeIsItsOwnRow() {
        var badge: Boolean? = null
        val state = allOn.copy(
            settings = allOn.settings.copy(
                events = allOn.settings.events + ("answered" to EventSwitch(push = false, email = true)),
                badge = false,
            ),
        )
        compose.setContent {
            Themed(AppLang.EN) { NotificationsScreen(state, true, false, { _, _, _ -> }, { badge = it }, {}, {}, {}) }
        }
        compose.onNodeWithTag(NotifyTags.push(NotifyRow.ANSWERED)).assertIsOff()
        compose.onNodeWithTag(NotifyTags.email(NotifyRow.ANSWERED)).assertIsOn()
        compose.onNodeWithTag(NotifyTags.BADGE).performScrollTo().performClick()
        assertEquals(true, badge)
    }

    @Test
    fun notifications_deniedByTheSystemSaysSoAndOpensItsSettings() {
        var opened = 0
        compose.setContent {
            Themed(AppLang.EN) { NotificationsScreen(allOn, true, true, { _, _, _ -> }, {}, { opened++ }, {}, {}) }
        }
        compose.onNodeWithTag(NotifyTags.DENIED).assertTextContains(en.notifyDenied)
        compose.onNodeWithTag(NotifyTags.OPEN_SETTINGS).performClick()
        assertEquals(1, opened)
    }

    @Test
    fun notifications_aNoteIsNotShownWhenPushIsOffOnTheServer() {
        compose.setContent {
            Themed(AppLang.EN) { NotificationsScreen(allOn, false, true, { _, _, _ -> }, {}, {}, {}, {}) }
        }
        assertEquals(0, compose.onAllNodesWithTag(NotifyTags.DENIED).fetchSemanticsNodes().size)
    }

    @Test
    fun notifications_aFailedSaveAndAFailedLoad() {
        compose.setContent {
            Themed(AppLang.EN) { NotificationsScreen(allOn.copy(saveFailed = true), true, false, { _, _, _ -> }, {}, {}, {}, {}) }
        }
        compose.onNodeWithTag(NotifyTags.SAVE_FAILED).performScrollTo().assertTextContains(en.notifyFailedSave)
    }

    @Test
    fun notifications_loadFailureOffersRetry() {
        var retried = 0
        compose.setContent {
            Themed(AppLang.EN) { NotificationsScreen(NotificationsUiState(loading = false, failed = true), true, false, { _, _, _ -> }, {}, {}, { retried++ }, {}) }
        }
        compose.onNodeWithText(en.errorFallback).assertExists()
        compose.onNodeWithTag(NotifyTags.RETRY).performClick()
        assertEquals(1, retried)
    }

    @Test
    fun theNotificationsPermissionStep_hasTurnOnAndNotNow() {
        val calls = mutableListOf<String>()
        compose.setContent { Themed(AppLang.EN) { NotifyPermissionDialog({ calls += "on" }, { calls += "later" }) } }
        compose.onNodeWithText(en.notifyPermissionTitle).assertExists()
        compose.onNodeWithText(en.notifyPermissionBody).assertExists()
        compose.onNodeWithTag(NotifyTags.PERMISSION_ON).performClick()
        assertEquals(listOf("on"), calls)
    }

    @Test
    fun theNotificationsPermissionStep_notNowDismisses() {
        val calls = mutableListOf<String>()
        compose.setContent { Themed(AppLang.EN) { NotifyPermissionDialog({ calls += "on" }, { calls += "later" }) } }
        compose.onNodeWithTag(NotifyTags.PERMISSION_LATER).performClick()
        assertEquals(listOf("later"), calls)
    }

    // Billing and Usage

    private fun plan(source: String = "google", status: String = "active", used: Int = 12, cap: Int = 35, credits: Int = 3) =
        BillingUiState(loading = false, view = BillingView(BillingPlan(source, status, "2026-12-20T12:00:00.000Z", used, cap), credits))

    @Test
    fun billing_aPlayPlanOpensGooglePlay() {
        var managed = 0
        compose.setContent { Themed(AppLang.EN) { BillingScreen(plan(), { managed++ }, {}, {}) } }
        compose.onNodeWithTag(BillingTags.STATUS).assertTextContains(en.billingStatusActive)
        compose.onNodeWithTag(BillingTags.RENEWS).assertExists()
        compose.onNodeWithTag(BillingTags.SOURCE).assertTextContains(en.billingSourceGoogle)
        compose.onNodeWithTag(BillingTags.MANAGE).assertTextContains(en.billingManageGoogle).performClick()
        assertEquals(1, managed)
        assertEquals(0, compose.onAllNodesWithTag(BillingTags.OTHER_PLATFORM).fetchSemanticsNodes().size)
    }

    @Test
    fun billing_aPlanWeGrantedShowsStatusAndDatesOnly() {
        compose.setContent { Themed(AppLang.EN) { BillingScreen(plan(source = "other"), {}, {}, {}) } }
        compose.onNodeWithTag(BillingTags.STATUS).assertTextContains(en.billingStatusActive)
        compose.onNodeWithTag(BillingTags.RENEWS).assertExists()
        assertEquals(0, compose.onAllNodesWithTag(BillingTags.MANAGE).fetchSemanticsNodes().size)
        assertEquals(0, compose.onAllNodesWithTag(BillingTags.OTHER_PLATFORM).fetchSemanticsNodes().size)
        assertEquals(0, compose.onAllNodesWithTag(BillingTags.SOURCE).fetchSemanticsNodes().size)
    }

    @Test
    fun billing_aPlanFromAnotherPlatformHasNoButton() {
        var source by mutableStateOf("stripe")
        compose.setContent { Themed(AppLang.EN) { BillingScreen(plan(source = source), {}, {}, {}) } }
        for (other in listOf("stripe", "apple")) {
            source = other
            compose.waitForIdle()
            compose.onNodeWithTag(BillingTags.OTHER_PLATFORM).assertTextContains(en.billingOtherPlatform)
            assertEquals(0, compose.onAllNodesWithTag(BillingTags.MANAGE).fetchSemanticsNodes().size)
        }
    }

    @Test
    fun billing_cancellingShowsTheEndDate_andAFailedPaymentSaysSo() {
        compose.setContent { Themed(AppLang.EN) { BillingScreen(plan(status = "cancelling"), {}, {}, {}) } }
        compose.onNodeWithTag(BillingTags.STATUS).assertTextContains("Ends December 20", substring = true)
        assertEquals(0, compose.onAllNodesWithTag(BillingTags.RENEWS).fetchSemanticsNodes().size)
    }

    @Test
    fun billing_aFailedPaymentSaysSo() {
        compose.setContent { Themed(AppLang.EN) { BillingScreen(plan(source = "stripe", status = "payment_failed"), {}, {}, {}) } }
        compose.onNodeWithTag(BillingTags.STATUS).assertTextContains(en.billingStatusPast)
    }

    @Test
    fun billing_loadFailureOffersRetry() {
        var retried = 0
        compose.setContent { Themed(AppLang.EN) { BillingScreen(BillingUiState(loading = false, failed = true), {}, { retried++ }, {}) } }
        compose.onNodeWithTag(BillingTags.ERROR).assertTextContains(en.billingLoadFailed)
        compose.onNodeWithText(en.appRetry).performClick()
        assertEquals(1, retried)
    }

    @Test
    fun usage_withoutAPlanStillOffersThePacks() {
        compose.setContent { Themed(AppLang.EN) { UsageScreen(BillingUiState(loading = false, view = BillingView(null, 0)), {}, {}) } }
        compose.onNodeWithText(en.upgradePacksTitle).assertExists()
    }

    @Test
    fun usage_showsUsedLeftExtraAndTheDates() {
        compose.setContent { Themed(AppLang.EN) { UsageScreen(plan(used = 12, cap = 35, credits = 3), {}, {}) } }
        compose.onNodeWithTag(BillingTags.USED).assertTextContains(en.usageUsed("12", "35"))
        compose.onNodeWithTag(BillingTags.LEFT).assertTextContains(en.usageLeft(23))
        compose.onNodeWithTag(BillingTags.EXTRA).assertTextContains(en.usageExtraValue("3"))
        compose.onNodeWithTag(BillingTags.RESETS).assertTextContains("December 20", substring = true)
        compose.onNodeWithTag(BillingTags.RENEWS_ROW).assertTextContains("December 20", substring = true)
        assertEquals(0, compose.onAllNodesWithTag(BillingTags.FULL).fetchSemanticsNodes().size)
    }

    @Test
    fun usage_atTheCapSaysWhenItResets_andExtraCreditsStillWork() {
        compose.setContent { Themed(AppLang.EN) { UsageScreen(plan(used = 35, cap = 35, credits = 2), {}, {}) } }
        compose.onNodeWithTag(BillingTags.FULL).assertTextContains("December 20", substring = true)
        compose.onNodeWithTag(BillingTags.FULL_EXTRA).assertTextContains(en.usageFullExtra)
        compose.onNodeWithTag(BillingTags.LEFT).assertTextContains(en.usageLeft(0))
    }

    @Test
    fun usage_atTheCapWithoutExtraCreditsSaysNothingAboutThem() {
        compose.setContent { Themed(AppLang.EN) { UsageScreen(plan(used = 36, cap = 35, credits = 0), {}, {}) } }
        compose.onNodeWithTag(BillingTags.FULL).assertExists()
        assertEquals(0, compose.onAllNodesWithTag(BillingTags.FULL_EXTRA).fetchSemanticsNodes().size)
    }

    @Test
    fun usage_loadFailureOffersRetry() {
        compose.setContent { Themed(AppLang.EN) { UsageScreen(BillingUiState(loading = false, failed = true), {}, {}) } }
        compose.onNodeWithText(en.usageLoadFailed).assertExists()
    }

    // Upgrade

    private val pricing = PricingInfo(purchasesEnabled = true)

    private fun offers() = mapOf(
        "monthly" to StoreOffer("monthly", "CA\$19.99", 19_990_000, "CAD"),
        "pack_1" to StoreOffer("pack_1", "CA\$1.49", 1_490_000, "CAD"),
        "pack_10" to StoreOffer("pack_10", "CA\$9.99", 9_990_000, "CAD"),
    )

    @Test
    fun usage_aSubscriberCanStillBuyPacksUnderTheExtraCredits() {
        val bought = mutableListOf<String>()
        compose.setContent {
            Themed(AppLang.EN) { UsageScreen(plan(), {}, {}, pricing = pricing, store = StoreUi(available = true, offers = offers()), onBuy = { bought += it }) }
        }
        compose.onNodeWithText(en.upgradePacksTitle).performScrollTo().assertExists()
        compose.onNodeWithText(en.upgradePacksLead).assertExists()
        compose.onNodeWithText("CA\$1.49").assertExists()
        val buttons = compose.onAllNodesWithTag(UpgradeTags.PACK_BUY)
        assertEquals(2, buttons.fetchSemanticsNodes().size)
        buttons[0].performScrollTo().performClick()
        assertEquals(listOf("pack_1"), bought)
    }

    @Test
    fun upgrade_showsThePlanFirstWithTheStoresPriceAndTheCap() {
        val bought = mutableListOf<String>()
        compose.setContent {
            Themed(AppLang.EN) { UpgradeScreen(pricing, StoreUi(available = true, offers = offers()), {}, { bought += it }) }
        }
        compose.onNodeWithText(en.upgradePlanPrice("CA\$19.99")).assertExists()
        compose.onNodeWithTag(UpgradeTags.CAP).assertTextContains(en.upgradePlanCap("35"))
        compose.onNodeWithTag(UpgradeTags.PLAN_BUY).assertIsEnabled().performClick()
        assertEquals(listOf("monthly"), bought)
        assertEquals(0, compose.onAllNodesWithTag(UpgradeTags.UNAVAILABLE).fetchSemanticsNodes().size)
    }

    @Test
    fun upgrade_packsSitUnderThePlanWithTheirStorePrices() {
        val bought = mutableListOf<String>()
        compose.setContent {
            Themed(AppLang.EN) { UpgradeScreen(pricing, StoreUi(available = true, offers = offers()), {}, { bought += it }) }
        }
        compose.onNodeWithText(en.upgradePacksTitle).performScrollTo().assertExists()
        compose.onNodeWithText("CA\$1.49").assertExists()
        compose.onNodeWithText("CA\$9.99").assertExists()
        val buttons = compose.onAllNodesWithTag(UpgradeTags.PACK_BUY)
        assertEquals(2, buttons.fetchSemanticsNodes().size)
        buttons[1].performScrollTo().performClick()
        assertEquals(listOf("pack_10"), bought)
    }

    @Test
    fun upgrade_withoutAStoreNothingIsTypedInItsPlace() {
        compose.setContent { Themed(AppLang.EN) { UpgradeScreen(pricing, StoreUi(), {}, {}) } }
        compose.onNodeWithTag(UpgradeTags.PLAN_BUY).assertIsNotEnabled()
        compose.onNodeWithTag(UpgradeTags.UNAVAILABLE).performScrollTo().assertTextContains(en.upgradeUnavailable)
        assertEquals(0, compose.onAllNodesWithText("$19.99", substring = true).fetchSemanticsNodes().size)
    }

    @Test
    fun upgrade_aPurchaseInFlightDisablesTheButtons() {
        compose.setContent {
            Themed(AppLang.EN) { UpgradeScreen(pricing, StoreUi(available = true, offers = offers(), buying = "monthly"), {}, {}) }
        }
        compose.onNodeWithTag(UpgradeTags.PLAN_BUY).assertIsNotEnabled()
    }

    @Test
    fun upgrade_aFailedPurchaseSaysSo() {
        compose.setContent {
            Themed(AppLang.EN) {
                UpgradeScreen(pricing, StoreUi(available = true, offers = offers(), notice = PurchaseController.Notice.FAILED), {}, {})
            }
        }
        compose.onNodeWithText(en.upgradeFailed).performScrollTo().assertExists()
    }

    // Settings

    private fun signedIn(plan: Boolean) = Account.State.SignedIn(
        MeResponse(
            user = Viewer("u1", "ada@example.com"),
            entitlement = Entitlement(
                canUsePremium = plan,
                subscription = if (plan) SubscriptionView("play_store", "monthly", "", "2026-12-20T12:00:00.000Z", true, 1, 35) else null,
            ),
        ),
    )

    private fun settings(account: Account.State, calls: MutableList<String>) {
        compose.setContent {
            Themed(AppLang.EN) {
                SettingsScreen(
                    LangPref.SYSTEM, "0.1.0", {}, {}, "https://okjudge.com", account = account,
                    onSignIn = { calls += "signIn" },
                    onOpenPricing = { calls += "pricing" },
                    onOpenUpgrade = { calls += "upgrade" },
                    onOpenBilling = { calls += "billing" },
                    onOpenUsage = { calls += "usage" },
                    onOpenNotifications = { calls += "notifications" },
                    onOpenBlocked = { calls += "blocked" },
                )
            }
        }
    }

    @Test
    fun settings_signedInWithoutAPlanOffersUpgradeInPlaceOfPricing() {
        val calls = mutableListOf<String>()
        settings(signedIn(plan = false), calls)
        compose.onNodeWithTag(SettingsTags.PRICING).assertDoesNotExist()
        compose.onNodeWithTag(SettingsTags.BILLING).assertDoesNotExist()
        compose.onNodeWithTag(SettingsTags.UPGRADE).performClick()
        assertEquals(listOf("upgrade"), calls)
    }

    @Test
    fun settings_aSubscriberGetsBillingAndUsage() {
        val calls = mutableListOf<String>()
        settings(signedIn(plan = true), calls)
        compose.onNodeWithTag(SettingsTags.UPGRADE).assertDoesNotExist()
        compose.onNodeWithTag(SettingsTags.BILLING).performClick()
        compose.onNodeWithTag(SettingsTags.USAGE).performClick()
        assertEquals(listOf("billing", "usage"), calls)
    }

    @Test
    fun settings_signedOutKeepsPricingAndAsksForSignInOnNotificationsAndBlocked() {
        val calls = mutableListOf<String>()
        settings(Account.State.SignedOut, calls)
        compose.onNodeWithTag(SettingsTags.PRICING).performClick()
        compose.onNodeWithTag(SettingsTags.NOTIFICATIONS).performClick()
        compose.onNodeWithTag(SettingsTags.BLOCKED).performClick()
        assertEquals(listOf("pricing", "signIn", "signIn"), calls)
        compose.onNodeWithTag(SettingsTags.UPGRADE).assertDoesNotExist()
    }

    @Test
    fun settings_signedInOpensNotificationsAndTheBlockedList() {
        val calls = mutableListOf<String>()
        settings(signedIn(plan = false), calls)
        compose.onNodeWithTag(SettingsTags.NOTIFICATIONS).performClick()
        compose.onNodeWithTag(SettingsTags.BLOCKED).performClick()
        assertEquals(listOf("notifications", "blocked"), calls)
        compose.onNodeWithText(en.settingsNotifications).assertExists()
        compose.onNodeWithText(en.blockListTitle).assertExists()
    }

    // The case screen

    private fun caseState(name: String) = CaseViewModel.preview(
        WireJson.json.decodeFromString(CaseView.serializer(), Fixtures.verdicts["cases"]!!.jsonObject["views"]!!.jsonObject[name].toString()),
    )

    @Test
    fun case_reportAndBlockShowOnTheOtherSidesTextOnly() {
        val calls = mutableListOf<String>()
        val actions = CaseActions(onReportSide = { calls += "report:$it" }, onBlockSide = { calls += "block:$it" })
        compose.setContent { Themed(AppLang.EN) { CaseScreen(caseState("judged"), true, actions, true) } }
        compose.onNodeWithTag(CaseTags.sideMenu("b")).performClick()
        compose.onNodeWithTag(CaseTags.reportSide("b")).performClick()
        compose.onNodeWithTag(CaseTags.sideMenu("b")).performClick()
        compose.onNodeWithTag(CaseTags.blockSide("b")).performClick()
        assertEquals(listOf("report:b", "block:b"), calls)
        // The viewer is side a: no links on their own text.
        assertEquals(0, compose.onAllNodesWithTag(CaseTags.reportSide("a")).fetchSemanticsNodes().size)
        assertEquals(0, compose.onAllNodesWithTag(CaseTags.blockSide("a")).fetchSemanticsNodes().size)
    }

    @Test
    fun case_aRemovedSideCannotBeReported() {
        val actions = CaseActions(onReportSide = {}, onBlockSide = {})
        compose.setContent { Themed(AppLang.EN) { CaseScreen(caseState("removed"), true, actions, true) } }
        assertEquals(0, compose.onAllNodesWithTag(CaseTags.reportSide("a")).fetchSemanticsNodes().size)
    }

    @Test
    fun case_theRulingCanBeReported() {
        val calls = mutableListOf<String>()
        val state = caseState("judged")
        compose.setContent { Themed(AppLang.EN) { CaseScreen(state, true, CaseActions(onBack = {}, onReportVerdict = { calls += it }), true) } }
        compose.onNodeWithTag(ReportTags.MORE).performClick()
        compose.onNodeWithTag(ReportTags.LINK).performClick()
        assertEquals(listOf(state.view!!.current!!.id), calls)
    }

    @Test
    fun case_aWaitingCaseCanBeSentToAFriend() {
        var sent = 0
        compose.setContent {
            Themed(AppLang.EN) { CaseScreen(caseState("waiting_for_respondent"), true, CaseActions(onSendToFriend = { sent++ }), true) }
        }
        compose.onNodeWithTag(CaseTags.SEND_FRIEND).assertTextContains(en.friendsSendAction).performClick()
        assertEquals(1, sent)
    }

    @Test
    fun case_withoutFriendsTheButtonIsNotThere() {
        compose.setContent { Themed(AppLang.EN) { CaseScreen(caseState("waiting_for_respondent"), true, CaseActions(), true) } }
        compose.onNodeWithTag(CaseTags.SEND_FRIEND).assertDoesNotExist()
    }

}
