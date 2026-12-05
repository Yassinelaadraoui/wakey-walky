import Foundation

/// Port of src/domain/steps/stepFilter.ts. See that file for the rationale.
public struct StepFilterConfig: Equatable {
  public var windowMs: Double = 2_000
  public var maxCadence: Double = 4
  public var sustainMs: Double = 3_000
  public var shakeMinVariance: Double = 8
  public var shakeMinFrequencyHz: Double = 3.5
  public var minAccelSamples: Int = 20
  public init() {}

  public static func from(_ o: [String: Any]?) -> StepFilterConfig {
    var c = StepFilterConfig()
    guard let o else { return c }
    if o["windowMs"] != nil { c.windowMs = num(o["windowMs"]) }
    if o["maxCadence"] != nil { c.maxCadence = num(o["maxCadence"]) }
    if o["sustainMs"] != nil { c.sustainMs = num(o["sustainMs"]) }
    if o["shakeMinVariance"] != nil { c.shakeMinVariance = num(o["shakeMinVariance"]) }
    if o["shakeMinFrequencyHz"] != nil { c.shakeMinFrequencyHz = num(o["shakeMinFrequencyHz"]) }
    if o["minAccelSamples"] != nil { c.minAccelSamples = Int(num(o["minAccelSamples"])) }
    return c
  }
}

public struct StepCounts: Equatable { public var accepted: Int; public var rejected: Int }

public final class StepFilter {
  private let cfg: StepFilterConfig
  private var last: Int?
  private var increments: [(t: Double, n: Int)] = []
  private var accel: [(t: Double, mag: Double)] = []
  private var overCadenceSince: Double?
  private var counts = StepCounts(accepted: 0, rejected: 0)
  private var lastStepAt: Double?

  public init(_ cfg: StepFilterConfig = StepFilterConfig()) { self.cfg = cfg }

  public var lastCumulative: Int? { last }

  public func start(baseline: Int) {
    last = baseline; increments = []; accel = []; overCadenceSince = nil; lastStepAt = nil
    counts = StepCounts(accepted: 0, rejected: 0)
  }

  public func restore(lastCumulative: Int, counts c: StepCounts) {
    start(baseline: lastCumulative)
    counts = c
  }

  public func onAccel(tMs: Double, x: Double, y: Double, z: Double) {
    accel.append((tMs, (x * x + y * y + z * z).squareRoot()))
    let cutoff = tMs - cfg.windowMs
    while let f = accel.first, f.t < cutoff { accel.removeFirst() }
  }

  @discardableResult
  public func onSteps(tMs: Double, cumulative: Int) -> StepCounts {
    let prev = last ?? cumulative
    // Counter reset: treat the new value as fresh steps from 0.
    let delta = cumulative < prev ? cumulative : cumulative - prev
    last = cumulative
    guard delta > 0 else { return counts }

    increments.append((tMs, delta))
    let cutoff = tMs - cfg.windowMs
    while let f = increments.first, f.t < cutoff { increments.removeFirst() }
    let cadence = Double(increments.reduce(0) { $0 + $1.n }) / (cfg.windowMs / 1000)

    if cadence > cfg.maxCadence {
      if overCadenceSince == nil { overCadenceSince = tMs }
    } else {
      overCadenceSince = nil
    }
    let suspect = overCadenceSince.map { tMs - $0 >= cfg.sustainMs } ?? false
    if suspect && looksLikeShaking() {
      counts.rejected += delta
    } else {
      counts.accepted += delta
      lastStepAt = tMs
    }
    return counts
  }

  public func isWalking(nowMs: Double) -> Bool { lastStepAt.map { nowMs - $0 <= 3_000 } ?? false }

  public var snapshot: StepCounts { counts }

  private func looksLikeShaking() -> Bool {
    guard accel.count >= cfg.minAccelSamples else { return false }
    let mean = accel.reduce(0) { $0 + $1.mag } / Double(accel.count)
    let variance = accel.reduce(0) { $0 + ($1.mag - mean) * ($1.mag - mean) } / Double(accel.count)
    guard variance >= cfg.shakeMinVariance else { return false }
    var crossings = 0
    for i in 1..<accel.count {
      let a = accel[i - 1].mag - mean, b = accel[i].mag - mean
      if (a < 0 && b >= 0) || (a >= 0 && b < 0) { crossings += 1 }
    }
    let duration = (accel[accel.count - 1].t - accel[0].t) / 1000
    guard duration > 0 else { return false }
    return Double(crossings) / 2 / duration >= cfg.shakeMinFrequencyHz
  }
}
