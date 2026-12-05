package com.walkup.core

/**
 * Bit-exact ports of src/domain/shared/rng.ts. Verified against test-vectors/rng.json.
 * Pure Kotlin: no Android imports anywhere in com.walkup.core.
 */
class Mulberry32(seed: Int) {
  private var a: Int = seed

  fun next(): Double {
    a += 0x6d2b79f5
    var t = a
    t = (t xor (t ushr 15)) * (t or 1)
    t = t xor (t + (t xor (t ushr 7)) * (t or 61))
    return ((t xor (t ushr 14)).toLong() and 0xffffffffL).toDouble() / 4294967296.0
  }

  fun uniform(min: Double, max: Double): Double = min + (max - min) * next()
}

object Rng {
  fun fnv1a(input: String): Int {
    var h = 0x811c9dc5.toInt()
    for (c in input) {
      h = h xor c.code
      h *= 0x01000193
    }
    return h
  }

  fun deriveSeed(seed: Int, key: String): Int = seed xor fnv1a(key)

  /** JS Math.round semantics (half rounds towards +infinity). */
  fun jsRound(v: Double): Double = Math.floor(v + 0.5)

  fun round(v: Double, decimals: Int): Double {
    val f = Math.pow(10.0, decimals.toDouble())
    return jsRound(v * f) / f
  }
}
