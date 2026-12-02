package com.okjudge.judge.ui

import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.unit.dp
import com.okjudge.judge.Fixtures
import com.okjudge.judge.core.evidence.EvidenceItem
import com.okjudge.judge.core.evidence.EvidenceState
import com.okjudge.judge.core.evidence.EvidenceStatus
import com.okjudge.judge.core.model.ClarifyResponse
import com.okjudge.judge.core.model.Features
import com.okjudge.judge.core.model.MeResponse
import com.okjudge.judge.core.model.PricingInfo
import com.okjudge.judge.core.model.VerdictOutcome
import com.okjudge.judge.core.model.WireJson
import com.okjudge.judge.i18n.AppLang
import com.okjudge.judge.core.model.Side
import com.okjudge.judge.ui.home.ExtraSide
import com.okjudge.judge.ui.home.HomeScreen
import com.okjudge.judge.ui.home.HomeTags
import com.okjudge.judge.ui.home.HomeUiState
import com.okjudge.judge.ui.judging.JudgingScreen
import com.okjudge.judge.ui.judging.JudgingTags
import com.okjudge.judge.ui.premium.ClarifyScreen
import com.okjudge.judge.ui.premium.ClarifyTags
import com.okjudge.judge.ui.premium.EvidenceTags
import com.okjudge.judge.ui.premium.PricingScreen
import com.okjudge.judge.ui.premium.PricingTags
import com.okjudge.judge.ui.premium.StoreUi
import com.okjudge.judge.core.purchases.PurchaseController
import com.okjudge.judge.core.purchases.StoreOffer
import com.okjudge.judge.core.auth.Account
import com.okjudge.judge.i18n.LangPref
import com.okjudge.judge.ui.settings.RestoreUi
import com.okjudge.judge.ui.settings.SettingsScreen
import com.okjudge.judge.ui.settings.SettingsTags
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.performScrollTo
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.util.Locale
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36], qualifiers = "w400dp-h2400dp-xhdpi")
class PremiumScreensTest {
    @get:Rule
    val compose = createComposeRule()

    private val en = UiTestSupport.s(AppLang.EN)

    private fun me(name: String): MeResponse =
        WireJson.json.decodeFromString(MeResponse.serializer(), Fixtures.verdicts["me"]!!.jsonObject[name].toString())

    @Test
    fun home_balanceUnderTheButton_onlyWhenSignedIn() {
        var state by mutableStateOf(premiumHome(EvidenceState(max = 3)))
        compose.setContent {
            Themed(AppLang.EN) { HomeScreen(state, {}, {}, {}) }
        }
        compose.onNodeWithTag(HomeTags.BALANCE).assertTextEquals(en.appBalanceLeft(7))
        state = state.copy(entitlement = me("no_credits").entitlement)
        compose.onNodeWithTag(HomeTags.BALANCE).assertTextEquals(en.appBalanceNone)
        compose.onNodeWithTag(HomeTags.SUBMIT).assertIsEnabled()
        state = state.copy(entitlement = null)
        compose.onAllNodesWithTag(HomeTags.BALANCE).assertCountEquals(0)
        state = state.copy(signedIn = false, entitlement = me("credits7").entitlement)
        compose.onAllNodesWithTag(HomeTags.BALANCE).assertCountEquals(0)
        compose.onAllNodesWithTag(EvidenceTags.ADD).assertCountEquals(1)
    }

    @Test
    fun home_upgradeEntryOnlyWhenAskedFor() {
        var upgrades = 0
        var offered by mutableStateOf(true)
        compose.setContent {
            Themed(AppLang.EN) { HomeScreen(premiumHome(EvidenceState(max = 3)), {}, {}, {}, onUpgrade = if (offered) ({ upgrades++ }) else null) }
        }
        compose.onNodeWithTag(HomeTags.UPGRADE).assertTextEquals(en.upgradeAction).performClick()
        assertEquals(1, upgrades)
        offered = false
        compose.onAllNodesWithTag(HomeTags.UPGRADE).assertCountEquals(0)
    }

