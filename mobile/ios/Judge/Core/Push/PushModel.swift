import Foundation
import UIKit
import UserNotifications

/// What the push client needs from the system, so tests can stand in for it.
@MainActor
protocol PushSystem: AnyObject {
    /// The person already allowed notifications. Nothing here asks.
    func isAuthorized() async -> Bool
    func register()
    func unregister()
    func clearBadge()
}

@MainActor
final class SystemPush: PushSystem {
    func isAuthorized() async -> Bool {
        let settings = await UNUserNotificationCenter.current().notificationSettings()
        switch settings.authorizationStatus {
        case .authorized, .provisional, .ephemeral: return true
        default: return false
        }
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
