import XCTest
@testable import Judge

/// Settings > Notifications: the rows, the calls and how a refused change goes back.
final class NotifyTests: XCTestCase {
    override func setUp() {
        super.setUp()
        StubURLProtocol.handler = nil
        StubURLProtocol.requests = []
    }

    override func tearDown() {
        StubURLProtocol.handler = nil
        super.tearDown()
    }

    private func api() -> JudgeAPI {
        JudgeAPI(baseURL: AppConfig.production, userAgent: "Judge-iOS/test", tokenStore: MemoryTokenStore(token: "s3ss10n"), session: StubURLProtocol.session())
    }

    private func body(verdictEmail: Bool = false, acceptedPush: Bool = true, answeredPush: Bool = true) -> [String: Any] {
        [
            "switches": ["answered": true, "verdict": true, "friend_request": true, "friend_case": true],
            "events": [
                "answered": ["push": answeredPush, "email": true],
                "verdict": ["push": true, "email": verdictEmail],
                "failed": ["push": true, "email": true],
                "friend_request": ["push": true, "email": true],
                "accepted": ["push": acceptedPush, "email": true],
                "friend_case": ["push": true, "email": true],
            ],
            "badge": true,
            "devices": 1,
        ]
    }

    func testTheSettingsDecodeAndAMissingEventReadsAsOn() throws {
        let settings = try PremiumFixtures.decode(NotifySettings.self, body())
        XCTAssertFalse(settings.channels("verdict").email)
        XCTAssertTrue(settings.channels("verdict").push)
        XCTAssertTrue(settings.badge)
        XCTAssertEqual(settings.devices, 1)

        let bare = try PremiumFixtures.decode(NotifySettings.self, [String: Any]())
        XCTAssertEqual(bare.channels("answered"), .on)
        XCTAssertTrue(bare.badge)
    }

    func testFriendRequestsStandForTheRequestAndTheAcceptedEvents() throws {
        XCTAssertEqual(NotifyRow.friendRequest.events, ["friend_request", "accepted"])
        XCTAssertEqual(NotifyRow.failed.events, ["failed"])
        XCTAssertEqual(NotifyRow.allCases.count, 5)

        // On only while both are on.
        let settings = try PremiumFixtures.decode(NotifySettings.self, body(acceptedPush: false))
        XCTAssertFalse(settings.isOn(.friendRequest, .push))
        XCTAssertTrue(settings.isOn(.friendRequest, .email))
        XCTAssertTrue(settings.isOn(.friendCase, .push))
    }

    func testChangingARowChangesEveryEventBehindItAndOnlyThatChannel() throws {
        let settings = try PremiumFixtures.decode(NotifySettings.self, body())
        let off = settings.setting(.friendRequest, .push, to: false)
        XCTAssertFalse(off.channels("friend_request").push)
        XCTAssertFalse(off.channels("accepted").push)
        XCTAssertTrue(off.channels("friend_request").email)
        XCTAssertTrue(off.channels("friend_case").push)
        XCTAssertEqual(settings.channels("friend_request").push, true)
    }

    @MainActor
    func testASwitchChangesAtOnceAndTheEventsGoToTheServer() async throws {
        let router = StubRouter()
        router.on("GET", "/api/v1/me/push", try PremiumFixtures.json(200, body()))
        router.on("PATCH", "/api/v1/me/push", try PremiumFixtures.json(200, body(verdictEmail: true)))
        router.install()
        let model = NotifyModel(api: api())
        await model.refresh()
        XCTAssertEqual(model.load, .loaded)
        XCTAssertEqual(model.settings?.isOn(.verdict, .email), false)

        model.set(.verdict, .email, to: true)
        XCTAssertEqual(model.settings?.isOn(.verdict, .email), true)
        try await PremiumFixtures.waitUntil("patched") { router.count("PATCH", "/api/v1/me/push") == 1 }

        let sent = try PremiumFixtures.body(router.sentBodies("PATCH", "/api/v1/me/push").first)
        XCTAssertEqual(sent["events"] as? [String: [String: Bool]], ["verdict": ["email": true]])
        XCTAssertFalse(model.saveFailed)
    }

