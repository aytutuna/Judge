#if DEBUG
import Foundation
import SwiftData

/// Debug builds only: deterministic app states for screenshots, rendered
/// from mobile/shared/fixtures/verdicts.json (bundled into Debug builds
/// only) with no network.
///
/// Launch argument: `-JudgeScreenshotState <screen>:<lang>`, where screen is
/// `home` (signed in, so the link and "Add context" show),
/// `home-example` (both sides filled by "Try an example"),
/// `home-error`, `judging`, `judging-plain` (the same with Gamify off),
/// `settings`, `signin`, `signin-code`,
/// `account` (Settings, signed in), `verdict/<sample>` (a key of `verdictResponses` or `manySidedResponses`,
/// opened as a saved verdict), `verdict-thread` (a fresh verdict, as the
/// judging cover hands over to it), `verdict-context`, `verdict-context-locked` and
/// `verdict-context-limit` (the writer's "Add context" form, its Premium
/// lock and the limit note), or an account state: `balance/welcome` (signed
/// in with a new account's free verdict), `balance/none` (signed in, the
/// monthly allowance used up), `pricing`, `pricing-store` (store prices on
/// the buy buttons), `pricing-buy` (the same, scrolled to the cards), `clarify` (the
/// questions), `evidence` (picked screenshots in mixed states under the box), `mode-both` (a case being sent),
/// `case-write` and `case-write-answered` (the owner's page of a case the link
/// started, with their side still to write, before and after the other side),
/// `menu` (the side menu open over the New page, signed in, with the
/// account's verdicts and links: waiting, thinking, your turn, ready either
/// way, an answered case, and a phone-only verdict) or `case/<state>`: the owner's
/// case page for a key of `cases.views` or one of the short names `awaiting`,
/// `judging`, `judged`, `one-sided`, `appeal`, `appeal-judging`, `failed`,
/// `expired`, `removed` (Turkish takes the `_tr` view when there is one);
/// `friends` (Settings > Friends with a profile, requests, a case and friends),
/// `friends-join` (no profile yet), `friends-add` (the Add a friend sheet with a
/// person found), `friends-send` (the Send to a friend sheet), `notifications`,
/// `blocked`, `upgrade` (no plan, store prices), `billing`, `billing-cancelling`,
/// `usage` (a subscriber, 21 of 35 used) and `report` (the report sheet over a
/// saved verdict, a reason picked and a note typed);
/// lang is `en` or `tr`. A trailing `:dark` draws the state in the dark
/// appearance.
/// Examples: `home:tr`, `verdict/win_a_self:tr`, `balance/none:en`, `case/judged:en`,
/// `verdict-thread:en:dark`, `friends:tr`, `notifications:en:dark`.
///
/// The state runs on an in-memory history store and a separate defaults
/// suite, so it never touches the real data, and the API points at a closed
/// local port, so nothing reaches a server.
struct ScreenshotState {
    enum Screen: Equatable {
        case home
        case homeExample
        case homeError
        case judging
        case judgingPlain
        case verdict(sample: String)
        case verdictThread
        /// The writer's gate: nil allows the form, else why not.
        case verdictContext(blockedBy: String?)
        case settings
        case signIn
        case signInCode
        case account
        case balanceWelcome
        case balanceNone
        case pricing
        case pricingStore
        case pricingBuy
        case clarify
        case evidence
        case modeBoth
        case caseWrite(answered: Bool)
        case menu
        case caseDetail(view: String)
        case ageDate
        case ageConfirm
        case ageBlocked
        case deleteAlert(reauth: Bool)
        case settingsTeen
        case friends
        case friendsJoin
        case friendsAdd
        case friendsSend
        case notifications
        case blocked
        case upgrade
        case billing(cancelling: Bool)
        case usage
        case report
    }

    /// The sheet FriendsView opens at once (screenshots only).
    enum FriendsSheet { case add, send }

    /// Seeds for pages that build their own model (screenshots only).
    nonisolated(unsafe) static var friendsSheet: FriendsSheet?
    nonisolated(unsafe) static var addFriendFound: FriendHit?
    nonisolated(unsafe) static var sentDeliveries: [SentDelivery] = []
    nonisolated(unsafe) static var notifySettings: NotifySettings?
    nonisolated(unsafe) static var blocks: [BlockEntry]?
    nonisolated(unsafe) static var billing: BillingInfo?
    nonisolated(unsafe) static var reportTarget: ReportTarget?
    nonisolated(unsafe) static var reportPicked: (reason: ReportReason, note: String)?
    static let sendCaseId = "case000001"

