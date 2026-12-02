import Foundation
import Observation

/// Why something is reported. The raw values are the server's.
enum ReportReason: String, CaseIterable, Sendable, Equatable {
    case harassment, hate, sexual
    case intimateImage = "intimate_image"
    case selfHarm = "self_harm"
    case violence, spam, username, other

    /// "Offensive or misleading name" is for people only.
    static func reasons(forPerson person: Bool) -> [ReportReason] {
        allCases.filter { person || $0 != .username }
    }

    func text(_ lang: AppLang) -> String {
        switch self {
        case .harassment: return L10n.reportReasonHarassment(lang)
        case .hate: return L10n.reportReasonHate(lang)
        case .sexual: return L10n.reportReasonSexual(lang)
        case .intimateImage: return L10n.reportReasonIntimateImage(lang)
        case .selfHarm: return L10n.reportReasonSelfHarm(lang)
        case .violence: return L10n.reportReasonViolence(lang)
        case .spam: return L10n.reportReasonSpam(lang)
        case .username: return L10n.reportReasonUsername(lang)
        case .other: return L10n.reportReasonOther(lang)
        }
    }
}

/// What a report is about (POST /api/v1/reports `target`).
enum ReportTarget: Sendable, Equatable {
    case verdict(id: String)
    case side(caseId: String, party: Party)
    case friend(friendshipId: String, username: String)
    case request(id: String, username: String)
    case username(String)

    var isPerson: Bool {
        switch self {
        case .verdict, .side: return false
        case .friend, .request, .username: return true
        }
    }

    /// The person's username, for the sheet title.
    var personName: String? {
        switch self {
        case .verdict, .side: return nil
        case .friend(_, let name), .request(_, let name), .username(let name): return name
        }
    }

    var wire: [String: String] {
        switch self {
        case .verdict(let id): return ["type": "verdict", "id": id]
        case .side(let caseId, let party): return ["type": "side", "case": caseId, "party": party.rawValue]
        case .friend(let id, _): return ["type": "person", "friend": id]
        case .request(let id, _): return ["type": "person", "request": id]
        case .username(let name): return ["type": "person", "username": name]
        }
    }
}

/// Who a block closes (POST /api/v1/blocks).
enum BlockTarget: Sendable, Equatable {
    /// Another side of a case; `label` is "Party B" or the name the case showed.
    case side(caseId: String, party: Party, label: String)
    case friend(friendshipId: String, username: String)
    case username(String)

    var name: String {
        switch self {
        case .side(_, _, let label): return label
        case .friend(_, let username), .username(let username): return username
        }
    }

    var isSide: Bool {
        if case .side = self { return true }
        return false
    }

    var wire: [String: String] {
        switch self {
        case .side(let caseId, let party, _): return ["case": caseId, "party": party.rawValue]
        case .friend(let id, _): return ["friend": id]
        case .username(let name): return ["username": name]
        }
    }
}

struct BlockEntry: Decodable, Sendable, Equatable, Identifiable {
    var id: String
    /// A username or a case label; nil when it would only name someone by account.
    var label: String?
    var createdAt: String
}

struct BlocksReply: Decodable, Sendable, Equatable {
    var blocks: [BlockEntry]
}

struct BlockMade: Decodable, Sendable, Equatable {
    var blocked: Bool
    var id: String
}

/// Reports and blocks under `/api/v1`.
extension JudgeAPI {
    func report(_ target: ReportTarget, reason: ReportReason, note: String?) async throws {
        var body: [String: any Sendable] = ["target": target.wire, "reason": reason.rawValue]
        if let note { body["note"] = note }
        try await call("POST", ["reports"], body: body)
    }

    func block(_ target: BlockTarget) async throws -> BlockMade {
        try await call("POST", ["blocks"], body: target.wire, as: BlockMade.self)
    }

    func blocks() async throws -> [BlockEntry] {
        try await call("GET", ["blocks"], as: BlocksReply.self).blocks
    }

    func unblock(_ id: String) async throws {
        try await call("DELETE", ["blocks", id])
    }
}

enum ReportLimits {
    /// NOTE_MAX on the server.
    static let noteMax = 1000

    /// The most the server takes, counted the way it counts (UTF-16 units).
    static func clamp(_ text: String) -> String {
        let ns = text as NSString
        guard ns.length > noteMax else { return text }
        // One cut; a character that straddles it is dropped whole.
        let straddling = ns.rangeOfComposedCharacterSequence(at: noteMax)
        return ns.substring(to: min(noteMax, straddling.location))
    }
}

/// One report sheet: the reason, an optional note and the send.
@MainActor
@Observable
final class ReportModel {
    enum Phase: Equatable {
        case editing, sending, sent
        case failed(APIError)
    }

    let target: ReportTarget
    var reason: ReportReason?
    var note = ""
    private(set) var phase: Phase = .editing

    @ObservationIgnored private let api: JudgeAPI

    init(target: ReportTarget, api: JudgeAPI) {
        self.target = target
        self.api = api
    }

    var canSend: Bool {
        guard reason != nil else { return false }
        if case .sending = phase { return false }
        return true
    }

    func send() async {
        guard let reason, canSend else { return }
        phase = .sending
        let trimmed = ReportLimits.clamp(note.trimmingCharacters(in: .whitespacesAndNewlines))
        do {
            try await api.report(target, reason: reason, note: trimmed.isEmpty ? nil : trimmed)
            phase = .sent
        } catch let error as APIError {
            phase = .failed(error)
        } catch {
            phase = .editing
        }
    }

    /// The line under a failed send: the day's limit, "can't report this", or a plain failure.
    func failureText(_ error: APIError, lang: AppLang) -> String {
        switch error.code {
        case "rate_limited": return L10n.reportLimit(lang)
        case "not_found": return L10n.reportUnavailable(lang)
        default:
            if case .server(let status, _) = error, status < 500 { return L10n.reportFailed(lang) }
            return ErrorText.message(error, lang: lang)
        }
    }
}

/// The Blocked list in Settings.
@MainActor
@Observable
final class BlocksModel {
    enum Load: Equatable { case loading, loaded, failed }

    private(set) var load: Load = .loading
    private(set) var entries: [BlockEntry] = []
    private(set) var removing: Set<String> = []
    /// Set after an unblock; the page shows it as a toast.
    var unblocked = false
    var unblockFailed = false

    @ObservationIgnored private let api: JudgeAPI

    init(api: JudgeAPI) {
        self.api = api
    }

    func refresh() async {
        do {
            entries = try await api.blocks()
            load = .loaded
        } catch is CancellationError {
        } catch {
            if entries.isEmpty { load = .failed }
        }
    }

    func unblock(_ entry: BlockEntry) async {
        guard !removing.contains(entry.id) else { return }
        removing.insert(entry.id)
        defer { removing.remove(entry.id) }
        do {
            try await api.unblock(entry.id)
            entries.removeAll { $0.id == entry.id }
            unblocked = true
        } catch is CancellationError {
        } catch {
            unblockFailed = true
        }
    }
}

#if DEBUG
extension BlocksModel {
    /// Screenshot fixtures: a loaded list without a request.
    func showForScreenshot(_ shown: [BlockEntry]) {
        entries = shown
        load = .loaded
    }
}

extension ReportModel {
    /// Screenshot fixtures: a reason picked and a note typed.
    func showForScreenshot(reason picked: ReportReason, note typed: String) {
        reason = picked
        note = typed
    }
}
#endif
