import Foundation

/// One alarm as JS sent it (NativeAlarmSpec in src/platform/types.ts).
public struct AlarmSpec {
  public let id: String
  public let hour: Int
  public let minute: Int
  public let days: [Int]
  public let label: String
  public let stepGoal: Int
  public let dismissMethod: String
  public let planDict: [String: Any]

  public var plan: EscalationPlan? { try? EscalationPlan.from(planDict) }

  public init?(_ o: [String: Any]) {
    guard let id = o["id"] as? String, let plan = o["plan"] as? [String: Any] else { return nil }
    self.id = id
    hour = Int(num(o["hour"])); minute = Int(num(o["minute"]))
    days = (o["days"] as? [Any] ?? []).map { Int(num($0)) }
    label = o["label"] as? String ?? ""
    stepGoal = Int(num(o["stepGoal"]))
    dismissMethod = o["dismissMethod"] as? String ?? "steps"
    planDict = plan
  }

  public var dict: [String: Any] {
    ["id": id, "hour": hour, "minute": minute, "days": days, "label": label, "stepGoal": stepGoal, "dismissMethod": dismissMethod, "plan": planDict]
  }
}

/**
 * Native mirror of alarms, ring config, AlarmKit ID mapping, the live session
 * (for resume after the app is killed) and wake logs not yet imported by JS.
 */
public final class AlarmStore {
  public static let shared = AlarmStore()
  private let defaults = UserDefaults.standard
  private let queue = DispatchQueue(label: "walkup.store")

  private func json(_ key: String) -> Any? {
    guard let data = defaults.data(forKey: key) else { return nil }
    return try? JSONSerialization.jsonObject(with: data)
  }

  private func setJson(_ key: String, _ value: Any?) {
    queue.sync {
      if let value, let data = try? JSONSerialization.data(withJSONObject: value) { defaults.set(data, forKey: key) }
      else { defaults.removeObject(forKey: key) }
    }
  }

  // Alarms & config
  public var alarms: [AlarmSpec] {
    get { (json("wu.alarms") as? [[String: Any]] ?? []).compactMap(AlarmSpec.init) }
    set { setJson("wu.alarms", newValue.map(\.dict)) }
  }

  public func alarm(_ id: String) -> AlarmSpec? { alarms.first { $0.id == id } ?? testAlarm.flatMap { $0.id == id ? $0 : nil } }

  /// One-shot "test alarm" from Settings, kept apart from the synced list.
  public var testAlarm: AlarmSpec? {
    get { (json("wu.testAlarm") as? [String: Any]).flatMap(AlarmSpec.init) }
    set { setJson("wu.testAlarm", newValue?.dict) }
  }

  // Diagnostics log (last 300 lines), shown in Settings > Diagnostics.
  public func diag(_ msg: String) {
    let f = DateFormatter(); f.dateFormat = "yyyy-MM-dd HH:mm:ss"; f.locale = Locale(identifier: "en_US_POSIX")
    var lines = defaults.stringArray(forKey: "wu.diag") ?? []
    lines.append("\(f.string(from: Date())) \(msg)")
    defaults.set(Array(lines.suffix(300)), forKey: "wu.diag")
    NSLog("[WalkUp] %@", msg)
  }
  public var diagText: String { (defaults.stringArray(forKey: "wu.diag") ?? []).joined(separator: "\n") }
  public func clearDiag() { defaults.removeObject(forKey: "wu.diag") }

  public var config: [String: Any] {
    get { json("wu.config") as? [String: Any] ?? [:] }
    set { setJson("wu.config", newValue) }
  }

  public var safety: SafetyConfig { SafetyConfig.from(config["safety"] as? [String: Any]) }
  public var stepFilterConfig: StepFilterConfig { StepFilterConfig.from(config["stepFilter"] as? [String: Any]) }

  // AlarmKit: our alarm id -> stable UUID (repeating alarms keep one UUID for all occurrences)
  public func alarmKitId(for alarmId: String) -> UUID {
    var map = json("wu.akids") as? [String: String] ?? [:]
    if let s = map[alarmId], let id = UUID(uuidString: s) { return id }
    let id = UUID()
    map[alarmId] = id.uuidString
    setJson("wu.akids", map)
    return id
  }

  public var alarmKitIds: [String: String] {
    get { json("wu.akids") as? [String: String] ?? [:] }
    set { setJson("wu.akids", newValue) }
  }

  /// Set when keep-open mode cancelled a backup alarm; cleared by the next full resync.
  public var needsResync: Bool {
    get { defaults.bool(forKey: "wu.needsResync") }
    set { defaults.set(newValue, forKey: "wu.needsResync") }
  }

  /// Extra one-shot AlarmKit alarms (re-arms and watchdogs), so sync can clean them up.
  public var transientAlarmKitIds: [String] {
    get { json("wu.aktransient") as? [String] ?? [] }
    set { setJson("wu.aktransient", newValue) }
  }

  /// When the current occurrence of an alarm first fired (set by the first intent / notification).
  public func occurrenceStart(_ alarmId: String) -> Double? {
    (json("wu.occ") as? [String: Double])?[alarmId]
  }

  public func setOccurrenceStart(_ alarmId: String, _ ms: Double?) {
    var m = json("wu.occ") as? [String: Double] ?? [:]
    m[alarmId] = ms
    setJson("wu.occ", m)
  }

  // Live session
  public struct PersistedSession {
    public let spec: AlarmSpec
    public let state: RingState
    public let planDict: [String: Any]
    public let lastCumulative: Int?
  }

  public var session: PersistedSession? {
    get {
      guard let o = json("wu.session") as? [String: Any],
            let spec = (o["spec"] as? [String: Any]).flatMap(AlarmSpec.init),
            let state = (o["state"] as? [String: Any]).flatMap(RingState.from),
            let plan = o["plan"] as? [String: Any] else { return nil }
      return PersistedSession(spec: spec, state: state, planDict: plan, lastCumulative: (o["lastCumulative"] as? NSNumber)?.intValue)
    }
    set {
      guard let s = newValue else { return setJson("wu.session", nil) }
      setJson("wu.session", ["spec": s.spec.dict, "state": s.state.toDict(gain: 0), "plan": s.planDict, "lastCumulative": s.lastCumulative.map { $0 as Any } ?? NSNull()])
    }
  }

  // Wake logs
  public func appendWakeLog(_ log: [String: Any]) {
    var logs = json("wu.logs") as? [[String: Any]] ?? []
    logs.append(log)
    setJson("wu.logs", logs)
  }

  public func consumeWakeLogs() -> [[String: Any]] {
    let logs = json("wu.logs") as? [[String: Any]] ?? []
    setJson("wu.logs", [])
    return logs
  }

  public static func wakeLog(_ s: RingState) -> [String: Any] {
    [
      "id": "\(s.alarmId)-\(Int64(s.firedAt))", "alarmId": s.alarmId, "firedAt": s.firedAt,
      "dismissedAt": s.endedAt ?? Date().timeIntervalSince1970 * 1000, "stepsTaken": s.steps,
      "rejectedSteps": s.rejectedSteps, "stageReached": s.stageReached, "outcome": s.outcome ?? "auto_stop",
    ]
  }
}
