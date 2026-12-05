/**
 * Recipes for every sample in src/domain/escalation/catalog.ts. Each recipe takes a
 * seeded RNG and returns { data: Float32Array, loop: boolean }. Loops are rendered
 * circularly so the end flows into the start without a click.
 */
import {
  SR, TAU, buf, len, midi, db, lerp, clamp, mixInto, scale, osc, noise, biquad, env, adExp, ahr,
  drive, reverb, loopProcess, concat, fadeEdges, trimTail,
} from './dsp.mjs';

// ---------- instruments ----------

/** Music-box tine: inharmonic partials with fast decays and a tiny pluck transient. */
function tine(freq, seconds = 2.2, rnd) {
  const out = buf(seconds);
  const partials = [[1, 1, 1.2], [2.0, 0.25, 0.5], [5.4, 0.12, 0.12], [8.9, 0.05, 0.05]];
  for (const [ratio, a, decay] of partials) {
    if (freq * ratio > SR * 0.45) continue;
    mixInto(out, osc(seconds, freq * ratio, { amp: adExp(0.002, decay), phase: rnd() }), 0, a);
  }
  return out;
}

/** Bell: classic inharmonic church-bell ratios. */
function bell(freq, seconds, rnd, bright = 0) {
  const out = buf(seconds);
  const partials = [[0.5, 0.35, 1.6], [1, 1, 1.2], [1.183, 0.45, 0.9], [1.506, 0.4, 0.7], [2.0, 0.3, 0.5],
    [2.514, 0.2 + bright * 0.2, 0.35], [2.662, 0.15 + bright * 0.2, 0.3], [3.011, 0.1 + bright * 0.25, 0.22], [4.166, 0.06 + bright * 0.2, 0.15]];
  for (const [ratio, a, decay] of partials) {
    if (freq * ratio > SR * 0.45) continue;
    mixInto(out, osc(seconds, freq * ratio * (1 + (rnd() - 0.5) * 0.002), { amp: adExp(0.003, decay * seconds / 2.5), phase: rnd() }), 0, a);
  }
  return out;
}

/** Bright pluck for the annoyed melody: square + triangle with a closing lowpass. */
function pluck(freq, seconds) {
  const sq = osc(seconds, freq, { shape: 'square', harmonics: 15, amp: adExp(0.003, 0.18) });
  const tr = osc(seconds, freq * 2, { shape: 'triangle', amp: adExp(0.002, 0.1) });
  mixInto(sq, tr, 0, 0.5);
  return biquad(sq, 'lowpass', (t) => 6000 * Math.exp(-t * 6) + 900, 0.9);
}

/** Vowel-ish formant filter bank over a source. formants: [[freq(t), gain, q], ...]. */
function formants(src, list) {
  const out = new Float32Array(src.length);
  for (const [f, g, q] of list) mixInto(out, biquad(src, 'bandpass', f, q), 0, g);
  return out;
}

/**
 * Explosion. Phone speakers reproduce almost nothing below ~300 Hz, so the weight
 * comes from a saturated mid-band body (250-2500 Hz) and from harmonics of the
 * sub-thump; the true sub is only there for headphones and bigger speakers.
 */
function explosion(rnd, { seconds, close, sub = 55, crack = close ? 0.9 : 0, cutoff = close ? 3200 : 1400 }) {
  const n = noise(seconds, rnd, 'pink');
  const decay = seconds * (close ? 0.22 : 0.3);
  const shape = (t) => (t < (close ? 0.004 : 0.05) ? t / (close ? 0.004 : 0.05) : Math.exp(-t / decay));
  const body = env(biquad(n, 'lowpass', (t) => 250 + cutoff * Math.exp(-t * (close ? 2.5 : 1.6)), 0.9), shape);
  const rumble = env(biquad(noise(seconds, rnd, 'brown'), 'bandpass', (t) => 320 + 260 * Math.exp(-t * 2), 0.9), (t) => shape(t) * 0.8 + 0.2 * Math.exp(-t / (decay * 2.5)));
  const thump = osc(seconds, (t) => sub * (0.55 + 0.45 * Math.exp(-t * 6)), { amp: adExp(0.003, close ? 0.35 : 0.6) });
  // Harmonics of the thump (2nd-6th) make it audible on small speakers.
  const thumpHarm = biquad(drive(Float32Array.from(thump), 5), 'highpass', 140, 0.7);
  const out = buf(seconds);
  mixInto(out, body, 0, close ? 1.2 : 1.0);
  mixInto(out, rumble, 0, close ? 0.8 : 1.4);
  mixInto(out, thump, 0, 0.5);
  mixInto(out, thumpHarm, 0, close ? 0.45 : 0.35);
  if (crack > 0) {
    const c = env(biquad(noise(0.05, rnd), 'highpass', 1200, 0.7), adExp(0.0005, 0.008));
    mixInto(out, c, 0, crack);
    // debris crackle in the tail
    for (let k = 0; k < 40; k++) {
      const at = 0.15 + rnd() * seconds * 0.6;
      const g = 0.3 * Math.exp(-at / (seconds * 0.35)) * rnd();
      mixInto(out, env(biquad(noise(0.02, rnd), 'bandpass', 1500 + rnd() * 3000, 1.2), adExp(0.0005, 0.004)), len(at), g);
    }
  }
  return drive(out, close ? 2.4 : 1.8);
}

