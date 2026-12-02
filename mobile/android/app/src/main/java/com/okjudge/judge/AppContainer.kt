package com.okjudge.judge

import android.content.Context
import com.okjudge.judge.core.analytics.Analytics
import com.okjudge.judge.core.analytics.DeviceIdentity
import com.okjudge.judge.core.api.JudgeApi
import com.okjudge.judge.core.api.TokenStore
import com.okjudge.judge.core.feedback.Agreement
import com.okjudge.judge.core.feedback.Consent
import com.okjudge.judge.core.feedback.DataExport
import com.okjudge.judge.core.auth.Account
import com.okjudge.judge.core.auth.AgeHoldStore
import com.okjudge.judge.core.auth.ParentConsent
import com.okjudge.judge.core.auth.AgeCheck
import com.okjudge.judge.core.cases.CaseNamesStore
import com.okjudge.judge.core.cases.PrefsCaseNames
import com.okjudge.judge.core.auth.ApplePendingStore
import com.okjudge.judge.core.auth.AppleReturns
import com.okjudge.judge.core.auth.CredentialManagerGoogle
import com.okjudge.judge.core.auth.CustomTabApple
import com.okjudge.judge.core.auth.KeystoreTokenStore
import com.okjudge.judge.core.auth.LastSignInStore
import com.okjudge.judge.core.auth.PlayAgeSignals
import com.okjudge.judge.core.data.DataStoreSettings
import com.okjudge.judge.core.data.HistoryDb
import com.okjudge.judge.core.data.HistoryRepository
import com.okjudge.judge.core.data.RoomHistoryRepository
import com.okjudge.judge.core.data.SettingsStore
import com.okjudge.judge.core.display.ExampleBook
import com.okjudge.judge.core.display.VenueBook
import com.okjudge.judge.core.purchases.PurchaseController
import com.okjudge.judge.core.push.FirebaseTokens
import com.okjudge.judge.core.push.PushClient
import com.okjudge.judge.core.push.PushPermission
import com.okjudge.judge.core.push.ReleasePending
import com.okjudge.judge.core.purchases.PurchaseGateway
import com.okjudge.judge.core.purchases.RevenueCatGateway
import com.okjudge.judge.core.session.Draft
import com.okjudge.judge.core.session.hasText
import com.okjudge.judge.core.session.PrefsDraft
import com.okjudge.judge.core.session.PrefsPending
import com.okjudge.judge.core.session.VerdictFlow
import com.okjudge.judge.i18n.AppLang
import com.okjudge.judge.i18n.LocalizedStrings
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import okhttp3.ConnectionPool
import okhttp3.OkHttpClient
import java.io.File
import java.util.concurrent.TimeUnit

/** Build-time configuration (BuildConfig, set from `judge.*` Gradle properties). */
data class AppConfig(
    val apiBaseUrl: String,
    val shareBaseUrl: String,
    val googleServerClientId: String,
    /** Public RevenueCat SDK key; empty turns store purchases off. */
    val revenueCatApiKey: String = "",
    /** Sentry DSN for crash reports; empty means Sentry never starts. */
    val sentryDsn: String = "",
    val versionName: String,
    val versionCode: Int,
) {
    val userAgent: String get() = "Judge-Android/$versionName ($versionCode)"

    companion object {
        fun fromBuildConfig() = AppConfig(
            apiBaseUrl = BuildConfig.API_BASE_URL,
            shareBaseUrl = BuildConfig.SHARE_BASE_URL.ifBlank { BuildConfig.API_BASE_URL },
            googleServerClientId = BuildConfig.GOOGLE_SERVER_CLIENT_ID,
            revenueCatApiKey = BuildConfig.REVENUECAT_API_KEY,
            sentryDsn = BuildConfig.SENTRY_DSN,
            versionName = BuildConfig.VERSION_NAME,
            versionCode = BuildConfig.VERSION_CODE,
        )
    }
}

/**
 * Manual dependency wiring: lazy singletons created once per process in
 * [JudgeApp].
 */
class AppContainer(context: Context, val config: AppConfig = AppConfig.fromBuildConfig()) {
    private val appContext = context.applicationContext

    val appScope: CoroutineScope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

    /** The language in use, set by the root composable; view models read it at call time. */
    @Volatile var appLang: AppLang = AppLang.EN

    val strings: LocalizedStrings by lazy { LocalizedStrings(appContext) }

    val tokenStore: TokenStore by lazy { KeystoreTokenStore(appContext) }

    // Idle connections go before a server's own keep-alive timeout (Node's is 5 s) can reset them under a request that must not be replayed.
    val okHttp: OkHttpClient by lazy {
        OkHttpClient.Builder().connectionPool(ConnectionPool(5, 4, TimeUnit.SECONDS)).build()
    }

    private val identity by lazy { DeviceIdentity.prefs(appContext) }

