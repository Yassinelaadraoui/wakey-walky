import Foundation

/// Ports of src/domain/escalation/timeline.ts and scheduler.ts.
public enum Timeline {
  public static let warDensityRampMs = 120_000.0
  public static let warDensityMaxBoost = 0.5

  public static func stageAt(_ plan: EscalationPlan, _ tMs: Double) -> Stage {
    let t = max(0, tMs)
    for s in plan.stages.reversed() where t >= s.startMs { return s }
    return plan.stages[0]
  }

  public static func rampProgress(_ stage: Stage, _ tMs: Double) -> Double {
    let length = stage.durationMs ?? stage.gain.rampMs ?? 0
    if length <= 0 { return 1 }
    return min(1, max(0, (tMs - stage.startMs) / length))
  }

  public static func gainAt(_ plan: EscalationPlan, _ tMs: Double, walking: Bool = false) -> Double {
    let t = max(0, tMs)
    let stage = stageAt(plan, t)
    let p = rampProgress(stage, t)
    let from = stage.gain.from, to = stage.gain.to
    var g = (stage.gain.curve == "exp" && from > 0 && to > 0) ? from * pow(to / from, p) : from + (to - from) * p
    if plan.fadeInMs > 0 && t < plan.fadeInMs { g *= t / plan.fadeInMs }
    if plan.duckWhileWalking && walking { g *= 0.5 }
    return min(1, max(0, g * plan.masterCap))
  }

  public static func densityMultiplier(_ stage: Stage, _ tMs: Double) -> Double {
    guard stage.id == "war" else { return 1 }
    return 1 + warDensityMaxBoost * min(1, max(0, (tMs - stage.startMs) / warDensityRampMs))
  }
}

public struct ScheduledEvent: Equatable {
  public let atMs: Int64
  public let stage: String
  public let sample: String
  public let pan: Double
  public let pitch: Double
  public let gain: Double
  public let role: String
}

public enum EventScheduler {
  public static let nearHitMaxGapMs: Int64 = 25_000
  public static let bombWhistleMs: Int64 = 2_200

  private static func stageEnd(_ s: Stage, _ until: Double) -> Double {
    s.durationMs.map { min(until, s.startMs + $0) } ?? until
  }

  private static func eventsForSpec(_ plan: EscalationPlan, _ stage: Stage, _ spec: EventSpec, _ index: Int, _ until: Double) -> [ScheduledEvent] {
    var rng = Mulberry32(seed: Rng.deriveSeed(plan.seed, "\(stage.id):\(index)"))
    var out: [ScheduledEvent] = []
    let end = stageEnd(stage, until)
    var t = stage.startMs
    while true {
      let meanMs = 60_000.0 / (spec.ratePerMin * Timeline.densityMultiplier(stage, t))
      let extraMeanMs = max(meanMs - spec.minGapMs, meanMs * 0.25)
      let u = rng.next()
      t += spec.minGapMs - log(1 - u) * extraMeanMs
      if t >= end { break }
      let sample = spec.samples[Int((rng.next() * Double(spec.samples.count)).rounded(.down))]
      let pan = Rng.round(rng.uniform(spec.pan.0, spec.pan.1), 3)
      let pitch = Rng.round(rng.uniform(spec.pitch.0, spec.pitch.1), 2)
      let gain = Rng.round(rng.uniform(spec.gain.0, spec.gain.1), 3)
      let atMs = Int64(Rng.jsRound(t))
      if spec.sequence == "bomb_drop" {
        let gap = Int64(Rng.jsRound(rng.uniform(600, 1_400)))
        out.append(ScheduledEvent(atMs: atMs, stage: stage.id, sample: "war_bomb_whistle", pan: pan, pitch: 0, gain: Rng.round(gain * 0.8, 3), role: "whistle"))
        out.append(ScheduledEvent(atMs: atMs + bombWhistleMs + gap, stage: stage.id, sample: sample, pan: pan, pitch: pitch, gain: gain, role: "boom"))
      } else {
        out.append(ScheduledEvent(atMs: atMs, stage: stage.id, sample: sample, pan: pan, pitch: pitch, gain: gain, role: "oneshot"))
      }
    }
    return out
  }

  private static func isNearHit(_ e: ScheduledEvent, _ plan: EscalationPlan) -> Bool {
    if e.role == "whistle" { return false }
    if e.role == "guaranteed" || e.role == "boom" { return true }
    guard let stage = plan.stages.first(where: { $0.id == e.stage }) else { return false }
    return stage.events.contains { $0.near && $0.samples.contains(e.sample) }
  }

  public static func schedule(_ plan: EscalationPlan, untilMs: Double) -> [ScheduledEvent] {
    var events: [ScheduledEvent] = []
    for stage in plan.stages {
      if stage.startMs >= untilMs { break }
      for (i, spec) in stage.events.enumerated() { events += eventsForSpec(plan, stage, spec, i, untilMs) }
    }
    events = events.filter { Double($0.atMs) < untilMs }

    if let war = plan.stages.first(where: { $0.id == "war" }), war.startMs < untilMs {
      var rng = Mulberry32(seed: Rng.deriveSeed(plan.seed, "war:guaranteed"))
      let nearTimes = events.filter { $0.stage == "war" && isNearHit($0, plan) }.map(\.atMs).sorted()
      var last = Int64(war.startMs)
      var i = 0
      while Double(last + nearHitMaxGapMs) < untilMs {
        while i < nearTimes.count && nearTimes[i] <= last { i += 1 }
        let nextNear: Int64? = i < nearTimes.count ? nearTimes[i] : nil
        if nextNear == nil || nextNear! - last > nearHitMaxGapMs {
          last += nearHitMaxGapMs
          let variant = 1 + Int((rng.next() * 3).rounded(.down))
          events.append(ScheduledEvent(
            atMs: last, stage: "war", sample: "war_explosion_close_\(variant)",
            pan: Rng.round(rng.uniform(-0.8, 0.8), 3), pitch: Rng.round(rng.uniform(-3, 1), 2), gain: 1, role: "guaranteed"))
        } else {
          last = nextNear!
        }
      }
    }
    // Stable sort by (atMs, sample, role), same as JS (code-unit string comparison).
    return events.enumerated().sorted { a, b in
      if a.element.atMs != b.element.atMs { return a.element.atMs < b.element.atMs }
      if a.element.sample != b.element.sample { return Array(a.element.sample.utf16).lexicographicallyPrecedes(Array(b.element.sample.utf16)) }
      if a.element.role != b.element.role { return a.element.role < b.element.role }
      return a.offset < b.offset
    }.map(\.element)
  }
}
