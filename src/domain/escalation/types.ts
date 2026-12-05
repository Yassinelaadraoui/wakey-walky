export type StageId = 'gentle' | 'annoyed' | 'alarmed' | 'war';

export type GainCurve = 'linear' | 'exp';

export interface Bed {
  /** Looping sample id (file name in assets/audio without extension). */
  sample: string;
  /** Relative gain within the stage mix, 0..1. */
  gain: number;
  /** Fixed stereo position, -1 (left) .. 1 (right). */
  pan: number;
}

export interface EventSpec {
  /** One sample id, or several to pick from at random. */
  samples: string[];
  /** Mean events per minute (Poisson process). */
  ratePerMin: number;
  pan: readonly [number, number];
  /** Pitch shift range in semitones. */
  pitch: readonly [number, number];
  gain: readonly [number, number];
  /** Minimum time between two events of this spec. */
  minGapMs: number;
  /** A bomb drop: falling whistle, a short gap, then a boom that ducks the beds. */
  sequence?: 'bomb_drop';
  /** Counts as a near-field hit for the "no quiet lull" guarantee. */
  near?: boolean;
}

export interface HapticPattern {
  /** Vibration on time. */
  onMs: number;
  /** Pause between pulses. */
  offMs: number;
  /** Pulses per burst before the pause, e.g. 2 for a double pulse. */
  pulses: number;
  /** 0..1 amplitude. */
  intensity: number;
  /** Random jitter applied to offMs (war mode makes haptics irregular). */
  jitterMs: number;
}

export interface Stage {
  id: StageId;
  startMs: number;
  /** null for the final stage, which lasts until the session ends. */
  durationMs: number | null;
  gain: { from: number; to: number; curve: GainCurve; /** Ramp length for the open-ended final stage. */ rampMs?: number };
  beds: Bed[];
  events: EventSpec[];
  haptics: HapticPattern;
  flash: boolean;
}

export interface EscalationPlan {
  version: 1;
  seed: number;
  /** Final multiplier applied to every gain, from the safety caps. */
  masterCap: number;
  /** Fade-in from silence at session start (used by skip-to-war). */
  fadeInMs: number;
  /** Halve gain while the user is actively walking (setting, off by default). */
  duckWhileWalking: boolean;
  stages: Stage[];
}

export interface ScheduledEvent {
  atMs: number;
  stage: StageId;
  sample: string;
  pan: number;
  pitch: number;
  gain: number;
  role: 'oneshot' | 'whistle' | 'boom' | 'guaranteed';
}