    @Test
    fun clarify_answersSubmitSkipAndBack() {
        val questions = WireJson.json.decodeFromString(
            ClarifyResponse.serializer(),
            Fixtures.verdicts["clarifyResponse"]!!.jsonObject["two_questions"].toString(),
        ).questions
        val events = mutableListOf<String>()
        compose.setContent {
            Themed(AppLang.EN) {
                var answers by remember { mutableStateOf(mapOf<String, String>()) }
                ClarifyScreen(
                    questions = questions,
                    answers = answers,
                    onAnswer = { id, v -> answers = answers + (id to v); events += "answer:$id=$v" },
                    onSubmit = { events += "submit" },
                    onSkip = { events += "skip" },
                    onBack = { events += "back" },
                )
            }
        }
        compose.onNodeWithText(en.clarifyTitle).assertExists()
        compose.onNodeWithText(questions[1].text).assertExists()
        compose.onNodeWithTag(ClarifyTags.answer(1)).performTextInput("x".repeat(520))
        compose.onNodeWithTag(ClarifyTags.SUBMIT).performClick()
        compose.onNodeWithTag(ClarifyTags.SKIP).performClick()
        compose.onNodeWithTag(ClarifyTags.BACK).performClick()
        assertEquals("answer:q2=" + "x".repeat(500), events.first())
        assertEquals(listOf("submit", "skip", "back"), events.drop(1))
    }

    @Test
    fun clarify_optionsPickOtherAndUnpick() {
        val questions = WireJson.json.decodeFromString(
            ClarifyResponse.serializer(),
            Fixtures.verdicts["clarifyResponse"]!!.jsonObject["two_questions"].toString(),
        ).questions
        assertEquals(2, questions[0].options.size)
        assertTrue(questions[1].options.isEmpty())
        val events = mutableListOf<String>()
        compose.setContent {
            Themed(AppLang.EN) {
                var answers by remember { mutableStateOf(mapOf<String, String>()) }
                ClarifyScreen(
                    questions = questions,
                    answers = answers,
                    onAnswer = { id, v -> answers = answers + (id to v); events += "$id=$v" },
                    onSubmit = {},
                    onSkip = {},
                    onBack = {},
                )
            }
        }
        compose.onNodeWithTag(ClarifyTags.answer(0)).assertDoesNotExist()
        compose.onNodeWithTag(ClarifyTags.option(0, 1)).performClick()
        compose.onNodeWithTag(ClarifyTags.other(0)).performClick()
        compose.onNodeWithTag(ClarifyTags.answer(0)).performTextInput("Only verbally")
        compose.onNodeWithTag(ClarifyTags.option(0, 0)).performClick()
        compose.onNodeWithTag(ClarifyTags.answer(0)).assertDoesNotExist()
        compose.onNodeWithTag(ClarifyTags.other(0)).performClick()
        compose.onNodeWithTag(ClarifyTags.answer(0)).assertExists()
        compose.onNodeWithTag(ClarifyTags.other(0)).performClick()
        assertEquals(
            listOf(
                "q1=" + questions[0].options[1],
                "q1=",
                "q1=Only verbally",
                "q1=" + questions[0].options[0],
                "q1=Only verbally",
                "q1=",
            ),
            events,
        )
    }

    private fun premiumHome(evidence: EvidenceState) = HomeUiState(
        argument = en.exampleHotdogText,
        signedIn = true,
        entitlement = me("credits7").entitlement,
        features = Features(cases = true, evidence = true),
        evidence = evidence,
    )

