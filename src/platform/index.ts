import { requireOptionalNativeModule } from 'expo';
import { SimulatorNative } from './simulator';
import { RingSnapshot, WalkUpNative } from './types';

/**
 * The native module (modules/walkup, Kotlin + Swift) registers as "WalkUp" and
 * emits "onSession" events. When it isn't linked (Expo Go, web, tests) we fall
 * back to the JS simulator so the app stays fully usable for UI development.
 */
type NativeModuleShape = Omit<WalkUpNative, 'kind' | 'addSessionListener' | 'simulateSteps'> & {
  addListener(event: 'onSession', listener: (s: RingSnapshot) => void): { remove(): void };
};

function resolveNative(): WalkUpNative {
  const m = requireOptionalNativeModule<NativeModuleShape>('WalkUp');
  if (!m) return new SimulatorNative();
  return {
    kind: 'native',
    syncAlarms: (alarms, config) => m.syncAlarms(alarms, config),
    getActiveSession: () => m.getActiveSession(),
    startPreview: (spec, config) => m.startPreview(spec, config),
    ringNow: (spec, config) => m.ringNow(spec, config),
    submitMathSolved: (required) => m.submitMathSolved(required),
    emergencyStop: (heldMs) => m.emergencyStop(heldMs),
    dismissPreview: () => m.dismissPreview(),
    acknowledgeEnd: () => m.acknowledgeEnd(),
    addSessionListener: (listener) => m.addListener('onSession', listener),
    consumeWakeLogs: () => m.consumeWakeLogs(),
    scheduleTestAlarm: (spec, config, delayMs) => m.scheduleTestAlarm(spec, config, delayMs),
    getDiagnostics: () => m.getDiagnostics(),
    clearDiagnostics: () => m.clearDiagnostics(),
    getDeviceInfo: () => m.getDeviceInfo(),
    getPermissions: () => m.getPermissions(),
    requestPermission: (kind) => m.requestPermission(kind),
    openSystemSettings: (kind) => m.openSystemSettings(kind),
  };
}

export const walkUpNative: WalkUpNative = resolveNative();
export * from './types';
