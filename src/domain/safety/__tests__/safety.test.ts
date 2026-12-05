import { checkAnswer, generateMathProblem } from '../mathChallenge';
import {
  checkDismissable,
  clampAutoStopMinutes,
  DEFAULT_SAFETY_SETTINGS,
  flashAllowed,
  isEmergencyHoldComplete,
  isEmergencyStopAvailable,
  masterCap,
  SAFE_VOLUME_CEILING,
  shouldAutoStop,
  shouldStopPreview,
} from '../safety';

const MIN = 60_000;

describe('volume caps', () => {
  it('defaults to a safe level', () => {
    expect(masterCap(1, DEFAULT_SAFETY_SETTINGS)).toBe(0.7);
  });

  it('never exceeds the safe ceiling without explicit opt-in', () => {
    expect(masterCap(1, { fullVolumeOptIn: false, globalMaxVolume: 1 })).toBe(SAFE_VOLUME_CEILING);
  });

  it('allows full volume only with opt-in', () => {
    expect(masterCap(1, { fullVolumeOptIn: true, globalMaxVolume: 1 })).toBe(1);
  });

  it('uses the lowest of the alarm and global caps', () => {
    expect(masterCap(0.4, { fullVolumeOptIn: true, globalMaxVolume: 0.9 })).toBe(0.4);
    expect(masterCap(0.9, { fullVolumeOptIn: true, globalMaxVolume: 0.5 })).toBe(0.5);
  });
});

describe('auto-stop and emergency stop', () => {
  it('auto-stops after the configured maximum (default 15 min, ON)', () => {
    expect(DEFAULT_SAFETY_SETTINGS.autoStopEnabled).toBe(true);
    expect(shouldAutoStop(14 * MIN, DEFAULT_SAFETY_SETTINGS)).toBe(false);
    expect(shouldAutoStop(15 * MIN, DEFAULT_SAFETY_SETTINGS)).toBe(true);
    expect(shouldAutoStop(60 * MIN, { autoStopEnabled: false, autoStopMinutes: 15 })).toBe(false);
  });

  it('clamps auto-stop minutes to 5-30', () => {
    expect(clampAutoStopMinutes(1)).toBe(5);
    expect(clampAutoStopMinutes(90)).toBe(30);
    expect(shouldAutoStop(5 * MIN, { autoStopEnabled: true, autoStopMinutes: 0 })).toBe(true);
  });

  it('shows the emergency stop only after 10 minutes, with a 10 s hold', () => {
    expect(isEmergencyStopAvailable(9 * MIN)).toBe(false);
    expect(isEmergencyStopAvailable(10 * MIN)).toBe(true);
    expect(isEmergencyHoldComplete(9_999)).toBe(false);
    expect(isEmergencyHoldComplete(10_000)).toBe(true);
  });

  it('caps preview mode at 10 seconds', () => {
    expect(shouldStopPreview(9_999)).toBe(false);
    expect(shouldStopPreview(10_000)).toBe(true);
  });
});

describe('dismissability (never create an alarm that cannot be dismissed)', () => {
  const ok = { pedometerAvailable: true, motionPermission: 'granted' as const };

  it('allows step alarms with a working pedometer and permission', () => {
    expect(checkDismissable({ dismissMethod: 'steps' }, ok)).toEqual({ ok: true });
  });

  it('blocks step alarms without a pedometer or permission', () => {
    expect(checkDismissable({ dismissMethod: 'steps' }, { ...ok, pedometerAvailable: false })).toEqual({ ok: false, reason: 'pedometer_unavailable' });
    expect(checkDismissable({ dismissMethod: 'steps' }, { ...ok, motionPermission: 'denied' })).toEqual({ ok: false, reason: 'motion_permission_denied' });
    expect(checkDismissable({ dismissMethod: 'steps' }, { ...ok, motionPermission: 'undetermined' })).toEqual({ ok: false, reason: 'motion_permission_needed' });
  });

  it('always allows the math fallback', () => {
    expect(checkDismissable({ dismissMethod: 'math' }, { pedometerAvailable: false, motionPermission: 'denied' })).toEqual({ ok: true });
  });

  it('suppresses flashing in photosensitivity mode', () => {
    expect(flashAllowed(true, { photosensitivityMode: false })).toBe(true);
    expect(flashAllowed(true, { photosensitivityMode: true })).toBe(false);
    expect(flashAllowed(false, { photosensitivityMode: false })).toBe(false);
  });
});

describe('math challenge fallback', () => {
  it('generates deterministic, correct problems', () => {
    for (let seed = 0; seed < 50; seed++) {
      const p = generateMathProblem(seed);
      expect(generateMathProblem(seed)).toEqual(p);
      // eslint-disable-next-line no-eval
      const evaluated = Function(`return ${p.prompt.replace('×', '*').replace('−', '-')}`)();
      expect(p.answer).toBe(evaluated);
      expect(checkAnswer(p, ` ${p.answer} `)).toBe(true);
      expect(checkAnswer(p, String(p.answer + 1))).toBe(false);
    }
  });
});
