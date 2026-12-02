package com.okjudge.judge.ui

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.focusable
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertContentDescriptionEquals
import androidx.compose.ui.test.assertHeightIsEqualTo
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.assertIsNotFocused
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.click
import androidx.compose.ui.geometry.Offset
import org.robolectric.RuntimeEnvironment
import com.okjudge.judge.ui.history.HistoryLabels
import com.okjudge.judge.ui.history.HistoryLabels.Tone
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.assertWidthIsEqualTo
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onLast
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.swipeRight
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import com.okjudge.judge.Fixtures
import com.okjudge.judge.ui.signin.SignInUiState
import com.okjudge.judge.ui.signin.SignInStep
import com.okjudge.judge.ui.signin.SignInTags
import com.okjudge.judge.ui.signin.SignInScreen
import com.okjudge.judge.ui.signin.SignInMode
import com.okjudge.judge.ui.signin.SignInActions
import com.okjudge.judge.ui.signin.SignInBusy
import com.okjudge.judge.core.model.SignInProviders
import com.okjudge.judge.core.model.ServerConfig
import com.okjudge.judge.core.model.Entitlement
import com.okjudge.judge.core.model.MeResponse
import com.okjudge.judge.core.model.SubscriptionView
import com.okjudge.judge.core.auth.SignInError
import com.okjudge.judge.core.auth.SignInMethod
import com.okjudge.judge.core.auth.Account
import com.okjudge.judge.core.auth.DeleteProblem
import com.okjudge.judge.ui.settings.DeleteAccountForm
import com.okjudge.judge.ui.settings.DeleteTags
import com.okjudge.judge.ui.settings.DeleteUi
import com.okjudge.judge.i18n.LangPref
import com.okjudge.judge.core.display.CantJudge
import com.okjudge.judge.core.display.ContentLang
import com.okjudge.judge.core.display.PartyNames
import com.okjudge.judge.core.display.UiError
import com.okjudge.judge.core.display.VerdictDisplay
import com.okjudge.judge.core.model.FactCheck
import com.okjudge.judge.core.model.FactClaim
import com.okjudge.judge.core.model.FactSource
import com.okjudge.judge.core.model.Features
import com.okjudge.judge.core.model.VerdictOutcome
import com.okjudge.judge.core.model.Viewer
import com.okjudge.judge.core.session.VerdictFlow
import com.okjudge.judge.i18n.AppLang
import com.okjudge.judge.str
import com.okjudge.judge.ui.components.LocalGamify
import com.okjudge.judge.ui.history.HistoryEntry
import com.okjudge.judge.core.data.Appearance
import com.okjudge.judge.ui.home.HomeScreen
import com.okjudge.judge.ui.home.HomeTags
import com.okjudge.judge.ui.premium.EvidenceTags
import com.okjudge.judge.ui.home.HomeUiState
import com.okjudge.judge.ui.judging.JudgingScreen
import com.okjudge.judge.ui.judging.JudgingTags
import com.okjudge.judge.ui.judging.SideCardTags
import com.okjudge.judge.ui.settings.AccountScreen
import com.okjudge.judge.ui.settings.SettingsScreen
import com.okjudge.judge.ui.settings.SettingsTags
import com.okjudge.judge.ui.verdict.CantJudgeTags
import com.okjudge.judge.ui.verdict.CardActions
import com.okjudge.judge.ui.verdict.RulingSummary
import com.okjudge.judge.ui.verdict.TranslationStatus
import com.okjudge.judge.ui.verdict.TranslationView
import com.okjudge.judge.ui.verdict.VerdictTags
import java.util.Locale
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36], qualifiers = "w400dp-h2400dp-xhdpi")
class ScreensTest {
    @get:Rule
    val compose = createComposeRule()

    private fun home(
        lang: AppLang,
        initial: HomeUiState = HomeUiState(),
        onSendLink: () -> Unit = {},
        onAddContextSignIn: () -> Unit = {},
        onSubmit: () -> Unit = {},
    ) {
        compose.setContent {
            Themed(lang) {
                var state by remember { mutableStateOf(initial) }
                HomeScreen(
                    state = state,
                    onArgumentChange = { state = state.copy(argument = it) },
                    onSubmit = onSubmit,
                    onDismissError = { state = state.copy(error = null) },
                    onOtherSideChange = { state = state.copy(otherSide = it) },
                    onOtherName = { state = state.copy(otherName = it) },
                    onDisplayName = { state = state.copy(typedName = it) },
                    onSendLink = onSendLink,
                    onAddContextSignIn = onAddContextSignIn,
                    onAddTheirSide = { state = state.copy(theirsOpen = true) },
                    onRemoveTheirSide = { state = state.copy(theirsOpen = false, otherSide = "", otherName = "") },
                    onClear = { state = HomeUiState() },
                    onExample = { state = state.copy(argument = "Example", exampleText = HomeUiState.exampleMark("Example", "", "", ""), theirsOpen = true) },
                )
            }
        }
    }

    @Test
    fun home_disabledUntil20Chars_andCountsWhatIsSent() {
        var sent = 0
        home(AppLang.EN, onSubmit = { sent++ })
        val en = UiTestSupport.s(AppLang.EN)
        compose.onNodeWithTag(HomeTags.COUNTER).assertTextEquals("0 / 6,000")
        compose.onNodeWithTag(HomeTags.SUBMIT).performClick()
        compose.onNodeWithTag(HomeTags.INPUT).performTextInput("nineteen characters")
        compose.onNodeWithTag(HomeTags.SUBMIT).performClick()
        assertEquals("too short: nothing is sent", 0, sent)
        compose.onNodeWithTag(HomeTags.INPUT).performTextInput("!")
        compose.onNodeWithTag(HomeTags.SUBMIT).performClick()
        assertEquals(1, sent)
        compose.onNodeWithTag(HomeTags.COUNTER).assertTextEquals("20 / 6,000")
        compose.onNodeWithTag(HomeTags.ADD_THEIRS).performClick()
        compose.onNodeWithTag(HomeTags.NAME).performTextInput("Alex")
        compose.onNodeWithTag(HomeTags.OTHER).performClick()
        compose.onNodeWithTag(HomeTags.OTHER).performTextInput("It is a sandwich.")
        val joined = HomeUiState.joined("nineteen characters!", "It is a sandwich.", "Alex", "", en)
        assertEquals("Alex says: nineteen characters!\n\nTheir side: It is a sandwich.", joined)
        compose.onNodeWithTag(HomeTags.COUNTER).assertTextEquals("${joined.length} / 6,000")
    }

    @Test
    fun home_bothSidesTogetherCanGoOverTheLimit() {
        val half = "x".repeat(3000)
        var submitted = 0
        home(AppLang.EN, HomeUiState(argument = half, otherSide = half, theirsOpen = true), onSubmit = { submitted++ })
        compose.onNodeWithTag(HomeTags.SUBMIT).performClick()
        assertEquals(0, submitted)
        val sent = HomeUiState.joined(half, half, "", "", UiTestSupport.s(AppLang.EN)).length
        assertTrue(sent > 6000)
        compose.onNodeWithTag(HomeTags.COUNTER).assertTextEquals("${"%,d".format(sent)} / 6,000")
    }

    @Test
    fun home_sideLabels_areOnlyForScreenReaders() {
        home(AppLang.TR, HomeUiState(theirsOpen = true))
        compose.onNodeWithText("SENİN TARAFIN").assertDoesNotExist()
        compose.onNodeWithContentDescription(UiTestSupport.s(AppLang.TR).appHomeYourSide).assertExists()
    }

    @Test
    fun home_tr_exampleLabelOnABlankForm() {
        home(AppLang.TR)
        compose.onNodeWithText(UiTestSupport.s(AppLang.TR).appHomeExample).assertExists()
    }

