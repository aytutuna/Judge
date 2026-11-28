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
        app.home.caseName = "Pat"

        await app.account.signOut()
        XCTAssertNil(app.home.caseName)
        XCTAssertTrue(app.home.draftsStale)
        XCTAssertEqual(app.home.argument, "")
        XCTAssertEqual(app.home.otherSide, "")
        XCTAssertNil(app.home.otherName)
        withExtendedLifetime(container) {}
    }

    @MainActor
    func testAnExpiredSessionShowsAnEmptyFormAndTheSamePersonGetsItBack() async throws {
        let container = HistoryContainer.inMemory()
        _ = try routes(poll: "judging")
        let app = try PremiumFixtures.app(container: container)
        app.account.onUserKnown?("usr_a")
        let text = app.home.argument
        app.home.submit(app: app)
        try await PremiumFixtures.waitUntil("the running request") { app.home.acceptedAt != nil }

        app.account.sessionExpired()
        XCTAssertEqual(app.home.argument, "", "an empty, normal form")
        XCTAssertFalse(app.home.hasSavedVerdict, "the pending verdict is set aside with the text")

        app.account.onUserKnown?("usr_a")
        XCTAssertEqual(app.home.argument, text)
        XCTAssertTrue(app.home.hasSavedVerdict, "the pending verdict follows the stash")
        withExtendedLifetime(container) {}
    }

    @MainActor
    func testAnotherAccountNeverSeesTheStashAndKeepsItsOwnTyping() async throws {
        let container = HistoryContainer.inMemory()
        _ = try routes(poll: "judging")
        let app = try PremiumFixtures.app(container: container)
        app.account.onUserKnown?("usr_a")
        app.home.submit(app: app)
        try await PremiumFixtures.waitUntil("the running request") { app.home.acceptedAt != nil }
        app.account.sessionExpired()

        app.home.argument = "B's own text"
        app.account.onUserKnown?("usr_b")
        XCTAssertEqual(app.home.argument, "B's own text")
        XCTAssertFalse(app.home.hasSavedVerdict, "B cannot resume A's accepted verdict")

        app.account.onUserKnown?("usr_a")
        XCTAssertEqual(app.home.argument, "B's own text", "the stash was discarded")
        withExtendedLifetime(container) {}
    }

    @MainActor
    func testTheSamePersonKeepsWhatTheyTypedBeforeTheCheck() throws {
        let container = HistoryContainer.inMemory()
        let app = try PremiumFixtures.app(container: container)
        app.account.onUserKnown?("usr_a")
        app.account.sessionExpired()
        app.home.argument = "typed after the expiry"
        app.account.onUserKnown?("usr_a")
        XCTAssertEqual(app.home.argument, "typed after the expiry")
        withExtendedLifetime(container) {}
    }

    @MainActor
    func testAnAccountNeverNamedLeavesNothingForTheNextOne() throws {
        let container = HistoryContainer.inMemory()
        let app = try PremiumFixtures.app(container: container)
        app.account.sessionExpired()
        XCTAssertEqual(app.home.argument, "")
        app.account.onUserKnown?("usr_b")
        XCTAssertEqual(app.home.argument, "")
        withExtendedLifetime(container) {}
    }

    @MainActor
    func testSigningOutDiscardsTheStash() throws {
        let home = HomeModel(defaults: try XCTUnwrap(UserDefaults(suiteName: "judge.tests.\(UUID().uuidString)")))
        home.argument = "A's text"
        home.accountLeft(byUser: false, id: "usr_a")
        home.accountLeft(byUser: true)
        home.accountKnown("usr_a")
        XCTAssertEqual(home.argument, "")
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
    func testARelaunchGivesTheSamePersonTheirFormBack() throws {
        let defaults = try XCTUnwrap(UserDefaults(suiteName: "judge.tests.\(UUID().uuidString)"))
        let first = HomeModel(defaults: defaults)
        first.argument = "A's text"
        first.otherSide = "Sam's side"
        first.theirsOpen = true
        first.caseName = "Pat"
        first.accountLeft(byUser: false, id: "usr_a")
        XCTAssertEqual(first.argument, "")

        let second = HomeModel(defaults: defaults)
        XCTAssertEqual(second.argument, "", "nothing shows before the account is known")
        second.accountKnown("usr_a")
        XCTAssertEqual(second.argument, "A's text")
        XCTAssertEqual(second.otherSide, "Sam's side")
        XCTAssertTrue(second.theirsOpen)
        XCTAssertEqual(second.caseName, "Pat")
        XCTAssertEqual(HomeModel(defaults: defaults).argument, "", "restored once")
    }

    @MainActor
    func testARelaunchGivesAnotherPersonNothing() throws {
        let defaults = try XCTUnwrap(UserDefaults(suiteName: "judge.tests.\(UUID().uuidString)"))
        let first = HomeModel(defaults: defaults)
        first.argument = "A's text"
        first.accountLeft(byUser: false, id: "usr_a")

        let second = HomeModel(defaults: defaults)
        second.accountKnown("usr_b")
        XCTAssertEqual(second.argument, "")
        XCTAssertNil(second.caseName)
        let third = HomeModel(defaults: defaults)
        third.accountKnown("usr_a")
        XCTAssertEqual(third.argument, "", "discarded for good")
    }

    @MainActor
    func testAStashOlderThanADayIsDiscarded() throws {
        let defaults = try XCTUnwrap(UserDefaults(suiteName: "judge.tests.\(UUID().uuidString)"))
        let start = Date(timeIntervalSince1970: 1_800_000_000)
        let first = HomeModel(defaults: defaults)
        first.argument = "A's text"
        first.accountLeft(byUser: false, id: "usr_a", now: start)

        let fresh = HomeModel(defaults: defaults, now: start.addingTimeInterval(23 * 3600))
        fresh.accountKnown("usr_a", now: start.addingTimeInterval(23 * 3600))
        XCTAssertEqual(fresh.argument, "A's text")

        first.argument = "A again"
        first.accountLeft(byUser: false, id: "usr_a", now: start)
        let launched = HomeModel(defaults: defaults, now: start.addingTimeInterval(25 * 3600))
        XCTAssertNil(defaults.data(forKey: "formStash"), "gone at launch")
        launched.accountKnown("usr_a", now: start.addingTimeInterval(25 * 3600))
        XCTAssertEqual(launched.argument, "")

        first.argument = "A once more"
        first.accountLeft(byUser: false, id: "usr_a", now: start)
        let running = HomeModel(defaults: defaults, now: start)
        running.accountKnown("usr_a", now: start.addingTimeInterval(25 * 3600))
        XCTAssertEqual(running.argument, "", "gone when the account is named")
    }

    @MainActor
    func testTheSavedDraftsAreBlankedWhileAStashExists() throws {
        let defaults = try XCTUnwrap(UserDefaults(suiteName: "judge.tests.\(UUID().uuidString)"))
        let first = HomeModel(defaults: defaults)
        first.argument = "A's text"
        first.accountLeft(byUser: false, id: "usr_a")

        let relaunched = HomeModel(defaults: defaults)
        XCTAssertTrue(relaunched.blanksDrafts, "a snapshot with A's text must not be restored")
        relaunched.draftsBlanked()
        XCTAssertTrue(relaunched.blanksDrafts, "the stash is still there")
        relaunched.accountKnown("usr_a")
        XCTAssertFalse(relaunched.blanksDrafts)
    }

    @MainActor
    func testASecondExpiryWithoutAnOwnerKeepsTheFirstStash() throws {
        let defaults = try XCTUnwrap(UserDefaults(suiteName: "judge.tests.\(UUID().uuidString)"))
        let home = HomeModel(defaults: defaults)
        home.argument = "A's text"
        home.accountLeft(byUser: false, id: "usr_a")
        home.argument = "typed after"
        home.accountLeft(byUser: false, id: nil)
        XCTAssertEqual(home.argument, "", "an unknown person's text does not stay for the next one")
        home.argument = ""
        home.accountKnown("usr_a")
        XCTAssertEqual(home.argument, "A's text")
    }

    @MainActor
    func testALateExpiryWhileSignedOutDoesNothing() async throws {
        let container = HistoryContainer.inMemory()
        _ = try routes(poll: "ready")
        let app = try PremiumFixtures.app(container: container)
        app.account.onUserKnown?("usr_a")
        app.account.sessionExpired()
        app.home.argument = "typed after"
        app.account.sessionExpired()
        XCTAssertEqual(app.home.argument, "typed after")
        app.home.argument = ""
        app.account.onUserKnown?("usr_a")
        XCTAssertFalse(app.home.argument.isEmpty, "A's stash survived the late 401")
        withExtendedLifetime(container) {}
    }

    @MainActor
    func testTheSameOwnerWithATypedFormStillGetsTheRequestBack() async throws {
        let container = HistoryContainer.inMemory()
        let router = try routes(poll: "judging")
        let app = try PremiumFixtures.app(container: container)
        app.account.onUserKnown?("usr_a")
        app.home.submit(app: app)
        try await PremiumFixtures.waitUntil("the running request") { app.home.acceptedAt != nil }
        app.account.sessionExpired()
        XCTAssertFalse(app.home.hasSavedVerdict)

        app.home.argument = "typed after the expiry"
        app.account.onUserKnown?("usr_a")
        XCTAssertEqual(app.home.argument, "typed after the expiry", "the text is not replaced")
        XCTAssertTrue(app.home.hasSavedVerdict, "the paid request is not lost")
        _ = router
        withExtendedLifetime(container) {}
    }

    @MainActor
    func testTheAcceptedVerdictIsWaitedForWithoutAnotherPost() async throws {
        let container = HistoryContainer.inMemory()
        let router = try routes(poll: "judging")
        let app = try PremiumFixtures.app(container: container)
        app.account.onUserKnown?("usr_a")
        app.home.submit(app: app)
        try await PremiumFixtures.waitUntil("the running request") { app.home.acceptedAt != nil }
        app.account.sessionExpired()
        XCTAssertEqual(router.count("POST", Self.verdictPath), 1)

        router.on("GET", Self.pollPath, try poll("ready"))
        app.account.onUserKnown?("usr_a")
        try await PremiumFixtures.waitUntil("the verdict") { app.home.arrived != nil }
        XCTAssertEqual(router.count("POST", Self.verdictPath), 1, "no second post, so no second charge")
        XCTAssertEqual(router.count("POST", Self.clarifyPath), 1)
        withExtendedLifetime(container) {}
    }

    @MainActor
    func testNoAutoResumeWhenTheFormWasTypedMeanwhile() async throws {
        let container = HistoryContainer.inMemory()
        let router = try routes(poll: "judging")
        let app = try PremiumFixtures.app(container: container)
        app.account.onUserKnown?("usr_a")
        app.home.submit(app: app)
        try await PremiumFixtures.waitUntil("the running request") { app.home.acceptedAt != nil }
        app.account.sessionExpired()
        app.home.argument = "typed after the expiry"

        var seen: [Int] = []
        for _ in 0..<6 {
            try await Task.sleep(for: .milliseconds(100))
            seen.append(router.count("GET", Self.pollPath))
        }
        print("POLLSEEN", seen)
        let polls = router.count("GET", Self.pollPath)
        app.account.onUserKnown?("usr_a")
        XCTAssertFalse(app.home.isJudging)
        XCTAssertEqual(app.home.argument, "typed after the expiry")
        XCTAssertTrue(app.home.hasSavedVerdict, "kept for the account")
        try await Task.sleep(for: .milliseconds(100))
        XCTAssertEqual(router.count("GET", Self.pollPath), polls)
        withExtendedLifetime(container) {}
    }

    @MainActor
    private func failedResume(_ container: ModelContainer) async throws -> (AppModel, StubRouter) {
        let router = try routes(poll: "judging")
        router.on("POST", "/api/auth/email-otp/send-verification-otp", try PremiumFixtures.json(200, ["success": true]))
        router.on("POST", "/api/auth/sign-in/email-otp", try PremiumFixtures.json(200, [
            "token": "fr3sh",
            "user": ["id": "usr_alex001", "email": "alex@example.com", "name": "Alex", "image": NSNull()] as [String: Any],
        ]))
        let app = try PremiumFixtures.app(container: container)
        app.account.onUserKnown?("usr_alex001")
        app.home.submit(app: app)
        try await PremiumFixtures.waitUntil("the running request") { app.home.acceptedAt != nil }
        app.account.sessionExpired()

        router.on("GET", Self.pollPath, try PremiumFixtures.json(503, ["error": "x", "code": "unavailable"]))
        app.account.email = "alex@example.com"
        await app.account.sendCode(lang: .en)
        app.account.code = "123456"
        await app.account.verifyCode()
        try await PremiumFixtures.waitUntil("the failed resume") { app.home.error != nil && !app.home.isJudging }
        router.on("GET", Self.pollPath, try poll("ready"))
        return (app, router)
    }

    @MainActor
    func testARetryAfterAFailedResumeAsksNothingNew() async throws {
        let container = HistoryContainer.inMemory()
        let (app, router) = try await failedResume(container)
        app.home.submit(app: app)
        try await PremiumFixtures.waitUntil("the verdict") { app.home.arrived != nil }
        XCTAssertEqual(router.count("POST", Self.verdictPath), 1)
        XCTAssertEqual(router.count("POST", Self.clarifyPath), 1)
        withExtendedLifetime(container) {}
    }

    @MainActor
    func testEditingTheTextAfterAFailedResumeAsksAFreshVerdict() async throws {
        let container = HistoryContainer.inMemory()
        let (app, router) = try await failedResume(container)
        app.home.argument += " And one more thing about the bun."
        app.home.submit(app: app)
        try await PremiumFixtures.waitUntil("the clarify step") { router.count("POST", Self.clarifyPath) == 2 }
        try await PremiumFixtures.waitUntil("the new post") { router.count("POST", Self.verdictPath) == 2 }
        withExtendedLifetime(container) {}
    }

    @MainActor
    func testANewCaseAfterAFailedResumeAsksAFreshVerdict() async throws {
        let container = HistoryContainer.inMemory()
        let (app, router) = try await failedResume(container)
        app.home.judgeAnother()
        app.home.argument = "A different dispute about whose turn it is to do the dishes tonight."
        app.home.submit(app: app)
        try await PremiumFixtures.waitUntil("the clarify step") { router.count("POST", Self.clarifyPath) == 2 }
        try await PremiumFixtures.waitUntil("the new post") { router.count("POST", Self.verdictPath) == 2 }
        withExtendedLifetime(container) {}
    }

    @MainActor
    func testAFormSubmittedNormallyStillClearsWhenItFinishes() async throws {
        let container = HistoryContainer.inMemory()
        _ = try routes(poll: "ready")
        let app = try PremiumFixtures.app(container: container)
        _ = try await verdictOnScreen(app)
        XCTAssertEqual(app.home.argument, "")
        withExtendedLifetime(container) {}
    }

    @MainActor
    func testTheDraftsAreBlankedBeforeAnythingIsRestored() throws {
        let home = HomeModel(defaults: try XCTUnwrap(UserDefaults(suiteName: "judge.tests.\(UUID().uuidString)")))
        home.argument = "A's text"
        home.accountLeft(byUser: false, id: "usr_a")
        XCTAssertTrue(home.draftsStale)
    }

    @MainActor
    func testAnExportThatLandsAfterSigningOutIsDropped() async throws {
        let container = HistoryContainer.inMemory()
        let router = try routes(poll: "ready")
        let app = try PremiumFixtures.app(container: container)
        let reached = NSLock()
        nonisolated(unsafe) var hit = false
        let release = DispatchSemaphore(value: 0)
        let reply = try PremiumFixtures.json(200, ["verdicts": []])
        StubURLProtocol.handler = { request in
            guard request.url?.path == "/api/v1/me/export" else { return router.reply(to: request) }
            reached.withLock { hit = true }
            release.wait()
            return reply
        }
        let export = Task { try await app.exportData() }
        try await PremiumFixtures.waitUntil("the export request") { reached.withLock { hit } }

        await app.account.signOut()
        release.signal()
        let url = try await export.value
        XCTAssertNil(url)
        XCTAssertNil(app.exportedFile)
        let left = (try? FileManager.default.contentsOfDirectory(atPath: JudgeAPI.exportRoot.path)) ?? []
        XCTAssertTrue(left.allSatisfy { !FileManager.default.fileExists(atPath: JudgeAPI.exportRoot.appending(path: $0).appending(path: "judge-data.json").path) })
        withExtendedLifetime(container) {}
    }

    @MainActor
    func testALaunchClearsLeftoverExports() throws {
        let folder = JudgeAPI.exportRoot.appending(path: UUID().uuidString)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try Data("{}".utf8).write(to: folder.appending(path: "judge-data.json"))
        _ = try PremiumFixtures.app(container: HistoryContainer.inMemory())
        XCTAssertFalse(FileManager.default.fileExists(atPath: folder.path))
    }
}
