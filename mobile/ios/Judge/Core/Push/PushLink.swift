import Foundation

/// What a notification's `p` path may open. Only the paths lib/push/payload.ts sends are
/// accepted, whole and exactly; anything else is dropped.
enum PushLink {
    static func parse(path: String) -> AppLink? {
        let parts = path.split(separator: "/", omittingEmptySubsequences: false).map(String.init)
        guard parts.first == "" else { return nil }
        switch Array(parts.dropFirst()) {
        case ["friends"], ["friends", "requests"]:
            return .friends
        case ["friends", "cases", let id] where isCaseId(id):
            return .friends
        case ["c", let id] where isCaseId(id):
            return .caseDetail(id: id)
        case ["j", let id] where AppLink.isJobId(id):
            return .job(privateId: id)
        default:
            return nil
        }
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
