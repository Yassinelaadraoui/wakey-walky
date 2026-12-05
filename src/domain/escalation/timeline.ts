import { EscalationPlan, Stage } from './types';

/** Stage active at `tMs` since ring start. */
export function stageAt(plan: EscalationPlan, tMs: number): Stage {
  const t = Math.max(0, tMs);
  for (let i = plan.stages.length - 1; i >= 0; i--) {
    if (t >= plan.stages[i].startMs) return plan.stages[i];
  }
  return plan.stages[0];
}

export function stageIndexAt(plan: EscalationPlan, tMs: number): number {
  return plan.stages.indexOf(stageAt(plan, tMs));
}

/** 0..1 progress through the stage's gain ramp. */
export function rampProgress(stage: Stage, tMs: number): number {
  const length = stage.durationMs ?? stage.gain.rampMs ?? 0;
  if (length <= 0) return 1;
  return Math.min(1, Math.max(0, (tMs - stage.startMs) / length));
}

function curveValue(from: number, to: number, p: number, curve: 'linear' | 'exp'): number {
  if (curve === 'exp' && from > 0 && to > 0) return from * Math.pow(to / from, p);
  return from + (to - from) * p;
}

export interface GainOptions {
  /** True while the pedometer reports the user is actively walking. */
  walking?: boolean;
}

/**
 * Master output gain (0..1) at `tMs`. Ramps smoothly within each stage and is
 * always multiplied by the plan's safety cap.
 */
export function gainAt(plan: EscalationPlan, tMs: number, opts: GainOptions = {}): number {
  const t = Math.max(0, tMs);
  const stage = stageAt(plan, t);
  let g = curveValue(stage.gain.from, stage.gain.to, rampProgress(stage, t), stage.gain.curve);
  if (plan.fadeInMs > 0 && t < plan.fadeInMs) g *= t / plan.fadeInMs;
  if (plan.duckWhileWalking && opts.walking) g *= 0.5;
  return Math.min(1, Math.max(0, g * plan.masterCap));
}

/** Time until the next stage starts, or null if already in the final stage. */
export function msUntilNextStage(plan: EscalationPlan, tMs: number): number | null {
  const idx = stageIndexAt(plan, tMs);
  const next = plan.stages[idx + 1];
  return next ? next.startMs - Math.max(0, tMs) : null;
}

/**
 * Event-rate multiplier. War mode gets denser over its first two minutes
 * (+50%), so it never settles into a predictable rhythm.
 */
export const WAR_DENSITY_RAMP_MS = 120_000;
export const WAR_DENSITY_MAX_BOOST = 0.5;

export function densityMultiplier(stage: Stage, tMs: number): number {
  if (stage.id !== 'war') return 1;
  const p = Math.min(1, Math.max(0, (tMs - stage.startMs) / WAR_DENSITY_RAMP_MS));
  return 1 + WAR_DENSITY_MAX_BOOST * p;
}