    /// AccountView opens its delete alert at once (screenshots only).
    nonisolated(unsafe) static var deleteAlertOpen = false

    static let argument = "-JudgeScreenshotState"

    let screen: Screen
    let lang: AppLang
    var dark = false

    var tab: RootTab {
        switch screen {
        case .home, .homeExample, .homeError, .judging, .judgingPlain, .verdict, .verdictThread, .verdictContext, .signIn, .signInCode,
             .balanceWelcome, .balanceNone, .pricing, .pricingStore, .pricingBuy, .clarify, .evidence, .modeBoth, .caseWrite, .caseDetail, .menu, .ageDate, .ageConfirm, .ageBlocked:
            return .new
        case .settings, .account, .deleteAlert, .settingsTeen, .friends, .friendsJoin, .friendsAdd, .friendsSend,
             .notifications, .blocked, .upgrade, .billing, .usage:
            return .settings
        case .report: return .new
        }
    }

    static func fromLaunchArguments(_ arguments: [String] = ProcessInfo.processInfo.arguments) -> ScreenshotState? {
        guard let index = arguments.firstIndex(of: argument), arguments.indices.contains(index + 1) else { return nil }
        return parse(arguments[index + 1])
    }

    static func parse(_ raw: String) -> ScreenshotState? {
        let parts = raw.split(separator: ":").map(String.init)
        guard parts.count == 2 || (parts.count == 3 && parts[2] == "dark"),
              let lang = AppLang(rawValue: parts[1]) else { return nil }
        let name = parts[0]
        let screen: Screen
        switch name {
        case "home": screen = .home
        case "home-example": screen = .homeExample
        case "home-error": screen = .homeError
        case "judging": screen = .judging
        case "judging-plain": screen = .judgingPlain
        case "verdict-thread": screen = .verdictThread
        case "verdict-context": screen = .verdictContext(blockedBy: nil)
        case "verdict-context-locked": screen = .verdictContext(blockedBy: "premium_required")
        case "verdict-context-limit": screen = .verdictContext(blockedBy: "appeal_limit")
        case "settings": screen = .settings
        case "signin": screen = .signIn
        case "signin-code": screen = .signInCode
        case "account": screen = .account
        case "balance/welcome": screen = .balanceWelcome
        case "balance/none": screen = .balanceNone
        case "pricing": screen = .pricing
        case "pricing-store": screen = .pricingStore
        case "pricing-buy": screen = .pricingBuy
        case "clarify": screen = .clarify
        case "evidence": screen = .evidence
        case "mode-both": screen = .modeBoth
        case "case-write": screen = .caseWrite(answered: false)
        case "case-write-answered": screen = .caseWrite(answered: true)
        case "menu": screen = .menu
        case "age-date": screen = .ageDate
        case "age-confirm": screen = .ageConfirm
        case "age-blocked": screen = .ageBlocked
        case "delete-alert": screen = .deleteAlert(reauth: false)
        case "delete-alert-reauth": screen = .deleteAlert(reauth: true)
        case "settings-teen": screen = .settingsTeen
        case "friends": screen = .friends
        case "friends-join": screen = .friendsJoin
        case "friends-add": screen = .friendsAdd
        case "friends-send": screen = .friendsSend
        case "notifications": screen = .notifications
        case "blocked": screen = .blocked
        case "upgrade": screen = .upgrade
        case "billing": screen = .billing(cancelling: false)
        case "billing-cancelling": screen = .billing(cancelling: true)
        case "usage": screen = .usage
        case "report": screen = .report
        default:
            if name.hasPrefix("case/") {
                let view = String(name.dropFirst("case/".count))
                guard !view.isEmpty else { return nil }
                screen = .caseDetail(view: Self.caseAliases[view] ?? view)
            } else {
                guard name.hasPrefix("verdict/") else { return nil }
                let sample = String(name.dropFirst("verdict/".count))
                guard !sample.isEmpty else { return nil }
                screen = .verdict(sample: sample)
            }
        }
        return ScreenshotState(screen: screen, lang: lang, dark: parts.count == 3)
    }

