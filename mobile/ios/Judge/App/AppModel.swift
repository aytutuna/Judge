import CryptoKit
import Foundation
import Observation
import SwiftData

/// The language setting: follow the phone, or a fixed language.
enum LangPreference: Hashable, Sendable {
    case system
    case fixed(AppLang)

    /// "system" or a language code, as stored. Anything else, a language no
    /// longer offered included, follows the phone.
    init(stored: String?) {
        if let stored, let lang = AppLang(rawValue: stored), AppLang.enabled.contains(lang) {
            self = .fixed(lang)
        } else {
            self = .system
        }
    }

    var stored: String {
        switch self {
        case .system: return "system"
        case .fixed(let lang): return lang.rawValue
        }
    }

    /// System takes the first of the phone's preferred languages the app
    /// speaks (the website's rule in lib/langs.ts), English otherwise.
    func resolved(preferredLanguages: [String]) -> AppLang {
        switch self {
        case .system: return AppLang.match(preferredLanguages)
        case .fixed(let lang): return lang
        }
    }
}

/// App-wide state and dependencies, created once in `JudgeApp` and shared
/// through the environment. The API sends the bearer token from the token
/// store (the Keychain in the app); `account` owns sign-in.
@MainActor
@Observable
final class AppModel {
    private(set) var langPreference: LangPreference
    /// Light, dark or the phone's, per device like the language.
    private(set) var appearance: Appearance
    /// The "Usage statistics" setting, on unless turned off. It is kept as
    /// the person set it; `usageStatsOn` is what applies.
    private(set) var usageStats: Bool
    /// The street court on Home and in the judging card, per device, on
    /// unless turned off.
    private(set) var gamify: Bool

    let config: AppConfig
    let api: JudgeAPI
    let history: HistoryStore
    let home: HomeModel
    let account: AccountModel
    let consent: ConsentModel
    let agreement: AgreementModel
    /// In-app purchases (off without a RevenueCat key).
    let purchases: PurchaseModel
    /// This phone's push token on the server.
    let push: PushModel
    /// The one-time screen that offers notifications.
    let pushPrompt: PushPromptModel
    /// Friends: profile, list, requests, code and cases from friends.
    let friends: FriendsModel
    /// Usage events for POST /api/v1/events.
    let analytics: Analytics
    /// Whether Home saves the unsent draft and brings it back next session
    /// (off for screenshot states, so they neither read nor overwrite it).
    let persistsDraft: Bool
    /// The real names behind each case's labels, kept on this phone.
    let caseNames: any CaseNamesStore
    /// The selected tab (links and "Start a new case" switch it).
    var tab: RootTab = .new
    /// The side menu is open.
    var menuOpen = false
    /// A sheet the root does not own is up (the photo picker, a link opened
    /// from the side menu), so the Home page is covered.
    var sheetOpen = false
    /// The Settings tab's pages.
    var settingsPath: [SettingsRoute] = []
    /// A short line over every page ("Blocked."), which clears itself.
    var toastText: String?
    var toastIsProblem = false
    /// The account's Verdicts list (GET /api/v1/me/history and its cache).
    let historyList: HistoryListModel
    /// Whose list Verdicts shows: the signed-in account once known; at
    /// launch, until /me answers, the account /me last named for the same
    /// session token, so it shows offline. Nil signed out.
    var historyUser: String?
    /// The data export being shared; its file goes when the sheet closes or the account leaves.
    @ObservationIgnored var exportedFile: URL?
    @ObservationIgnored private var sessionEpoch = 0
    /// Off for screenshot states: case pages neither load nor poll.
    @ObservationIgnored var usesNetwork = true {
        didSet { consent.usesNetwork = usesNetwork }
    }
    /// Screenshot states: the writer's gate (and typed context) a verdict
    /// screen opens with, the form out.
    @ObservationIgnored var appealSeed: (gate: CaseAppealGate, text: String)?
    /// Screenshot states: the Pricing anchor the screen scrolls to; nil = the top.
    @ObservationIgnored var pricingScroll: String?
    /// Case views created on this phone, so their page opens at once.
    @ObservationIgnored private var caseSeeds: [String: CaseView] = [:]
    /// The other side's name typed on Home, for the waiting page. Only for
    /// this run of the app: the server never gets it.
    @ObservationIgnored private var caseOthers: [String: String] = [:]
    /// One model per case page, so a re-rendered screen keeps its state.
    @ObservationIgnored private var caseModels: [String: CaseModel] = [:]
    /// One model per invite page, so a re-rendered screen or a sign-in sheet over it keeps what was typed.
    @ObservationIgnored private var answerModels: [String: AnswerModel] = [:]
    /// An invite page that left with its account and comes back after a sign-in.
    @ObservationIgnored private var inviteReturn: InviteReturn?
    /// The invite page whose "Not you? Switch account" is signing out.
    @ObservationIgnored private var inviteSwitch: String?
    /// Verdicts opened from the account's menu rows; they leave with the account.
    @ObservationIgnored private var accountVerdicts: Set<String> = []

