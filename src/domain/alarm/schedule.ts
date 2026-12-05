import { Alarm, ALL_DAYS, Repeat, Weekday, WEEKDAYS, WEEKEND } from './types';

/**
 * Alarm scheduling rules.
 *
 * Alarms are stored as local wall-clock time plus a repeat rule. The next fire
 * instant is always recomputed from "now" in the device's current time zone, so
 * DST shifts and travel are handled by recomputation rather than by stored UTC
 * instants. The native schedulers (Kotlin java.time / Swift Calendar) implement
 * the same rules and are checked against test-vectors/schedule.json.
 *
 * DST rules:
 *  - Spring forward gap (e.g. 01:30 doesn't exist): fire at the first valid
 *    instant after the gap (JS Date normalises 01:30 -> 02:30).
 *  - Fall back overlap (e.g. 01:30 happens twice): fire at the first one.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

/** Build the local wall-clock instant for the given calendar day + time. */
function atLocalTime(year: number, month: number, day: number, hour: number, minute: number): Date {
  const d = new Date(year, month, day, hour, minute, 0, 0);
  // JS resolves a nonexistent local time (spring-forward gap) by moving it forward,
  // which is the behaviour we want. For an ambiguous time (fall back) V8 picks the
  // earlier instant, also what we want.
  return d;
}

function isDayAllowed(repeat: Repeat, weekday: Weekday): boolean {
  if (repeat.kind === 'once') return true;
  return repeat.days.includes(weekday);
}

/**
 * Next fire instant strictly after `now`, or null when the alarm is disabled or
 * has a weekly repeat with no days.
 */
export function nextOccurrence(alarm: Pick<Alarm, 'hour' | 'minute' | 'repeat' | 'enabled'>, now: Date): Date | null {
  if (!alarm.enabled) return null;
  return nextOccurrenceIgnoringEnabled(alarm, now);
}

export function nextOccurrenceIgnoringEnabled(
  alarm: Pick<Alarm, 'hour' | 'minute' | 'repeat'>,
  now: Date,
): Date | null {
  if (alarm.repeat.kind === 'weekly' && alarm.repeat.days.length === 0) return null;
  // Check today plus the next 7 days (8 candidates covers "same weekday next week").
  for (let offset = 0; offset <= 7; offset++) {
    const candidateDay = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset, 12, 0, 0, 0);
    const weekday = candidateDay.getDay() as Weekday;
    if (!isDayAllowed(alarm.repeat, weekday)) continue;
    const fire = atLocalTime(
      candidateDay.getFullYear(),
      candidateDay.getMonth(),
      candidateDay.getDate(),
      alarm.hour,
      alarm.minute,
    );
    if (fire.getTime() > now.getTime()) return fire;
  }
  return null;
}

/**
 * The next `count` fire instants, used by the iOS notification fallback which
 * must pre-schedule a rolling window (the OS caps pending notifications at 64).
 */
export function upcomingOccurrences(
  alarm: Pick<Alarm, 'hour' | 'minute' | 'repeat' | 'enabled'>,
  now: Date,
  count: number,
): Date[] {
  const result: Date[] = [];
  if (!alarm.enabled) return result;
  let cursor = now;
  while (result.length < count) {
    const next = nextOccurrenceIgnoringEnabled(alarm, cursor);
    if (!next) break;
    result.push(next);
    if (alarm.repeat.kind === 'once') break;
    cursor = next;
  }
  return result;
}

/** The soonest-ringing enabled alarm, if any. */
export function nextAlarm<T extends Pick<Alarm, 'hour' | 'minute' | 'repeat' | 'enabled'>>(
  alarms: T[],
  now: Date,
): { alarm: T; at: Date } | null {
  let best: { alarm: T; at: Date } | null = null;
  for (const alarm of alarms) {
    const at = nextOccurrence(alarm, now);
    if (at && (!best || at.getTime() < best.at.getTime())) best = { alarm, at };
  }
  return best;
}

/** "rings in 7h 32m", "rings in 3d 2h", "rings in less than a minute". */
export function formatCountdown(ms: number): string {
  if (ms < 60_000) return 'rings in less than a minute';
  const totalMinutes = Math.floor(ms / 60_000);
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) return `rings in ${days}d ${hours}h`;
  if (hours > 0) return `rings in ${hours}h ${minutes}m`;
  return `rings in ${minutes}m`;
}

/** Human summary of a repeat rule: "Once", "Every day", "Weekdays", "Mon, Wed, Fri". */
export function describeRepeat(repeat: Repeat): string {
  if (repeat.kind === 'once') return 'Once';
  const days = [...new Set(repeat.days)].sort();
  if (days.length === 0) return 'Never';
  if (sameDays(days, ALL_DAYS)) return 'Every day';
  if (sameDays(days, WEEKDAYS)) return 'Weekdays';
  if (sameDays(days, WEEKEND)) return 'Weekends';
  const names = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  // Present Monday-first.
  const ordered = [...days.filter((d) => d !== 0), ...days.filter((d) => d === 0)];
  return ordered.map((d) => names[d]).join(', ');
}

function sameDays(a: Weekday[], b: Weekday[]): boolean {
  return a.length === b.length && a.every((d, i) => d === b[i]);
}

/** A one-time alarm disables itself after it rings; repeating alarms stay on. */
export function afterRing<T extends Pick<Alarm, 'repeat' | 'enabled'>>(alarm: T): T {
  return alarm.repeat.kind === 'once' ? { ...alarm, enabled: false } : alarm;
}

export { DAY_MS };
