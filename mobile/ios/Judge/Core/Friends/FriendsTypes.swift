import Foundation

/// The signed-in person's own Friends profile (GET /api/v1/friends).
struct FriendProfile: Decodable, Sendable, Equatable {
    var username: String
    var displayName: String?
    /// When the username may change again; nil when it may now.
    var canChangeAt: String?
}

struct FriendEntry: Decodable, Sendable, Equatable, Identifiable {
    /// The friendship id: used to remove, block, report and send a case.
    var id: String
    var username: String
    var displayName: String?
    var since: String
}

struct FriendCounts: Decodable, Sendable, Equatable {
    var incoming: Int
    var casesWaiting: Int
}

struct FriendsOverview: Decodable, Sendable, Equatable {
    var profile: FriendProfile?
    var canJoinAt: String?
    var friends: [FriendEntry]
    var counts: FriendCounts

    private enum CodingKeys: String, CodingKey { case profile, canJoinAt, friends, counts }

    init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        profile = try c.decodeIfPresent(FriendProfile.self, forKey: .profile)
        canJoinAt = try? c.decodeIfPresent(String.self, forKey: .canJoinAt)
        friends = (try? c.decodeIfPresent([FriendEntry].self, forKey: .friends)) ?? []
        counts = (try? c.decodeIfPresent(FriendCounts.self, forKey: .counts)) ?? FriendCounts(incoming: 0, casesWaiting: 0)
    }
}

/// How a person found by name or code stands with the signed-in one.
enum FriendRelation: String, Sendable, Equatable {
    case none, friend, sent, received
}

extension FriendRelation: Decodable {
    init(from decoder: any Decoder) throws {
        let raw = try decoder.singleValueContainer().decode(String.self)
        self = FriendRelation(rawValue: raw) ?? .none
    }
}

struct FriendHit: Decodable, Sendable, Equatable {
    var username: String
    var displayName: String?
    var relation: FriendRelation
}

struct FriendSearchReply: Decodable, Sendable, Equatable {
    var results: [FriendHit]
}

struct FriendCodeMade: Decodable, Sendable, Equatable {
    var code: String
    var url: String
}

struct FriendCodeState: Decodable, Sendable, Equatable {
    var active: Bool
}

struct IncomingRequest: Decodable, Sendable, Equatable, Identifiable {
    var id: String
    var username: String
    var displayName: String?
    /// "code" when the request came through the person's friend code.
    var via: String?
    var createdAt: String
    var expiresAt: String
}

struct OutgoingRequest: Decodable, Sendable, Equatable, Identifiable {
    var id: String
    var username: String
    var displayName: String?
    var createdAt: String
    var expiresAt: String
}

struct FriendRequests: Decodable, Sendable, Equatable {
    var incoming: [IncomingRequest]
    var outgoing: [OutgoingRequest]
}

struct RequestSent: Decodable, Sendable, Equatable {
    /// "sent", or "friends" when the other person had already asked.
    var state: String
    var id: String
}

struct AcceptedFriend: Decodable, Sendable, Equatable {
    var id: String
    var username: String
    var since: String
}

struct AcceptReply: Decodable, Sendable, Equatable {
    var friend: AcceptedFriend
}

/// A case a friend sent, waiting in "Cases from friends".
struct FriendCase: Decodable, Sendable, Equatable, Identifiable {
    var id: String
    var from: String
    var fromDisplayName: String?
    var sides: Int
    var expiresAt: String
    var createdAt: String
}

struct FriendCasesReply: Decodable, Sendable, Equatable {
    var cases: [FriendCase]
}

struct InviteReply: Decodable, Sendable, Equatable {
    var invite: String
}

/// A friend the owner already sent this case to.
struct SentDelivery: Decodable, Sendable, Equatable, Identifiable {
    var id: String
    /// The friend's username.
    var friend: String
    var friendDisplayName: String?
}

struct SentReply: Decodable, Sendable, Equatable {
    var sent: [SentDelivery]
}

struct ProfileReply: Decodable, Sendable, Equatable {
    var profile: FriendProfile
}

struct AvailableReply: Decodable, Sendable, Equatable {
    var available: Bool
}

/// How a person shows in Friends: "Name (@username)", or "@username" when there
/// is no display name (the server's lib/friends/label.ts).
enum FriendLabel {
    static func text(_ lang: AppLang, displayName: String?, username: String) -> String {
        let name = displayName?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        if name.isEmpty { return L10n.friendsCodePreviewNoName(lang, username: username) }
        return L10n.friendsCodePreview(lang, name: name, username: username)
    }
}

enum FriendUsername {
    /// The shape rules in the hint: a-z, 0-9 and _, 3 to 20 characters, starting with a
    /// letter and holding at least two letters. The server decides; this only saves a call.
    static func looksValid(_ name: String) -> Bool {
        guard name.wholeMatch(of: /[a-z][a-z0-9_]{2,19}/) != nil else { return false }
        return name.filter { $0 >= "a" && $0 <= "z" }.count >= 2
    }

    /// Seconds until the username may change again, or nil when it may now.
    static func waitSeconds(canChangeAt: String?, now: Date = .now) -> Double? {
        guard let canChangeAt, let date = ErrorText.parseISO(canChangeAt) else { return nil }
        let seconds = date.timeIntervalSince(now)
        return seconds > 0 ? seconds : nil
    }
}

enum FriendLimits {
    static let maxFriends = 300
    /// The count shows from here on.
    static let countFrom = 250
    static let displayNameMax = 30

    /// Counted the way the server counts: code points after NFC.
    static func nameLength(_ name: String) -> Int {
        name.precomposedStringWithCanonicalMapping.unicodeScalars.count
    }
}
