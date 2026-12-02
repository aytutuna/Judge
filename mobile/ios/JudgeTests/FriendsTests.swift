import XCTest
@testable import Judge

/// The Friends models and their calls, against the URLProtocol stub.
final class FriendsTests: XCTestCase {
    private static let device = "F2D4C1B0-1111-4222-8333-944455556666"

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
        JudgeAPI(baseURL: AppConfig.production, userAgent: "Judge-iOS/test", tokenStore: MemoryTokenStore(token: "s3ss10n"), session: StubURLProtocol.session(), deviceID: Self.device)
    }

    private static let since = "2026-11-01T10:00:00.000Z"

    private static var overview: [String: Any] {
        [
            "profile": ["username": "sam", "displayName": "Sam"],
            "friends": [["id": "f1", "username": "ann", "displayName": NSNull(), "since": since]],
            "counts": ["incoming": 1, "casesWaiting": 1],
        ]
    }

    private static var empty: [String: Any] {
        ["friends": [Any](), "counts": ["incoming": 0, "casesWaiting": 0], "canJoinAt": NSNull()]
    }

    /// The routes of a signed-in account with a profile, one request and one case waiting.
    private func routes() throws -> StubRouter {
        let router = StubRouter()
        router.on("GET", "/api/v1/friends", try PremiumFixtures.json(200, Self.overview))
        router.on("GET", "/api/v1/friends/requests", try PremiumFixtures.json(200, [
            "incoming": [["id": "r1", "username": "bob", "displayName": "Bob", "via": "code", "createdAt": Self.since, "expiresAt": Self.since]],
            "outgoing": [["id": "r2", "username": "cy", "displayName": NSNull(), "createdAt": Self.since, "expiresAt": Self.since]],
        ]))
        router.on("GET", "/api/v1/friends/cases", try PremiumFixtures.json(200, [
            "cases": [["id": "d1", "from": "ann", "fromDisplayName": NSNull(), "sides": 3, "expiresAt": Self.since, "createdAt": Self.since]],
        ]))
        router.on("GET", "/api/v1/friends/code", try PremiumFixtures.json(200, ["active": true]))
        return router
    }

    // MARK: - Types

    func testTheOverviewDecodesWithPiecesMissing() throws {
        let bare = try PremiumFixtures.decode(FriendsOverview.self, [String: Any]())
        XCTAssertNil(bare.profile)
        XCTAssertTrue(bare.friends.isEmpty)
        XCTAssertEqual(bare.counts, FriendCounts(incoming: 0, casesWaiting: 0))

        let full = try PremiumFixtures.decode(FriendsOverview.self, Self.overview)
        XCTAssertEqual(full.profile?.displayName, "Sam")
        XCTAssertNil(full.friends.first?.displayName)
        XCTAssertEqual(full.counts.casesWaiting, 1)
    }

    func testAnUnknownRelationReadsAsNone() throws {
        let hit = try PremiumFixtures.decode(FriendHit.self, ["username": "ann", "relation": "blocked"])
        XCTAssertEqual(hit.relation, .none)
        let sent = try PremiumFixtures.decode(FriendHit.self, ["username": "ann", "displayName": "Ann", "relation": "sent"])
        XCTAssertEqual(sent.relation, .sent)
    }

    func testAPersonShowsAsNameAndUsernameOrJustTheUsername() {
        XCTAssertEqual(FriendLabel.text(.en, displayName: nil, username: "ann"), "@ann")
        XCTAssertEqual(FriendLabel.text(.en, displayName: "  ", username: "ann"), "@ann")
        XCTAssertEqual(FriendLabel.text(.en, displayName: "Ann", username: "ann"), "Ann (@ann)")
    }

    func testTheNameLengthIsCountedInCodePointsAfterNFC() {
        let family = "\u{1F468}\u{200D}\u{1F469}\u{200D}\u{1F467}\u{200D}\u{1F466}"
        XCTAssertEqual(family.count, 1)
        XCTAssertEqual(FriendLimits.nameLength(family), 7)
        XCTAssertEqual(FriendLimits.nameLength("e\u{301}"), 1)
        XCTAssertGreaterThan(FriendLimits.nameLength(String(repeating: family, count: 5)), FriendLimits.displayNameMax)
    }

    func testTheUsernameShapeRules() {
        for good in ["sam", "a_b", "ab1", "sam_the_judge_2026", "a1b"] {
            XCTAssertTrue(FriendUsername.looksValid(good), good)
        }
        // Too short or long, a leading digit or _, fewer than two letters, capitals, other characters.
        for bad in ["", "ab", "1abc", "_abc", "a1_", "Sam", "sam!", "sam ann", "abcdefghijklmnopqrstu"] {
            XCTAssertFalse(FriendUsername.looksValid(bad), bad)
        }
    }

    func testTheUsernameWaitCountsDownFromTheServersDate() {
        let now = ISO8601DateFormatter().date(from: "2026-12-01T10:00:00Z")!
        XCTAssertEqual(FriendUsername.waitSeconds(canChangeAt: "2026-12-01T11:00:00Z", now: now), 3600)
        XCTAssertNil(FriendUsername.waitSeconds(canChangeAt: "2026-12-01T09:00:00Z", now: now))
        XCTAssertNil(FriendUsername.waitSeconds(canChangeAt: nil, now: now))
    }

    // MARK: - Loading

    @MainActor
    func testRefreshLoadsTheRequestsCasesAndCodeStateOnceThereIsAProfile() async throws {
        let router = try routes()
        router.install()
        let model = FriendsModel(api: api())

        await model.refresh()

        XCTAssertEqual(model.load, .loaded)
        XCTAssertEqual(model.profile?.username, "sam")
        XCTAssertEqual(model.friends.map(\.username), ["ann"])
        XCTAssertEqual(model.requests.incoming.map(\.username), ["bob"])
        XCTAssertEqual(model.requests.outgoing.map(\.username), ["cy"])
        XCTAssertEqual(model.cases.map(\.id), ["d1"])
        XCTAssertEqual(model.codeActive, true)
        XCTAssertEqual(model.incomingCount, 1)
        XCTAssertEqual(router.sentHeaders("GET", "/api/v1/friends").first?["Authorization"], "Bearer s3ss10n")
    }

    @MainActor
    func testWithoutAProfileNothingElseIsAsked() async throws {
        let router = StubRouter()
        router.on("GET", "/api/v1/friends", try PremiumFixtures.json(200, Self.empty))
        router.install()
        let model = FriendsModel(api: api())

        await model.refresh()

        XCTAssertEqual(model.load, .loaded)
        XCTAssertNil(model.profile)
        XCTAssertEqual(StubURLProtocol.requests.count, 1)
    }

    @MainActor
    func testAnAgeRefusalIsKeptApartFromAFailedLoad() async throws {
        let router = StubRouter()
        router.on("GET", "/api/v1/friends", try PremiumFixtures.json(403, ["code": "age_unconfirmed", "error": "Add your date of birth."]))
        router.install()
        let model = FriendsModel(api: api())

        await model.refresh()
        XCTAssertEqual(model.load, .gated("age_unconfirmed"))

        let down = StubRouter()
        down.install()
        let other = FriendsModel(api: api())
        await other.refresh()
        XCTAssertEqual(other.load, .failed)
    }

    @MainActor
    func testResetForgetsEverythingAndDropsALateAnswer() async throws {
        let router = try routes()
        router.install()
        let model = FriendsModel(api: api())
        await model.refresh()

        model.reset()

        XCTAssertEqual(model.load, .idle)
        XCTAssertNil(model.overview)
        XCTAssertTrue(model.requests.incoming.isEmpty)
        XCTAssertNil(model.codeActive)
    }

    // MARK: - Profile

    @MainActor
    func testSavingTheProfileSendsTheUsernameAndName() async throws {
        let router = try routes()
        router.on("PUT", "/api/v1/friends/profile", try PremiumFixtures.json(200, ["profile": ["username": "sam", "displayName": "Sam J"]]))
        router.install()
        let model = FriendsModel(api: api())

        let saved = await model.saveProfile(username: "sam", displayName: "Sam J")

        XCTAssertTrue(saved)
        XCTAssertEqual(model.message, .saved)
        let body = try PremiumFixtures.body(router.sentBodies("PUT", "/api/v1/friends/profile").first)
        XCTAssertEqual(body["username"] as? String, "sam")
        XCTAssertEqual(body["displayName"] as? String, "Sam J")
    }

    @MainActor
    func testANameOverThirtyCharactersNeverLeavesThePhone() async throws {
        let router = try routes()
        router.install()
        let model = FriendsModel(api: api())

        let saved = await model.saveProfile(username: nil, displayName: String(repeating: "a", count: 31))

        XCTAssertFalse(saved)
        XCTAssertEqual(router.count("PUT", "/api/v1/friends/profile"), 0)
        XCTAssertEqual(model.message?.isProblem, true)
    }

    @MainActor
    func testLeavingGoesBackToTheJoinScreen() async throws {
        let router = try routes()
        router.on("GET", "/api/v1/friends", try PremiumFixtures.json(200, Self.overview), try PremiumFixtures.json(200, Self.empty))
        router.on("DELETE", "/api/v1/friends/profile", try PremiumFixtures.json(200, ["left": true]))
        router.install()
        let model = FriendsModel(api: api())
        await model.refresh()
        XCTAssertNotNil(model.profile)

        let left = await model.leave()

        XCTAssertTrue(left)
        XCTAssertNil(model.profile)
        XCTAssertEqual(model.message, .left)
        XCTAssertEqual(router.count("DELETE", "/api/v1/friends/profile"), 1)
    }

    // MARK: - Requests

    @MainActor
    func testAskingByUsernameSendsItAndReportsSent() async throws {
        let router = try routes()
        router.on("POST", "/api/v1/friends/requests", try PremiumFixtures.json(200, ["state": "sent", "id": "r9"]))
        router.install()
        let model = FriendsModel(api: api())
        var added = 0
        model.onFriendAdded = { added += 1 }

        let sent = await model.request(username: "dee")

        XCTAssertTrue(sent)
        XCTAssertEqual(model.message, .requestSent)
        XCTAssertEqual(added, 1)
        let body = try PremiumFixtures.body(router.sentBodies("POST", "/api/v1/friends/requests").first)
        XCTAssertEqual(body as? [String: String], ["username": "dee"])
    }

    @MainActor
    func testThePushOfferWaitsForTheAddSheetToClose() async throws {
        let router = try routes()
        router.on("POST", "/api/v1/friends/requests", try PremiumFixtures.json(200, ["state": "sent", "id": "r9"]))
        router.install()
        let model = FriendsModel(api: api())
        var added = 0
        model.onFriendAdded = { added += 1 }
        model.holdOffer = true

        _ = await model.request(username: "dee")
        XCTAssertEqual(added, 0)

        model.addSheetClosed()
        XCTAssertEqual(added, 1)
        model.addSheetClosed()
        XCTAssertEqual(added, 1)
    }

    @MainActor
    func testAskingByCodeSendsTheCodeAndAMutualRequestMakesFriends() async throws {
        let router = try routes()
        router.on("POST", "/api/v1/friends/requests", try PremiumFixtures.json(200, ["state": "friends", "id": "r9"]))
        router.install()
        let model = FriendsModel(api: api())

        let sent = await model.request(code: "ABCD-1234", username: "dee")

        XCTAssertTrue(sent)
        XCTAssertEqual(model.message, .nowFriends("dee"))
        let body = try PremiumFixtures.body(router.sentBodies("POST", "/api/v1/friends/requests").first)
        XCTAssertEqual(body as? [String: String], ["code": "ABCD-1234"])
    }

    @MainActor
    func testAnAcceptedRequestRefreshesTheLists() async throws {
        let router = try routes()
        router.on("POST", "/api/v1/friends/requests/r1/accept", try PremiumFixtures.json(200, ["friend": ["id": "f2", "username": "bob", "since": Self.since]]))
        router.install()
        let model = FriendsModel(api: api())
        await model.refresh()
        let request = try XCTUnwrap(model.requests.incoming.first)

        await model.accept(request)

        XCTAssertEqual(model.message, .accepted)
        XCTAssertEqual(router.count("POST", "/api/v1/friends/requests/r1/accept"), 1)
        XCTAssertEqual(router.count("GET", "/api/v1/friends"), 2)
    }

    @MainActor
    func testDecliningAndCancellingUseTheirOwnRoutes() async throws {
        let router = try routes()
        router.on("POST", "/api/v1/friends/requests/r1/decline", try PremiumFixtures.json(200, ["declined": true]))
        router.on("DELETE", "/api/v1/friends/requests/r2", try PremiumFixtures.json(200, ["cancelled": true]))
        router.on("DELETE", "/api/v1/friends/f1", try PremiumFixtures.json(200, ["removed": true]))
        router.install()
        let model = FriendsModel(api: api())
        await model.refresh()

        await model.decline(try XCTUnwrap(model.requests.incoming.first))
        XCTAssertEqual(model.message, .declined)
        await model.cancel(try XCTUnwrap(model.requests.outgoing.first))
        XCTAssertEqual(model.message, .cancelled)
        await model.unfriend(try XCTUnwrap(model.friends.first))
        XCTAssertEqual(model.message, .removed)
    }

    @MainActor
    func testBlockingAFriendUsesTheFriendshipId() async throws {
        let router = try routes()
        router.on("POST", "/api/v1/blocks", try PremiumFixtures.json(200, ["blocked": true, "id": "b1"]))
        router.install()
        let model = FriendsModel(api: api())
        await model.refresh()

        await model.block(try XCTUnwrap(model.friends.first))

        XCTAssertEqual(model.message, .blocked)
        let body = try PremiumFixtures.body(router.sentBodies("POST", "/api/v1/blocks").first)
        XCTAssertEqual(body as? [String: String], ["friend": "f1"])
    }

    // MARK: - Code

    @MainActor
    func testAMadeCodeIsKeptForThisRun() async throws {
        let router = try routes()
        router.on("POST", "/api/v1/friends/code", try PremiumFixtures.json(200, ["code": "ABCD-1234", "url": "https://okjudge.com/f/ABCD-1234"]))
        router.install()
        let model = FriendsModel(api: api())

        await model.makeCode(reset: true)

        XCTAssertEqual(model.code?.code, "ABCD-1234")
        XCTAssertEqual(model.codeActive, true)
        XCTAssertEqual(model.message, .codeReset)
    }

    // MARK: - Cases

    @MainActor
    func testOpeningAFriendsCaseGivesTheInviteToken() async throws {
        let router = try routes()
        router.on("POST", "/api/v1/friends/cases/d1/open", try PremiumFixtures.json(200, ["invite": "tok_1"]))
        router.install()
        let model = FriendsModel(api: api())
        await model.refresh()

        let token = await model.open(try XCTUnwrap(model.cases.first))

        XCTAssertEqual(token, "tok_1")
    }

    @MainActor
    func testACaseThatClosedSaysSoAndRefreshes() async throws {
        let router = try routes()
        router.on("POST", "/api/v1/friends/cases/d1/open", try PremiumFixtures.json(409, ["code": "case_closed", "error": "closed"]))
        router.install()
        let model = FriendsModel(api: api())
        await model.refresh()

        let token = await model.open(try XCTUnwrap(model.cases.first))

        XCTAssertNil(token)
        XCTAssertEqual(model.message?.text(.en), L10n.friendsCasesClosed(.en))
        XCTAssertEqual(router.count("GET", "/api/v1/friends"), 2)
    }

    @MainActor
    func testSendingACaseNamesTheFriendshipAndWithdrawingTheDelivery() async throws {
        let router = try routes()
        router.on("POST", "/api/v1/friends/cases/c9/send", try PremiumFixtures.json(200, ["sent": true, "id": "d5"]))
        router.on("GET", "/api/v1/friends/cases/c9/send", try PremiumFixtures.json(200, ["sent": [["id": "d5", "friend": "ann", "friendDisplayName": NSNull()]]]))
        router.on("DELETE", "/api/v1/friends/cases/c9/send/d5", try PremiumFixtures.json(200, ["withdrawn": true]))
        router.install()
        let model = FriendsModel(api: api())
        await model.refresh()
        let friend = try XCTUnwrap(model.friends.first)

        let sent = await model.send(caseId: "c9", to: friend)
        XCTAssertTrue(sent)
        XCTAssertEqual(model.message, .caseSent("ann"))
        let body = try PremiumFixtures.body(router.sentBodies("POST", "/api/v1/friends/cases/c9/send").first)
        XCTAssertEqual(body as? [String: String], ["friend": "f1"])

        let deliveries = await model.sent(caseId: "c9")
        XCTAssertEqual(deliveries.map(\.friend), ["ann"])
        let withdrawn = await model.withdraw(caseId: "c9", try XCTUnwrap(deliveries.first))
        XCTAssertTrue(withdrawn)
        XCTAssertEqual(model.message, .withdrawn)
    }

    // MARK: - Wording

    func testErrorsAreWordedByTheCodeAndWhatWasBeingDone() {
        func text(_ code: String, _ action: FriendsAction, atCap: Bool = false, retry: Double? = nil) -> String {
            FriendsMessage.failure(.server(status: 400, body: ApiErrorBody(code: code, retryAfterSec: retry)), action, atCap: atCap, lang: .en)
        }
        XCTAssertEqual(text("username_invalid", .profile), L10n.friendsUsernameInvalid(.en))
        XCTAssertEqual(text("username_taken", .profile), L10n.friendsUsernameTaken(.en))
        XCTAssertEqual(text("username_unavailable", .profile), L10n.friendsUsernameUnavailable(.en))
        XCTAssertEqual(text("invalid", .profile), L10n.friendsNameUnavailable(.en))
        XCTAssertEqual(text("invalid", .send), L10n.friendsSendNoRoom(.en))
        XCTAssertEqual(text("invalid", .codeLookup), L10n.friendsCodeInvalid(.en))
        XCTAssertEqual(text("invalid", .search), L10n.friendsNotFound(.en))
        XCTAssertEqual(text("invalid", .request), L10n.friendsRequestFailed(.en))
        XCTAssertEqual(text("username_wait", .profile, retry: 3600), L10n.friendsWait(.en, time: ErrorText.formatWait(3600, lang: .en)))
        XCTAssertEqual(text("rate_limited", .search), L10n.friendsLimitSearch(.en))
        XCTAssertEqual(text("rate_limited", .codeLookup), L10n.friendsLimitCode(.en))
        XCTAssertEqual(text("rate_limited", .request), L10n.friendsLimitRequests(.en))
        XCTAssertEqual(text("rate_limited", .send), L10n.friendsSendLimit(.en))
        XCTAssertEqual(text("not_found", .codeLookup), L10n.friendsCodeInvalid(.en))
        XCTAssertEqual(text("own_code", .codeLookup), L10n.friendsCodeOwn(.en))
        XCTAssertEqual(text("not_found", .answer), L10n.friendsRequestsGone(.en))
        XCTAssertEqual(text("friend_limit", .request, atCap: true), L10n.friendsLimitFriends(.en))
        XCTAssertEqual(text("friend_limit", .request, atCap: false), L10n.friendsLimitPending(.en))
        XCTAssertEqual(text("friend_limit", .send), L10n.friendsSendNoRoom(.en))
        XCTAssertEqual(text("case_closed", .send), L10n.friendsSendClosed(.en))
        XCTAssertEqual(text("username_required", .request), L10n.friendsNeedProfile(.en))
        XCTAssertEqual(text("whatever", .request), L10n.friendsRequestFailed(.en))
        XCTAssertEqual(FriendsMessage.failure(.offline, .request, atCap: false, lang: .en), L10n.appErrorOffline(.en))
    }
}
