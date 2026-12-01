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

    init(api: JudgeAPI) {
        self.api = api
    }

    func refresh() async {
        do {
            settings = try await api.notifySettings()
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
        let previous = chain
        chain = Task { [weak self] in
            await previous?.value
            do {
                let fresh = try await call()
                self?.apply(fresh)
            } catch is CancellationError {
            } catch {
                await self?.failed()
            }
        }
    }

    private func apply(_ fresh: NotifySettings) {
        settings = fresh
        saveFailed = false
    }

    /// Reads the server's copy again, which puts a refused switch back.
    private func failed() async {
        saveFailed = true
        await refresh()
    }
}