    /// An app model holding this state.
    @MainActor
    func makeModel(container: ModelContainer) -> AppModel {
        let suite = "judge.screenshots"
        UserDefaults().removePersistentDomain(forName: suite)
        let defaults = UserDefaults(suiteName: suite) ?? .standard
        let base = AppConfig.load()
        let offline = URL(string: "http://127.0.0.1:9") ?? base.apiBaseURL
        let config = AppConfig(
            apiBaseURL: offline,
            shareBaseURL: base.shareBaseURL,
            version: base.version,
            build: base.build
        )
        var gateway: (any PurchaseGateway)?
        if showsStorePrices { gateway = FixedPurchaseGateway(Self.storeOffers(lang)) }
        let app = AppModel(
            config: config,
            container: container,
            defaults: defaults,
            tokenStore: MemoryTokenStore(),
            persistsDraft: false,
            caseNames: MemoryCaseNamesStore(),
            purchaseGateway: gateway
        )
        app.account.usesNetwork = false
        app.usesNetwork = false
        app.historyList.usesNetwork = false
        app.setLangPreference(.fixed(lang))
        app.setAppearance(dark ? .dark : .light)
        apply(to: app)
        return app
    }

    /// The pages with buy buttons show the store's prices.
    private var showsStorePrices: Bool {
        switch screen {
        case .pricingStore, .pricingBuy, .upgrade, .usage: return true
        default: return false
        }
    }

