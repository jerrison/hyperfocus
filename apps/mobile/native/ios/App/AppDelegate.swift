import UIKit
import UserNotifications
import SuperfocusKit

class AppDelegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    private var intentObserver: NSObjectProtocol?

    func application(
        _ application: UIApplication,
        didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?
    ) -> Bool {
        UNUserNotificationCenter.current().delegate = self
        NotificationController.registerCategories()
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(handleTimeChange),
            name: .NSSystemTimeZoneDidChange,
            object: nil
        )
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(handleTimeChange),
            name: UIApplication.significantTimeChangeNotification,
            object: nil
        )
        intentObserver = NotificationCenter.default.addObserver(
            forName: .superfocusIntentPending,
            object: nil,
            queue: .main
        ) { _ in
            SuperfocusNativePlugin.dispatchIntent()
        }
        return true
    }

    func applicationDidBecomeActive(_ application: UIApplication) {
        SuperfocusNativePlugin.dispatchIntent()
    }

    @objc private func handleTimeChange() {
        NotificationController.rescheduleFromStore()
    }

    func application(
        _ application: UIApplication,
        configurationForConnecting connectingSceneSession: UISceneSession,
        options: UIScene.ConnectionOptions
    ) -> UISceneConfiguration {
        let configuration = UISceneConfiguration(name: nil, sessionRole: connectingSceneSession.role)
        configuration.delegateClass = SceneDelegate.self
        return configuration
    }

    func application(
        _ application: UIApplication,
        supportedInterfaceOrientationsFor window: UIWindow?
    ) -> UIInterfaceOrientationMask {
        ApplicationDelegateProxy.shared.application(application, supportedInterfaceOrientationsFor: window)
    }

    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
    ) {
        completionHandler([.banner, .list, .sound])
    }

    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse,
        withCompletionHandler completionHandler: @escaping () -> Void
    ) {
        let userInfo = response.notification.request.content.userInfo
        let blockId = userInfo["blockId"] as? String ?? ""
        let occurrenceDate = userInfo["occurrenceDate"] as? String ?? ""
        let startMinutes = userInfo["startMinutes"] as? Int ?? 0
        let clock24 = userInfo["clock24"] as? Bool ?? true
        let startMs = userInfo["startMs"] as? Double ?? 0
        let reminderId = userInfo["reminderId"] as? String ?? response.notification.request.identifier
        let encodedBlock = blockId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? blockId

        switch response.actionIdentifier {
        case NotificationController.startFocusAction:
            let url = blockId.isEmpty ? "superfocus://focus" : "superfocus://focus/\(encodedBlock)"
            SuperfocusStore.shared.setPendingIntent(PendingIntent(action: "openUrl", url: url))
            SuperfocusNativePlugin.dispatchIntent()
        case NotificationController.snoozeAction:
            NotificationController.scheduleSnooze(
                reminderId: reminderId,
                blockId: blockId,
                occurrenceDate: occurrenceDate,
                title: response.notification.request.content.title,
                startMinutes: startMinutes,
                clock24: clock24,
                startMs: startMs,
                hideDetails: SuperfocusStore.shared.hideDetails()
            )
        case NotificationController.dismissAction:
            center.removeDeliveredNotifications(withIdentifiers: [response.notification.request.identifier])
        default:
            if !blockId.isEmpty {
                let url = occurrenceDate.isEmpty
                    ? "superfocus://block/\(encodedBlock)"
                    : "superfocus://block/\(encodedBlock)?date=\(occurrenceDate)"
                SuperfocusStore.shared.setPendingIntent(PendingIntent(action: "openUrl", url: url))
            }
            SuperfocusNativePlugin.dispatchIntent()
        }
        completionHandler()
    }
}
