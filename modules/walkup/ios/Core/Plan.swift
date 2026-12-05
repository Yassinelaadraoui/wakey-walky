import Foundation

/// Mirror of src/domain/escalation/types.ts, decoded from the JSON-like dictionaries JS sends.
public struct Bed: Equatable { public let sample: String; public let gain: Double; public let pan: Double }

public struct EventSpec: Equatable {
  public let samples: [String]
  public let ratePerMin: Double
  public let pan: (Double, Double)
  public let pitch: (Double, Double)
  public let gain: (Double, Double)
  public let minGapMs: Double
  public let sequence: String?
  public let near: Bool

  public static func == (l: EventSpec, r: EventSpec) -> Bool {
    l.samples == r.samples && l.ratePerMin == r.ratePerMin && l.pan == r.pan && l.pitch == r.pitch
      && l.gain == r.gain && l.minGapMs == r.minGapMs && l.sequence == r.sequence && l.near == r.near
  }
}

public struct HapticPattern: Equatable {
  public let onMs: Double, offMs: Double, pulses: Int, intensity: Double, jitterMs: Double
}

public struct StageGain: Equatable { public let from: Double, to: Double, curve: String, rampMs: Double? }

public struct Stage: Equatable {
  public let id: String
  public let startMs: Double
  public let durationMs: Double?
  public let gain: StageGain
  public let beds: [Bed]
  public let events: [EventSpec]
  public let haptics: HapticPattern
  public let flash: Bool
}

public struct EscalationPlan: Equatable {
  public var seed: UInt32
  public let masterCap: Double
  public let fadeInMs: Double
  public let duckWhileWalking: Bool
  public let stages: [Stage]

  public init(seed: UInt32, masterCap: Double, fadeInMs: Double, duckWhileWalking: Bool, stages: [Stage]) {
    self.seed = seed; self.masterCap = masterCap; self.fadeInMs = fadeInMs
    self.duckWhileWalking = duckWhileWalking; self.stages = stages
  }

  public enum DecodeError: Error { case missing(String) }

  /// Decodes from a [String: Any] (bridge) or JSONSerialization output.
  public static func from(_ o: [String: Any]) throws -> EscalationPlan {
    guard let stagesRaw = o["stages"] as? [[String: Any]] else { throw DecodeError.missing("stages") }
    return EscalationPlan(
      seed: UInt32(truncatingIfNeeded: Int64(num(o["seed"]))),
      masterCap: num(o["masterCap"]),
      fadeInMs: num(o["fadeInMs"]),
      duckWhileWalking: (o["duckWhileWalking"] as? Bool) ?? false,
      stages: try stagesRaw.map(stage)
    )
  }

  private static func stage(_ s: [String: Any]) throws -> Stage {
    guard let id = s["id"] as? String, let g = s["gain"] as? [String: Any], let h = s["haptics"] as? [String: Any] else {
      throw DecodeError.missing("stage")
    }
    let beds = (s["beds"] as? [[String: Any]] ?? []).map { Bed(sample: $0["sample"] as? String ?? "", gain: num($0["gain"]), pan: num($0["pan"])) }
    let events = (s["events"] as? [[String: Any]] ?? []).map { e in
      EventSpec(
        samples: e["samples"] as? [String] ?? [],
        ratePerMin: num(e["ratePerMin"]),
        pan: pair(e["pan"]), pitch: pair(e["pitch"]), gain: pair(e["gain"]),
        minGapMs: num(e["minGapMs"]),
        sequence: e["sequence"] as? String,
        near: (e["near"] as? Bool) ?? false
      )
    }
    return Stage(
      id: id,
      startMs: num(s["startMs"]),
      durationMs: (s["durationMs"] is NSNull || s["durationMs"] == nil) ? nil : num(s["durationMs"]),
      gain: StageGain(from: num(g["from"]), to: num(g["to"]), curve: g["curve"] as? String ?? "linear", rampMs: g["rampMs"].map { num($0) }),
      beds: beds, events: events,
      haptics: HapticPattern(onMs: num(h["onMs"]), offMs: num(h["offMs"]), pulses: Int(num(h["pulses"])), intensity: num(h["intensity"]), jitterMs: num(h["jitterMs"])),
      flash: (s["flash"] as? Bool) ?? false
    )
  }
}

func num(_ v: Any?) -> Double {
  switch v {
  case let d as Double: return d
  case let i as Int: return Double(i)
  case let n as NSNumber: return n.doubleValue
  default: return 0
  }
}

func pair(_ v: Any?) -> (Double, Double) {
  let a = (v as? [Any]) ?? []
  return (a.count > 0 ? num(a[0]) : 0, a.count > 1 ? num(a[1]) : 0)
}