    @Test
    fun home_sendLink_isOpenFromTheStart_butNotForAShortSide_andGoesWithTheFirstCard() {
        var sent = 0
        home(AppLang.EN, HomeUiState(signedIn = true, features = Features(cases = true)), onSendLink = { sent++ })
        compose.onNodeWithTag(HomeTags.SEND_LINK).assertIsEnabled()
        compose.onNodeWithTag(HomeTags.INPUT).performTextInput("Too short")
        compose.onNodeWithTag(HomeTags.SEND_LINK).assertIsNotEnabled()
        compose.onNodeWithTag(HomeTags.INPUT).performTextInput(" for a link but not for long")
        compose.onNodeWithTag(HomeTags.SEND_LINK).assertIsEnabled().performClick()
        assertEquals(1, sent)
        compose.onNodeWithTag(HomeTags.ADD_THEIRS).performClick()
        compose.onNodeWithTag(HomeTags.SEND_LINK).assertDoesNotExist()
    }

    @Test
    fun home_sendLink_isThereSignedOut() {
        home(AppLang.EN, HomeUiState(features = Features(cases = true)))
        compose.onNodeWithTag(HomeTags.SEND_LINK).assertIsEnabled()
        compose.onNodeWithTag(HomeTags.ADD_THEIRS).assertExists()
    }

    @Test
    fun home_addContext_signedOutAsksForSignIn_andKeepsTheDraft() {
        var signIn = 0
        home(AppLang.EN, HomeUiState(features = Features(evidence = true)), onAddContextSignIn = { signIn++ })
        compose.onNodeWithTag(HomeTags.INPUT).performTextInput("What I wrote before signing in")
        compose.onNodeWithTag(EvidenceTags.ADD).assertExists().performClick()
        assertEquals(1, signIn)
        compose.onNodeWithTag(HomeTags.INPUT).assertTextContains("What I wrote before signing in")
    }

    @Test
    fun home_oneBoxUntilTheirSideIsAdded_andTheCloseButtonRemovesIt() {
        val en = UiTestSupport.s(AppLang.EN)
        home(AppLang.EN)
        compose.onNodeWithTag(HomeTags.OTHER).assertDoesNotExist()
        compose.onNodeWithTag(HomeTags.NAME).assertDoesNotExist()
        compose.onNodeWithTag(HomeTags.ADD_THEIRS).performClick()
        compose.onNodeWithTag(HomeTags.ADD_THEIRS).assertDoesNotExist()
        compose.onNodeWithTag(HomeTags.NAME).assertExists()
        compose.onNodeWithTag(HomeTags.OTHER).performClick()
        compose.onNodeWithTag(HomeTags.OTHER).performTextInput("I did them on Sunday.")
        compose.onNodeWithTag(HomeTags.CLOSE).performClick()
        compose.waitUntil(2_000) { compose.onAllNodesWithTag(HomeTags.LIFTED).fetchSemanticsNodes().isEmpty() }
        compose.onNodeWithContentDescription(en.appHomeRemoveTheirSide).performClick()
        compose.onNodeWithTag(HomeTags.OTHER).assertDoesNotExist()
        compose.onNodeWithTag(HomeTags.ADD_THEIRS).assertExists()
        compose.onNodeWithTag(HomeTags.COUNTER).assertTextEquals("0 / 6,000")
    }

    @Test
    fun home_addTheirSide_leavesTheFocusAlone() {
        home(AppLang.EN)
        compose.onNodeWithTag(HomeTags.ADD_THEIRS).performClick()
        compose.onNodeWithTag(HomeTags.OTHER).assertIsNotFocused()
    }

    @Test
    @Config(qualifiers = "w320dp-h2400dp-xhdpi")
    fun home_sendButtonKeepsItsSize_withLongLabelsAndBigText() {
        compose.setContent {
            val density = LocalDensity.current
            CompositionLocalProvider(LocalDensity provides Density(density.density, fontScale = 2f)) {
                Themed(AppLang.DE) {
                    HomeScreen(HomeUiState(argument = "x".repeat(199)), onArgumentChange = {}, onSubmit = {}, onDismissError = {})
                }
            }
        }
        compose.onNodeWithTag(HomeTags.SUBMIT).assertWidthIsEqualTo(44.dp).assertHeightIsEqualTo(44.dp)
    }

    @Test
    fun home_clear_hiddenWhileBlank_clearsTheForm() {
        home(AppLang.EN)
        compose.onNodeWithTag(HomeTags.CLEAR).assertDoesNotExist()
        compose.onNodeWithTag(HomeTags.INPUT).performTextInput("My roommate never does the dishes")
        compose.onNodeWithTag(HomeTags.CLEAR).performClick()
        compose.onNodeWithTag(HomeTags.COUNTER).assertTextEquals("0 / 6,000")
        compose.onNodeWithTag(HomeTags.CLEAR).assertDoesNotExist()
    }

    @Test
    fun home_exampleIsOfferedOnlyOverAnEmptyFormOrAnExample() {
        home(AppLang.EN)
        compose.onNodeWithTag(HomeTags.EXAMPLE).assertExists().performClick()
        compose.onNodeWithTag(HomeTags.EXAMPLE).assertExists()
        compose.onNodeWithTag(HomeTags.INPUT).performClick()
        compose.onNodeWithTag(HomeTags.INPUT).performTextInput(" and more")
        compose.onNodeWithTag(HomeTags.CLOSE).performClick()
        compose.waitUntil(2_000) { compose.onAllNodesWithTag(HomeTags.LIFTED).fetchSemanticsNodes().isEmpty() }
        compose.onNodeWithTag(HomeTags.EXAMPLE).assertDoesNotExist()
    }

    @Test
    fun home_actionsAreDisabledWhileARequestIsOnItsWay() {
        home(AppLang.EN, HomeUiState(argument = "My roommate never does the dishes", creating = true))
        compose.onNodeWithTag(HomeTags.CLEAR).assertIsNotEnabled()
        compose.onNodeWithTag(HomeTags.ADD_THEIRS).assertIsNotEnabled()
    }

    @Test
    fun home_sendLinkNeedsCases() {
        home(AppLang.EN)
        compose.onNodeWithTag(HomeTags.SEND_LINK).assertDoesNotExist()
    }

    @Test
    fun home_showsLocalizedErrors() {
        home(AppLang.TR, HomeUiState(error = UiError.Api("rate_limited", 429, retryAfterSec = 420.0)))
        compose.onNodeWithText("Ağır ol, burası mahkeme! Şimdilik sınıra geldin. 7 dakika sonra tekrar dene.").assertExists()
    }

    @Test
    fun verdictCard_rendersEverySample_withRestoredLabels() {
        // The fixtures carry English and Turkish verdicts and translations.
        for (lang in listOf(AppLang.EN, AppLang.TR)) {
            for (name in Fixtures.sampleNames) {
                val outcome = sample(name)
                compose.setContentOnce { Themed(lang) { SampleVerdict(outcome, lang, modifier = Modifier.verticalScroll(rememberScrollState()).padding(16.dp)) } }
                val s = UiTestSupport.s(lang)
                val r = outcome.result.result
                if (r.refused) {
                    // No ruling: the card takes the place of the verdict; an older refusal without a reason keeps its old card.
                    if (CantJudge.of(r) != null) compose.onNodeWithTag(CantJudgeTags.CARD).assertExists()
                    resetContent()
                    continue
                }
                val parties = PartyNames.partyNames(outcome.nameMap, ContentLang.verdictLang(r), s)
                compose.onNodeWithText(VerdictDisplay.verdictLabel(r, parties, s).uppercase(lang.locale)).assertExists()
                // The fixture translation stands in for the original in the other language,
                // with real names restored as the web shows them.
                if (!r.refused) compose.onNodeWithText(personalizedCrux(name, outcome, lang)).assertExists()
                VerdictDisplay.confidenceLabel(r, s)?.let { compose.onNodeWithText(it).assertExists() }
                if (outcome.nameMap.isNotEmpty()) {
                    // The labels never fall back to "Party A/B" when a name map exists.
                    compose.onNodeWithText(s.partyA).assertDoesNotExist()
                    compose.onNodeWithText(s.partyB).assertDoesNotExist()
                }
                resetContent()
            }
        }
    }