    private let defaults: UserDefaults
    /// Off in hosted unit tests: the setting then never turns events on.
    private let sendsUsageEvents: Bool
    private static let langKey = "settings.lang"
    private static let appearanceKey = "settings.appearance"
    private static let usageStatsKey = "settings.usageStats"
    private static let gamifyKey = "settings.gamify"
    private static let userKey = "session.user"
    private static let userSessionKey = "session.userToken"

    init(
        config: AppConfig,
        container: ModelContainer,
        defaults: UserDefaults = .standard,
        tokenStore: any TokenStore = KeychainTokenStore(),
        persistsDraft: Bool = true,
        api: JudgeAPI? = nil,
        caseNames: (any CaseNamesStore)? = nil,
        purchaseGateway: (any PurchaseGateway)? = nil,
        analyticsFile: URL? = nil,
        sendsUsageEvents: Bool = true,
        storeCountry: (@Sendable () async -> String?)? = nil
    ) {
        self.config = config
        self.persistsDraft = persistsDraft
        self.defaults = defaults
        // Names an earlier build kept for the other sides are gone for good.
        for key in defaults.dictionaryRepresentation().keys where key.hasPrefix("sidenames.") {
            defaults.removeObject(forKey: key)
        }
        self.sendsUsageEvents = sendsUsageEvents
        self.caseNames = caseNames ?? KeychainCaseNamesStore()
        langPreference = LangPreference(stored: defaults.string(forKey: Self.langKey))
        appearance = Appearance(stored: defaults.string(forKey: Self.appearanceKey))
        let usageStats = defaults.object(forKey: Self.usageStatsKey) as? Bool ?? true
        self.usageStats = usageStats
        gamify = defaults.object(forKey: Self.gamifyKey) as? Bool ?? true
        let deviceID = DeviceIdentity.deviceID(defaults)
        let (ageGates, ageGateSink) = AsyncStream.makeStream(of: String.self)
        let agreement = AgreementModel()
        self.agreement = agreement
        let judgeAPI = api ?? JudgeAPI(
            baseURL: config.apiBaseURL, userAgent: config.userAgent, tokenStore: tokenStore, deviceID: deviceID, ageGate: ageGateSink,
            askAgreement: { await agreement.ask() }
        )
        self.api = judgeAPI
        // A signed-in account that was under 18 (or unknown) last time sends
        // nothing until /me has answered.
        let heldForAge = judgeAPI.tokenStore.token()?.isEmpty == false && defaults.bool(forKey: AccountModel.statsLockedKey)
        analytics = Analytics(
            transport: judgeAPI,
            context: DeviceIdentity.context(config: config, defaults: defaults, deviceID: deviceID),
            file: sendsUsageEvents ? analyticsFile : nil,
            allowed: usageStats && sendsUsageEvents && !heldForAge
        )
        history = HistoryStore(container: container)
        home = HomeModel(defaults: defaults)
        account = AccountModel(api: self.api, ageRange: DeclaredAgeRangeAsker(), storeCountry: storeCountry ?? { nil }, defaults: defaults)
        consent = ConsentModel(api: self.api)
        let agreeAPI = self.api
        agreement.send = { lang in try await agreeAPI.agreeToSensitive(lang: lang) }
        historyList = HistoryListModel(api: self.api, store: history, account: account)
        let gateway: (any PurchaseGateway)?
        if let purchaseGateway {
            gateway = purchaseGateway
        } else if config.revenueCatAPIKey.isEmpty {
            gateway = nil
        } else {
            gateway = RevenueCatGateway(apiKey: config.revenueCatAPIKey)
        }
        purchases = PurchaseModel(gateway: gateway, account: account)
        let pushSystem = SystemPush()
        push = PushModel(
            api: judgeAPI, account: account, system: pushSystem,
            appVersion: DeviceIdentity.token("\(config.version)_\(config.build)", max: 32) ?? "0"
        )
        pushPrompt = PushPromptModel(push: push, system: pushSystem, defaults: defaults)
        friends = FriendsModel(api: judgeAPI)
        let names = self.caseNames
        let list = historyList
        let store = history
        let purchases = self.purchases
        let consent = self.consent
        let analytics = self.analytics
        let push = self.push
        let friends = self.friends
        let prompt = self.pushPrompt
        friends.onFriendAdded = { [weak prompt] in
            Task { await prompt?.offer() }
        }
        try? FileManager.default.removeItem(at: JudgeAPI.exportRoot)
        account.listen(toAgeGates: ageGates)
        account.onUnderEighteen = { [weak self] _ in self?.syncUsageStats() }
        account.onConfig = { [weak analytics, weak push] config in
            analytics?.setServerOn(config.features.analytics)
            Task { await push?.syncAndSeen() }
        }
        push.locale = { [weak self] in self?.lang.rawValue ?? "en" }
        account.beforeSessionEnds = { [weak push] in await push?.removeDevice() }
        account.onAccountDeleted = { [weak push] in push?.forgetDevice() }
        purchases.onPurchased = { [weak analytics] in
            analytics?.track("purchase_completed")
        }
        // Weak: the list holds the account, and a strong capture would keep
        // both alive after the app model is gone.
        account.onSessionEnded = { [weak self, weak purchases, weak list, weak consent, weak agreement, weak friends] byUser in
            consent?.reset()
            friends?.reset()
            agreement?.cancel()
            list?.reset()
            let left = self?.historyUser
            self?.historyUser = nil
            self?.sessionEpoch += 1
            self?.removeExport()
            let invite = self?.topInvite
            self?.dropAccountPages()
            self?.caseModels = [:]
            self?.inviteLeft(invite, byUser: byUser, user: left)
            self?.home.clearEvidence()
            if byUser || self?.account.endedWhileSignedIn == true { self?.home.accountLeft(byUser: byUser, id: left) }
            purchases?.userSignedOut()
            self?.forgetUser()
            // Real names kept for this account's cases go with it, and so do
            // its verdicts on this phone (they come back from the account).
            // An expired session keeps them, unlisted, for the same person.
            if byUser {
                names.forgetAll()
                try? store.forgetAccounts()
            } else {
                try? store.setAccount(nil)
            }
        }
        account.language = { [weak self] in self?.lang ?? .en }
        friends.language = { [weak self] in self?.lang ?? .en }
        account.onUserKnown = { [weak self, weak purchases, weak push] id in
            purchases?.userSignedIn(id)
            Task { await push?.syncAndSeen() }
            try? store.setAccount(id)
            self?.historyUser = id
            if let self, self.home.accountKnown(id) { self.home.resumeSaved(app: self) }
            self?.rememberUser(id)
            self?.inviteBack(id)
        }
        if account.isSignedIn, let id = knownUser() {
            try? history.setAccount(id)
            historyUser = id
            home.accountKnown(id)
        }
    }

