import Foundation

/// Port of src/domain/ring/session.ts and the safety constants it uses.
public struct SafetyConfig: Equatable {
  public var autoStopEnabled = true
  public var autoStopMinutes = 15
  public var emergencyStopEnabled = true
  public var photosensitivityMode = false
  public init() {}

  public static func from(_ o: [String: Any]?) -> SafetyConfig {
    var c = SafetyConfig()
    guard let o else { return c }
    c.autoStopEnabled = (o["autoStopEnabled"] as? Bool) ?? true
    c.autoStopMinutes = o["autoStopMinutes"] == nil ? 15 : Int(num(o["autoStopMinutes"]))
    c.emergencyStopEnabled = (o["emergencyStopEnabled"] as? Bool) ?? true
    c.photosensitivityMode = (o["photosensitivityMode"] as? Bool) ?? false
    return c
  }

  public var autoStopMs: Double { Double(min(30, max(5, autoStopMinutes))) * 60_000 }
}

public enum Safety {
  public static let emergencyAvailableAfterMs = 10.0 * 60_000
  public static let emergencyHoldMs = 10_000.0
  public static let previewMaxMs = 10_000.0
}

private let stageRank = ["gentle": 0, "annoyed": 1, "alarmed": 2, "war": 3]

public struct RingState: Equatable {
  public var alarmId: String
  public var preview: Bool
  public var status: String // ringing | interrupted | victory | stopped
  public var dismissMethod: String
  public var firedAt: Double // epoch ms
  public var elapsedMs: Double
  public var stepGoal: Int
  public var steps: Int
  public var rejectedSteps: Int
  public var stage: String
  public var stageReached: String
  public var mathSolved: Int
  public var emergencyAvailable: Bool
  public var outcome: String?
  public var stopReason: String?
  public var endedAt: Double?

  public var active: Bool { status == "ringing" || status == "interrupted" }
  public var audible: Bool { status == "ringing" }

  public static func start(alarmId: String, firedAt: Double, stepGoal: Int, dismissMethod: String, plan: EscalationPlan, preview: Bool) -> RingState {
    let s = Timeline.stageAt(plan, 0).id
    return RingState(alarmId: alarmId, preview: preview, status: "ringing", dismissMethod: dismissMethod, firedAt: firedAt,
                     elapsedMs: 0, stepGoal: stepGoal, steps: 0, rejectedSteps: 0, stage: s, stageReached: s,
                     mathSolved: 0, emergencyAvailable: false, outcome: nil, stopReason: nil, endedAt: nil)
  }

  public func toDict(gain: Double) -> [String: Any] {
    [
      "alarmId": alarmId, "preview": preview, "status": status, "dismissMethod": dismissMethod, "firedAt": firedAt,
      "elapsedMs": elapsedMs, "stepGoal": stepGoal, "steps": steps, "rejectedSteps": rejectedSteps, "stage": stage,
      "stageReached": stageReached, "mathSolved": mathSolved, "emergencyAvailable": emergencyAvailable,
      "outcome": outcome ?? NSNull(), "stopReason": stopReason ?? NSNull(), "endedAt": endedAt ?? NSNull(), "gain": gain,
    ]
  }

  public static func from(_ o: [String: Any]) -> RingState? {
    guard let id = o["alarmId"] as? String, let status = o["status"] as? String else { return nil }
    return RingState(
      alarmId: id, preview: (o["preview"] as? Bool) ?? false, status: status,
      dismissMethod: o["dismissMethod"] as? String ?? "steps", firedAt: num(o["firedAt"]), elapsedMs: num(o["elapsedMs"]),
      stepGoal: Int(num(o["stepGoal"])), steps: Int(num(o["steps"])), rejectedSteps: Int(num(o["rejectedSteps"])),
      stage: o["stage"] as? String ?? "gentle", stageReached: o["stageReached"] as? String ?? "gentle",
      mathSolved: Int(num(o["mathSolved"])), emergencyAvailable: (o["emergencyAvailable"] as? Bool) ?? false,
      outcome: o["outcome"] as? String, stopReason: o["stopReason"] as? String,
      endedAt: (o["endedAt"] is NSNull || o["endedAt"] == nil) ? nil : num(o["endedAt"])
    )
  }
}

public enum RingEvent {
  case tick(elapsedMs: Double)
  case steps(accepted: Int, rejected: Int)
  case mathSolved(required: Int)
  case emergencyHold(heldMs: Double)
  case interruption(active: Bool)
  case previewDismiss
}

public enum RingReducer {
  public static func reduce(_ s: RingState, _ e: RingEvent, plan: EscalationPlan, safety: SafetyConfig) -> RingState {
    guard s.active else { return s }
    var n = s
    switch e {
    case let .tick(elapsed):
      n.elapsedMs = max(s.elapsedMs, elapsed)
      n.stage = Timeline.stageAt(plan, n.elapsedMs).id
      if stageRank[n.stage, default: 0] > stageRank[s.stageReached, default: 0] { n.stageReached = n.stage }
      n.emergencyAvailable = !s.preview && safety.emergencyStopEnabled && n.elapsedMs >= Safety.emergencyAvailableAfterMs
      if s.preview && n.elapsedMs >= Safety.previewMaxMs { return stop(n, "preview") }
      if !s.preview && safety.autoStopEnabled && n.elapsedMs >= safety.autoStopMs { return stop(n, "auto_stop") }
      return n
    case let .steps(accepted, rejected):
      n.steps = max(s.steps, accepted)
      n.rejectedSteps = max(s.rejectedSteps, rejected)
      return (s.dismissMethod == "steps" && n.steps >= s.stepGoal) ? win(n, "goal") : n
    case let .mathSolved(required):
      guard s.dismissMethod == "math" else { return s }
      n.mathSolved += 1
      return n.mathSolved >= required ? win(n, "math") : n
    case let .emergencyHold(heldMs):
      return (s.emergencyAvailable && heldMs >= Safety.emergencyHoldMs) ? stop(s, "emergency_stop") : s
    case let .interruption(active):
      n.status = active ? "interrupted" : "ringing"
      return n
    case .previewDismiss:
      return s.preview ? stop(s, "preview") : s
    }
  }

  private static func win(_ s: RingState, _ outcome: String) -> RingState {
    var n = s
    n.status = "victory"; n.outcome = s.preview ? nil : outcome; n.endedAt = s.firedAt + s.elapsedMs
    return n
  }

  private static func stop(_ s: RingState, _ reason: String) -> RingState {
    var n = s
    n.status = "stopped"; n.stopReason = reason; n.outcome = reason == "preview" ? nil : reason; n.endedAt = s.firedAt + s.elapsedMs
    return n
  }
}
