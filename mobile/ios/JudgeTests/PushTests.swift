import XCTest
@testable import Judge

@MainActor
private final class FakeSystem: PushSystem {
    var authorized = true
    private(set) var registers = 0
    private(set) var unregisters = 0
    private(set) var badgeClears = 0

    var asked = false
    var allows = true
    private(set) var requests = 0

    func isAuthorized() async -> Bool { authorized }
    func permission() async -> PushPermission { authorized ? .allowed : (asked ? .denied : .notDetermined) }
    func requestPermission() async -> Bool {
        requests += 1
        asked = true
        authorized = allows
        return allows
    }
    func register() { registers += 1 }
    func unregister() { unregisters += 1 }
    func clearBadge() { badgeClears += 1 }
}

/// The push client, its API calls and the notification paths, against the URLProtocol stub.
final class PushTests: XCTestCase {
    private static let device = "F2D4C1B0-1111-4222-8333-944455556666"
    private static let jobId = String(repeating: "ab", count: 16)

    override func setUp() {
        super.setUp()
        StubURLProtocol.handler = nil
        StubURLProtocol.requests = []
    }

    override func tearDown() {
        StubURLProtocol.handler = nil
        super.tearDown()
    }

    private func api(token: String? = "s3ss10n") -> JudgeAPI {
        JudgeAPI(baseURL: AppConfig.production, userAgent: "Judge-iOS/test", tokenStore: MemoryTokenStore(token: token), session: StubURLProtocol.session(), deviceID: Self.device)
    }

    @MainActor
    private func setUp(push: Bool, signedIn: Bool = true, system: FakeSystem = FakeSystem()) throws -> (PushModel, AccountModel, FakeSystem, StubRouter) {
        let router = StubRouter()
        router.on("PUT", "/api/v1/me/push/device", try PremiumFixtures.json(200, ["ok": true]))
        router.on("DELETE", "/api/v1/me/push/device", try PremiumFixtures.json(200, ["ok": true]))
        router.on("POST", "/api/v1/me/push/seen", try PremiumFixtures.json(200, ["ok": true]))
        router.on("POST", "/api/auth/sign-out", try PremiumFixtures.json(200, ["success": true]))
        router.install()
        let defaults = try XCTUnwrap(UserDefaults(suiteName: "judge.tests.\(UUID().uuidString)"))
        let client = api(token: signedIn ? "s3ss10n" : nil)
        let account = AccountModel(api: client, defaults: defaults)
        var config = try PremiumFixtures.object("config", "full")
        var features = config["features"] as? [String: Any] ?? [:]
        features["push"] = push
        config["features"] = features
        account.preload(config: try PremiumFixtures.decode(ServerConfig.self, config), info: signedIn ? try PremiumFixtures.me("credits7") : nil)
        let model = PushModel(api: client, account: account, system: system, appVersion: "1.0_7", locale: { "en-CA" })
        return (model, account, system, router)
    }

    private let token = Data([0x0a, 0xff, 0x10, 0x00])

    // MARK: - Paths

    func testOnlyTheListedPathsAreAccepted() {
        XCTAssertEqual(PushLink.parse(path: "/c/case0000001"), .caseDetail(id: "case0000001"))
        XCTAssertEqual(PushLink.parse(path: "/j/\(Self.jobId)"), .job(privateId: Self.jobId))
        XCTAssertEqual(PushLink.parse(path: "/friends"), .friends)
        XCTAssertEqual(PushLink.parse(path: "/friends/requests"), .friends)
        XCTAssertEqual(PushLink.parse(path: "/friends/cases/abc_-1"), .friends)
        for bad in [
            "", "/", "c/abc", "/c", "/c/", "/c/a/b", "/c/a b", "/c/abc?x=1", "/c/abc/", "//c/abc", "/v/abc", "/r/abc",
            "/j/short", "/j/\(Self.jobId.uppercased())", "/j/\(Self.jobId)0", "/friends/", "/friends/other", "/friends/cases",
            "/friends/cases/a/b", "https://okjudge.com/c/abc", "/friends/requests/x", "/../c/abc",
        ] {
            XCTAssertNil(PushLink.parse(path: bad), bad)
        }
    }

