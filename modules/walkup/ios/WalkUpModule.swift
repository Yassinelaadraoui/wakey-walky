import CoreMotion
import ExpoModulesCore
import UIKit
import UserNotifications
#if canImport(AlarmKit)
import AlarmKit
#endif

/// JS bridge. Implements the WalkUpNative contract in src/platform/types.ts. Registered as "WalkUp".
public class WalkUpModule: Module {
  public func definition() -> ModuleDefinition {
    Name("WalkUp")
    Events("onSession")

    OnCreate {
      Task { @MainActor in
        RingController.shared.onSnapshot = { [weak self] snap in self?.sendEvent("onSession", snap) }
        RingController.shared.resumeIfNeeded()
      }
    }

    // Refill the notification budget (iOS < 26) every time the app comes to the foreground.
    OnAppEntersForeground {
      Task { await WalkUpModule.resync() }
    }

    AsyncFunction("syncAlarms") { (alarms: [[String: Any]], config: [String: Any]) async -> [[String: Any]] in
      let store = AlarmStore.shared
      store.alarms = alarms.compactMap(AlarmSpec.init)
      store.config = config
      let result = await WalkUpModule.resync()
      store.diag("sync: \(alarms.count) alarm(s) -> " + result.map { "\($0["mechanism"] ?? "?")" }.joined(separator: ","))
      return result
    }

    AsyncFunction("scheduleTestAlarm") { (spec: [String: Any], config: [String: Any], delayMs: Double) async -> Double in
      guard let s = AlarmSpec(spec) else { return 0 }
      let store = AlarmStore.shared
      store.config = config
      store.testAlarm = s
      let at = Date().addingTimeInterval(delayMs / 1000)
      // Rings in the app at `at` (keep-open mode), with the system alarm a minute later as backup.
      await MainActor.run { KeepAlive.shared.addOneShot(alarmId: s.id, at: at) }
      let backupAt = at.addingTimeInterval(KeepAlive.backupDelay)
      #if canImport(AlarmKit)
      if #available(iOS 26.0, *), AlarmKitScheduler.authorizationState == "granted" {
        let id = await AlarmKitScheduler.scheduleOneShot(s, at: backupAt, stage: "gentle")
        store.diag("test alarm at \(at), AlarmKit backup id=\(id?.uuidString ?? "FAILED")")
        return at.timeIntervalSince1970 * 1000
      }
      #endif
      if let plan = s.plan {
        await NotificationScheduler.scheduleChain(s, plan: plan, start: at, count: 6, offsetSeconds: KeepAlive.backupDelay)
        store.diag("test alarm at \(at), notification backup")
      }
      return at.timeIntervalSince1970 * 1000
    }

