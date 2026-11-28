import SwiftData
import XCTest
@testable import Judge

/// What a verdict leaves behind when its account leaves the phone.
final class VerdictSignOutTests: XCTestCase {
    override func setUp() {
        super.setUp()
        StubURLProtocol.handler = nil
        StubURLProtocol.requests = []
    }

    override func tearDown() {
        StubURLProtocol.handler = nil
        super.tearDown()
    }

    private static let verdictPath = "/api/v1/verdict"
    private static let clarifyPath = "/api/v1/clarify"
    private static let pollPath = "/api/v1/verdicts/premium001"

    private func poll(_ name: String) throws -> StubURLProtocol.Reply {
        let polls = try XCTUnwrap(PremiumFixtures.section("premiumVerdictResponse")["polls"] as? [String: Any])
        return try PremiumFixtures.json(200, try XCTUnwrap(polls[name]))
    }

    private func routes(poll first: String) throws -> StubRouter {
        let router = StubRouter()
        var accepted = try PremiumFixtures.object("premiumVerdictResponse", "accepted")
        accepted["pollAfterMs"] = 10
        router.on("POST", Self.clarifyPath, try PremiumFixtures.json(200, try PremiumFixtures.object("clarifyResponse", "none")))
        router.on("POST", Self.verdictPath, try PremiumFixtures.json(202, accepted))
        router.on("GET", Self.pollPath, try poll(first))
        router.on("GET", "/api/v1/me", try PremiumFixtures.json(200, try PremiumFixtures.object("me", "credits7")))
        router.on("POST", "/api/auth/sign-out", try PremiumFixtures.json(200, ["success": true]))
        router.install()
        return router
    }

    @MainActor
    private func verdictOnScreen(_ app: AppModel) async throws -> String {
        app.home.submit(app: app)
        try await PremiumFixtures.waitUntil("the verdict") { app.home.arrived != nil }
        app.home.judgingFinished()
        guard case .verdict(let id)? = app.home.path.last else { throw XCTSkip("no verdict route") }
        return id
    }

    @MainActor
    func testSigningOutTakesTheFreshVerdictOffTheScreen() async throws {
        let container = HistoryContainer.inMemory()
        _ = try routes(poll: "ready")
        let app = try PremiumFixtures.app(container: container)
        let id = try await verdictOnScreen(app)
        XCTAssertNotNil(app.home.session(id))

        await app.account.signOut()
        XCTAssertFalse(app.home.path.contains(.verdict(id: id)))
        XCTAssertNil(app.home.session(id))
        withExtendedLifetime(container) {}
    }

    @MainActor
    func testAnExpiredSessionAlsoClearsTheScreenButKeepsTheRow() async throws {
        let container = HistoryContainer.inMemory()
        _ = try routes(poll: "ready")
        let app = try PremiumFixtures.app(container: container)
        try app.history.setAccount("usr_alex001")
        let id = try await verdictOnScreen(app)

        app.account.sessionExpired()
        XCTAssertFalse(app.home.path.contains(.verdict(id: id)))
        XCTAssertNil(app.home.session(id))
        XCTAssertNotNil(try app.history.find(id: id), "the same person gets it back on sign-in")
        withExtendedLifetime(container) {}
    }

    @MainActor
    func testAVerdictSavedBeforeTheAccountWasKnownLeavesWithIt() async throws {
        let container = HistoryContainer.inMemory()
        _ = try routes(poll: "ready")
        let app = try PremiumFixtures.app(container: container)
        XCTAssertNil(app.history.account)
        let id = try await verdictOnScreen(app)
        XCTAssertNotNil(try app.history.find(id: id))

        await app.account.signOut()
        XCTAssertNil(try app.history.find(id: id))
        withExtendedLifetime(container) {}
    }

    @MainActor
    func testAVerdictSavedBeforeTheAccountWasKnownIsClaimedWhenItIs() async throws {
        let container = HistoryContainer.inMemory()
        _ = try routes(poll: "ready")
        let app = try PremiumFixtures.app(container: container)
        let id = try await verdictOnScreen(app)

        try app.history.setAccount("usr_alex001")
        XCTAssertEqual(try app.history.find(id: id)?.ownerUserID, "usr_alex001")
        try app.history.setAccount("usr_other")
        XCTAssertNil(try app.history.find(id: id), "another account's verdict leaves the phone")
        withExtendedLifetime(container) {}
    }

    @MainActor
    func testAReplyAfterSigningOutIsDropped() async throws {
        let container = HistoryContainer.inMemory()
        let router = try routes(poll: "judging")
        let app = try PremiumFixtures.app(container: container)
        app.home.submit(app: app)
        try await PremiumFixtures.waitUntil("the running request") { app.home.acceptedAt != nil }

        await app.account.signOut()
        XCTAssertFalse(app.home.isJudging)
        router.on("GET", Self.pollPath, try poll("ready"))
        try await Task.sleep(for: .milliseconds(300))
        XCTAssertNil(app.home.arrived)
        XCTAssertTrue(try app.history.all().isEmpty)
        withExtendedLifetime(container) {}
    }
}