function gunshot(rnd, distance = 0.4) {
  const s = 0.18;
  const pop = env(biquad(noise(s, rnd), 'bandpass', 1300 + rnd() * 500, 0.8), adExp(0.0005, 0.025));
  const thump = osc(s, (t) => 160 * Math.exp(-t * 20) + 60, { amp: adExp(0.001, 0.03) });
  const click = env(biquad(noise(0.01, rnd), 'highpass', 3000), adExp(0.0002, 0.002));
  const out = buf(s);
  mixInto(out, pop, 0, 1.2);
  mixInto(out, thump, 0, 0.8);
  mixInto(out, click, 0, 0.6 * (1 - distance));
  return out;
}

// ---------- recipes ----------

const C_MAJOR = [60, 62, 64, 65, 67, 69, 71, 72, 74, 76, 79];

export const RECIPES = {
  gentle_musicbox_loop(rnd) {
    const beat = 60 / 80, beats = 16, total = buf(beat * beats);
    // A slow melody over a broken-chord accompaniment, two octaves up (music-box register).
    const melody = [76, 74, 72, 74, 76, 76, 76, null, 74, 74, 76, 79, 76, 74, 72, null];
    const chords = [[60, 64, 67], [57, 60, 64], [53, 57, 60], [55, 59, 62]];
    melody.forEach((n, i) => { if (n) mixInto(total, tine(midi(n + 12), 2.4, rnd), len(i * beat), 0.6, true); });
    chords.forEach((ch, bar) => ch.forEach((n, k) => {
      mixInto(total, tine(midi(n + 12), 2.0, rnd), len((bar * 4 + k * 1.33) * beat), 0.3, true);
    }));
    return { loop: true, data: loopProcess(total, (x) => reverb(x, { wet: 0.3, tail: 0 }).slice(0, x.length)) };
  },

  gentle_birds_loop(rnd) {
    const seconds = 10, out = buf(seconds);
    mixInto(out, biquad(noise(seconds, rnd, 'pink'), 'lowpass', 900), 0, 0.05, true);
    for (let k = 0; k < 26; k++) {
      const start = rnd() * seconds;
      const base = 2400 + rnd() * 2600, notes = 2 + Math.floor(rnd() * 5), up = rnd() < 0.5;
      for (let j = 0; j < notes; j++) {
        const d = 0.05 + rnd() * 0.09;
        const chirp = osc(d, (t) => base * (up ? 1 + 0.6 * (t / d) : 1.5 - 0.6 * (t / d)) * (1 + 0.04 * Math.sin(TAU * 60 * t)),
          { amp: (t) => Math.sin(Math.PI * (t / d)) ** 2 });
        mixInto(out, chirp, len(start + j * (d + 0.03)), 0.15 + rnd() * 0.15, true);
      }
    }
    return { loop: true, data: loopProcess(out, (x) => reverb(x, { wet: 0.25, tail: 0 }).slice(0, x.length)) };
  },

  gentle_chime_1: (rnd) => ({ loop: false, data: trimTail(reverb(bell(midi(72), 3, rnd), { wet: 0.25 })) }),
  gentle_chime_2: (rnd) => ({ loop: false, data: trimTail(reverb(bell(midi(76), 3, rnd), { wet: 0.25 })) }),
  gentle_chime_3: (rnd) => ({ loop: false, data: trimTail(reverb(bell(midi(79), 3, rnd), { wet: 0.25 })) }),

  annoyed_melody_loop(rnd) {
    const beat = 60 / 132, steps = 32, step = beat / 2, out = buf(step * steps);
    const pattern = [0, 4, 7, 12, 7, 4, 9, 12, 0, 5, 9, 12, 9, 5, 7, 11];
    for (let i = 0; i < steps; i++) {
      const root = i < 16 ? 72 : 74;
      mixInto(out, pluck(midi(root + pattern[i % 16]), 0.4), len(i * step), 0.5, true);
      if (i % 4 === 0) mixInto(out, pluck(midi(root - 12), 0.6), len(i * step), 0.35, true);
    }
    return { loop: true, data: loopProcess(out, (x) => reverb(x, { wet: 0.15, tail: 0 }).slice(0, x.length)) };
  },

  annoyed_chime_1: (rnd) => ({ loop: false, data: trimTail(reverb(bell(midi(84), 1.6, rnd, 1), { wet: 0.2 })) }),
  annoyed_chime_2: (rnd) => ({ loop: false, data: trimTail(reverb(bell(midi(88), 1.6, rnd, 1), { wet: 0.2 })) }),

  annoyed_rooster_1: (rnd) => ({ loop: false, data: rooster(rnd, 1) }),
  annoyed_rooster_2: (rnd) => ({ loop: false, data: rooster(rnd, 1.12) }),

  alarmed_beep_loop() {
    const out = buf(2.0);
    for (let k = 0; k < 4; k++) {
      const b = osc(0.11, 2050, { shape: 'square', harmonics: 9, amp: ahr(0.002, 0.1, 0.005) });
      mixInto(out, b, len(k * 0.2), 0.7);
    }
    return { loop: true, data: out };
  },

  alarmed_siren_loop() {
    const seconds = 8;
    const f = (t) => 950 + 420 * Math.sin(TAU * (t / 4) - Math.PI / 2);
    const tone = osc(seconds, f, { shape: 'saw', harmonics: 8 });
    const pure = osc(seconds, f);
    mixInto(pure, tone, 0, 0.35);
    return { loop: true, data: loopProcess(pure, (x) => biquad(x, 'lowpass', 5000)) };
  },

  alarmed_airhorn_1: (rnd) => ({ loop: false, data: airhorn(rnd, [0.6]) }),
  alarmed_airhorn_2: (rnd) => ({ loop: false, data: airhorn(rnd, [1.6]) }),
  alarmed_airhorn_3: (rnd) => ({ loop: false, data: airhorn(rnd, [0.35, 0.55]) }),

  war_airraid_loop(rnd) {
    const seconds = 12;
    // Rise, hold, fall: a hand-cranked dual-tone siren.
    const f = (t) => {
      if (t < 4) return lerp(180, 560, Math.sin((Math.PI / 2) * (t / 4)));
      if (t < 7) return 560 + 6 * Math.sin(TAU * 0.7 * t);
      return lerp(560, 180, Math.sin((Math.PI / 2) * ((t - 7) / 5)));
    };
    const a = osc(seconds, f, { shape: 'square', harmonics: 7 });
    const b = osc(seconds, (t) => f(t) * 1.19, { shape: 'square', harmonics: 7 });
    const out = buf(seconds);
    mixInto(out, a, 0, 0.5);
    mixInto(out, b, 0, 0.4);
    mixInto(out, noise(seconds, rnd, 'pink'), 0, 0.04);
    // The siren never fully stops at the loop seam: both ends sit at 180 Hz.
    return { loop: true, data: loopProcess(out, (x) => reverb(biquad(x, 'lowpass', 3200), { wet: 0.3, tail: 0 }).slice(0, x.length)) };
  },

  war_rotor_loop(rnd) {
    const seconds = 4, rate = 5.5, out = buf(seconds);
    const count = Math.round(seconds * rate);
    for (let k = 0; k < count; k++) {
      const thump = osc(0.16, (t) => 70 * Math.exp(-t * 4), { amp: adExp(0.004, 0.05) });
      const chop = env(biquad(noise(0.16, rnd), 'bandpass', 520, 1.0), adExp(0.003, 0.045));
      const slap = env(biquad(noise(0.08, rnd), 'bandpass', 1100, 1.5), adExp(0.002, 0.02));
      const harm = biquad(drive(Float32Array.from(thump), 5), 'highpass', 150);
      mixInto(out, thump, len((k * seconds) / count), 0.6, true);
      mixInto(out, harm, len((k * seconds) / count), 0.4, true);
      mixInto(out, chop, len((k * seconds) / count), 1.0, true);
      mixInto(out, slap, len((k * seconds) / count), 0.35, true);
    }
    const whine = osc(seconds, 3150, { amp: () => 0.02 });
    mixInto(out, whine, 0, 1);
    mixInto(out, biquad(noise(seconds, rnd, 'brown'), 'lowpass', 300), 0, 0.15, true);
    return { loop: true, data: out };
  },

  war_static_loop(rnd) {
    const seconds = 6;
    const hiss = biquad(noise(seconds, rnd), 'bandpass', 2200, 0.5);
    env(hiss, (t) => 0.6 + 0.4 * Math.sin(TAU * (t / seconds) * 3) ** 2);
    for (let k = 0; k < 120; k++) {
      const pop = env(noise(0.006, rnd), adExp(0.0002, 0.0015));
      mixInto(hiss, pop, len(rnd() * seconds), 0.6 + rnd() * 0.6, true);
    }
    return { loop: true, data: loopProcess(hiss, (x) => biquad(x, 'highpass', 300)) };
  },

  war_explosion_far_1: (rnd) => ({ loop: false, data: trimTail(reverb(explosion(rnd, { seconds: 3.0, close: false, sub: 45 }), { wet: 0.4, tail: 1.2 })) }),
  war_explosion_far_2: (rnd) => ({ loop: false, data: trimTail(reverb(explosion(rnd, { seconds: 3.4, close: false, sub: 38, cutoff: 1000 }), { wet: 0.45, tail: 1.2 })) }),
  war_explosion_far_3: (rnd) => ({ loop: false, data: trimTail(reverb(explosion(rnd, { seconds: 2.6, close: false, sub: 52, cutoff: 1700 }), { wet: 0.35, tail: 1.0 })) }),
  war_explosion_close_1: (rnd) => ({ loop: false, data: trimTail(reverb(explosion(rnd, { seconds: 2.4, close: true, sub: 60 }), { wet: 0.2, tail: 0.8 })) }),
  war_explosion_close_2: (rnd) => ({ loop: false, data: trimTail(reverb(explosion(rnd, { seconds: 2.8, close: true, sub: 50, cutoff: 3000 }), { wet: 0.22, tail: 0.8 })) }),
  war_explosion_close_3: (rnd) => ({ loop: false, data: trimTail(reverb(explosion(rnd, { seconds: 2.2, close: true, sub: 68, cutoff: 2000 }), { wet: 0.18, tail: 0.8 })) }),

  war_artillery_1: (rnd) => ({ loop: false, data: artillery(rnd, 48) }),
  war_artillery_2: (rnd) => ({ loop: false, data: artillery(rnd, 40) }),

  war_mg_burst_1: (rnd) => ({ loop: false, data: mgBurst(rnd, 5) }),
  war_mg_burst_2: (rnd) => ({ loop: false, data: mgBurst(rnd, 10) }),
  war_mg_burst_3: (rnd) => ({ loop: false, data: mgBurst(rnd, 18) }),

  war_ricochet_1: (rnd) => ({ loop: false, data: ricochet(rnd, 0.45, 4200, 1600, false) }),
  war_ricochet_2: (rnd) => ({ loop: false, data: ricochet(rnd, 0.7, 3600, 1200, true) }),
  war_ricochet_3: (rnd) => ({ loop: false, data: ricochet(rnd, 0.55, 5000, 2000, true) }),

  war_radio_shout_1: (rnd) => ({ loop: false, data: radioShout(rnd, 190, [[700, 1150], [450, 800], [650, 1080]]) }),
  war_radio_shout_2: (rnd) => ({ loop: false, data: radioShout(rnd, 230, [[300, 2300], [700, 1150], [500, 900], [720, 1200]]) }),

  war_bomb_whistle() {
    const seconds = 2.2; // must equal BOMB_WHISTLE_MS: the boom is scheduled right after
    const f = (t) => lerp(2300, 700, Math.pow(t / seconds, 1.4)) * (1 + 0.006 * Math.sin(TAU * 7 * t));
    const w = osc(seconds, f, { amp: (t) => 0.25 + 0.75 * Math.pow(t / seconds, 1.5) });
    mixInto(w, osc(seconds, (t) => f(t) * 2, { amp: (t) => 0.1 * (t / seconds) }), 0, 1);
    return { loop: false, data: fadeEdges(w, 0.05, 0.004) };
  },

  war_bomb_boom_1: (rnd) => ({ loop: false, data: trimTail(reverb(explosion(rnd, { seconds: 3.5, close: true, sub: 42, cutoff: 2600 }), { wet: 0.3, tail: 1.5 })) }),
  war_bomb_boom_2: (rnd) => ({ loop: false, data: trimTail(reverb(explosion(rnd, { seconds: 3.8, close: true, sub: 36, cutoff: 3200 }), { wet: 0.32, tail: 1.5 })) }),

  war_bomb_boom_3(rnd) {
    // The big one: close impact, a second delayed blast, and a long ground rumble.
    const out = buf(6.5);
    mixInto(out, explosion(rnd, { seconds: 4.5, close: true, sub: 32, cutoff: 3800 }), 0, 1);
    mixInto(out, explosion(rnd, { seconds: 3.5, close: false, sub: 40, cutoff: 1200 }), len(0.35), 0.7);
    const rumble = env(biquad(noise(6.5, rnd, 'brown'), 'bandpass', 280, 0.7), (t) => Math.min(1, t / 0.3) * Math.exp(-t / 2.2));
    mixInto(out, rumble, 0, 1.2);
    return { loop: false, data: trimTail(reverb(drive(out, 1.6), { wet: 0.32, tail: 1.6 })) };
  },

  war_carpet_bomb_1: (rnd) => ({ loop: false, data: carpetBomb(rnd, 6, 0.42) }),
  war_carpet_bomb_2: (rnd) => ({ loop: false, data: carpetBomb(rnd, 8, 0.33) }),

  war_jet_flyby_1(rnd) {
    const seconds = 4.5, peak = 2.0;
    const prox = (t) => 1 / (1 + Math.pow((t - peak) / 0.7, 2)); // closest at `peak`
    const roar = biquad(noise(seconds, rnd, 'pink'), 'lowpass', (t) => 900 + 5000 * prox(t), 0.8);
    env(roar, (t) => 0.08 + prox(t));
    // Turbine whine with Doppler: pitch drops as it passes overhead.
    const whine = osc(seconds, (t) => 2600 * (1 + 0.12 * Math.tanh((peak - t) * 2.5)), { amp: (t) => 0.15 * prox(t) ** 1.5 });
    const out = buf(seconds);
    mixInto(out, roar, 0, 1);
    mixInto(out, whine, 0, 1);
    return { loop: false, data: fadeEdges(reverb(drive(out, 1.4), { wet: 0.25, tail: 0.5 }), 0.3, 0.4) };
  },

  victory_chime(rnd) {
    const out = buf(2.6);
    [72, 76, 79, 84].forEach((n, i) => mixInto(out, bell(midi(n), 2.2 - i * 0.2, rnd, 0.5), len(i * 0.14), 0.5));
    mixInto(out, bell(midi(88), 2.0, rnd, 0.5), len(0.56), 0.3);
    return { loop: false, data: trimTail(reverb(out, { wet: 0.3 })) };
  },
};

