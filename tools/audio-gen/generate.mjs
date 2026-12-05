#!/usr/bin/env node
/**
 * Generates every Walk-Up sound from code. Output is CC0 (see LICENSES.md).
 *
 *   node tools/audio-gen/generate.mjs           # write all files
 *   node tools/audio-gen/generate.mjs --check   # fail if the catalog and recipes disagree
 *
 * Writes:
 *   modules/walkup/assets/audio/<id>.wav     48 kHz mono 16-bit, read by both native engines
 *   modules/walkup/assets/audio/manifest.json
 *   modules/walkup/ios/Sounds/walkup_*.caf   24 kHz mono 16-bit, iOS notification / AlarmKit sounds (< 30 s)
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SR, len, mixInto, normalize, biquad, resample, fadeEdges, mulberry32, buf, loopProcess, maximize } from './dsp.mjs';
import { encodeCaf, encodeWav } from './encode.mjs';
import { RECIPES } from './sounds.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const AUDIO_DIR = join(root, 'modules/walkup/assets/audio');
const CAF_DIR = join(root, 'modules/walkup/ios/Sounds');
const CAF_SR = 24000;
const CAF_SECONDS = 28; // iOS ignores notification sounds longer than 30 s

export function catalogIds() {
  const src = readFileSync(join(root, 'src/domain/escalation/catalog.ts'), 'utf8');
  const body = src.slice(src.indexOf('export const SAMPLES'), src.indexOf('} as const'));
  return [...body.matchAll(/^\s+([a-z0-9_]+):/gm)].map((m) => m[1]);
}

/** FNV-1a so each sample's seed depends only on its id (adding a sample changes nothing else). */
function seedFor(id) {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 0x01000193) >>> 0;
  return h;
}

function render(id) {
  const raw = RECIPES[id](mulberry32(seedFor(id)));
  const loop = raw.loop;
  // DC blocker / subsonic cut (25 Hz); circular for loops so the seam stays clean.
  const hp = (x) => biquad(x, 'highpass', 25, 0.707);
  let data = loop ? loopProcess(raw.data, hp) : fadeEdges(hp(raw.data), 0, 0.01);
  // War mode is pushed hard: a look-ahead limiter adds loudness without raising peaks.
  // (The user's volume cap still applies on top, in the native engines.)
  if (id.startsWith('war_') && id !== 'war_bomb_whistle') {
    normalize(data, -1);
    const lim = (x) => maximize(x, { driveDb: loop ? 6 : 9 });
    data = loop ? loopProcess(data, lim) : lim(data);
  }
  // Beds sit under the one-shots, so they get less headroom.
  normalize(data, loop ? -3 : -1);
  return { data, loop };
}

function check() {
  const ids = catalogIds();
  const missing = ids.filter((id) => !RECIPES[id]);
  const extra = Object.keys(RECIPES).filter((id) => !ids.includes(id));
  if (missing.length || extra.length) {
    throw new Error(`catalog/recipe mismatch. missing recipes: ${missing.join(', ') || 'none'}; unknown recipes: ${extra.join(', ') || 'none'}`);
  }
  return ids;
}

// ---------- iOS stage files ----------

function tile(src, seconds) {
  const out = buf(seconds);
  for (let o = 0; o < out.length; o += src.length) mixInto(out, src, o, 1);
  return out;
}

