import { Alarm } from '../../domain/alarm/types';
import { buildEscalationPlan } from '../../domain/escalation/plan';
import { EscalationPlan } from '../../domain/escalation/types';
import { flashAllowed, masterCap } from '../../domain/safety/safety';
import { DEFAULT_STEP_FILTER_CONFIG } from '../../domain/steps/stepFilter';
import { AppSettings } from '../../data/repositories';
import { NativeRingConfig, toNativeSpec, NativeAlarmSpec } from '../../platform/types';

/** Plan template for an alarm under the current safety settings. Native re-seeds per ring. */
export function planFor(alarm: Alarm, settings: AppSettings): EscalationPlan {
  return buildEscalationPlan({
    escalation: alarm.escalation,
    masterCap: masterCap(alarm.maxVolume, settings),
    seed: 0,
    flashEnabled: flashAllowed(alarm.flashEnabled, settings),
    duckWhileWalking: settings.lowerWhileWalking,
  });
}

export function specFor(alarm: Alarm, settings: AppSettings): NativeAlarmSpec {
  return toNativeSpec(alarm, planFor(alarm, settings));
}

export function ringConfig(settings: AppSettings): NativeRingConfig {
  return {
    safety: {
      autoStopEnabled: settings.autoStopEnabled,
      autoStopMinutes: settings.autoStopMinutes,
      emergencyStopEnabled: settings.emergencyStopEnabled,
      photosensitivityMode: settings.photosensitivityMode,
    },
    stepFilter: DEFAULT_STEP_FILTER_CONFIG,
  };
}
