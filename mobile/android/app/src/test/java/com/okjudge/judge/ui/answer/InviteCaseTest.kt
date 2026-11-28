package com.okjudge.judge.ui.answer

import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.okjudge.judge.core.api.JudgeApi
import com.okjudge.judge.core.auth.Routes
import com.okjudge.judge.core.cases.MemoryCaseNames
import com.okjudge.judge.i18n.AppLang
import com.okjudge.judge.ui.Themed
import com.okjudge.judge.ui.UiTestSupport
import com.okjudge.judge.ui.answer.InviteViews.TOKEN
import com.okjudge.judge.ui.answer.InviteViews.str
import com.okjudge.judge.ui.cases.CaseActions
import com.okjudge.judge.ui.cases.CaseScreen
import com.okjudge.judge.ui.cases.CaseTags
import com.okjudge.judge.ui.cases.CaseViewModel
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import mockwebserver3.MockWebServer
import okhttp3.OkHttpClient
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** The case screen for the person who answered an invite: its own texts, no owner actions, their own name. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36], qualifiers = "en-rUS-w393dp-h852dp")
@OptIn(ExperimentalCoroutinesApi::class)
class InviteCaseTest {
    @get:Rule
    val compose = createComposeRule()

    private val en = UiTestSupport.s(AppLang.EN)
    private lateinit var server: MockWebServer
    private val routes = Routes()

    @Before
    fun setUp() {
        Dispatchers.setMain(Dispatchers.Unconfined)
        server = MockWebServer()
        server.dispatcher = routes
        server.start()
    }

    @After
    fun tearDown() {
        server.close()
        Dispatchers.resetMain()
    }

    private fun show(vararg over: Pair<String, kotlinx.serialization.json.JsonElement>) {
        val state = CaseViewModel.preview(InviteViews.view(*InviteViews.answered(*over)))
        compose.setContent { Themed(AppLang.EN) { CaseScreen(state, evidenceOn = false, actions = CaseActions(), reducedMotion = true) } }
    }

    @Test
    fun failed_saysTheInviterCanTryAgain_withNoRetryButton() {
        show("status" to str("failed"))
        compose.onNodeWithText(en.respondFailed).assertExists()
        compose.onNodeWithTag(CaseTags.RETRY).assertDoesNotExist()
    }

    @Test
    fun expired_saysTheInviteExpired_withNoStartOver() {
        show("status" to str("expired"))
        compose.onNodeWithText(en.respondExpired).assertExists()
        compose.onNodeWithTag(CaseTags.START_OVER).assertDoesNotExist()
    }

    @Test
    fun removing_asksWithTheRespondentText() {
        show()
        compose.onNodeWithTag(CaseTags.REMOVE).performClick()
        compose.onNodeWithText(en.respondRemoveConfirm).assertExists()
    }

    @Test
    fun theDisplayName_goesToTheRespondRoute_andStartsFromTheOwnSide() = runBlocking {
        val view = InviteViews.json(
            *InviteViews.answered(
                "display" to Json.parseToJsonElement("""{"namesVisible":true,"a":"Alex","b":"Sam"}"""),
            ),
        )
        routes.on("PATCH /api/v1/respond/$TOKEN/display", Routes.json(200, """{"case":$view}"""))
        val vm = CaseViewModel(
            "case0000001", JudgeApi(server.url("/").toString(), OkHttpClient(), "ua"), MemoryCaseNames(),
            invite = TOKEN, first = InviteViews.view(*InviteViews.answered("display" to Json.parseToJsonElement("""{"namesVisible":true,"a":"Alex","b":"Sam"}"""))),
        )
        // Saving without typing sends the viewer's own side (B), not the owner's name.
        vm.saveDisplayName()
        withTimeout(5_000) { vm.state.first { it.namesSaved } }
        val body = Json.parseToJsonElement(routes.requestsTo("PATCH /api/v1/respond/$TOKEN/display".removePrefix("PATCH ").let { "PATCH $it" })[0].body!!.utf8()).jsonObject
        assertEquals("Sam", body["displayName"]!!.jsonPrimitive.content)
        assertEquals(0, routes.requestsTo("PATCH /api/v1/cases/case0000001/display").size)
    }
}
