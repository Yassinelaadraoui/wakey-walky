import * as SQLite from 'expo-sqlite';
import { migrate, SqlDb } from './db';
import { AlarmRepository, SettingsRepository, WakeLogRepository } from './repositories';

export interface Repositories {
  alarms: AlarmRepository;
  wakeLogs: WakeLogRepository;
  settings: SettingsRepository;
}

let pending: Promise<Repositories> | null = null;

/** Opens (once) the app database, runs migrations and returns the repositories. */
export function getRepositories(): Promise<Repositories> {
  if (!pending) {
    pending = (async () => {
      const raw = await SQLite.openDatabaseAsync('walkup.db');
      await raw.execAsync('PRAGMA journal_mode = WAL;');
      const db: SqlDb = {
        execAsync: (sql) => raw.execAsync(sql),
        runAsync: (sql, params) => raw.runAsync(sql, params),
        getAllAsync: (sql, params) => raw.getAllAsync(sql, params),
        getFirstAsync: (sql, params) => raw.getFirstAsync(sql, params),
      };
      await migrate(db);
      return {
        alarms: new AlarmRepository(db),
        wakeLogs: new WakeLogRepository(db),
        settings: new SettingsRepository(db),
      };
    })();
  }
  return pending;
}
