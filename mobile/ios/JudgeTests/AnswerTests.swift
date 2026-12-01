import SwiftData
import XCTest
@testable import Judge

/// The invited person's page: its stage rules, the answer model against the
/// stub (no seat on open, the seat, the side with its key, a moved seat),
/// the case page read through the link, and how links and sign-in return to it.
final class AnswerTests: XCTestCase {
    private static let token = "Xk3pQ9vLm2Rt7YbN4cWd0A"
    private static let path = "/api/v1/respond/Xk3pQ9vLm2Rt7YbN4cWd0A"
    private static let longText = "My friend Sam says a hot dog is a sandwich. I say it is not."

    override func setUp() {
        super.setUp()
        StubURLProtocol.handler = nil
        StubURLProtocol.requests = []
    }

    override func tearDown() {
        StubURLProtocol.handler = nil
        super.tearDown()
    }

    // MARK: - Fixtures

    private func viewObject(
        _ status: String, answered: Bool = false, inAccount: Bool? = true, mode: String = "two_sided", party: String = "b", own: Bool = false
    ) -> [String: Any] {
        var object: [String: Any] = [
            "id": "case0000001", "role": "respondent", "yourParty": party, "status": status, "mode": mode,
            "respondentAnswered": answered, "ownInvite": own, "lang": "en",
        ]
        if let inAccount { object["inAccount"] = inAccount }
        return object
    }

    private func view(_ status: String, answered: Bool = false, inAccount: Bool? = true, mode: String = "two_sided", own: Bool = false) throws -> CaseView {
        try CaseDecoding.view(viewObject(status, answered: answered, inAccount: inAccount, mode: mode, own: own))
    }

    private func caseReply(_ status: String, answered: Bool = false, code: Int = 200) throws -> StubURLProtocol.Reply {
        try PremiumFixtures.json(code, ["case": viewObject(status, answered: answered)])
    }

    private func error(_ status: Int, _ code: String) throws -> StubURLProtocol.Reply {
        try PremiumFixtures.json(status, ["code": code, "error": code])
    }

    @MainActor
    private func setUpApp(_ router: StubRouter, token: String? = "s3ss10n") throws -> (AppModel, ModelContainer) {
        router.install()
        let container = HistoryContainer.inMemory()
        return (try PremiumFixtures.app(container: container, token: token), container)
    }

    // MARK: - Stage rules

    func testStages() throws {
        func stage(_ status: String, answered: Bool = false, inAccount: Bool? = true, mode: String = "two_sided", own: Bool = false) throws -> RespondStage {
            RespondStage.of(try view(status, answered: answered, inAccount: inAccount, mode: mode, own: own))
        }
        XCTAssertEqual(try stage("awaiting_respondent", own: true), .ownInvite)
        XCTAssertEqual(try stage("awaiting_respondent"), .form)
        XCTAssertEqual(try stage("awaiting_respondent", answered: true), .waiting)
        XCTAssertEqual(try stage("awaiting_respondent", answered: true, inAccount: false), .form, "another account is not spoken to as that side")
        XCTAssertEqual(try stage("awaiting_respondent", answered: true, inAccount: nil), .form)
        XCTAssertEqual(try stage("expired"), .expired)
        XCTAssertEqual(try stage("expired", answered: true), .expiredAnswered)
        XCTAssertEqual(try stage("judging", answered: true), .judging)
        XCTAssertEqual(try stage("judging", answered: true, inAccount: false), .closed)
        XCTAssertEqual(try stage("judging", mode: "one_sided"), .withoutYou)
        XCTAssertEqual(try stage("failed", answered: true), .failed)
        XCTAssertEqual(try stage("failed"), .closed)
        XCTAssertEqual(try stage("failed", mode: "one_sided"), .withoutYou)
        XCTAssertEqual(try stage("judged", answered: true), .closed, "a verdict needs a verdict to show")
        XCTAssertEqual(try stage("judged", mode: "one_sided"), .withoutYou)

        let judged = try PremiumFixtures.section("cases")["views"] as? [String: Any]
        var withVerdict = try CaseDecoding.view(try XCTUnwrap(judged?["judged"] as? [String: Any]))
        withVerdict.respondentAnswered = true
        withVerdict.inAccount = true
        XCTAssertEqual(RespondStage.of(withVerdict), .verdict)
        withVerdict.inAccount = false
        XCTAssertEqual(RespondStage.of(withVerdict), .verdict, "a bystander reads the verdict, as on the website")
        withVerdict.respondentAnswered = false
        withVerdict.inAccount = true
        XCTAssertEqual(RespondStage.of(withVerdict), .verdict, "a seat taken without writing a side reads it too")
        withVerdict.verdicts = []
        XCTAssertEqual(RespondStage.of(withVerdict), .closed, "nothing to read stays closed")

        XCTAssertTrue(RespondStage.waiting.answered)
        XCTAssertTrue(RespondStage.expiredAnswered.answered)
        XCTAssertFalse(RespondStage.form.answered)
        XCTAssertTrue(RespondStage.withoutYou.shut)
        XCTAssertFalse(RespondStage.failed.shut)
    }