    private val deviceId: String by lazy { DeviceIdentity.deviceId(appContext, identity) }

    val api: JudgeApi by lazy {
        JudgeApi(
            baseUrl = config.apiBaseUrl,
            client = okHttp,
            userAgent = config.userAgent,
            tokenStore = tokenStore,
            onSignedOut = {
                agreement.cancel()
                account.onSessionExpired()
            },
            deviceId = deviceId,
            onAgeGate = { account.onAgeGate(it) },
            askAgreement = { agreement.ask() },
        )
    }

    /** Usage events for POST /api/v1/events; [start] feeds it the setting and the server's switch. */
    val analytics: Analytics by lazy {
        Analytics(
            transport = api::sendEvents,
            context = DeviceIdentity.context(config, identity, deviceId),
            file = File(appContext.filesDir, "analytics-queue.json"),
            scope = appScope,
        )
    }

    val consent: Consent by lazy { Consent(api, appScope) }

    val agreement: Agreement by lazy { Agreement(api, appScope) }

    val dataExport: DataExport by lazy { DataExport(api, appScope) }

    /** What happens to the activity while Apple's sign-in is open in the browser. */
    val appleReturns = AppleReturns()

    val account: Account by lazy {
        Account(api, tokenStore, CredentialManagerGoogle(config.googleServerClientId), appScope, ageSignals = PlayAgeSignals(appContext),
            storeCountry = { purchaseGateway?.storeCountry() }, apple = CustomTabApple(appleReturns),
            applePending = ApplePendingStore.Prefs(appContext.getSharedPreferences(ApplePendingStore.FILE, Context.MODE_PRIVATE)),
            ageHold = AgeHoldStore.Prefs(appContext.getSharedPreferences(AgeHoldStore.FILE, Context.MODE_PRIVATE)))
    }

    val push: PushClient by lazy {
        PushClient(
            tokens = FirebaseTokens(),
            active = { account.pushActive },
            allowed = { PushPermission.enabled(appContext) },
            register = { token, locale -> api.registerPushDevice(token, config.versionName, locale) },
            locale = { appLang.tag },
            prepare = { PushPermission.ensureChannel(appContext, strings.of(appLang).notifyChannel) },
            pending = ReleasePending.Prefs(appContext.getSharedPreferences("push", Context.MODE_PRIVATE)),
        )
    }

    val parentConsent: ParentConsent by lazy { ParentConsent(api) { account.refresh() } }

    private val db: HistoryDb by lazy { HistoryDb.create(appContext) }

    val history: HistoryRepository by lazy { RoomHistoryRepository(db) }

    private val _historyUser = MutableStateFlow<String?>(null)

    /**
     * Whose Verdicts list the phone shows: the signed-in account once /me
     * names it; at launch, until then, the account /me last named for the
     * same session token, so it shows offline. Null signed out.
     */
    val historyUser: StateFlow<String?> = _historyUser.asStateFlow()

    /** Emits when the user signs out or deletes the account, for screens holding typed text. */
    val accountEnded = MutableSharedFlow<Unit>(extraBufferCapacity = 1)

    /** Emits when Home's form is emptied: sign-out, deletion, or an expired session whose draft is put aside. */
    val formCleared = MutableSharedFlow<Unit>(extraBufferCapacity = 1)

    /** What Home shows right now, text or not, kept by Home itself; null when it is empty or not there. */
    @Volatile var liveForm: Draft? = null

    /** The draft that came back for the person who is known again. */
    val formRestored = MutableSharedFlow<Draft>(extraBufferCapacity = 1)

    /** Emits the account id (null when not known) each time an account is left, expiry included. */
    val accountLeft = MutableSharedFlow<String?>(extraBufferCapacity = 1)

    // OWNER is the account last known; GEN counts every time Home's form was emptied, so a form saved before that is not brought back.
    private val draftOwner = appContext.getSharedPreferences("draft_owner", Context.MODE_PRIVATE)

    val formGeneration: Int get() = draftOwner.getInt(GEN, 0)

    private val stash = PrefsDraft(appContext.getSharedPreferences("draft_stash", Context.MODE_PRIVATE))

    val drafts: PrefsDraft by lazy { PrefsDraft(appContext.getSharedPreferences("home_draft", Context.MODE_PRIVATE)) }

    val settings: SettingsStore by lazy { DataStoreSettings(appContext) }

    val lastSignIn: LastSignInStore by lazy { LastSignInStore(appContext.getSharedPreferences(LastSignInStore.FILE, Context.MODE_PRIVATE)) }

    val examples: ExampleBook by lazy {
        ExampleBook(appContext.assets, appContext.getSharedPreferences(ExampleBook.FILE, Context.MODE_PRIVATE))
    }

    val venues: VenueBook by lazy {
        VenueBook(appContext.assets, appContext.getSharedPreferences(VenueBook.FILE, Context.MODE_PRIVATE))
    }

