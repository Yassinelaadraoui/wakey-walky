import Foundation

/// Bit-exact port of src/domain/shared/rng.ts (mulberry32 + FNV-1a). Pure Swift, no UIKit.
public struct Mulberry32 {
  private var a: UInt32

  public init(seed: UInt32) { a = seed }

  public mutating func next() -> Double {
    a = a &+ 0x6d2b_79f5
    var t = a
    t = (t ^ (t >> 15)) &* (t | 1)
    t ^= t &+ ((t ^ (t >> 7)) &* (t | 61))
    return Double(t ^ (t >> 14)) / 4_294_967_296.0
  }

  public mutating func uniform(_ min: Double, _ max: Double) -> Double { min + (max - min) * next() }
}

public enum Rng {
  /// FNV-1a over UTF-16 code units, like JS charCodeAt.
  public static func fnv1a(_ s: String) -> UInt32 {
    var h: UInt32 = 0x811c_9dc5
    for u in s.utf16 {
      h ^= UInt32(u)
      h = h &* 0x0100_0193
    }
    return h
  }

  public static func deriveSeed(_ seed: UInt32, _ key: String) -> UInt32 { seed ^ fnv1a(key) }

  /// JS Math.round semantics (halves round toward +infinity).
  public static func jsRound(_ v: Double) -> Double { (v + 0.5).rounded(.down) }

  public static func round(_ v: Double, _ decimals: Int) -> Double {
    let f = pow(10.0, Double(decimals))
    return jsRound(v * f) / f
  }
}