    func testTheInviteViewCarriesItsFlags() throws {
        let decoded = try view("awaiting_respondent", inAccount: nil, own: true)
        XCTAssertTrue(decoded.ownInvite)
        XCTAssertNil(decoded.inAccount)
        XCTAssertEqual(try view("awaiting_respondent").inAccount, true)
    }

    // MARK: - Opening and taking the seat

    @MainActor
    func testOpeningTheLinkTakesNoSeat() async throws {
        let router = StubRouter()
        router.on("GET", Self.path, try caseReply("awaiting_respondent"))
        let (app, container) = try setUpApp(router)
        let model = app.makeAnswerModel(token: Self.token)

        await model.reload()
        XCTAssertEqual(model.load, .ready)
        XCTAssertEqual(model.stage, .form)
        XCTAssertFalse(model.seated)
        XCTAssertEqual(router.count("POST", Self.path + "/open"), 0)
        withExtendedLifetime(container) {}
    }

    @MainActor
    func testAnswerTakesTheSeat() async throws {
        let router = StubRouter()
        router.on("GET", Self.path, try caseReply("awaiting_respondent"))
        router.on("POST", Self.path + "/open", try caseReply("awaiting_respondent"))
        let (app, container) = try setUpApp(router)
        let model = app.makeAnswerModel(token: Self.token)
        await model.reload()

        await model.answer()
        XCTAssertTrue(model.seated)
        XCTAssertEqual(router.count("POST", Self.path + "/open"), 1)
        XCTAssertNil(model.openError)
        XCTAssertFalse(model.opening)
        withExtendedLifetime(container) {}
    }

    @MainActor
    func testAFullCaseAnswers409AndShowsAsClosed() async throws {
        let router = StubRouter()
        router.on("GET", Self.path, try caseReply("awaiting_respondent"))
        router.on("POST", Self.path + "/open", try error(409, "case_closed"))
        let (app, container) = try setUpApp(router)
        let model = app.makeAnswerModel(token: Self.token)
        await model.reload()

        await model.answer()
        XCTAssertTrue(model.full)
        XCTAssertFalse(model.seated)
        withExtendedLifetime(container) {}
    }

    @MainActor
    func testOpenRefusedWhenSignedOutEndsTheSession() async throws {
        let router = StubRouter()
        router.on("GET", Self.path, try caseReply("awaiting_respondent"))
        router.on("POST", Self.path + "/open", try error(401, "signin_required"))
        let (app, container) = try setUpApp(router)
        let model = app.makeAnswerModel(token: Self.token)
        await model.reload()
        XCTAssertTrue(app.account.isSignedIn)

        await model.answer()
        XCTAssertFalse(app.account.isSignedIn)
        XCTAssertFalse(model.seated)
        XCTAssertFalse(model.full)
        withExtendedLifetime(container) {}
    }