    @Test
    fun verdictCard_confidenceIsTheJudgesAgreement_notTheStoredScore() {
        val en = UiTestSupport.s(AppLang.EN)
        val outcome = sample("win_b_named")
        val r = outcome.result.result.copy(confidence = 2, runs = listOf("side_b", "side_b", "side_a", "side_b", "side_b"), verdict = "side_b")
        compose.setContent {
            Themed(AppLang.EN) {
                RulingSummary(
                    view = TranslationView(r, TranslationStatus.ORIGINAL, AppLang.EN),
                    parties = PartyNames.partyNames(outcome.nameMap, AppLang.EN, en),
                    actions = CardActions(onShare = {}, onCopy = {}, copied = false),
                    onDetails = {},
                    reducedMotion = true,
                    modifier = Modifier.verticalScroll(rememberScrollState()),
                )
            }
        }
        compose.onNodeWithText("Confidence 4 of 5").assertExists()
        compose.onNodeWithText("Confidence 2 of 5").assertDoesNotExist()
        compose.onNodeWithText("2/5", substring = true).assertDoesNotExist()
    }

    @Test
    fun verdictCard_addContext_onlyWhenOffered() {
        val en = UiTestSupport.s(AppLang.EN)
        val outcome = sample("win_b_named")
        var offered by mutableStateOf(false)
        var taps = 0
        compose.setContent {
            Themed(AppLang.EN) {
                RulingSummary(
                    view = TranslationView(outcome.result.result, TranslationStatus.ORIGINAL, AppLang.EN),
                    parties = PartyNames.partyNames(outcome.nameMap, AppLang.EN, en),
                    actions = CardActions(onShare = {}, onCopy = {}, copied = false, onAddContext = if (offered) ({ taps++ }) else null),
                    onDetails = {},
                    reducedMotion = true,
                    modifier = Modifier.verticalScroll(rememberScrollState()),
                )
            }
        }
        compose.onNodeWithTag(VerdictTags.ADD_CONTEXT).assertDoesNotExist()
        compose.onNodeWithText(en.copyLink).assertExists()
        offered = true
        compose.onNodeWithTag(VerdictTags.ADD_CONTEXT).assertTextEquals(en.appAppealTitle).performClick()
        assertEquals(1, taps)
        compose.onNodeWithText(en.copyLink).assertDoesNotExist()
    }

    @Test
    fun verdictCard_shareSitsAtTheTopRight_andAppealIsFullWidthBelow() {
        val en = UiTestSupport.s(AppLang.EN)
        val outcome = sample("win_b_named")
        compose.setContent {
            Themed(AppLang.EN) {
                RulingSummary(
                    view = TranslationView(outcome.result.result, TranslationStatus.ORIGINAL, AppLang.EN),
                    parties = PartyNames.partyNames(outcome.nameMap, AppLang.EN, en),
                    actions = CardActions(onShare = {}, onCopy = {}, copied = false, onAddContext = {}),
                    onDetails = {},
                    reducedMotion = true,
                    modifier = Modifier.verticalScroll(rememberScrollState()),
                )
            }
        }
        val ruling = compose.onNodeWithTag(VerdictTags.RULING).fetchSemanticsNode().boundsInRoot
        val share = compose.onNodeWithText(en.share).fetchSemanticsNode().boundsInRoot
        val appeal = compose.onNodeWithTag(VerdictTags.ADD_CONTEXT).fetchSemanticsNode().boundsInRoot
        assertTrue(share.bottom <= ruling.top)
        assertTrue(share.right > ruling.right - 40f)
        assertEquals(ruling.left, appeal.left, 1f)
        assertEquals(ruling.right, appeal.right, 1f)
        assertTrue(appeal.top >= ruling.bottom)
        // The writer copies from the share sheet.
        compose.onNodeWithText(en.copyLink).assertDoesNotExist()
    }

    @Test
    fun home_twoSidesKeepTheCourtOnASmallPhone() {
        RuntimeEnvironment.setQualifiers("+w320dp-h568dp")
        home(AppLang.EN, HomeUiState(argument = "x".repeat(300), otherSide = "y".repeat(300), theirsOpen = true))
        compose.onNodeWithTag(HomeTags.COURT).assertExists().assertHeightIsAtLeast(110.dp - 16.dp)
        compose.onNodeWithTag(HomeTags.COURT).assertIsDisplayed()
    }

    @Test
    fun home_scaleReplacesTheCourtWithGamifyOff() {
        compose.setContent {
            Themed(AppLang.EN) {
                CompositionLocalProvider(LocalGamify provides false) {
                    HomeScreen(HomeUiState(theirsOpen = true), {}, {}, {})
                }
            }
        }
        compose.onNodeWithTag(HomeTags.COURT).assertDoesNotExist()
        compose.onNodeWithTag(HomeTags.SCALE).assertExists()
        compose.onNodeWithTag(HomeTags.OTHER).assertExists()
    }

    @Test
    fun home_tapOutsideATextBoxPutsTheFocusAway() {
        // Off touch mode the platform hands the focus to the first focusable thing once it is cleared; this is it.
        compose.setContent {
            Themed(AppLang.EN) {
                Column {
                    Box(Modifier.size(1.dp).focusable())
                    HomeScreen(HomeUiState(), {}, {}, {}, modifier = Modifier.weight(1f))
                }
            }
        }
        compose.onNodeWithTag(HomeTags.INPUT).performClick()
        compose.onNodeWithTag(HomeTags.INPUT).assertIsFocused()
        compose.onNodeWithTag(HomeTags.INPUT).performClick()
        compose.onNodeWithTag(HomeTags.INPUT).assertIsFocused()
        compose.onRoot().performTouchInput { click(Offset(4f, 4f)) }
        compose.onNodeWithTag(HomeTags.INPUT).assertIsNotFocused()
    }

    @Test
    fun verdictCard_namesTheLosersBestPoint_andTheBedrockSides() {
        val outcome = sample("win_b_named")
        val r = outcome.result.result
        val s = UiTestSupport.s(AppLang.EN)
        val parties = PartyNames.partyNames(outcome.nameMap, ContentLang.verdictLang(r), s)
        compose.setContent { Themed(AppLang.EN) { SampleVerdict(outcome, AppLang.EN, modifier = Modifier.verticalScroll(rememberScrollState())) } }
        compose.onNodeWithText(if (parties.aIsSelf) s.bestPointSelf else s.bestPointOf(parties.nameA)).assertExists()
        compose.onNodeWithText(s.cruxShort).assertExists()
        compose.onNodeWithText(s.appVerdictSides).assertExists()
        compose.onNodeWithText(s.share).assertExists()
        compose.onNodeWithText(s.copyLink).assertExists()
    }

