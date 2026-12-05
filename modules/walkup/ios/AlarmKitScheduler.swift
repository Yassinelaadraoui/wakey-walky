import Foundation
#if canImport(AlarmKit)
import ActivityKit
import AlarmKit
import AppIntents
import SwiftUI

/// Metadata attached to each AlarmKit alarm so intents know which Walk-Up alarm fired.
@available(iOS 26.0, *)
public struct WalkUpAlarmMetadata: AlarmMetadata {
  public var alarmId: String
  public init(alarmId: String) { self.alarmId = alarmId }
}

/**
 * iOS 26+: alarms ring through AlarmKit, like the built-in Clock app (through
 * silent mode and Focus, on the lock screen, even when the app was killed).
 *
 * AlarmKit always shows a system Stop button, so dismissal can't be blocked at
 * the OS level. Mitigation:
 *  - "Walk to stop" (secondary button) opens the app and starts the live
 *    in-app session (AVAudioEngine + CMPedometer).
 *  - Stop runs StopAlarmIntent. If the step goal wasn't met, a new one-shot
 *    alarm is scheduled a few seconds later at the next stage's sound (the
 *    "re-arm chain") until the goal is met or the safety time limit is reached.
 */
@available(iOS 26.0, *)
public enum AlarmKitScheduler {
  static let manager = AlarmManager.shared
  public static let rearmDelaySeconds: TimeInterval = 3

  public static var authorizationState: String {
    switch manager.authorizationState {
    case .authorized: return "granted"
    case .denied: return "denied"
    default: return "undetermined"
    }
  }

  public static func requestAuthorization() async -> String {
    _ = try? await manager.requestAuthorization()
    return authorizationState
  }

  /// Replace all scheduled Walk-Up alarms with the given list. Returns (alarmId, nextFireAt ms).
  public static func sync(_ alarms: [AlarmSpec]) async -> [(String, Double)] {
    let store = AlarmStore.shared
    var ids = store.alarmKitIds
    let wanted = Set(alarms.map(\.id))
    for (alarmId, uuid) in ids where !wanted.contains(alarmId) {
      if let u = UUID(uuidString: uuid) { try? manager.cancel(id: u) }
      ids[alarmId] = nil
    }
    store.alarmKitIds = ids

    var result: [(String, Double)] = []
    for spec in alarms {
      let id = store.alarmKitId(for: spec.id)
      try? manager.cancel(id: id)
      // Backup for keep-open mode: the system alarm rings a minute after the in-app one.
      let b = backupTime(hour: spec.hour, minute: spec.minute, days: spec.days)
      let weekdays: [Locale.Weekday] = b.days.map { [.sunday, .monday, .tuesday, .wednesday, .thursday, .friday, .saturday][$0 % 7] }
      let schedule = Alarm.Schedule.relative(.init(
        time: .init(hour: b.hour, minute: b.minute),
        repeats: weekdays.isEmpty ? .never : .weekly(weekdays)
      ))
      do {
        _ = try await manager.schedule(id: id, configuration: configuration(spec, schedule: schedule, sound: "walkup_alarm.caf"))
        store.diag("AlarmKit backup scheduled \(spec.id.prefix(8)) at \(b.hour):\(String(format: "%02d", b.minute)) days=\(b.days)")
        if let next = Schedule.nextOccurrence(hour: spec.hour, minute: spec.minute, days: spec.days, after: Date()) {
          result.append((spec.id, next.timeIntervalSince1970 * 1000))
        }
      } catch {
        store.diag("AlarmKit schedule FAILED for \(spec.id.prefix(8)): \(error)")
      }
    }
    return result
  }

  /// Alarm time plus KeepAlive.backupDelay (one minute), moving the weekdays when it crosses midnight.
  static func backupTime(hour: Int, minute: Int, days: [Int]) -> (hour: Int, minute: Int, days: [Int]) {
    let total = hour * 60 + minute + Int(KeepAlive.backupDelay / 60)
    let shift = total / (24 * 60)
    let t = total % (24 * 60)
    return (t / 60, t % 60, days.map { ($0 + shift) % 7 })
  }