    @MainActor
    func testAnotherFailureOfOpenShowsItAndKeepsTheForm() async throws {
        let router = StubRouter()
        router.on("GET", Self.path, try caseReply("awaiting_respondent"))
        router.on("POST", Self.path + "/open", try error(429, "rate_limited"))
        let (app, container) = try setUpApp(router)
        let model = app.makeAnswerModel(token: Self.token)
        await model.reload()

        await model.answer()
        XCTAssertEqual(model.openError?.code, "rate_limited")
        XCTAssertFalse(model.full)
        withExtendedLifetime(container) {}
    }

    // MARK: - Load states

    @MainActor
    func testLoadStates() async throws {
        let router = StubRouter()
        router.on("GET", Self.path, try error(404, "not_found"))
        let (app, container) = try setUpApp(router)
        let model = app.makeAnswerModel(token: Self.token)
        XCTAssertEqual(model.load, .loading)

        await model.reload()
        XCTAssertEqual(model.load, .missing)

        router.on("GET", Self.path, try error(409, "case_closed"))
        await model.reload()
        XCTAssertEqual(model.load, .closed)

        router.on("GET", Self.path, StubURLProtocol.Reply(error: URLError(.notConnectedToInternet)))
        await model.reload()
        XCTAssertEqual(model.load, .error)

        router.on("GET", Self.path, try caseReply("awaiting_respondent"))
        await model.reload()
        XCTAssertEqual(model.load, .ready, "Try again reads it once more")

        router.on("GET", Self.path, StubURLProtocol.Reply(error: URLError(.notConnectedToInternet)))
        await model.reload()
        XCTAssertEqual(model.load, .ready, "a failed read keeps what was shown")
        XCTAssertNotNil(model.view)
        withExtendedLifetime(container) {}
    }

    @MainActor
    func testTheInviteIsReadAgainAfterSignInAndAfterTheAgeStep() async throws {
        let router = StubRouter()
        router.on("GET", Self.path, try caseReply("awaiting_respondent"))
        let (app, container) = try setUpApp(router)
        let model = app.makeAnswerModel(token: Self.token)

        await model.onAccount(signedIn: false, gated: false)
        XCTAssertEqual(router.count("GET", Self.path), 0, "the first sight of the account reads nothing")
        await model.onAccount(signedIn: true, gated: false)
        XCTAssertEqual(router.count("GET", Self.path), 1, "signing in reads it for the account")
        await model.onAccount(signedIn: true, gated: true)
        XCTAssertEqual(router.count("GET", Self.path), 1)
        await model.onAccount(signedIn: true, gated: false)
        XCTAssertEqual(router.count("GET", Self.path), 2, "a lifted age gate reads it again")
        await model.onAccount(signedIn: false, gated: false)
        XCTAssertEqual(router.count("GET", Self.path), 3)
        withExtendedLifetime(container) {}
    }

    // MARK: - The side

    @MainActor
    private func seated(_ router: StubRouter) async throws -> (AppModel, AnswerModel, ModelContainer) {
        router.on("GET", Self.path, try caseReply("awaiting_respondent"))
        router.on("POST", Self.path + "/open", try caseReply("awaiting_respondent"))
        let (app, container) = try setUpApp(router)
        let model = app.makeAnswerModel(token: Self.token)
        await model.reload()
        await model.answer()
        return (app, model, container)
    }