    func testTheUserInfoNeedsAKindAndAPath() {
        XCTAssertEqual(PushLink.parse(userInfo: ["k": "verdict", "p": "/c/case1", "aps": [:]]), .caseDetail(id: "case1"))
        XCTAssertNil(PushLink.parse(userInfo: ["p": "/c/case1"]))
        XCTAssertNil(PushLink.parse(userInfo: ["k": "verdict"]))
        XCTAssertNil(PushLink.parse(userInfo: ["k": "verdict", "p": 4]))
        XCTAssertNil(PushLink.parse(userInfo: ["k": "verdict", "p": "/nope"]))
    }

    func testAJobLinkOnTheSiteIsRecognised() {
        let site = AppConfig.production
        XCTAssertEqual(AppLink.parse(URL(string: "https://okjudge.com/j/\(Self.jobId)")!, site: site), .job(privateId: Self.jobId))
        XCTAssertNil(AppLink.parse(URL(string: "https://okjudge.com/j/nope")!, site: site))
        XCTAssertNil(AppLink.parse(URL(string: "https://example.com/j/\(Self.jobId)")!, site: site))
    }

    // MARK: - Gate

    @MainActor
    func testNothingHappensWhileTheServerHasPushOff() async throws {
        let (push, _, system, router) = try setUp(push: false)
        await push.sync()
        await push.didRegister(deviceToken: token)
        await push.seen()
        await push.removeDevice()
        XCTAssertEqual(system.registers, 0)
        XCTAssertEqual(system.unregisters, 0)
        XCTAssertEqual(system.badgeClears, 0)
        XCTAssertTrue(StubURLProtocol.requests.isEmpty)
        XCTAssertEqual(router.count("PUT", "/api/v1/me/push/device"), 0)
    }

    @MainActor
    func testNothingHappensSignedOut() async throws {
        let (push, _, system, _) = try setUp(push: true, signedIn: false)
        await push.sync()
        await push.didRegister(deviceToken: token)
        await push.seen()
        await push.removeDevice()
        XCTAssertEqual(system.registers, 0)
        XCTAssertEqual(system.badgeClears, 0)
        XCTAssertTrue(StubURLProtocol.requests.isEmpty)
    }

    @MainActor
    func testWithoutAllowedNotificationsItNeverRegistersAndNeverAsks() async throws {
        let system = FakeSystem()
        system.authorized = false
        let (push, _, _, _) = try setUp(push: true, system: system)
        await push.sync()
        XCTAssertEqual(system.registers, 0)
        XCTAssertTrue(StubURLProtocol.requests.isEmpty)
    }

    // MARK: - Registering

    @MainActor
    func testAllowedAndSignedInRegistersAndSendsTheHexToken() async throws {
        let (push, _, system, router) = try setUp(push: true)
        await push.sync()
        XCTAssertEqual(system.registers, 1)
        await push.didRegister(deviceToken: token)

        XCTAssertEqual(router.count("PUT", "/api/v1/me/push/device"), 1)
        let body = try XCTUnwrap(JSONSerialization.jsonObject(with: try XCTUnwrap(router.sentBodies("PUT", "/api/v1/me/push/device").first)) as? [String: String])
        XCTAssertEqual(body, ["platform": "ios", "token": "0aff1000", "appVersion": "1.0_7", "locale": "en-CA"])
        let sent = try XCTUnwrap(StubURLProtocol.requests.first { $0.httpMethod == "PUT" })
        XCTAssertEqual(sent.value(forHTTPHeaderField: "Device-Id"), Self.device)
        XCTAssertEqual(sent.value(forHTTPHeaderField: "Authorization"), "Bearer s3ss10n")
    }

    @MainActor
    func testTheSameTokenIsNotSentTwiceButANewOneIs() async throws {
        let (push, _, _, router) = try setUp(push: true)
        await push.didRegister(deviceToken: token)
        await push.didRegister(deviceToken: token)
        XCTAssertEqual(router.count("PUT", "/api/v1/me/push/device"), 1)
        await push.didRegister(deviceToken: Data([0x01, 0x02]))
        XCTAssertEqual(router.count("PUT", "/api/v1/me/push/device"), 2)
    }

