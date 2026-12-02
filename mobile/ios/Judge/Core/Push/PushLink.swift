import Foundation

/// What a notification's `p` path may open. Only the paths lib/push/payload.ts sends are
/// accepted, whole and exactly; anything else is dropped.
enum PushLink {
    static func parse(path: String) -> AppLink? {
        let parts = path.split(separator: "/", omittingEmptySubsequences: false).map(String.init)
        guard parts.first == "" else { return nil }
        let rest = Array(parts.dropFirst())
        if rest == ["friends"] || rest == ["friends", "requests"] {
            return .friends
        }
        if rest.count == 3, rest[0] == "friends", rest[1] == "cases", isCaseId(rest[2]) {
            return .friends
        }
        if rest.count == 2, rest[0] == "c", isCaseId(rest[1]) {
            return .caseDetail(id: rest[1])
        }
        if rest.count == 2, rest[0] == "j", AppLink.isJobId(rest[1]) {
            return .job(privateId: rest[1])
        }
        return nil
    }

    /// The notification's user info: `k` (kind) and `p` (path).
    static func parse(userInfo: [AnyHashable: Any]) -> AppLink? {
        guard userInfo["k"] is String, let path = userInfo["p"] as? String else { return nil }
        return parse(path: path)
    }

    private static func isCaseId(_ id: String) -> Bool {
        id.wholeMatch(of: /[A-Za-z0-9_-]{1,64}/) != nil
    }
}