    @MainActor
    func testSubmitKeepsOneKeyAcrossRetriesAndSendsTheSide() async throws {
        let router = StubRouter()
        let (_, model, container) = try await seated(router)
        let sent = try PremiumFixtures.json(200, ["case": viewObject("judging", answered: true), "name_map": [["original": "Sam", "replacement": "Party A"]]])
        router.on("POST", Self.path, StubURLProtocol.Reply(error: URLError(.notConnectedToInternet)), sent)

        model.onText("  " + Self.longText + "  ")
        model.onName("Sam")
        XCTAssertTrue(model.canSubmit)
        await model.submit(suggestedName: "Alex")
        XCTAssertNotNil(model.error)
        XCTAssertFalse(model.text.isEmpty, "what was written stays")
        await model.submit(suggestedName: "Alex")

        let headers = router.sentHeaders("POST", Self.path)
        XCTAssertEqual(headers.count, 2)
        let key = try XCTUnwrap(headers[0]["Idempotency-Key"])
        XCTAssertFalse(key.isEmpty)
        XCTAssertEqual(headers[1]["Idempotency-Key"], key, "the same body is sent under the same key")
        let body = try PremiumFixtures.body(router.sentBodies("POST", Self.path).last)
        XCTAssertEqual(body["text"] as? String, Self.longText, "trimmed")
        XCTAssertEqual(body["displayName"] as? String, "Sam")
        XCTAssertEqual(body["party"] as? String, "b")
        XCTAssertEqual(model.stage, .judging)
        XCTAssertTrue(model.text.isEmpty)
        XCTAssertNil(model.error)
        withExtendedLifetime(container) {}
    }

    @MainActor
    func testAChangedBodyGetsANewKey() async throws {
        let router = StubRouter()
        let (_, model, container) = try await seated(router)
        router.on("POST", Self.path, StubURLProtocol.Reply(error: URLError(.notConnectedToInternet)))

        model.onText(Self.longText)
        await model.submit(suggestedName: nil)
        model.onText(Self.longText + " Really.")
        await model.submit(suggestedName: nil)
        let keys = router.sentHeaders("POST", Self.path).compactMap { $0["Idempotency-Key"] }
        XCTAssertEqual(keys.count, 2)
        XCTAssertNotEqual(keys[0], keys[1])
        withExtendedLifetime(container) {}
    }

    @MainActor
    func testASeatThatMovedIsTakenAgainAndTheTextStays() async throws {
        let router = StubRouter()
        let (_, model, container) = try await seated(router)
        router.on("POST", Self.path, try error(409, "seat_moved"))
        router.on("POST", Self.path + "/open", try PremiumFixtures.json(200, ["case": viewObject("awaiting_respondent", party: "c")]))

        model.onText(Self.longText)
        await model.submit(suggestedName: nil)
        XCTAssertTrue(model.moved)
        XCTAssertNil(model.error)
        XCTAssertEqual(model.text, Self.longText)
        XCTAssertEqual(model.view?.yourParty, .c)
        XCTAssertEqual(router.count("POST", Self.path + "/open"), 2)
        withExtendedLifetime(container) {}
    }

    @MainActor
    func testAFailedReopenShowsItsReason() async throws {
        let router = StubRouter()
        let (_, model, container) = try await seated(router)
        router.on("POST", Self.path, try error(409, "seat_moved"))
        router.on("POST", Self.path + "/open", try error(409, "case_closed"))

        model.onText(Self.longText)
        await model.submit(suggestedName: nil)
        XCTAssertFalse(model.moved)
        XCTAssertEqual(model.error?.code, "case_closed")
        XCTAssertFalse(model.full, "the form stays for what was written")
        XCTAssertEqual(model.text, Self.longText)
        withExtendedLifetime(container) {}
    }

    @MainActor
    func testTypingBeatsAreSpacedAndOnlyForASeatedPerson() async throws {
        let router = StubRouter()
        router.on("GET", Self.path, try caseReply("awaiting_respondent"))
        router.on("POST", Self.path + "/open", try caseReply("awaiting_respondent"))
        router.on("POST", Self.path + "/typing", try PremiumFixtures.json(200, ["ok": true]))
        let (app, container) = try setUpApp(router)
        let model = app.makeAnswerModel(token: Self.token)
        var clock = Date(timeIntervalSince1970: 1_000)
        model.now = { clock }
        await model.reload()

        model.onText("a")
        XCTAssertEqual(router.count("POST", Self.path + "/typing"), 0, "no seat, no beat")
        await model.answer()
        model.onText("ab")
        try await PremiumFixtures.waitUntil("first beat") { router.count("POST", Self.path + "/typing") == 1 }
        clock = clock.addingTimeInterval(1)
        model.onText("abc")
        clock = clock.addingTimeInterval(3)
        model.onText("abcd")
        try await PremiumFixtures.waitUntil("second beat") { router.count("POST", Self.path + "/typing") == 2 }
        try await Task.sleep(for: .milliseconds(50))
        XCTAssertEqual(router.count("POST", Self.path + "/typing"), 2)
        withExtendedLifetime(container) {}
    }

