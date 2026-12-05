import { deriveSeed, mulberry32, round, uniform } from '../shared/rng';
import { BOMB_WHISTLE_MS } from './catalog';
import { densityMultiplier } from './timeline';
import { EscalationPlan, EventSpec, ScheduledEvent, Stage } from './types';

/**
 * Randomized one-shot scheduler.
 *
 * Each (stage, spec) pair gets its own RNG stream derived from the plan seed, so
 * the native ports can generate events spec-by-spec in any order and still match
 * test-vectors/escalation-*.json exactly. Intervals are a minimum gap plus an
 * exponential (Poisson-like) random wait.
 */

export const NEAR_HIT_MAX_GAP_MS = 25_000;
export const BOMB_GAP_RANGE_MS: readonly [number, number] = [600, 1_400];

function stageEndMs(stage: Stage, untilMs: number): number {
  return stage.durationMs === null ? untilMs : Math.min(untilMs, stage.startMs + stage.durationMs);
}

function eventsForSpec(plan: EscalationPlan, stage: Stage, spec: EventSpec, specIndex: number, untilMs: number): ScheduledEvent[] {
  const rng = mulberry32(deriveSeed(plan.seed, `${stage.id}:${specIndex}`));
  const out: ScheduledEvent[] = [];
  const end = stageEndMs(stage, untilMs);
  let t = stage.startMs;
  for (;;) {
    // Shifted exponential: minGap + Exp(extraMean). Keeps the mean rate close to
    // ratePerMin while never piling events up at exactly minGap (which would sound periodic).
    const meanMs = 60_000 / (spec.ratePerMin * densityMultiplier(stage, t));
    const extraMeanMs = Math.max(meanMs - spec.minGapMs, meanMs * 0.25);
    const u = rng();
    const interval = spec.minGapMs - Math.log(1 - u) * extraMeanMs;
    t += interval;
    if (t >= end) break;
    const sample = spec.samples[Math.floor(rng() * spec.samples.length)];
    const pan = round(uniform(rng, spec.pan), 3);
    const pitch = round(uniform(rng, spec.pitch), 2);
    const gain = round(uniform(rng, spec.gain), 3);
    const atMs = Math.round(t);
    if (spec.sequence === 'bomb_drop') {
      const gap = Math.round(uniform(rng, BOMB_GAP_RANGE_MS));
      out.push({ atMs, stage: stage.id, sample: 'war_bomb_whistle', pan, pitch: 0, gain: round(gain * 0.8, 3), role: 'whistle' });
      out.push({ atMs: atMs + BOMB_WHISTLE_MS + gap, stage: stage.id, sample, pan, pitch, gain, role: 'boom' });
    } else {
      out.push({ atMs, stage: stage.id, sample, pan, pitch, gain, role: 'oneshot' });
    }
  }
  return out;
}

function isNearHit(e: ScheduledEvent, plan: EscalationPlan): boolean {
  if (e.role === 'whistle') return false;
  if (e.role === 'guaranteed' || e.role === 'boom') return true;
  const stage = plan.stages.find((s) => s.id === e.stage);
  return !!stage?.events.some((spec) => spec.near && spec.samples.includes(e.sample));
}

/**
 * Every one-shot from ring start up to `untilMs`, sorted by time. In war mode a
 * near-field hit is guaranteed at least every NEAR_HIT_MAX_GAP_MS.
 */
export function scheduleEvents(plan: EscalationPlan, untilMs: number): ScheduledEvent[] {
  let events: ScheduledEvent[] = [];
  for (const stage of plan.stages) {
    if (stage.startMs >= untilMs) break;
    stage.events.forEach((spec, i) => {
      events.push(...eventsForSpec(plan, stage, spec, i, untilMs));
    });
  }
  events = events.filter((e) => e.atMs < untilMs);

  const war = plan.stages.find((s) => s.id === 'war');
  if (war && war.startMs < untilMs) {
    const rng = mulberry32(deriveSeed(plan.seed, 'war:guaranteed'));
    const nearTimes = events.filter((e) => e.stage === 'war' && isNearHit(e, plan)).map((e) => e.atMs).sort((a, b) => a - b);
    const extra: ScheduledEvent[] = [];
    let last = war.startMs;
    let i = 0;
    while (last + NEAR_HIT_MAX_GAP_MS < untilMs) {
      while (i < nearTimes.length && nearTimes[i] <= last) i++;
      const nextNear = i < nearTimes.length ? nearTimes[i] : Infinity;
      if (nextNear - last > NEAR_HIT_MAX_GAP_MS) {
        last = last + NEAR_HIT_MAX_GAP_MS;
        const variant = 1 + Math.floor(rng() * 3);
        extra.push({
          atMs: last,
          stage: 'war',
          sample: `war_explosion_close_${variant}`,
          pan: round(uniform(rng, [-0.8, 0.8]), 3),
          pitch: round(uniform(rng, [-3, 1]), 2),
          gain: 1,
          role: 'guaranteed',
        });
      } else {
        last = nextNear;
      }
    }
    events.push(...extra);
  }

  // Plain code-unit comparison (not localeCompare) so Kotlin/Swift ports sort identically.
  const cmp = (x: string, y: string) => (x < y ? -1 : x > y ? 1 : 0);
  return events.sort((a, b) => a.atMs - b.atMs || cmp(a.sample, b.sample) || cmp(a.role, b.role));
}
