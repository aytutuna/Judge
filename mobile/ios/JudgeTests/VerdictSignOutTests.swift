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
        guard case .verdict(let id)? = app.home.path.last else {
            XCTFail("no verdict route")
            return ""
        }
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
    func testAVerdictBeforeTheAccountIsKnownIsShownButNotSaved() async throws {
        let container = HistoryContainer.inMemory()
        _ = try routes(poll: "ready")
        let app = try PremiumFixtures.app(container: container)
        XCTAssertNil(app.history.account)
        let id = try await verdictOnScreen(app)
        XCTAssertNotNil(app.home.session(id))
        XCTAssertTrue(try app.history.all().isEmpty, "no row without an owner")

        app.account.sessionExpired()
        XCTAssertTrue(try app.history.all().isEmpty)
        withExtendedLifetime(container) {}
    }

    @MainActor
    func testSigningOutClearsTheForm() async throws {
        let container = HistoryContainer.inMemory()
        _ = try routes(poll: "ready")
        let app = try PremiumFixtures.app(container: container)
        app.home.otherSide = "Sam is wrong."
        app.home.theirsOpen = true
        app.home.otherName = "Sam"

        await app.account.signOut()
        XCTAssertEqual(app.home.argument, "")
        XCTAssertEqual(app.home.otherSide, "")
        XCTAssertNil(app.home.otherName)
        withExtendedLifetime(container) {}
    }

    @MainActor
    func testAnotherAccountAfterAnExpiredSessionStartsClean() async throws {
        let container = HistoryContainer.inMemory()
        _ = try routes(poll: "judging")
        let app = try PremiumFixtures.app(container: container)
        app.account.onUserKnown?("usr_a")
        app.home.submit(app: app)
        try await PremiumFixtures.waitUntil("the running request") { app.home.acceptedAt != nil }
        app.account.sessionExpired()
        XCTAssertFalse(app.home.argument.isEmpty, "the same person can send it again")
        XCTAssertFalse(app.home.hasSavedVerdict, "held until /me names the account")

        app.account.onUserKnown?("usr_b")
        XCTAssertEqual(app.home.argument, "")
        XCTAssertFalse(app.home.hasSavedVerdict, "B cannot resume A's accepted verdict")
        withExtendedLifetime(container) {}
    }

    @MainActor
    func testTheSameAccountKeepsItsFormAfterAnExpiredSession() throws {
        let container = HistoryContainer.inMemory()
        let app = try PremiumFixtures.app(container: container)
        app.account.onUserKnown?("usr_a")
        app.account.sessionExpired()
        app.account.onUserKnown?("usr_a")
        XCTAssertFalse(app.home.argument.isEmpty)
        withExtendedLifetime(container) {}
    }

    @MainActor
    func testAnAccountNeverNamedLeavesNothingForTheNextOne() throws {
        let container = HistoryContainer.inMemory()
        let app = try PremiumFixtures.app(container: container)
        app.account.sessionExpired()
        app.account.onUserKnown?("usr_b")
        XCTAssertEqual(app.home.argument, "")
        withExtendedLifetime(container) {}
    }

    @MainActor
    func testTheExportFileGoesWhenTheAccountLeaves() async throws {
        let container = HistoryContainer.inMemory()
        _ = try routes(poll: "ready")
        let app = try PremiumFixtures.app(container: container)
        let folder = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let file = folder.appending(path: "judge-data.json")
        try Data("{}".utf8).write(to: file)
        app.exportedFile = file

        await app.account.signOut()
        XCTAssertFalse(FileManager.default.fileExists(atPath: file.path))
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

    @MainActor
    func testARelaunchAfterAnExpiredSessionHoldsTheDraftUntilTheAccountIsKnown() throws {
        let defaults = try XCTUnwrap(UserDefaults(suiteName: "judge.tests.\(UUID().uuidString)"))
        let first = HomeModel(defaults: defaults)
        first.accountLeft(byUser: false, id: "usr_a")
        XCTAssertTrue(first.holdsDraft)

        let same = HomeModel(defaults: defaults)
        XCTAssertTrue(same.holdsDraft, "nothing shows before the account is known")
        same.accountKnown("usr_a")
        XCTAssertFalse(same.holdsDraft)
        XCTAssertEqual(same.draftsDropped, 0)

        let other = HomeModel(defaults: defaults)
        XCTAssertFalse(other.holdsDraft, "the check passed once and is not repeated")
        other.accountLeft(byUser: false, id: "usr_a")
        let another = HomeModel(defaults: defaults)
        another.argument = "A's text"
        another.accountKnown("usr_b")
        XCTAssertEqual(another.argument, "")
        XCTAssertEqual(another.draftsDropped, 1)
        XCTAssertFalse(HomeModel(defaults: defaults).holdsDraft)
    }

    @MainActor
    func testARelaunchAfterAnAccountThatWasNeverNamedClearsOnTheNextSignIn() throws {
        let defaults = try XCTUnwrap(UserDefaults(suiteName: "judge.tests.\(UUID().uuidString)"))
        HomeModel(defaults: defaults).accountLeft(byUser: false, id: nil)
        let next = HomeModel(defaults: defaults)
        XCTAssertTrue(next.holdsDraft)
        next.accountKnown("usr_b")
        XCTAssertEqual(next.draftsDropped, 1)
        XCTAssertFalse(next.holdsDraft)
    }
}