    @MainActor
    func testEvidenceGoesThroughTheLink() async throws {
        let router = StubRouter()
        router.on("POST", Self.path + "/evidence", try PremiumFixtures.json(200, ["items": [["index": 0, "status": "ok", "token": "tok1"]]]))
        router.on("POST", "/api/v1/evidence", try PremiumFixtures.json(200, ["items": []]))
        let (app, container) = try setUpApp(router)
        let model = app.makeAnswerModel(token: Self.token)
        XCTAssertEqual(model.evidence.invite, Self.token)

        let image = try PremiumFixtures.image(width: 200, height: 200, type: .png)
        let ids = model.evidence.reserve(1)
        await model.evidence.process(ids, files: [image], api: app.api, account: app.account)
        XCTAssertEqual(router.count("POST", Self.path + "/evidence"), 1)
        XCTAssertEqual(router.count("POST", "/api/v1/evidence"), 0)
        XCTAssertEqual(model.evidence.tokens, ["tok1"])
        withExtendedLifetime(container) {}
    }

    // MARK: - After answering

    @MainActor
    func testTheCaseScreenRunsThroughTheRespondRoutes() async throws {
        let router = StubRouter()
        let removed = try PremiumFixtures.json(200, ["removed": true, "removedAt": "2026-11-28T00:00:00.000Z", "case": viewObject("awaiting_respondent", answered: true)])
        router.on("GET", Self.path, try caseReply("awaiting_respondent", answered: true))
        router.on("POST", Self.path + "/removal", removed)
        router.on("PATCH", Self.path + "/display", try caseReply("awaiting_respondent", answered: true))
        let (app, container) = try setUpApp(router)
        let first = try view("awaiting_respondent", answered: true)
        let model = app.makeInviteCaseModel(token: Self.token, first: first)

        await model.reload()
        XCTAssertEqual(router.count("GET", Self.path), 1)
        XCTAssertEqual(RespondStage.of(try XCTUnwrap(model.view)), .waiting)

        model.displayNameDraft = "Sam"
        await model.saveDisplayName()
        XCTAssertEqual(router.count("PATCH", Self.path + "/display"), 1)
        XCTAssertEqual(router.count("PATCH", "/api/v1/cases/case0000001/display"), 0)

        await model.remove()
        XCTAssertEqual(router.count("POST", Self.path + "/removal"), 1)
        XCTAssertEqual(router.count("POST", "/api/v1/cases/case0000001/removal"), 0)
        XCTAssertTrue(app.makeInviteCaseModel(token: Self.token, first: nil) === model, "one model per invite")
        withExtendedLifetime(container) {}
    }

    @MainActor
    func testAppealGoesThroughTheLink() async throws {
        let router = StubRouter()
        router.on("POST", Self.path + "/appeals", try PremiumFixtures.json(202, ["case": viewObject("judging", answered: true), "name_map": [] as [Any]]))
        let (app, container) = try setUpApp(router)
        let model = app.makeInviteCaseModel(token: Self.token, first: try view("judged", answered: true))
        model.appealText = "One more thing the judges should know about that night."

        await model.submitAppeal()
        XCTAssertEqual(router.count("POST", Self.path + "/appeals"), 1)
        XCTAssertEqual(router.count("POST", "/api/v1/cases/case0000001/appeals"), 0)
        XCTAssertFalse((router.sentHeaders("POST", Self.path + "/appeals").first?["Idempotency-Key"] ?? "").isEmpty)
        XCTAssertEqual(model.view?.status, .judging)
        withExtendedLifetime(container) {}
    }