function stageMixes(s) {
  const T = CAF_SECONDS;
  const at = (out, id, sec, g = 1) => mixInto(out, s[id].data, len(sec), g);

  const gentle = tile(s.gentle_musicbox_loop.data, T);
  mixInto(gentle, tile(s.gentle_birds_loop.data, T), 0, 0.4);
  [2, 8, 14, 20, 25].forEach((t, i) => at(gentle, `gentle_chime_${(i % 3) + 1}`, t, 0.5));

  const annoyed = tile(s.annoyed_melody_loop.data, T);
  [4, 12, 20].forEach((t, i) => at(annoyed, `annoyed_chime_${(i % 2) + 1}`, t, 0.6));
  at(annoyed, 'annoyed_rooster_1', 7, 0.9);
  at(annoyed, 'annoyed_rooster_2', 17, 0.9);

  const alarmed = tile(s.alarmed_beep_loop.data, T);
  mixInto(alarmed, tile(s.alarmed_siren_loop.data, T), 0, 0.55);
  [3, 9.5, 16, 22].forEach((t, i) => at(alarmed, `alarmed_airhorn_${(i % 3) + 1}`, t, 0.8));

  const war = tile(s.war_airraid_loop.data, T);
  mixInto(war, tile(s.war_rotor_loop.data, T), 0, 0.5);
  mixInto(war, tile(s.war_static_loop.data, T), 0, 0.12);
  [[1.5, 'war_explosion_far_1'], [4, 'war_mg_burst_2'], [6, 'war_explosion_close_1'], [9, 'war_ricochet_1'],
    [10, 'war_artillery_1'], [12.5, 'war_mg_burst_3'], [15, 'war_radio_shout_1'], [17, 'war_bomb_whistle'],
    [19.2, 'war_bomb_boom_1'], [22, 'war_explosion_close_2'], [24, 'war_mg_burst_1'], [25.5, 'war_explosion_far_2'],
    [0.5, 'war_jet_flyby_1'], [2.3, 'war_carpet_bomb_1'], [7.5, 'war_bomb_whistle'], [10.4, 'war_bomb_boom_3'],
    [13.5, 'war_jet_flyby_1'], [15.5, 'war_carpet_bomb_2'], [21, 'war_bomb_boom_2'], [23.2, 'war_carpet_bomb_1']]
    .forEach(([t, id]) => at(war, id, t, 0.85));
  const warLoud = maximize(normalize(war, -1), { driveDb: 11 });

  // AlarmKit's first alert: a 28 s ramp from gentle to alarmed (later re-arms use the stage files).
  const alarm = buf(T);
  const ramp = (a, b) => (i) => { const t = i / SR; return Math.max(0, Math.min(1, (t - a) / (b - a))); };
  const g1 = ramp(0, 10), g2 = ramp(9, 12), g3 = ramp(19, 21);
  for (let i = 0; i < alarm.length; i++) {
    const fadeGentle = 1 - g2(i) * 0.8;
    alarm[i] = gentle[i] * (0.3 + 0.7 * g1(i)) * fadeGentle + annoyed[i] * g2(i) * (1 - g3(i) * 0.5) + alarmed[i] * g3(i);
  }
  return { gentle, annoyed, alarmed, war: warLoud, alarm };
}

function toCaf(x) {
  const filtered = biquad(biquad(x, 'lowpass', 10500, 0.7), 'lowpass', 10500, 0.7);
  const down = resample(filtered, SR, CAF_SR);
  return encodeCaf(fadeEdges(normalize(down, -1), 0.01, 0.3), CAF_SR);
}

function main() {
  const ids = check();
  if (process.argv.includes('--check')) { console.log(`ok: ${ids.length} samples`); return; }
  mkdirSync(AUDIO_DIR, { recursive: true });
  mkdirSync(CAF_DIR, { recursive: true });
  const rendered = {}, manifest = { generator: 'tools/audio-gen', license: 'CC0-1.0', sampleRate: SR, samples: {} };
  for (const id of ids) {
    const t0 = Date.now();
    const r = (rendered[id] = render(id));
    const bytes = encodeWav(r.data, SR);
    writeFileSync(join(AUDIO_DIR, `${id}.wav`), bytes);
    manifest.samples[id] = {
      durationMs: Math.round((r.data.length / SR) * 1000), loop: r.loop,
      sha256: createHash('sha256').update(bytes).digest('hex'),
    };
    console.log(`${id.padEnd(24)} ${(r.data.length / SR).toFixed(2)} s  ${(bytes.length / 1024).toFixed(0)} KB  ${Date.now() - t0} ms`);
  }
  writeFileSync(join(AUDIO_DIR, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  const mixes = stageMixes(rendered);
  for (const [name, data] of Object.entries(mixes)) {
    const bytes = toCaf(data);
    writeFileSync(join(CAF_DIR, `walkup_${name}.caf`), bytes);
    console.log(`walkup_${name}.caf`.padEnd(24), `${CAF_SECONDS} s  ${(bytes.length / 1024).toFixed(0)} KB`);
  }
}

main();
