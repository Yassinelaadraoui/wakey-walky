import { createAlarm, duplicateAlarm, clampStepGoal, validateAlarm } from '../alarmFactory';
import {
  afterRing,
  describeRepeat,
  formatCountdown,
  nextAlarm,
  nextOccurrence,
  upcomingOccurrences,
} from '../schedule';
import { RepeatPresets } from '../types';

// Tests run with TZ=Europe/London (see package.json). Some tests switch TZ explicitly.
const local = (y: number, mo: number, d: number, h = 0, mi = 0) => new Date(y, mo - 1, d, h, mi);
const iso = (d: Date | null) => (d ? d.toISOString() : null);

const alarm = (overrides = {}) => createAlarm('a', 0, overrides);

describe('nextOccurrence', () => {
  it('fires later today when the time has not passed', () => {
    const now = local(2026, 12, 7, 6, 0); // Monday 06:00
    const next = nextOccurrence(alarm({ hour: 7, minute: 30, repeat: RepeatPresets.once }), now);
    expect(next).toEqual(local(2026, 12, 7, 7, 30));
  });

  it('fires tomorrow when the time already passed today', () => {
    const now = local(2026, 12, 7, 8, 0);
    expect(nextOccurrence(alarm({ hour: 7, minute: 30, repeat: RepeatPresets.once }), now)).toEqual(local(2026, 12, 8, 7, 30));
  });

  it('treats an alarm set for exactly now as next occurrence (strictly after now)', () => {
    const now = local(2026, 12, 7, 7, 30);
    expect(nextOccurrence(alarm({ hour: 7, minute: 30, repeat: RepeatPresets.daily }), now)).toEqual(local(2026, 12, 8, 7, 30));
  });

  it('skips the weekend for weekday alarms', () => {
    const friday = local(2026, 12, 11, 9, 0);
    expect(nextOccurrence(alarm({ hour: 7, minute: 0, repeat: RepeatPresets.weekdays }), friday)).toEqual(local(2026, 12, 14, 7, 0));
  });

  it('handles custom days, wrapping to the same weekday next week', () => {
    const wedAfter = local(2026, 12, 9, 10, 0); // Wednesday after the alarm
    const a = alarm({ hour: 7, minute: 0, repeat: { kind: 'weekly', days: [3] } });
    expect(nextOccurrence(a, wedAfter)).toEqual(local(2026, 12, 16, 7, 0));
  });

  it('returns null when disabled or when weekly has no days', () => {
    const now = local(2026, 12, 7);
    expect(nextOccurrence(alarm({ enabled: false }), now)).toBeNull();
    expect(nextOccurrence(alarm({ repeat: { kind: 'weekly', days: [] } }), now)).toBeNull();
  });

  it('crosses month and year boundaries', () => {
    expect(nextOccurrence(alarm({ hour: 6, minute: 0, repeat: RepeatPresets.daily }), local(2026, 12, 31, 23, 0))).toEqual(local(2027, 1, 1, 6, 0));
  });
});

const describeLondon = process.env.TZ === 'Europe/London' ? describe : describe.skip;

describeLondon('DST (Europe/London)', () => {
  it('spring forward: 01:30 does not exist on 2027-03-28, fires right after the gap', () => {
    const now = local(2027, 3, 27, 22, 0);
    const next = nextOccurrence(alarm({ hour: 1, minute: 30, repeat: RepeatPresets.daily }), now)!;
    // 01:30 GMT doesn't exist; clocks go 01:00 GMT -> 02:00 BST. Fires at 02:30 BST = 01:30 UTC.
    expect(next.toISOString()).toBe('2027-03-28T01:30:00.000Z');
    expect(next.getHours()).toBe(2);
  });

  it('spring forward: a 07:00 alarm still fires at 07:00 local (06:00 UTC) after the change', () => {
    const next = nextOccurrence(alarm({ hour: 7, minute: 0, repeat: RepeatPresets.daily }), local(2027, 3, 27, 22, 0))!;
    expect(next.getHours()).toBe(7);
    expect(next.toISOString()).toBe('2027-03-28T06:00:00.000Z');
  });

  it('fall back: 01:30 happens twice on 2027-10-31, fires at the first one', () => {
    const next = nextOccurrence(alarm({ hour: 1, minute: 30, repeat: RepeatPresets.daily }), local(2027, 10, 30, 22, 0))!;
    expect(next.toISOString()).toBe('2027-10-31T00:30:00.000Z'); // 01:30 BST
  });

  it('a daily alarm keeps the same wall-clock time across the DST change', () => {
    const a = alarm({ hour: 7, minute: 0, repeat: RepeatPresets.daily });
    const times = upcomingOccurrences(a, local(2027, 10, 29, 12), 4);
    expect(times.map((t) => t.getHours())).toEqual([7, 7, 7, 7]);
    expect(times.map((t) => t.getUTCHours())).toEqual([6, 7, 7, 7]); // Oct 30 BST, then GMT from Oct 31
  });
});