    // MARK: - Links and routes

    func testLinkParsing() {
        let site = AppConfig.production
        XCTAssertEqual(AppLink.parse(URL(string: "https://okjudge.com/r/Xk3pQ9vLm2Rt7YbN4cWd0A")!, site: site), .invite(token: "Xk3pQ9vLm2Rt7YbN4cWd0A"))
        XCTAssertEqual(AppLink.parse(URL(string: "https://www.okjudge.com/r/abc_-1")!, site: site), .invite(token: "abc_-1"))
        XCTAssertNil(AppLink.parse(URL(string: "https://okjudge.com/r/bad%20token")!, site: site))
        XCTAssertNil(AppLink.parse(URL(string: "https://okjudge.com/r/")!, site: site))
        XCTAssertNil(AppLink.parse(URL(string: "https://okjudge.com/r/a/b")!, site: site))
        XCTAssertNil(AppLink.parse(URL(string: "https://example.com/r/abc")!, site: site))
    }

    @MainActor
    func testAnInviteLinkOpensTheAnswerPage() throws {
        let (app, container) = try setUpApp(StubRouter())
        app.menuOpen = true
        app.tab = .settings
        app.home.path = [.saved(id: "x")]

        app.open(.invite(token: "tok1"))
        XCTAssertEqual(app.home.path, [.saved(id: "x"), .invite(token: "tok1")], "what was open stays under it")
        XCTAssertEqual(app.tab, .new)
        XCTAssertFalse(app.menuOpen)
        app.open(.invite(token: "tok1"))
        XCTAssertEqual(app.home.path, [.saved(id: "x"), .invite(token: "tok1")], "the same page is not pushed twice")
        app.open(.invite(token: "tok2"))
        XCTAssertEqual(app.home.path, [.saved(id: "x"), .invite(token: "tok1"), .invite(token: "tok2")])
        withExtendedLifetime(container) {}
    }

    // MARK: - Leaving and coming back

    @MainActor
    func testSigningOutClosesTheInvitePage() async throws {
        let router = StubRouter()
        let (app, container) = try setUpApp(router)
        app.historyUser = "u1"
        app.home.path = [.invite(token: "tok1")]
        _ = app.makeAnswerModel(token: "tok1")

        await app.account.signOut()
        XCTAssertEqual(app.home.path, [])
        app.account.onUserKnown?("u1")
        XCTAssertEqual(app.home.path, [], "a plain sign-out does not bring it back")
        withExtendedLifetime(container) {}
    }

    @MainActor
    func testAnExpiredSessionBringsTheInviteBackEmptyForTheSameAccountOnly() throws {
        let (app, container) = try setUpApp(StubRouter())
        app.historyUser = "u1"
        app.home.path = [.invite(token: "tok1")]
        let model = app.makeAnswerModel(token: "tok1")
        model.onText("what I had typed")
        model.onName("Sam")

        app.account.sessionExpired()
        XCTAssertEqual(app.home.path, [])
        XCTAssertTrue(app.makeAnswerModel(token: "tok1") !== model, "no model is kept")
        XCTAssertEqual(model.text, "", "the page still showing the old model is wiped")
        XCTAssertNil(model.typedName)
        XCTAssertNil(model.view)
        app.account.onUserKnown?("u1")
        XCTAssertEqual(app.home.path, [.invite(token: "tok1")])
        XCTAssertEqual(app.makeAnswerModel(token: "tok1").text, "", "it comes back empty")

        app.home.path = [.invite(token: "tok1")]
        app.historyUser = "u1"
        app.account.sessionExpired()
        app.account.onUserKnown?("u2")
        XCTAssertEqual(app.home.path, [], "another account does not get it")
        withExtendedLifetime(container) {}
    }