    @Test
    fun home_premiumWithEvidence_showsEachStatus_andWaitsForReading() {
        val items = listOf(
            EvidenceItem("ev1", 1, EvidenceStatus.OK, token = "t", preview = "Sam: it's a hot dog"),
            EvidenceItem("ev2", 2, EvidenceStatus.READING),
            EvidenceItem("ev3", 3, EvidenceStatus.UNREADABLE),
        )
        val removed = mutableListOf<String>()
        var sent = 0
        compose.setContent {
            Themed(AppLang.EN) {
                HomeScreen(premiumHome(EvidenceState(items, max = 3)), {}, { sent++ }, {}, onRemoveEvidence = { _, id -> removed += id })
            }
        }
        compose.onNodeWithTag(EvidenceTags.status(1)).assertTextContains(en.evidenceOk)
        compose.onNodeWithTag(EvidenceTags.status(2)).assertTextContains(en.evidenceReading)
        compose.onNodeWithTag(EvidenceTags.status(3)).assertTextContains(en.evidenceStatusUnreadable)
        compose.onAllNodesWithTag(EvidenceTags.ADD).assertCountEquals(0)
        compose.onNodeWithTag(HomeTags.SUBMIT).performClick()
        assertEquals("a screenshot still being read holds the send back", 0, sent)
        compose.onNodeWithText(en.evidencePreview, substring = true).assertDoesNotExist()
        compose.onNodeWithTag(EvidenceTags.remove(3)).performClick()
        assertEquals(listOf("ev3"), removed)
    }

    @Test
    fun home_addContext_isInTheBox_withTheCounter_andTheRowsBetween() {
        val items = listOf(EvidenceItem("ev1", 1, EvidenceStatus.OK, token = "t"))
        compose.setContent {
            Themed(AppLang.EN) { HomeScreen(premiumHome(EvidenceState(items, max = 3)), {}, {}, {}) }
        }
        compose.onNodeWithTag(EvidenceTags.ADD).assertIsEnabled().assertTextContains(en.appHomeAddContext)
        compose.onNodeWithTag(HomeTags.COUNTER).assertExists()
        compose.onNodeWithTag(EvidenceTags.item(1)).assertExists()
        // As on iOS: the box, then Add context, then the pictures picked.
        val box = compose.onNodeWithTag(HomeTags.INPUT).fetchSemanticsNode().boundsInRoot
        val add = compose.onNodeWithTag(EvidenceTags.ADD).fetchSemanticsNode().boundsInRoot
        val row = compose.onNodeWithTag(EvidenceTags.item(1)).fetchSemanticsNode().boundsInRoot
        assertTrue(add.top >= box.bottom)
        assertTrue(row.top >= add.bottom)
        compose.onNodeWithText(en.text("evidence.hintOne")!!, substring = true).assertDoesNotExist()
    }

    @Test
    fun home_withTwoCards_bothOfferContext_andOnlyTheLastCountsCharacters() {
        compose.setContent {
            Themed(AppLang.EN) { HomeScreen(premiumHome(EvidenceState(max = 3)).copy(theirsOpen = true), {}, {}, {}) }
        }
        compose.onAllNodesWithTag(EvidenceTags.ADD).assertCountEquals(2)
        compose.onAllNodesWithTag(HomeTags.COUNTER).assertCountEquals(1)
    }


    @Test
    fun home_eachBoxShowsOnlyItsOwnImages() {
        val items = listOf(EvidenceItem("ev1", 1, EvidenceStatus.OK, token = "t"))
        val state = premiumHome(EvidenceState(max = 3)).copy(
            theirsOpen = true,
            more = listOf(ExtraSide("c")),
            otherEvidence = listOf(EvidenceState(max = 3), EvidenceState(items, max = 3), EvidenceState(max = 3)),
        )
        compose.setContent { Themed(AppLang.EN) { HomeScreen(state, {}, {}, {}) } }
        compose.onAllNodesWithTag(EvidenceTags.ADD).assertCountEquals(3)
        compose.onAllNodesWithTag(EvidenceTags.item(1)).assertCountEquals(1)
        val row = compose.onNodeWithTag(EvidenceTags.item(1)).fetchSemanticsNode().boundsInRoot
        val c = compose.onNodeWithTag(HomeTags.side(Side.C)).fetchSemanticsNode().boundsInRoot
        val b = compose.onNodeWithTag(HomeTags.OTHER).fetchSemanticsNode().boundsInRoot
        assertTrue("the image sits in box C", row.top >= c.bottom && row.top > b.bottom)
    }
    @Test
    fun home_checking_showsTheStatusLine() {
        compose.setContent {
            Themed(AppLang.EN) { HomeScreen(premiumHome(EvidenceState(max = 3)).copy(checking = true), {}, {}, {}) }
        }
        compose.onNodeWithTag(HomeTags.STATUS).assertTextContains(en.tierChecking)
        compose.onNodeWithTag(HomeTags.SUBMIT).assertIsNotEnabled()
    }

