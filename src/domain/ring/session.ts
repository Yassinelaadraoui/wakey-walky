import { stageAt } from '../escalation/timeline';
import { EscalationPlan, StageId } from '../escalation/types';
import {
  isEmergencyHoldComplete,
  isEmergencyStopAvailable,
  PREVIEW_MAX_MS,
  SafetySettings,
  shouldAutoStop,
} from '../safety/safety';
import { WakeOutcome } from '../stats/stats';

/**
 * Ring session state machine. Pure and deterministic: the caller supplies
 * elapsed time and step counts. The native ring services (Kotlin/Swift) port
 * this exactly; the JS dev simulator and the ring UI use it directly.
 *
 *   RINGING --steps>=goal--> VICTORY
 *   RINGING --math solved--> VICTORY
 *   RINGING --auto-stop----> STOPPED(auto_stop)
 *   RINGING --10 s hold----> STOPPED(emergency_stop)   (only after 10 min)
 *   RINGING <-> INTERRUPTED  (phone call: audio paused, steps still count)
 *   preview: RINGING --10 s or dismiss--> STOPPED(preview)
 */

export type SessionStatus = 'ringing' | 'interrupted' | 'victory' | 'stopped';
export type StopReason = Exclude<WakeOutcome, 'goal' | 'math'> | 'preview';

export interface RingSessionState {
  alarmId: string;
  preview: boolean;
  status: SessionStatus;
  dismissMethod: 'steps' | 'math';
  firedAt: number;
  elapsedMs: number;
  stepGoal: number;
  steps: number;
  rejectedSteps: number;
  stage: StageId;
  /** Highest stage reached so far (stages never go backwards, but kept for logs). */
  stageReached: StageId;
  mathSolved: number;
  emergencyAvailable: boolean;
  outcome: WakeOutcome | null;
  stopReason: StopReason | null;
  endedAt: number | null;
}

export type RingEvent =
  | { type: 'tick'; elapsedMs: number }
  | { type: 'steps'; accepted: number; rejected: number }
  | { type: 'math_solved'; required: number }
  | { type: 'emergency_hold'; heldMs: number }
  | { type: 'interruption'; active: boolean }
  | { type: 'preview_dismiss' };

const STAGE_RANK: Record<StageId, number> = { gentle: 0, annoyed: 1, alarmed: 2, war: 3 };

export interface StartSessionInput {
  alarmId: string;
  firedAt: number;
  stepGoal: number;
  dismissMethod: 'steps' | 'math';
  plan: EscalationPlan;
  preview?: boolean;
}

export function startSession(input: StartSessionInput): RingSessionState {
  const stage = stageAt(input.plan, 0).id;
  return {
    alarmId: input.alarmId,
    preview: !!input.preview,
    status: 'ringing',
    dismissMethod: input.dismissMethod,
    firedAt: input.firedAt,
    elapsedMs: 0,
    stepGoal: input.stepGoal,
    steps: 0,
    rejectedSteps: 0,
    stage,
    stageReached: stage,
    mathSolved: 0,
    emergencyAvailable: false,
    outcome: null,
    stopReason: null,
    endedAt: null,
  };
}

export function isActive(s: RingSessionState): boolean {
  return s.status === 'ringing' || s.status === 'interrupted';
}

export function reduceSession(
  s: RingSessionState,
  e: RingEvent,
  plan: EscalationPlan,
  safety: Pick<SafetySettings, 'autoStopEnabled' | 'autoStopMinutes' | 'emergencyStopEnabled'>,
): RingSessionState {
  if (!isActive(s)) return s;

  switch (e.type) {
    case 'tick': {
      const elapsedMs = Math.max(s.elapsedMs, e.elapsedMs);
      const stage = stageAt(plan, elapsedMs).id;
      const stageReached = STAGE_RANK[stage] > STAGE_RANK[s.stageReached] ? stage : s.stageReached;
      const next = {
        ...s,
        elapsedMs,
        stage,
        stageReached,
        emergencyAvailable: !s.preview && safety.emergencyStopEnabled && isEmergencyStopAvailable(elapsedMs),
      };
      if (s.preview && elapsedMs >= PREVIEW_MAX_MS) return stop(next, 'preview');
      if (!s.preview && shouldAutoStop(elapsedMs, safety)) return stop(next, 'auto_stop');
      return next;
    }
    case 'steps': {
      const next = { ...s, steps: Math.max(s.steps, e.accepted), rejectedSteps: Math.max(s.rejectedSteps, e.rejected) };
      if (s.dismissMethod === 'steps' && next.steps >= s.stepGoal) return win(next, 'goal');
      return next;
    }
    case 'math_solved': {
      if (s.dismissMethod !== 'math') return s;
      const next = { ...s, mathSolved: s.mathSolved + 1 };
      return next.mathSolved >= e.required ? win(next, 'math') : next;
    }
    case 'emergency_hold':
      if (s.emergencyAvailable && isEmergencyHoldComplete(e.heldMs)) return stop(s, 'emergency_stop');
      return s;
    case 'interruption':
      return { ...s, status: e.active ? 'interrupted' : 'ringing' };
    case 'preview_dismiss':
      return s.preview ? stop(s, 'preview') : s;
  }
}

function win(s: RingSessionState, outcome: 'goal' | 'math'): RingSessionState {
  return { ...s, status: 'victory', outcome: s.preview ? null : outcome, endedAt: s.firedAt + s.elapsedMs };
}

function stop(s: RingSessionState, reason: StopReason): RingSessionState {
  return {
    ...s,
    status: 'stopped',
    stopReason: reason,
    outcome: reason === 'preview' ? null : reason,
    endedAt: s.firedAt + s.elapsedMs,
  };
}

/** Audio should be audible in these states (paused during a phone call). */
export function shouldPlayAudio(s: RingSessionState): boolean {
  return s.status === 'ringing';
}
