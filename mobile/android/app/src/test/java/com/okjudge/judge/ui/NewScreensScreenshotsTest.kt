package com.okjudge.judge.ui

import androidx.compose.runtime.Composable
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onRoot
import com.github.takahirom.roborazzi.captureRoboImage
import com.github.takahirom.roborazzi.captureScreenRoboImage
import com.okjudge.judge.core.api.JudgeApi
import com.okjudge.judge.core.model.BillingPlan
import com.okjudge.judge.core.model.BillingView
import com.okjudge.judge.core.model.BlockRow
import com.okjudge.judge.core.model.EventSwitch
import com.okjudge.judge.core.model.FriendCaseRow
import com.okjudge.judge.core.model.FriendCode
import com.okjudge.judge.core.model.FriendCounts
import com.okjudge.judge.core.model.FriendFound
import com.okjudge.judge.core.model.FriendProfile
import com.okjudge.judge.core.model.FriendRequests
import com.okjudge.judge.core.model.FriendRow
import com.okjudge.judge.core.model.FriendsHome
import com.okjudge.judge.core.model.IncomingRequest
import com.okjudge.judge.core.model.OutgoingRequest
import com.okjudge.judge.core.model.PricingInfo
import com.okjudge.judge.core.model.PushSettings
import com.okjudge.judge.core.model.ReportTarget
import com.okjudge.judge.core.model.SentDelivery
import com.okjudge.judge.core.purchases.StoreOffer
import com.okjudge.judge.i18n.AppLang
import com.okjudge.judge.ui.friends.AddFriendSheet
import com.okjudge.judge.ui.friends.AddFriendUiState
import com.okjudge.judge.ui.friends.FriendsActions
import com.okjudge.judge.ui.friends.FriendsLoad
import com.okjudge.judge.ui.friends.FriendsScreen
import com.okjudge.judge.ui.friends.FriendsUiState
import com.okjudge.judge.ui.friends.SendToFriendDialog
import com.okjudge.judge.ui.friends.SendToFriendUiState
import com.okjudge.judge.ui.premium.BillingScreen
import com.okjudge.judge.ui.premium.BillingUiState
import com.okjudge.judge.ui.premium.StoreUi
import com.okjudge.judge.ui.premium.UpgradeScreen
import com.okjudge.judge.ui.premium.UsageScreen
import com.okjudge.judge.ui.report.BlockedScreen
import com.okjudge.judge.ui.report.BlockedUiState
import com.okjudge.judge.ui.report.ReportForm
import com.okjudge.judge.ui.report.ReportSheet
import com.okjudge.judge.ui.report.ReportUiState
import com.okjudge.judge.ui.settings.NotificationsScreen
import com.okjudge.judge.ui.settings.NotificationsUiState
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import okhttp3.OkHttpClient
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * Screenshots of the friends, notifications, blocked, billing and report screens with
 * fixed state. Written only in Roborazzi record mode:
 * gradlew recordRoborazziDebug --tests "*NewScreensShotsTest*"
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36], qualifiers = "w393dp-h852dp-xxhdpi")
class NewScreensScreenshotsTest {
    @get:Rule
    val compose = createComposeRule()

    private fun capture(name: String, tall: Boolean = false, screen: Boolean = false, content: @Composable () -> Unit) {
        if (tall) RuntimeEnvironment.setQualifiers("+w393dp-h2900dp")
        compose.mainClock.autoAdvance = false
        compose.setContent(content)
        compose.mainClock.advanceTimeBy(5_000)
        val path = UiTestSupport.shot(name)
        if (screen) captureScreenRoboImage(path) else compose.onRoot().captureRoboImage(path)
    }

    private fun api() = JudgeApi("http://localhost:1/", OkHttpClient(), "ua")

    // Friends

    private val deniz = FriendRow("f1", "deniz_k", "Deniz K", "2026-11-30T10:00:00.000Z")
    private val sam = FriendRow("f2", "sam_r", null, "2026-11-30T10:00:00.000Z")
    private val alex = FriendRow("f3", "alex_m", "Alex M", "2026-11-30T10:00:00.000Z")