    @MainActor
    func testAFailedPutIsTriedAgainOnTheNextSync() async throws {
        let (push, _, _, router) = try setUp(push: true)
        router.on("PUT", "/api/v1/me/push/device", StubURLProtocol.Reply(error: URLError(.notConnectedToInternet)), try PremiumFixtures.json(200, ["ok": true]))
        await push.didRegister(deviceToken: token)
        await push.sync()
        XCTAssertEqual(router.count("PUT", "/api/v1/me/push/device"), 2)
    }

    // MARK: - Leaving

    @MainActor
    func testRemovingTheDeviceDeletesItThenUnregisters() async throws {
        let (push, _, system, router) = try setUp(push: true)
        await push.removeDevice()
        XCTAssertEqual(router.count("DELETE", "/api/v1/me/push/device"), 1)
        XCTAssertEqual(system.unregisters, 1)
        let sent = try XCTUnwrap(StubURLProtocol.requests.first { $0.httpMethod == "DELETE" })
        XCTAssertEqual(sent.value(forHTTPHeaderField: "Device-Id"), Self.device)
    }

    @MainActor
    func testSigningOutRemovesTheDeviceBeforeTheSessionEnds() async throws {
        let (push, account, system, router) = try setUp(push: true)
        account.beforeSessionEnds = { await push.removeDevice() }
        await account.signOut()

        let methods = StubURLProtocol.requests.map { "\($0.httpMethod ?? "") \($0.url?.path ?? "")" }
        let removed = try XCTUnwrap(methods.firstIndex(of: "DELETE /api/v1/me/push/device"))
        let signedOut = try XCTUnwrap(methods.firstIndex(of: "POST /api/auth/sign-out"))
        XCTAssertLessThan(removed, signedOut)
        XCTAssertEqual(StubURLProtocol.requests[removed].value(forHTTPHeaderField: "Authorization"), "Bearer s3ss10n")
        XCTAssertEqual(system.unregisters, 1)
        XCTAssertEqual(router.count("DELETE", "/api/v1/me/push/device"), 1)
    }

    @MainActor
    func testADeviceThatCannotBeRemovedStillSignsOut() async throws {
        let (push, account, _, router) = try setUp(push: true)
        router.on("DELETE", "/api/v1/me/push/device", StubURLProtocol.Reply(error: URLError(.notConnectedToInternet)))
        account.beforeSessionEnds = { await push.removeDevice() }
        await account.signOut()
        XCTAssertFalse(account.isSignedIn)
    }

    @MainActor
    func testSigningOutWithPushOffMakesNoPushCall() async throws {
        let (push, account, _, router) = try setUp(push: false)
        account.beforeSessionEnds = { await push.removeDevice() }
        await account.signOut()
        XCTAssertEqual(router.count("DELETE", "/api/v1/me/push/device"), 0)
        XCTAssertEqual(router.count("POST", "/api/auth/sign-out"), 1)
    }

    @MainActor
    func testASeenAskedBeforeTheConfigIsSentWhenTheConfigArrives() async throws {
        let (push, account, _, router) = try setUp(push: false)
        await push.becameActive()
        XCTAssertEqual(router.count("POST", "/api/v1/me/push/seen"), 0)
        var config = try PremiumFixtures.object("config", "full")
        var features = config["features"] as? [String: Any] ?? [:]
        features["push"] = true
        config["features"] = features
        account.preload(config: try PremiumFixtures.decode(ServerConfig.self, config), info: try PremiumFixtures.me("credits7"))
        await push.syncAndSeen()
        await push.syncAndSeen()
        XCTAssertEqual(router.count("POST", "/api/v1/me/push/seen"), 1)
    }

    @MainActor
    func testANewLanguageIsSentAgain() async throws {
        var lang = "en"
        let router = StubRouter()
        router.on("PUT", "/api/v1/me/push/device", try PremiumFixtures.json(200, ["ok": true]))
        router.install()
        let defaults = try XCTUnwrap(UserDefaults(suiteName: "judge.tests.\(UUID().uuidString)"))
        let client = api()
        let account = AccountModel(api: client, defaults: defaults)
        var config = try PremiumFixtures.object("config", "full")
        var features = config["features"] as? [String: Any] ?? [:]
        features["push"] = true
        config["features"] = features
        account.preload(config: try PremiumFixtures.decode(ServerConfig.self, config), info: try PremiumFixtures.me("credits7"))
        let push = PushModel(api: client, account: account, system: FakeSystem(), appVersion: "1.0_7", locale: { lang })
        await push.didRegister(deviceToken: token)
        lang = "tr"
        await push.didRegister(deviceToken: token)
        XCTAssertEqual(router.count("PUT", "/api/v1/me/push/device"), 2)
    }

