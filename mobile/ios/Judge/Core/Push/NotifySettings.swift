import Foundation
import Observation

/// One event's channels (GET /api/v1/me/push `events`).
struct EventChannels: Decodable, Sendable, Equatable {
    var push: Bool
    var email: Bool

    static let on = EventChannels(push: true, email: true)
}

/// GET and PATCH /api/v1/me/push.
struct NotifySettings: Decodable, Sendable, Equatable {
    var events: [String: EventChannels]
    var badge: Bool
    var devices: Int

    private enum CodingKeys: String, CodingKey { case events, badge, devices }

    init(events: [String: EventChannels], badge: Bool, devices: Int = 0) {
        self.events = events
        self.badge = badge
        self.devices = devices
    }

    init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        events = (try? c.decodeIfPresent([String: EventChannels].self, forKey: .events)) ?? [:]
        badge = (try? c.decodeIfPresent(Bool.self, forKey: .badge)) ?? true
        devices = (try? c.decodeIfPresent(Int.self, forKey: .devices)) ?? 0
    }

    func channels(_ event: String) -> EventChannels { events[event] ?? .on }
}

/// The rows of Settings > Notifications. A row is one switch for each channel, even when
/// it covers more than one server event (accepted requests follow "Friend requests").
enum NotifyRow: CaseIterable, Sendable {
    case answered, verdict, failed, friendRequest, friendCase

    var events: [String] {
        switch self {
        case .answered: return ["answered"]
        case .verdict: return ["verdict"]
        case .failed: return ["failed"]
        case .friendRequest: return ["friend_request", "accepted"]
        case .friendCase: return ["friend_case"]
        }
    }

    /// "Verdicts that couldn't finish" has no email.
    var hasEmail: Bool { self != .failed }

    func title(_ lang: AppLang) -> String {
        switch self {
        case .answered: return L10n.notifyAnswered(lang)
        case .verdict: return L10n.notifyVerdict(lang)
        case .failed: return L10n.notifyFailed(lang)
        case .friendRequest: return L10n.notifyFriendRequest(lang)
        case .friendCase: return L10n.notifyFriendCase(lang)
        }
    }
}

enum NotifyChannel: Sendable {
    case push, email
}

extension NotifySettings {
    /// On only when every event behind the row is on.
    func isOn(_ row: NotifyRow, _ channel: NotifyChannel) -> Bool {
        row.events.allSatisfy { event in
            let channels = self.channels(event)
            return channel == .push ? channels.push : channels.email
        }
    }

    func setting(_ row: NotifyRow, _ channel: NotifyChannel, to on: Bool) -> NotifySettings {
        var copy = self
        for event in row.events {
            var channels = copy.channels(event)
            if channel == .push { channels.push = on } else { channels.email = on }
            copy.events[event] = channels
        }
        return copy
    }
}

extension JudgeAPI {
    func notifySettings() async throws -> NotifySettings {
        try await call("GET", ["me", "push"], as: NotifySettings.self)
    }

    func changeNotify(row: NotifyRow, channel: NotifyChannel, on: Bool) async throws -> NotifySettings {
        let key = channel == .push ? "push" : "email"
        var events: [String: any Sendable] = [:]
        for event in row.events { events[event] = [key: on] }
        return try await call("PATCH", ["me", "push"], body: ["events": events], as: NotifySettings.self)
    }

    func changeBadge(_ on: Bool) async throws -> NotifySettings {
        try await call("PATCH", ["me", "push"], body: ["badge": on], as: NotifySettings.self)
    }
}

/// Settings > Notifications. Switches change at once and go back when the server refuses.
@MainActor
@Observable
final class NotifyModel {
    enum Load: Equatable { case loading, loaded, failed }

    private(set) var load: Load = .loading
    private(set) var settings: NotifySettings?
    /// The last change failed (notify.failedSave).
    var saveFailed = false

    @ObservationIgnored private let api: JudgeAPI
    /// Applies one change at a time, so quick taps reach the server in order.
    @ObservationIgnored private var chain: Task<Void, Never>?
    /// The last copy the server confirmed; a refused change goes back to it, offline or not.
    @ObservationIgnored private var confirmed: NotifySettings?
    @ObservationIgnored private var inflight = 0

    init(api: JudgeAPI) {
        self.api = api
    }

    func refresh() async {
        do {
            let fresh = try await api.notifySettings()
            confirmed = fresh
            if inflight == 0 { settings = fresh }
            load = .loaded
        } catch is CancellationError {
        } catch {
            if settings == nil { load = .failed }
        }
    }

    func set(_ row: NotifyRow, _ channel: NotifyChannel, to on: Bool) {
        guard let before = settings else { return }
        settings = before.setting(row, channel, to: on)
        enqueue { [api] in try await api.changeNotify(row: row, channel: channel, on: on) }
    }

    func setBadge(_ on: Bool) {
        guard var current = settings else { return }
        current.badge = on
        settings = current
        enqueue { [api] in try await api.changeBadge(on) }
    }

    private func enqueue(_ call: @escaping @Sendable () async throws -> NotifySettings) {
        inflight += 1
        let previous = chain
        chain = Task { [weak self] in
            await previous?.value
            do {
                let fresh = try await call()
                self?.saved(fresh)
            } catch is CancellationError {
                self?.cancelled()
            } catch {
                await self?.failed()
            }
        }
    }

    /// The screen shows the server's copy once the last queued change is through.
    private func saved(_ fresh: NotifySettings) {
        inflight -= 1
        confirmed = fresh
        if inflight == 0 { settings = fresh }
    }

    private func cancelled() {
        inflight -= 1
        if inflight == 0, let confirmed { settings = confirmed }
    }

    /// Puts the last confirmed state back first, so it holds when the next read fails too.
    private func failed() async {
        inflight -= 1
        saveFailed = true
        guard inflight == 0 else { return }
        if let confirmed { settings = confirmed }
        await refresh()
    }
}

#if DEBUG
extension NotifyModel {
    /// Screenshot fixtures: loaded settings without a request.
    func showForScreenshot(_ shown: NotifySettings) {
        settings = shown
        confirmed = shown
        load = .loaded
    }
}
#endif