  static func configuration(_ spec: AlarmSpec, schedule: Alarm.Schedule, sound: String) -> AlarmManager.AlarmConfiguration<WalkUpAlarmMetadata> {
    let title = spec.label.isEmpty ? "Walk to stop the alarm" : spec.label
    let walk = AlarmButton(text: "Walk to stop", textColor: .black, systemImageName: "figure.walk")
    let alert: AlarmPresentation.Alert
    if #available(iOS 26.1, *) {
      alert = AlarmPresentation.Alert(title: LocalizedStringResource(stringLiteral: title), secondaryButton: walk, secondaryButtonBehavior: .custom)
    } else {
      // iOS 26.0 requires an explicit stop button.
      alert = AlarmPresentation.Alert(
        title: LocalizedStringResource(stringLiteral: title),
        stopButton: AlarmButton(text: "Stop", textColor: .white, systemImageName: "stop.circle"),
        secondaryButton: walk,
        secondaryButtonBehavior: .custom
      )
    }
    let attributes = AlarmAttributes<WalkUpAlarmMetadata>(
      presentation: AlarmPresentation(alert: alert),
      metadata: WalkUpAlarmMetadata(alarmId: spec.id),
      tintColor: Color(red: 1, green: 0.72, blue: 0)
    )
    return AlarmManager.AlarmConfiguration(
      countdownDuration: nil,
      schedule: schedule,
      attributes: attributes,
      stopIntent: StopAlarmIntent(alarmId: spec.id),
      secondaryIntent: WalkToStopIntent(alarmId: spec.id),
      sound: .named(sound)
    )
  }

  /// One-shot alarm at a fixed time (re-arm after an early Stop, or the in-app session watchdog).
  @discardableResult
  public static func scheduleOneShot(_ spec: AlarmSpec, at date: Date, stage: String) async -> UUID? {
    let id = UUID()
    do {
      _ = try await manager.schedule(id: id, configuration: configuration(spec, schedule: .fixed(date), sound: "walkup_\(stage).caf"))
      AlarmStore.shared.transientAlarmKitIds.append(id.uuidString)
      return id
    } catch {
      AlarmStore.shared.diag("AlarmKit one-shot FAILED: \(error)")
      return nil
    }
  }

  public static func cancel(_ id: UUID) {
    try? manager.cancel(id: id)
    AlarmStore.shared.transientAlarmKitIds.removeAll { $0 == id.uuidString }
  }

  public static func cancelTransients() {
    for s in AlarmStore.shared.transientAlarmKitIds { if let u = UUID(uuidString: s) { try? manager.cancel(id: u) } }
    AlarmStore.shared.transientAlarmKitIds = []
  }

  /// Silence the system alert for an alarm (the in-app engine takes over).
  public static func stopSystemAlert(alarmId: String) {
    if let s = AlarmStore.shared.alarmKitIds[alarmId], let u = UUID(uuidString: s) { try? manager.stop(id: u) }
    for s in AlarmStore.shared.transientAlarmKitIds { if let u = UUID(uuidString: s) { try? manager.stop(id: u) } }
  }
}

// MARK: - Intents

/// The app target re-exports these intents via its own AppIntentsPackage (added by the config plugin),
/// because App Intents metadata isn't extracted from static-library pods on their own.
@available(iOS 26.0, *)
public struct WalkUpIntentsPackage: AppIntentsPackage {}

/// System Stop button. Re-arms unless the walk was completed or the safety limit was reached.
@available(iOS 26.0, *)
public struct StopAlarmIntent: LiveActivityIntent {
  public static var title: LocalizedStringResource = "Stop alarm"
  public static var isDiscoverable = false
  @Parameter(title: "Alarm ID") public var alarmId: String

  public init() { alarmId = "" }
  public init(alarmId: String) { self.alarmId = alarmId }

  public func perform() async throws -> some IntentResult {
    await IntentHandler.handleStop(alarmId: alarmId)
    return .result()
  }
}

/// "Walk to stop": opens the app and starts the live step-counting session.
@available(iOS 26.0, *)
public struct WalkToStopIntent: LiveActivityIntent {
  public static var title: LocalizedStringResource = "Walk to stop"
  public static var isDiscoverable = false
  public static var openAppWhenRun = true
  @Parameter(title: "Alarm ID") public var alarmId: String

  public init() { alarmId = "" }
  public init(alarmId: String) { self.alarmId = alarmId }

  @MainActor
  public func perform() async throws -> some IntentResult {
    IntentHandler.handleWalk(alarmId: alarmId)
    return .result()
  }
}

@available(iOS 26.0, *)
public enum IntentHandler {
  public static func handleWalk(alarmId: String) {
    let store = AlarmStore.shared
    store.diag("AlarmKit Walk to stop pressed: \(alarmId.prefix(8))")
    let firedAt = store.occurrenceStart(alarmId) ?? Date().timeIntervalSince1970 * 1000
    store.setOccurrenceStart(alarmId, firedAt)
    AlarmKitScheduler.stopSystemAlert(alarmId: alarmId)
    Task { @MainActor in RingController.shared.startFromAlarm(alarmId: alarmId, firedAt: firedAt) }
  }

  public static func handleStop(alarmId: String) async {
    let store = AlarmStore.shared
    store.diag("AlarmKit Stop pressed: \(alarmId.prefix(8))")
    let nowMs = Date().timeIntervalSince1970 * 1000
    // A live session that already ended means the user walked; nothing to do.
    if let s = await MainActor.run(body: { RingController.shared.state }), s.alarmId == alarmId, !s.active { return }
    guard let spec = store.alarm(alarmId) ?? store.session?.spec, let plan = spec.plan else { return }
    let firedAt = store.occurrenceStart(alarmId) ?? nowMs
    store.setOccurrenceStart(alarmId, firedAt)
    let elapsed = nowMs - firedAt
    let safety = store.safety
    if safety.autoStopEnabled && elapsed >= safety.autoStopMs {
      var s = RingState.start(alarmId: alarmId, firedAt: firedAt, stepGoal: spec.stepGoal, dismissMethod: spec.dismissMethod, plan: plan, preview: false)
      s = RingReducer.reduce(s, .tick(elapsedMs: elapsed), plan: plan, safety: safety)
      store.appendWakeLog(AlarmStore.wakeLog(s))
      store.setOccurrenceStart(alarmId, nil)
      return
    }
    // Not walked yet: ring again shortly, one stage louder as time passes.
    let stage = Timeline.stageAt(plan, elapsed + AlarmKitScheduler.rearmDelaySeconds * 1000).id
    await AlarmKitScheduler.scheduleOneShot(spec, at: Date().addingTimeInterval(AlarmKitScheduler.rearmDelaySeconds), stage: stage)
  }
}
#endif
