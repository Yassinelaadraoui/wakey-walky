import { createAlarm } from '../../domain/alarm/alarmFactory';
import { buildEscalationPlan } from '../../domain/escalation/plan';
import { DEFAULT_SAFETY_SETTINGS } from '../../domain/safety/safety';
import { DEFAULT_STEP_FILTER_CONFIG } from '../../domain/steps/stepFilter';
import { SimulatorNative } from '../simulator';
import { RingSnapshot, toNativeSpec } from '../types';

const config = { safety: DEFAULT_SAFETY_SETTINGS, stepFilter: DEFAULT_STEP_FILTER_CONFIG };
const alarm = createAlarm('a', 0, { stepGoal: 20 });
const spec = toNativeSpec(alarm, buildEscalationPlan({ escalation: alarm.escalation, masterCap: 0.7, seed: 1, flashEnabled: true }));

function setup() {
  let now = 1_000_000;
  const sim = new SimulatorNative(() => now, 0);
  const seen: RingSnapshot[] = [];
  sim.addSessionListener((s) => seen.push(s));
  return { sim, seen, advance: (ms: number) => { now += ms; sim.tick(); } };
}

describe('SimulatorNative', () => {
  it('rings, escalates and finishes on the step goal, then writes a wake log', async () => {
    const { sim, seen, advance } = setup();
    await sim.ringNow(spec, config);
    advance(70_000);
    expect(seen.at(-1)).toMatchObject({ status: 'ringing', stage: 'annoyed' });
    expect(seen.at(-1)!.gain).toBeGreaterThan(seen[0].gain);
    sim.simulateSteps(12);
    sim.simulateSteps(8);
    expect(seen.at(-1)).toMatchObject({ status: 'victory', steps: 20 });
    const logs = await sim.consumeWakeLogs();
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ alarmId: 'a', outcome: 'goal', stepsTaken: 20, stageReached: 'annoyed' });
    expect(await sim.consumeWakeLogs()).toEqual([]);
  });

  it('preview stops by itself after 10 s and logs nothing', async () => {
    const { sim, seen, advance } = setup();
    await sim.startPreview(spec, config);
    advance(10_000);
    expect(seen.at(-1)).toMatchObject({ status: 'stopped', stopReason: 'preview' });
    expect(await sim.consumeWakeLogs()).toEqual([]);
  });

  it('reports the next scheduled ring for each alarm', async () => {
    const sim = new SimulatorNative(() => new Date(2026, 11, 7, 6, 0).getTime(), 0);
    const [info] = await sim.syncAlarms([{ ...spec, hour: 6, minute: 30, days: [] }]);
    expect(new Date(info.nextFireAt)).toEqual(new Date(2026, 11, 7, 6, 30));
  });

  it('clears the session once acknowledged', async () => {
    const { sim } = setup();
    await sim.ringNow(spec, config);
    sim.simulateSteps(20);
    await sim.acknowledgeEnd();
    expect(await sim.getActiveSession()).toBeNull();
  });
});
