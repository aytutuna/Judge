package com.okjudge.judge.ui

import android.content.Context
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.DrawerValue
import androidx.compose.material3.ModalNavigationDrawer
import androidx.compose.material3.rememberDrawerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.dp
import androidx.test.core.app.ApplicationProvider
import com.github.takahirom.roborazzi.captureRoboImage
import com.okjudge.judge.Fixtures
import com.okjudge.judge.core.auth.Account
import com.okjudge.judge.core.auth.DeleteProblem
import com.okjudge.judge.ui.settings.DeleteAccountForm
import com.okjudge.judge.ui.settings.DeleteUi
import com.okjudge.judge.core.auth.SignInError
import com.okjudge.judge.core.auth.SignInMethod
import com.okjudge.judge.core.data.Appearance
import com.okjudge.judge.core.display.ExampleBook
import com.okjudge.judge.core.display.UiError
import com.okjudge.judge.core.model.Entitlement
import com.okjudge.judge.core.model.MeResponse
import com.okjudge.judge.core.model.ServerConfig
import com.okjudge.judge.core.model.SignInProviders
import com.okjudge.judge.core.model.SubscriptionView
import com.okjudge.judge.core.model.Viewer
import com.okjudge.judge.i18n.AppLang
import com.okjudge.judge.i18n.LangPref
import com.okjudge.judge.ui.components.LocalGamify
import com.okjudge.judge.ui.components.TopBar
import com.okjudge.judge.ui.history.HistoryPaging
import com.okjudge.judge.ui.history.mergeHistory
import com.okjudge.judge.ui.home.HomeScreen
import com.okjudge.judge.ui.home.HomeUiState
import com.okjudge.judge.ui.judging.JudgingScreen
import com.okjudge.judge.ui.age.AgeBlockedScreen
import com.okjudge.judge.ui.age.AgeDateScreen
import com.okjudge.judge.ui.age.AgeTags
import com.okjudge.judge.ui.age.enterBirthDate
import com.okjudge.judge.ui.settings.SettingsScreen
import com.okjudge.judge.ui.theme.Palette
import com.okjudge.judge.ui.signin.SignInActions
import com.okjudge.judge.ui.signin.SignInMode
import com.okjudge.judge.ui.signin.SignInScreen
import com.okjudge.judge.ui.signin.SignInStep
import com.okjudge.judge.ui.signin.SignInUiState
import com.okjudge.judge.ui.verdict.TranslationStatus
import com.okjudge.judge.core.evidence.EvidenceItem
import com.okjudge.judge.core.evidence.EvidenceState
import com.okjudge.judge.core.evidence.EvidenceStatus
import com.okjudge.judge.core.model.ClarifyQuestion
import com.okjudge.judge.core.model.ClarifyResponse
import com.okjudge.judge.core.model.Features
import com.okjudge.judge.core.model.PricingInfo
import com.okjudge.judge.core.model.VerdictOutcome
import com.okjudge.judge.core.model.WireJson
import com.okjudge.judge.ui.premium.ClarifyScreen
import com.okjudge.judge.ui.premium.PricingScreen
import com.okjudge.judge.ui.premium.StoreUi
import com.okjudge.judge.core.purchases.PurchaseController
import com.okjudge.judge.core.purchases.StoreOffer
import com.okjudge.judge.core.session.VerdictFlow
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.time.Instant

