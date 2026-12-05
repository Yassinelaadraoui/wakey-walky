import { requireOptionalNativeModule } from 'expo';
import { SimulatorNative } from './simulator';
import { WalkUpNative } from './types';

/**
 * The native module (modules/walkup-alarm, Milestones 4-5) registers as
 * "WalkUp". When it isn't linked (Expo Go, web, tests) we fall back to the JS
 * simulator so the app stays fully usable for UI development.
 */
function resolveNative(): WalkUpNative {
  const native = requireOptionalNativeModule<Omit<WalkUpNative, 'kind'>>('WalkUp');
  if (native) return Object.assign(Object.create(native), { kind: 'native' as const }) as WalkUpNative;
  return new SimulatorNative();
}

export const walkUpNative: WalkUpNative = resolveNative();
export * from './types';