    @Test
    fun rulingSummary_leansTowardTheWinner_andItsRowsOpenTheDetails() {
        val en = UiTestSupport.s(AppLang.EN)
        val outcome = sample("win_b_named")
        val r = outcome.result.result
        val parties = PartyNames.partyNames(outcome.nameMap, ContentLang.verdictLang(r), en)
        var opened = 0
        compose.setContent {
            Themed(AppLang.EN) {
                RulingSummary(
                    view = TranslationView(r, TranslationStatus.ORIGINAL, AppLang.EN),
                    parties = parties,
                    actions = CardActions(onShare = {}, onCopy = {}, copied = false),
                    onDetails = { opened++ },
                    reducedMotion = true,
                    modifier = Modifier.verticalScroll(rememberScrollState()),
                )
            }
        }
        compose.onNodeWithTag(VerdictTags.LEAN).assertContentDescriptionEquals(en.appVerdictLeanTo(parties.nameB))
        compose.onNodeWithText(en.appVerdictVs).assertExists()
        compose.onNodeWithTag(VerdictTags.CRUX_ROW).performClick()
        compose.onNodeWithTag(VerdictTags.SIDES_ROW).performClick()
        compose.onNodeWithTag(VerdictTags.BEST_ROW).assertTextEquals(if (parties.aIsSelf) en.bestPointSelf else en.bestPointOf(parties.nameA)).performClick()
        assertEquals(3, opened)
        // The crux itself waits for the details.
        compose.onNodeWithText(r.crux).assertDoesNotExist()
    }

    @Test
    fun rulingSummary_saysWhoWonEachPointOfASplit() {
        val en = UiTestSupport.s(AppLang.EN)
        val outcome = sample("split")
        val r = outcome.result.result
        val parties = PartyNames.partyNames(outcome.nameMap, ContentLang.verdictLang(r), en)
        compose.setContent {
            Themed(AppLang.EN) { SampleVerdict(outcome, AppLang.EN, Modifier.verticalScroll(rememberScrollState()), summary = true) }
        }
        val first = r.splitPoints!!.first()
        val lead = if (first.party == "a") {
            if (parties.aIsSelf) en.splitWinSelf else en.splitWin(parties.nameA)
        } else {
            if (parties.bIsSelf) en.splitWinSelf else en.splitWin(parties.nameB)
        }
        assertTrue(compose.onAllNodesWithText(lead, substring = true).fetchSemanticsNodes().isNotEmpty())
    }

    @Test
    fun rulingSummary_refusal_hasNoLeanAndNoRows() {
        val outcome = sample("win_b_named")
        val r = outcome.result.result.copy(modelRefused = true)
        compose.setContent {
            Themed(AppLang.EN) {
                RulingSummary(
                    view = TranslationView(r, TranslationStatus.ORIGINAL, AppLang.EN),
                    parties = PartyNames.partyNames(outcome.nameMap, AppLang.EN, UiTestSupport.s(AppLang.EN)),
                    actions = CardActions(onShare = {}, onCopy = {}, copied = false),
                    onDetails = {},
                    reducedMotion = true,
                )
            }
        }
        compose.onNodeWithTag(VerdictTags.LEAN).assertDoesNotExist()
        compose.onNodeWithTag(VerdictTags.CRUX_ROW).assertDoesNotExist()
    }

    private fun assertWhyUnderTheHeadline(lang: AppLang, summary: Boolean) {
        val outcome = sample("win_a_self")
        val shown = sampleView(outcome, lang).personalized(outcome.nameMap, ContentLang.verdictLang(outcome.result.result)).result
        compose.setContent {
            Themed(lang) { SampleVerdict(outcome, lang, Modifier.verticalScroll(rememberScrollState()), summary = summary) }
        }
        val why = compose.onNodeWithTag(VerdictTags.WHY)
        why.assertExists()
        compose.onNodeWithText(UiTestSupport.s(lang).why).assertExists()
        compose.onNodeWithText(shown.why!!).assertExists()
        val headline = compose.onNodeWithText(shown.headline).fetchSemanticsNode().boundsInRoot
        assertTrue(why.fetchSemanticsNode().boundsInRoot.top >= headline.bottom)
    }

    @Test
    fun rulingSummary_showsWhyUnderTheHeadline() = assertWhyUnderTheHeadline(AppLang.EN, summary = true)

    @Test
    fun rulingSummary_showsWhyInTurkish() = assertWhyUnderTheHeadline(AppLang.TR, summary = true)

    @Test
    fun verdictDetails_showWhyUnderTheHeadline() = assertWhyUnderTheHeadline(AppLang.EN, summary = false)

    @Test
    fun verdictCard_hidesWhyOnOlderVerdictsAndRefusals() {
        val outcome = sample("win_a_self")
        val r = outcome.result.result.copy(modelRefused = true)
        compose.setContent {
            Themed(AppLang.EN) {
                Column {
                    SampleVerdict(sample("win_b_named"), AppLang.EN, summary = true)
                    RulingSummary(
                        view = TranslationView(r, TranslationStatus.ORIGINAL, AppLang.EN),
                        parties = PartyNames.partyNames(outcome.nameMap, AppLang.EN, UiTestSupport.s(AppLang.EN)),
                        actions = CardActions(onShare = {}, onCopy = {}, copied = false),
                        onDetails = {},
                        reducedMotion = true,
                    )
                }
            }
        }
        compose.onNodeWithTag(VerdictTags.WHY).assertDoesNotExist()
        compose.onNodeWithText(UiTestSupport.s(AppLang.EN).why).assertDoesNotExist()
    }

    @Test
    fun judging_showsEachSideAboveTheScene() {
        val en = UiTestSupport.s(AppLang.EN)
        val sides = listOf(
            VerdictFlow.Side(mine = true, name = "", text = "A hot dog is its own thing."),
            VerdictFlow.Side(mine = false, name = "Sam", text = "Hot dogs are sandwiches."),
        )
        compose.setContent {
            Themed(AppLang.EN) {
                JudgingScreen(done = false, result = null, startedAt = 0, reducedMotion = true, onFinished = {}, onCancel = {}, sides = sides)
            }
        }
        compose.onNodeWithText("A hot dog is its own thing.").assertExists()
        compose.onNodeWithText(en.appHomeYourSide.uppercase(Locale.US)).assertExists()
        compose.onNodeWithText("SAM").assertExists()
        compose.onNodeWithTag(JudgingTags.COURT).assertExists()
        compose.onNodeWithTag(JudgingTags.CAPTION).assertExists()
    }

    private val sideCardSides = listOf(
        VerdictFlow.Side(mine = true, name = "", text = "A hot dog is its own thing."),
        VerdictFlow.Side(mine = false, name = "Sam", text = "Hot dogs are sandwiches."),
    )

    private fun judgingWithCard(done: () -> Boolean = { false }, onFinished: () -> Unit = {}) {
        compose.mainClock.autoAdvance = false
        compose.setContent {
            Themed(AppLang.EN) {
                JudgingScreen(done = done(), result = null, startedAt = 0, reducedMotion = true, onFinished = onFinished, onCancel = {}, sides = sideCardSides)
            }
        }
        compose.onNodeWithTag(SideCardTags.CARD).assertDoesNotExist()
        compose.onNodeWithText("Hot dogs are sandwiches.").performClick()
        compose.mainClock.advanceTimeBy(500)
        compose.onNodeWithTag(SideCardTags.CARD).assertExists()
        compose.onNodeWithTag(SideCardTags.CARD).assertContentDescriptionEquals("Sam")
    }

    @Test
    fun judging_tileOpensACardThatTheXCloses() {
        judgingWithCard()
        compose.onNodeWithTag(SideCardTags.CLOSE).assertContentDescriptionEquals(UiTestSupport.s(AppLang.EN).appClose)
        compose.onNodeWithTag(SideCardTags.CLOSE).performClick()
        compose.mainClock.advanceTimeBy(500)
        compose.onNodeWithTag(SideCardTags.CARD).assertDoesNotExist()
        compose.onNodeWithText("Hot dogs are sandwiches.").assertExists()
    }

