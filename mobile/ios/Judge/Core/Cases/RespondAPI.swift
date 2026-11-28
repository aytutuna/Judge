import Foundation

/// An invite link's calls (lib/cases/http.ts, respond*). Reading the invite
/// takes no seat; /open, answering, appeals and removal need a signed-in
/// account.
extension JudgeAPI {
    private func respondURL(_ token: String, _ action: String? = nil) -> URL {
        let url = endpoint("respond").appending(component: token)
        guard let action else { return url }
        return url.appending(path: action)
    }

    /// The JSON body of POST /api/v1/respond/{token}, also the Idempotency-Key's input.
    static func respondBody(text: String, evidence: [String], displayName: String?, party: Party) -> [String: Any] {
        var body: [String: Any] = ["text": text]
        if !evidence.isEmpty { body["evidence"] = evidence }
        if let displayName, !displayName.isEmpty { body["displayName"] = displayName }
        if party != .a, party != .unknown { body["party"] = party.rawValue }
        return body
    }

    /// GET /api/v1/respond/{token}: what the invite shows, signed in or out.
    func respondView(token: String) async throws -> CaseView {
        try await caseAnswer(makeRequest(url: respondURL(token), method: "GET", timeout: CaseTimeout.call))
    }

    /// POST /api/v1/respond/{token}/open: the signed-in person takes the next open side.
    func respondOpen(token: String) async throws -> CaseView {
        try await caseAnswer(makeRequest(url: respondURL(token, "open"), method: "POST", timeout: CaseTimeout.call))
    }

    /// POST /api/v1/respond/{token}: their side.
    func respondSubmit(token: String, body: [String: Any], idempotencyKey: String) async throws -> CaseSubmission {
        let request = try jsonRequest(respondURL(token), method: "POST", timeout: CaseTimeout.create, body: body, idempotencyKey: idempotencyKey)
        let data = try await send(request)
        do {
            return try CaseDecoding.submission(data)
        } catch {
            throw APIError.malformed
        }
    }

    /// POST /api/v1/respond/{token}/typing: a heartbeat the owner sees as "typing".
    func respondTyping(token: String) async throws {
        _ = try await send(makeRequest(url: respondURL(token, "typing"), method: "POST", timeout: CaseTimeout.call))
    }

    /// POST /api/v1/respond/{token}/appeals: the answering side adds context.
    func respondAppeal(token: String, text: String, evidence: [String], idempotencyKey: String) async throws -> CaseSubmission {
        let body = Self.appealBody(text: text, evidence: evidence)
        let request = try jsonRequest(respondURL(token, "appeals"), method: "POST", timeout: CaseTimeout.appeal, body: body, idempotencyKey: idempotencyKey)
        let data = try await send(request)
        do {
            return try CaseDecoding.submission(data)
        } catch {
            throw APIError.malformed
        }
    }

    /// POST /api/v1/respond/{token}/removal { confirm: "remove" }: their side is blanked.
    func respondRemoval(token: String) async throws -> CaseView {
        try await caseAnswer(try jsonRequest(respondURL(token, "removal"), method: "POST", timeout: CaseTimeout.call, body: ["confirm": "remove"]))
    }

    /// PATCH /api/v1/respond/{token}/display: their name on the share pages (empty clears it).
    func respondDisplay(token: String, displayName: String?) async throws -> CaseView {
        let body: [String: Any] = ["displayName": displayName ?? NSNull()]
        return try await caseAnswer(try jsonRequest(respondURL(token, "display"), method: "PATCH", timeout: CaseTimeout.call, body: body))
    }
}
