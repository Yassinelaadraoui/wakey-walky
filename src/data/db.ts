/**
 * Minimal async SQL surface the repositories depend on. expo-sqlite's
 * SQLiteDatabase satisfies it in the app; tests use Node's built-in sqlite.
 */
export type SqlValue = string | number | null;

export interface SqlDb {
  execAsync(sql: string): Promise<void>;
  runAsync(sql: string, params: SqlValue[]): Promise<unknown>;
  getAllAsync<T>(sql: string, params: SqlValue[]): Promise<T[]>;
  getFirstAsync<T>(sql: string, params: SqlValue[]): Promise<T | null>;
}

/** Ordered migrations. Never edit a shipped entry; append a new one. */
export const MIGRATIONS: string[] = [
  `CREATE TABLE IF NOT EXISTS alarms (
     id TEXT PRIMARY KEY NOT NULL,
     hour INTEGER NOT NULL,
     minute INTEGER NOT NULL,
     repeat_json TEXT NOT NULL,
     label TEXT NOT NULL DEFAULT '',
     enabled INTEGER NOT NULL,
     step_goal INTEGER NOT NULL,
     escalation_json TEXT NOT NULL,
     max_volume REAL NOT NULL,
     flash_enabled INTEGER NOT NULL,
     dismiss_method TEXT NOT NULL,
     created_at INTEGER NOT NULL,
     updated_at INTEGER NOT NULL
   );
   CREATE TABLE IF NOT EXISTS wake_logs (
     id TEXT PRIMARY KEY NOT NULL,
     alarm_id TEXT NOT NULL,
     fired_at INTEGER NOT NULL,
     dismissed_at INTEGER NOT NULL,
     steps_taken INTEGER NOT NULL,
     rejected_steps INTEGER NOT NULL,
     stage_reached TEXT NOT NULL,
     outcome TEXT NOT NULL
   );
   CREATE INDEX IF NOT EXISTS wake_logs_fired_at ON wake_logs(fired_at);
   CREATE TABLE IF NOT EXISTS settings (
     key TEXT PRIMARY KEY NOT NULL,
     value_json TEXT NOT NULL
   );`,
];

export async function migrate(db: SqlDb): Promise<number> {
  await db.execAsync('CREATE TABLE IF NOT EXISTS schema_version (version INTEGER NOT NULL);');
  const row = await db.getFirstAsync<{ version: number }>('SELECT version FROM schema_version LIMIT 1', []);
  let version = row?.version ?? 0;
  if (!row) await db.runAsync('INSERT INTO schema_version (version) VALUES (0)', []);
  while (version < MIGRATIONS.length) {
    await db.execAsync(MIGRATIONS[version]);
    version++;
    await db.runAsync('UPDATE schema_version SET version = ?', [version]);
  }
  return version;
}