    @Test
    fun pricing_noFreePlan_buyButtonsSayComingSoon_andWhatIsLeftShows() {
        compose.setContent {
            Themed(AppLang.EN) {
                PricingScreen(PricingInfo(), Features(true, true), signedIn = true, signInOffered = true, entitlement = me("subscriber").entitlement, onBack = {}, onSignIn = {})
            }
        }
        compose.onAllNodesWithTag(PricingTags.BUY).assertCountEquals(3)
        compose.onAllNodesWithText(en.pricingComingSoon).assertCountEquals(3)
        compose.onNodeWithTag(PricingTags.STATUS).assertExists()
        compose.onNodeWithText(en.appPricingHeadlineMember).assertExists()
        compose.onNodeWithText(en.appPricingSubMember).assertExists()
        compose.onAllNodesWithText(en.appPricingHeadline).assertCountEquals(0)
        compose.onNodeWithText(en.appBalanceMonthly("23", me("subscriber").entitlement!!.subscription!!.cap.toString())).assertExists()
        compose.onNodeWithText(en.pricingPremiumF6).assertExists()
        compose.onNodeWithText("$7.50").assertExists()
        compose.onNodeWithText("1 verdict").assertExists()
        compose.onNodeWithText("35 verdicts a month").assertExists()
        compose.onAllNodesWithTag(PricingTags.SIGN_IN).assertCountEquals(0)
    }

    @Test
    fun pricing_creditsBesideThePlan_areCountedOnce() {
        val sub = me("subscriber").entitlement!!.subscription!!
        var entitlement by mutableStateOf(me("subscriber").entitlement!!.copy(credits = 3))
        compose.setContent {
            Themed(AppLang.EN) {
                PricingScreen(PricingInfo(), Features(true, true), signedIn = true, signInOffered = true, entitlement = entitlement, onBack = {}, onSignIn = {})
            }
        }
        compose.onNodeWithText("${en.accountCredits}: 3").assertExists()

        entitlement = entitlement.copy(subscription = sub.copy(used = sub.cap))
        compose.onNodeWithText(en.appBalanceLeft(3)).assertExists()
        compose.onAllNodesWithText("${en.accountCredits}: 3").assertCountEquals(0)
    }

    @Test
    fun pricing_signedOut_offersSignIn_andTheExtrasOnOffer() {
        compose.setContent {
            Themed(AppLang.EN) {
                androidx.compose.foundation.layout.Column {
                    PricingScreen(PricingInfo(purchasesEnabled = true), Features(true, true), false, true, null, null, {}, store = StoreUi(available = true))
                }
            }
        }
        compose.onNodeWithTag(PricingTags.SIGN_IN).assertExists()
        compose.onAllNodesWithTag(PricingTags.STATUS).assertCountEquals(0)
        compose.onNodeWithText(en.appPricingHeadline).assertExists()
        compose.onNodeWithText(en.pricingPremiumF6).assertExists()
        compose.onAllNodesWithTag(PricingTags.BUY).assertCountEquals(3)
        compose.onAllNodesWithText(en.pricingComingSoon).assertCountEquals(0)
    }

    private val storeOffers = mapOf(
        "pack_1" to StoreOffer("pack_1", "TRY 44.99", 44_990_000, "TRY"),
        "pack_10" to StoreOffer("pack_10", "TRY 329.99", 329_990_000, "TRY"),
        "monthly" to StoreOffer("monthly", "TRY 649.99", 649_990_000, "TRY"),
    )

