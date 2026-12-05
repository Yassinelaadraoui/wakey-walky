/** 0 = Sunday ... 6 = Saturday, matching JS Date#getDay(). */
export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;

export type Repeat =
  | { kind: 'once' }
  | { kind: 'weekly'; days: Weekday[] };

export type EscalationSpeed = 'fast' | 'normal' | 'slow';

export type DismissMethod = 'steps' | 'math';

export interface EscalationSettings {
  speed: EscalationSpeed;
  /** Start the ring session directly in war mode (with a short fade-in). */
  skipToWar: boolean;
  /** Optional per-stage duration override in ms for the first three stages. */
  customStageDurationsMs?: [number, number, number];
}

export interface Alarm {
  id: string;
  /** Local wall-clock time. Never stored as a UTC instant. */
  hour: number;
  minute: number;
  repeat: Repeat;
  label: string;
  enabled: boolean;
  stepGoal: number;
  escalation: EscalationSettings;
  /** 0..1, further limited by global safety caps. */
  maxVolume: number;
  flashEnabled: boolean;
  dismissMethod: DismissMethod;
  createdAt: number;
  updatedAt: number;
}

export const STEP_GOAL_MIN = 10;
export const STEP_GOAL_MAX = 1000;
export const STEP_GOAL_DEFAULT = 50;

export const ALL_DAYS: Weekday[] = [0, 1, 2, 3, 4, 5, 6];
export const WEEKDAYS: Weekday[] = [1, 2, 3, 4, 5];
export const WEEKEND: Weekday[] = [0, 6];

export const RepeatPresets = {
  once: { kind: 'once' } as Repeat,
  daily: { kind: 'weekly', days: ALL_DAYS } as Repeat,
  weekdays: { kind: 'weekly', days: WEEKDAYS } as Repeat,
  weekends: { kind: 'weekly', days: WEEKEND } as Repeat,
};