/** A stick of bombs rolling across: distance goes far -> close -> far. */
function carpetBomb(rnd, count, spacing) {
  const out = buf(count * spacing + 3.5);
  for (let k = 0; k < count; k++) {
    const closeness = Math.sin(Math.PI * ((k + 0.5) / count)); // 0 far .. 1 close
    const close = closeness > 0.6;
    const e = explosion(rnd, { seconds: 2.2 + closeness, close, sub: 38 + rnd() * 20, cutoff: close ? 3000 : 1200 });
    const at = k * spacing + (rnd() - 0.5) * 0.08;
    mixInto(out, close ? e : biquad(e, 'lowpass', 1800), len(at), 0.45 + 0.55 * closeness);
  }
  return trimTail(reverb(drive(out, 1.5), { wet: 0.35, tail: 1.5 }));
}

function rooster(rnd, pitch) {
  // "cock-a-doodle-doo": four syllables, the last long and falling.
  const syl = [[0.12, 520, 600], [0.1, 600, 640], [0.18, 700, 820], [0.75, 880, 560]];
  const parts = [];
  for (const [d, f0, f1] of syl) {
    const src = osc(d, (t) => pitch * lerp(f0, f1, t / d) * (1 + 0.03 * Math.sin(TAU * 28 * t)), { shape: 'saw', harmonics: 24 });
    const rasp = noise(d, rnd);
    mixInto(src, rasp, 0, 0.15);
    const voiced = formants(src, [[pitch * 900, 1, 4], [pitch * 1800, 0.7, 5], [pitch * 2900, 0.35, 6]]);
    env(voiced, (t) => Math.min(1, t / 0.02) * Math.min(1, (d - t) / 0.04));
    parts.push(voiced, buf(0.035));
  }
  return trimTail(reverb(drive(concat(...parts), 2), { wet: 0.15, tail: 0.4 }));
}

