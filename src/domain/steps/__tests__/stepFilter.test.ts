import { classifyShake, isGoalReached, progress, StepFilter } from '../stepFilter';

/** Feed a stream of steps at a fixed cadence (steps/s) for `durationMs`. */
function walk(filter: StepFilter, opts: { from: number; startCumulative: number; cadence: number; durationMs: number; accel?: 'walk' | 'shake' | 'none'; batchMs?: number }) {
  const { from, cadence, durationMs, accel = 'walk', batchMs = 200 } = opts;
  let cumulative = opts.startCumulative;
  let exact = cumulative;
  for (let t = from; t <= from + durationMs; t += 20) {
    if (accel !== 'none') {
      const f = accel === 'walk' ? 1.9 : 7; // Hz
      const amp = accel === 'walk' ? 3 : 9; // m/s^2
      filter.onAccel(t, 0, 0, 9.81 + amp * Math.sin(2 * Math.PI * f * (t / 1000)));
    }
    if ((t - from) % batchMs === 0 && t > from) {
      exact += (cadence * batchMs) / 1000;
      const next = Math.floor(exact);
      if (next > cumulative) {
        cumulative = next;
        filter.onSteps(t, cumulative);
      }
    }
  }
  return cumulative;
}

describe('StepFilter', () => {
  it('counts steps relative to the baseline captured at ring start', () => {
    const f = new StepFilter();
    f.start(10_000); // Android TYPE_STEP_COUNTER: cumulative since boot
    f.onSteps(1000, 10_003);
    f.onSteps(2000, 10_007);
    expect(f.snapshot()).toEqual({ accepted: 7, rejected: 0 });
  });

  it('ignores repeated or lower-than-last readings that are not resets', () => {
    const f = new StepFilter();
    f.start(100);
    f.onSteps(1000, 105);
    f.onSteps(1100, 105);
    expect(f.snapshot().accepted).toBe(5);
  });

  it('treats a counter reset (reboot mid-session) as fresh steps', () => {
    const f = new StepFilter();
    f.start(5_000);
    f.onSteps(1_000, 5_010);
    f.onSteps(60_000, 4); // counter restarted from 0 after reboot
    f.onSteps(61_000, 9);
    expect(f.snapshot().accepted).toBe(19);
  });

  it('accepts normal walking (~2 steps/s)', () => {
    const f = new StepFilter();
    f.start(0);
    walk(f, { from: 0, startCumulative: 0, cadence: 2, durationMs: 30_000 });
    expect(f.snapshot().rejected).toBe(0);
    expect(f.snapshot().accepted).toBeGreaterThanOrEqual(59);
  });

  it('accepts brisk walking and running (up to ~3.5 steps/s)', () => {
    const f = new StepFilter();
    f.start(0);
    walk(f, { from: 0, startCumulative: 0, cadence: 3.5, durationMs: 20_000 });
    expect(f.snapshot().rejected).toBe(0);
  });

  it('accepts a short burst above max cadence (e.g. Android batching steps)', () => {
    const f = new StepFilter();
    f.start(0);
    f.onSteps(5_000, 15); // 15 steps delivered at once after a batch delay
    f.onSteps(5_500, 17);
    expect(f.snapshot()).toEqual({ accepted: 17, rejected: 0 });
  });

  it('rejects sustained unrealistic cadence when the accelerometer looks like shaking', () => {
    const f = new StepFilter();
    f.start(0);
    walk(f, { from: 0, startCumulative: 0, cadence: 7, durationMs: 15_000, accel: 'shake' });
    const s = f.snapshot();
    expect(s.rejected).toBeGreaterThan(s.accepted * 2);
  });

  it('does NOT reject high cadence when the accelerometer looks like walking', () => {
    const f = new StepFilter();
    f.start(0);
    walk(f, { from: 0, startCumulative: 0, cadence: 5, durationMs: 15_000, accel: 'walk' });
    expect(f.snapshot().rejected).toBe(0);
  });

  it('never rejects without accelerometer data (a missing sensor must not block dismissal)', () => {
    const f = new StepFilter();
    f.start(0);
    walk(f, { from: 0, startCumulative: 0, cadence: 8, durationMs: 15_000, accel: 'none' });
    expect(f.snapshot().rejected).toBe(0);
  });

  it('goes back to accepting once the shaking stops and real walking starts', () => {
    const f = new StepFilter();
    f.start(0);
    const c = walk(f, { from: 0, startCumulative: 0, cadence: 7, durationMs: 10_000, accel: 'shake' });
    const before = f.snapshot().accepted;
    walk(f, { from: 12_000, startCumulative: c, cadence: 2, durationMs: 20_000, accel: 'walk' });
    expect(f.snapshot().accepted - before).toBeGreaterThanOrEqual(38);
  });

  it('honours tuned thresholds', () => {
    const strict = new StepFilter({ maxCadence: 2.5 });
    strict.start(0);
    walk(strict, { from: 0, startCumulative: 0, cadence: 3, durationMs: 10_000, accel: 'shake' });
    expect(strict.snapshot().rejected).toBeGreaterThan(0);
  });

  it('can restore after a process restart', () => {
    const f = new StepFilter();
    f.restore(250, { accepted: 30, rejected: 2 });
    f.onSteps(1_000, 255);
    expect(f.snapshot()).toEqual({ accepted: 35, rejected: 2 });
  });

  it('reports walking for 3 s after the last accepted step', () => {
    const f = new StepFilter();
    f.start(0);
    f.onSteps(1_000, 2);
    expect(f.isWalking(3_500)).toBe(true);
    expect(f.isWalking(4_500)).toBe(false);
  });
});

describe('classifyShake', () => {
  const samples = (hz: number, amp: number, n = 100) =>
    Array.from({ length: n }, (_, i) => ({ t: i * 20, mag: 9.81 + amp * Math.sin(2 * Math.PI * hz * (i * 0.02)) }));

  it('classifies walking-frequency motion as not shaking', () => expect(classifyShake(samples(1.9, 4))).toBe(false));
  it('classifies gentle high-frequency jitter as not shaking', () => expect(classifyShake(samples(8, 0.5))).toBe(false));
  it('classifies vigorous high-frequency motion as shaking', () => expect(classifyShake(samples(7, 9))).toBe(true));
  it('needs enough samples', () => expect(classifyShake(samples(7, 9, 5))).toBe(false));
});

describe('progress helpers', () => {
  it('computes progress and goal state', () => {
    expect(progress(23, 50)).toBeCloseTo(0.46);
    expect(progress(80, 50)).toBe(1);
    expect(isGoalReached(49, 50)).toBe(false);
    expect(isGoalReached(50, 50)).toBe(true);
  });
});