    @Test
    fun judging_aTapOnTheDimmedBackgroundClosesTheCard() {
        judgingWithCard()
        compose.onNodeWithTag(SideCardTags.SCRIM).performTouchInput { click(Offset(4f, 4f)) }
        compose.mainClock.advanceTimeBy(500)
        compose.onNodeWithTag(SideCardTags.CARD).assertDoesNotExist()
    }

    @Test
    fun judging_aThrownCardCloses() {
        judgingWithCard()
        compose.onNodeWithTag(SideCardTags.CARD).performTouchInput { swipeRight(durationMillis = 120) }
        compose.mainClock.advanceTimeBy(1_000)
        compose.onNodeWithTag(SideCardTags.CARD).assertDoesNotExist()
    }

    @Test
    fun judging_aVerdictClosesTheCardBeforeHandingOver() {
        var done by mutableStateOf(false)
        var finished = false
        judgingWithCard({ done }) { finished = true }
        compose.runOnIdle { done = true }
        compose.mainClock.advanceTimeBy(3_000)
        assertTrue(finished)
        compose.onNodeWithTag(SideCardTags.CARD).assertDoesNotExist()
    }

    @Test
    fun judging_gamifyOffHasNoCourt_andStillFinishes() {
        var finished = false
        compose.mainClock.autoAdvance = false
        compose.setContent {
            Themed(AppLang.EN) {
                CompositionLocalProvider(LocalGamify provides false) {
                    JudgingScreen(done = true, result = null, startedAt = 0, reducedMotion = true, onFinished = { finished = true }, onCancel = {})
                }
            }
        }
        compose.onNodeWithTag(JudgingTags.COURT).assertDoesNotExist()
        compose.onNodeWithTag(JudgingTags.CAPTION).assertExists()
        compose.mainClock.advanceTimeBy(2_000)
        assertTrue(finished)
    }

    private fun menu(user: Viewer?, calls: MutableList<String>, signedIn: Boolean = user != null, subscriber: Boolean = false) {
        compose.setContent {
            Themed(AppLang.EN) {
                MenuPanel(
                    Tab.NEW, emptyList(), false, FocusRequester(), { calls += "select:$it" }, {}, { calls += "close" },
                    account = AccountActions(
                        signedIn,
                        user,
                        onPricing = { calls += "pricing" },
                        onSignIn = { calls += "signIn" },
                        onSignOut = { calls += "signOut" },
                        subscriber = subscriber,
                        onFriends = { calls += "friends" },
                        onUpgrade = { calls += "upgrade" },
                        onBilling = { calls += "billing" },
                        onUsage = { calls += "usage" },
                    ),
                )
            }
        }
    }

    @Test
    fun menu_profileOpensPricingAndSignInWhenSignedOut() {
        val calls = mutableListOf<String>()
        menu(null, calls)
        compose.onNodeWithTag(PageBarTags.SIGN_IN).assertDoesNotExist()
        compose.onNodeWithTag(PageBarTags.PROFILE).performClick()
        compose.onNodeWithTag(PageBarTags.PRICING).assertExists()
        compose.onNodeWithTag(PageBarTags.SIGN_OUT).assertDoesNotExist()
        compose.onNodeWithTag(PageBarTags.SIGN_IN).performClick()
        assertEquals(listOf("close", "signIn"), calls)
    }

    @Test
    fun menu_profileShowsTheNameAndOpensUpgradeAndSignOutWhenSignedIn() {
        val calls = mutableListOf<String>()
        menu(Viewer(id = "u1", email = "sam@example.com", name = "Sam"), calls)
        compose.onNodeWithText("Sam").assertExists()
        compose.onNodeWithText("S").assertExists()
        compose.onNodeWithTag(PageBarTags.PROFILE).performClick()
        compose.onNodeWithTag(PageBarTags.SIGN_IN).assertDoesNotExist()
        // Signed in without a plan, Upgrade takes the place of Pricing.
        compose.onNodeWithTag(PageBarTags.PRICING).assertDoesNotExist()
        compose.onNodeWithTag(PageBarTags.UPGRADE).performClick()
        compose.onNodeWithTag(PageBarTags.SIGN_OUT).performClick()
        assertEquals(listOf("close", "upgrade", "close", "signOut"), calls)
    }

    @Test
    fun menu_aSubscriberGetsBillingAndUsageInsteadOfUpgrade() {
        val calls = mutableListOf<String>()
        menu(Viewer(id = "u1", email = "sam@example.com", name = "Sam"), calls, subscriber = true)
        compose.onNodeWithTag(PageBarTags.PROFILE).performClick()
        compose.onNodeWithTag(PageBarTags.UPGRADE).assertDoesNotExist()
        compose.onNodeWithTag(PageBarTags.PRICING).assertDoesNotExist()
        compose.onNodeWithTag(PageBarTags.BILLING).performClick()
        compose.onNodeWithTag(PageBarTags.USAGE).performClick()
        assertEquals(listOf("close", "billing", "close", "usage"), calls)
    }

    @Test
    fun menu_friendsIsThereSignedInOrOut() {
        val calls = mutableListOf<String>()
        menu(null, calls)
        compose.onNodeWithTag(PageBarTags.PROFILE).performClick()
        compose.onNodeWithTag(PageBarTags.FRIENDS).performClick()
        assertEquals(listOf("close", "friends"), calls)
    }

    @Test
    fun menu_profileNamesTheEmailWhenThereIsNoName() {
        menu(Viewer(id = "u1", email = "sam@example.com"), mutableListOf())
        compose.onNodeWithText("sam@example.com").assertExists()
    }

    @Test
    fun menu_signedInWithoutProfileKeepsSignOut() {
        menu(null, mutableListOf(), signedIn = true)
        compose.onNodeWithTag(PageBarTags.PROFILE).performClick()
        compose.onNodeWithTag(PageBarTags.SIGN_IN).assertDoesNotExist()
        compose.onNodeWithTag(PageBarTags.SIGN_OUT).assertExists()
    }

    @Test
    fun menu_settingsRowComesAfterTheProfile() {
        val calls = mutableListOf<String>()
        menu(null, calls)
        val profile = compose.onNodeWithTag(PageBarTags.PROFILE).fetchSemanticsNode().boundsInRoot.top
        val settings = compose.onNodeWithTag(PageBarTags.SETTINGS).fetchSemanticsNode().boundsInRoot.top
        assertTrue(profile < settings)
        compose.onNodeWithTag(PageBarTags.SETTINGS).performClick()
        assertEquals(listOf("select:SETTINGS"), calls)
    }

    @Test
    fun menu_verdictsAreSeparateCardsWithTheirResultWords() {
        val rows = phoneRows("win_a_self", "win_b_named", "lean_tie")
        compose.setContent {
            Themed(AppLang.EN) { MenuPanel(Tab.NEW, rows, false, FocusRequester(), {}, {}, {}) }
        }
        val s = UiTestSupport.s(AppLang.EN)
        for (row in rows) {
            val card = compose.onNodeWithTag(PageBarTags.recent(row.key))
            card.assertExists()
            val words = HistoryLabels.status(row, s)!!
            card.assertTextContains(words)
        }
        assertEquals(listOf(Tone.YOURS, Tone.THEIRS, Tone.NEUTRAL), rows.map { HistoryLabels.tone(it) })
    }

    @Test
    fun pageBar_hasNoProfileButtonAndNoTitleWhenNone() {
        compose.setContent { Themed(AppLang.EN) { PageBar(null, {}, {}, FocusRequester()) } }
        compose.onNodeWithContentDescription(UiTestSupport.s(AppLang.EN).navAccountMenu).assertDoesNotExist()
        compose.onNodeWithContentDescription(UiTestSupport.s(AppLang.EN).shellNew).assertExists()
        compose.onNodeWithTag(PageBarTags.GAMIFY).assertExists()
    }

