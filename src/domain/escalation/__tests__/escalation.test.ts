import { SAMPLES } from '../catalog';
import { buildEscalationPlan, SKIP_TO_WAR_FADE_IN_MS, STAGE_TEMPLATES } from '../plan';
import { NEAR_HIT_MAX_GAP_MS, scheduleEvents } from '../scheduler';
import { densityMultiplier, gainAt, msUntilNextStage, stageAt } from '../timeline';
import { EscalationPlan } from '../types';

const plan = (over: Partial<Parameters<typeof buildEscalationPlan>[0]> = {}): EscalationPlan =>
  buildEscalationPlan({
    escalation: { speed: 'normal', skipToWar: false },
    masterCap: 1,
    seed: 42,
    flashEnabled: true,
    ...over,
  });

const MIN = 60_000;

describe('stage timeline', () => {
  it('follows the default 1-minute stages at normal speed', () => {
    const p = plan();
    expect(p.stages.map((s) => [s.id, s.startMs, s.durationMs])).toEqual([
      ['gentle', 0, MIN],
      ['annoyed', MIN, MIN],
      ['alarmed', 2 * MIN, MIN],
      ['war', 3 * MIN, null],
    ]);
    expect(stageAt(p, 0).id).toBe('gentle');
    expect(stageAt(p, MIN - 1).id).toBe('gentle');
    expect(stageAt(p, MIN).id).toBe('annoyed');
    expect(stageAt(p, 2.5 * MIN).id).toBe('alarmed');
    expect(stageAt(p, 3 * MIN).id).toBe('war');
    expect(stageAt(p, 60 * MIN).id).toBe('war');
  });

  it('scales stage durations by speed', () => {
    expect(stageAt(plan({ escalation: { speed: 'fast', skipToWar: false } }), 1.5 * MIN).id).toBe('war');
    const slow = plan({ escalation: { speed: 'slow', skipToWar: false } });
    expect(stageAt(slow, 5.9 * MIN).id).toBe('alarmed');
    expect(stageAt(slow, 6 * MIN).id).toBe('war');
  });

  it('honours custom stage durations (with a 5 s floor)', () => {
    const p = plan({ escalation: { speed: 'normal', skipToWar: false, customStageDurationsMs: [10_000, 1_000, 30_000] } });
    expect(p.stages.map((s) => s.startMs)).toEqual([0, 10_000, 15_000, 45_000]);
  });

  it('skip-to-war starts in war mode with a fade-in', () => {
    const p = plan({ escalation: { speed: 'normal', skipToWar: true } });
    expect(p.stages.map((s) => s.id)).toEqual(['war']);
    expect(p.fadeInMs).toBe(SKIP_TO_WAR_FADE_IN_MS);
    expect(gainAt(p, 0)).toBe(0);
    expect(gainAt(p, SKIP_TO_WAR_FADE_IN_MS / 2)).toBeLessThan(gainAt(p, SKIP_TO_WAR_FADE_IN_MS));
  });

  it('reports time until the next stage', () => {
    const p = plan();
    expect(msUntilNextStage(p, 15_000)).toBe(45_000);
    expect(msUntilNextStage(p, 4 * MIN)).toBeNull();
  });

  it('does not share template objects between plans', () => {
    const p = plan();
    p.stages[0].beds[0].gain = 0;
    expect(STAGE_TEMPLATES.gentle.beds[0].gain).not.toBe(0);
  });
});

describe('gain ramp', () => {
  it('never decreases across the whole session', () => {
    const p = plan();
    let prev = -1;
    for (let t = 0; t <= 6 * MIN; t += 500) {
      const g = gainAt(p, t);
      expect(g).toBeGreaterThanOrEqual(prev - 1e-9);
      prev = g;
    }
  });

  it('starts gentle and reaches full intensity in war mode', () => {
    const p = plan();
    expect(gainAt(p, 0)).toBeCloseTo(0.1);
    expect(gainAt(p, MIN)).toBeCloseTo(0.35);
    expect(gainAt(p, 3 * MIN)).toBeCloseTo(0.95);
    expect(gainAt(p, 4 * MIN)).toBeCloseTo(1);
    expect(gainAt(p, 30 * MIN)).toBeCloseTo(1);
  });

  it('is always limited by the master cap', () => {
    const p = plan({ masterCap: 0.6 });
    for (let t = 0; t <= 10 * MIN; t += 7_000) expect(gainAt(p, t)).toBeLessThanOrEqual(0.6 + 1e-9);
    expect(gainAt(p, 10 * MIN)).toBeCloseTo(0.6);
  });

  it('halves gain while walking only when the setting is on', () => {
    expect(gainAt(plan(), 4 * MIN, { walking: true })).toBeCloseTo(1);
    expect(gainAt(plan({ duckWhileWalking: true }), 4 * MIN, { walking: true })).toBeCloseTo(0.5);
    expect(gainAt(plan({ duckWhileWalking: true }), 4 * MIN, { walking: false })).toBeCloseTo(1);
  });

  it('disables flashing when the alarm opts out', () => {
    expect(plan().stages.find((s) => s.id === 'war')!.flash).toBe(true);
    expect(plan({ flashEnabled: false }).stages.some((s) => s.flash)).toBe(false);
  });
});

