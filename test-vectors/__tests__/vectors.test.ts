/**
 * Shared test vectors for the Kotlin and Swift ports of the domain logic.
 * Run `npm run test-vectors` to regenerate after an intentional change; the
 * normal test run fails if JS output drifts from the committed vectors, and the
 * native JUnit / XCTest suites (Milestones 4-5) assert against the same files.
 */
import * as fs from 'fs';
import * as path from 'path';
import { createAlarm } from '../../src/domain/alarm/alarmFactory';
import { upcomingOccurrences } from '../../src/domain/alarm/schedule';
import { RepeatPresets } from '../../src/domain/alarm/types';
import { buildEscalationPlan } from '../../src/domain/escalation/plan';
import { scheduleEvents } from '../../src/domain/escalation/scheduler';
import { gainAt } from '../../src/domain/escalation/timeline';
import { mulberry32 } from '../../src/domain/shared/rng';

const dir = path.join(__dirname, '..');
const write = process.env.WRITE_VECTORS === '1';

function check(name: string, data: unknown) {
  const file = path.join(dir, name);
  const json = JSON.stringify(data, null, 1) + '\n';
  if (write) fs.writeFileSync(file, json);
  expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual(JSON.parse(json));
}

const isLondon = process.env.TZ === 'Europe/London';
(isLondon ? it : it.skip)('schedule vectors (Europe/London, across both DST changes)', () => {
  const now = new Date('2027-03-20T12:00:00Z');
  const cases = [
    { name: 'daily_0700', alarm: { hour: 7, minute: 0, repeat: RepeatPresets.daily } },
    { name: 'weekdays_0630', alarm: { hour: 6, minute: 30, repeat: RepeatPresets.weekdays } },
    { name: 'daily_0130_dst_gap', alarm: { hour: 1, minute: 30, repeat: RepeatPresets.daily } },
    { name: 'mon_wed_fri_2345', alarm: { hour: 23, minute: 45, repeat: { kind: 'weekly' as const, days: [1, 3, 5] as (0|1|2|3|4|5|6)[] } } },
    { name: 'once_0900', alarm: { hour: 9, minute: 0, repeat: RepeatPresets.once } },
  ];
  check('schedule.json', {
    timeZone: 'Europe/London',
    now: now.toISOString(),
    cases: cases.map((c) => ({
      ...c,
      next: upcomingOccurrences(createAlarm('x', 0, c.alarm), now, 12).map((d) => d.toISOString()),
    })),
  });
});

it('rng vectors (mulberry32)', () => {
  const r = mulberry32(42);
  check('rng.json', { seed: 42, values: Array.from({ length: 20 }, () => r()) });
});

it('escalation vectors', () => {
  const plans = {
    normal_seed42: buildEscalationPlan({ escalation: { speed: 'normal', skipToWar: false }, masterCap: 0.7, seed: 42, flashEnabled: true }),
    fast_seed7: buildEscalationPlan({ escalation: { speed: 'fast', skipToWar: false }, masterCap: 1, seed: 7, flashEnabled: false }),
    war_seed1: buildEscalationPlan({ escalation: { speed: 'normal', skipToWar: true }, masterCap: 0.8, seed: 1, flashEnabled: true }),
  };
  check('escalation.json', Object.fromEntries(Object.entries(plans).map(([k, plan]) => [k, {
    plan,
    gain: Array.from({ length: 41 }, (_, i) => [i * 15_000, Math.round(gainAt(plan, i * 15_000) * 1e6) / 1e6]),
    events: scheduleEvents(plan, 6 * 60_000),
  }])));
});
