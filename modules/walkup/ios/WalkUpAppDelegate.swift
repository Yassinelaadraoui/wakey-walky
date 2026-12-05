import BackgroundTasks
import ExpoModulesCore
import UIKit
import UserNotifications

/**
 * Hooks into app launch (registered in expo-module.config.json):
 *  - background app refresh, to top up the iOS < 26 notification chain
 *  - notification delegate: a Walk-Up notification tapped (or arriving while the
 *    app is open) starts the live in-app ring session
 *  - resumes a ring session that was running when the app was killed
 *
 * If expo-notifications is ever added, its delegate must forward "wu|" notifications here.
 */
public class WalkUpAppDelegate: ExpoAppDelegateSubscriber, UNUserNotificationCenterDelegate {
  public static let refreshTaskId = "com.walkup.refresh"

  public func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
    SoundInstaller.install()
    UNUserNotificationCenter.current().delegate = self
    BGTaskScheduler.shared.register(forTaskWithIdentifier: Self.refreshTaskId, using: nil) { task in
      Self.scheduleRefresh()
      let work = Task {
        await WalkUpModule.resync()
        task.setTaskCompleted(success: true)
      }
      task.expirationHandler = { work.cancel() }
    }
    Self.scheduleRefresh()
    Task { @MainActor in
      RingController.shared.resumeIfNeeded()
      KeepAlive.shared.refresh()
    }
    // A keep-open ring cancelled a backup alarm and the app died before putting it back.
    if AlarmStore.shared.needsResync { Task { await WalkUpModule.resync() } }
    return true
  }

  static func scheduleRefresh() {
    let request = BGAppRefreshTaskRequest(identifier: refreshTaskId)
    request.earliestBeginDate = Date().addingTimeInterval(4 * 3600)
    try? BGTaskScheduler.shared.submit(request)
  }

  // App in the foreground when an alarm notification arrives: ring in-app instead of a banner.
  public func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                     withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
    if startRing(from: notification.request.content.userInfo) { completionHandler([]) }
    else { completionHandler([.banner, .sound, .list]) }
  }

  // User tapped an alarm notification.
  public func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
                                     withCompletionHandler completionHandler: @escaping () -> Void) {
    _ = startRing(from: response.notification.request.content.userInfo)
    completionHandler()
  }

  private func startRing(from userInfo: [AnyHashable: Any]) -> Bool {
    guard let alarmId = userInfo["alarmId"] as? String else { return false }
    let firedAt = (userInfo["firedAt"] as? NSNumber)?.doubleValue ?? Date().timeIntervalSince1970 * 1000
    let store = AlarmStore.shared
    store.setOccurrenceStart(alarmId, store.occurrenceStart(alarmId) ?? firedAt)
    Task { @MainActor in RingController.shared.startFromAlarm(alarmId: alarmId, firedAt: store.occurrenceStart(alarmId) ?? firedAt) }
    return true
  }
}