    @MainActor
    private func apply(to app: AppModel) {
        switch screen {
        case .home:
            premium(app, me: "credits7")
        case .settings:
            break
        case .homeExample:
            if let example = Examples.load(lang).first { app.home.showForScreenshot(example: example) }
        case .homeError:
            app.home.argument = ExampleArgument.all[0].text(lang)
            app.home.showForScreenshot(error: .timeout)
        case .judging:
            app.home.argument = ExampleArgument.all[0].text(lang)
            app.home.showJudgingForScreenshot()
        case .judgingPlain:
            app.home.argument = ExampleArgument.all[0].text(lang)
            app.home.showJudgingForScreenshot()
            app.setGamify(false)
        case .verdict(let sample):
            // Opened as a saved verdict, from history.
            guard let session = ScreenshotFixtures.session(sample) else { return }
            try? app.history.save(session, now: Self.newest)
            app.home.path = [.saved(id: session.id)]
        case .verdictThread:
            guard let session = ScreenshotFixtures.session("win_a_self") else { return }
            app.home.showForScreenshot(thread: session)
        case .verdictContext(let blockedBy):
            // A free account sees the Premium lock.
            premium(app, me: blockedBy == "premium_required" ? "free" : "credits7")
            guard let session = ScreenshotFixtures.session("win_a_self") else { return }
            try? app.history.save(session, now: Self.newest)
            app.appealSeed = (CaseAppealGate(allowed: blockedBy == nil, blockedBy: blockedBy), blockedBy == nil ? Self.context(lang) : "")
            app.home.path = [.saved(id: session.id)]
        case .signIn:
            app.home.argument = ExampleArgument.all[0].text(lang)
            app.account.showForScreenshot(providers: Self.allProviders)
            app.account.isSignInPresented = true
        case .signInCode:
            app.home.argument = ExampleArgument.all[0].text(lang)
            app.account.showForScreenshot(providers: Self.allProviders, step: .code(email: Self.email), email: Self.email)
            app.account.isSignInPresented = true
        case .account:
            app.account.showForScreenshot(
                providers: Self.allProviders,
                info: AccountInfo(
                    user: Viewer(id: "user000001", email: Self.email, name: "Sam"),
                    entitlement: Entitlement(canUsePremium: false, blockedReason: "premium_required", credits: 0)
                )
            )
        case .balanceWelcome:
            app.account.showForScreenshot(
                providers: Self.allProviders,
                info: AccountInfo(
                    user: Viewer(id: "user000001", email: Self.email, name: "Sam"),
                    entitlement: Entitlement(canUsePremium: true, credits: 1)
                ),
                config: ScreenshotFixtures.config("full")
            )
            app.home.argument = ExampleArgument.all[0].text(lang)
        case .balanceNone:
            premium(app, me: "fair_use")
            app.home.argument = ExampleArgument.all[0].text(lang)
        case .pricing:
            premium(app, me: "subscriber")
            app.home.path = [.pricing]
        case .pricingStore, .pricingBuy:
            var config = ScreenshotFixtures.config("full")
            config?.pricing?.purchasesEnabled = true
            app.account.showForScreenshot(providers: Self.allProviders, info: ScreenshotFixtures.me("credits7"), config: config)
            app.purchases.showForScreenshot(offers: Self.storeOffers(lang))
            app.home.path = [.pricing]
            if screen == .pricingBuy { app.pricingScroll = PricingView.packsAnchor }
        case .clarify:
            premium(app, me: "credits7")
            app.home.argument = ExampleArgument.all[0].text(lang)
            app.home.showForScreenshot(questions: ScreenshotFixtures.questions(lang: lang))
        case .evidence:
            premium(app, me: "credits7")
            app.home.argument = ExampleArgument.all[0].text(lang)
            let preview = ScreenshotFixtures.evidencePreview()
            app.home.evidence.showForScreenshot([
                (status: .ok, preview: preview),
                (status: .reading, preview: nil),
                (status: .unreadable, preview: nil),
            ])
        case .modeBoth:
            premium(app, me: "credits7")
            app.home.mode = .both
            app.home.argument = ExampleArgument.all[0].text(lang)
        case .caseWrite(let answered):
            premium(app, me: "credits7")
            guard let view = ScreenshotFixtures.caseView(answered ? "waiting_to_write_answered" : "waiting_to_write") else { return }
            app.seedCase(view)
            app.home.path = [.caseDetail(id: view.id)]
        case .menu:
            premium(app, me: "credits7")
            accountList(app)
            app.menuOpen = true
        case .ageDate, .ageConfirm, .ageBlocked:
            let age = AgeStatus(confirmed: false, blocked: screen == .ageBlocked, teen: false, needsDob: screen != .ageBlocked)
            app.account.showForScreenshot(
                providers: Self.allProviders,
                info: AccountInfo(user: Viewer(id: "user000001", email: Self.email, name: "Sam"), entitlement: Entitlement(canUsePremium: true, credits: 1), age: age),
                config: ScreenshotFixtures.config("full")
            )
            if screen == .ageConfirm {
                app.account.pickDob(Calendar.current.date(byAdding: .year, value: -10, to: Date()) ?? Date())
                Task { await app.account.submitDob() }
            }
        case .deleteAlert(let reauth):
            app.account.showForScreenshot(
                providers: Self.allProviders,
                info: AccountInfo(
                    user: Viewer(id: "user000001", email: Self.email, name: "Sam"),
                    entitlement: Entitlement(canUsePremium: false, blockedReason: "premium_required", credits: 0),
                    age: AgeStatus(confirmed: true),
                    hasPassword: !reauth
                )
            )
            Self.deleteAlertOpen = true
            app.settingsPath = [.account]
        case .settingsTeen:
            app.account.showForScreenshot(
                providers: Self.allProviders,
                info: AccountInfo(
                    user: Viewer(id: "user000001", email: Self.email, name: "Sam"),
                    entitlement: Entitlement(canUsePremium: true, credits: 1),
                    age: AgeStatus(confirmed: true, teen: true)
                ),
                config: ScreenshotFixtures.config("full")
            )
        case .friends, .friendsJoin, .friendsAdd, .friendsSend:
            premium(app, me: "credits7")
            Self.friendsShot(app, screen: screen)
        case .notifications:
            var config = ScreenshotFixtures.config("full")
            config?.features.push = true
            app.account.showForScreenshot(providers: Self.allProviders, info: ScreenshotFixtures.me("credits7"), config: config)
            app.pushPrompt.showForScreenshot(permission: .allowed)
            let on = EventChannels(push: true, email: true)
            let pushOnly = EventChannels(push: true, email: false)
            let emailOnly = EventChannels(push: false, email: true)
            Self.notifySettings = NotifySettings(
                events: [
                    "answered": pushOnly,
                    "verdict": on,
                    "failed": pushOnly,
                    "friend_request": pushOnly,
                    "accepted": pushOnly,
                    "friend_case": emailOnly,
                ],
                badge: true,
                devices: 1
            )
            app.settingsPath = [.notifications]
        case .blocked:
            premium(app, me: "credits7")
            Self.blocks = [
                BlockEntry(id: "blk000001", label: "mira_c", createdAt: "2026-11-20T09:30:00.000Z"),
                BlockEntry(id: "blk000002", label: nil, createdAt: "2026-11-27T18:05:00.000Z"),
            ]
            app.settingsPath = [.blocked]
        case .upgrade:
            storePrices(app, me: "credits7")
            app.settingsPath = [.upgrade]
        case .billing(let cancelling):
            premium(app, me: "subscriber")
            Self.billing = Self.billingInfo(cancelling: cancelling)
            app.settingsPath = [.billing]
        case .usage:
            storePrices(app, me: "subscriber")
            Self.billing = Self.billingInfo(cancelling: false)
            app.settingsPath = [.usage]
        case .report:
            premium(app, me: "credits7")
            guard let session = ScreenshotFixtures.session("win_a_self") else { return }
            try? app.history.save(session, now: Self.newest)
            app.home.path = [.saved(id: session.id)]
            Self.reportTarget = .verdict(id: session.id)
            Self.reportPicked = (.other, lang == .tr ? "Durmasını söyledikten sonra da aynı mesajı göndermeye devam ediyor." : "Keeps sending the same message after being asked to stop.")
        case .caseDetail(let name):
            premium(app, me: "credits7")
            let localized = lang == .tr ? ScreenshotFixtures.caseView(name + "_tr") : nil
            guard let view = localized ?? ScreenshotFixtures.caseView(name) else { return }
            app.seedCase(view)
            app.home.path = [.caseDetail(id: view.id)]
        }
    }

