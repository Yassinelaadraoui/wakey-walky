import { Alarm } from '../domain/alarm/types';
import { EscalationPlan } from '../domain/escalation/types';
import { RingSessionState } from '../domain/ring/session';
import { SafetySettings } from '../domain/safety/safety';
import { StepFilterConfig } from '../domain/steps/stepFilter';
import { WakeLog } from '../domain/stats/stats';

/**
 * Contract between JS and the native modules (modules/walkup-*), implemented in
 * Kotlin and Swift in Milestones 4-5. Everything crosses the bridge as plain
 * JSON. The JS dev simulator (simulator.ts) implements the same contract so the
 * whole UI runs in Expo Go, on web and in tests.
 */

/** What native needs to ring an alarm without starting JS. */
export interface NativeAlarmSpec {
  id: string;
  hour: number;
  minute: number;
  /** Weekday numbers (0 = Sunday); empty = one-time. */
  days: number[];
  label: string;
  stepGoal: number;
  dismissMethod: 'steps' | 'math';
  /** Plan template. Native replaces `seed` with a per-ring value. */
  plan: EscalationPlan;
}

export interface NativeRingConfig {
  safety: Pick<SafetySettings, 'autoStopEnabled' | 'autoStopMinutes' | 'emergencyStopEnabled' | 'photosensitivityMode'>;
  stepFilter: StepFilterConfig;
}

export interface ScheduledInfo {
  alarmId: string;
  /** Epoch ms of the next ring the OS actually has scheduled. */
  nextFireAt: number;
  /** Which mechanism will ring it. */
  mechanism: 'alarm_manager' | 'alarmkit' | 'notification_chain' | 'simulator';
}

export type PermissionKind =
  | 'motion'
  | 'notifications'
  | 'exactAlarms'
  | 'fullScreenIntent'
  | 'batteryOptimization'
  | 'alarmKit'
  | 'criticalAlerts';

export type PermissionState = 'granted' | 'denied' | 'undetermined' | 'unavailable';

export type PermissionStatus = Record<PermissionKind, PermissionState>;

export interface DeviceInfo {
  platform: 'ios' | 'android' | 'web';
  osVersion: string;
  pedometerAvailable: boolean;
  /** iOS 26+ with AlarmKit. */
  alarmKitAvailable: boolean;
  /** Device maker, for OEM battery tips (Android). */
  manufacturer: string | null;
  isSimulator: boolean;
}

export type RingSnapshot = RingSessionState & {
  /** Current master output gain 0..1, for the UI meter. */
  gain: number;
};

export interface Subscription {
  remove(): void;
}

export interface WalkUpNative {
  readonly kind: 'native' | 'simulator';

  // Scheduling
  syncAlarms(alarms: NativeAlarmSpec[], config: NativeRingConfig): Promise<ScheduledInfo[]>;

  // Ring session
  getActiveSession(): Promise<RingSnapshot | null>;
  startPreview(spec: NativeAlarmSpec, config: NativeRingConfig): Promise<void>;
  /** Dev/testing only: ring an alarm right now as if the OS fired it. */
  ringNow(spec: NativeAlarmSpec, config: NativeRingConfig): Promise<void>;
  submitMathSolved(required: number): Promise<void>;
  emergencyStop(heldMs: number): Promise<void>;
  dismissPreview(): Promise<void>;
  /** Called once the victory screen is shown, to stop the victory chime. */
  acknowledgeEnd(): Promise<void>;
  addSessionListener(listener: (s: RingSnapshot) => void): Subscription;
  /** Wake logs written natively while JS wasn't running. Returned once, then cleared. */
  consumeWakeLogs(): Promise<WakeLog[]>;

  // Diagnostics
  /** Schedules a one-shot alarm `delayMs` from now through the real OS alarm path. Returns the fire time (ms). */
  scheduleTestAlarm(spec: NativeAlarmSpec, config: NativeRingConfig, delayMs: number): Promise<number>;
  /** Device state plus the native event log (scheduling, firing, errors, crashes). */
  getDiagnostics(): Promise<string>;
  clearDiagnostics(): Promise<void>;

  // Permissions and device
  getDeviceInfo(): Promise<DeviceInfo>;
  getPermissions(): Promise<PermissionStatus>;
  requestPermission(kind: PermissionKind): Promise<PermissionState>;
  openSystemSettings(kind: PermissionKind): Promise<void>;

  /** Dev simulator only: inject fake steps. */
  simulateSteps?(count: number): void;
}

export function toNativeSpec(alarm: Alarm, plan: EscalationPlan): NativeAlarmSpec {
  return {
    id: alarm.id,
    hour: alarm.hour,
    minute: alarm.minute,
    days: alarm.repeat.kind === 'weekly' ? [...alarm.repeat.days].sort() : [],
    label: alarm.label,
    stepGoal: alarm.stepGoal,
    dismissMethod: alarm.dismissMethod,
    plan,
  };
}
