/**
 * Tiny deterministic DSP kit for the Walk-Up sound generator. Mono Float32 buffers,
 * no dependencies. Everything is seeded so a re-run produces byte-identical files.
 */
export const SR = 48000;
export const TAU = Math.PI * 2;

export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const buf = (seconds, sr = SR) => new Float32Array(Math.round(seconds * sr));
export const len = (seconds, sr = SR) => Math.round(seconds * sr);
export const midi = (n) => 440 * Math.pow(2, (n - 69) / 12);
export const db = (d) => Math.pow(10, d / 20);
export const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
export const lerp = (a, b, t) => a + (b - a) * t;

/** Adds src * gain into dst at sample offset; wrap=true writes circularly (seamless loops). */
export function mixInto(dst, src, offset = 0, gain = 1, wrap = false) {
  const n = dst.length;
  for (let i = 0; i < src.length; i++) {
    let j = offset + i;
    if (wrap) j = ((j % n) + n) % n;
    else if (j < 0 || j >= n) continue;
    dst[j] += src[i] * gain;
  }
  return dst;
}

export function scale(x, g) { for (let i = 0; i < x.length; i++) x[i] *= g; return x; }

/** Phase-accumulating oscillator. freq(t) and amp(t) are functions of time in seconds. */
export function osc(seconds, freq, { shape = 'sine', amp = () => 1, harmonics = 0, phase = 0 } = {}) {
  const out = buf(seconds);
  let ph = phase;
  for (let i = 0; i < out.length; i++) {
    const t = i / SR;
    const f = typeof freq === 'function' ? freq(t) : freq;
    ph += f / SR;
    ph -= Math.floor(ph);
    out[i] = wave(shape, ph, f, harmonics) * amp(t);
  }
  return out;
}

/** Band-limited waveforms by additive synthesis (harmonics capped below Nyquist). */
function wave(shape, ph, f, maxH) {
  if (shape === 'sine') return Math.sin(TAU * ph);
  const limit = Math.max(1, Math.floor((SR / 2.2) / Math.max(f, 1)));
  const H = maxH > 0 ? Math.min(maxH, limit) : Math.min(limit, 40);
  let s = 0;
  if (shape === 'square') {
    for (let h = 1; h <= H; h += 2) s += Math.sin(TAU * ph * h) / h;
    return s * (4 / Math.PI);
  }
  if (shape === 'saw') {
    for (let h = 1; h <= H; h++) s += Math.sin(TAU * ph * h) / h;
    return s * (2 / Math.PI);
  }
  if (shape === 'triangle') {
    for (let h = 1, k = 0; h <= H; h += 2, k++) s += ((k % 2 ? -1 : 1) * Math.sin(TAU * ph * h)) / (h * h);
    return s * (8 / (Math.PI * Math.PI));
  }
  throw new Error(`unknown shape ${shape}`);
}

export function noise(seconds, rnd, color = 'white') {
  const out = buf(seconds);
  let b0 = 0, b1 = 0, b2 = 0, brown = 0;
  for (let i = 0; i < out.length; i++) {
    const w = rnd() * 2 - 1;
    if (color === 'white') out[i] = w;
    else if (color === 'pink') {
      b0 = 0.99765 * b0 + w * 0.099046;
      b1 = 0.963 * b1 + w * 0.2965164;
      b2 = 0.57 * b2 + w * 1.0526913;
      out[i] = (b0 + b1 + b2 + w * 0.1848) * 0.22;
    } else {
      brown = (brown + 0.02 * w) / 1.02;
      out[i] = brown * 3.5;
    }
  }
  return out;
}