    @Test
    fun pricing_noSdkKey_staysComingSoon_evenWithPurchasesOn() {
        compose.setContent {
            Themed(AppLang.EN) {
                PricingScreen(
                    PricingInfo(purchasesEnabled = true), Features(true, true), true, true, me("credits7").entitlement, null, {},
                    store = StoreUi(available = false, offers = storeOffers),
                )
            }
        }
        compose.onAllNodesWithText(en.pricingComingSoon).assertCountEquals(3)
        compose.onAllNodesWithText("TRY 44.99").assertCountEquals(0)
        compose.onNodeWithText(en.pricingNote).assertExists()
    }

    @Test
    fun pricing_storeReady_showsStorePricesOnTheButtons_andBuysThatProduct() {
        val bought = mutableListOf<String>()
        compose.setContent {
            Themed(AppLang.EN) {
                PricingScreen(
                    PricingInfo(purchasesEnabled = true), Features(true, true), true, true, me("credits7").entitlement, null, {},
                    store = StoreUi(available = true, offers = storeOffers),
                    onBuy = { bought += it },
                )
            }
        }
        compose.onAllNodesWithText(en.pricingComingSoon).assertCountEquals(0)
        // The button carries the store's price; the column beside it drops the repeat.
        compose.onAllNodesWithText("TRY 44.99").assertCountEquals(1)
        compose.onAllNodesWithText("TRY 649.99").assertCountEquals(1)
        compose.onAllNodesWithTag(PricingTags.BUY)[0].assertTextEquals("TRY 44.99")
        compose.onAllNodesWithTag(PricingTags.BUY)[2].assertTextEquals("TRY 649.99")
        compose.onAllNodesWithText(en.pricingPerVerdict("TRY 44.99")).assertCountEquals(0)
        compose.onAllNodesWithText("$1.00").assertCountEquals(0)
        // The "prices in USD, payments not open" footnote goes once the store sells.
        compose.onAllNodesWithText(en.pricingNote).assertCountEquals(0)
        compose.onAllNodesWithTag(PricingTags.BUY)[0].assertIsEnabled().performClick()
        compose.onAllNodesWithTag(PricingTags.BUY)[2].performScrollTo().performClick()
        assertEquals(listOf("pack_1", "monthly"), bought)
        compose.onAllNodesWithTag(PricingTags.NOTICE).assertCountEquals(0)
    }

    @Test
    fun pricing_storeReady_butSignedOut_asksForSignInInsteadOfBuying() {
        val bought = mutableListOf<String>()
        var signIns = 0
        compose.setContent {
            Themed(AppLang.EN) {
                PricingScreen(
                    PricingInfo(purchasesEnabled = true), Features(true, true), false, true, null, null, { signIns++ },
                    store = StoreUi(available = true, offers = storeOffers),
                    onBuy = { bought += it },
                )
            }
        }
        compose.onAllNodesWithText("TRY 44.99").assertCountEquals(0)
        compose.onAllNodesWithTag(PricingTags.BUY)[0].assertIsEnabled().performClick()
        assertEquals(1, signIns)
        assertEquals(emptyList<String>(), bought)
    }

    @Test
    fun pricing_buying_showsTheSpinnerLabel_andHoldsTheOtherButtons() {
        compose.setContent {
            Themed(AppLang.EN) {
                PricingScreen(
                    PricingInfo(purchasesEnabled = true), Features(true, true), true, true, me("credits7").entitlement, null, {},
                    store = StoreUi(available = true, offers = storeOffers, buying = "pack_10"),
                )
            }
        }
        compose.onNodeWithText(en.appPurchaseBuying).assertExists()
        compose.onAllNodesWithTag(PricingTags.BUY)[0].assertIsNotEnabled()
        compose.onAllNodesWithTag(PricingTags.BUY)[2].assertIsNotEnabled()
    }