    private val friends = FriendsUiState(
        load = FriendsLoad.READY,
        home = FriendsHome(FriendProfile("ada_l", "Ada L"), null, listOf(deniz, sam, alex), FriendCounts(incoming = 2, casesWaiting = 1)),
        requests = FriendRequests(
            incoming = listOf(
                IncomingRequest("r1", "lee_w", "Lee W", "code", "2026-11-30T10:00:00.000Z", "2026-12-30T10:00:00.000Z"),
                IncomingRequest("r2", "kim_r", null, null, "2026-11-30T10:00:00.000Z", "2026-12-30T10:00:00.000Z"),
            ),
            outgoing = listOf(OutgoingRequest("o1", "mia_t", "Mia T", "2026-11-30T10:00:00.000Z", "2026-12-30T10:00:00.000Z")),
        ),
        cases = listOf(FriendCaseRow("c1", "deniz_k", "Deniz K", 2, "2026-12-20T12:00:00.000Z", "2026-11-30T10:00:00.000Z")),
        code = FriendCode("K7QM2XJD", "https://okjudge.com/f/K7QM2XJD"),
    )

    @Composable
    private fun friendsMain(lang: AppLang, dark: Boolean = false) = Themed(lang, dark) { FriendsScreen(friends, FriendsActions()) }

    @Test fun friends_en() = capture("friends_en", tall = true) { friendsMain(AppLang.EN) }
    @Test fun friends_tr() = capture("friends_tr", tall = true) { friendsMain(AppLang.TR) }
    @Test fun friends_en_dark() = capture("friends_en_dark", tall = true) { friendsMain(AppLang.EN, dark = true) }
    @Test fun friends_tr_dark() = capture("friends_tr_dark", tall = true) { friendsMain(AppLang.TR, dark = true) }

    @Composable
    private fun friendsJoin(lang: AppLang, dark: Boolean = false) =
        Themed(lang, dark) { FriendsScreen(FriendsUiState(load = FriendsLoad.READY, home = FriendsHome()), FriendsActions()) }

    @Test fun friendsJoin_en() = capture("friends_join_en") { friendsJoin(AppLang.EN) }
    @Test fun friendsJoin_tr() = capture("friends_join_tr") { friendsJoin(AppLang.TR) }
    @Test fun friendsJoin_en_dark() = capture("friends_join_en_dark") { friendsJoin(AppLang.EN, dark = true) }
    @Test fun friendsJoin_tr_dark() = capture("friends_join_tr_dark") { friendsJoin(AppLang.TR, dark = true) }

    @Composable
    private fun addFriend(lang: AppLang, dark: Boolean = false) = Themed(lang, dark) {
        AddFriendSheet(AddFriendUiState(found = FriendFound("deniz_k", "Deniz K", "none")), { false }, {}, {}, {}, {}, {})
    }

    @Test fun addFriend_en() = capture("add_friend_en") { addFriend(AppLang.EN) }
    @Test fun addFriend_tr() = capture("add_friend_tr") { addFriend(AppLang.TR) }
    @Test fun addFriend_en_dark() = capture("add_friend_en_dark") { addFriend(AppLang.EN, dark = true) }
    @Test fun addFriend_tr_dark() = capture("add_friend_tr_dark") { addFriend(AppLang.TR, dark = true) }

    @Composable
    private fun sendToFriend(lang: AppLang, dark: Boolean = false) = Themed(lang, dark) {
        SendToFriendDialog(
            SendToFriendUiState(
                loading = false,
                friends = listOf(deniz, sam, alex),
                sent = mapOf("sam_r" to SentDelivery("d1", "sam_r", null, "sent")),
            ),
            {}, {}, {}, {},
        )
    }

    @Test fun sendToFriend_en() = capture("send_to_friend_en", screen = true) { sendToFriend(AppLang.EN) }
    @Test fun sendToFriend_tr() = capture("send_to_friend_tr", screen = true) { sendToFriend(AppLang.TR) }
    @Test fun sendToFriend_en_dark() = capture("send_to_friend_en_dark", screen = true) { sendToFriend(AppLang.EN, dark = true) }
    @Test fun sendToFriend_tr_dark() = capture("send_to_friend_tr_dark", screen = true) { sendToFriend(AppLang.TR, dark = true) }

    // Settings

    private val notifications = NotificationsUiState(
        loading = false,
        settings = PushSettings(
            events = mapOf(
                "answered" to EventSwitch(push = true, email = false),
                "verdict" to EventSwitch(push = true, email = true),
                "failed" to EventSwitch(push = true, email = true),
                "friend_request" to EventSwitch(push = false, email = true),
                "accepted" to EventSwitch(push = false, email = true),
                "friend_case" to EventSwitch(push = true, email = true),
            ),
            badge = true,
            devices = 1,
        ),
    )