    /// Signed in on a server with purchases on, and the store's prices loaded.
    @MainActor
    private func storePrices(_ app: AppModel, me: String) {
        var config = ScreenshotFixtures.config("full")
        config?.pricing?.purchasesEnabled = true
        app.account.showForScreenshot(providers: Self.allProviders, info: ScreenshotFixtures.me(me), config: config)
        app.purchases.showForScreenshot(offers: Self.storeOffers(lang))
    }

    /// An App Store plan with 21 of 35 verdicts used and 4 extra credits.
    private static func billingInfo(cancelling: Bool) -> BillingInfo {
        BillingInfo(
            plan: BillingPlan(source: "apple", status: cancelling ? "cancelling" : "active", periodEnd: "2026-12-18T12:00:00.000Z", used: 21, cap: 35),
            credits: 4
        )
    }

    /// The Friends area: two requests in, one out, three friends, one case waiting and a code.
    @MainActor
    private static func friendsShot(_ app: AppModel, screen: Screen) {
        let later = "2026-12-20T10:00:00.000Z"
        var overview: [String: Any] = ["friends": [] as [Any], "counts": ["incoming": 0, "casesWaiting": 0]]
        var requests: [String: Any] = ["incoming": [] as [Any], "outgoing": [] as [Any]]
        var cases: [Any] = []
        var code: FriendCodeMade?
        if screen != .friendsJoin {
            overview = [
                "profile": ["username": "sam_w", "displayName": "Sam"],
                "friends": [
                    ["id": "frd000001", "username": "riley_t", "displayName": "Riley", "since": "2026-09-12T10:00:00.000Z"],
                    ["id": "frd000002", "username": "mika_s", "displayName": "Mika", "since": "2026-10-03T14:20:00.000Z"],
                    ["id": "frd000003", "username": "ece_y", "since": "2026-11-09T08:45:00.000Z"],
                ],
                "counts": ["incoming": 2, "casesWaiting": 1],
            ]
            requests = [
                "incoming": [
                    ["id": "req000001", "username": "deniz_k", "displayName": "Deniz", "createdAt": "2026-11-28T09:00:00.000Z", "expiresAt": later],
                    ["id": "req000002", "username": "alex_p", "displayName": "Alex", "via": "code", "createdAt": "2026-11-29T16:10:00.000Z", "expiresAt": later],
                ],
                "outgoing": [
                    ["id": "req000003", "username": "jo_m", "displayName": "Jo", "createdAt": "2026-11-30T11:00:00.000Z", "expiresAt": later],
                ],
            ]
            cases = [
                ["id": "fcs000001", "from": "riley_t", "fromDisplayName": "Riley", "sides": 2, "expiresAt": later, "createdAt": "2026-11-30T20:00:00.000Z"] as [String: Any],
            ]
            code = FriendCodeMade(code: "SAM-7KQ4-M2XD", url: "https://okjudge.com/f/SAM7KQ4M2XD")
        }
        guard let overview = ScreenshotFixtures.decode(FriendsOverview.self, overview),
              let requests = ScreenshotFixtures.decode(FriendRequests.self, requests)
        else { return }
        let waiting = ScreenshotFixtures.decode([FriendCase].self, cases) ?? []
        app.friends.showForScreenshot(overview: overview, requests: requests, cases: waiting, code: code)
        app.settingsPath = [.friends]
        switch screen {
        case .friendsAdd:
            friendsSheet = .add
            addFriendFound = FriendHit(username: "mira_c", displayName: "Mira", relation: .none)
        case .friendsSend:
            friendsSheet = .send
            sentDeliveries = [SentDelivery(id: "dlv000001", friend: "riley_t", friendDisplayName: "Riley")]
        default:
            break
        }
    }

