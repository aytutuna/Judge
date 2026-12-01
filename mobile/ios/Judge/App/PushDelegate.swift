import UIKit
import UserNotifications

/// Hands the system's push callbacks to the app model: the device token and a tapped notification.
final class PushDelegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    @MainActor static weak var app: AppModel?

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        UNUserNotificationCenter.current().delegate = self
        return true
    }

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        Task { @MainActor in await Self.app?.push.didRegister(deviceToken: deviceToken) }
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse) async {
        let info = response.notification.request.content.userInfo
        guard info["k"] is String, let path = info["p"] as? String else { return }
        await MainActor.run {
            guard let link = PushLink.parse(path: path) else { return }
            Self.app?.openFromPush(link)
        }
    }
}
