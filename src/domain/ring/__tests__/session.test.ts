import { buildEscalationPlan } from '../../escalation/plan';
import { DEFAULT_SAFETY_SETTINGS } from '../../safety/safety';
import { ringMessage } from '../messages';
import { isActive, reduceSession, RingEvent, RingSessionState, shouldPlayAudio, startSession } from '../session';

const MIN = 60_000;
const plan = buildEscalationPlan({ escalation: { speed: 'normal', skipToWar: false }, masterCap: 0.7, seed: 1, flashEnabled: true });
const safety = DEFAULT_SAFETY_SETTINGS;

const run = (s: RingSessionState, ...events: RingEvent[]) => events.reduce((acc, e) => reduceSession(acc, e, plan, safety), s);
const start = (over: Partial<Parameters<typeof startSession>[0]> = {}) =>
  startSession({ alarmId: 'a', firedAt: 1_000_000, stepGoal: 50, dismissMethod: 'steps', plan, ...over });

describe('ring session', () => {
  it('starts ringing in the gentle stage with zero steps', () => {
    const s = start();
    expect(s).toMatchObject({ status: 'ringing', stage: 'gentle', steps: 0, emergencyAvailable: false });
    expect(shouldPlayAudio(s)).toBe(true);
  });

  it('advances stages with time and remembers the highest stage', () => {
    const s = run(start(), { type: 'tick', elapsedMs: 3.5 * MIN });
    expect(s.stage).toBe('war');
    expect(s.stageReached).toBe('war');
  });

  it('stops only when the step goal is reached', () => {
    let s = run(start(), { type: 'steps', accepted: 49, rejected: 0 });
    expect(isActive(s)).toBe(true);
    s = run(s, { type: 'tick', elapsedMs: 95_000 }, { type: 'steps', accepted: 50, rejected: 3 });
    expect(s).toMatchObject({ status: 'victory', outcome: 'goal', rejectedSteps: 3, endedAt: 1_095_000 });
    expect(shouldPlayAudio(s)).toBe(false);
  });

  it('ignores everything after the session ends', () => {
    const s = run(start(), { type: 'steps', accepted: 60, rejected: 0 });
    expect(run(s, { type: 'tick', elapsedMs: 20 * MIN })).toBe(s);
  });

  it('auto-stops at the safety maximum', () => {
    const s = run(start(), { type: 'tick', elapsedMs: 15 * MIN });
    expect(s).toMatchObject({ status: 'stopped', stopReason: 'auto_stop', outcome: 'auto_stop' });
  });

  it('keeps ringing past 15 min when auto-stop is off, and offers emergency stop after 10 min', () => {
    const noAuto = { ...safety, autoStopEnabled: false };
    let s = reduceSession(start(), { type: 'tick', elapsedMs: 9 * MIN }, plan, noAuto);
    expect(s.emergencyAvailable).toBe(false);
    s = reduceSession(s, { type: 'emergency_hold', heldMs: 10_000 }, plan, noAuto);
    expect(isActive(s)).toBe(true); // not available yet
    s = reduceSession(s, { type: 'tick', elapsedMs: 30 * MIN }, plan, noAuto);
    expect(isActive(s)).toBe(true);
    expect(s.emergencyAvailable).toBe(true);
    s = reduceSession(s, { type: 'emergency_hold', heldMs: 5_000 }, plan, noAuto);
    expect(isActive(s)).toBe(true); // hold too short
    s = reduceSession(s, { type: 'emergency_hold', heldMs: 10_000 }, plan, noAuto);
    expect(s).toMatchObject({ status: 'stopped', outcome: 'emergency_stop' });
  });

  it('pauses audio during a phone call but keeps counting steps', () => {
    let s = run(start(), { type: 'interruption', active: true });
    expect(shouldPlayAudio(s)).toBe(false);
    s = run(s, { type: 'steps', accepted: 20, rejected: 0 }, { type: 'interruption', active: false });
    expect(s.steps).toBe(20);
    expect(shouldPlayAudio(s)).toBe(true);
  });

  it('never lets step counts go backwards (e.g. late/out-of-order events)', () => {
    const s = run(start(), { type: 'steps', accepted: 30, rejected: 0 }, { type: 'steps', accepted: 25, rejected: 0 });
    expect(s.steps).toBe(30);
  });

  it('supports the math fallback', () => {
    let s = start({ dismissMethod: 'math' });
    s = run(s, { type: 'steps', accepted: 500, rejected: 0 });
    expect(isActive(s)).toBe(true); // steps don't dismiss a math alarm
    s = run(s, { type: 'math_solved', required: 3 }, { type: 'math_solved', required: 3 });
    expect(isActive(s)).toBe(true);
    s = run(s, { type: 'math_solved', required: 3 });
    expect(s.outcome).toBe('math');
  });

  it('preview mode caps at 10 s, can be dismissed, and logs nothing', () => {
    expect(run(start({ preview: true }), { type: 'tick', elapsedMs: 10_000 })).toMatchObject({ status: 'stopped', stopReason: 'preview', outcome: null });
    expect(run(start({ preview: true }), { type: 'preview_dismiss' })).toMatchObject({ status: 'stopped', outcome: null });
    expect(run(start(), { type: 'preview_dismiss' }).status).toBe('ringing'); // real alarms ignore it
  });
});

describe('ring messages', () => {
  it('returns a stable message within a rotation slot and varies across slots', () => {
    expect(ringMessage('war', 0, 1_000)).toBe(ringMessage('war', 0, 7_000));
    const seen = new Set(Array.from({ length: 20 }, (_, i) => ringMessage('war', 0, i * 8_000)));
    expect(seen.size).toBeGreaterThan(1);
  });

  it('mixes in encouragement once the user is close', () => {
    const lines = Array.from({ length: 10 }, (_, i) => ringMessage('war', 0.95, i * 8_000));
    expect(lines.some((l) => /almost|few more|close/i.test(l))).toBe(true);
  });
});