/** RBJ biquad. type: lowpass | highpass | bandpass | peak. freq may be a function of time. */
export function biquad(x, type, freq, q = 0.707, gainDb = 0) {
  const out = new Float32Array(x.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  let b0, b1, b2, a1, a2, lastF = -1;
  for (let i = 0; i < x.length; i++) {
    const f = clamp(typeof freq === 'function' ? freq(i / SR) : freq, 10, SR * 0.45);
    if (f !== lastF) {
      lastF = f;
      const w = (TAU * f) / SR, cs = Math.cos(w), al = Math.sin(w) / (2 * q);
      const A = Math.pow(10, gainDb / 40);
      let a0;
      if (type === 'lowpass') { b0 = (1 - cs) / 2; b1 = 1 - cs; b2 = b0; a0 = 1 + al; a1 = -2 * cs; a2 = 1 - al; }
      else if (type === 'highpass') { b0 = (1 + cs) / 2; b1 = -(1 + cs); b2 = b0; a0 = 1 + al; a1 = -2 * cs; a2 = 1 - al; }
      else if (type === 'bandpass') { b0 = al; b1 = 0; b2 = -al; a0 = 1 + al; a1 = -2 * cs; a2 = 1 - al; }
      else { b0 = 1 + al * A; b1 = -2 * cs; b2 = 1 - al * A; a0 = 1 + al / A; a1 = -2 * cs; a2 = 1 - al / A; }
      b0 /= a0; b1 /= a0; b2 /= a0; a1 /= a0; a2 /= a0;
    }
    const y = b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x[i]; y2 = y1; y1 = y;
    out[i] = y;
  }
  return out;
}

/** Multiplies by an envelope function of time (seconds). */
export function env(x, fn) { for (let i = 0; i < x.length; i++) x[i] *= fn(i / SR); return x; }

/** Attack / exponential decay envelope. */
export const adExp = (attack, decay) => (t) => (t < attack ? t / attack : Math.exp(-(t - attack) / decay));

/** Linear attack, hold, linear release. */
export const ahr = (attack, hold, release) => (t) =>
  t < attack ? t / attack : t < attack + hold ? 1 : Math.max(0, 1 - (t - attack - hold) / release);

export function drive(x, amount) {
  const k = Math.tanh(amount);
  for (let i = 0; i < x.length; i++) x[i] = Math.tanh(x[i] * amount) / k;
  return x;
}

/** Freeverb-style comb/allpass reverb, returns wet + dry. */
export function reverb(x, { wet = 0.25, size = 0.82, damp = 0.3, tail = 1.5 } = {}) {
  const n = x.length + len(tail);
  const out = new Float32Array(n);
  const combs = [1557, 1617, 1491, 1422, 1277, 1356, 1188, 1116].map((d) => Math.round((d * SR) / 44100));
  const aps = [556, 441, 341, 225].map((d) => Math.round((d * SR) / 44100));
  const wetBuf = new Float32Array(n);
  for (const d of combs) {
    const line = new Float32Array(d);
    let idx = 0, store = 0;
    for (let i = 0; i < n; i++) {
      const input = i < x.length ? x[i] : 0;
      const y = line[idx];
      store = y * (1 - damp) + store * damp;
      line[idx] = input + store * size;
      idx = (idx + 1) % d;
      wetBuf[i] += y / combs.length;
    }
  }
  let sig = wetBuf;
  for (const d of aps) {
    const line = new Float32Array(d);
    const o = new Float32Array(n);
    let idx = 0;
    for (let i = 0; i < n; i++) {
      const bo = line[idx];
      line[idx] = sig[i] + bo * 0.5;
      o[i] = bo - sig[i];
      idx = (idx + 1) % d;
    }
    sig = o;
  }
  for (let i = 0; i < n; i++) out[i] = (i < x.length ? x[i] : 0) * (1 - wet * 0.5) + sig[i] * wet * 3;
  return out;
}

/**
 * Makes an effect seamless on a loop: processes three copies back to back and keeps the
 * middle one, so filter/reverb state at the loop point matches the start.
 */
export function loopProcess(x, fx) {
  const n = x.length;
  const tri = new Float32Array(n * 3);
  tri.set(x, 0); tri.set(x, n); tri.set(x, 2 * n);
  const y = fx(tri);
  return y.slice(n, 2 * n);
}

export function concat(...parts) {
  const out = new Float32Array(parts.reduce((s, p) => s + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

export function fadeEdges(x, inS = 0.002, outS = 0.01) {
  const a = len(inS), b = len(outS);
  for (let i = 0; i < a && i < x.length; i++) x[i] *= i / a;
  for (let i = 0; i < b && i < x.length; i++) x[x.length - 1 - i] *= i / b;
  return x;
}

/** Trims trailing near-silence (keeps a short fade). */
export function trimTail(x, thresholdDb = -70) {
  const th = db(thresholdDb);
  let end = x.length;
  while (end > 1 && Math.abs(x[end - 1]) < th) end--;
  return fadeEdges(x.slice(0, Math.min(x.length, end + len(0.02))), 0, 0.02);
}

/** Normalizes the peak to `peakDb` dBFS. */
export function normalize(x, peakDb = -1) {
  let peak = 0;
  for (const v of x) peak = Math.max(peak, Math.abs(v));
  if (peak > 0) scale(x, db(peakDb) / peak);
  return x;
}

export function rms(x) {
  let s = 0;
  for (const v of x) s += v * v;
  return Math.sqrt(s / Math.max(1, x.length));
}

/** Linear resampler (used for the 24 kHz iOS notification files). */
export function resample(x, fromSr, toSr) {
  const n = Math.round((x.length * toSr) / fromSr);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const p = (i * fromSr) / toSr, k = Math.floor(p), f = p - k;
    out[i] = (x[k] ?? 0) * (1 - f) + (x[k + 1] ?? x[k] ?? 0) * f;
  }
  return out;
}

/**
 * Look-ahead peak limiter + makeup gain ("loudness maximizer"). Raises perceived
 * loudness by `driveDb` while keeping peaks at `ceilingDb`. Used for war mode.
 */
export function maximize(x, { driveDb = 8, ceilingDb = -1, lookaheadMs = 5, releaseMs = 80 } = {}) {
  const g0 = db(driveDb), ceil = db(ceilingDb);
  const la = Math.max(1, Math.round((lookaheadMs / 1000) * SR));
  const rel = Math.exp(-1 / ((releaseMs / 1000) * SR));
  const n = x.length;
  // Required gain per sample so that the driven signal stays under the ceiling.
  const need = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const a = Math.abs(x[i]) * g0;
    need[i] = a > ceil ? ceil / a : 1;
  }
  // Look-ahead: the gain at i must already satisfy every sample in [i, i + la].
  const ahead = new Float32Array(n);
  const dq = [];
  for (let i = n - 1; i >= 0; i--) {
    while (dq.length && need[dq[dq.length - 1]] >= need[i]) dq.pop();
    dq.push(i);
    while (dq[0] > i + la) dq.shift();
    ahead[i] = need[dq[0]];
  }
  const out = new Float32Array(n);
  let g = 1;
  for (let i = 0; i < n; i++) {
    g = ahead[i] < g ? ahead[i] : ahead[i] + (g - ahead[i]) * rel;
    const y = x[i] * g0 * g;
    out[i] = Math.max(-ceil, Math.min(ceil, y));
  }
  return out;
}