    /// The account /me named, with a digest of the session token it named
    /// it for: another session (a sign-in /me hasn't answered yet) is not it.
    private func rememberUser(_ id: String) {
        guard let token = api.tokenStore.token() else { return }
        defaults.set(id, forKey: Self.userKey)
        defaults.set(Self.digest(token), forKey: Self.userSessionKey)
    }

    private func knownUser() -> String? {
        guard let token = api.tokenStore.token(), defaults.string(forKey: Self.userSessionKey) == Self.digest(token) else { return nil }
        return defaults.string(forKey: Self.userKey)
    }

    private func forgetUser() {
        defaults.removeObject(forKey: Self.userKey)
        defaults.removeObject(forKey: Self.userSessionKey)
    }

    private static func digest(_ token: String) -> String {
        SHA256.hash(data: Data(token.utf8)).map { String(format: "%02x", $0) }.joined()
    }

    /// The UI language right now. Every string lookup takes it explicitly,
    /// so a change re-renders in place without a restart.
    var lang: AppLang {
        langPreference.resolved(preferredLanguages: Locale.preferredLanguages)
    }

    func setLangPreference(_ preference: LangPreference) {
        langPreference = preference
        defaults.set(preference.stored, forKey: Self.langKey)
        Task { await push.sync() }
    }

    func setAppearance(_ value: Appearance) {
        appearance = value
        defaults.set(value.rawValue, forKey: Self.appearanceKey)
    }

    func setGamify(_ on: Bool) {
        gamify = on
        defaults.set(on, forKey: Self.gamifyKey)
    }

    /// Off drops the queued events and sends no more.
    func setUsageStats(_ on: Bool) {
        usageStats = on
        defaults.set(on, forKey: Self.usageStatsKey)
        syncUsageStats()
    }