/**
 * Screenshots for visual review against the web. They are written only in
 * Roborazzi record mode:
 * gradlew recordRoborazziDebug --tests "*ScreenshotsTest*" -Pjudge.shotsDir=<dir>
 * Under a plain test run they still render every screen (a smoke test).
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36], qualifiers = "w393dp-h852dp-xxhdpi")
class ScreenshotsTest {
    @get:Rule
    val compose = createComposeRule()

    private fun capture(name: String, tall: Boolean = false, tablet: Boolean = false, content: @Composable () -> Unit) {
        if (tall) RuntimeEnvironment.setQualifiers("+w393dp-h2900dp")
        if (tablet) RuntimeEnvironment.setQualifiers("+w800dp-h1280dp")
        compose.mainClock.autoAdvance = false
        compose.setContent(content)
        compose.mainClock.advanceTimeBy(5_000)
        compose.onRoot().captureRoboImage(UiTestSupport.shot(name))
    }

    private fun homeState(lang: AppLang) = HomeUiState(
        argument = UiTestSupport.s(lang).exampleHotdogText,
    )

    @Test
    fun home_en() = capture("home_en") {
        Themed(AppLang.EN) { HomeScreen(premiumHome(AppLang.EN, "credits7").copy(argument = ""), {}, {}, {}) }
    }

    @Test
    fun home_en_dark() = capture("home_en_dark") {
        Themed(AppLang.EN, dark = true) { HomeScreen(premiumHome(AppLang.EN, "credits7").copy(argument = ""), {}, {}, {}) }
    }

    @Test
    fun home_tr_filled_withError() = capture("home_tr_error", tall = true) {
        Themed(AppLang.TR) {
            HomeScreen(homeState(AppLang.TR).copy(error = UiError.Api("rate_limited", 429, 420.0)), {}, {}, {})
        }
    }

    @Test
    fun judging_waiting() = capture("judging_waiting_en") {
        Themed(AppLang.EN) {
            JudgingScreen(
                done = false, result = null, startedAt = System.currentTimeMillis(), reducedMotion = true, onFinished = {}, onCancel = {},
                sides = listOf(VerdictFlow.Side(mine = true, name = "", text = UiTestSupport.s(AppLang.EN).exampleHotdogText)),
            )
        }
    }

    private fun shotJudging(lang: AppLang, dark: Boolean = false) = capture("judging_${lang.tag}" + if (dark) "_dark" else "") {
        Themed(lang, dark = dark) {
            JudgingScreen(
                done = false, result = null, startedAt = System.currentTimeMillis(), reducedMotion = true, onFinished = {}, onCancel = {},
                sides = listOf(VerdictFlow.Side(mine = true, name = "", text = UiTestSupport.s(lang).exampleHotdogText)),
            )
        }
    }

    @Test
    fun judging_tr() = shotJudging(AppLang.TR)

    @Test
    fun judging_ar() = shotJudging(AppLang.AR)

    @Test
    fun judging_hi() = shotJudging(AppLang.HI)

    @Test
    fun judging_ja() = shotJudging(AppLang.JA)

    @Test
    fun judging_en_dark() = shotJudging(AppLang.EN, dark = true)

    @Test
    fun judging_twoSides() = capture("judging_two_sides_en") {
        Themed(AppLang.EN) {
            JudgingScreen(
                done = false, result = null, startedAt = System.currentTimeMillis(), reducedMotion = true, onFinished = {}, onCancel = {},
                sides = listOf(
                    VerdictFlow.Side(mine = true, name = "Alex", text = "A hot dog is its own thing. Nobody orders a sandwich and expects one."),
                    VerdictFlow.Side(mine = false, name = "Sam", text = "It's a filling inside sliced bread. That's a sandwich, end of story."),
                ),
            )
        }
    }

    @Test
    fun judging_waiting_gamifyOff() = capture("judging_waiting_gamify_off_en") {
        Themed(AppLang.EN) {
            CompositionLocalProvider(LocalGamify provides false) {
                JudgingScreen(
                    done = false, result = null, startedAt = System.currentTimeMillis(), reducedMotion = true, onFinished = {}, onCancel = {},
                    sides = listOf(VerdictFlow.Side(mine = true, name = "", text = UiTestSupport.s(AppLang.EN).exampleHotdogText)),
                )
            }
        }
    }

    @Test
    fun judging_waiting_gamifyOff_tr() = capture("judging_plain_tr") {
        Themed(AppLang.TR) {
            CompositionLocalProvider(LocalGamify provides false) {
                JudgingScreen(
                    done = false, result = null, startedAt = System.currentTimeMillis(), reducedMotion = true, onFinished = {}, onCancel = {},
                    sides = listOf(VerdictFlow.Side(mine = true, name = "", text = UiTestSupport.s(AppLang.TR).exampleHotdogText)),
                )
            }
        }
    }

    @Test
    fun judging_final_tipsTowardTheWinner() = capture("judging_final_win_b_tr") {
        Themed(AppLang.TR) {
            JudgingScreen(
                done = true, result = sample("win_b_named").result.result, startedAt = 0, reducedMotion = true, onFinished = {}, onCancel = {},
                sides = listOf(VerdictFlow.Side(mine = true, name = "", text = UiTestSupport.s(AppLang.TR).exampleHotdogText)),
            )
        }
    }

    @Test
    fun verdict_ruling_en() = capture("verdict_ruling_win_b_en") {
        Themed(AppLang.EN) {
            Column(Modifier.fillMaxSize()) {
                SampleVerdict(sample("win_b_named"), AppLang.EN, Modifier.padding(horizontal = 16.dp, vertical = 4.dp), summary = true)
            }
        }
    }

    @Test
    fun verdict_ruling_en_dark() = capture("verdict_ruling_win_b_en_dark") {
        Themed(AppLang.EN, dark = true) {
            Column(Modifier.fillMaxSize()) {
                SampleVerdict(sample("win_b_named"), AppLang.EN, Modifier.padding(horizontal = 16.dp, vertical = 4.dp), summary = true)
            }
        }
    }

    @Test
    fun verdict_ruling_tooClose_tr() = capture("verdict_ruling_too_close_tr") {
        Themed(AppLang.TR) {
            Column(Modifier.fillMaxSize()) {
                SampleVerdict(sample("lean_tie"), AppLang.TR, Modifier.padding(horizontal = 16.dp, vertical = 4.dp), summary = true)
            }
        }
    }

    @Test
    fun verdicts_en() {
        for (name in Fixtures.sampleNames + listOf("three_win_c", "four_win_d_separate_accounts", "three_too_close", "four_win_a")) renderVerdict("verdict_${name}_en", name, AppLang.EN)
    }

    @Test
    fun verdicts_tr() {
        for (name in Fixtures.sampleNames + listOf("three_win_c", "four_win_d_separate_accounts", "three_too_close", "four_win_a")) {
            if (name != "win_a_self" && name != "overturned_tr") renderVerdict("verdict_${name}_tr", name, AppLang.TR)
        }
    }

    @Test
    fun verdictThread_en() = renderVerdict("verdict_thread_en", "win_a_self", AppLang.EN)

    @Test
    fun verdictThread_tr() = renderVerdict("verdict_thread_tr", "win_a_self", AppLang.TR)

    @Test
    fun verdictThread_ar() = renderVerdict("verdict_thread_ar", "win_a_self", AppLang.AR)

    @Test
    fun verdictThread_hi() = renderVerdict("verdict_thread_hi", "win_a_self", AppLang.HI)

    @Test
    fun verdictThread_ja() = renderVerdict("verdict_thread_ja", "win_a_self", AppLang.JA)

    @Test
    fun verdict_win_a_self_tr() = renderVerdict("verdict_win_a_self_tr", "win_a_self", AppLang.TR)

    @Test
    fun verdict_overturned_tr_tr() = renderVerdict("verdict_overturned_tr_tr", "overturned_tr", AppLang.TR)

    @Test
    fun verdict_lean_translating_tr() =
        renderVerdict("verdict_lean_loading_tr", "lean_b_majority_escalated", AppLang.TR, TranslationStatus.LOADING)

    private var verdictStarted = false
    private val current = androidx.compose.runtime.mutableStateOf<(@Composable () -> Unit)?>(null)

    private fun renderVerdict(file: String, name: String, lang: AppLang, status: TranslationStatus = TranslationStatus.ORIGINAL) {
        val outcome = sample(name)
        val content: @Composable () -> Unit = {
            Themed(lang) {
                Column(Modifier.fillMaxSize()) {
                    TopBar(onBack = {}, title = "", trailing = {
                        com.okjudge.judge.ui.verdict.VerdictBarActions(com.okjudge.judge.ui.verdict.CardActions(onShare = {}, onCopy = {}, copied = false, onAddContext = {}), onReport = {})
                    })
                    SampleVerdict(outcome, lang, Modifier.padding(horizontal = 16.dp, vertical = 8.dp), status, summary = true, showShare = false, appeal = true)
                }
            }
        }
        if (verdictStarted) {
            compose.runOnUiThread { current.value = content }
            androidx.compose.runtime.snapshots.Snapshot.sendApplyNotifications()
        } else {
            current.value = content
        }
        if (!verdictStarted) {
            verdictStarted = true
            RuntimeEnvironment.setQualifiers("+w393dp-h852dp")
            compose.mainClock.autoAdvance = false
            compose.setContent { current.value?.invoke() }
        }
        compose.mainClock.advanceTimeBy(2_000)
        compose.onRoot().captureRoboImage(UiTestSupport.shot(file))
    }

    private fun manyShot(file: String, name: String, summary: Boolean, dark: Boolean = false) = capture(file, tall = !summary) {
        Themed(AppLang.EN, dark = dark) {
            Column(Modifier.fillMaxSize()) {
                SampleVerdict(sample(name), AppLang.EN, Modifier.padding(horizontal = 16.dp, vertical = 4.dp), summary = summary)
            }
        }
    }

    @Test
    fun verdict_threeSides_summary_en() = manyShot("verdict_three_win_c_plain_en", "three_win_c", summary = true)

    @Test
    fun verdict_threeSides_summary_en_dark() = manyShot("verdict_three_win_c_en_dark", "three_win_c", summary = true, dark = true)

    @Test
    fun verdict_fourSides_summary_en() = manyShot("verdict_four_win_d_plain_en", "four_win_d_separate_accounts", summary = true)

    @Test
    fun verdict_threeSides_tooClose_en() = manyShot("verdict_three_too_close_en", "three_too_close", summary = true)

    @Test
    fun verdict_fourSides_details_en() = manyShot("verdict_four_win_d_details_en", "four_win_d_separate_accounts", summary = false)

    @Test
    fun home_fourSides_en() = capture("home_four_sides_en", tall = true) {
        val text = "A hot dog is its own thing. Nobody orders a sandwich and expects one."
        Themed(AppLang.EN) {
            HomeScreen(
                premiumHome(AppLang.EN, "credits7").copy(
                    argument = text,
                    otherSide = "It's a filling inside sliced bread. That's a sandwich, end of story.",
                    suggestedName = "Alex",
                    otherName = "Sam",
                    theirsOpen = true,
                    more = listOf(
                        com.okjudge.judge.ui.home.ExtraSide("Taco rules apply: a filling in a folded bread is a sandwich.", "Deniz"),
                        com.okjudge.judge.ui.home.ExtraSide("", ""),
                    ),
                ),
                {}, {}, {},
            )
        }
    }

    @Test
    fun home_threeSides_withAddSide_en() = capture("home_three_sides_en", tall = true) {
        Themed(AppLang.EN) {
            HomeScreen(
                premiumHome(AppLang.EN, "credits7").copy(
                    argument = "A hot dog is its own thing. Nobody orders a sandwich and expects one.",
                    otherSide = "It's a filling inside sliced bread. That's a sandwich, end of story.",
                    theirsOpen = true,
                ),
                {}, {}, {},
            )
        }
    }

    @Test
    fun case_threeSides_invites_en() = capture("case_three_sides_en", tall = true) {
        val base = (Fixtures.verdicts["cases"]!!.jsonObject["views"]!!.jsonObject["waiting_for_respondent"]!!.jsonObject).toMutableMap()
        base["parties"] = kotlinx.serialization.json.JsonArray(listOf("a", "b", "c", "d").map(::JsonPrimitive))
        base["canJudgeAnswered"] = JsonPrimitive(true)
        base["invites"] = kotlinx.serialization.json.Json.parseToJsonElement(
            """[{"party":"b","status":"answered","inviteUrl":null,"answeredAt":"2026-11-02T10:00:00.000Z"},
                {"party":"c","status":"waiting","inviteUrl":"https://okjudge.com/r/CtokenCtokenCtokenCtok","answeredAt":null},
                {"party":"d","status":"waiting","inviteUrl":"https://okjudge.com/r/DtokenDtokenDtokenDtok","answeredAt":null}]""",
        )
        base["display"] = kotlinx.serialization.json.Json.parseToJsonElement("""{"namesVisible":true,"a":"Ayşe","b":"Sam","c":"Deniz"}""")
        val v = WireJson.json.decodeFromString(
            com.okjudge.judge.core.model.CaseView.serializer(),
            kotlinx.serialization.json.JsonObject(base).toString(),
        )
        Themed(AppLang.EN) {
            com.okjudge.judge.ui.cases.CaseScreen(
                com.okjudge.judge.ui.cases.CaseViewModel.preview(v), evidenceOn = true,
                actions = com.okjudge.judge.ui.cases.CaseActions(onBack = {}), reducedMotion = true,
            )
        }
    }

    private fun answerShot(name: String, state: com.okjudge.judge.ui.answer.AnswerUiState, signedIn: Boolean = true, tall: Boolean = false) =
        capture(name, tall = tall) {
            Themed(AppLang.EN) {
                com.okjudge.judge.ui.answer.AnswerScreen(
                    state, signedIn, userName = "Ada", suggestedName = "Ada", canAnswer = true, evidenceOn = true,
                    actions = com.okjudge.judge.ui.answer.AnswerActions(onBack = {}),
                )
            }
        }

    private fun inviteState(vararg over: Pair<String, kotlinx.serialization.json.JsonElement>, seated: Boolean = false) =
        com.okjudge.judge.ui.answer.AnswerUiState(
            load = com.okjudge.judge.ui.answer.InviteLoad.READY,
            view = com.okjudge.judge.ui.answer.InviteViews.view(*over),
            seated = seated,
        )

    @Test
    fun answer_signedOut_en() = answerShot("answer_signed_out_en", inviteState(), signedIn = false)

    @Test
    fun answer_seat_en() = answerShot("answer_seat_en", inviteState())

    @Test
    fun answer_form_en() = answerShot(
        "answer_form_en",
        inviteState(seated = true).copy(text = UiTestSupport.s(AppLang.EN).exampleHotdogText),
        tall = true,
    )

    @Test
    fun answer_closed_en() = answerShot(
        "answer_closed_en",
        com.okjudge.judge.ui.answer.AnswerUiState(load = com.okjudge.judge.ui.answer.InviteLoad.CLOSED),
    )

    @Test
    fun account_page_en() = capture("account_page_en") {
        val me = MeResponse(user = Viewer(id = "u1", email = "ada@example.com", name = "Ada"))
        Themed(AppLang.EN) {
            com.okjudge.judge.ui.settings.AccountScreen(Account.State.SignedIn(me), busy = false, onDelete = {}, onBack = {}, onManageSubscription = {})
        }
    }

    /** The sheet's content on its paper surface; the dialog window itself is not drawn by the screenshot rule. */
    private fun deleteSheet(name: String, dark: Boolean, ui: DeleteUi, lang: AppLang = AppLang.EN, billing: Boolean = false) = capture(name) {
        Themed(lang, dark = dark) {
            androidx.compose.material3.Surface(color = Palette.paper) {
                DeleteAccountForm(ui, busy = false, billing = billing, onDelete = {}, onManageSubscription = if (billing) ({}) else null, onDismiss = {}, modifier = Modifier.padding(24.dp))
            }
        }
    }

    @Test
    fun account_delete_password_en() = deleteSheet("account_delete_password_en", false, DeleteUi(hasPassword = true, problem = DeleteProblem.PASSWORD_WRONG))

    @Test
    fun account_delete_password_en_dark() = deleteSheet("account_delete_password_en_dark", true, DeleteUi(hasPassword = true, problem = DeleteProblem.PASSWORD_WRONG))

    @Test
    fun account_delete_four_buttons_de() = deleteSheet(
        "account_delete_four_buttons_de", false,
        DeleteUi(hasPassword = true, problem = DeleteProblem.REAUTH_REQUIRED), lang = AppLang.DE, billing = true,
    )

    @Test
    fun account_delete_reauth_en() = deleteSheet("account_delete_reauth_en", false, DeleteUi(problem = DeleteProblem.REAUTH_REQUIRED))

    @Test
    fun account_delete_reauth_en_dark() = deleteSheet("account_delete_reauth_en_dark", true, DeleteUi(problem = DeleteProblem.REAUTH_REQUIRED))

    @Test
    fun settings_tr() = capture("settings_tr") {
        Themed(AppLang.TR) { SettingsScreen(LangPref.SYSTEM, "0.1.0", {}, {}, "https://okjudge.com", onOpenPricing = {}) }
    }

    @Test
    fun settings_en_dark() = capture("settings_en_dark") {
        Themed(AppLang.EN, dark = true) {
            SettingsScreen(LangPref(AppLang.EN), "0.1.0", {}, {}, "https://okjudge.com", onOpenPricing = {})
        }
    }

    private fun ageDate(dark: Boolean, confirm: Boolean = false) = @androidx.compose.runtime.Composable {
        Themed(AppLang.EN, dark = dark) {
            AgeDateScreen(busy = false, failed = false, onSubmit = { _, _, _ -> }, onSignOut = {}, onDelete = {}, nowMillis = System::currentTimeMillis)
        }
    }

    @Test
    fun age_date_en() = capture("age_date_en", content = ageDate(dark = false))

    @Test
    fun age_date_en_dark() = capture("age_date_en_dark", content = ageDate(dark = true))

    @Test
    fun age_date_tr() = capture("age_date_tr") {
        Themed(AppLang.TR) {
            AgeDateScreen(busy = false, failed = false, onSubmit = { _, _, _ -> }, onSignOut = {}, onDelete = {}, nowMillis = System::currentTimeMillis)
        }
    }

    @Test
    fun age_date_en_tablet() = capture("age_date_en_tablet", tablet = true, content = ageDate(dark = false))

    @Test
    fun age_date_en_dark_tablet() = capture("age_date_en_dark_tablet", tablet = true, content = ageDate(dark = true))

    private fun ageConfirm(dark: Boolean, tablet: Boolean, name: String) {
        if (tablet) RuntimeEnvironment.setQualifiers("+w800dp-h1280dp")
        compose.mainClock.autoAdvance = false
        compose.setContent(ageDate(dark))
        enterBirthDate(compose, java.time.LocalDate.now().minusYears(5))
        compose.onNodeWithTag(AgeTags.CONTINUE).performClick()
        compose.mainClock.advanceTimeBy(5_000)
        compose.onRoot().captureRoboImage(UiTestSupport.shot(name))
    }

    @Test
    fun age_confirm_en() = ageConfirm(dark = false, tablet = false, name = "age_confirm_en")

    @Test
    fun age_confirm_en_dark() = ageConfirm(dark = true, tablet = false, name = "age_confirm_en_dark")

    @Test
    fun age_confirm_en_tablet() = ageConfirm(dark = false, tablet = true, name = "age_confirm_en_tablet")

    @Test
    fun age_confirm_en_dark_tablet() = ageConfirm(dark = true, tablet = true, name = "age_confirm_en_dark_tablet")

    @Test
    fun age_blocked_en() = capture("age_blocked_en") {
        Themed(AppLang.EN) { AgeBlockedScreen(signedIn = true, busy = false, onSignOut = {}, onDelete = {}, onContact = {}) }
    }

    @Test
    fun age_blocked_en_dark() = capture("age_blocked_en_dark") {
        Themed(AppLang.EN, dark = true) { AgeBlockedScreen(signedIn = true, busy = false, onSignOut = {}, onDelete = {}, onContact = {}) }
    }

    @Test
    fun age_blocked_en_tablet() = capture("age_blocked_en_tablet", tablet = true) {
        Themed(AppLang.EN) { AgeBlockedScreen(signedIn = true, busy = false, onSignOut = {}, onDelete = {}, onContact = {}) }
    }

    @Test
    fun age_region_en() = capture("age_region_en") {
        Themed(AppLang.EN) { com.okjudge.judge.ui.age.AgeRegionScreen(busy = false, onSignOut = {}, onDelete = {}, onContact = {}) }
    }

    private fun parentView(sent: Boolean) = com.okjudge.judge.core.model.ParentView(
        status = "pending", sent = sent, emailHint = "m***@example.com", resendsLeft = 3, changesLeft = 3, deleteAt = "2026-12-28T12:00:00.000Z",
    )

    private fun parentScreen(status: String, sent: Boolean) = @androidx.compose.runtime.Composable {
        Themed(AppLang.EN) {
            com.okjudge.judge.ui.age.AgeParentScreen(status, parentView(sent), busy = false, error = null, onSend = {}, onResend = {}, onReload = {}, onSignOut = {}, onDelete = {})
        }
    }

    @Test
    fun age_parent_email_en() = capture("age_parent_email_en", content = parentScreen("pending", sent = false))

    @Test
    fun age_parent_wait_en() = capture("age_parent_wait_en", content = parentScreen("pending", sent = true))

    @Test
    fun age_parent_declined_en() = capture("age_parent_declined_en", content = parentScreen("declined", sent = true))

    private val teenAccount = Account.State.SignedIn(
        MeResponse(user = Viewer(id = "u2", email = "sam@example.com", name = "Sam"), entitlement = Entitlement(canUsePremium = false, credits = 1)),
    )

    @Test
    fun settings_teen_en() = capture("settings_teen_en") {
        Themed(AppLang.EN) { SettingsScreen(LangPref(AppLang.EN), "0.1.0", {}, {}, "https://okjudge.com", account = teenAccount, onOpenUpgrade = {}, teen = true) }
    }

    @Test
    fun settings_teen_en_dark() = capture("settings_teen_en_dark") {
        Themed(AppLang.EN, dark = true) { SettingsScreen(LangPref(AppLang.EN), "0.1.0", {}, {}, "https://okjudge.com", account = teenAccount, onOpenUpgrade = {}, teen = true) }
    }

    @Test
    fun settings_signedIn_en() = capture("settings_signed_in_en", tall = true) {
        val me = MeResponse(
            user = Viewer(id = "u1", email = "ada@example.com", name = "Ada"),
            entitlement = Entitlement(
                canUsePremium = true,
                credits = 3,
                subscription = SubscriptionView(periodEnd = "2026-11-18T12:00:00.000Z", willRenew = true, used = 12, cap = 100),
            ),
        )
        Themed(AppLang.EN) {
            SettingsScreen(LangPref(AppLang.EN), "0.1.0", {}, {}, "https://okjudge.com", account = Account.State.SignedIn(me), onOpenBilling = {}, onOpenUsage = {})
        }
    }

    private val bothProviders = Account.Providers.Ready(ServerConfig(SignInProviders(apple = true, appleWeb = true, google = true, email = true, emailCode = true)))

    @Test
    fun signin_en() = capture("signin_en") {
        Themed(AppLang.EN) { SignInScreen(SignInUiState(providers = bothProviders), onBack = {}, actions = SignInActions()) }
    }

    @Test
    fun signin_last_used_en() = capture("signin_last_used_en") {
        val state = SignInUiState(providers = bothProviders, email = "ada@example.com", lastUsed = SignInMethod.GOOGLE)
        Themed(AppLang.EN) { SignInScreen(state, onBack = {}, actions = SignInActions()) }
    }

    @Test
    fun signin_tr() = capture("signin_tr") {
        Themed(AppLang.TR) { SignInScreen(SignInUiState(providers = bothProviders), onBack = {}, actions = SignInActions()) }
    }

    @Test
    fun signin_code_en() = capture("signin_code_en") {
        val state = SignInUiState(
            providers = bothProviders,
            step = SignInStep.CODE,
            email = "ada@example.com",
            code = "482913",
            resendIn = 18,
            error = SignInError.CODE_INVALID,
        )
        Themed(AppLang.EN) { SignInScreen(state, onBack = {}, actions = SignInActions()) }
    }

    private val passwordProviders = Account.Providers.Ready(
        ServerConfig(SignInProviders(google = true, email = true, emailCode = true, password = true)),
    )

    @Test
    fun signin_password_en() = capture("signin_password_en") {
        val state = SignInUiState(
            providers = passwordProviders,
            step = SignInStep.PASSWORD,
            email = "ada@example.com",
            password = "made-up-pass",
            error = SignInError.PASSWORD_WRONG,
        )
        Themed(AppLang.EN) { SignInScreen(state, onBack = {}, actions = SignInActions()) }
    }

    @Test
    fun signin_create_en() = capture("signin_create_en") {
        val state = SignInUiState(
            providers = passwordProviders,
            step = SignInStep.PASSWORD,
            mode = SignInMode.CREATE,
            email = "ada@example.com",
            password = "made-up-pass",
        )
        Themed(AppLang.EN) { SignInScreen(state, onBack = {}, actions = SignInActions()) }
    }

    @Test
    fun signin_choose_password_en() = capture("signin_choose_password_en") {
        val state = SignInUiState(
            providers = passwordProviders,
            step = SignInStep.CHOOSE_PASSWORD,
            email = "ada@example.com",
            error = SignInError.PASSWORD_SAVE_FAILED,
        )
        Themed(AppLang.EN) { SignInScreen(state, onBack = {}, actions = SignInActions()) }
    }

    // --- Premium ---------------------------------------------------------------------

    private fun me(name: String): MeResponse =
        WireJson.json.decodeFromString(MeResponse.serializer(), Fixtures.verdicts["me"]!!.jsonObject[name].toString())

    private fun premiumHome(lang: AppLang, meName: String, evidence: EvidenceState = EvidenceState(max = 3)) =
        homeState(lang).copy(
            signedIn = true,
            entitlement = me(meName).entitlement,
            features = Features(cases = true, evidence = true),
            evidence = evidence,
        )

    @Test
    fun home_noVerdictsLeft_en() = capture("home_balance_none_en", tall = true) {
        Themed(AppLang.EN) { HomeScreen(premiumHome(AppLang.EN, "fair_use"), {}, {}, {}) }
    }

    @Test
    fun home_signedOutAddContext_en() = capture("home_signed_out_en", tall = true) {
        Themed(AppLang.EN) {
            HomeScreen(homeState(AppLang.EN).copy(features = Features(cases = true, evidence = true)), {}, {}, {})
        }
    }

    @Test
    fun home_monthlyLeft_en() = capture("home_balance_monthly_en", tall = true) {
        Themed(AppLang.EN) {
            HomeScreen(premiumHome(AppLang.EN, "subscriber").copy(features = Features()), {}, {}, {})
        }
    }

    @Test
    fun evidence_mixedStatuses_en() = evidenceShot("evidence_mixed_en", AppLang.EN)

    @Test
    fun evidence_mixedStatuses_tr() = evidenceShot("evidence_tr", AppLang.TR)

    private fun evidenceShot(name: String, lang: AppLang) = capture(name, tall = true) {
        val thumb = android.graphics.Bitmap.createBitmap(96, 160, android.graphics.Bitmap.Config.ARGB_8888).apply {
            eraseColor(android.graphics.Color.rgb(0xDD, 0xE7, 0xE0))
        }
        val items = listOf(
            EvidenceItem("ev1", 1, EvidenceStatus.OK, token = "t1", preview = "Sam: it's a hot dog, not a sandwich", thumb = thumb),
            EvidenceItem("ev2", 2, EvidenceStatus.READING),
            EvidenceItem("ev3", 3, EvidenceStatus.UNREADABLE),
        )
        Themed(lang) {
            HomeScreen(premiumHome(lang, "credits7", EvidenceState(items, max = 3)), {}, {}, {})
        }
    }

    @Test
    fun clarify_en() = clarifyShot("clarify_en", AppLang.EN)

    @Test
    fun clarify_tr() = clarifyShot("clarify_tr", AppLang.TR)

    private fun clarifyShot(name: String, lang: AppLang) = capture(name) {
        val questions = WireJson.json.decodeFromString(
            ClarifyResponse.serializer(),
            Fixtures.verdicts["clarifyResponse"]!!.jsonObject["two_questions"].toString(),
        ).questions.let { english ->
            if (lang != AppLang.TR) english else listOf(
                ClarifyQuestion("q1", "Sam'le neyin sandviç sayılacağı konusunda hiç anlaştınız mı?", listOf("Evet, anlaştık", "Hayır, hiç netleşmedi")),
                ClarifyQuestion("q2", "Mesele menüdeki ifade mi, yoksa önüne gelen yemek mi?"),
            )
        }
        Themed(lang) {
            ClarifyScreen(questions, emptyMap(), { _, _ -> }, {}, {}, {})
        }
    }

    @Test
    fun home_ar() = homeLang("home_ar", AppLang.AR)

    @Test
    fun home_hi() = homeLang("home_hi", AppLang.HI)

    @Test
    fun home_ja() = homeLang("home_ja", AppLang.JA)

    private fun homeLang(name: String, lang: AppLang) = capture(name) {
        Themed(lang) { HomeScreen(premiumHome(lang, "credits7").copy(argument = ""), {}, {}, {}) }
    }

    @Test
    fun home_welcomeBalance_en() = capture("balance_welcome_en") {
        val one = premiumHome(AppLang.EN, "credits7").let { it.copy(entitlement = it.entitlement?.copy(credits = 1)) }
        Themed(AppLang.EN) { HomeScreen(one, {}, {}, {}) }
    }

    @Test
    fun home_example_en() = capture("home_example_en") {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val example = ExampleBook(context.assets, context.getSharedPreferences("shots-examples", Context.MODE_PRIVATE)).load(AppLang.EN).first()
        Themed(AppLang.EN) {
            HomeScreen(
                homeState(AppLang.EN).copy(
                    argument = example.a,
                    otherSide = example.b,
                    suggestedName = example.aName,
                    otherName = example.bName,
                    theirsOpen = true,
                    exampleText = HomeUiState.exampleMark(example.a, example.aName, example.b, example.bName),
                ),
                {}, {}, {},
            )
        }
    }

    @Test
    fun pricing_en() = capture("pricing_en", tall = true) {
        Themed(AppLang.EN) {
            PricingScreen(PricingInfo(), Features(true, true), true, true, me("credits7").entitlement, {}, {})
        }
    }

    @Test
    fun pricing_tr() = capture("pricing_tr", tall = true) {
        Themed(AppLang.TR) {
            PricingScreen(PricingInfo(), Features(true, true), false, true, null, null, {})
        }
    }

    /** Purchases on: the store's own prices on the buttons, a pack being bought, and the arriving line. */
    private fun storeUi(notice: PurchaseController.Notice?, buying: String?) = StoreUi(
        available = true,
        offers = mapOf(
            "pack_1" to StoreOffer("pack_1", "₺44,99", 44_990_000, "TRY"),
            "pack_10" to StoreOffer("pack_10", "₺329,99", 329_990_000, "TRY"),
            "monthly" to StoreOffer("monthly", "₺649,99", 649_990_000, "TRY"),
        ),
        buying = buying,
        notice = notice,
    )

    @Test
    fun pricing_store_tr() = capture("pricing_store_tr", tall = true) {
        Themed(AppLang.TR) {
            PricingScreen(
                PricingInfo(purchasesEnabled = true), Features(true, true), true, true, me("credits7").entitlement, {}, {},
                store = storeUi(notice = PurchaseController.Notice.ARRIVING, buying = null),
            )
        }
    }

    @Test
    fun pricing_store_buying_en() = capture("pricing_store_buying_en", tall = true) {
        Themed(AppLang.EN) {
            PricingScreen(
                PricingInfo(purchasesEnabled = true), Features(true, true), true, true, me("credits7").entitlement, {}, {},
                store = storeUi(notice = null, buying = "pack_10"),
            )
        }
    }

    @Test
    fun judging_premium_en() = capture("judging_premium_en") {
        Themed(AppLang.EN) {
            JudgingScreen(done = false, result = null, startedAt = System.currentTimeMillis() - 8_000, reducedMotion = true, onFinished = {}, onCancel = {})
        }
    }

    private fun premiumOutcome(): VerdictOutcome =
        WireJson.decodeVerdictResponse(Fixtures.verdicts["premiumVerdictResponse"]!!.jsonObject["response"].toString())

    private fun caseOutcome(view: String): VerdictOutcome {
        val v = Fixtures.verdicts["cases"]!!.jsonObject["views"]!!.jsonObject[view]!!.jsonObject
        val last = v["verdicts"]!!.jsonArray.last().jsonObject
        return VerdictOutcome(last["id"]!!.jsonPrimitive.content, WireJson.decodeResult(last["result"]!!), Fixtures.nameMap(v["names"]!!))
    }

    private fun shotVerdict(name: String, outcome: VerdictOutcome, lang: AppLang) = capture(name, tall = true) {
        Themed(lang) {
            Column(Modifier.fillMaxSize()) {
                TopBar(onBack = {}, backText = UiTestSupport.s(lang).appVerdictBack)
                SampleVerdict(outcome, lang, Modifier.padding(horizontal = 16.dp, vertical = 12.dp))
            }
        }
    }

    @Test
    fun verdict_premiumFactCheck_en() = shotVerdict("verdict_premium_en", premiumOutcome(), AppLang.EN)

    @Test
    fun verdict_premiumFactCheck_tr() = shotVerdict("verdict_premium_tr", premiumOutcome(), AppLang.TR)

    @Test
    fun verdict_twoSided_en() = shotVerdict("verdict_two_sided_en", caseOutcome("judged"), AppLang.EN)

    @Test
    fun verdict_appealOutcome_en() = shotVerdict("verdict_appeal_overturned_en", caseOutcome("appeal_overturned"), AppLang.EN)

    /** The writer's ruling with "Add context & appeal" next to Share, and the sheet it opens (drawn in place). */
    private fun shotAddContext(name: String, area: com.okjudge.judge.core.cases.AppealArea, text: String = "") = capture(name, tall = true) {
        val outcome = sample("win_a_self")
        val en = UiTestSupport.s(AppLang.EN)
        Themed(AppLang.EN) {
            Column(Modifier.fillMaxSize()) {
                TopBar(onBack = {})
                com.okjudge.judge.ui.verdict.RulingSummary(
                    view = sampleView(outcome, AppLang.EN).personalized(outcome.nameMap, AppLang.EN),
                    parties = com.okjudge.judge.core.display.PartyNames.partyNames(outcome.nameMap, AppLang.EN, en),
                    actions = com.okjudge.judge.ui.verdict.CardActions(onShare = {}, onCopy = {}, copied = false, onAddContext = {}),
                    onDetails = {},
                    reducedMotion = true,
                    modifier = Modifier.padding(start = 16.dp, end = 16.dp, top = 4.dp, bottom = 24.dp),
                )
                Box(Modifier.background(Palette.paper)) {
                    com.okjudge.judge.ui.cases.AppealPanel(
                        area = area,
                        draft = com.okjudge.judge.ui.cases.AppealDraft(text = text),
                        evidenceOn = true,
                        cost = en.appAppealCost("2"),
                        actions = com.okjudge.judge.ui.cases.AppealFormActions(),
                        onClose = {},
                    )
                }
            }
        }
    }

    @Test
    fun verdict_addContext_en() = shotAddContext(
        "verdict_add_context_en",
        com.okjudge.judge.core.cases.AppealArea.Form(null),
        "Sam paid me back the next week, so the money part is settled.",
    )

    @Test
    fun verdict_addContext_tr_narrowPhone() {
        RuntimeEnvironment.setQualifiers("+w360dp")
        val outcome = sample("win_a_self")
        val tr = UiTestSupport.s(AppLang.TR)
        capture("verdict_add_context_tr_360") {
            Themed(AppLang.TR) {
                com.okjudge.judge.ui.verdict.RulingSummary(
                    view = sampleView(outcome, AppLang.TR).personalized(outcome.nameMap, AppLang.EN),
                    parties = com.okjudge.judge.core.display.PartyNames.partyNames(outcome.nameMap, AppLang.EN, tr),
                    actions = com.okjudge.judge.ui.verdict.CardActions(onShare = {}, onCopy = {}, copied = false, onAddContext = {}),
                    onDetails = {},
                    reducedMotion = true,
                    modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp),
                )
            }
        }
        val layouts = mutableListOf<TextLayoutResult>()
        val label = compose.onNodeWithText(tr.appAppealTitle, useUnmergedTree = true).fetchSemanticsNode()
        label.config[SemanticsActions.GetTextLayoutResult].action!!(layouts)
        val button = compose.onNodeWithTag(com.okjudge.judge.ui.verdict.VerdictTags.ADD_CONTEXT).fetchSemanticsNode().boundsInRoot
        assertEquals(1, layouts.single().lineCount)
        assertTrue("the label fits inside its button", label.boundsInRoot.left >= button.left && label.boundsInRoot.right <= button.right)
    }

    // hasVisualOverflow reads true here even for a label that fits, so the text's own width is compared to the room it got.
    private fun shotShareRow(name: String, lang: AppLang, width: Int) {
        RuntimeEnvironment.setQualifiers("+w${width}dp-h568dp")
        val outcome = sample("win_b_named")
        val strings = UiTestSupport.s(lang)
        capture(name) {
            Themed(lang) {
                com.okjudge.judge.ui.verdict.RulingSummary(
                    view = sampleView(outcome, lang),
                    parties = com.okjudge.judge.core.display.PartyNames.partyNames(outcome.nameMap, lang, strings),
                    actions = com.okjudge.judge.ui.verdict.CardActions(onShare = {}, onCopy = {}, copied = false),
                    onDetails = {},
                    reducedMotion = true,
                    modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp),
                )
            }
        }
        val layouts = mutableListOf<TextLayoutResult>()
        compose.onNodeWithText(strings.share, useUnmergedTree = true).fetchSemanticsNode()
            .config[SemanticsActions.GetTextLayoutResult].action!!(layouts)
        val layout = layouts.single()
        assertTrue("$lang share label is cut", layout.multiParagraph.maxIntrinsicWidth <= layout.size.width)
    }

    @Test
    fun verdict_share_tr_320() = shotShareRow("verdict_share_tr_320", AppLang.TR, 320)

    @Test
    fun verdict_share_el_360() = shotShareRow("verdict_share_el_360", AppLang.EL, 360)

    @Test
    fun verdict_addContext_locked_en() =
        shotAddContext("verdict_add_context_locked_en", com.okjudge.judge.core.cases.AppealArea.Blocked("premium_required"))


    // --- Two-sided cases ---------------------------------------------------------------

    private fun caseState(name: String): com.okjudge.judge.ui.cases.CaseUiState {
        val v = WireJson.json.decodeFromString(
            com.okjudge.judge.core.model.CaseView.serializer(),
            Fixtures.verdicts["cases"]!!.jsonObject["views"]!!.jsonObject[name].toString(),
        )
        return com.okjudge.judge.ui.cases.CaseViewModel.preview(v)
    }

    private fun shotCase(file: String, name: String, lang: AppLang = AppLang.EN, tall: Boolean = false) = capture(file, tall = tall) {
        Themed(lang) {
            com.okjudge.judge.ui.cases.CaseScreen(
                caseState(name), evidenceOn = true, reducedMotion = true,
                actions = com.okjudge.judge.ui.cases.CaseActions(
                    onBack = {}, onSendToFriend = {}, onShareVerdict = { _, _ -> }, onCopyVerdict = {}, onReportVerdict = {},
                ),
            )
        }
    }

    @Test
    fun case_awaiting_en() = shotCase("case_awaiting_en", "waiting_for_respondent")

    @Test
    fun case_judging_en() = shotCase("case_judging_en", "judging", tall = false)

    @Test
    fun case_judged_en() = shotCase("case_judged_en", "judged")

    @Test
    fun case_awaiting_tr() = shotCase("case_awaiting_tr", "waiting_for_respondent", AppLang.TR)

    @Test
    fun case_judging_tr() = shotCase("case_judging_tr", "judging", AppLang.TR)

    @Test
    fun case_failed_tr() = shotCase("case_failed_tr", "failed", AppLang.TR)

    @Test
    fun case_expired_tr() = shotCase("case_expired_tr", "expired", AppLang.TR)

    @Test
    fun case_removed_tr() = shotCase("case_removed_tr", "removed", AppLang.TR)

    @Test
    fun case_failed_en() = shotCase("case_failed_en", "failed")

    @Test
    fun case_expired_en() = shotCase("case_expired_en", "expired")

    @Test
    fun case_removed_en() = shotCase("case_removed_en", "removed")

    @Test
    fun case_judged_tr() = shotCase("case_judged_tr", "judged_tr", AppLang.TR)

    private fun shotWrite(file: String, fixture: String, lang: AppLang = AppLang.EN) =
        capture(file) {
            val state = caseState(fixture)
            Themed(lang) {
                com.okjudge.judge.ui.cases.CaseScreen(state, evidenceOn = true, actions = com.okjudge.judge.ui.cases.CaseActions(onBack = {}), reducedMotion = true)
            }
        }

    @Test
    fun case_write_en() = shotWrite("case_write_en", "waiting_to_write")

    @Test
    fun case_write_answered_en() = shotWrite("case_write_answered_en", "waiting_to_write_answered")

    @Test
    fun case_write_tr() = shotWrite("case_write_tr", "waiting_to_write", AppLang.TR)

    @Test
    fun case_write_answered_tr() = shotWrite("case_write_answered_tr", "waiting_to_write_answered", AppLang.TR)

    @Test
    fun case_oneSided_en() = shotCase("case_one-sided_en", "judged_one_sided")

    @Test
    fun case_oneSided_tr() = shotCase("case_one-sided_tr", "judged_one_sided", AppLang.TR)

    @Test
    fun case_appeal_en() = shotCase("case_appeal_en", "appeal_overturned")

    @Test
    fun case_appeal_tr() = shotCase("case_appeal_tr", "appeal_overturned", AppLang.TR)

    @Test
    fun case_write_respondentWaiting_en() = shotWrite(
        "case_write_respondent_waiting_en",
        "respondent_waiting_for_owner",
    )

    @Test
    fun home_linkFirst_en() = capture("home_link_first_en", tall = true) {
        Themed(AppLang.EN) { HomeScreen(premiumHome(AppLang.EN, "credits7").copy(argument = ""), {}, {}, {}) }
    }

    @Test
    fun case_awaiting_named_en() = capture("case_awaiting_named_en", tall = true) {
        Themed(AppLang.EN) {
            com.okjudge.judge.ui.cases.CaseScreen(
                caseState("waiting_for_respondent"),
                evidenceOn = true,
                actions = com.okjudge.judge.ui.cases.CaseActions(onBack = {}),
                reducedMotion = true,
                otherName = "Sam",
            )
        }
    }

    /** The day after the history fixture's newest row, as on iOS, so the invite still reads as open. */
    private val listNow = Instant.parse("2026-10-21T08:00:00Z").toEpochMilli()

    /**
     * The menu's lists from the viewer's side: waiting for them, judges thinking, ready either way,
     * a case you answered, removed by the other side, and a verdict kept only on this phone.
     */
    @Test
    fun menu_open_cases_en() = capture("menu_open_cases_en") { OpenMenu(dark = false, cases = true) }

    @Test
    fun menu_open_cases_en_dark() = capture("menu_open_cases_en_dark") { OpenMenu(dark = true, cases = true) }

    @Test
    fun case_judged_respondent_en() = capture("case_judged_respondent_en", tall = true) {
        val view = caseState("judged").view!!.copy(role = "respondent", yourParty = "b")
        Themed(AppLang.EN) {
            com.okjudge.judge.ui.cases.CaseScreen(
                com.okjudge.judge.ui.cases.CaseViewModel.preview(view),
                evidenceOn = true,
                actions = com.okjudge.judge.ui.cases.CaseActions(onBack = {}),
                reducedMotion = true,
            )
        }
    }

    @Test
    fun home_twoSides_en() = capture("home_two_sides_en") {
        Themed(AppLang.EN) {
            HomeScreen(
                premiumHome(AppLang.EN, "credits7").copy(
                    argument = "A hot dog is its own thing. Nobody orders a sandwich and expects one, and no menu lists it under sandwiches.",
                    otherSide = "It's a filling inside sliced bread. That's a sandwich, end of story.",
                    suggestedName = "Alex",
                    otherName = "Sam",
                    theirsOpen = true,
                ),
                {}, {}, {},
            )
        }
    }

    @Test
    fun home_modeBoth_en() = capture("mode_both_en") {
        Themed(AppLang.EN) {
            Column(Modifier.fillMaxSize()) {
                PageBar(null, {}, {}, FocusRequester())
                HomeScreen(premiumHome(AppLang.EN, "credits7").copy(argument = UiTestSupport.s(AppLang.EN).exampleHotdogText), {}, {}, {})
            }
        }
    }

    @Test
    fun home_modeBoth_tr() = capture("mode_both_tr") {
        Themed(AppLang.TR) {
            Column(Modifier.fillMaxSize()) {
                PageBar(null, {}, {}, FocusRequester())
                HomeScreen(premiumHome(AppLang.TR, "credits7").copy(argument = UiTestSupport.s(AppLang.TR).exampleHotdogText), {}, {}, {})
            }
        }
    }

    @Test
    fun home_withBar_en() = capture("home_bar_en") {
        Themed(AppLang.EN) {
            Column(Modifier.fillMaxSize()) {
                PageBar(null, {}, {}, FocusRequester())
                HomeScreen(HomeUiState(), {}, {}, {})
            }
        }
    }

    @Test
    fun home_withBar_en_dark() = capture("home_bar_en_dark") {
        Themed(AppLang.EN, dark = true) {
            Column(Modifier.fillMaxSize()) {
                PageBar(UiTestSupport.s(AppLang.EN).navVerdicts, {}, {}, FocusRequester())
                HomeScreen(HomeUiState(), {}, {}, {})
            }
        }
    }

    @Test
    fun home_tablet_en() = capture("home_tablet_en", tablet = true) {
        Themed(AppLang.EN) {
            Column(Modifier.fillMaxSize()) {
                PageBar(null, {}, {}, FocusRequester())
                HomeScreen(HomeUiState(), {}, {}, {})
            }
        }
    }

    @Test
    fun judging_tablet_en() = capture("judging_tablet_en", tablet = true) {
        Themed(AppLang.EN) {
            JudgingScreen(done = false, result = null, startedAt = System.currentTimeMillis() - 4_000, reducedMotion = true, onFinished = {}, onCancel = {})
        }
    }

    @Test
    fun home_withBar_gamifyOff_en() = capture("home_bar_gamify_off_en") {
        Themed(AppLang.EN) {
            CompositionLocalProvider(LocalGamify provides false) {
                Column(Modifier.fillMaxSize()) {
                    PageBar(null, {}, {}, FocusRequester(), gamify = false)
                    HomeScreen(HomeUiState(), {}, {}, {})
                }
            }
        }
    }

    @Test
    fun home_withBar_gamifyOff_typed_en() = capture("home_bar_gamify_off_typed_en") {
        Themed(AppLang.EN) {
            CompositionLocalProvider(LocalGamify provides false) {
                Column(Modifier.fillMaxSize()) {
                    PageBar(null, {}, {}, FocusRequester(), gamify = false)
                    HomeScreen(HomeUiState(argument = "He keeps eating my lunch from the shared fridge."), {}, {}, {})
                }
            }
        }
    }

    private fun narrowBar(name: String, lang: AppLang, width: Int) {
        RuntimeEnvironment.setQualifiers("+w${width}dp-h200dp")
        capture(name) { NarrowBar(lang) }
    }

    @Composable
    private fun NarrowBar(lang: AppLang) {
        Themed(lang) {
            PageBar(
                UiTestSupport.s(lang).appTabSettings, {}, {}, FocusRequester(),
            )
        }
    }

    @Test
    fun bar_de_320() = narrowBar("bar_de_320", AppLang.DE, 320)

    @Test
    fun bar_de_360() = narrowBar("bar_de_360", AppLang.DE, 360)

    @Test
    fun bar_ar_320() = narrowBar("bar_ar_320", AppLang.AR, 320)

    @Test
    fun bar_ar_360() = narrowBar("bar_ar_360", AppLang.AR, 360)

    @Test
    fun menu_open_en() = capture("menu_open_en") { OpenMenu(dark = false) }

    @Test
    fun menu_open_tr() = capture("menu_tr") { OpenMenu(dark = false, lang = AppLang.TR) }

    @Test
    fun menu_open_signedIn_en() = capture("menu_open_signed_in_en") { OpenMenu(dark = false, user = Viewer("u1", "sam@example.com", "Sam")) }

    @Test
    fun home_smallPhone_twoSides_en() {
        RuntimeEnvironment.setQualifiers("+w320dp-h568dp")
        capture("home_small_two_sides_en") {
            Themed(AppLang.EN) {
                Column(Modifier.fillMaxSize()) {
                    PageBar(null, {}, {}, FocusRequester())
                    HomeScreen(HomeUiState(argument = "A hot dog is its own thing, and no menu lists it under sandwiches.", otherSide = "It is a filling inside sliced bread.", otherName = "Sam", theirsOpen = true), {}, {}, {})
                }
            }
        }
    }

    @Test
    fun menu_open_en_dark() = capture("menu_open_en_dark") { OpenMenu(dark = true) }

    @Composable
    private fun OpenMenu(dark: Boolean, user: Viewer? = null, cases: Boolean = false, lang: AppLang = AppLang.EN) {
        val s = UiTestSupport.s(lang)
        val page = historyPage()
        val entries = if (cases) {
            mergeHistory(page.items, listOf(savedSample("win_b_named", 1_760_700_000_000L)), user = "u1")
        } else {
            phoneRows("win_a_self", "win_b_named", "lean_tie")
        }
        Themed(lang, dark = dark) {
            ModalNavigationDrawer(
                drawerContent = {
                    MenuPanel(
                        Tab.NEW, entries, false, FocusRequester(), {}, {}, {},
                        account = AccountActions(user != null, user, {}, {}, {}),
                        paging = HistoryPaging(next = page.next.takeIf { cases }, loadedAt = 1L),
                        now = listNow,
                    )
                },
                drawerState = rememberDrawerState(DrawerValue.Open),
                scrimColor = menuScrim,
            ) {
                Column(Modifier.fillMaxSize()) {
                    PageBar(null, {}, {}, FocusRequester())
                }
            }
        }
    }
}