    // MARK: - Opening the app

    @MainActor
    func testOpeningTheAppMarksItSeenAndClearsTheBadge() async throws {
        let (push, _, system, router) = try setUp(push: true)
        await push.seen()
        XCTAssertEqual(router.count("POST", "/api/v1/me/push/seen"), 1)
        XCTAssertEqual(system.badgeClears, 1)
    }

    // MARK: - API

    func testTheJobCallReadsTheVerdictId() async throws {
        let path = "/api/v1/me/jobs/\(Self.jobId)"
        let router = StubRouter()
        router.on("GET", path, try PremiumFixtures.json(200, ["verdictId": "v123", "status": "ready"]))
        router.install()
        let job = try await api().pushJob(privateId: Self.jobId)
        XCTAssertEqual(job, PushJob(verdictId: "v123", status: "ready"))
        XCTAssertEqual(StubURLProtocol.requests.first?.value(forHTTPHeaderField: "Authorization"), "Bearer s3ss10n")
    }

    func testAJobThatIsNotFoundThrows() async throws {
        let router = StubRouter()
        router.on("GET", "/api/v1/me/jobs/\(Self.jobId)", try PremiumFixtures.json(404, ["error": "Not found.", "code": "not_found"]))
        router.install()
        do {
            _ = try await api().pushJob(privateId: Self.jobId)
            XCTFail("expected an error")
        } catch {}
    }

    func testWithoutADeviceIdNothingIsSent() async throws {
        let router = StubRouter()
        router.install()
        let bare = JudgeAPI(baseURL: AppConfig.production, userAgent: "Judge-iOS/test", tokenStore: MemoryTokenStore(token: "t"), session: StubURLProtocol.session())
        try await bare.registerPushDevice(token: "0aff1000", appVersion: "1", locale: "en")
        try await bare.removePushDevice()
        XCTAssertTrue(StubURLProtocol.requests.isEmpty)
    }

    // MARK: - Routing

    @MainActor
    private func routedApp(job: StubURLProtocol.Reply? = nil, signedIn: Bool = true) throws -> AppModel {
        let router = StubRouter()
        if let job { router.on("GET", "/api/v1/me/jobs/\(Self.jobId)", job) }
        let sample = try Fixtures.sample("win_a_self")
        let result = try JSONSerialization.jsonObject(with: Data(sample.result.json.utf8))
        router.on("GET", "/api/v1/verdicts/v123/mine", try PremiumFixtures.json(200, ["id": "v123", "result": result, "nameMap": [], "removed": NSNull()]))
        router.install()
        let app = try PremiumFixtures.app(container: HistoryContainer.inMemory(), token: signedIn ? "s3ss10n" : nil)
        app.historyUser = signedIn ? "u1" : nil
        app.home.path = [.pricing]
        app.tab = .settings
        return app
    }

    @MainActor
    func testACaseTapOpensTheCasePage() throws {
        let app = try routedApp()
        app.openFromPush(try XCTUnwrap(PushLink.parse(path: "/c/case0000001")))
        XCTAssertEqual(app.home.path, [.caseDetail(id: "case0000001")])
        XCTAssertEqual(app.tab, .new)
    }

    @MainActor
    func testAFriendsTapOpensFriends() throws {
        let app = try routedApp()
        app.openFromPush(try XCTUnwrap(PushLink.parse(path: "/friends/requests")))
        XCTAssertEqual(app.settingsPath, [.friends])
        XCTAssertEqual(app.tab, .settings)
        XCTAssertFalse(app.menuOpen)
    }

    @MainActor
    func testATapWhileSignedOutGoesNowhere() throws {
        let app = try routedApp(signedIn: false)
        app.openFromPush(.caseDetail(id: "case0000001"))
        XCTAssertEqual(app.home.path, [.pricing])
        XCTAssertEqual(app.tab, .settings)
    }

    @MainActor
    func testAJobTapAsksTheServerForTheVerdictThenOpensIt() async throws {
        let app = try routedApp(job: try PremiumFixtures.json(200, ["verdictId": "v123", "status": "ready"]))
        await app.openJob(Self.jobId)
        XCTAssertEqual(app.home.path, [.saved(id: "v123")])
    }