    @Test
    fun pageBar_gamifyButtonShowsItsState() {
        var on by mutableStateOf(false)
        compose.setContent { Themed(AppLang.EN) { PageBar("New", {}, {}, FocusRequester(), gamify = on, onGamify = { on = it }) } }
        compose.onNodeWithTag(PageBarTags.GAMIFY).assertIsOff()
        compose.onNodeWithTag(PageBarTags.GAMIFY).performClick()
        assertTrue(on)
        compose.onNodeWithTag(PageBarTags.GAMIFY).assertIsOn()
    }

    @Test
    fun pageBar_hidesGamifyButtonOffTheCourtPages() {
        compose.setContent { Themed(AppLang.EN) { PageBar("Settings", {}, {}, FocusRequester(), showGamify = false) } }
        compose.onNodeWithTag(PageBarTags.GAMIFY).assertDoesNotExist()
        compose.onNodeWithContentDescription(UiTestSupport.s(AppLang.EN).shellNew).assertExists()
    }

    @Test
    fun pageBar_initialFallsBackToEmail() {
        assertEquals("S", initialOf(Viewer("1", "a@b.c", " sam")))
        assertEquals("A", initialOf(Viewer("1", "a@b.c")))
    }

    @Test
    fun settings_darkModeIsOneSwitchThatShowsTheSchemeInUse() {
        val picked = mutableListOf<Appearance>()
        var dark by mutableStateOf(false)
        compose.setContent {
            Themed(AppLang.EN, dark = dark) {
                SettingsScreen(LangPref.SYSTEM, "0.1.0", {}, {}, "https://okjudge.com", onAppearance = { picked += it; dark = it == Appearance.DARK })
            }
        }
        compose.onNodeWithTag(SettingsTags.DARK_MODE).assertIsOff().performClick()
        compose.onNodeWithTag(SettingsTags.DARK_MODE).assertIsOn().performClick()
        compose.onNodeWithTag(SettingsTags.DARK_MODE).assertIsOff()
        assertEquals(listOf(Appearance.DARK, Appearance.LIGHT), picked)
    }

    @Test
    fun settings_namesThePublisher() {
        compose.setContent { Themed(AppLang.EN) { SettingsScreen(LangPref.SYSTEM, "0.1.0", {}, {}, "https://okjudge.com") } }
        compose.onNodeWithTag(SettingsTags.PUBLISHER).performScrollTo().assertTextEquals("© 2026 Alazy Inc.")
    }

    @Test
    fun settings_hasNoGamifyRow() {
        compose.setContent { Themed(AppLang.EN) { SettingsScreen(LangPref.SYSTEM, "0.1.0", {}, {}, "https://okjudge.com") } }
        compose.onNodeWithText(UiTestSupport.s(AppLang.EN).shellGamify).assertDoesNotExist()
    }

    private fun signedInAs(email: String = "ada@example.com") =
        Account.State.SignedIn(MeResponse(user = Viewer("u1", email)))

    @Test
    fun settings_signOutIsTheLastRow_andHasNoPasswordOrDeleteRow() {
        val calls = mutableListOf<String>()
        compose.setContent {
            Themed(AppLang.EN) {
                SettingsScreen(LangPref.SYSTEM, "0.1.0", {}, {}, "https://okjudge.com", account = signedInAs(), onSignOut = { calls += "signOut" })
            }
        }
        compose.onNodeWithTag(SettingsTags.DELETE).assertDoesNotExist()
        val account = compose.onNodeWithTag(SettingsTags.ACCOUNT).fetchSemanticsNode().positionInRoot.y
        val language = compose.onNodeWithTag(SettingsTags.LANGUAGE).fetchSemanticsNode().positionInRoot.y
        val appearance = compose.onNodeWithTag(SettingsTags.DARK_MODE).fetchSemanticsNode().positionInRoot.y
        val privacy = compose.onNodeWithTag(SettingsTags.USAGE_STATS).fetchSemanticsNode().positionInRoot.y
        compose.onNodeWithTag(SettingsTags.SIGN_OUT).performScrollTo()
        val signOut = compose.onNodeWithTag(SettingsTags.SIGN_OUT).fetchSemanticsNode().positionInRoot.y
        assertTrue(account < language && language < appearance && appearance < privacy && privacy < signOut)
        compose.onNodeWithTag(SettingsTags.SIGN_OUT).performClick()
        compose.onNodeWithText(UiTestSupport.s(AppLang.EN).appAccountSignOutConfirm).assertExists()
    }

    @Test
    fun settings_accountRowOpensTheAccountPage() {
        var opened = 0
        compose.setContent {
            Themed(AppLang.EN) {
                SettingsScreen(LangPref.SYSTEM, "0.1.0", {}, {}, "https://okjudge.com", account = signedInAs(), onOpenAccount = { opened++ })
            }
        }
        compose.onNodeWithTag(SettingsTags.ACCOUNT).performClick()
        assertEquals(1, opened)
    }

    @Test
    fun accountPage_deleteAsksFirst() {
        var deleted = 0
        compose.setContent {
            Themed(AppLang.EN) { AccountScreen(signedInAs(), busy = false, onDelete = { deleted++ }, onBack = {}, onManageSubscription = {}) }
        }
        val s = UiTestSupport.s(AppLang.EN)
        compose.onNodeWithText(s.accountSignedInAs("ada@example.com")).assertExists()
        compose.onNodeWithTag(SettingsTags.DELETE).performClick()
        assertEquals(0, deleted)
        compose.onAllNodesWithText(s.appAccountDeleteConfirm).onLast().performClick()
        assertEquals(1, deleted)
    }

    // The delete form is tested outside its dialog: a text box inside a dialog window never goes idle under Robolectric.
    private fun form(ui: DeleteUi, busy: Boolean = false, onDelete: (String?) -> Unit = {}) = compose.setContent {
        Themed(AppLang.EN) { DeleteAccountForm(ui, busy, billing = false, onDelete = onDelete, onManageSubscription = null, onDismiss = {}) }
    }

    @Test
    fun deleteForm_asksForThePassword_whenTheAccountHasOne() {
        val sent = mutableListOf<String?>()
        form(DeleteUi(hasPassword = true), onDelete = { sent += it })
        compose.onNodeWithTag(DeleteTags.PASSWORD).performTextInput("made-up-pass")
        compose.onNodeWithTag(DeleteTags.CONFIRM).assertIsEnabled().performClick()
        assertEquals(listOf<String?>("made-up-pass"), sent)
    }

    @Test
    fun deleteForm_withAPassword_canStillTryWithoutIt() {
        val sent = mutableListOf<String?>()
        form(DeleteUi(hasPassword = true), onDelete = { sent += it })
        compose.onNodeWithTag(DeleteTags.CONFIRM).assertIsEnabled().performClick()
        assertEquals("a fresh sign-in needs no password", listOf<String?>(null), sent)
    }

    @Test
    fun deleteForm_wrongPassword_alsoOffersSigningInAgain() {
        form(DeleteUi(hasPassword = true, problem = DeleteProblem.PASSWORD_WRONG))
        compose.onNodeWithTag(DeleteTags.SIGN_IN_AGAIN).assertExists()
        compose.onNodeWithTag(DeleteTags.CONFIRM).assertExists()
    }

    @Test
    fun deleteForm_reauthWithAPassword_offersBothWays() {
        val sent = mutableListOf<String?>()
        var again = 0
        form(DeleteUi(hasPassword = true, problem = DeleteProblem.REAUTH_REQUIRED, onSignInAgain = { again++ }), onDelete = { sent += it })
        compose.onNodeWithTag(DeleteTags.PASSWORD).performTextInput("made-up-pass")
        compose.onNodeWithTag(DeleteTags.CONFIRM).performClick()
        compose.onNodeWithTag(DeleteTags.SIGN_IN_AGAIN).performClick()
        assertEquals(listOf<String?>("made-up-pass"), sent)
        assertEquals(1, again)
    }

