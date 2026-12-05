import { Alarm, RepeatPresets, STEP_GOAL_DEFAULT, STEP_GOAL_MAX, STEP_GOAL_MIN } from './types';

export const DEFAULT_ALARM_VOLUME = 0.7;

export function createAlarm(id: string, now: number, overrides: Partial<Alarm> = {}): Alarm {
  return {
    id,
    hour: 7,
    minute: 0,
    repeat: RepeatPresets.weekdays,
    label: '',
    enabled: true,
    stepGoal: STEP_GOAL_DEFAULT,
    escalation: { speed: 'normal', skipToWar: false },
    maxVolume: DEFAULT_ALARM_VOLUME,
    flashEnabled: true,
    dismissMethod: 'steps',
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

export function duplicateAlarm(source: Alarm, newId: string, now: number): Alarm {
  return {
    ...source,
    id: newId,
    label: source.label ? `${source.label} (copy)` : '',
    repeat: source.repeat.kind === 'weekly' ? { kind: 'weekly', days: [...source.repeat.days] } : { kind: 'once' },
    escalation: { ...source.escalation },
    createdAt: now,
    updatedAt: now,
  };
}

export function clampStepGoal(value: number): number {
  if (!Number.isFinite(value)) return STEP_GOAL_DEFAULT;
  return Math.min(STEP_GOAL_MAX, Math.max(STEP_GOAL_MIN, Math.round(value)));
}

export type AlarmValidationError =
  | 'invalid_time'
  | 'step_goal_out_of_range'
  | 'no_repeat_days'
  | 'invalid_volume';

/** Structural validation. Dismiss-method safety is checked in domain/safety. */
export function validateAlarm(alarm: Alarm): AlarmValidationError[] {
  const errors: AlarmValidationError[] = [];
  if (!Number.isInteger(alarm.hour) || alarm.hour < 0 || alarm.hour > 23 ||
      !Number.isInteger(alarm.minute) || alarm.minute < 0 || alarm.minute > 59) {
    errors.push('invalid_time');
  }
  if (!Number.isInteger(alarm.stepGoal) || alarm.stepGoal < STEP_GOAL_MIN || alarm.stepGoal > STEP_GOAL_MAX) {
    errors.push('step_goal_out_of_range');
  }
  if (alarm.repeat.kind === 'weekly' && alarm.repeat.days.length === 0) errors.push('no_repeat_days');
  if (!(alarm.maxVolume > 0 && alarm.maxVolume <= 1)) errors.push('invalid_volume');
  return errors;
}