    @Test
    fun pricing_notices_sayWhatHappened() {
        var store by mutableStateOf(StoreUi(available = true, offers = storeOffers, notice = PurchaseController.Notice.ARRIVING))
        compose.setContent {
            Themed(AppLang.EN) {
                PricingScreen(
                    PricingInfo(purchasesEnabled = true), Features(true, true), true, true, me("credits7").entitlement, null, {},
                    store = store,
                )
            }
        }
        compose.onNodeWithText(en.appPurchaseSuccess).assertExists()
        store = store.copy(notice = PurchaseController.Notice.ARRIVED)
        compose.onNodeWithText(en.appPurchaseSuccess).assertExists()
        store = store.copy(notice = PurchaseController.Notice.SLOW)
        compose.onNodeWithText(en.appPurchaseSlow, substring = true).assertExists()
        store = store.copy(notice = PurchaseController.Notice.FAILED)
        compose.onNodeWithText(en.appPurchaseFailed).assertExists()
        store = store.copy(notice = null, subscriptionPending = true)
        compose.onNodeWithText(en.appPurchasePending).assertExists()
        store = store.copy(subscriptionPending = false)
        compose.onAllNodesWithTag(PricingTags.NOTICE).assertCountEquals(0)
    }

    @Test
    fun settings_restoreRow_signedOut_asksForSignIn() {
        var signIns = 0
        var restores = 0
        compose.setContent {
            Themed(AppLang.EN) {
                SettingsScreen(
                    LangPref.SYSTEM, "0.1.0", {}, {}, "https://okjudge.com",
                    restore = RestoreUi(),
                    onSignIn = { signIns++ },
                    onRestore = { restores++ },
                )
            }
        }
        compose.onNodeWithTag(SettingsTags.RESTORE).performClick()
        assertEquals(1, signIns)
        assertEquals(0, restores)
    }

    @Test
    fun settings_restoreRow_showsWhenTheStoreIsReady_andReportsTheResult() {
        var restore by mutableStateOf<RestoreUi?>(null)
        var taps = 0
        compose.setContent {
            Themed(AppLang.EN) {
                SettingsScreen(
                    LangPref.SYSTEM, "0.1.0", {}, {}, "https://okjudge.com",
                    account = Account.State.SignedIn(me("credits7")),
                    restore = restore,
                    onRestore = { taps++ },
                )
            }
        }
        compose.onAllNodesWithTag(SettingsTags.RESTORE).assertCountEquals(0)
        restore = RestoreUi()
        compose.onNodeWithTag(SettingsTags.RESTORE).assertTextContains(en.appPurchaseRestore).performClick()
        assertEquals(1, taps)
        restore = RestoreUi(working = true)
        compose.onNodeWithTag(SettingsTags.RESTORE).assertIsNotEnabled()
        restore = RestoreUi(notice = PurchaseController.RestoreNotice.DONE)
        compose.onNodeWithTag(SettingsTags.RESTORE_NOTE).assertTextContains(en.appPurchaseRestoreDone)
        restore = RestoreUi(notice = PurchaseController.RestoreNotice.NONE)
        compose.onNodeWithTag(SettingsTags.RESTORE_NOTE).assertTextContains(en.appPurchaseRestoreNone)
        restore = RestoreUi(notice = PurchaseController.RestoreNotice.FAILED)
        compose.onNodeWithTag(SettingsTags.RESTORE_NOTE).assertTextContains(en.appPurchaseFailed)
    }

    @Test
    fun purchaseStrings_followTheAppLanguage() {
        val tr = UiTestSupport.s(AppLang.TR)
        assertEquals("Satın alımları geri yükle", tr.appPurchaseRestore)
        assertEquals("Restore purchases", en.appPurchaseRestore)
    }

    private fun premiumOutcome(): VerdictOutcome =
        WireJson.decodeVerdictResponse(Fixtures.verdicts["premiumVerdictResponse"]!!.jsonObject["response"].toString())