    @MainActor
    func testAFriendRequestsSwitchWritesBothEvents() async throws {
        let router = StubRouter()
        router.on("GET", "/api/v1/me/push", try PremiumFixtures.json(200, body()))
        router.on("PATCH", "/api/v1/me/push", try PremiumFixtures.json(200, body(acceptedPush: false)))
        router.install()
        let model = NotifyModel(api: api())
        await model.refresh()

        model.set(.friendRequest, .push, to: false)
        try await PremiumFixtures.waitUntil("patched") { router.count("PATCH", "/api/v1/me/push") == 1 }

        let sent = try PremiumFixtures.body(router.sentBodies("PATCH", "/api/v1/me/push").first)
        XCTAssertEqual(
            sent["events"] as? [String: [String: Bool]],
            ["friend_request": ["push": false], "accepted": ["push": false]]
        )
    }

    @MainActor
    func testTheBadgeSwitchSendsOnlyTheBadge() async throws {
        var off = body()
        off["badge"] = false
        let router = StubRouter()
        router.on("GET", "/api/v1/me/push", try PremiumFixtures.json(200, body()))
        router.on("PATCH", "/api/v1/me/push", try PremiumFixtures.json(200, off))
        router.install()
        let model = NotifyModel(api: api())
        await model.refresh()

        model.setBadge(false)
        XCTAssertEqual(model.settings?.badge, false)
        try await PremiumFixtures.waitUntil("patched") { router.count("PATCH", "/api/v1/me/push") == 1 }

        let sent = try PremiumFixtures.body(router.sentBodies("PATCH", "/api/v1/me/push").first)
        XCTAssertEqual(sent as? [String: Bool], ["badge": false])
    }

    @MainActor
    func testARefusedChangeGoesBackAndSaysSo() async throws {
        let router = StubRouter()
        router.on("GET", "/api/v1/me/push", try PremiumFixtures.json(200, body()))
        router.on("PATCH", "/api/v1/me/push", try PremiumFixtures.json(500, ["code": "unavailable", "error": "later"]))
        router.install()
        let model = NotifyModel(api: api())
        await model.refresh()

        model.set(.answered, .push, to: false)
        XCTAssertEqual(model.settings?.isOn(.answered, .push), false)
        try await PremiumFixtures.waitUntil("failed") { model.saveFailed && model.settings?.isOn(.answered, .push) == true }

        XCTAssertTrue(model.saveFailed)
        XCTAssertEqual(model.settings?.isOn(.answered, .push), true)
    }

    @MainActor
    func testARefusedChangeGoesBackEvenWhenTheNextReadFailsToo() async throws {
        let router = StubRouter()
        router.on("GET", "/api/v1/me/push", try PremiumFixtures.json(200, body()))
        router.on("PATCH", "/api/v1/me/push", try PremiumFixtures.json(500, ["code": "unavailable", "error": "later"]))
        router.install()
        let model = NotifyModel(api: api())
        await model.refresh()
        router.on("GET", "/api/v1/me/push", try PremiumFixtures.json(500, ["code": "unavailable", "error": "later"]))

        model.set(.answered, .push, to: false)
        try await PremiumFixtures.waitUntil("failed") { model.saveFailed }

        XCTAssertEqual(model.settings?.isOn(.answered, .push), true)
    }

    func testOnlyTheFailedRowHasNoEmailSwitch() {
        XCTAssertFalse(NotifyRow.failed.hasEmail)
        XCTAssertTrue(NotifyRow.allCases.filter { $0 != .failed }.allSatisfy { $0.hasEmail })
    }

    @MainActor
    func testTheCookieIsNotNeededTheAppUsesItsBearerToken() async throws {
        let router = StubRouter()
        router.on("GET", "/api/v1/me/push", try PremiumFixtures.json(200, body()))
        router.install()
        let model = NotifyModel(api: api())

        await model.refresh()

        XCTAssertEqual(router.sentHeaders("GET", "/api/v1/me/push").first?["Authorization"], "Bearer s3ss10n")
    }

    @MainActor
    func testAFailedFirstLoadShowsTheErrorState() async {
        let router = StubRouter()
        router.install()
        let model = NotifyModel(api: api())

        await model.refresh()

        XCTAssertEqual(model.load, .failed)
        XCTAssertNil(model.settings)
    }
}
