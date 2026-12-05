/** 16-bit PCM encoders: RIFF/WAVE (Android + iOS engine) and CAF (iOS notification/AlarmKit sounds). */

function toPcm16(x) {
  const out = Buffer.alloc(x.length * 2);
  for (let i = 0; i < x.length; i++) {
    const v = Math.max(-1, Math.min(1, x[i]));
    out.writeInt16LE(Math.round(v < 0 ? v * 32768 : v * 32767), i * 2);
  }
  return out;
}

export function encodeWav(x, sampleRate) {
  const data = toPcm16(x);
  const h = Buffer.alloc(44);
  h.write('RIFF', 0, 'ascii');
  h.writeUInt32LE(36 + data.length, 4);
  h.write('WAVE', 8, 'ascii');
  h.write('fmt ', 12, 'ascii');
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20); // PCM
  h.writeUInt16LE(1, 22); // mono
  h.writeUInt32LE(sampleRate, 24);
  h.writeUInt32LE(sampleRate * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write('data', 36, 'ascii');
  h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}

/** Apple Core Audio Format, linear PCM, little-endian samples, mono. */
export function encodeCaf(x, sampleRate) {
  const data = toPcm16(x);
  const head = Buffer.alloc(8);
  head.write('caff', 0, 'ascii');
  head.writeUInt16BE(1, 4);
  head.writeUInt16BE(0, 6);

  const desc = Buffer.alloc(12 + 32);
  desc.write('desc', 0, 'ascii');
  desc.writeBigInt64BE(32n, 4);
  desc.writeDoubleBE(sampleRate, 12);
  desc.write('lpcm', 20, 'ascii');
  desc.writeUInt32BE(2, 24); // kCAFLinearPCMFormatFlagIsLittleEndian
  desc.writeUInt32BE(2, 28); // bytes per packet
  desc.writeUInt32BE(1, 32); // frames per packet
  desc.writeUInt32BE(1, 36); // channels
  desc.writeUInt32BE(16, 40); // bits per channel

  const dataHead = Buffer.alloc(12 + 4);
  dataHead.write('data', 0, 'ascii');
  dataHead.writeBigInt64BE(BigInt(4 + data.length), 4);
  dataHead.writeUInt32BE(0, 12); // edit count
  return Buffer.concat([head, desc, dataHead, data]);
}

/** Reads back a file written by encodeWav (used by the asset test). */
export function decodeWav(bytes) {
  if (bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WAVE') throw new Error('not WAV');
  const channels = bytes.readUInt16LE(22), sampleRate = bytes.readUInt32LE(24), bits = bytes.readUInt16LE(34);
  const n = bytes.readUInt32LE(40) / 2;
  const samples = new Float32Array(n);
  for (let i = 0; i < n; i++) samples[i] = bytes.readInt16LE(44 + i * 2) / 32768;
  return { channels, sampleRate, bits, samples };
}