    @MainActor
    func testSwitchAccountReturnsOnlyForADifferentAccount() async throws {
        let router = StubRouter()
        let (app, container) = try setUpApp(router)
        app.historyUser = "u1"
        app.home.path = [.invite(token: "tok1")]

        await app.switchAccount(from: "tok1")
        XCTAssertFalse(app.account.isSignedIn)
        XCTAssertTrue(app.account.isSignInPresented)
        XCTAssertEqual(app.home.path, [])
        app.account.onUserKnown?("u1")
        XCTAssertEqual(app.home.path, [], "the same account that left does not get it back")

        app.home.path = [.invite(token: "tok1")]
        app.historyUser = "u1"
        app.account.preload(config: try PremiumFixtures.config("full"), info: try PremiumFixtures.me("credits7"))
        await app.switchAccount(from: "tok1")
        app.account.onUserKnown?("u2")
        XCTAssertEqual(app.home.path, [.invite(token: "tok1")])
        withExtendedLifetime(container) {}
    }

    @MainActor
    func testClosingSignInWithNobodyForgetsTheInvite() throws {
        let (app, container) = try setUpApp(StubRouter())
        app.historyUser = "u1"
        app.home.path = [.invite(token: "tok1")]
        app.account.sessionExpired()

        app.signInClosed()
        app.account.onUserKnown?("u1")
        XCTAssertEqual(app.home.path, [], "nobody signed in, so nothing is reopened")
        withExtendedLifetime(container) {}
    }

    // MARK: - Sessions that end under the page

    @MainActor
    func testAReadRefusedAs401EndsTheSession() async throws {
        let router = StubRouter()
        router.on("GET", Self.path, try error(401, "signin_required"))
        let (app, container) = try setUpApp(router)
        let model = app.makeAnswerModel(token: Self.token)
        XCTAssertTrue(app.account.isSignedIn)
        await model.reload()
        XCTAssertFalse(app.account.isSignedIn)
        withExtendedLifetime(container) {}
    }

    @MainActor
    func testASideRefusedAs401EndsTheSession() async throws {
        let router = StubRouter()
        let (app, model, container) = try await seated(router)
        router.on("POST", Self.path, try error(401, "signin_required"))
        model.onText(Self.longText)
        await model.submit(suggestedName: nil)
        XCTAssertFalse(app.account.isSignedIn)
        XCTAssertNil(model.error)
        withExtendedLifetime(container) {}
    }

    @MainActor
    func testATypingBeatRefusedAs401EndsTheSession() async throws {
        let router = StubRouter()
        let (app, model, container) = try await seated(router)
        router.on("POST", Self.path + "/typing", try error(401, "signin_required"))
        model.onText("typing")
        try await PremiumFixtures.waitUntil("session ended") { !app.account.isSignedIn }
        withExtendedLifetime(container) {}
    }

    @MainActor
    func testAMovedSeatWhoseReopenEndsTheSessionShowsNoError() async throws {
        let router = StubRouter()
        let (app, model, container) = try await seated(router)
        router.on("POST", Self.path, try error(409, "seat_moved"))
        router.on("POST", Self.path + "/open", try error(401, "signin_required"))
        model.onText(Self.longText)
        await model.submit(suggestedName: nil)
        XCTAssertFalse(app.account.isSignedIn)
        XCTAssertNil(model.error)
        XCTAssertFalse(model.moved)
        withExtendedLifetime(container) {}
    }

    // MARK: - Where the invite comes back

    @MainActor
    func testAnInviteDoesNotComeBackOverSomethingOpenedMeanwhile() throws {
        let (app, container) = try setUpApp(StubRouter())
        app.historyUser = "u1"
        app.home.path = [.invite(token: "tok1")]
        let model = app.makeAnswerModel(token: "tok1")
        app.account.sessionExpired()

        app.open(.invite(token: "tok2"))
        app.account.onUserKnown?("u1")
        XCTAssertEqual(app.home.path, [.invite(token: "tok2")], "a newer link wins")
        XCTAssertTrue(app.makeAnswerModel(token: "tok1") !== model, "the old memory is dropped")
        withExtendedLifetime(container) {}
    }