    @Test
    fun deleteForm_withoutAPassword_sendsNone() {
        val sent = mutableListOf<String?>()
        form(DeleteUi(), onDelete = { sent += it })
        compose.onNodeWithTag(DeleteTags.PASSWORD).assertDoesNotExist()
        compose.onNodeWithTag(DeleteTags.CONFIRM).performClick()
        assertEquals(listOf<String?>(null), sent)
    }

    @Test
    fun deleteForm_whileDeleting_cannotBeSentAgain() {
        form(DeleteUi(), busy = true)
        compose.onNodeWithTag(DeleteTags.CONFIRM).assertIsNotEnabled()
    }

    @Test
    fun deleteForm_passwordProblems_useTheServerWording() {
        val s = UiTestSupport.s(AppLang.EN)
        val ui = androidx.compose.runtime.mutableStateOf(DeleteUi(hasPassword = true, problem = DeleteProblem.PASSWORD_WRONG))
        compose.setContent {
            Themed(AppLang.EN) { DeleteAccountForm(ui.value, false, billing = false, onDelete = {}, onManageSubscription = null, onDismiss = {}) }
        }
        compose.onNodeWithTag(DeleteTags.ERROR).assertTextEquals(s.errorPasswordWrong)
        ui.value = DeleteUi(hasPassword = true, problem = DeleteProblem.RATE_LIMITED)
        compose.onNodeWithTag(DeleteTags.ERROR).assertTextEquals(s.accountDeleteLimited)
        ui.value = DeleteUi(failed = true)
        compose.onNodeWithTag(DeleteTags.ERROR).assertTextEquals(s.accountDeleteFailed)
    }

    @Test
    fun deleteForm_needingAFreshSignIn_offersSigningInAgain() {
        var again = 0
        val sent = mutableListOf<String?>()
        val s = UiTestSupport.s(AppLang.EN)
        form(DeleteUi(problem = DeleteProblem.REAUTH_REQUIRED, onSignInAgain = { again++ }), onDelete = { sent += it })
        compose.onNodeWithTag(DeleteTags.BODY).assertTextEquals(s.errorReauthRequired)
        compose.onNodeWithTag(DeleteTags.ERROR).assertDoesNotExist()
        compose.onNodeWithTag(DeleteTags.CONFIRM).assertDoesNotExist()
        compose.onNodeWithTag(DeleteTags.SIGN_IN_AGAIN).performClick()
        assertEquals(1, again)
        assertTrue(sent.isEmpty())
    }

    @Test
    fun accountPage_deleteSendsNoPassword_forAnAccountWithoutOne() {
        val sent = mutableListOf<String?>()
        compose.setContent {
            Themed(AppLang.EN) { AccountScreen(signedInAs(), busy = false, onDelete = { sent += it }, onBack = {}, onManageSubscription = {}) }
        }
        compose.onNodeWithTag(SettingsTags.DELETE).performClick()
        compose.onNodeWithTag(DeleteTags.CONFIRM).performClick()
        assertEquals(listOf<String?>(null), sent)
    }

    @Test
    fun accountPage_deleteWarnsAboutARenewingSubscription() {
        var managed = 0
        val sub = SubscriptionView(willRenew = true)
        val me = MeResponse(user = Viewer("u1", "ada@example.com"), entitlement = Entitlement(subscription = sub))
        compose.setContent {
            Themed(AppLang.EN) {
                AccountScreen(Account.State.SignedIn(me), busy = false, onDelete = {}, onBack = {}, onManageSubscription = { managed++ })
            }
        }
        val s = UiTestSupport.s(AppLang.EN)
        compose.onNodeWithTag(SettingsTags.DELETE).performClick()
        compose.onNodeWithText(s.appAccountDeleteBody + "\n\n" + s.appAccountDeleteSubscription).assertExists()
        compose.onNodeWithText(s.appAccountManageSubscription).performClick()
        assertEquals(1, managed)
    }

    @Test
    fun signIn_forALink_givesTheLinkReason() {
        compose.setContent {
            Themed(AppLang.EN) { SignInScreen(SignInUiState(), onBack = {}, actions = SignInActions(), forLink = true) }
        }
        compose.onNodeWithText(UiTestSupport.s(AppLang.EN).appSigninLink).assertExists()
        compose.onNodeWithText(UiTestSupport.s(AppLang.EN).appSigninRequired).assertDoesNotExist()
    }

    @Test
    fun signIn_choosePassword_hasNoWayPast() {
        val providers = Account.Providers.Ready(ServerConfig(SignInProviders(emailCode = true, password = true)))
        compose.setContent {
            Themed(AppLang.EN) {
                SignInScreen(
                    SignInUiState(providers = providers, step = SignInStep.CHOOSE_PASSWORD, password = "made-up-pass"),
                    onBack = {},
                    actions = SignInActions(),
                )
            }
        }
        compose.onNodeWithTag(SignInTags.SAVE_PASSWORD).assertIsEnabled()
        compose.onNodeWithContentDescription(UiTestSupport.s(AppLang.EN).appCancel).assertDoesNotExist()
    }

    @Test
    fun signIn_choosePassword_afterAFailedSave_offersTryAgain_andSkip() {
        var skipped = 0
        val providers = Account.Providers.Ready(ServerConfig(SignInProviders(emailCode = true, password = true)))
        compose.setContent {
            Themed(AppLang.EN) {
                SignInScreen(
                    SignInUiState(
                        providers = providers,
                        step = SignInStep.CHOOSE_PASSWORD,
                        password = "made-up-pass",
                        error = SignInError.PASSWORD_SAVE_FAILED,
                    ),
                    onBack = {},
                    actions = SignInActions(onSkip = { skipped++ }),
                )
            }
        }
        val s = UiTestSupport.s(AppLang.EN)
        compose.onNodeWithTag(SignInTags.SAVE_PASSWORD).assertIsEnabled().assertTextContains(s.appRetry)
        compose.onNodeWithTag(SignInTags.SKIP).performClick()
        assertEquals(1, skipped)
    }

    @Test
    fun signIn_passwordForm_hidesThePasswordWhenTyped_andOffersForgotAndCode() {
        var forgot = 0
        var code = 0
        var signedIn = 0
        val providers = Account.Providers.Ready(ServerConfig(SignInProviders(emailCode = true, password = true)))
        compose.setContent {
            Themed(AppLang.EN) {
                SignInScreen(
                    SignInUiState(providers = providers, step = SignInStep.PASSWORD, email = "ada@example.com", password = "made-up-pass"),
                    onBack = {},
                    actions = SignInActions(onForgot = { forgot++ }, onUseCode = { code++ }, onSignInWithPassword = { signedIn++ }),
                )
            }
        }
        compose.onNodeWithText("ada@example.com").assertExists()
        compose.onNodeWithTag(SignInTags.SUBMIT_PASSWORD).assertIsEnabled().performClick()
        assertEquals(1, signedIn)
        compose.onNodeWithTag(SignInTags.PASSWORD).assert(SemanticsMatcher.keyIsDefined(SemanticsProperties.Password))
        compose.onNodeWithTag(SignInTags.FORGOT).performClick()
        compose.onNodeWithTag(SignInTags.USE_CODE).performClick()
        assertEquals(1, forgot)
        assertEquals(1, code)
    }

