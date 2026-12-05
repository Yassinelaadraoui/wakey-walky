/**
 * mulberry32: tiny, fast, seedable 32-bit PRNG. Chosen because it is trivial to
 * port bit-for-bit to Kotlin and Swift, so native audio schedulers can be
 * verified against JS-generated test vectors.
 */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** FNV-1a 32-bit hash, used to derive independent sub-seeds from strings. */
export function fnv1a(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

export function deriveSeed(seed: number, key: string): number {
  return (seed ^ fnv1a(key)) >>> 0;
}

export function uniform(rng: () => number, [min, max]: readonly [number, number]): number {
  return min + (max - min) * rng();
}

export function round(value: number, decimals: number): number {
  const f = 10 ** decimals;
  return Math.round(value * f) / f;
}
