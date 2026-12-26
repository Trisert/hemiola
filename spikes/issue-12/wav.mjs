// Minimal atomic RIFF/WAVE mono 16-bit PCM reader/writer (zero dependencies).
import { openSync, writeFileSync, readFileSync, renameSync, closeSync, fsyncSync, unlinkSync } from 'node:fs';
import { join, dirname } from 'node:path';

export const PCM16_SCALE = 32768;
export const PCM16_MIN = -32768;
export const PCM16_MAX = 32767;

export function floatToPcm16(sample) {
  if (!Number.isFinite(sample)) {
    throw new RangeError(`Non-finite sample encountered: ${sample}`);
  }
  const scaled = Math.round(sample * PCM16_SCALE);
  if (scaled < PCM16_MIN) return PCM16_MIN;
  if (scaled > PCM16_MAX) return PCM16_MAX;
  return scaled;
}

export function encodePcm16Array(samples) {
  const out = new Int16Array(samples.length);
  let clipped = 0;
  for (let i = 0; i < samples.length; i++) {
    if (!Number.isFinite(samples[i])) throw new RangeError(`Non-finite sample at ${i}`);
    const scaled = Math.round(samples[i] * PCM16_SCALE);
    if (scaled < PCM16_MIN) {
      out[i] = PCM16_MIN;
      clipped++;
    } else if (scaled > PCM16_MAX) {
      out[i] = PCM16_MAX;
      clipped++;
    } else {
      out[i] = scaled;
    }
  }
  return { pcm16: out, clipped };
}

export function decodePcm16Array(pcm16) {
  const out = new Float64Array(pcm16.length);
  for (let i = 0; i < pcm16.length; i++) {
    out[i] = pcm16[i] / PCM16_SCALE;
  }
  return out;
}

export function buildWavBuffer(pcm16, sampleRate) {
  if (!Number.isInteger(sampleRate) || sampleRate < 8000 || sampleRate > 192000) {
    throw new RangeError(`Invalid sampleRate: ${sampleRate}`);
  }
  const dataBytes = pcm16.length * 2;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16); // PCM fmt chunk size
  buf.writeUInt16LE(1, 20); // PCM format
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28); // byte rate
  buf.writeUInt16LE(2, 32); // block align
  buf.writeUInt16LE(16, 34); // bits per sample
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(dataBytes, 40);

  for (let i = 0; i < pcm16.length; i++) {
    buf.writeInt16LE(pcm16[i], 44 + i * 2);
  }
  return buf;
}

export function writeWavAtomic(filePath, pcm16, sampleRate) {
  writeAtomic(filePath, buildWavBuffer(pcm16, sampleRate));
}

export function writeAtomic(filePath, buf) {
  const tmpPath = join(dirname(filePath), `.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}.tmp`);
  let fd;
  try {
    fd = openSync(tmpPath, 'wx');
    writeFileSync(fd, buf);
    fsyncSync(fd);
    closeSync(fd);
    fd = undefined;
    renameSync(tmpPath, filePath);
  } catch (err) {
    if (fd !== undefined) closeSync(fd);
    try {
      unlinkSync(tmpPath);
    } catch {
      // ignore cleanup error
    }
    throw err;
  }
}

export function readWavPcm16(filePath) {
  const buf = readFileSync(filePath);
  if (buf.length < 44 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error(`Invalid WAV header in ${filePath}`);
  }
  const format = buf.readUInt16LE(20);
  const channels = buf.readUInt16LE(22);
  const sampleRate = buf.readUInt32LE(24);
  const bitsPerSample = buf.readUInt16LE(34);
  const dataBytes = buf.readUInt32LE(40);
  if (format !== 1 || channels !== 1 || bitsPerSample !== 16) {
    throw new Error(`Expected mono PCM16 WAV in ${filePath}, got fmt=${format} ch=${channels} bits=${bitsPerSample}`);
  }
  if (44 + dataBytes > buf.length || (dataBytes & 1) !== 0) {
    throw new Error(`Truncated or misaligned WAV data in ${filePath}`);
  }
  const count = dataBytes >> 1;
  const pcm16 = new Int16Array(count);
  for (let i = 0; i < count; i++) {
    pcm16[i] = buf.readInt16LE(44 + i * 2);
  }
  return { sampleRate, pcm16 };
}
