import { EscalationSettings, EscalationSpeed } from '../alarm/types';
import { EscalationPlan, Stage, StageId } from './types';

export const BASE_STAGE_MS = 60_000;
export const WAR_RAMP_MS = 60_000;
export const SKIP_TO_WAR_FADE_IN_MS = 5_000;

export const SPEED_MULTIPLIER: Record<EscalationSpeed, number> = {
  fast: 0.5,
  normal: 1,
  slow: 2,
};

type StageTemplate = Omit<Stage, 'startMs' | 'durationMs'>;

/** Default soundscape per stage. Tuning lives here and only here. */
export const STAGE_TEMPLATES: Record<StageId, StageTemplate> = {
  gentle: {
    id: 'gentle',
    gain: { from: 0.1, to: 0.35, curve: 'exp' },
    beds: [
      { sample: 'gentle_musicbox_loop', gain: 0.9, pan: 0 },
      { sample: 'gentle_birds_loop', gain: 0.5, pan: 0 },
    ],
    events: [
      {
        samples: ['gentle_chime_1', 'gentle_chime_2', 'gentle_chime_3'],
        ratePerMin: 4, pan: [-0.6, 0.6], pitch: [-2, 2], gain: [0.3, 0.6], minGapMs: 4_000,
      },
    ],
    haptics: { onMs: 150, offMs: 3_850, pulses: 1, intensity: 0.3, jitterMs: 0 },
    flash: false,
  },
  annoyed: {
    id: 'annoyed',
    gain: { from: 0.35, to: 0.6, curve: 'linear' },
    beds: [{ sample: 'annoyed_melody_loop', gain: 1, pan: 0 }],
    events: [
      { samples: ['annoyed_chime_1', 'annoyed_chime_2'], ratePerMin: 8, pan: [-0.8, 0.8], pitch: [-1, 3], gain: [0.4, 0.7], minGapMs: 2_500 },
      { samples: ['annoyed_rooster_1', 'annoyed_rooster_2'], ratePerMin: 3, pan: [-0.7, 0.7], pitch: [-2, 2], gain: [0.7, 1], minGapMs: 8_000 },
    ],
    haptics: { onMs: 200, offMs: 1_400, pulses: 2, intensity: 0.55, jitterMs: 0 },
    flash: false,
  },
  alarmed: {
    id: 'alarmed',
    gain: { from: 0.6, to: 0.85, curve: 'linear' },
    beds: [
      { sample: 'alarmed_beep_loop', gain: 1, pan: 0 },
      { sample: 'alarmed_siren_loop', gain: 0.6, pan: 0 },
    ],
    events: [
      { samples: ['alarmed_airhorn_1', 'alarmed_airhorn_2', 'alarmed_airhorn_3'], ratePerMin: 6, pan: [-1, 1], pitch: [-1, 1], gain: [0.8, 1], minGapMs: 4_000 },
    ],
    haptics: { onMs: 600, offMs: 300, pulses: 1, intensity: 0.85, jitterMs: 0 },
    flash: false,
  },
  war: {
    id: 'war',
    gain: { from: 0.95, to: 1, curve: 'linear', rampMs: WAR_RAMP_MS },
    beds: [
      { sample: 'war_airraid_loop', gain: 0.85, pan: 0 },
      { sample: 'war_rotor_loop', gain: 0.6, pan: -0.3 },
      { sample: 'war_static_loop', gain: 0.25, pan: 0.4 },
    ],
    events: [
      { samples: ['war_explosion_far_1', 'war_explosion_far_2', 'war_explosion_far_3'], ratePerMin: 10, pan: [-1, 1], pitch: [-4, 1], gain: [0.4, 0.7], minGapMs: 1_500 },
      { samples: ['war_explosion_close_1', 'war_explosion_close_2', 'war_explosion_close_3'], ratePerMin: 4, pan: [-0.8, 0.8], pitch: [-3, 1], gain: [0.85, 1], minGapMs: 5_000, near: true },
      { samples: ['war_artillery_1', 'war_artillery_2'], ratePerMin: 6, pan: [-1, 1], pitch: [-3, 2], gain: [0.6, 0.9], minGapMs: 2_000 },
      { samples: ['war_mg_burst_1', 'war_mg_burst_2', 'war_mg_burst_3'], ratePerMin: 12, pan: [-1, 1], pitch: [-1, 1], gain: [0.6, 0.95], minGapMs: 1_200 },
      { samples: ['war_ricochet_1', 'war_ricochet_2', 'war_ricochet_3'], ratePerMin: 10, pan: [-1, 1], pitch: [-3, 3], gain: [0.5, 0.8], minGapMs: 800 },
      { samples: ['war_radio_shout_1', 'war_radio_shout_2'], ratePerMin: 3, pan: [-0.5, 0.5], pitch: [-1, 1], gain: [0.6, 0.8], minGapMs: 6_000 },
      { samples: ['war_bomb_boom_1', 'war_bomb_boom_2', 'war_bomb_boom_3'], ratePerMin: 4, pan: [-0.6, 0.6], pitch: [-2, 0], gain: [0.95, 1], minGapMs: 7_000, sequence: 'bomb_drop', near: true },
      // Appended (not inserted) so earlier specs keep their RNG stream index.
      { samples: ['war_carpet_bomb_1', 'war_carpet_bomb_2'], ratePerMin: 2, pan: [-0.8, 0.8], pitch: [-2, 1], gain: [0.9, 1], minGapMs: 15_000, near: true },
      { samples: ['war_jet_flyby_1'], ratePerMin: 1.5, pan: [-1, 1], pitch: [-1, 1], gain: [0.7, 0.9], minGapMs: 15_000 },
    ],
    haptics: { onMs: 400, offMs: 150, pulses: 3, intensity: 1, jitterMs: 250 },
    flash: true,
  },
};

const STAGE_ORDER: StageId[] = ['gentle', 'annoyed', 'alarmed', 'war'];

export interface BuildPlanInput {
  escalation: EscalationSettings;
  masterCap: number;
  seed: number;
  flashEnabled: boolean;
  duckWhileWalking?: boolean;
}

export function stageDurationsMs(escalation: EscalationSettings): [number, number, number] {
  if (escalation.customStageDurationsMs) {
    return escalation.customStageDurationsMs.map((d) => Math.max(5_000, Math.round(d))) as [number, number, number];
  }
  const d = BASE_STAGE_MS * SPEED_MULTIPLIER[escalation.speed];
  return [d, d, d];
}

export function buildEscalationPlan(input: BuildPlanInput): EscalationPlan {
  const { escalation, masterCap, seed, flashEnabled } = input;
  const stages: Stage[] = [];

  const clone = (t: StageTemplate): StageTemplate => JSON.parse(JSON.stringify(t));

  if (escalation.skipToWar) {
    stages.push({ ...clone(STAGE_TEMPLATES.war), startMs: 0, durationMs: null });
  } else {
    const durations = stageDurationsMs(escalation);
    let start = 0;
    STAGE_ORDER.forEach((id, i) => {
      const durationMs = i < 3 ? durations[i] : null;
      stages.push({ ...clone(STAGE_TEMPLATES[id]), startMs: start, durationMs });
      if (durationMs !== null) start += durationMs;
    });
  }

  if (!flashEnabled) stages.forEach((s) => (s.flash = false));

  return {
    version: 1,
    seed: seed >>> 0,
    masterCap: Math.min(1, Math.max(0, masterCap)),
    fadeInMs: escalation.skipToWar ? SKIP_TO_WAR_FADE_IN_MS : 0,
    duckWhileWalking: input.duckWhileWalking ?? false,
    stages,
  };
}