    @Composable
    private fun notificationsScreen(lang: AppLang, dark: Boolean = false) = Themed(lang, dark) {
        NotificationsScreen(notifications, pushColumn = true, denied = false, onSet = { _, _, _ -> }, onBadge = {}, onOpenSettings = {}, onRetry = {}, onBack = {})
    }

    @Test fun notifications_en() = capture("notifications_en", tall = true) { notificationsScreen(AppLang.EN) }
    @Test fun notifications_tr() = capture("notifications_tr", tall = true) { notificationsScreen(AppLang.TR) }
    @Test fun notifications_en_dark() = capture("notifications_en_dark", tall = true) { notificationsScreen(AppLang.EN, dark = true) }
    @Test fun notifications_tr_dark() = capture("notifications_tr_dark", tall = true) { notificationsScreen(AppLang.TR, dark = true) }

    @Composable
    private fun blocked(lang: AppLang) = Themed(lang) {
        BlockedScreen(
            BlockedUiState(
                loading = false,
                rows = listOf(BlockRow("b1", "lee_w", "2026-12-01T12:00:00.000Z"), BlockRow("b2", null, "2026-12-01T12:00:00.000Z")),
            ),
            {}, {}, {},
        )
    }

    @Test fun blocked_en() = capture("blocked_en") { blocked(AppLang.EN) }
    @Test fun blocked_tr() = capture("blocked_tr") { blocked(AppLang.TR) }

    // Upgrade, Billing, Usage

    private val pricing = PricingInfo(purchasesEnabled = true)
    private val store = StoreUi(
        available = true,
        offers = mapOf(
            "monthly" to StoreOffer("monthly", "CA\$19.99", 19_990_000, "CAD"),
            "pack_1" to StoreOffer("pack_1", "CA\$1.49", 1_490_000, "CAD"),
            "pack_10" to StoreOffer("pack_10", "CA\$9.99", 9_990_000, "CAD"),
        ),
    )

    private fun plan(status: String = "active", used: Int = 21, credits: Int = 4) = BillingUiState(
        loading = false,
        view = BillingView(BillingPlan("google", status, "2026-12-20T12:00:00.000Z", used, 35), credits),
    )

    @Test fun upgrade_en() = capture("upgrade_en", tall = true) { Themed(AppLang.EN) { UpgradeScreen(pricing, store, {}, {}) } }
    @Test fun upgrade_tr() = capture("upgrade_tr", tall = true) { Themed(AppLang.TR) { UpgradeScreen(pricing, store, {}, {}) } }

    @Test fun billing_en() = capture("billing_en") { Themed(AppLang.EN) { BillingScreen(plan(), {}, {}, {}) } }
    @Test fun billing_tr() = capture("billing_tr") { Themed(AppLang.TR) { BillingScreen(plan(), {}, {}, {}) } }
    @Test fun billingCancelling_en() = capture("billing_cancelling_en") { Themed(AppLang.EN) { BillingScreen(plan("cancelling"), {}, {}, {}) } }
    @Test fun billingCancelling_tr() = capture("billing_cancelling_tr") { Themed(AppLang.TR) { BillingScreen(plan("cancelling"), {}, {}, {}) } }

    @Test fun usage_en() = capture("usage_en", tall = true) {
        Themed(AppLang.EN) { UsageScreen(plan(), {}, {}, pricing = pricing, store = store) }
    }

    @Test fun usage_tr() = capture("usage_tr", tall = true) {
        Themed(AppLang.TR) { UsageScreen(plan(), {}, {}, pricing = pricing, store = store) }
    }

    // Report

    @Composable
    private fun report(lang: AppLang) = Themed(lang) {
        val form = ReportForm(
            api(), ReportTarget.Verdict("v1"), CoroutineScope(Dispatchers.Unconfined),
            ReportUiState(reason = "harassment", note = "Sam keeps calling me names."),
        )
        ReportSheet(form, null, {}, {})
    }

    @Test fun report_en() = capture("report_en", tall = true) { report(AppLang.EN) }
    @Test fun report_tr() = capture("report_tr", tall = true) { report(AppLang.TR) }
}
