import Foundation
import UserNotifications

/**
 * iOS 16-25 fallback: Time Sensitive (or Critical, if Apple granted the
 * entitlement) local notifications.
 *
 * Each occurrence is a chain of notifications 30 s apart, because a
 * notification sound can play for at most 30 s. The sound escalates with the
 * stage (walkup_gentle/annoyed/alarmed/war.caf). The OS keeps at most 64
 * pending notifications, so we fill that budget with the soonest occurrences
 * and refresh on every sync, every app foreground and background app refresh.
 * Tapping a notification opens the app, which starts the live in-app session.
 */
public enum NotificationScheduler {
  public static let maxPending = 64
  public static let chainSpacing: TimeInterval = 30
  public static let categoryId = "WALKUP_RING"
  static let center = UNUserNotificationCenter.current()

  public static func authorizationState() async -> String {
    let s = await center.notificationSettings()
    switch s.authorizationStatus {
    case .authorized, .provisional, .ephemeral: return "granted"
    case .denied: return "denied"
    default: return "undetermined"
    }
  }

  public static func criticalAlertsState() async -> String {
    let s = await center.notificationSettings()
    switch s.criticalAlertSetting {
    case .enabled: return "granted"
    case .disabled: return "denied"
    default: return "unavailable"
    }
  }

  public static func requestAuthorization(critical: Bool) async -> String {
    var options: UNAuthorizationOptions = [.alert, .sound, .badge, .timeSensitive]
    if critical { options.insert(.criticalAlert) } // only works with Apple's entitlement
    _ = try? await center.requestAuthorization(options: options)
    return await authorizationState()
  }

  /// Chain length per occurrence: covers the auto-stop window (max 30 notifications = 15 min).
  static func chainLength(_ safety: SafetyConfig) -> Int {
    safety.autoStopEnabled ? min(30, max(10, Int(safety.autoStopMs / 1000 / chainSpacing))) : 30
  }

  /// Rebuilds the pending chain for all alarms. Returns (alarmId, nextFireAt ms).
  @discardableResult
  public static func sync(_ alarms: [AlarmSpec], now: Date = Date()) async -> [(String, Double)] {
    let store = AlarmStore.shared
    if await authorizationState() == "undetermined" && !alarms.isEmpty {
      store.diag("notification authorization requested -> \(await requestAuthorization(critical: false))")
    }
    guard await authorizationState() == "granted" else {
      // Nothing can ring. Report no scheduled alarms so the app shows a warning.
      store.diag("notifications not authorized; \(alarms.count) alarm(s) NOT scheduled")
      return []
    }
    let pending = await center.pendingNotificationRequests()
    // Keep any chain belonging to an occurrence that is ringing right now; rebuild the rest.
    let ringing = await MainActor.run { RingController.shared.state.flatMap { $0.active ? $0.alarmId : nil } }
    let removable = pending.map(\.identifier).filter { id in id.hasPrefix("wu|") && !(ringing.map { r in id.hasPrefix("wu|\(r)|") } ?? false) }
    center.removePendingNotificationRequests(withIdentifiers: removable)
    var budget = maxPending - (pending.count - removable.count)

    let chain = chainLength(store.safety)
    var occurrences: [(AlarmSpec, Date)] = []
    for spec in alarms {
      for d in Schedule.upcoming(hour: spec.hour, minute: spec.minute, days: spec.days, after: now, count: 4) { occurrences.append((spec, d)) }
    }
    occurrences.sort { $0.1 < $1.1 }

    var next: [String: Double] = [:]
    for (spec, date) in occurrences {
      if next[spec.id] == nil { next[spec.id] = date.timeIntervalSince1970 * 1000 }
      guard budget > 0, let plan = spec.plan else { continue }
      let n = min(chain, budget)
      // Backup for keep-open mode: the chain starts a minute after the in-app ring.
      await scheduleChain(spec, plan: plan, start: date, count: n, offsetSeconds: KeepAlive.backupDelay)
      budget -= n
    }
    let total = await center.pendingNotificationRequests().filter { $0.identifier.hasPrefix("wu|") }.count
    store.diag("notification chain: \(total) pending for \(next.count) alarm(s)")
    return next.map { ($0.key, $0.value) }
  }