    @Test
    fun signIn_newAddress_asksForAPasswordFirst() {
        var requested = 0
        val providers = Account.Providers.Ready(ServerConfig(SignInProviders(emailCode = true, password = true)))
        compose.setContent {
            Themed(AppLang.EN) {
                SignInScreen(
                    SignInUiState(providers = providers, step = SignInStep.PASSWORD, mode = SignInMode.CREATE, email = "ada@example.com", password = "made-up-pass"),
                    onBack = {},
                    actions = SignInActions(onRequestCode = { requested++ }),
                )
            }
        }
        compose.onNodeWithTag(SignInTags.NEW_PASSWORD).assert(SemanticsMatcher.keyIsDefined(SemanticsProperties.Password))
        compose.onNodeWithTag(SignInTags.SUBMIT_PASSWORD).assertDoesNotExist()
        compose.onNodeWithTag(SignInTags.REQUEST_CODE).assertIsEnabled().performClick()
        assertEquals(1, requested)
    }

    @Test
    fun signIn_emailScreen_tagsTheLastMethod() {
        var continued = 0
        val providers = Account.Providers.Ready(ServerConfig(SignInProviders(google = true, emailCode = true, password = true)))
        compose.setContent {
            Themed(AppLang.EN) {
                SignInScreen(
                    SignInUiState(providers = providers, email = "ada@example.com", lastUsed = SignInMethod.EMAIL),
                    onBack = {},
                    actions = SignInActions(onContinue = { continued++ }),
                )
            }
        }
        val s = UiTestSupport.s(AppLang.EN)
        compose.onNodeWithTag(SignInTags.GOOGLE).assertIsEnabled()
        compose.onAllNodesWithTag(SignInTags.LAST_USED).assertCountEquals(1)
        compose.onNodeWithTag(SignInTags.CONTINUE).assertIsEnabled().performClick()
        assertEquals(1, continued)
    }

    @Test
    fun signIn_emailField_isLockedWhileTheLookupRuns() {
        val providers = Account.Providers.Ready(ServerConfig(SignInProviders(emailCode = true, password = true)))
        compose.setContent {
            Themed(AppLang.EN) {
                SignInScreen(
                    SignInUiState(providers = providers, email = "ada@example.com", busy = SignInBusy.SEND),
                    onBack = {},
                    actions = SignInActions(),
                )
            }
        }
        compose.onNodeWithTag(SignInTags.EMAIL).assertIsNotEnabled()
        compose.onNodeWithTag(SignInTags.CONTINUE).assertIsNotEnabled()
    }

    @Test
    fun signIn_codeStep_resendShowsTheCountdown() {
        val providers = Account.Providers.Ready(ServerConfig(SignInProviders(emailCode = true)))
        compose.setContent {
            Themed(AppLang.EN) {
                SignInScreen(
                    SignInUiState(providers = providers, step = SignInStep.CODE, email = "ada@example.com", resendIn = 24),
                    onBack = {},
                    actions = SignInActions(),
                )
            }
        }
        compose.onNodeWithTag(SignInTags.RESEND).assertIsNotEnabled().assertTextContains(UiTestSupport.s(AppLang.EN).signinCodeResendIn("24"))
    }

    @Test
    fun signIn_withoutPasswordsOnTheServer_showsOnlyTheEmailScreen() {
        val providers = Account.Providers.Ready(ServerConfig(SignInProviders(emailCode = true)))
        compose.setContent {
            Themed(AppLang.EN) { SignInScreen(SignInUiState(providers = providers), onBack = {}, actions = SignInActions()) }
        }
        compose.onNodeWithTag(SignInTags.CONTINUE).assertExists()
        compose.onNodeWithTag(SignInTags.PASSWORD).assertDoesNotExist()
        compose.onNodeWithTag(SignInTags.USE_CODE).assertDoesNotExist()
    }

    @Test
    fun factCheck_emptyCheckedReadsAsNone_andOnlySafeSourcesShowByDomain() {
        val base = sample("win_b_named")
        fun with(check: FactCheck) = base.copy(result = base.result.copy(result = base.result.result.copy(factCheck = check)))
        val s = UiTestSupport.s(AppLang.EN)
        var outcome by mutableStateOf(with(FactCheck(status = "checked", claims = emptyList())))
        compose.setContent { Themed(AppLang.EN) { SampleVerdict(outcome, AppLang.EN, modifier = Modifier.verticalScroll(rememberScrollState())) } }
        compose.onNodeWithText(s.factcheckNone).assertExists()
        compose.onNodeWithText(s.factcheckLead).assertDoesNotExist()

        outcome = with(
            FactCheck(
                status = "checked",
                claims = listOf(
                    FactClaim(
                        claim = "Hot dogs are sandwiches.",
                        status = "mixed",
                        sources = listOf(
                            FactSource("Evil", "javascript:alert(1)"),
                            FactSource("Local file", "file:///sdcard/x"),
                            FactSource("Merriam-Webster", "https://www.merriam-webster.com/x"),
                            FactSource("Duplicate", "https://www.merriam-webster.com/x"),
                        ),
                    ),
                ),
            ),
        )
        compose.waitForIdle()
        compose.onNodeWithText(s.factcheckLead).assertExists()
        compose.onNodeWithContentDescription(s.appFactcheckSourceAria("Merriam-Webster")).assertExists()
        compose.onNodeWithContentDescription(s.appFactcheckSourceAria("Duplicate")).assertDoesNotExist()
        compose.onNodeWithContentDescription(s.appFactcheckSourceAria("Evil")).assertDoesNotExist()
        compose.onNodeWithContentDescription(s.appFactcheckSourceAria("Local file")).assertDoesNotExist()
    }

    @Test
    fun menu_listsAndEmptyState() {
        var entries by mutableStateOf<List<HistoryEntry>?>(emptyList())
        compose.setContent {
            Themed(AppLang.EN) {
                MenuPanel(Tab.NEW, entries.orEmpty(), false, FocusRequester(), {}, {}, {})
            }
        }
        compose.onNodeWithTag(PageBarTags.EMPTY).assertExists()
        entries = phoneRows("win_a_self", "lean_tie")
        compose.waitForIdle()
        compose.onNodeWithTag(PageBarTags.recent("v:abc123DEF0")).assertExists()
        compose.onNodeWithText("You're right").assertExists()
        // Row headlines carry the real names (display only).
        compose.onNodeWithText(personalized("win_a_self").str("headline")!!).assertExists()
        compose.onNodeWithText(personalized("lean_tie").str("headline")!!).assertExists()
        compose.onNodeWithText(UiTestSupport.s(AppLang.EN).appHistoryPhoneOnlyNote).assertExists()
    }

    /** The web's personalized fields for a sample in its own language. */
    private fun personalized(name: String): JsonObject =
        Fixtures.list("verdicts").first { it.str("sample") == name }["personalized"]!!.jsonObject

    /** The crux the web shows for [name] in [lang]: personalized, from the translation when one is shown. */
    private fun personalizedCrux(name: String, outcome: VerdictOutcome, lang: AppLang): String {
        val view = sampleView(outcome, lang)
        val expected = if (view.status == TranslationStatus.TRANSLATED) {
            Fixtures.list("personalizedTranslations").first { it.str("sample") == name && it.str("lang") == lang.tag }
        } else {
            personalized(name)
        }
        return expected.str("crux")!!
    }

    // createComposeRule allows one setContent per test; swap the content through state instead.
    private var content by mutableStateOf<(@androidx.compose.runtime.Composable () -> Unit)?>(null)
    private var started = false

    private fun androidx.compose.ui.test.junit4.ComposeContentTestRule.setContentOnce(block: @androidx.compose.runtime.Composable () -> Unit) {
        content = block
        if (!started) {
            started = true
            setContent { content?.invoke() }
        }
        waitForIdle()
    }

    private fun resetContent() {
        content = null
        compose.waitForIdle()
    }
}