    @MainActor
    func testAnInviteStaysUnderPagesThatWereOpenBeneathIt() throws {
        let (app, container) = try setUpApp(StubRouter())
        app.historyUser = "u1"
        app.home.path = [.pricing, .invite(token: "tok1")]
        app.account.sessionExpired()
        XCTAssertEqual(app.home.path, [.pricing])
        app.account.onUserKnown?("u1")
        XCTAssertEqual(app.home.path, [.pricing, .invite(token: "tok1")])
        withExtendedLifetime(container) {}
    }

    @MainActor
    func testAnInviteDoesNotComeBackWhenThePersonIsOnAnotherTab() throws {
        let (app, container) = try setUpApp(StubRouter())
        app.historyUser = "u1"
        app.home.path = [.invite(token: "tok1")]
        app.account.sessionExpired()
        app.tab = .settings
        app.account.onUserKnown?("u1")
        XCTAssertEqual(app.home.path, [])
        app.tab = .new
        app.account.onUserKnown?("u1")
        XCTAssertEqual(app.home.path, [], "the memory is spent")
        withExtendedLifetime(container) {}
    }

    @MainActor
    func testAVerdictUnderTheInviteGoesAndTheInviteComesBackOnItsOwn() throws {
        let (app, container) = try setUpApp(StubRouter())
        app.historyUser = "u1"
        app.home.path = [.verdict(id: "v1"), .invite(token: "tok1")]
        app.account.sessionExpired()
        XCTAssertEqual(app.home.path, [], "the account's verdict page goes too")
        app.account.onUserKnown?("u1")
        XCTAssertEqual(app.home.path, [.invite(token: "tok1")])
        withExtendedLifetime(container) {}
    }

    @MainActor
    func testOpeningTheSameInviteWhileSignInIsUpDoesNotStackIt() throws {
        let (app, container) = try setUpApp(StubRouter())
        app.historyUser = "u1"
        app.home.path = [.invite(token: "tok1")]
        app.account.sessionExpired()
        XCTAssertTrue(app.account.isSignInPresented)

        app.open(.invite(token: "tok1"))
        app.account.onUserKnown?("u1")
        XCTAssertEqual(app.home.path, [.invite(token: "tok1")])
        withExtendedLifetime(container) {}
    }

    @MainActor
    func testAStale401DoesNotEndANewerSession() async throws {
        let router = StubRouter()
        router.on("GET", Self.path, try error(401, "signin_required"))
        let (app, container) = try setUpApp(router)
        let model = app.makeAnswerModel(token: Self.token)
        let store = try XCTUnwrap(app.api.tokenStore as? MemoryTokenStore)
        let stale = try error(401, "signin_required")
        // A fresh sign-in lands while the request is still out.
        StubURLProtocol.handler = { _ in
            store.setToken("newer-session")
            return stale
        }
        await model.reload()
        XCTAssertTrue(app.account.isSignedIn, "the 401 belonged to the session that was replaced")
        withExtendedLifetime(container) {}
    }

    @MainActor
    func testSigningInAgainToDeleteRecordsNoReturn() async throws {
        let (app, container) = try setUpApp(StubRouter())
        app.historyUser = "u1"
        app.home.path = [.invite(token: "tok1")]
        await app.account.signInAgainToDelete()
        XCTAssertEqual(app.home.path, [])
        app.account.onUserKnown?("u1")
        XCTAssertEqual(app.home.path, [], "the delete flow is not interrupted by a page")
        withExtendedLifetime(container) {}
    }

    @MainActor
    func testClosingSignInResetsTheModelTheScreenStillHolds() throws {
        let (app, container) = try setUpApp(StubRouter())
        app.historyUser = "u1"
        app.home.path = [.invite(token: "tok1")]
        let model = app.makeAnswerModel(token: "tok1")
        model.onText("private words")
        app.account.sessionExpired()
        app.signInClosed()
        XCTAssertEqual(model.text, "")
        withExtendedLifetime(container) {}
    }
}
