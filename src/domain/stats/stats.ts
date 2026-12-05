export type WakeOutcome = 'goal' | 'math' | 'auto_stop' | 'emergency_stop';

export interface WakeLog {
  id: string;
  alarmId: string;
  firedAt: number;
  dismissedAt: number;
  stepsTaken: number;
  rejectedSteps: number;
  stageReached: 'gentle' | 'annoyed' | 'alarmed' | 'war';
  outcome: WakeOutcome;
}

export interface WakeStats {
  totalWakeUps: number;
  successfulWakeUps: number;
  averageSteps: number;
  averageTimeToDismissMs: number;
  currentStreak: number;
  bestStreak: number;
  warModeCount: number;
}

const isSuccess = (o: WakeOutcome) => o === 'goal' || o === 'math';

/** Local calendar-day key, so streaks follow the user's days rather than UTC. */
function dayKey(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

function previousDayKey(key: string): string {
  const [y, m, d] = key.split('-').map(Number);
  return dayKey(new Date(y, m, d - 1, 12).getTime());
}

/**
 * A streak counts consecutive local days with at least one successful wake-up
 * and no failed one (auto/emergency stop breaks the streak). The current
 * streak survives until the end of the day after the last success.
 */
export function computeStats(logs: WakeLog[], now: number): WakeStats {
  const successes = logs.filter((l) => isSuccess(l.outcome));
  const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

  const dayStatus = new Map<string, 'ok' | 'fail'>();
  for (const l of [...logs].sort((a, b) => a.firedAt - b.firedAt)) {
    const k = dayKey(l.firedAt);
    if (!isSuccess(l.outcome)) dayStatus.set(k, 'fail');
    else if (!dayStatus.has(k)) dayStatus.set(k, 'ok');
  }

  const okDays = [...dayStatus.entries()].filter(([, s]) => s === 'ok').map(([k]) => k);
  const okSet = new Set(okDays);

  let best = 0;
  for (const k of okDays) {
    if (okSet.has(previousDayKey(k))) continue; // not a run start
    let len = 0;
    let cur = k;
    while (okSet.has(cur)) {
      len++;
      const [y, m, d] = cur.split('-').map(Number);
      cur = dayKey(new Date(y, m, d + 1, 12).getTime());
    }
    best = Math.max(best, len);
  }

  let current = 0;
  const today = dayKey(now);
  let cursor = okSet.has(today) ? today : previousDayKey(today);
  if (dayStatus.get(today) === 'fail') cursor = '';
  while (cursor && okSet.has(cursor)) {
    current++;
    cursor = previousDayKey(cursor);
  }

  return {
    totalWakeUps: logs.length,
    successfulWakeUps: successes.length,
    averageSteps: Math.round(avg(successes.map((l) => l.stepsTaken))),
    averageTimeToDismissMs: Math.round(avg(successes.map((l) => l.dismissedAt - l.firedAt))),
    currentStreak: current,
    bestStreak: best,
    warModeCount: logs.filter((l) => l.stageReached === 'war').length,
  };
}
