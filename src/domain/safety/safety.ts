import { Alarm } from '../alarm/types';

export interface SafetySettings {
  hearingWarningAccepted: boolean;
  /** Explicit opt-in that lifts the safe volume ceiling. */
  fullVolumeOptIn: boolean;
  /** User-chosen global cap from onboarding, 0..1. */
  globalMaxVolume: number;
  autoStopEnabled: boolean;
  autoStopMinutes: number;
  emergencyStopEnabled: boolean;
  photosensitivityMode: boolean;
  lowerWhileWalking: boolean;
}

/** Ceiling for any volume when the user has NOT opted in to full volume. */
export const SAFE_VOLUME_CEILING = 0.8;
export const DEFAULT_GLOBAL_MAX_VOLUME = 0.7;
export const AUTO_STOP_MIN_MINUTES = 5;
export const AUTO_STOP_MAX_MINUTES = 30;
export const AUTO_STOP_DEFAULT_MINUTES = 15;
export const EMERGENCY_STOP_AVAILABLE_AFTER_MS = 10 * 60_000;
export const EMERGENCY_STOP_HOLD_MS = 10_000;
export const PREVIEW_MAX_MS = 10_000;

export const DEFAULT_SAFETY_SETTINGS: SafetySettings = {
  hearingWarningAccepted: false,
  fullVolumeOptIn: false,
  globalMaxVolume: DEFAULT_GLOBAL_MAX_VOLUME,
  autoStopEnabled: true,
  autoStopMinutes: AUTO_STOP_DEFAULT_MINUTES,
  emergencyStopEnabled: true,
  photosensitivityMode: false,
  lowerWhileWalking: false,
};

/** Effective output cap for a ring session: min(alarm cap, global cap, safe ceiling unless opted in). */
export function masterCap(alarmMaxVolume: number, settings: Pick<SafetySettings, 'fullVolumeOptIn' | 'globalMaxVolume'>): number {
  const ceiling = settings.fullVolumeOptIn ? 1 : SAFE_VOLUME_CEILING;
  return clamp01(Math.min(alarmMaxVolume, settings.globalMaxVolume, ceiling));
}

export function clampAutoStopMinutes(minutes: number): number {
  if (!Number.isFinite(minutes)) return AUTO_STOP_DEFAULT_MINUTES;
  return Math.min(AUTO_STOP_MAX_MINUTES, Math.max(AUTO_STOP_MIN_MINUTES, Math.round(minutes)));
}

export function shouldAutoStop(elapsedMs: number, settings: Pick<SafetySettings, 'autoStopEnabled' | 'autoStopMinutes'>): boolean {
  if (!settings.autoStopEnabled) return false;
  return elapsedMs >= clampAutoStopMinutes(settings.autoStopMinutes) * 60_000;
}

/**
 * Hard limit used even when auto-stop is off: the emergency stop control must
 * always become available, so the phone can never be stuck ringing forever.
 */
export function isEmergencyStopAvailable(elapsedMs: number): boolean {
  return elapsedMs >= EMERGENCY_STOP_AVAILABLE_AFTER_MS;
}

export function isEmergencyHoldComplete(holdMs: number): boolean {
  return holdMs >= EMERGENCY_STOP_HOLD_MS;
}

export function shouldStopPreview(elapsedMs: number): boolean {
  return elapsedMs >= PREVIEW_MAX_MS;
}

export interface DeviceCapabilities {
  pedometerAvailable: boolean;
  motionPermission: 'granted' | 'denied' | 'undetermined';
}

export type DismissCheck =
  | { ok: true }
  | { ok: false; reason: 'pedometer_unavailable' | 'motion_permission_denied' | 'motion_permission_needed' };

/**
 * An alarm may only be saved if it can be dismissed. Step alarms need a working
 * pedometer and permission; otherwise the editor must switch to the math challenge.
 */
export function checkDismissable(alarm: Pick<Alarm, 'dismissMethod'>, caps: DeviceCapabilities): DismissCheck {
  if (alarm.dismissMethod === 'math') return { ok: true };
  if (!caps.pedometerAvailable) return { ok: false, reason: 'pedometer_unavailable' };
  if (caps.motionPermission === 'denied') return { ok: false, reason: 'motion_permission_denied' };
  if (caps.motionPermission === 'undetermined') return { ok: false, reason: 'motion_permission_needed' };
  return { ok: true };
}

/** War-mode flashing is suppressed in photosensitivity mode regardless of per-alarm settings. */
export function flashAllowed(alarmFlashEnabled: boolean, settings: Pick<SafetySettings, 'photosensitivityMode'>): boolean {
  return alarmFlashEnabled && !settings.photosensitivityMode;
}

function clamp01(v: number): number {
  return Math.min(1, Math.max(0, v));
}
