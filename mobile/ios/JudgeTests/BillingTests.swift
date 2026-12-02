import XCTest
@testable import Judge

/// The Billing and Usage data: GET /api/v1/me/billing and what the iPhone does with it.
final class BillingTests: XCTestCase {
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

    private func plan(source: String = "apple", status: String = "active", used: Int = 12, cap: Int = 35) -> [String: Any] {
        ["source": source, "status": status, "periodEnd": "2026-12-20T00:00:00.000Z", "used": used, "cap": cap]
    }

    func testAnAccountWithoutAPlanHasNoPlanAndKeepsItsCredits() throws {
        let info = try PremiumFixtures.decode(BillingInfo.self, ["plan": NSNull(), "credits": 4])
        XCTAssertNil(info.plan)
        XCTAssertEqual(info.credits, 4)
        let bare = try PremiumFixtures.decode(BillingInfo.self, [String: Any]())
        XCTAssertNil(bare.plan)
        XCTAssertEqual(bare.credits, 0)
    }

    func testThePlanReadsItsStateAndWhatIsLeft() throws {
        let info = try PremiumFixtures.decode(BillingInfo.self, ["plan": plan(used: 12), "credits": 0])
        let current = try XCTUnwrap(info.plan)
        XCTAssertEqual(current.left, 23)
        XCTAssertFalse(current.full)
        XCTAssertFalse(current.isCancelling)
        XCTAssertFalse(current.paymentFailed)

        let full = try PremiumFixtures.decode(BillingPlan.self, plan(status: "cancelling", used: 35))
        XCTAssertTrue(full.full)
        XCTAssertEqual(full.left, 0)
        XCTAssertTrue(full.isCancelling)

        let over = try PremiumFixtures.decode(BillingPlan.self, plan(used: 40))
        XCTAssertEqual(over.left, 0)

        let failed = try PremiumFixtures.decode(BillingPlan.self, plan(source: "stripe", status: "payment_failed"))
        XCTAssertTrue(failed.paymentFailed)
    }

    func testOnlyAnAppStorePlanCanBeManagedHere() throws {
        func manage(_ source: String) throws -> ManagePlan {
            ManagePlan.of(try PremiumFixtures.decode(BillingPlan.self, plan(source: source)))
        }
        XCTAssertEqual(try manage("apple"), .appStore)
        XCTAssertEqual(try manage("stripe"), .elsewhere)
        XCTAssertEqual(try manage("google"), .elsewhere)
        XCTAssertEqual(try manage("other"), .nothing)
        XCTAssertEqual(ManagePlan.appStoreURL.host, "apps.apple.com")
    }

    @MainActor
    func testTheModelLoadsThePlanAndForgetsItOnReset() async throws {
        let router = StubRouter()
        router.on("GET", "/api/v1/me/billing", try PremiumFixtures.json(200, ["plan": plan(), "credits": 2]))
        router.install()
        let model = BillingModel(api: api())

        await model.refresh()

        XCTAssertEqual(model.load, .loaded)
        XCTAssertEqual(model.plan?.used, 12)
        XCTAssertEqual(model.info?.credits, 2)
        XCTAssertEqual(router.sentHeaders("GET", "/api/v1/me/billing").first?["Authorization"], "Bearer s3ss10n")

        model.reset()
        XCTAssertEqual(model.load, .idle)
        XCTAssertNil(model.plan)
    }

    @MainActor
    func testAFailedLoadKeepsWhatWasShown() async throws {
        let router = StubRouter()
        router.on("GET", "/api/v1/me/billing", try PremiumFixtures.json(200, ["plan": plan(), "credits": 0]), try PremiumFixtures.json(503, ["code": "unavailable", "error": "later"]))
        router.install()
        let model = BillingModel(api: api())

        await model.refresh()
        await model.refresh()

        XCTAssertEqual(model.load, .loaded)
        XCTAssertNotNil(model.plan)

        let down = StubRouter()
        down.install()
        let fresh = BillingModel(api: api())
        await fresh.refresh()
        XCTAssertEqual(fresh.load, .failed)
    }

    @MainActor
    func testAnOlderAnswerDoesNotOverwriteANewerOne() async throws {
        let router = StubRouter()
        let gate = StubURLProtocol.Gate()
        var old = try PremiumFixtures.json(200, ["plan": plan(used: 3), "credits": 1])
        old.gate = gate
        router.on("GET", "/api/v1/me/billing", old, try PremiumFixtures.json(200, ["plan": plan(used: 4), "credits": 11]))
        router.install()
        let model = BillingModel(api: api())

        let first = Task { await model.refresh() }
        try await PremiumFixtures.waitUntil("the first read to go out") { router.count("GET", "/api/v1/me/billing") == 1 }
        await model.refresh()
        gate.open()
        await first.value

        XCTAssertEqual(model.info?.credits, 11)
        XCTAssertEqual(model.plan?.used, 4)
    }
}
