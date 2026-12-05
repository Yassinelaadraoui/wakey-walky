import { migrate, SqlDb, SqlValue } from '../../../data/db';
import { AlarmRepository, SettingsRepository, WakeLogRepository } from '../../../data/repositories';
import { RepeatPresets } from '../../../domain/alarm/types';
import { SimulatorNative } from '../../../platform/simulator';
import { setDeps } from '../../deps';
import { useAppStore } from '../appStore';
import { ringConfig, specFor } from '../planning';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { DatabaseSync } = require('node:sqlite');

function memoryDb(): SqlDb {
  const d = new DatabaseSync(':memory:');
  return {
    execAsync: async (sql: string) => void d.exec(sql),
    runAsync: async (sql: string, params: SqlValue[]) => d.prepare(sql).run(...params),
    getAllAsync: async <T,>(sql: string, params: SqlValue[]) => d.prepare(sql).all(...params) as T[],
    getFirstAsync: async <T,>(sql: string, params: SqlValue[]) => (d.prepare(sql).get(...params) ?? null) as T | null,
  };
}

let now = new Date(2026, 11, 7, 6, 0).getTime();
let sim: SimulatorNative;

beforeEach(async () => {
  const db = memoryDb();
  await migrate(db);
  const repos = { alarms: new AlarmRepository(db), wakeLogs: new WakeLogRepository(db), settings: new SettingsRepository(db) };
  sim = new SimulatorNative(() => now, 0);
  let n = 0;
  setDeps({ repos: async () => repos, native: sim, now: () => now, newId: () => `id${n++}` });
  useAppStore.setState(useAppStore.getInitialState(), true);
  await useAppStore.getState().init();
});

const store = () => useAppStore.getState();

describe('app store', () => {
  it('creates, schedules, duplicates and deletes alarms', async () => {
    await store().requestPermission('motion');
    const a = { ...store().newAlarm(), hour: 6, minute: 30, repeat: RepeatPresets.daily };
    expect(await store().saveAlarm(a)).toEqual({ ok: true });
    expect(store().alarms).toHaveLength(1);
    expect(new Date(store().scheduled[a.id].nextFireAt)).toEqual(new Date(2026, 11, 7, 6, 30));

    await store().duplicate(a.id);
    expect(store().alarms).toHaveLength(2);
    await store().toggle(a.id, false);
    expect(store().scheduled[a.id]).toBeUndefined();
    await store().deleteAlarm(a.id);
    expect(store().alarms.map((x) => x.id)).toEqual(['id1']);
  });

  it('refuses to save a step alarm that cannot be dismissed, and defaults new alarms to math', async () => {
    // Motion permission not granted yet.
    const fresh = store().newAlarm();
    expect(fresh.dismissMethod).toBe('math');
    const result = await store().saveAlarm({ ...fresh, dismissMethod: 'steps' });
    expect(result).toEqual({ ok: false, dismiss: { ok: false, reason: 'motion_permission_needed' } });
    expect(store().alarms).toHaveLength(0);
    // Disabled step alarms may be saved (they won't ring).
    expect(await store().saveAlarm({ ...fresh, dismissMethod: 'steps', enabled: false })).toEqual({ ok: true });
  });

  it('rejects invalid alarms', async () => {
    const result = await store().saveAlarm({ ...store().newAlarm(), stepGoal: 2 });
    expect(result).toEqual({ ok: false, errors: ['step_goal_out_of_range'] });
  });

  it('imports wake logs from native, updates stats and disables one-time alarms', async () => {
    await store().requestPermission('motion');
    const a = { ...store().newAlarm(), repeat: RepeatPresets.once, stepGoal: 10 };
    await store().saveAlarm(a);
    await sim.ringNow(specFor(a, store().settings), ringConfig(store().settings));
    now += 30_000;
    sim.tick();
    sim.simulateSteps(10);
    await store().refreshLogs();
    expect(store().logs).toHaveLength(1);
    expect(store().stats()).toMatchObject({ successfulWakeUps: 1, currentStreak: 1, averageSteps: 10 });
    expect(store().alarms[0].enabled).toBe(false);
  });

  it('persists settings', async () => {
    await store().updateSettings({ globalMaxVolume: 0.4, onboardingDone: true });
    useAppStore.setState(useAppStore.getInitialState(), true);
    await store().init();
    expect(store().settings).toMatchObject({ globalMaxVolume: 0.4, onboardingDone: true });
  });

  it('surfaces a native scheduling failure instead of failing silently', async () => {
    await store().requestPermission('motion');
    jest.spyOn(sim, 'syncAlarms').mockRejectedValueOnce(new Error('boom'));
    const a = { ...store().newAlarm(), hour: 6, minute: 30, repeat: RepeatPresets.daily };
    await store().saveAlarm(a);
    expect(store().syncError).toBe('boom');
    expect(store().scheduled).toEqual({});
    await store().toggle(a.id, true);
    expect(store().syncError).toBeNull();
  });

  it('schedules a test alarm through the native layer', async () => {
    const spy = jest.spyOn(sim, 'scheduleTestAlarm');
    const at = await store().scheduleTestAlarm(60_000);
    expect(at).toBeGreaterThan(0);
    expect(spy.mock.calls[0][0]).toMatchObject({ id: 'test-alarm', stepGoal: 20 });
    expect(spy.mock.calls[0][2]).toBe(60_000);
  });
});
