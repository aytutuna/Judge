import Foundation

/// Friends calls under `/api/v1/friends`. Every one runs the server's age gate: a
/// 403 `age_*` code reaches the account model through `JudgeAPI.ageGate` as usual.
extension JudgeAPI {
    func friendsOverview(lang: AppLang) async throws -> FriendsOverview {
        try await call("GET", ["friends"], query: [URLQueryItem(name: "lang", value: lang.rawValue)], as: FriendsOverview.self)
    }

    /// Joins (first call, with a username) or edits. An empty display name clears it.
    func saveFriendProfile(username: String?, displayName: String?, lang: AppLang) async throws -> FriendProfile {
        var body: [String: any Sendable] = [:]
        if let username { body["username"] = username }
        if let displayName { body["displayName"] = displayName }
        return try await call("PUT", ["friends", "profile"], query: [URLQueryItem(name: "lang", value: lang.rawValue)], body: body, as: ProfileReply.self).profile
    }

    func leaveFriends() async throws {
        try await call("DELETE", ["friends", "profile"])
    }

    func friendUsernameAvailable(_ name: String) async throws -> Bool {
        try await call("GET", ["friends", "username"], query: [URLQueryItem(name: "name", value: name)], as: AvailableReply.self).available
    }

    func searchFriends(_ query: String) async throws -> [FriendHit] {
        try await call("GET", ["friends", "search"], query: [URLQueryItem(name: "q", value: query)], as: FriendSearchReply.self).results
    }

    /// Makes a new friend code; the old one stops working.
    func makeFriendCode() async throws -> FriendCodeMade {
        try await call("POST", ["friends", "code"], body: [:], as: FriendCodeMade.self)
    }

    func friendCodeActive() async throws -> Bool {
        try await call("GET", ["friends", "code"], as: FriendCodeState.self).active
    }

    func lookUpFriendCode(_ code: String) async throws -> FriendHit {
        try await call("POST", ["friends", "code", "lookup"], body: ["code": code], as: FriendHit.self)
    }

    func friendRequests() async throws -> FriendRequests {
        try await call("GET", ["friends", "requests"], as: FriendRequests.self)
    }

    func sendFriendRequest(username: String) async throws -> RequestSent {
        try await call("POST", ["friends", "requests"], body: ["username": username], as: RequestSent.self)
    }

    func sendFriendRequest(code: String) async throws -> RequestSent {
        try await call("POST", ["friends", "requests"], body: ["code": code], as: RequestSent.self)
    }

    func acceptFriendRequest(_ id: String) async throws -> AcceptedFriend {
        try await call("POST", ["friends", "requests", id, "accept"], body: [:], as: AcceptReply.self).friend
    }

    func declineFriendRequest(_ id: String) async throws {
        try await call("POST", ["friends", "requests", id, "decline"], body: [:])
    }

    func cancelFriendRequest(_ id: String) async throws {
        try await call("DELETE", ["friends", "requests", id])
    }

    func removeFriend(_ friendshipId: String) async throws {
        try await call("DELETE", ["friends", friendshipId])
    }

    func friendCases() async throws -> [FriendCase] {
        try await call("GET", ["friends", "cases"], as: FriendCasesReply.self).cases
    }

    /// The invite token of a case a friend sent; the seat is taken later on the invite screen.
    func openFriendCase(_ deliveryId: String) async throws -> String {
        try await call("POST", ["friends", "cases", deliveryId, "open"], body: [:], as: InviteReply.self).invite
    }

    func declineFriendCase(_ deliveryId: String) async throws {
        try await call("POST", ["friends", "cases", deliveryId, "decline"], body: [:])
    }

    func sentFriendCases(caseId: String) async throws -> [SentDelivery] {
        try await call("GET", ["friends", "cases", caseId, "send"], as: SentReply.self).sent
    }

    func sendCaseToFriend(caseId: String, friendshipId: String) async throws {
        try await call("POST", ["friends", "cases", caseId, "send"], body: ["friend": friendshipId])
    }

    func withdrawFriendCase(caseId: String, deliveryId: String) async throws {
        try await call("DELETE", ["friends", "cases", caseId, "send", deliveryId])
    }
}
