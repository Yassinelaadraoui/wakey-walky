import { nextOccurrenceIgnoringEnabled } from '../domain/alarm/schedule';
import { Weekday } from '../domain/alarm/types';
import { gainAt } from '../domain/escalation/timeline';
import { EscalationPlan } from '../domain/escalation/types';
import { reduceSession, RingEvent, RingSessionState, startSession } from '../domain/ring/session';
import { WakeLog } from '../domain/stats/stats';
import {
  DeviceInfo,
  NativeAlarmSpec,
  NativeRingConfig,
  PermissionKind,
  PermissionState,
  PermissionStatus,
  RingSnapshot,
  ScheduledInfo,
  Subscription,
  WalkUpNative,
} from './types';

/**
 * Pure-JS stand-in for the native modules. Runs the real domain state machine
 * on a timer, produces no sound, and lets the dev UI inject fake steps. Used in
 * Expo Go, on web and in tests. Production builds use the native modules.
 */
export class SimulatorNative implements WalkUpNative {
  readonly kind = 'simulator' as const;

  private session: RingSessionState | null = null;
  private plan: EscalationPlan | null = null;
  private config: NativeRingConfig | null = null;
  private startedAt = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  private listeners = new Set<(s: RingSnapshot) => void>();
  private pendingLogs: WakeLog[] = [];
  private steps = 0;
  private permissions: PermissionStatus = {
    motion: 'undetermined',
    notifications: 'undetermined',
    exactAlarms: 'granted',
    fullScreenIntent: 'granted',
    batteryOptimization: 'undetermined',
    alarmKit: 'unavailable',
    criticalAlerts: 'unavailable',
  };

  constructor(private readonly now: () => number = Date.now, private readonly tickMs = 250) {}

  async syncAlarms(alarms: NativeAlarmSpec[]): Promise<ScheduledInfo[]> {
    const now = new Date(this.now());
    return alarms.flatMap((a) => {
      const repeat = a.days.length ? { kind: 'weekly' as const, days: a.days as Weekday[] } : { kind: 'once' as const };
      const next = nextOccurrenceIgnoringEnabled({ hour: a.hour, minute: a.minute, repeat }, now);
      return next ? [{ alarmId: a.id, nextFireAt: next.getTime(), mechanism: 'simulator' as const }] : [];
    });
  }

  async getActiveSession(): Promise<RingSnapshot | null> {
    return this.snapshot();
  }

  async startPreview(spec: NativeAlarmSpec, config: NativeRingConfig): Promise<void> {
    this.begin(spec, config, true);
  }

  async ringNow(spec: NativeAlarmSpec, config: NativeRingConfig): Promise<void> {
    this.begin(spec, config, false);
  }

  async submitMathSolved(required: number) {
    this.dispatch({ type: 'math_solved', required });
  }

  async emergencyStop(heldMs: number) {
    this.dispatch({ type: 'emergency_hold', heldMs });
  }

  async dismissPreview() {
    this.dispatch({ type: 'preview_dismiss' });
  }

  async acknowledgeEnd() {
    this.session = null;
    this.plan = null;
  }

  addSessionListener(listener: (s: RingSnapshot) => void): Subscription {
    this.listeners.add(listener);
    return { remove: () => this.listeners.delete(listener) };
  }

  async scheduleTestAlarm(spec: NativeAlarmSpec, config: NativeRingConfig, delayMs: number): Promise<number> {
    setTimeout(() => this.begin(spec, config, false), delayMs);
    return Date.now() + delayMs;
  }

  async getDiagnostics(): Promise<string> {
    return 'Dev simulator: alarms only ring while the app is open. Install a development build for real alarms.';
  }

  async clearDiagnostics(): Promise<void> {}

  async consumeWakeLogs(): Promise<WakeLog[]> {
    const logs = this.pendingLogs;
    this.pendingLogs = [];
    return logs;
  }

  async getDeviceInfo(): Promise<DeviceInfo> {
    return { platform: 'web', osVersion: 'simulator', pedometerAvailable: true, alarmKitAvailable: false, manufacturer: null, isSimulator: true };
  }

  async getPermissions(): Promise<PermissionStatus> {
    return { ...this.permissions };
  }

  async requestPermission(kind: PermissionKind): Promise<PermissionState> {
    if (this.permissions[kind] !== 'unavailable') this.permissions[kind] = 'granted';
    return this.permissions[kind];
  }

  async openSystemSettings(): Promise<void> {}

  simulateSteps(count: number): void {
    this.steps += count;
    this.dispatch({ type: 'steps', accepted: this.steps, rejected: 0 });
  }

  /** Test hook: advance the session clock without real timers. */
  tick(): void {
    if (!this.session) return;
    this.dispatch({ type: 'tick', elapsedMs: this.now() - this.startedAt });
  }

  private begin(spec: NativeAlarmSpec, config: NativeRingConfig, preview: boolean) {
    this.stopTimer();
    this.steps = 0;
    this.startedAt = this.now();
    this.plan = { ...spec.plan, seed: this.startedAt >>> 0 };
    this.config = config;
    this.session = startSession({
      alarmId: spec.id,
      firedAt: this.startedAt,
      stepGoal: spec.stepGoal,
      dismissMethod: spec.dismissMethod,
      plan: this.plan,
      preview,
    });
    this.emit();
    if (this.tickMs > 0) this.timer = setInterval(() => this.tick(), this.tickMs);
  }

  private dispatch(e: RingEvent) {
    if (!this.session || !this.plan || !this.config) return;
    const before = this.session;
    this.session = reduceSession(before, e, this.plan, this.config.safety);
    if (this.session === before) return;
    if (this.session.status === 'victory' || this.session.status === 'stopped') {
      this.stopTimer();
      const s = this.session;
      if (s.outcome) {
        this.pendingLogs.push({
          id: `${s.alarmId}-${s.firedAt}`,
          alarmId: s.alarmId,
          firedAt: s.firedAt,
          dismissedAt: s.endedAt ?? this.now(),
          stepsTaken: s.steps,
          rejectedSteps: s.rejectedSteps,
          stageReached: s.stageReached,
          outcome: s.outcome,
        });
      }
    }
    this.emit();
  }

  private snapshot(): RingSnapshot | null {
    if (!this.session || !this.plan) return null;
    return { ...this.session, gain: gainAt(this.plan, this.session.elapsedMs) };
  }

  private emit() {
    const snap = this.snapshot();
    if (snap) this.listeners.forEach((l) => l(snap));
  }

  private stopTimer() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
