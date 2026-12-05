import { create } from 'zustand';
import { createAlarm, duplicateAlarm, validateAlarm, AlarmValidationError } from '../../domain/alarm/alarmFactory';
import { afterRing } from '../../domain/alarm/schedule';
import { Alarm } from '../../domain/alarm/types';
import { checkDismissable, DeviceCapabilities, DismissCheck } from '../../domain/safety/safety';
import { computeStats, WakeLog, WakeStats } from '../../domain/stats/stats';
import { AppSettings, DEFAULT_APP_SETTINGS } from '../../data/repositories';
import { DeviceInfo, PermissionKind, PermissionState, PermissionStatus, ScheduledInfo } from '../../platform/types';
import { getDeps } from '../deps';
import { ringConfig, specFor } from './planning';

export type SaveResult =
  | { ok: true }
  | { ok: false; errors: AlarmValidationError[] }
  | { ok: false; dismiss: Exclude<DismissCheck, { ok: true }> };

interface AppState {
  ready: boolean;
  alarms: Alarm[];
  settings: AppSettings;
  logs: WakeLog[];
  scheduled: Record<string, ScheduledInfo>;
  /** Set when handing alarms to the native scheduler failed. Shown on the alarm list. */
  syncError: string | null;
  permissions: PermissionStatus | null;
  device: DeviceInfo | null;

  init(): Promise<void>;
  refreshLogs(): Promise<void>;
  refreshPermissions(): Promise<void>;
  requestPermission(kind: PermissionKind): Promise<PermissionState>;

  newAlarm(): Alarm;
  /** Rings a short test alarm in `delayMs` through the real OS alarm path. Returns the fire time. */
  scheduleTestAlarm(delayMs: number): Promise<number>;
  saveAlarm(alarm: Alarm): Promise<SaveResult>;
  deleteAlarm(id: string): Promise<void>;
  duplicate(id: string): Promise<void>;
  toggle(id: string, enabled: boolean): Promise<SaveResult>;

  updateSettings(patch: Partial<AppSettings>): Promise<void>;
  stats(): WakeStats;
  capabilities(): DeviceCapabilities;
}

export const useAppStore = create<AppState>((set, get) => {
  async function resync() {
    const { native } = getDeps();
    const { alarms, settings } = get();
    const specs = alarms.filter((a) => a.enabled).map((a) => specFor(a, settings));
    try {
      const infos = await native.syncAlarms(specs, ringConfig(settings));
      set({ scheduled: Object.fromEntries(infos.map((i) => [i.alarmId, i])), syncError: null });
    } catch (e) {
      // Never fail silently: an alarm that isn't scheduled must be visible to the user.
      set({ scheduled: {}, syncError: e instanceof Error ? e.message : String(e) });
    }
  }

  async function importNativeLogs() {
    const { native, repos } = getDeps();
    const r = await repos();
    const fresh = await native.consumeWakeLogs();
    for (const log of fresh) await r.wakeLogs.add(log);
    if (fresh.length) {
      // One-time alarms switch themselves off after ringing.
      const rung = new Set(fresh.map((l) => l.alarmId));
      for (const alarm of get().alarms) {
        if (rung.has(alarm.id)) {
          const updated = afterRing(alarm);
          if (updated !== alarm) await r.alarms.upsert({ ...updated, updatedAt: getDeps().now() });
        }
      }
      set({ alarms: await r.alarms.list() });
    }
    set({ logs: await r.wakeLogs.list() });
  }

  return {
    ready: false,
    alarms: [],
    settings: DEFAULT_APP_SETTINGS,
    logs: [],
    scheduled: {},
    syncError: null,
    permissions: null,
    device: null,

    async init() {
      const { repos, native } = getDeps();
      const r = await repos();
      const [alarms, settings, device, permissions] = await Promise.all([
        r.alarms.list(),
        r.settings.load(),
        native.getDeviceInfo(),
        native.getPermissions(),
      ]);
      set({ alarms, settings, device, permissions });
      await importNativeLogs();
      await resync();
      set({ ready: true });
    },

    async refreshLogs() {
      await importNativeLogs();
    },

    async refreshPermissions() {
      set({ permissions: await getDeps().native.getPermissions() });
    },

    async requestPermission(kind) {
      const result = await getDeps().native.requestPermission(kind);
      await get().refreshPermissions();
      return result;
    },

    newAlarm() {
      const { newId, now } = getDeps();
      const caps = get().capabilities();
      const alarm = createAlarm(newId(), now(), { maxVolume: Math.min(0.7, get().settings.globalMaxVolume) });
      // Never default to a method the device can't satisfy.
      return checkDismissable(alarm, caps).ok ? alarm : { ...alarm, dismissMethod: 'math' };
    },

    async scheduleTestAlarm(delayMs) {
      const { native, now } = getDeps();
      const { settings } = get();
      const base = get().newAlarm();
      const at = new Date(now() + delayMs);
      const test: Alarm = { ...base, id: 'test-alarm', label: 'Test alarm', hour: at.getHours(), minute: at.getMinutes(), stepGoal: 20 };
      return native.scheduleTestAlarm(specFor(test, settings), ringConfig(settings), delayMs);
    },

    async saveAlarm(alarm) {
      const errors = validateAlarm(alarm);
      if (errors.length) return { ok: false, errors };
      if (alarm.enabled) {
        const dismiss = checkDismissable(alarm, get().capabilities());
        if (!dismiss.ok) return { ok: false, dismiss };
      }
      const r = await getDeps().repos();
      await r.alarms.upsert({ ...alarm, updatedAt: getDeps().now() });
      set({ alarms: await r.alarms.list() });
      await resync();
      return { ok: true };
    },

    async deleteAlarm(id) {
      const r = await getDeps().repos();
      await r.alarms.remove(id);
      set({ alarms: await r.alarms.list() });
      await resync();
    },

    async duplicate(id) {
      const source = get().alarms.find((a) => a.id === id);
      if (!source) return;
      const { newId, now, repos } = getDeps();
      const r = await repos();
      await r.alarms.upsert(duplicateAlarm(source, newId(), now()));
      set({ alarms: await r.alarms.list() });
      await resync();
    },

    async toggle(id, enabled) {
      const alarm = get().alarms.find((a) => a.id === id);
      if (!alarm) return { ok: true };
      return get().saveAlarm({ ...alarm, enabled });
    },

    async updateSettings(patch) {
      const r = await getDeps().repos();
      await r.settings.save(patch);
      set({ settings: { ...get().settings, ...patch } });
      await resync(); // caps and safety settings are baked into native specs
    },

    stats() {
      return computeStats(get().logs, getDeps().now());
    },

    capabilities() {
      const { device, permissions } = get();
      const motion = permissions?.motion ?? 'undetermined';
      return {
        pedometerAvailable: device?.pedometerAvailable ?? false,
        motionPermission: motion === 'unavailable' ? 'denied' : motion,
      };
    },
  };
});
