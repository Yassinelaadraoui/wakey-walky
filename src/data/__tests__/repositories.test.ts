/**
 * Runs the real SQL against Node's built-in SQLite (same dialect as expo-sqlite).
 */
import { createAlarm } from '../../domain/alarm/alarmFactory';
import { migrate, MIGRATIONS, SqlDb, SqlValue } from '../db';
import { AlarmRepository, DEFAULT_APP_SETTINGS, SettingsRepository, WakeLogRepository } from '../repositories';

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

describe('migrations', () => {
  it('runs all migrations once and is idempotent', async () => {
    const db = memoryDb();
    expect(await migrate(db)).toBe(MIGRATIONS.length);
    expect(await migrate(db)).toBe(MIGRATIONS.length);
  });
});

describe('AlarmRepository', () => {
  it('round-trips alarms including nested JSON fields', async () => {
    const db = memoryDb();
    await migrate(db);
    const repo = new AlarmRepository(db);
    const a = createAlarm('a1', 100, {
      hour: 6, minute: 45, label: 'Gym', repeat: { kind: 'weekly', days: [1, 3, 5] },
      escalation: { speed: 'fast', skipToWar: true }, enabled: false, flashEnabled: false, dismissMethod: 'math',
    });
    await repo.upsert(a);
    expect(await repo.get('a1')).toEqual(a);
  });

  it('lists in time order, updates in place and deletes', async () => {
    const db = memoryDb();
    await migrate(db);
    const repo = new AlarmRepository(db);
    await repo.upsert(createAlarm('late', 1, { hour: 9 }));
    await repo.upsert(createAlarm('early', 2, { hour: 5 }));
    expect((await repo.list()).map((a) => a.id)).toEqual(['early', 'late']);
    await repo.upsert(createAlarm('late', 1, { hour: 4 }));
    expect((await repo.list()).map((a) => a.id)).toEqual(['late', 'early']);
    await repo.remove('late');
    expect((await repo.list()).map((a) => a.id)).toEqual(['early']);
    expect(await repo.get('nope')).toBeNull();
  });
});

describe('WakeLogRepository', () => {
  it('stores logs idempotently and filters by time', async () => {
    const db = memoryDb();
    await migrate(db);
    const repo = new WakeLogRepository(db);
    const log = { id: 'w1', alarmId: 'a', firedAt: 1000, dismissedAt: 2000, stepsTaken: 50, rejectedSteps: 2, stageReached: 'war' as const, outcome: 'goal' as const };
    await repo.add(log);
    await repo.add(log);
    await repo.add({ ...log, id: 'w2', firedAt: 5000 });
    expect(await repo.list()).toHaveLength(2);
    expect(await repo.list(3000)).toEqual([{ ...log, id: 'w2', firedAt: 5000 }]);
  });
});

describe('SettingsRepository', () => {
  it('returns safe defaults, then persists patches', async () => {
    const db = memoryDb();
    await migrate(db);
    const repo = new SettingsRepository(db);
    expect(await repo.load()).toEqual(DEFAULT_APP_SETTINGS);
    expect(DEFAULT_APP_SETTINGS.autoStopEnabled).toBe(true);
    expect(DEFAULT_APP_SETTINGS.fullVolumeOptIn).toBe(false);
    await repo.save({ globalMaxVolume: 0.5, onboardingDone: true });
    expect(await repo.load()).toMatchObject({ globalMaxVolume: 0.5, onboardingDone: true, autoStopMinutes: 15 });
  });

  it('ignores corrupted values of the wrong type', async () => {
    const db = memoryDb();
    await migrate(db);
    await db.runAsync('INSERT INTO settings (key, value_json) VALUES (?, ?)', ['autoStopEnabled', '"yes"']);
    expect((await new SettingsRepository(db).load()).autoStopEnabled).toBe(true);
  });
});