describe('time zone change', () => {
  // Jest can't switch TZ inside a worker, so `npm run test:tz` runs this suite
  // under several zones. Each zone asserts its own expected instant.
  const expectedByZone: Record<string, string> = {
    'Europe/London': '2026-12-08T07:00:00.000Z',
    // 12:00Z is exactly 07:00 in New York; strictly-after means tomorrow.
    'America/New_York': '2026-12-08T12:00:00.000Z',
    'Asia/Tokyo': '2026-12-07T22:00:00.000Z', // 21:00 JST now, rings 07:00 JST Dec 8,
    'Australia/Lord_Howe': '2026-12-07T20:00:00.000Z', // UTC+11 in December
  };

  it(`keeps 07:00 local wall-clock time in ${process.env.TZ}`, () => {
    const expected = expectedByZone[process.env.TZ ?? ''];
    if (!expected) return; // zone not covered by this table
    const a = alarm({ hour: 7, minute: 0, repeat: RepeatPresets.daily });
    expect(iso(nextOccurrence(a, new Date('2026-12-07T12:00:00Z')))).toBe(expected);
  });
});

describe('upcomingOccurrences', () => {
  it('returns N future instants for repeating alarms', () => {
    const a = alarm({ hour: 7, minute: 0, repeat: RepeatPresets.weekdays });
    const list = upcomingOccurrences(a, local(2026, 12, 11, 8), 3); // Friday after alarm
    expect(list).toEqual([local(2026, 12, 14, 7), local(2026, 12, 15, 7), local(2026, 12, 16, 7)]);
  });

  it('returns at most one instant for one-time alarms', () => {
    expect(upcomingOccurrences(alarm({ repeat: RepeatPresets.once }), local(2026, 12, 7), 5)).toHaveLength(1);
  });
});

describe('nextAlarm', () => {
  it('picks the soonest enabled alarm', () => {
    const now = local(2026, 12, 7, 6, 0);
    const a = alarm({ id: 'a', hour: 8, minute: 0, repeat: RepeatPresets.daily });
    const b = { ...alarm({ hour: 6, minute: 30, repeat: RepeatPresets.daily }), id: 'b' };
    const c = { ...alarm({ hour: 6, minute: 10, repeat: RepeatPresets.daily, enabled: false }), id: 'c' };
    expect(nextAlarm([a, b, c], now)?.alarm.id).toBe('b');
    expect(nextAlarm([], now)).toBeNull();
  });
});

describe('formatting', () => {
  it('formats the countdown', () => {
    expect(formatCountdown(30_000)).toBe('rings in less than a minute');
    expect(formatCountdown(5 * 60_000)).toBe('rings in 5m');
    expect(formatCountdown((7 * 60 + 32) * 60_000 + 59_000)).toBe('rings in 7h 32m');
    expect(formatCountdown((50 * 60) * 60_000)).toBe('rings in 2d 2h');
  });

  it('describes repeat rules', () => {
    expect(describeRepeat(RepeatPresets.once)).toBe('Once');
    expect(describeRepeat(RepeatPresets.daily)).toBe('Every day');
    expect(describeRepeat(RepeatPresets.weekdays)).toBe('Weekdays');
    expect(describeRepeat(RepeatPresets.weekends)).toBe('Weekends');
    expect(describeRepeat({ kind: 'weekly', days: [5, 1, 0, 3] })).toBe('Mon, Wed, Fri, Sun');
  });
});

describe('alarm factory', () => {
  it('defaults to a 50-step goal, normal escalation and a safe volume', () => {
    const a = createAlarm('x', 1);
    expect(a.stepGoal).toBe(50);
    expect(a.escalation).toEqual({ speed: 'normal', skipToWar: false });
    expect(a.maxVolume).toBeLessThanOrEqual(0.7);
    expect(validateAlarm(a)).toEqual([]);
  });

  it('duplicates with a fresh id and independent nested objects', () => {
    const a = createAlarm('x', 1, { label: 'Gym', repeat: { kind: 'weekly', days: [1, 3] } });
    const b = duplicateAlarm(a, 'y', 2);
    expect(b.id).toBe('y');
    expect(b.label).toBe('Gym (copy)');
    expect(b.repeat).toEqual(a.repeat);
    (b.repeat as { days: number[] }).days.push(5);
    expect(a.repeat).toEqual({ kind: 'weekly', days: [1, 3] });
  });

  it('clamps and validates the step goal', () => {
    expect(clampStepGoal(3)).toBe(10);
    expect(clampStepGoal(5000)).toBe(1000);
    expect(clampStepGoal(NaN)).toBe(50);
    expect(validateAlarm(createAlarm('x', 1, { stepGoal: 5 }))).toContain('step_goal_out_of_range');
    expect(validateAlarm(createAlarm('x', 1, { hour: 24 }))).toContain('invalid_time');
    expect(validateAlarm(createAlarm('x', 1, { maxVolume: 0 }))).toContain('invalid_volume');
  });

  it('one-time alarms disable themselves after ringing; repeating ones stay on', () => {
    expect(afterRing(createAlarm('x', 1, { repeat: RepeatPresets.once })).enabled).toBe(false);
    expect(afterRing(createAlarm('x', 1, { repeat: RepeatPresets.daily })).enabled).toBe(true);
  });
});