    /// Off for teens whatever the setting says; it comes back at 18.
    var usageStatsOn: Bool { usageStats && !account.statsLocked }

    private func syncUsageStats() {
        analytics.allowed = usageStatsOn && sendsUsageEvents
    }

    /// Screenshot evidence on Home: uploading needs an account.
    var evidenceOn: Bool { account.isSignedIn && account.features.evidence }

    /// "Add context" is drawn whenever the deployment offers it; signed out,
    /// a tap goes to sign-in instead of the picker.
    var evidenceOffered: Bool { account.features.evidence }

    // MARK: - Two-sided cases

    /// "Send them a link" on Home: cases offered. Signed out, the tap goes
    /// through sign-in first.
    var linkOn: Bool { account.features.cases }

    func seedCase(_ view: CaseView, otherName: String? = nil) {
        caseSeeds[view.id] = view
        caseModels[view.id] = nil
        if let otherName { caseOthers[view.id] = otherName }
    }

    func caseOtherName(_ id: String) -> String? { caseOthers[id] }

    /// The model behind one case page (kept per case), starting from a view
    /// created here.
    func makeCaseModel(id: String) -> CaseModel {
        if let model = caseModels[id] { return model }
        let model = CaseModel(id: id, api: api, namesStore: caseNames, account: account, initial: caseSeeds[id])
        model.usesNetwork = usesNetwork
        caseModels[id] = model
        return model
    }

    /// A tab was tapped. "New" always lands on the form, also when a verdict
    /// is still open in that tab; Settings goes back to its list when tapped
    /// again.
    func select(_ target: RootTab) {
        if target == .new { home.path.removeAll() }
        if target == tab, target == .settings { settingsPath.removeAll() }
        tab = target
    }

    /// The data export, unless the session changed while it downloaded.
    func exportData() async throws -> URL? {
        let epoch = sessionEpoch
        let url = try await api.exportData()
        guard epoch == sessionEpoch else {
            try? FileManager.default.removeItem(at: url.deletingLastPathComponent())
            return nil
        }
        exportedFile = url
        return url
    }

    func removeExport() {
        guard let file = exportedFile else { return }
        exportedFile = nil
        try? FileManager.default.removeItem(at: file.deletingLastPathComponent())
    }

    func dropAccountPages() {
        accountVerdicts = []
        home.path.removeAll {
            switch $0 {
            case .caseDetail, .saved, .invite: return true
            default: return false
            }
        }
    }

    /// The invite page on top of the New tab, if any.
    var topInvite: String? {
        if case .invite(let token) = home.path.last { return token }
        return nil
    }

    func makeAnswerModel(token: String) -> AnswerModel {
        if let model = answerModels[token] { return model }
        let model = AnswerModel(token: token, api: api, namesStore: caseNames, account: account)
        model.usesNetwork = usesNetwork
        answerModels[token] = model
        return model
    }

    /// The case page of the person who answered an invite, read through the link.
    func makeInviteCaseModel(token: String, first: CaseView?) -> CaseModel {
        let key = "invite:" + token
        if let model = caseModels[key] { return model }
        let model = CaseModel(id: first?.id ?? token, api: api, namesStore: caseNames, account: account, initial: first, invite: token)
        model.usesNetwork = usesNetwork
        caseModels[key] = model
        return model
    }

    /// An invite page leaves with its account, typed text included. After an expiry only its token and
    /// the account are remembered, and "Switch account" remembers the account that left.
    func inviteLeft(_ token: String?, byUser: Bool, user: String?) {
        let switching = inviteSwitch
        inviteSwitch = nil
        // Signing in again for a delete brings the same account back to where it was.
        let reauth = account.endedForReauth
        for key in Array(answerModels.keys) { dropAnswerModel(key) }
        inviteReturn = nil
        guard !reauth else { return }
        if byUser, let switching, token == switching {
            inviteReturn = InviteReturn(token: switching, user: user, switched: true)
        } else if !byUser, let token {
            inviteReturn = InviteReturn(token: token, user: user, switched: false)
        }
    }

    private func dropAnswerModel(_ token: String) {
        answerModels[token]?.reset()
        answerModels[token] = nil
    }

    /// /me named an account: the invite that left is opened again, empty, if this account may have it,
    /// the person is on the New tab and no invite is open there (a newer link wins).
    func inviteBack(_ id: String) {
        guard let back = inviteReturn else { return }
        inviteReturn = nil
        let allowed = back.switched ? back.user != id : (back.user == nil || back.user == id)
        let inviteOpen = home.path.contains { if case .invite = $0 { return true } else { return false } }
        guard allowed, tab == .new, !inviteOpen else { return }
        home.path.append(.invite(token: back.token))
    }