    @Test
    fun premiumVerdict_showsFactCheck() {
        val outcome = premiumOutcome()
        compose.setContent {
            Themed(AppLang.EN) {
                SampleVerdict(outcome, AppLang.EN, Modifier.verticalScroll(rememberScrollState()).padding(16.dp))
            }
        }
        compose.onNodeWithText(en.factcheckTitle).assertExists()
        compose.onNodeWithText(en.factcheckStatusSupported.uppercase(Locale.US)).assertExists()
        compose.onNodeWithText("example.com").assertExists()
    }

    private fun caseVerdict(view: String): VerdictOutcome {
        val v = Fixtures.verdicts["cases"]!!.jsonObject["views"]!!.jsonObject[view]!!.jsonObject
        val verdicts = v["verdicts"]!! as kotlinx.serialization.json.JsonArray
        val last = verdicts.last().jsonObject
        return VerdictOutcome(
            id = last["id"]!!.jsonPrimitive.content,
            result = WireJson.decodeResult(last["result"]!!),
            nameMap = Fixtures.nameMap(v["names"]!!),
        )
    }

    @Test
    fun twoSidedVerdict_showsAgreedDisputedAndWhatWouldChangeIt() {
        val outcome = caseVerdict("appeal_overturned")
        compose.setContent {
            Themed(AppLang.EN) { SampleVerdict(outcome, AppLang.EN, Modifier.verticalScroll(rememberScrollState()).padding(16.dp)) }
        }
        compose.onNodeWithText(en.twoSidedAgreed).assertExists()
        compose.onNodeWithText(en.twoSidedDisputed).assertExists()
        compose.onNodeWithText(en.twoSidedDecisive.uppercase(Locale.US)).assertExists()
        compose.onNodeWithText(en.twoSidedFindingSelf).assertExists()
        compose.onNodeWithText(en.twoSidedFindingUnsettled).assertExists()
        compose.onNodeWithText(en.twoSidedWouldChange).assertExists()
        compose.onNodeWithText(en.evidenceUsed("0", "1"), substring = true).assertExists()
        compose.onNodeWithText(en.appealOutcomeOverturned).assertExists()
        compose.onNodeWithText(en.appealBy("Sam")).assertExists()
        compose.onNodeWithText("/5", substring = true).assertDoesNotExist()
    }

    @Test
    fun judging_helperFollowsTheCaseTier() {
        val view = com.okjudge.judge.core.model.CaseView.serializer().let {
            WireJson.json.decodeFromString(it, Fixtures.verdicts["cases"]!!.jsonObject["views"]!!.jsonObject["judging"].toString())
        }
        var tier by mutableStateOf("free")
        compose.setContent {
            Themed(AppLang.EN) {
                com.okjudge.judge.ui.cases.CaseScreen(
                    com.okjudge.judge.ui.cases.CaseViewModel.preview(view.copy(tier = tier)),
                    evidenceOn = false, actions = com.okjudge.judge.ui.cases.CaseActions(), reducedMotion = true,
                )
            }
        }
        compose.onNodeWithText(en.thinkingHelper).assertExists()
        tier = "premium"
        compose.waitForIdle()
        compose.onNodeWithText(en.thinkingHelper).assertDoesNotExist()
    }

    @Test
    fun judging_logTicksOffWhatCameBefore() {
        compose.setContent {
            Themed(AppLang.EN) {
                JudgingScreen(done = false, result = null, startedAt = 0, reducedMotion = true, onFinished = {}, onCancel = {})
            }
        }
        // Long past the last wait, so every line of the story is in the log.
        compose.onNodeWithText(en.storyNames, useUnmergedTree = true).assertExists()
        compose.onNodeWithText(en.storyCrux, useUnmergedTree = true).assertExists()
        compose.onNodeWithText(en.storyRuling, useUnmergedTree = true).assertExists()
        compose.onNodeWithTag(JudgingTags.CAPTION).assertExists()
    }
}
