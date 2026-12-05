/**
 * Checks the generated audio (tools/audio-gen) against the catalog the engine uses.
 * Regenerate with `npm run audio`.
 */
import { readFileSync, existsSync } from 'fs';
import { join } from 'path';
import { BOMB_WHISTLE_MS, SAMPLES } from '../catalog';

const AUDIO = join(__dirname, '../../../../modules/walkup/assets/audio');
const SOUNDS = join(__dirname, '../../../../modules/walkup/ios/Sounds');

function readWav(id: string) {
  const b = readFileSync(join(AUDIO, `${id}.wav`));
  return {
    riff: b.toString('ascii', 0, 4), wave: b.toString('ascii', 8, 12),
    format: b.readUInt16LE(20), channels: b.readUInt16LE(22), sampleRate: b.readUInt32LE(24),
    bits: b.readUInt16LE(34), frames: b.readUInt32LE(40) / 2, bytes: b,
  };
}

const manifest = JSON.parse(readFileSync(join(AUDIO, 'manifest.json'), 'utf8')) as {
  license: string;
  samples: Record<string, { durationMs: number; loop: boolean }>;
};

describe('generated audio assets', () => {
  const ids = Object.keys(SAMPLES);

  it('has exactly one file per catalog sample', () => {
    expect(Object.keys(manifest.samples).sort()).toEqual([...ids].sort());
    for (const id of ids) expect(existsSync(join(AUDIO, `${id}.wav`))).toBe(true);
    expect(manifest.license).toBe('CC0-1.0');
  });

  it.each(ids)('%s is 48 kHz mono 16-bit PCM that both native decoders accept', (id) => {
    const w = readWav(id);
    expect([w.riff, w.wave, w.format, w.channels, w.sampleRate, w.bits]).toEqual(['RIFF', 'WAVE', 1, 1, 48000, 16]);
    expect(w.frames).toBeGreaterThan(48000 * 0.3);
    expect(manifest.samples[id].loop).toBe(id.endsWith('_loop'));
  });

  it('loops are seamless (no jump at the loop point)', () => {
    for (const id of ids.filter((i) => i.endsWith('_loop'))) {
      const { bytes, frames } = readWav(id);
      const first = bytes.readInt16LE(44) / 32768;
      const last = bytes.readInt16LE(44 + (frames - 1) * 2) / 32768;
      expect({ id, jump: Math.abs(first - last) < 0.12 }).toEqual({ id, jump: true });
    }
  });

  it('the bomb whistle lasts exactly BOMB_WHISTLE_MS so the boom lands on time', () => {
    expect(Math.round((readWav('war_bomb_whistle').frames / 48000) * 1000)).toBe(BOMB_WHISTLE_MS);
  });

  it.each(['alarm', 'gentle', 'annoyed', 'alarmed', 'war'])('walkup_%s.caf exists and is under 30 s', (name) => {
    const b = readFileSync(join(SOUNDS, `walkup_${name}.caf`));
    expect(b.toString('ascii', 0, 4)).toBe('caff');
    const sampleRate = b.readDoubleBE(20);
    const dataBytes = Number(b.readBigInt64BE(56)) - 4;
    expect(dataBytes / 2 / sampleRate).toBeLessThan(30);
  });
});