function airhorn(rnd, blasts) {
  const parts = [];
  for (const d of blasts) {
    const total = buf(d);
    for (const [f, g] of [[349, 1], [440, 0.8], [523, 0.6]]) {
      mixInto(total, osc(d, (t) => f * (0.94 + 0.06 * Math.min(1, t / 0.05)) * (1 + (rnd() - 0.5) * 0.004), { shape: 'saw', harmonics: 30, phase: rnd() }), 0, g);
    }
    const shaped = env(biquad(total, 'peak', 1800, 1, 6), ahr(0.015, d - 0.06, 0.045));
    parts.push(drive(shaped, 1.6), buf(0.12));
  }
  return trimTail(reverb(concat(...parts), { wet: 0.2, tail: 0.6 }));
}

function artillery(rnd, sub) {
  const boom = explosion(rnd, { seconds: 1.6, close: false, sub, cutoff: 700 });
  const out = buf(3.2);
  mixInto(out, boom, 0, 1);
  mixInto(out, biquad(boom, 'lowpass', 900), len(0.9), 0.3); // echo off terrain
  return trimTail(reverb(out, { wet: 0.4, tail: 1.0 }));
}

function mgBurst(rnd, rounds) {
  const interval = 1 / 12;
  const out = buf(rounds * interval + 0.6);
  for (let k = 0; k < rounds; k++) {
    mixInto(out, gunshot(rnd), len(k * interval + (rnd() - 0.5) * 0.006), 0.8 + rnd() * 0.25);
  }
  return trimTail(reverb(drive(out, 1.5), { wet: 0.3, tail: 0.8 }));
}

