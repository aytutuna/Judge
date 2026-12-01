import XCTest
@testable import Judge

/// Report and Block: what is sent, how failures read, and the Blocked list.
final class SafetyTests: XCTestCase {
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

    func testEachTargetIsWrittenTheWayTheServerReadsIt() {
        XCTAssertEqual(ReportTarget.verdict(id: "v1").wire, ["type": "verdict", "id": "v1"])
        XCTAssertEqual(ReportTarget.side(caseId: "c1", party: .b).wire, ["type": "side", "case": "c1", "party": "b"])
        XCTAssertEqual(ReportTarget.friend(friendshipId: "f1", username: "ann").wire, ["type": "person", "friend": "f1"])
        XCTAssertEqual(ReportTarget.request(id: "r1", username: "bob").wire, ["type": "person", "request": "r1"])
        XCTAssertEqual(ReportTarget.username("cy").wire, ["type": "person", "username": "cy"])

        XCTAssertEqual(BlockTarget.side(caseId: "c1", party: .c, label: "Party C").wire, ["case": "c1", "party": "c"])
        XCTAssertEqual(BlockTarget.friend(friendshipId: "f1", username: "ann").wire, ["friend": "f1"])
        XCTAssertEqual(BlockTarget.username("cy").wire, ["username": "cy"])
    }

    func testOnlyPeopleCanBeReportedForTheirName() {
        XCTAssertFalse(ReportReason.reasons(forPerson: false).contains(.username))
        XCTAssertTrue(ReportReason.reasons(forPerson: true).contains(.username))
        XCTAssertEqual(ReportReason.reasons(forPerson: false).count, 8)
        XCTAssertEqual(ReportReason.intimateImage.rawValue, "intimate_image")
        XCTAssertEqual(ReportReason.selfHarm.rawValue, "self_harm")
        XCTAssertTrue(ReportTarget.username("cy").isPerson)
        XCTAssertFalse(ReportTarget.verdict(id: "v1").isPerson)
        XCTAssertEqual(ReportTarget.friend(friendshipId: "f1", username: "ann").personName, "ann")
        XCTAssertNil(ReportTarget.verdict(id: "v1").personName)
    }

    func testTheNoteIsCutAtTheServersLimitInItsOwnUnits() {
        XCTAssertEqual(ReportLimits.clamp("short"), "short")
        XCTAssertEqual(ReportLimits.clamp(String(repeating: "a", count: 1001)).utf16.count, 1000)
        // Two UTF-16 units each: 600 of them is 1200 units, so 500 stay.
        let long = String(repeating: "\u{1F600}", count: 600)
        XCTAssertEqual(ReportLimits.clamp(long).utf16.count, 1000)
        // A pair that straddles the cut goes whole.
        let straddle = String(repeating: "a", count: 999) + "\u{1F600}"
        XCTAssertEqual(ReportLimits.clamp(straddle).utf16.count, 999)
        let big = String(repeating: "a\u{301}", count: 200_000)
        XCTAssertLessThanOrEqual(ReportLimits.clamp(big).utf16.count, 1000)
    }

    @MainActor
    func testSendingAReportPostsTheTargetReasonAndNote() async throws {
        let router = StubRouter()
        router.on("POST", "/api/v1/reports", try PremiumFixtures.json(200, ["reported": true]))
        router.install()
        let model = ReportModel(target: .side(caseId: "c1", party: .b), api: api())
        XCTAssertFalse(model.canSend)

        model.reason = .harassment
        model.note = "  said it twice  "
        XCTAssertTrue(model.canSend)
        await model.send()

        XCTAssertEqual(model.phase, .sent)
        let body = try PremiumFixtures.body(router.sentBodies("POST", "/api/v1/reports").first)
        XCTAssertEqual(body["reason"] as? String, "harassment")
        XCTAssertEqual(body["note"] as? String, "said it twice")
        XCTAssertEqual(body["target"] as? [String: String], ["type": "side", "case": "c1", "party": "b"])
    }

    @MainActor
    func testAnEmptyNoteIsLeftOut() async throws {
        let router = StubRouter()
        router.on("POST", "/api/v1/reports", try PremiumFixtures.json(200, ["reported": true]))
        router.install()
        let model = ReportModel(target: .verdict(id: "v1"), api: api())
        model.reason = .spam
        model.note = "   "

        await model.send()

        let body = try PremiumFixtures.body(router.sentBodies("POST", "/api/v1/reports").first)
        XCTAssertNil(body["note"])
    }

    @MainActor
    func testFailuresReadAsTheDayLimitNotAllowedOrPlain() async throws {
        let router = StubRouter()
        router.on("POST", "/api/v1/reports", try PremiumFixtures.json(429, ["code": "rate_limited", "error": "slow down"]))
        router.install()
        let model = ReportModel(target: .verdict(id: "v1"), api: api())
        model.reason = .hate

        await model.send()
        guard case .failed(let limited) = model.phase else { return XCTFail("expected a failure") }
        XCTAssertEqual(model.failureText(limited, lang: .en), L10n.reportLimit(.en))
        XCTAssertTrue(model.canSend)

        XCTAssertEqual(model.failureText(.server(status: 404, body: ApiErrorBody(code: "not_found")), lang: .en), L10n.reportUnavailable(.en))
        XCTAssertEqual(model.failureText(.server(status: 400, body: ApiErrorBody(code: "invalid")), lang: .en), L10n.reportFailed(.en))
        XCTAssertEqual(model.failureText(.offline, lang: .en), L10n.appErrorOffline(.en))
    }

    @MainActor
    func testTheBlockedListLoadsAndUnblockingTakesTheRowOut() async throws {
        let router = StubRouter()
        router.on("GET", "/api/v1/blocks", try PremiumFixtures.json(200, [
            "blocks": [
                ["id": "b1", "label": "ann", "createdAt": "2026-11-01T10:00:00.000Z"],
                ["id": "b2", "label": NSNull(), "createdAt": "2026-11-02T10:00:00.000Z"],
            ],
        ]))
        router.on("DELETE", "/api/v1/blocks/b1", try PremiumFixtures.json(200, ["removed": true]))
        router.install()
        let model = BlocksModel(api: api())

        await model.refresh()
        XCTAssertEqual(model.load, .loaded)
        XCTAssertEqual(model.entries.map(\.label), ["ann", nil])

        await model.unblock(try XCTUnwrap(model.entries.first))
        XCTAssertEqual(model.entries.map(\.id), ["b2"])
        XCTAssertTrue(model.unblocked)
        XCTAssertFalse(model.unblockFailed)
    }

    @MainActor
    func testAFailedUnblockKeepsTheRowAndSaysSo() async throws {
        let router = StubRouter()
        router.on("GET", "/api/v1/blocks", try PremiumFixtures.json(200, ["blocks": [["id": "b1", "label": "ann", "createdAt": "2026-11-01T10:00:00.000Z"]]]))
        router.on("DELETE", "/api/v1/blocks/b1", try PremiumFixtures.json(500, ["code": "unavailable", "error": "later"]))
        router.install()
        let model = BlocksModel(api: api())
        await model.refresh()

        await model.unblock(try XCTUnwrap(model.entries.first))

        XCTAssertEqual(model.entries.count, 1)
        XCTAssertTrue(model.unblockFailed)
    }

    @MainActor
    func testTheListFailsOnlyWhenThereIsNothingToShow() async {
        let router = StubRouter()
        router.install()
        let model = BlocksModel(api: api())

        await model.refresh()

        XCTAssertEqual(model.load, .failed)
    }
}
