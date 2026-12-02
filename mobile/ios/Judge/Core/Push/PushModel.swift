import Foundation
import Observation
import UIKit
import UserNotifications

/// Where the person stands with the system's notification permission.
enum PushPermission: Equatable, Sendable {
    /// Never asked: the permission screen may offer it.
    case notDetermined
    /// Refused in the system's settings: only Open settings can change it.
    case denied
    case allowed
}

/// What the push client needs from the system, so tests can stand in for it.
@MainActor
protocol PushSystem: AnyObject {
    /// The person already allowed notifications. Nothing here asks.
    func isAuthorized() async -> Bool
    func permission() async -> PushPermission
    /// The system's own prompt. True when the person allowed notifications.
    func requestPermission() async -> Bool
    func register()
    func unregister()
    func clearBadge()
}

@MainActor
final class SystemPush: PushSystem {
    func isAuthorized() async -> Bool {
        await permission() == .allowed
    }

    func permission() async -> PushPermission {
        let settings = await UNUserNotificationCenter.current().notificationSettings()
        switch settings.authorizationStatus {
        case .authorized, .provisional, .ephemeral: return .allowed
        case .denied: return .denied
        default: return .notDetermined
        }
    }

    func requestPermission() async -> Bool {
        (try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .badge, .sound])) ?? false
    }

    func register() { UIApplication.shared.registerForRemoteNotifications() }
    func unregister() { UIApplication.shared.unregisterForRemoteNotifications() }
    func clearBadge() { UNUserNotificationCenter.current().setBadgeCount(0) }
}

/// Keeps this phone's push token on the server for the signed-in account. Inert unless
/// the server's `features.push` is on and the person is signed in and has already allowed
/// notifications.
@MainActor
final class PushModel {
    private let api: JudgeAPI
    private let account: AccountModel
    private let system: any PushSystem
    private let appVersion: String
    /// The app language sent with the token; set by the app model once it exists.
    var locale: () -> String
    private var token: String?
    /// The account and token the server last accepted.
    private var registered: String?
    private var seenWanted = false

    init(api: JudgeAPI, account: AccountModel, system: any PushSystem = SystemPush(), appVersion: String, locale: @escaping () -> String = { "en" }) {
        self.api = api
        self.account = account
        self.system = system
        self.appVersion = appVersion
        self.locale = locale
    }

    var isActive: Bool { account.isSignedIn && account.features.push }

    /// On launch, on coming to the front and when the config or the account changes.
    func sync() async {
        guard isActive else { return }
        guard await system.isAuthorized() else { return }
        system.register()
        await putToken()
    }

    /// The app came to the front from the background: register and mark seen, the latter once the
    /// config and the account are known if they are not yet.
    func becameActive() async {
        seenWanted = true
        await syncAndSeen()
    }

    /// For the config or the account arriving: the same as `sync`, plus a pending seen.
    func syncAndSeen() async {
        await sync()
        guard seenWanted, isActive else { return }
        seenWanted = false
        await seen()
    }

    /// The system handed over a token (or a new one).
    func didRegister(deviceToken: Data) async {
        token = deviceToken.map { String(format: "%02x", $0) }.joined()
        await putToken()
    }

    private func putToken() async {
        guard isActive, let token, let user = account.user?.id else { return }
        let lang = locale()
        let key = user + "|" + token + "|" + lang
        guard registered != key else { return }
        do {
            try await api.registerPushDevice(token: token, appVersion: appVersion, locale: lang)
            registered = key
        } catch {}
    }

    /// Before the session goes: best effort, then the system token is dropped.
    func removeDevice() async {
        guard isActive else { return }
        try? await api.removePushDevice()
        forgetDevice()
    }

    /// The account is gone with its device rows: only this phone's side is left to drop.
    func forgetDevice() {
        registered = nil
        token = nil
        system.unregister()
    }

    /// The app was opened: the badge count starts again.
    func seen() async {
        guard isActive else { return }
        try? await api.markPushSeen()
        system.clearBadge()
    }
}

/// The permission screen: offered once, at a moment the person has a reason for (after
/// the first case is sent or a friend is added), never again once it has been shown and
/// never when the system already answered.
@MainActor
@Observable
final class PushPromptModel {
    static let askedKey = "push.asked"

    private(set) var isPresented = false
    /// The system's answer as last read, for the Notifications page.
    private(set) var permission: PushPermission = .notDetermined

    @ObservationIgnored private let push: PushModel
    @ObservationIgnored private let system: any PushSystem
    @ObservationIgnored private let defaults: UserDefaults

    init(push: PushModel, system: any PushSystem, defaults: UserDefaults) {
        self.push = push
        self.system = system
        self.defaults = defaults
    }

    func refreshPermission() async {
        permission = await system.permission()
    }

    /// Shows the permission screen if it has not been shown and the system has not answered.
    func offer() async {
        guard push.isActive, !isPresented, !defaults.bool(forKey: Self.askedKey) else { return }
        permission = await system.permission()
        guard permission == .notDetermined else { return }
        isPresented = true
    }

    /// The screen is on screen now: only from here the offer counts as used, so a screen that
    /// could not be presented is offered again.
    func markShown() {
        defaults.set(true, forKey: Self.askedKey)
    }

    /// "Turn on": the system's prompt, then this phone's token goes to the server.
    func accept() async {
        markShown()
        isPresented = false
        let allowed = await system.requestPermission()
        permission = allowed ? .allowed : .denied
        if allowed { await push.sync() }
    }

    /// "Not now".
    func later() {
        markShown()
        isPresented = false
    }

    /// Notifications page, when nothing was asked yet: the same system prompt without the screen.
    func turnOn() async {
        markShown()
        await accept()
    }
}

#if DEBUG
extension PushPromptModel {
    /// Screenshot fixtures: the system's answer already read.
    func showForScreenshot(permission shown: PushPermission) {
        permission = shown
    }
}
#endif
