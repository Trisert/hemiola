#!/usr/bin/env node
/**
 * Deterministic synthetic audio fixture generator for Hemiola issue #6.
 *
 * Generates five redistributable PCM16 LE 48 kHz RIFF/WAVE fixtures and a
 * manifest.json documenting seeds, exact event timing, expected levels,
 * channel layout, and SHA-256 checksums. Zero external dependencies.
 *
 * Usage:
 *   node tests/issue-6/generate.mjs <out-dir>
 */

import {createHash} from 'node:crypto';
import {mkdirSync, writeFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

export const SAMPLE_RATE = 48000;
export const PCM16_SCALE = 32767;
export const PCM16_NORM = 32768;

/**
 * Mulberry32 deterministic 32-bit unsigned PRNG returning values in [0, 1).
 *
 * @param {number} seed - Unsigned 32-bit seed integer.
 * @returns {() => number}
 */
export function mulberry32(seed) {
  let state = seed >>> 0;
  return function next() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const FIXTURE_SEEDS = Object.freeze({
  clicks: 0x6c010001,
  kickSweeps: 0x6c010002,
  bass: 0x6c010003,
  stereoImpulses: null,
  stereoIr: 0x6c010005,
  stereoIrLeftMask: 0xa5a5a5a5,
  stereoIrRightMask: 0x5a5a5a5a,
});

function roundTo(value, digits) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function toDb(value) {
  if (!(value > 0) || !Number.isFinite(value)) return null;
  return roundTo(20 * Math.log10(value), 2);
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function quantizePcm16(sample) {
  return Math.round(clamp(sample, -1, 1) * PCM16_SCALE);
}

function midiToHz(midi) {
  return 440 * 2 ** ((midi - 69) / 12);
}

/**
 * Encode one (mono) or two (stereo) Float64Array channels as canonical
 * PCM16 LE RIFF/WAVE bytes.
 *
 * @param {Float64Array[]} channels
 * @param {number} [sampleRate]
 * @returns {Buffer}
 */
export function encodeWavPcm16(channels, sampleRate = SAMPLE_RATE) {
  const numChannels = channels.length;
  if (numChannels !== 1 && numChannels !== 2) {
    throw new Error(`Unsupported channel count: ${numChannels}`);
  }
  const frames = channels[0].length;
  for (let c = 1; c < numChannels; c++) {
    if (channels[c].length !== frames) {
      throw new Error('Channel length mismatch');
    }
  }
  const blockAlign = numChannels * 2;
  const byteRate = sampleRate * blockAlign;
  const dataBytes = frames * blockAlign;
  const buf = Buffer.alloc(44 + dataBytes);

  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16); // PCM chunk size
  buf.writeUInt16LE(1, 20); // PCM format tag
  buf.writeUInt16LE(numChannels, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(byteRate, 28);
  buf.writeUInt16LE(blockAlign, 32);
  buf.writeUInt16LE(16, 34); // bits per sample
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(dataBytes, 40);

  let offset = 44;
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < numChannels; c++) {
      buf.writeInt16LE(quantizePcm16(channels[c][i]), offset);
      offset += 2;
    }
  }
  return buf;
}

/**
 * Decode a PCM16 LE RIFF/WAVE buffer into header metadata and raw Int16
 * channel arrays. Validates RIFF framing, block alignment, and byte rate.
 *
 * @param {Buffer} buf
 */
export function decodeWavPcm16(buf) {
  if (buf.length < 12 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error('Invalid RIFF/WAVE header');
  }
  const riffSize = buf.readUInt32LE(4);
  const end = 8 + riffSize;
  if (riffSize < 4 || end > buf.length) {
    throw new Error('Invalid RIFF size');
  }
  let fmt = null;
  let dataSlice = null;
  let pos = 12;
  while (pos < end) {
    if (pos + 8 > end) throw new Error('Truncated WAV chunk header');
    const id = buf.toString('ascii', pos, pos + 4);
    const size = buf.readUInt32LE(pos + 4);
    const bodyStart = pos + 8;
    const bodyEnd = bodyStart + size;
    const next = bodyEnd + (size & 1);
    if (next > end) throw new Error(`Chunk ${id} exceeds RIFF bounds`);
    if (id === 'fmt ') {
      if (fmt || size < 16) throw new Error('Invalid fmt chunk');
      fmt = {
        format: buf.readUInt16LE(bodyStart),
        channels: buf.readUInt16LE(bodyStart + 2),
        sampleRate: buf.readUInt32LE(bodyStart + 4),
        byteRate: buf.readUInt32LE(bodyStart + 8),
        blockAlign: buf.readUInt16LE(bodyStart + 12),
        bitsPerSample: buf.readUInt16LE(bodyStart + 14),
      };
    } else if (id === 'data') {
      if (dataSlice) throw new Error('Duplicate data chunk');
      dataSlice = buf.subarray(bodyStart, bodyEnd);
    }
    pos = next;
  }
  if (!fmt || !dataSlice) throw new Error('WAV missing fmt or data chunk');
  if (fmt.format !== 1 || fmt.bitsPerSample !== 16) throw new Error('Only PCM16 WAV supported');
  if (fmt.channels !== 1 && fmt.channels !== 2) throw new Error('Only mono or stereo WAV supported');
  const expectedAlign = fmt.channels * 2;
  if (fmt.blockAlign !== expectedAlign || fmt.byteRate !== fmt.sampleRate * expectedAlign) {
    throw new Error('Invalid blockAlign or byteRate');
  }
  if (dataSlice.length % fmt.blockAlign !== 0) throw new Error('Unaligned PCM data');

  const frames = dataSlice.length / fmt.blockAlign;
  const rawChannels = Array.from({length: fmt.channels}, () => new Int16Array(frames));
  const floatChannels = Array.from({length: fmt.channels}, () => new Float64Array(frames));
  let off = 0;
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < fmt.channels; c++) {
      const sample = dataSlice.readInt16LE(off);
      rawChannels[c][i] = sample;
      floatChannels[c][i] = sample / PCM16_NORM;
      off += 2;
    }
  }
  return {...fmt, frames, rawChannels, floatChannels};
}