    /// A fixed time, so dated rows read the same in every run.
    private static let newest = Date(timeIntervalSince1970: 1_792_000_000)

    /// The fixture page of the account's list as just loaded (the day after
    /// its newest row), and one older verdict kept only on this phone.
    @MainActor
    private func accountList(_ app: AppModel) {
        guard let page = ScreenshotFixtures.history(), let user = app.account.user?.id else { return }
        try? app.history.setAccount(user)
        try? app.history.apply(page, user: user, above: nil)
        app.historyUser = user
        let loaded = ErrorText.parseISO("2026-10-21T08:00:00.000Z") ?? Self.newest
        app.historyList.showForScreenshot(next: page.next, last: page.items.last, at: loaded)
        guard let session = ScreenshotFixtures.session("win_b_named") else { return }
        try? app.history.setAccount(nil)
        try? app.history.save(session, now: ErrorText.parseISO("2026-10-17T08:00:00.000Z") ?? Self.newest)
    }

    /// Signed in with a fixture account on a server with Premium, cases and
    /// evidence switched on.
    @MainActor
    private func premium(_ app: AppModel, me: String) {
        app.account.showForScreenshot(
            providers: Self.allProviders,
            info: ScreenshotFixtures.me(me),
            config: ScreenshotFixtures.config("full")
        )
    }

    /// Short names for the case views in the screenshot list.
    static let caseAliases: [String: String] = [
        "awaiting": "waiting_for_respondent",
        "one-sided": "judged_one_sided",
        "appeal": "appeal_overturned",
        "appeal-judging": "appeal_judging",
    ]

    /// Store prices as the App Store would show them: US dollars for the
    /// English shots, Turkish lira for the Turkish ones.
    static func storeOffers(_ lang: AppLang) -> [StoreOffer] {
        if lang == .tr {
            return [
                StoreOffer(planId: "pack_1", productId: "pack_1", price: "₺44,99", amount: Decimal(4499) / 100, currencyCode: "TRY"),
                StoreOffer(planId: "pack_10", productId: "pack_10", price: "₺329,99", amount: Decimal(32999) / 100, currencyCode: "TRY"),
                StoreOffer(planId: "monthly", productId: "monthly", price: "₺649,99", amount: Decimal(64999) / 100, currencyCode: "TRY"),
            ]
        }
        return [
            StoreOffer(planId: "pack_1", productId: "pack_1", price: "$1.00", amount: Decimal(100) / 100, currencyCode: "USD"),
            StoreOffer(planId: "pack_10", productId: "pack_10", price: "$7.49", amount: Decimal(749) / 100, currencyCode: "USD"),
            StoreOffer(planId: "monthly", productId: "monthly", price: "$15.00", amount: Decimal(1500) / 100, currencyCode: "USD"),
        ]
    }

    /// What the writer adds in the "Add context" shot.
    private static func context(_ lang: AppLang) -> String {
        lang == .tr
            ? "Sam sonradan, alıntıladığı menüde sosislilerin sandviçlerden ayrı bir bölümde durduğunu kabul etti."
            : "Sam later admitted the menu he quoted lists hot dogs in their own section, apart from the sandwiches."
    }

    private static let email = "sam@example.com"
    private static let allProviders = SignInProviders(apple: true, google: true, email: true, emailCode: true, password: true)
}