    @MainActor
    func testAJobThatIsNotTheirsOpensNothing() async throws {
        let app = try routedApp(job: try PremiumFixtures.json(404, ["error": "Not found.", "code": "not_found"]))
        await app.openJob(Self.jobId)
        XCTAssertEqual(app.home.path, [.pricing])
    }

    // MARK: - The permission screen

    @MainActor
    private func makePrompt(push: Bool = true, signedIn: Bool = true, system: FakeSystem) throws -> (PushPromptModel, PushModel) {
        let (model, _, _, _) = try setUp(push: push, signedIn: signedIn, system: system)
        let defaults = try XCTUnwrap(UserDefaults(suiteName: "judge.tests.\(UUID().uuidString)"))
        return (PushPromptModel(push: model, system: system, defaults: defaults), model)
    }

    @MainActor
    func testThePermissionScreenComesOnceAndNeverAgain() async throws {
        let system = FakeSystem()
        system.authorized = false
        let (prompt, _) = try makePrompt(system: system)

        await prompt.offer()
        XCTAssertTrue(prompt.isPresented)
        prompt.later()
        XCTAssertFalse(prompt.isPresented)

        await prompt.offer()
        XCTAssertFalse(prompt.isPresented)
        XCTAssertEqual(system.requests, 0)
    }

    @MainActor
    func testAnOfferThatNeverReachedTheScreenIsMadeAgain() async throws {
        let system = FakeSystem()
        system.authorized = false
        let (model, _, _, _) = try setUp(push: true, signedIn: true, system: system)
        let defaults = try XCTUnwrap(UserDefaults(suiteName: "judge.tests.\(UUID().uuidString)"))

        let first = PushPromptModel(push: model, system: system, defaults: defaults)
        await first.offer()
        XCTAssertTrue(first.isPresented)

        let second = PushPromptModel(push: model, system: system, defaults: defaults)
        await second.offer()
        XCTAssertTrue(second.isPresented, "nothing was shown, so the offer is still open")
        second.markShown()

        let third = PushPromptModel(push: model, system: system, defaults: defaults)
        await third.offer()
        XCTAssertFalse(third.isPresented)
    }

    @MainActor
    func testItIsNotOfferedOnceTheSystemAnswered() async throws {
        let allowed = FakeSystem()
        let (first, _) = try makePrompt(system: allowed)
        await first.offer()
        XCTAssertFalse(first.isPresented)

        let refused = FakeSystem()
        refused.authorized = false
        refused.asked = true
        let (second, _) = try makePrompt(system: refused)
        await second.offer()
        XCTAssertFalse(second.isPresented)
        XCTAssertEqual(second.permission, .denied)
    }

    @MainActor
    func testItIsNotOfferedWithPushOffOrSignedOut() async throws {
        let off = FakeSystem()
        off.authorized = false
        let (serverOff, _) = try makePrompt(push: false, system: off)
        await serverOff.offer()
        XCTAssertFalse(serverOff.isPresented)

        let out = FakeSystem()
        out.authorized = false
        let (signedOut, _) = try makePrompt(signedIn: false, system: out)
        await signedOut.offer()
        XCTAssertFalse(signedOut.isPresented)
    }

    @MainActor
    func testTurningOnAsksTheSystemAndRegistersThisPhone() async throws {
        let system = FakeSystem()
        system.authorized = false
        let (prompt, _) = try makePrompt(system: system)
        await prompt.offer()

        await prompt.accept()

        XCTAssertFalse(prompt.isPresented)
        XCTAssertEqual(system.requests, 1)
        XCTAssertEqual(prompt.permission, .allowed)
        XCTAssertEqual(system.registers, 1)
    }

    @MainActor
    func testARefusedPromptRegistersNothingAndIsNotAskedAgain() async throws {
        let system = FakeSystem()
        system.authorized = false
        system.allows = false
        let (prompt, _) = try makePrompt(system: system)
        await prompt.offer()

        await prompt.accept()

        XCTAssertEqual(prompt.permission, .denied)
        XCTAssertEqual(system.registers, 0)
        await prompt.offer()
        XCTAssertFalse(prompt.isPresented)
        XCTAssertEqual(system.requests, 1)
    }
}
