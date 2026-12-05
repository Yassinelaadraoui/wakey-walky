import { Alarm, DismissMethod, EscalationSettings, Repeat } from '../domain/alarm/types';
import { DEFAULT_SAFETY_SETTINGS, SafetySettings } from '../domain/safety/safety';
import { WakeLog } from '../domain/stats/stats';
import { SqlDb, SqlValue } from './db';

interface AlarmRow {
  id: string;
  hour: number;
  minute: number;
  repeat_json: string;
  label: string;
  enabled: number;
  step_goal: number;
  escalation_json: string;
  max_volume: number;
  flash_enabled: number;
  dismiss_method: string;
  created_at: number;
  updated_at: number;
}

export function alarmToRow(a: Alarm): SqlValue[] {
  return [
    a.id, a.hour, a.minute, JSON.stringify(a.repeat), a.label, a.enabled ? 1 : 0, a.stepGoal,
    JSON.stringify(a.escalation), a.maxVolume, a.flashEnabled ? 1 : 0, a.dismissMethod, a.createdAt, a.updatedAt,
  ];
}

export function rowToAlarm(r: AlarmRow): Alarm {
  return {
    id: r.id,
    hour: r.hour,
    minute: r.minute,
    repeat: JSON.parse(r.repeat_json) as Repeat,
    label: r.label,
    enabled: !!r.enabled,
    stepGoal: r.step_goal,
    escalation: JSON.parse(r.escalation_json) as EscalationSettings,
    maxVolume: r.max_volume,
    flashEnabled: !!r.flash_enabled,
    dismissMethod: r.dismiss_method as DismissMethod,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export class AlarmRepository {
  constructor(private readonly db: SqlDb) {}

  async list(): Promise<Alarm[]> {
    const rows = await this.db.getAllAsync<AlarmRow>('SELECT * FROM alarms ORDER BY hour, minute, created_at', []);
    return rows.map(rowToAlarm);
  }

  async get(id: string): Promise<Alarm | null> {
    const row = await this.db.getFirstAsync<AlarmRow>('SELECT * FROM alarms WHERE id = ?', [id]);
    return row ? rowToAlarm(row) : null;
  }

  async upsert(alarm: Alarm): Promise<void> {
    await this.db.runAsync(
      `INSERT OR REPLACE INTO alarms (id, hour, minute, repeat_json, label, enabled, step_goal, escalation_json,
         max_volume, flash_enabled, dismiss_method, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      alarmToRow(alarm),
    );
  }

  async remove(id: string): Promise<void> {
    await this.db.runAsync('DELETE FROM alarms WHERE id = ?', [id]);
  }
}

interface WakeLogRow {
  id: string;
  alarm_id: string;
  fired_at: number;
  dismissed_at: number;
  steps_taken: number;
  rejected_steps: number;
  stage_reached: string;
  outcome: string;
}

export class WakeLogRepository {
  constructor(private readonly db: SqlDb) {}

  async add(log: WakeLog): Promise<void> {
    // INSERT OR IGNORE: native may hand us the same log twice (import is idempotent).
    await this.db.runAsync(
      `INSERT OR IGNORE INTO wake_logs (id, alarm_id, fired_at, dismissed_at, steps_taken, rejected_steps, stage_reached, outcome)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [log.id, log.alarmId, log.firedAt, log.dismissedAt, log.stepsTaken, log.rejectedSteps, log.stageReached, log.outcome],
    );
  }

  async list(sinceMs = 0): Promise<WakeLog[]> {
    const rows = await this.db.getAllAsync<WakeLogRow>('SELECT * FROM wake_logs WHERE fired_at >= ? ORDER BY fired_at', [sinceMs]);
    return rows.map((r) => ({
      id: r.id,
      alarmId: r.alarm_id,
      firedAt: r.fired_at,
      dismissedAt: r.dismissed_at,
      stepsTaken: r.steps_taken,
      rejectedSteps: r.rejected_steps,
      stageReached: r.stage_reached as WakeLog['stageReached'],
      outcome: r.outcome as WakeLog['outcome'],
    }));
  }
}

export interface AppSettings extends SafetySettings {
  onboardingDone: boolean;
}

export const DEFAULT_APP_SETTINGS: AppSettings = { ...DEFAULT_SAFETY_SETTINGS, onboardingDone: false };

export class SettingsRepository {
  constructor(private readonly db: SqlDb) {}

  async load(): Promise<AppSettings> {
    const rows = await this.db.getAllAsync<{ key: string; value_json: string }>('SELECT key, value_json FROM settings', []);
    const stored = Object.fromEntries(rows.map((r) => [r.key, JSON.parse(r.value_json)]));
    // Unknown keys are ignored; missing keys fall back to defaults (safe for new settings).
    const result: AppSettings = { ...DEFAULT_APP_SETTINGS };
    for (const key of Object.keys(DEFAULT_APP_SETTINGS) as (keyof AppSettings)[]) {
      if (key in stored && typeof stored[key] === typeof DEFAULT_APP_SETTINGS[key]) {
        (result as unknown as Record<string, unknown>)[key] = stored[key];
      }
    }
    return result;
  }

  async save(patch: Partial<AppSettings>): Promise<void> {
    for (const [key, value] of Object.entries(patch)) {
      await this.db.runAsync('INSERT OR REPLACE INTO settings (key, value_json) VALUES (?, ?)', [key, JSON.stringify(value)]);
    }
  }
}