/**
 * Measure PCM16 sample metrics matching Hemiola's `hem analyze` conventions
 * (sample / 32768.0 normalization, clipped at i16 MIN/MAX, DC on channel 0).
 *
 * @param {Int16Array[]} rawChannels
 */
export function measurePcm(rawChannels) {
  const numChannels = rawChannels.length;
  const frames = rawChannels[0].length;
  let peak = 0;
  let sumSq = 0;
  let dc0 = 0;
  let clippedSamples = 0;
  let quietSamples = 0;
  let lSq = 0;
  let rSq = 0;
  let lr = 0;

  for (let i = 0; i < frames; i++) {
    let x0 = 0;
    let x1 = 0;
    for (let c = 0; c < numChannels; c++) {
      const raw = rawChannels[c][i];
      const x = raw / PCM16_NORM;
      const a = Math.abs(x);
      if (a > peak) peak = a;
      sumSq += x * x;
      if (c === 0) {
        dc0 += x;
        x0 = x;
      } else {
        x1 = x;
      }
      if (raw === -32768 || raw === 32767) clippedSamples++;
      if (a < 0.001) quietSamples++;
    }
    if (numChannels === 2) {
      lSq += x0 * x0;
      rSq += x1 * x1;
      lr += x0 * x1;
    }
  }

  const totalSamples = frames * numChannels;
  const rms = Math.sqrt(sumSq / Math.max(1, totalSamples));
  const denom = Math.sqrt(lSq * rSq);
  const stereoCorrelation = numChannels === 2 && denom > 0 ? roundTo(clamp(lr / denom, -1, 1), 6) : null;

  return {
    peak: roundTo(peak, 4),
    peakDb: toDb(peak),
    rms: roundTo(rms, 4),
    rmsDb: toDb(rms),
    dcOffset: roundTo(dc0 / Math.max(1, frames), 6),
    clippedSamples,
    silentPct: roundTo((quietSamples / Math.max(1, totalSamples)) * 100, 1),
    stereoCorrelation,
  };
}