  /// Notifications for one occurrence, starting `offsetSeconds` into the ring.
  public static func scheduleChain(_ spec: AlarmSpec, plan: EscalationPlan, start: Date, count: Int, offsetSeconds: TimeInterval) async {
    let critical = await criticalAlertsState() == "granted"
    let occurrenceKey = Int64(start.timeIntervalSince1970)
    for k in 0..<count {
      let t = offsetSeconds + Double(k) * chainSpacing
      let fire = start.addingTimeInterval(t)
      if fire <= Date() { continue }
      let stage = Timeline.stageAt(plan, t * 1000).id
      let content = UNMutableNotificationContent()
      content.title = spec.label.isEmpty ? "⏰ Walk to stop the alarm" : "⏰ \(spec.label)"
      content.body = k == 0 ? "\(spec.stepGoal) steps to turn it off. Tap to start walking." :
        stage == "war" ? "WAR MODE. Tap and walk \(spec.stepGoal) steps." : "Still ringing. Tap and walk \(spec.stepGoal) steps."
      content.categoryIdentifier = categoryId
      content.interruptionLevel = critical ? .critical : .timeSensitive
      content.relevanceScore = 1
      content.threadIdentifier = "walkup-\(spec.id)"
      content.userInfo = ["alarmId": spec.id, "firedAt": start.timeIntervalSince1970 * 1000]
      let soundName = UNNotificationSoundName("walkup_\(stage).caf")
      content.sound = critical ? .criticalSoundNamed(soundName, withAudioVolume: Float(min(1, plan.masterCap))) : UNNotificationSound(named: soundName)
      let comps = Calendar.current.dateComponents([.year, .month, .day, .hour, .minute, .second], from: fire)
      let request = UNNotificationRequest(
        identifier: "wu|\(spec.id)|\(occurrenceKey)|\(k)",
        content: content,
        trigger: UNCalendarNotificationTrigger(dateMatching: comps, repeats: false)
      )
      do { try await center.add(request) } catch { AlarmStore.shared.diag("notification add failed: \(error)") }
    }
  }

  /// Removes the rest of a chain once the user walked (or the session otherwise ended).
  public static func cancelChain(alarmId: String) async {
    let ids = await center.pendingNotificationRequests().map(\.identifier).filter { $0.hasPrefix("wu|\(alarmId)|") }
    center.removePendingNotificationRequests(withIdentifiers: ids)
    let delivered = await center.deliveredNotifications().map(\.request.identifier).filter { $0.hasPrefix("wu|\(alarmId)|") }
    center.removeDeliveredNotifications(withIdentifiers: delivered)
  }

  /// Watchdog for a live in-app session: a short chain starting 60 s from now, pushed forward
  /// every 30 s while the app is alive. If the app dies, the chain rings.
  public static func armWatchdog(_ spec: AlarmSpec, plan: EscalationPlan, firedAt: Date) async {
    let ids = await center.pendingNotificationRequests().map(\.identifier).filter { $0.hasPrefix("wu|\(spec.id)|wd") }
    center.removePendingNotificationRequests(withIdentifiers: ids)
    let elapsed = Date().timeIntervalSince(firedAt) + 60
    let critical = await criticalAlertsState() == "granted"
    for k in 0..<6 {
      let t = elapsed + Double(k) * chainSpacing
      let stage = Timeline.stageAt(plan, t * 1000).id
      let content = UNMutableNotificationContent()
      content.title = "⏰ The alarm is still on"
      content.body = "Open Walk-Up and walk \(spec.stepGoal) steps to stop it."
      content.interruptionLevel = critical ? .critical : .timeSensitive
      content.userInfo = ["alarmId": spec.id, "firedAt": firedAt.timeIntervalSince1970 * 1000]
      content.sound = UNNotificationSound(named: UNNotificationSoundName("walkup_\(stage).caf"))
      let trigger = UNTimeIntervalNotificationTrigger(timeInterval: 60 + Double(k) * chainSpacing, repeats: false)
      try? await center.add(UNNotificationRequest(identifier: "wu|\(spec.id)|wd\(k)", content: content, trigger: trigger))
    }
  }
}
