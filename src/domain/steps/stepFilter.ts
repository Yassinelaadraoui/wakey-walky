/**
 * Step counting with basic anti-cheat.
 *
 * Input: cumulative step counts from the OS pedometer (Android TYPE_STEP_COUNTER
 * is cumulative since boot; iOS CMPedometer is cumulative since start) plus raw
 * accelerometer samples.
 *
 * Rule: steps arriving faster than `maxCadence` for longer than `sustainMs` are
 * "suspect". Suspect steps are only rejected when the accelerometer also looks
 * like shaking (high variance at a frequency well above walking). Without
 * accelerometer data we never reject, so a missing sensor can't block the
 * alarm. Every threshold is tunable and the defaults are deliberately lenient.
 */

export interface StepFilterConfig {
  windowMs: number;
  /** Steps per second above which cadence is unrealistic. */
  maxCadence: number;
  /** How long cadence must stay above max before steps become suspect. */
  sustainMs: number;
  /** Minimum accel-magnitude variance ((m/s^2)^2) to call it shaking. */
  shakeMinVariance: number;
  /** Dominant accel frequency (Hz) above which motion looks like shaking. Walking is ~1.4-2.6 Hz. */
  shakeMinFrequencyHz: number;
  /** Minimum accel samples in the window before the accel check is trusted. */
  minAccelSamples: number;
}

export const DEFAULT_STEP_FILTER_CONFIG: StepFilterConfig = {
  windowMs: 2_000,
  maxCadence: 4,
  sustainMs: 3_000,
  shakeMinVariance: 8,
  shakeMinFrequencyHz: 3.5,
  minAccelSamples: 20,
};

export interface StepFilterState {
  accepted: number;
  rejected: number;
}

interface Increment { t: number; n: number }
interface AccelSample { t: number; mag: number }

export class StepFilter {
  private readonly cfg: StepFilterConfig;
  private last: number | null = null;
  private increments: Increment[] = [];
  private accel: AccelSample[] = [];
  private overCadenceSince: number | null = null;
  private state: StepFilterState = { accepted: 0, rejected: 0 };
  private lastStepAt: number | null = null;

  constructor(config: Partial<StepFilterConfig> = {}) {
    this.cfg = { ...DEFAULT_STEP_FILTER_CONFIG, ...config };
  }

  /** Call when the ring session starts, with the pedometer's current cumulative value. */
  start(baselineCumulative: number): void {
    this.last = baselineCumulative;
    this.increments = [];
    this.accel = [];
    this.overCadenceSince = null;
    this.lastStepAt = null;
    this.state = { accepted: 0, rejected: 0 };
  }

  /** Restore after a process restart (native persists accepted/rejected + last cumulative). */
  restore(lastCumulative: number, state: StepFilterState): void {
    this.start(lastCumulative);
    this.state = { ...state };
  }

  onAccel(tMs: number, x: number, y: number, z: number): void {
    this.accel.push({ t: tMs, mag: Math.sqrt(x * x + y * y + z * z) });
    const cutoff = tMs - this.cfg.windowMs;
    while (this.accel.length && this.accel[0].t < cutoff) this.accel.shift();
  }

  onSteps(tMs: number, cumulative: number): StepFilterState {
    if (this.last === null) this.last = cumulative;
    // Counter reset (e.g. Android reboot mid-session): treat the new value as fresh steps from 0.
    let delta = cumulative < this.last ? cumulative : cumulative - this.last;
    this.last = cumulative;
    if (delta <= 0) return this.snapshot();

    this.increments.push({ t: tMs, n: delta });
    const cutoff = tMs - this.cfg.windowMs;
    while (this.increments.length && this.increments[0].t < cutoff) this.increments.shift();

    const stepsInWindow = this.increments.reduce((s, i) => s + i.n, 0);
    const cadence = stepsInWindow / (this.cfg.windowMs / 1000);

    if (cadence > this.cfg.maxCadence) {
      if (this.overCadenceSince === null) this.overCadenceSince = tMs;
    } else {
      this.overCadenceSince = null;
    }

    const suspect = this.overCadenceSince !== null && tMs - this.overCadenceSince >= this.cfg.sustainMs;
    if (suspect && this.accelLooksLikeShaking()) {
      this.state.rejected += delta;
    } else {
      this.state.accepted += delta;
      this.lastStepAt = tMs;
    }
    delta = 0;
    return this.snapshot();
  }

  /** True if an accepted step arrived in the last 3 s (drives the optional walking duck). */
  isWalking(nowMs: number): boolean {
    return this.lastStepAt !== null && nowMs - this.lastStepAt <= 3_000;
  }

  snapshot(): StepFilterState {
    return { ...this.state };
  }

  private accelLooksLikeShaking(): boolean {
    return classifyShake(this.accel, this.cfg);
  }
}

/** Exposed for testing: does this accel window look like shaking? */
export function classifyShake(samples: AccelSample[], cfg: StepFilterConfig = DEFAULT_STEP_FILTER_CONFIG): boolean {
  if (samples.length < cfg.minAccelSamples) return false;
  const mean = samples.reduce((s, a) => s + a.mag, 0) / samples.length;
  const variance = samples.reduce((s, a) => s + (a.mag - mean) ** 2, 0) / samples.length;
  if (variance < cfg.shakeMinVariance) return false;
  let crossings = 0;
  for (let i = 1; i < samples.length; i++) {
    const a = samples[i - 1].mag - mean;
    const b = samples[i].mag - mean;
    if ((a < 0 && b >= 0) || (a >= 0 && b < 0)) crossings++;
  }
  const durationS = (samples[samples.length - 1].t - samples[0].t) / 1000;
  if (durationS <= 0) return false;
  const frequencyHz = crossings / 2 / durationS;
  return frequencyHz >= cfg.shakeMinFrequencyHz;
}

export function progress(accepted: number, goal: number): number {
  return goal <= 0 ? 1 : Math.min(1, accepted / goal);
}

export function isGoalReached(accepted: number, goal: number): boolean {
  return accepted >= goal;
}