describe('randomized event scheduler', () => {
  const until = 10 * MIN;

  it('is deterministic for a given seed and differs across seeds', () => {
    expect(scheduleEvents(plan(), until)).toEqual(scheduleEvents(plan(), until));
    expect(scheduleEvents(plan({ seed: 7 }), until)).not.toEqual(scheduleEvents(plan(), until));
  });

  it('only uses samples that exist in the catalog', () => {
    for (const e of scheduleEvents(plan(), until)) expect(Object.keys(SAMPLES)).toContain(e.sample);
  });

  it('keeps each event inside its stage window and parameter ranges', () => {
    const p = plan();
    for (const e of scheduleEvents(p, until)) {
      const stage = p.stages.find((s) => s.id === e.stage)!;
      if (e.role !== 'boom') expect(stageAt(p, e.atMs).id).toBe(e.stage);
      expect(e.pan).toBeGreaterThanOrEqual(-1);
      expect(e.pan).toBeLessThanOrEqual(1);
      expect(e.gain).toBeGreaterThan(0);
      expect(e.gain).toBeLessThanOrEqual(1);
      expect(stage).toBeDefined();
    }
  });

  it('is sorted and respects each spec minimum gap', () => {
    const p = plan();
    const events = scheduleEvents(p, until);
    for (let i = 1; i < events.length; i++) expect(events[i].atMs).toBeGreaterThanOrEqual(events[i - 1].atMs);
    // Rooster crows (8 s minimum gap) never overlap.
    const roosters = events.filter((e) => e.sample.startsWith('annoyed_rooster'));
    for (let i = 1; i < roosters.length; i++) expect(roosters[i].atMs - roosters[i - 1].atMs).toBeGreaterThanOrEqual(8_000);
  });

  it('is not periodic: inter-arrival times vary', () => {
    const mg = scheduleEvents(plan(), until).filter((e) => e.sample.startsWith('war_mg_burst'));
    const gaps = mg.slice(1).map((e, i) => e.atMs - mg[i].atMs);
    expect(new Set(gaps).size).toBeGreaterThan(gaps.length * 0.8);
    const pans = new Set(mg.map((e) => e.pan));
    expect(pans.size).toBeGreaterThan(mg.length * 0.8);
  });

  it('follows every bomb whistle with a boom 2.8-3.6 s later', () => {
    const events = scheduleEvents(plan(), 30 * MIN);
    const whistles = events.filter((e) => e.role === 'whistle');
    const booms = events.filter((e) => e.role === 'boom');
    expect(whistles.length).toBeGreaterThan(0);
    for (const w of whistles) {
      const boom = booms.find((b) => b.atMs - w.atMs >= 2_800 && b.atMs - w.atMs <= 3_600);
      expect(boom).toBeDefined();
    }
  });

  it('guarantees a near hit at least every 25 s in war mode (no quiet lulls)', () => {
    for (const seed of [1, 2, 3, 99, 12345]) {
      const p = plan({ seed });
      const warStart = p.stages.find((s) => s.id === 'war')!.startMs;
      const near = scheduleEvents(p, 20 * MIN)
        .filter((e) => e.stage === 'war' && (e.role === 'boom' || e.role === 'guaranteed' || e.sample.startsWith('war_explosion_close')))
        .map((e) => e.atMs);
      let last = warStart;
      for (const t of near) {
        expect(t - last).toBeLessThanOrEqual(NEAR_HIT_MAX_GAP_MS);
        last = t;
      }
    }
  });

  it('gets denser over the first two minutes of war mode', () => {
    const war = plan().stages.find((s) => s.id === 'war')!;
    expect(densityMultiplier(war, war.startMs)).toBe(1);
    expect(densityMultiplier(war, war.startMs + 2 * MIN)).toBeCloseTo(1.5);
    // Averaged over many seeds, minute 5-6 has more events than minute 3-4.
    let early = 0;
    let late = 0;
    for (let seed = 0; seed < 40; seed++) {
      const ev = scheduleEvents(plan({ seed }), 7 * MIN).filter((e) => e.role === 'oneshot');
      early += ev.filter((e) => e.atMs >= 3 * MIN && e.atMs < 4 * MIN).length;
      late += ev.filter((e) => e.atMs >= 5 * MIN && e.atMs < 6 * MIN).length;
    }
    expect(late).toBeGreaterThan(early);
  });

  it('produces a busy war soundscape (a few events per second on average)', () => {
    const ev = scheduleEvents(plan(), 10 * MIN).filter((e) => e.stage === 'war');
    const perSecond = ev.length / (7 * 60);
    expect(perSecond).toBeGreaterThan(0.5);
    expect(perSecond).toBeLessThan(4);
  });
});