    AsyncFunction("getDiagnostics") { () async -> String in
      let perms = await WalkUpModule.permissions()
      let pending = await UNUserNotificationCenter.current().pendingNotificationRequests().filter { $0.identifier.hasPrefix("wu|") }.count
      let keepOpen = await MainActor.run { KeepAlive.shared.isRunning }
      var lines = [
        "device: \(UIDevice.current.model), iOS \(UIDevice.current.systemVersion)",
        "permissions: " + perms.sorted { $0.key < $1.key }.map { "\($0.key)=\($0.value)" }.joined(separator: ", "),
        "pending Walk-Up notifications: \(pending)",
        "keep-open mode running: \(keepOpen)",
        "native alarms: " + AlarmStore.shared.alarms.map { "\($0.id.prefix(8)) \($0.hour):\(String(format: "%02d", $0.minute)) days=\($0.days)" }.joined(separator: ", "),
      ]
      #if canImport(AlarmKit)
      if #available(iOS 26.0, *) {
        let alarms = (try? AlarmManager.shared.alarms) ?? []
        lines.append("AlarmKit alarms: \(alarms.count) [" + alarms.map { "\($0.state)" }.joined(separator: ", ") + "]")
      }
      #endif
      lines.append("--- log ---")
      lines.append(AlarmStore.shared.diagText)
      return lines.joined(separator: "\n")
    }

    AsyncFunction("clearDiagnostics") { AlarmStore.shared.clearDiag() }

    AsyncFunction("getActiveSession") { () async -> [String: Any]? in
      await MainActor.run {
        RingController.shared.resumeIfNeeded()
        return RingController.shared.lastSnapshot
      }
    }

    AsyncFunction("startPreview") { (spec: [String: Any], config: [String: Any]) async in
      guard let s = AlarmSpec(spec) else { return }
      await MainActor.run { RingController.shared.startSpec(s, config: config, preview: true) }
    }

    AsyncFunction("ringNow") { (spec: [String: Any], config: [String: Any]) async in
      guard let s = AlarmSpec(spec) else { return }
      await MainActor.run { RingController.shared.startSpec(s, config: config, preview: false) }
    }

    AsyncFunction("submitMathSolved") { (required: Int) async in
      await MainActor.run { RingController.shared.dispatch(.mathSolved(required: required)) }
    }

    AsyncFunction("emergencyStop") { (heldMs: Double) async in
      await MainActor.run { RingController.shared.dispatch(.emergencyHold(heldMs: heldMs)) }
    }

    AsyncFunction("dismissPreview") { () async in
      await MainActor.run { RingController.shared.dispatch(.previewDismiss) }
    }

    AsyncFunction("acknowledgeEnd") { () async in
      await MainActor.run { RingController.shared.acknowledgeEnd() }
    }

    AsyncFunction("consumeWakeLogs") { () -> [[String: Any]] in
      AlarmStore.shared.consumeWakeLogs()
    }

    AsyncFunction("getDeviceInfo") { () -> [String: Any] in
      var alarmKit = false
      if #available(iOS 26.0, *) { alarmKit = true }
      #if targetEnvironment(simulator)
      let simulator = true
      #else
      let simulator = false
      #endif
      return [
        "platform": "ios",
        "osVersion": UIDevice.current.systemVersion,
        "pedometerAvailable": CMPedometer.isStepCountingAvailable(),
        "alarmKitAvailable": alarmKit,
        "manufacturer": "Apple",
        "isSimulator": simulator,
      ]
    }

    AsyncFunction("getPermissions") { () async -> [String: String] in
      await WalkUpModule.permissions()
    }

    AsyncFunction("requestPermission") { (kind: String) async -> String in
      switch kind {
      case "motion":
        if CMMotionActivityManager.authorizationStatus() == .notDetermined {
          // Querying the pedometer is what triggers the Motion & Fitness prompt.
          await withCheckedContinuation { (c: CheckedContinuation<Void, Never>) in
            CMPedometer().queryPedometerData(from: Date().addingTimeInterval(-60), to: Date()) { _, _ in c.resume() }
          }
        }
      case "notifications":
        _ = await NotificationScheduler.requestAuthorization(critical: false)
      case "criticalAlerts":
        _ = await NotificationScheduler.requestAuthorization(critical: true)
      case "alarmKit":
        #if canImport(AlarmKit)
        if #available(iOS 26.0, *) { _ = await AlarmKitScheduler.requestAuthorization() }
        #endif
      default:
        break
      }
      let all = await WalkUpModule.permissions()
      if kind != "motion" || all["motion"] == "granted" { Task { await WalkUpModule.resync() } }
      return all[kind] ?? "unavailable"
    }

    AsyncFunction("openSystemSettings") { (kind: String) in
      let url = URL(string: kind == "notifications" || kind == "criticalAlerts"
        ? UIApplication.openNotificationSettingsURLString : UIApplication.openSettingsURLString)!
      DispatchQueue.main.async { UIApplication.shared.open(url) }
    }
  }

  /// Schedules every alarm with the best mechanism available and reports what was scheduled.
  /// Alarms that could not be scheduled are left out, so JS shows a warning instead of a false countdown.
  @discardableResult
  static func resync() async -> [[String: Any]] {
    let result = await scheduleSystemAlarms()
    AlarmStore.shared.needsResync = false
    await MainActor.run { KeepAlive.shared.refresh() }
    return result
  }

  private static func scheduleSystemAlarms() async -> [[String: Any]] {
    let store = AlarmStore.shared
    let alarms = store.alarms
    #if canImport(AlarmKit)
    if #available(iOS 26.0, *) {
      // AlarmKit is the only way to ring through silent mode and Focus: ask for it the first time we need it.
      if AlarmKitScheduler.authorizationState == "undetermined" && !alarms.isEmpty {
        let state = await AlarmKitScheduler.requestAuthorization()
        store.diag("AlarmKit authorization requested -> \(state)")
      }
      if AlarmKitScheduler.authorizationState == "granted" {
        // Make sure no stale notification chain from an earlier fallback is left over.
        let ids = await UNUserNotificationCenter.current().pendingNotificationRequests().map(\.identifier).filter { $0.hasPrefix("wu|") }
        UNUserNotificationCenter.current().removePendingNotificationRequests(withIdentifiers: ids)
        return await AlarmKitScheduler.sync(alarms).map { ["alarmId": $0.0, "nextFireAt": $0.1, "mechanism": "alarmkit"] }
      }
      store.diag("AlarmKit not authorized (\(AlarmKitScheduler.authorizationState)); falling back to notifications")
    }
    #endif
    return await NotificationScheduler.sync(alarms).map { ["alarmId": $0.0, "nextFireAt": $0.1, "mechanism": "notification_chain"] }
  }

  static func permissions() async -> [String: String] {
    let motion: String
    switch CMMotionActivityManager.authorizationStatus() {
    case .authorized: motion = "granted"
    case .denied, .restricted: motion = "denied"
    default: motion = CMPedometer.isStepCountingAvailable() ? "undetermined" : "unavailable"
    }
    var alarmKit = "unavailable"
    #if canImport(AlarmKit)
    if #available(iOS 26.0, *) { alarmKit = AlarmKitScheduler.authorizationState }
    #endif
    return [
      "motion": motion,
      "notifications": await NotificationScheduler.authorizationState(),
      "alarmKit": alarmKit,
      "criticalAlerts": await NotificationScheduler.criticalAlertsState(),
      "exactAlarms": "unavailable",
      "fullScreenIntent": "unavailable",
      "batteryOptimization": "unavailable",
    ]
  }
}