    /** The owner's real names per two-sided case, on this phone only. */
    val caseNames: CaseNamesStore by lazy { PrefsCaseNames(appContext) }

    /** Null without an SDK key: no store in this build. */
    val purchaseGateway: PurchaseGateway? by lazy { RevenueCatGateway.createOrNull(appContext, config.revenueCatApiKey) }

    val purchases: PurchaseController by lazy {
        PurchaseController(
            purchaseGateway, account.state, refreshAccount = { account.refresh() }, scope = appScope,
            onBought = { analytics.track("purchase_completed") },
            ageRefusal = { account.ageRefusal() },
            syncRestored = { account.syncPurchases() },
            onStoreReady = { account.settleStoreCountry() },
        )
    }

    /** Keeps the Verdicts cache with the session: signing out (or deleting the account) takes the account's rows off the phone. */
    fun start() {
        // A put-aside draft older than a day is gone, like any draft; its owner marker goes with it.
        stash.load()
        account.onEndedByUser = {
            agreement.cancel()
            history.forgetAccounts()
            drafts.save(null)
            caseNames.clear()
            stash.save(null)
            draftOwner.edit().remove(OWNER).putInt(GEN, formGeneration + 1).apply()
            formCleared.tryEmit(Unit)
            accountEnded.tryEmit(Unit)
        }
        account.onDeleted = { lastSignIn.clear() }
        account.onLeaving = {
            push.reset()
            analytics.dropHeld()
            parentConsent.clear()
            dataExport.clear()
            verdictFlow.cancel()
            history.dropHeld()
            accountLeft.tryEmit(_historyUser.value)
            putAside(liveForm ?: drafts.load())
        }
        account.onSignedIn = { analytics.track("sign_in_completed") }
        appScope.launch { account.ageChecking.collect { if (!it) purchases.ageHoldEnded() } }
        appScope.launch { combine(settings.usageStats, account.statsLocked, AgeCheck::usageStatsOn).collect { analytics.allowed = it } }
        appScope.launch {
            // A verdict accepted before the app was killed shows up on the judging screen.
            account.state.first { it is Account.State.SignedIn }
            verdictFlow.resume()
        }
        appScope.launch {
            // A token is made only while signed in; leaving the account drops it from this phone.
            combine(account.state, account.providers) { state, _ -> state }.collect { state ->
                when (state) {
                    is Account.State.SignedIn -> push.accountChanged(true)
                    Account.State.SignedOut -> push.accountChanged(false)
                    Account.State.Loading -> Unit
                }
            }
        }
        appScope.launch {
            account.providers.collect { (it as? Account.Providers.Ready)?.let { ready -> analytics.setServerOn(ready.config.features.analytics) } }
        }
        appScope.launch {
            var launching = true
            account.state.collect { state ->
                when (state) {
                    Account.State.Loading -> return@collect
                    Account.State.SignedOut -> {
                        history.setAccount(null)
                        _historyUser.value = null
                    }
                    is Account.State.SignedIn -> {
                        val id = state.me?.user?.id
                        if (id != null) {
                            history.setAccount(id)
                            _historyUser.value = id
                            accountKnown(id)
                        } else if (launching) {
                            val known = tokenStore.user()
                            history.setAccount(known)
                            _historyUser.value = known
                            known?.let(::accountKnown)
                        }
                    }
                }
                launching = false
            }
        }
    }

    /**
     * The session ended without the person leaving: what Home shows goes aside if it holds text, tagged with the
     * account it came from ("?" when none was known), and Home starts empty. What is typed from then on belongs
     * to whoever is here.
     */
    fun putAside(draft: Draft?) {
        if (draft != null && draft.hasText) stash.save(draft, draftOwner.getString(OWNER, null) ?: "?")
        draftOwner.edit().remove(OWNER).putInt(GEN, formGeneration + 1).apply()
        drafts.save(null)
        formCleared.tryEmit(Unit)
    }

    /** The account is known: its own draft comes back if Home is still empty; any other put-aside draft is dropped. */
    internal fun accountKnown(id: String) {
        val draft = stash.load()
        if (draft != null) {
            if (stash.owner() == id && drafts.load() == null) {
                drafts.save(draft)
                formRestored.tryEmit(draft)
            }
            stash.save(null)
        }
        draftOwner.edit().putString(OWNER, id).apply()
    }

    val verdictFlow: VerdictFlow by lazy {
        VerdictFlow(
            api, history, appScope,
            onEntitlement = { account.applyEntitlement(it) },
            refreshAccount = { account.refresh() },
            caseNames = caseNames,
            pickVenue = { venues.home.value },
            onSent = venues::renew,
            canSave = { _historyUser.value != null },
            pending = PrefsPending(appContext.getSharedPreferences("pending_verdict", Context.MODE_PRIVATE)),
        )
    }

    private companion object {
        const val OWNER = "owner"
        const val GEN = "generation"
    }
}
