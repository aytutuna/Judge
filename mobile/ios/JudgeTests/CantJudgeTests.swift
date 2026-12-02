import XCTest
@testable import Judge

/// The can't-judge cards: which reason a result or a failed round maps to,
/// and the texts and the helpline each one carries.
final class CantJudgeTests: XCTestCase {
    private func result(_ extra: String) throws -> VerdictResult {
        try WireDecoding.result(fromJSON: """
        {"verdict":"too_close","dispute_type":"mixed","headline":"h","crux":"c","confidence":1,"runs":[],"demo":false,
        "model_refused":true\(extra)}
        """)
    }

    private func round(_ json: String) throws -> VerdictAppealRound {
        try JSONDecoder().decode(VerdictAppealRound.self, from: Data(json.utf8))
    }

    func testResultReadsItsReason() throws {
        XCTAssertEqual(try result(#","cant_judge":"not_argument""#).cantJudge, .notArgument)
        XCTAssertEqual(try result(#","cant_judge":"refused""#).cantJudge, .refused)
        XCTAssertEqual(try result(#","cant_judge":"support""#).cantJudge, .support)
    }

    func testAnOlderOrUnknownResultHasNoReason() throws {
        let older = try result("")
        XCTAssertNil(older.cantJudge)
        XCTAssertTrue(older.modelRefused, "an old refusal keeps the generic refused card")
        XCTAssertNil(try result(#","cant_judge":"something_new""#).cantJudge)
    }

    func testFailedRoundState() {
        XCTAssertEqual(CantJudge.ofFailedRound(error: "refused", reason: nil), "refused")
        XCTAssertEqual(CantJudge.ofFailedRound(error: "refused", reason: "support"), "support")
        XCTAssertNil(CantJudge.ofFailedRound(error: "quota", reason: "support"))
        XCTAssertNil(CantJudge.ofFailedRound(error: nil, reason: nil))
    }

    func testRoundsOfAOneSidedVerdictMapToTheCard() throws {
        let gate = CaseAppealGate(allowed: true)
        func area(_ json: String) throws -> CaseLogic.AppealArea {
            CaseLogic.appealArea(VerdictRounds(appeals: [try round(json)], gate: gate))
        }
        XCTAssertEqual(try area(#"{"id":"r","status":"failed","error":"refused","baseId":"v"}"#), .form(failed: "refused"))
        XCTAssertEqual(try area(#"{"id":"r","status":"failed","error":"refused","reason":"support","baseId":"v"}"#), .form(failed: "support"))
        XCTAssertEqual(try area(#"{"id":"r","status":"failed","error":"unavailable","baseId":"v"}"#), .form(failed: "failed"))
        XCTAssertEqual(try area(#"{"id":"r","status":"failed","error":"quota","reason":"support","baseId":"v"}"#), .form(failed: "failed"))
        XCTAssertEqual(CantJudge(rawValue: "support"), .support)
        XCTAssertNil(CantJudge(rawValue: "failed"))
    }

    func testCaseAppealReadsItsReason() throws {
        let appeal = try JSONDecoder().decode(
            CaseAppeal.self,
            from: Data(#"{"id":"a","party":"a","status":"failed","error":"refused","reason":"support","text":"t"}"#.utf8)
        )
        XCTAssertEqual(appeal.reason, "support")
        let plain = try JSONDecoder().decode(CaseAppeal.self, from: Data(#"{"id":"a","party":"a","status":"failed","error":"refused","text":"t"}"#.utf8))
        XCTAssertNil(plain.reason)
    }

    func testTextsAndTheSupportAction() {
        for lang in [AppLang.en, .tr, .de] {
            for reason in [CantJudge.notArgument, .refused, .support] {
                XCTAssertFalse(reason.headline(lang).isEmpty, "\(reason) \(lang)")
                XCTAssertFalse(reason.body(lang).isEmpty, "\(reason) \(lang)")
            }
            XCTAssertEqual(CantJudge.support.action(lang), L10n.cantJudgeSupportAction(lang))
            XCTAssertNil(CantJudge.notArgument.action(lang))
            XCTAssertNil(CantJudge.refused.action(lang))
        }
        XCTAssertEqual(CantJudge.notArgument.headline(.en), L10n.cantJudgeNotArgumentHeadline(.en))
        XCTAssertEqual(CantJudge.refused.body(.en), L10n.cantJudgeRefusedBody(.en))
        XCTAssertEqual(CantJudge.support.headline(.en), L10n.cantJudgeSupportHeadline(.en))
    }

    func testHelplineLinkIsSecure() {
        XCTAssertEqual(CantJudge.helplineURL.scheme, "https")
        XCTAssertEqual(CantJudge.helplineURL.host, "findahelpline.com")
    }
}