    /// The sign-in sheet closed: with nobody signed in, the invite it was to return to is forgotten.
    func signInClosed() {
        guard !account.isSignedIn, inviteReturn != nil else { return }
        inviteReturn = nil
    }

    /// "Not you? Switch account": signs out and opens sign-in for the other account.
    func switchAccount(from token: String) async {
        guard account.isSignedIn else { return }
        inviteSwitch = token
        await account.signOut()
        inviteSwitch = nil
        if !account.isSignedIn { account.presentSignIn() }
    }

    /// Opens a menu row on its page in the New tab, on top of what is open there.
    func openHistory(_ entry: HistoryEntry) async {
        switch entry {
        case .phone(let row):
            home.path.append(.saved(id: row.id))
        case .account(let item):
            guard HistoryLabels.openable(item) else { return }
            if !item.isCase {
                if await historyList.openVerdict(item, user: historyUser) {
                    accountVerdicts.insert(item.id)
                    home.path.append(.saved(id: item.id))
                }
            } else if item.isRespondent, let token = item.inviteToken {
                home.path.append(.invite(token: token))
            } else {
                home.path.append(.caseDetail(id: item.id))
            }
        }
    }

    /// "Start a new case": an empty form on the Home tab.
    func newArgument() {
        home.judgeAnother()
        menuOpen = false
        tab = .new
    }

    /// A link the app was opened with: an invite opens its answer page, a case its page.
    func open(_ link: AppLink) {
        menuOpen = false
        tab = .new
        switch link {
        case .invite(let token):
            inviteReturn = nil
            if home.path.last != .invite(token: token) { home.path.append(.invite(token: token)) }
        case .caseDetail(let id):
            home.path = [.caseDetail(id: id)]
        case .job(let privateId):
            Task { await openJob(privateId) }
        case .friends:
            openFriends()
        }
    }

    func showToast(_ text: String, problem: Bool = false) {
        toastText = text
        toastIsProblem = problem
    }

    /// The account has a plan (a subscription), so the menu offers Billing and Usage, not Upgrade.
    var hasPlan: Bool { account.entitlement?.subscription != nil }

    /// A tapped notification. Only a signed-in person is taken anywhere.
    func openFromPush(_ link: AppLink) {
        guard account.isSignedIn else { return }
        open(link)
    }

    /// A one-sided verdict named by its private job id, opened when it is the signed-in account's own.
    func openJob(_ privateId: String) async {
        guard account.isSignedIn, usesNetwork, let job = try? await api.pushJob(privateId: privateId) else { return }
        let item = HistoryItem(kind: "verdict", id: job.verdictId, at: ISO8601DateFormatter().string(from: .now), state: job.status)
        guard await historyList.openVerdict(item, user: historyUser) else {
            // The list's notice says it; the menu is where the list is.
            menuOpen = true
            return
        }
        home.path = [.saved(id: job.verdictId)]
    }
}

/// An invite page that left with its account and may come back.
struct InviteReturn {
    let token: String
    /// The account that left, if it was known.
    let user: String?
    /// True after "Switch account": only another account takes it back.
    let switched: Bool
}

/// Links into the app (okjudge.com URLs).
enum AppLink: Equatable {
    /// /r/{token}: the other side's invite.
    case invite(token: String)
    /// /c/{id}: the owner's case page.
    case caseDetail(id: String)
    /// /j/{id}: a one-sided verdict, by its private job id.
    case job(privateId: String)
    /// A notification for the friends area.
    case friends

    static func isJobId(_ id: String) -> Bool {
        id.wholeMatch(of: /[0-9a-f]{32}/) != nil
    }

    static func parse(_ url: URL, site: URL) -> AppLink? {
        guard let host = url.host?.lowercased(), let siteHost = site.host?.lowercased(),
              host == siteHost || host == "www." + siteHost
        else { return nil }
        let parts = url.pathComponents.filter { $0 != "/" }
        guard parts.count == 2, !parts[1].isEmpty else { return nil }
        switch parts[0] {
        case "r": return parts[1].wholeMatch(of: /[A-Za-z0-9_-]{1,64}/) == nil ? nil : .invite(token: parts[1])
        case "c": return .caseDetail(id: parts[1])
        case "j": return isJobId(parts[1]) ? .job(privateId: parts[1]) : nil
        default: return nil
        }
    }
}