function sha256Hex(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

function buildClicks() {
  const frames = SAMPLE_RATE * 2; // 2.000 s
  const mono = new Float64Array(frames);
  const rng = mulberry32(FIXTURE_SEEDS.clicks);
  const grid = [
    {frame: 0, base: 0.8, jitter: false, role: 'downbeat'},
    {frame: 12000, base: -0.45, jitter: true, role: 'offbeat-neg'},
    {frame: 24000, base: 0.6, jitter: true, role: 'beat-2'},
    {frame: 36000, base: -0.45, jitter: true, role: 'offbeat-neg'},
    {frame: 48000, base: 0.72, jitter: true, role: 'beat-3'},
    {frame: 60000, base: -0.45, jitter: true, role: 'offbeat-neg'},
    {frame: 72000, base: 0.6, jitter: true, role: 'beat-4'},
    {frame: 84000, base: -0.45, jitter: true, role: 'offbeat-neg'},
  ];

  const events = grid.map((entry) => {
    const scale = entry.jitter ? 0.9 + rng() * 0.18 : 1.0;
    const amp = roundTo(clamp(entry.base * scale, -0.78, 0.8), 6);
    mono[entry.frame] = amp;
    return {
      role: entry.role,
      frame: entry.frame,
      timeSec: roundTo(entry.frame / SAMPLE_RATE, 6),
      amplitude: amp,
      channel: 'M',
    };
  });

  return {
    file: 'clicks.wav',
    kind: 'clicks',
    description: 'Mono single-sample Dirac click train at 120 BPM eighth-note spacing (0.250 s) with alternating polarity and seeded off-beat amplitudes.',
    seed: FIXTURE_SEEDS.clicks,
    seedHex: `0x${FIXTURE_SEEDS.clicks.toString(16).padStart(8, '0')}`,
    channels: 1,
    channelLayout: ['M'],
    sampleRate: SAMPLE_RATE,
    frames,
    durationSec: frames / SAMPLE_RATE,
    pcmChannels: [mono],
    events,
  };
}

function buildKickSweeps() {
  const frames = SAMPLE_RATE * 4; // 4.000 s
  const mono = new Float64Array(frames);
  const rng = mulberry32(FIXTURE_SEEDS.kickSweeps);
  const activeFrames = Math.round(0.5 * SAMPLE_RATE); // 24000
  const fadeOutFrames = Math.round(0.02 * SAMPLE_RATE); // 960

  const hits = [
    {frame: 0, fStart: 160, fEnd: 48, tauFreq: 0.045, tauAmp: 0.14, gain: 0.8, clickGain: 0.08},
    {frame: 48000, fStart: 180, fEnd: 52, tauFreq: 0.035, tauAmp: 0.12, gain: 0.72, clickGain: 0.08},
    {frame: 96000, fStart: 140, fEnd: 42, tauFreq: 0.055, tauAmp: 0.16, gain: 0.8, clickGain: 0.06},
    {frame: 144000, fStart: 200, fEnd: 55, tauFreq: 0.03, tauAmp: 0.1, gain: 0.68, clickGain: 0.08},
  ];

  const events = hits.map((hit, idx) => {
    let hitPeak = 0;
    for (let i = 0; i < activeFrames; i++) {
      const t = i / SAMPLE_RATE;
      const phase =
        2 * Math.PI * (hit.fEnd * t + (hit.fStart - hit.fEnd) * hit.tauFreq * (1 - Math.exp(-t / hit.tauFreq)));
      const ampEnv = Math.exp(-t / hit.tauAmp);
      const fadeOut =
        i >= activeFrames - fadeOutFrames
          ? 0.5 * (1 + Math.cos((Math.PI * (i - (activeFrames - fadeOutFrames))) / fadeOutFrames))
          : 1;
      const transient = (rng() * 2 - 1) * hit.clickGain * Math.exp(-t / 0.002);
      const sample = clamp((hit.gain * Math.sin(phase) * ampEnv + transient) * fadeOut, -0.95, 0.95);
      mono[hit.frame + i] = sample;
      const abs = Math.abs(sample);
      if (abs > hitPeak) hitPeak = abs;
    }
    return {
      index: idx,
      frame: hit.frame,
      endFrame: hit.frame + activeFrames,
      timeSec: hit.frame / SAMPLE_RATE,
      activeSec: activeFrames / SAMPLE_RATE,
      fStartHz: hit.fStart,
      fEndHz: hit.fEnd,
      tauFreqSec: hit.tauFreq,
      tauAmpSec: hit.tauAmp,
      gain: hit.gain,
      clickGain: hit.clickGain,
      targetPeak: roundTo(hitPeak, 4),
    };
  });

  return {
    file: 'kick-sweeps.wav',
    kind: 'kick-sweeps',
    description: 'Four mono exponential pitch-sweep kick hits (0.500 s active + 0.500 s silence) with seeded 2 ms attack noise transients.',
    seed: FIXTURE_SEEDS.kickSweeps,
    seedHex: `0x${FIXTURE_SEEDS.kickSweeps.toString(16).padStart(8, '0')}`,
    channels: 1,
    channelLayout: ['M'],
    sampleRate: SAMPLE_RATE,
    frames,
    durationSec: frames / SAMPLE_RATE,
    pcmChannels: [mono],
    events,
  };
}

function buildBass() {
  const frames = SAMPLE_RATE * 4; // 4.000 s
  const mono = new Float64Array(frames);
  const rng = mulberry32(FIXTURE_SEEDS.bass);
  const activeFrames = Math.round(0.75 * SAMPLE_RATE); // 36000
  const attackFrames = Math.round(0.01 * SAMPLE_RATE); // 480 (10 ms)
  const releaseFrames = Math.round(0.04 * SAMPLE_RATE); // 1920 (40 ms)
  const harmonicWeights = [1.0, 0.35, 0.18, 0.08];

  const notes = [
    {name: 'A1', midi: 33, frame: 0, targetPeak: 0.7},
    {name: 'C2', midi: 36, frame: 48000, targetPeak: 0.65},
    {name: 'E2', midi: 40, frame: 96000, targetPeak: 0.65},
    {name: 'G2', midi: 43, frame: 144000, targetPeak: 0.7},
  ];

  const events = notes.map((note) => {
    const freq = midiToHz(note.midi);
    const phases = [0, rng() * 0.05 * 2 * Math.PI, rng() * 0.05 * 2 * Math.PI, rng() * 0.05 * 2 * Math.PI];
    const buf = new Float64Array(activeFrames);
    let rawPeak = 0;

    for (let i = 0; i < activeFrames; i++) {
      const t = i / SAMPLE_RATE;
      let env = 1;
      if (i < attackFrames) {
        env = 0.5 * (1 - Math.cos((Math.PI * i) / attackFrames));
      } else if (i >= activeFrames - releaseFrames) {
        env = 0.5 * (1 + Math.cos((Math.PI * (i - (activeFrames - releaseFrames))) / releaseFrames));
      }
      let sum = 0;
      for (let h = 0; h < harmonicWeights.length; h++) {
        sum += harmonicWeights[h] * Math.sin(2 * Math.PI * freq * (h + 1) * t + phases[h]);
      }
      const sample = sum * env;
      buf[i] = sample;
      const abs = Math.abs(sample);
      if (abs > rawPeak) rawPeak = abs;
    }

    const scale = rawPeak > 0 ? note.targetPeak / rawPeak : 0;
    for (let i = 0; i < activeFrames; i++) {
      mono[note.frame + i] = buf[i] * scale;
    }

    return {
      note: note.name,
      midi: note.midi,
      frequencyHz: roundTo(freq, 4),
      frame: note.frame,
      endFrame: note.frame + activeFrames,
      timeSec: note.frame / SAMPLE_RATE,
      activeSec: activeFrames / SAMPLE_RATE,
      targetPeak: note.targetPeak,
      harmonicPhasesRad: phases.map((p) => roundTo(p, 6)),
    };
  });

  return {
    file: 'bass.wav',
    kind: 'bass',
    description: 'Four mono additive bass notes (A1, C2, E2, G2; 0.750 s active + 0.250 s silence) with harmonics 1-4, raised-cosine 10 ms/40 ms envelope, and seeded harmonic micro-phases.',
    seed: FIXTURE_SEEDS.bass,
    seedHex: `0x${FIXTURE_SEEDS.bass.toString(16).padStart(8, '0')}`,
    channels: 1,
    channelLayout: ['M'],
    sampleRate: SAMPLE_RATE,
    frames,
    durationSec: frames / SAMPLE_RATE,
    pcmChannels: [mono],
    events,
  };
}

function buildStereoImpulses() {
  const frames = SAMPLE_RATE * 2; // 2.000 s
  const left = new Float64Array(frames);
  const right = new Float64Array(frames);

  const events = [
    {role: 'left-only', frameL: 4800, ampL: 0.8, frameR: null, ampR: 0},
    {role: 'right-only', frameL: null, ampL: 0, frameR: 19200, ampR: 0.8},
    {role: 'center-in-phase', frameL: 33600, ampL: 0.7, frameR: 33600, ampR: 0.7},
    {role: 'center-anti-phase', frameL: 48000, ampL: 0.6, frameR: 48000, ampR: -0.6},
    {role: 'left-leads-1ms', frameL: 62400, ampL: 0.75, frameR: 62448, ampR: 0.75},
    {role: 'right-leads-5ms', frameL: 77040, ampL: 0.75, frameR: 76800, ampR: 0.75},
  ];

  for (const ev of events) {
    if (ev.frameL !== null) left[ev.frameL] = ev.ampL;
    if (ev.frameR !== null) right[ev.frameR] = ev.ampR;
  }

  return {
    file: 'stereo-impulses.wav',
    kind: 'stereo-impulses',
    description: 'Analytical stereo interleaved [L, R] Dirac impulses covering L-only, R-only, in-phase center, anti-phase center, L-leads-R (+48 frames / 1.000 ms), and R-leads-L (+240 frames / 5.000 ms). No PRNG draws.',
    seed: null,
    seedHex: null,
    channels: 2,
    channelLayout: ['L', 'R'],
    sampleRate: SAMPLE_RATE,
    frames,
    durationSec: frames / SAMPLE_RATE,
    pcmChannels: [left, right],
    events: events.map((ev) => ({
      role: ev.role,
      frameL: ev.frameL,
      timeLSec: ev.frameL !== null ? roundTo(ev.frameL / SAMPLE_RATE, 6) : null,
      ampL: ev.ampL,
      frameR: ev.frameR,
      timeRSec: ev.frameR !== null ? roundTo(ev.frameR / SAMPLE_RATE, 6) : null,
      ampR: ev.ampR,
      itdFramesRMinusL: ev.frameL !== null && ev.frameR !== null ? ev.frameR - ev.frameL : null,
    })),
  };
}

function buildStereoIr() {
  const frames = SAMPLE_RATE; // 1.000 s
  const left = new Float64Array(frames);
  const right = new Float64Array(frames);
  const seedL = (FIXTURE_SEEDS.stereoIr ^ FIXTURE_SEEDS.stereoIrLeftMask) >>> 0;
  const seedR = (FIXTURE_SEEDS.stereoIr ^ FIXTURE_SEEDS.stereoIrRightMask) >>> 0;
  const rngL = mulberry32(seedL);
  const rngR = mulberry32(seedR);

  const direct = {role: 'direct', frame: 0, ampL: 0.5, ampR: 0.5};
  left[direct.frame] += direct.ampL;
  right[direct.frame] += direct.ampR;

  const earlyReflections = [
    {role: 'early-1', frame: 432, ampL: 0.18, ampR: 0.06},
    {role: 'early-2', frame: 672, ampL: -0.05, ampR: 0.16},
    {role: 'early-3', frame: 1056, ampL: 0.11, ampR: -0.09},
    {role: 'early-4', frame: 1584, ampL: -0.08, ampR: 0.1},
    {role: 'early-5', frame: 2256, ampL: 0.06, ampR: -0.06},
  ];
  for (const er of earlyReflections) {
    left[er.frame] += er.ampL;
    right[er.frame] += er.ampR;
  }

  const tailStartFrame = 240; // 5.0 ms
  const tailDecaySec = 0.18;
  const tailGain = 0.06;
  const tailFadeFrames = Math.round(0.05 * SAMPLE_RATE); // 2400 (50 ms)
  for (let i = tailStartFrame; i < frames; i++) {
    const t = (i - tailStartFrame) / SAMPLE_RATE;
    const env = tailGain * Math.exp(-t / tailDecaySec);
    const fade =
      i >= frames - tailFadeFrames
        ? 0.5 * (1 + Math.cos((Math.PI * (i - (frames - tailFadeFrames))) / tailFadeFrames))
        : 1;
    left[i] = clamp(left[i] + (rngL() * 2 - 1) * env * fade, -0.95, 0.95);
    right[i] = clamp(right[i] + (rngR() * 2 - 1) * env * fade, -0.95, 0.95);
  }

  return {
    file: 'stereo-ir.wav',
    kind: 'stereo-ir',
    description: 'Synthetic decorrelated stereo [L, R] impulse response with direct spike at frame 0, five discrete early reflections, and independent seeded decaying noise tails.',
    seed: FIXTURE_SEEDS.stereoIr,
    seedHex: `0x${FIXTURE_SEEDS.stereoIr.toString(16).padStart(8, '0')}`,
    derivedSeeds: {
      L: `0x${seedL.toString(16).padStart(8, '0')}`,
      R: `0x${seedR.toString(16).padStart(8, '0')}`,
    },
    channels: 2,
    channelLayout: ['L', 'R'],
    sampleRate: SAMPLE_RATE,
    frames,
    durationSec: frames / SAMPLE_RATE,
    pcmChannels: [left, right],
    events: [
      direct,
      ...earlyReflections,
    ].map((e) => ({
      role: e.role,
      frame: e.frame,
      timeSec: roundTo(e.frame / SAMPLE_RATE, 6),
      ampL: e.ampL,
      ampR: e.ampR,
    })),
    tail: {
      startFrame: tailStartFrame,
      startTimeSec: tailStartFrame / SAMPLE_RATE,
      decayTauSec: tailDecaySec,
      gain: tailGain,
      endFadeMs: 50,
    },
  };
}

/**
 * Generate all fixtures in memory with encoded WAV buffers and manifest metadata.
 */
export function generateFixtures() {
  const builders = [buildClicks, buildKickSweeps, buildBass, buildStereoImpulses, buildStereoIr];
  const entries = builders.map((build) => {
    const spec = build();
    const wav = encodeWavPcm16(spec.pcmChannels, spec.sampleRate);
    const decoded = decodeWavPcm16(wav);
    const measured = measurePcm(decoded.rawChannels);
    const {pcmChannels, ...meta} = spec;
    return {
      meta: {
        ...meta,
        format: 'PCM16 LE RIFF/WAVE',
        bytes: wav.length,
        sha256: sha256Hex(wav),
        expected: measured,
      },
      wav,
    };
  });

  const manifest = {
    schema: 'hemiola.issue-6.fixtures/v1',
    license: 'AGPL-3.0-or-later (100% synthetic, redistributable)',
    prng: 'mulberry32 (unsigned 32-bit)',
    sampleRate: SAMPLE_RATE,
    encoding: {
      container: 'RIFF/WAVE',
      format: 'PCM16 little-endian',
      encodeScale: PCM16_SCALE,
      analyzeNorm: PCM16_NORM,
      stereoLayout: 'interleaved [L, R]',
    },
    fixtures: entries.map((e) => e.meta),
  };

  return {manifest, files: new Map(entries.map((e) => [e.meta.file, e.wav]))};
}

/**
 * Write all generated WAV files and manifest.json to `outDir`.
 *
 * @param {string} outDir
 */
export function writeFixtures(outDir) {
  const absDir = resolve(outDir);
  mkdirSync(absDir, {recursive: true});
  const {manifest, files} = generateFixtures();
  for (const [name, buf] of files) {
    writeFileSync(join(absDir, name), buf);
  }
  const manifestPath = join(absDir, 'manifest.json');
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  return {outDir: absDir, manifestPath, manifest};
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) {
  const outArg = process.argv[2];
  if (!outArg) {
    console.error('Usage: node tests/issue-6/generate.mjs <out-dir>');
    process.exit(1);
  }
  const {outDir, manifestPath, manifest} = writeFixtures(outArg);
  console.log(
    JSON.stringify(
      {
        outDir,
        manifest: manifestPath,
        count: manifest.fixtures.length,
        files: manifest.fixtures.map((f) => ({
          file: f.file,
          channels: f.channels,
          frames: f.frames,
          bytes: f.bytes,
          peak: f.expected.peak,
          rms: f.expected.rms,
          sha256: f.sha256,
        })),
      },
      null,
      2,
    ),
  );
}