/// A store that already has its prices and never sells (screenshots).
@MainActor
final class FixedPurchaseGateway: PurchaseGateway {
    private let list: [StoreOffer]

    init(_ list: [StoreOffer]) {
        self.list = list
    }

    func logIn(userId: String) async throws {}
    func logOut() async {}
    func isLoggedIn(as userId: String) -> Bool { true }
    func offers() async throws -> [StoreOffer] { list }
    func purchase(planId: String) async throws -> PurchaseOutcome { .cancelled }
    func restore() async throws -> Bool { false }
}

/// Reads verdicts.json from the app bundle (Debug builds copy it in; Release
/// excludes it with EXCLUDED_SOURCE_FILE_NAMES).
enum ScreenshotFixtures {
    static func root() -> [String: Any] {
        guard let url = Bundle.main.url(forResource: "verdicts", withExtension: "json"),
              let data = try? Data(contentsOf: url),
              let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
        else { return [:] }
        return object
    }

    /// A sample verdict, with every fixture translation of it attached so no
    /// language needs a fetch.
    static func session(_ name: String) -> VerdictSession? {
        let root = root()
        let sample = (root["verdictResponses"] as? [String: Any])?[name] ?? (root["manySidedResponses"] as? [String: Any])?[name]
        guard let sample,
              let data = try? JSONSerialization.data(withJSONObject: sample),
              let payload = try? WireDecoding.verdictPayload(from: data)
        else { return nil }
        var translations: [AppLang: RawResult] = [:]
        if let translate = root["translateResponse"],
           let data = try? JSONSerialization.data(withJSONObject: translate),
           let translated = try? WireDecoding.translatePayload(from: data),
           translated.id == payload.id, let lang = translated.lang {
            translations[lang] = translated.result
        }
        return VerdictSession(id: payload.id, original: payload.result, nameMap: payload.nameMap, translations: translations)
    }

    /// `config.<name>` as GET /api/v1/config would answer.
    static func config(_ name: String) -> ServerConfig? {
        decode(ServerConfig.self, (root()["config"] as? [String: Any])?[name])
    }

    /// `me.<name>` as GET /api/v1/me would answer.
    static func me(_ name: String) -> AccountInfo? {
        decode(AccountInfo.self, (root()["me"] as? [String: Any])?[name])
    }

    /// The two clarifying questions. The fixture is English; Turkish
    /// screenshots get the same questions in Turkish.
    static func questions(lang: AppLang) -> [ClarifyQuestion] {
        if lang == .tr {
            return [
                ClarifyQuestion(id: "q1", text: "Sam'le neyin sandviç sayılacağı konusunda hiç anlaştınız mı?", options: ["Evet, anlaştık", "Hayır, hiç netleşmedi"]),
                ClarifyQuestion(id: "q2", text: "Mesele menüdeki ifade mi, yoksa önüne gelen yemek mi?"),
            ]
        }
        struct Answer: Decodable { var questions: [ClarifyQuestion] }
        let fixture = ((root()["clarifyResponse"] as? [String: Any])?["two_questions"])
        return decode(Answer.self, fixture)?.questions ?? []
    }

    /// The preview text of the first (readable) evidence item.
    static func evidencePreview() -> String? {
        let items = (root()["evidenceResponse"] as? [String: Any])?["items"] as? [[String: Any]]
        return items?.first?["preview"] as? String
    }

    /// `cases.views.<name>` as GET /api/v1/cases/{id} would answer.
    static func caseView(_ name: String) -> CaseView? {
        let views = (root()["cases"] as? [String: Any])?["views"] as? [String: Any]
        guard let object = views?[name] as? [String: Any] else { return nil }
        return try? CaseDecoding.view(object)
    }

    /// `history` as GET /api/v1/me/history would answer.
    static func history() -> HistoryPage? {
        guard let page = root()["history"], JSONSerialization.isValidJSONObject(page),
              let data = try? JSONSerialization.data(withJSONObject: page)
        else { return nil }
        return try? HistoryPage.decode(data)
    }

    static func decode<T: Decodable>(_ type: T.Type, _ value: Any?) -> T? {
        guard let value, JSONSerialization.isValidJSONObject(value),
              let data = try? JSONSerialization.data(withJSONObject: value)
        else { return nil }
        return try? JSONDecoder().decode(type, from: data)
    }
}
#endif