function ricochet(rnd, seconds, f0, f1, ping) {
  const out = buf(seconds);
  const whiz = biquad(noise(seconds, rnd), 'bandpass', (t) => lerp(f0, f1, t / seconds), 6);
  env(whiz, (t) => Math.sin(Math.PI * clamp(t / (seconds * 0.6), 0, 1)) ** 2);
  mixInto(out, whiz, 0, 1.4);
  if (ping) {
    const p = osc(seconds, (t) => lerp(f0 * 0.8, f1 * 0.7, Math.sqrt(t / seconds)) * (1 + 0.02 * Math.sin(TAU * 35 * t)), { amp: adExp(0.003, seconds * 0.35) });
    mixInto(out, p, len(0.02), 0.5);
  }
  return trimTail(reverb(out, { wet: 0.2, tail: 0.4 }));
}

function radioShout(rnd, f0, vowels) {
  const segment = 0.32, seconds = vowels.length * segment + 0.2;
  const pitch = (t) => f0 * (1 + 0.12 * Math.sin(Math.PI * clamp(t / seconds, 0, 1))) * (1 + 0.02 * Math.sin(TAU * 6 * t));
  const src = osc(seconds, pitch, { shape: 'saw', harmonics: 30 });
  const fAt = (idx) => (t) => {
    const p = clamp(t / segment, 0, vowels.length - 1.0001), i = Math.floor(p), fr = p - i;
    return lerp(vowels[i][idx], vowels[Math.min(vowels.length - 1, i + 1)][idx], fr * fr * (3 - 2 * fr));
  };
  let v = formants(src, [[fAt(0), 1, 5], [fAt(1), 0.6, 7]]);
  env(v, (t) => Math.min(1, t / 0.03) * Math.min(1, Math.max(0, seconds - 0.1 - t) / 0.06));
  v = biquad(biquad(drive(v, 6), 'highpass', 350), 'lowpass', 2800);
  const squelch = (at) => env(biquad(noise(0.08, rnd), 'bandpass', 1800, 0.8), ahr(0.002, 0.06, 0.015));
  const out = buf(seconds + 0.2);
  mixInto(out, squelch(), 0, 0.3);
  mixInto(out, v, len(0.08), 1);
  mixInto(out, squelch(), len(seconds + 0.05), 0.35);
  mixInto(out, biquad(noise(seconds + 0.2, rnd), 'bandpass', 2000, 0.6), 0, 0.04);
  return fadeEdges(out);
}
