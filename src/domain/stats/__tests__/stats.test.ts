import { computeStats, WakeLog } from '../stats';

const day = (d: number, h = 7) => new Date(2026, 11, d, h, 0).getTime();
let n = 0;
const log = (d: number, outcome: WakeLog['outcome'] = 'goal', extra: Partial<WakeLog> = {}): WakeLog => ({
  id: String(n++),
  alarmId: 'a',
  firedAt: day(d),
  dismissedAt: day(d) + 120_000,
  stepsTaken: 50,
  rejectedSteps: 0,
  stageReached: 'annoyed',
  outcome,
  ...extra,
});

describe('computeStats', () => {
  it('handles no data', () => {
    expect(computeStats([], day(10))).toMatchObject({ totalWakeUps: 0, averageSteps: 0, currentStreak: 0, bestStreak: 0 });
  });

  it('averages steps and time-to-dismiss over successful wake-ups', () => {
    const s = computeStats([log(1, 'goal', { stepsTaken: 40 }), log(2, 'goal', { stepsTaken: 60, dismissedAt: day(2) + 240_000 }), log(3, 'auto_stop', { stepsTaken: 3 })], day(3, 12));
    expect(s.averageSteps).toBe(50);
    expect(s.averageTimeToDismissMs).toBe(180_000);
    expect(s.successfulWakeUps).toBe(2);
    expect(s.totalWakeUps).toBe(3);
  });

  it('counts the current streak, which survives until the end of the next day', () => {
    const logs = [log(5), log(6), log(7)];
    expect(computeStats(logs, day(7, 12)).currentStreak).toBe(3);
    expect(computeStats(logs, day(8, 6)).currentStreak).toBe(3); // today's alarm hasn't rung yet
    expect(computeStats(logs, day(9, 12)).currentStreak).toBe(0); // missed a day
  });

  it('breaks the streak on an auto-stop or emergency stop', () => {
    const logs = [log(5), log(6), log(7, 'emergency_stop')];
    expect(computeStats(logs, day(7, 12)).currentStreak).toBe(0);
    expect(computeStats(logs, day(7, 12)).bestStreak).toBe(2);
  });

  it('tracks the best streak across gaps and month boundaries', () => {
    const logs = [log(1), log(2), log(4), log(5), log(6), log(7)];
    expect(computeStats(logs, day(20)).bestStreak).toBe(4);
    const nov30 = { ...log(1), firedAt: new Date(2026, 10, 30, 7).getTime() };
    expect(computeStats([nov30, log(1), log(2)], day(2, 12)).currentStreak).toBe(3);
  });

  it('counts how often war mode was reached', () => {
    expect(computeStats([log(1, 'goal', { stageReached: 'war' }), log(2)], day(2)).warModeCount).toBe(1);
  });
});
