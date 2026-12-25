#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateHmp2 } from '../lib/hmp2.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');
const EXAMPLE_PATH = path.join(REPO_ROOT, 'examples', 'v2-headless.js');

const DEFAULT_HEM_BIN = path.join(REPO_ROOT, 'rust/target/release/hem');
const DEFAULT_BLOOD_LIB = path.join(REPO_ROOT, 'rust/target/engine-native/libhem_engine.so');
const DEFAULT_SPIKE_BIN = path.join(
  REPO_ROOT,
  'spikes',
  'rust-dsp',
  'target',
  'release',
  'rust-dsp-spike',
);

const HMP2_HEADER_BYTES = 32;
const HMP2_CHANNEL_BYTES = 64;
const HMP2_FX_BYTES = 64;
const HMP2_EVENT_BYTES = 32;
const HMP2_AUTO_BYTES = 16;
const HMP2_CH_EXT_BYTES = 32;
const HMP2_BUS_BYTES = 32;
const HMP2_SAMPLE_RATE = 48000;
const HMP2_MAX_FRAMES = 28_800_000;
const HMP2_MAX_CHANNELS = 16;
const HMP2_MAX_BUSES = 16;
const HMP2_MAX_EVENTS = 65536;
const HMP2_MAX_AUTOMATIONS = 65536;
const DEFAULT_WARMUP = 5;
const DEFAULT_RUNS = 30;
const MAX_WARMUP = 10_000;
const MAX_RUNS = 100_000;
const EPS = 1e-6;

const DEFAULT_FX = Object.freeze({
  reverbTime: 2.0,
  reverbDamp: 0.4,
  reverbPredelayMs: 0.0,
  reverbReturn: 0.0,
  delayTimeMs: 250.0,
  delayFeedback: 0.0,
  delayReturn: 0.0,
  reserved: 0.0,
  chorusRate: 0.5,
  chorusDepth: 0.0,
  chorusMix: 0.0,
  chorusReturn: 0.0,
  masterGain: 1.0,
  compThresholdDb: -12.0,
  compRatio: 2.0,
  ceiling: 0.98,
});

const isFmPreset = (preset) => preset >= 0 && preset <= 3;
const isPluckPreset = (preset) => preset === 8 || preset === 9;
const isSupportedPreset = (preset) => isFmPreset(preset) || isPluckPreset(preset);

function inRange(value, lo, hi) {
  return Number.isFinite(value) && value >= lo - EPS && value <= hi + EPS;
}

function assertInRange(value, lo, hi, label) {
  if (!inRange(value, lo, hi)) {
    throw new Error(`${label} out of range [${lo}, ${hi}]: ${value}`);
  }
}

function assertNoNul(value, label) {
  if (typeof value !== 'string' || value.length === 0 || value.includes('\0')) {
    throw new Error(`Invalid path for ${label}`);
  }
  return value;
}

function resolvePathEnv(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  assertNoNul(raw, name);
  return path.resolve(raw);
}

function parsePositiveIntEnv(name, fallback, min, max) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  if (!/^\d+$/.test(raw)) {
    throw new Error(`${name} must be an integer in [${min}, ${max}], got ${JSON.stringify(raw)}`);
  }
  const n = Number.parseInt(raw, 10);
  if (!Number.isSafeInteger(n) || n < min || n > max) {
    throw new Error(`${name} must be in [${min}, ${max}], got ${raw}`);
  }
  return n;
}

function assertFileAccess(filePath, mode, label) {
  let stat;
  try {
    stat = fs.statSync(filePath);
  } catch (err) {
    throw new Error(`${label} not found: ${filePath} (${err.message})`);
  }
  if (!stat.isFile()) {
    throw new Error(`${label} is not a regular file: ${filePath}`);
  }
  try {
    fs.accessSync(filePath, mode);
  } catch (err) {
    throw new Error(`${label} is not accessible: ${filePath} (${err.message})`);
  }
}

function sha256Hex(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function runCommand(binary, args, cwd, label) {
  const res = spawnSync(binary, args, {
    cwd,
    encoding: 'utf8',
    shell: false,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (res.error) {
    throw new Error(`${label} failed to execute (${binary}): ${res.error.message}`);
  }
  if (res.signal) {
    throw new Error(`${label} terminated by signal ${res.signal}`);
  }
  if (res.status !== 0) {
    const stderr = (res.stderr || '').trim();
    const stdout = (res.stdout || '').trim();
    const detail = [stderr, stdout].filter(Boolean).join('\n');
    throw new Error(`${label} exited with code ${res.status}${detail ? `\n${detail}` : ''}`);
  }
  return { stdout: res.stdout || '', stderr: res.stderr || '' };
}

function parseHmp2(raw) {
  if (validateHmp2(raw)) throw new Error('Invalid HMP2');
  const version=raw.readUInt16LE(4), flags=raw.readUInt16LE(6), frames=raw.readUInt32LE(12);
  const channels=Array.from({length:raw.readUInt16LE(20)},(_,index)=>{
    const offset=32+64*index;
    return {index,offset,preset:raw.readUInt16LE(offset),gain:raw.readFloatLE(offset+4),pan:raw.readFloatLE(offset+8),cutoffHz:0,brightness:raw.readFloatLE(offset+12),space:raw.readFloatLE(offset+16),punch:raw.readFloatLE(offset+20),tuneSemitones:raw.readFloatLE(offset+48)};
  });
  const events=Array.from({length:raw.readUInt32LE(24)},(_,i)=>{
    const offset=32+64*channels.length+64+32*i;
    return {offset,channel:raw.readUInt16LE(offset+16),presetOverride:raw.readUInt16LE(offset+18)};
  });
  return {version,flags,frames,channels,events,raw,numChannels:channels.length,numEvents:events.length,numAutomations:raw.readUInt32LE(28),numBuses:raw.readUInt16LE(22)};
}

function buildSubsetV1(project, name, predicate) {
  const keptChannels = project.channels.filter((ch) => predicate(ch.preset));
  if (keptChannels.length === 0 || keptChannels.length > HMP2_MAX_CHANNELS) {
    throw new Error(`Subset "${name}" has invalid kept channel count: ${keptChannels.length}`);
  }

  const channelMap = new Map();
  keptChannels.forEach((ch, newIdx) => {
    channelMap.set(ch.index, newIdx);
  });

  const keptEventSlices = [];
  let prevStart = 0;
  for (const ev of project.events) {
    const newCh = channelMap.get(ev.channel);
    if (newCh === undefined) continue;
    const effectivePreset =
      ev.presetOverride === 0xffff ? project.channels[ev.channel].preset : ev.presetOverride;
    if (!predicate(effectivePreset)) continue;

    const slice = Buffer.from(project.raw.subarray(ev.offset, ev.offset + HMP2_EVENT_BYTES));
    const startFrame = slice.readUInt32LE(0);
    if (keptEventSlices.length > 0 && startFrame < prevStart) {
      throw new Error(`Subset "${name}" event ordering violation: ${startFrame} < ${prevStart}`);
    }
    prevStart = startFrame;
    slice.writeUInt16LE(newCh, 16);
    keptEventSlices.push(slice);
  }

  if (keptEventSlices.length === 0 || keptEventSlices.length > HMP2_MAX_EVENTS) {
    throw new Error(`Subset "${name}" has invalid kept event count: ${keptEventSlices.length}`);
  }

  const totalBytes =
    HMP2_HEADER_BYTES +
    HMP2_CHANNEL_BYTES * keptChannels.length +
    HMP2_FX_BYTES +
    HMP2_EVENT_BYTES * keptEventSlices.length;
  const out = Buffer.alloc(totalBytes);

  out.write('HMP2', 0, 'ascii');
  out.writeUInt16LE(1, 4);
  out.writeUInt16LE((project.flags & 1) | 2, 6);
  out.writeUInt32LE(totalBytes, 8);
  out.writeUInt32LE(project.frames, 12);
  out.writeUInt32LE(HMP2_SAMPLE_RATE, 16);
  out.writeUInt16LE(keptChannels.length, 20);
  out.writeUInt16LE(0, 22);
  out.writeUInt32LE(keptEventSlices.length, 24);
  out.writeUInt32LE(0, 28);

  let o = HMP2_HEADER_BYTES;
  for (const ch of keptChannels) {
    out.writeUInt16LE(ch.preset, o);
    out.writeUInt16LE(0, o + 2);
    out.writeFloatLE(ch.gain, o + 4);
    out.writeFloatLE(ch.pan, o + 8);
    out.writeFloatLE(ch.brightness, o + 12);
    out.writeFloatLE(ch.space, o + 16);
    out.writeFloatLE(ch.punch, o + 20);
    out.writeFloatLE(0.0, o + 24);
    out.writeFloatLE(ch.cutoffHz, o + 28);
    out.writeFloatLE(-1.0, o + 32);
    out.writeFloatLE(0.0, o + 36);
    out.writeFloatLE(0.0, o + 40);
    out.writeFloatLE(0.0, o + 44);
    out.writeFloatLE(ch.tuneSemitones, o + 48);
    out.writeFloatLE(0.0, o + 52);
    out.writeFloatLE(0.0, o + 56);
    out.writeFloatLE(0.0, o + 60);
    o += HMP2_CHANNEL_BYTES;
  }

  out.writeFloatLE(DEFAULT_FX.reverbTime, o + 0);
  out.writeFloatLE(DEFAULT_FX.reverbDamp, o + 4);
  out.writeFloatLE(DEFAULT_FX.reverbPredelayMs, o + 8);
  out.writeFloatLE(0.0, o + 12);
  out.writeFloatLE(DEFAULT_FX.delayTimeMs, o + 16);
  out.writeFloatLE(0.0, o + 20);
  out.writeFloatLE(0.0, o + 24);
  out.writeFloatLE(0.0, o + 28);
  out.writeFloatLE(DEFAULT_FX.chorusRate, o + 32);
  out.writeFloatLE(0.0, o + 36);
  out.writeFloatLE(0.0, o + 40);
  out.writeFloatLE(0.0, o + 44);
  const masterOffset=32+64*project.channels.length+48;
  project.raw.copy(out,o+48,masterOffset,masterOffset+16);
  o += HMP2_FX_BYTES;

  for (const slice of keptEventSlices) {
    slice.copy(out, o);
    o += HMP2_EVENT_BYTES;
  }

  if (o !== totalBytes) {
    throw new Error(`Subset "${name}" write cursor mismatch: ${o} !== ${totalBytes}`);
  }

  const validationCode = validateHmp2(out);
  if (validationCode !== 0) {
    throw new Error(`Subset "${name}" failed validateHmp2 with code ${validationCode}`);
  }

  return {
    name,
    buffer: out,
    sha256: sha256Hex(out),
    frames: project.frames,
    channels: keptChannels.map((ch, idx) => ({
      subsetIndex: idx,
      sourceIndex: ch.index,
      preset: ch.preset,
    })),
    eventCount: keptEventSlices.length,
  };
}

function parseSpikeBenchOutput(stdout, expectedSha) {
  const normalized = stdout.replace(/\r\n/g, '\n');
  const shaMatch = normalized.match(/^HMP2 sha256:\s+([0-9a-f]{64})\b/m);
  const cfgMatch = normalized.match(
    /^config:\s+frames=(\d+)\s+channels=(\d+)\s+events=(\d+)\s+stem=(-?\d+)\s+warmup=(\d+)\s+runs=(\d+)\s+rtol=([^\s]+)\s+atol=([^\s]+)$/m,
  );
  const rustMatch = normalized.match(
    /^Rust:\s+median=([0-9]+(?:\.[0-9]+)?)\s+ms\s+p95=([0-9]+(?:\.[0-9]+)?)\s+ms$/m,
  );
  const bloodMatch = normalized.match(
    /^Blood:\s+median=([0-9]+(?:\.[0-9]+)?)\s+ms\s+p95=([0-9]+(?:\.[0-9]+)?)\s+ms$/m,
  );
  const numMatch = normalized.match(
    /^numerica:\s+max_abs=([^\s]+)\s+max_rel=([^\s]+)\s+oltre_tolleranza=(\d+)\/(\d+)\s+non_finiti=(\d+)$/m,
  );
  const peakMatch = normalized.match(
    /^Rust peak=([^\s]+)\s+Blood peak=([^\s]+)\s+ceiling=([^\s]+)$/m,
  );

  if (!shaMatch || !cfgMatch || !rustMatch || !bloodMatch || !numMatch || !peakMatch) {
    throw new Error(`Failed to parse rust-dsp-spike bench output:\n${normalized}`);
  }
  if (shaMatch[1] !== expectedSha) {
    throw new Error(`SHA-256 mismatch: expected=${expectedSha} spike=${shaMatch[1]}`);
  }

  return {
    sha256: shaMatch[1],
    config: {
      frames: Number.parseInt(cfgMatch[1], 10),
      channels: Number.parseInt(cfgMatch[2], 10),
      events: Number.parseInt(cfgMatch[3], 10),
      stem: Number.parseInt(cfgMatch[4], 10),
      warmup: Number.parseInt(cfgMatch[5], 10),
      runs: Number.parseInt(cfgMatch[6], 10),
      rtol: Number.parseFloat(cfgMatch[7]),
      atol: Number.parseFloat(cfgMatch[8]),
    },
    rust: {
      medianMs: Number.parseFloat(rustMatch[1]),
      p95Ms: Number.parseFloat(rustMatch[2]),
      peak: Number.parseFloat(peakMatch[1]),
    },
    blood: {
      medianMs: Number.parseFloat(bloodMatch[1]),
      p95Ms: Number.parseFloat(bloodMatch[2]),
      peak: Number.parseFloat(peakMatch[2]),
    },
    ceiling: Number.parseFloat(peakMatch[3]),
    numerics: {
      maxAbs: Number.parseFloat(numMatch[1]),
      maxRel: Number.parseFloat(numMatch[2]),
      overTol: Number.parseInt(numMatch[3], 10),
      totalSamples: Number.parseInt(numMatch[4], 10),
      nonFinite: Number.parseInt(numMatch[5], 10),
    },
  };
}

function main() {
  if (process.platform !== 'linux' || process.arch !== 'arm64') {
    console.error(
      `warning: target platform is linux/arm64, running on ${process.platform}/${process.arch}`,
    );
  }

  const hemBin = resolvePathEnv('HEM_BIN', DEFAULT_HEM_BIN);
  const bloodLib = resolvePathEnv('BLOOD_LIB', DEFAULT_BLOOD_LIB);
  const spikeBin = resolvePathEnv('SPIKE_BIN', DEFAULT_SPIKE_BIN);
  const runs = parsePositiveIntEnv('RUNS', DEFAULT_RUNS, 1, MAX_RUNS);
  const warmup = Math.min(DEFAULT_WARMUP, MAX_WARMUP);

  assertFileAccess(EXAMPLE_PATH, fs.constants.R_OK, 'example project');
  assertFileAccess(hemBin, fs.constants.X_OK, 'HEM_BIN');
  assertFileAccess(bloodLib, fs.constants.R_OK, 'BLOOD_LIB');
  assertFileAccess(spikeBin, fs.constants.X_OK, 'SPIKE_BIN');

  const bloodSha256 = sha256Hex(fs.readFileSync(bloodLib));
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hemiola-bench-headless-'));
  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  };
  const onSignal = (signal) => {
    cleanup();
    process.exit(signal === 'SIGINT' ? 130 : 143);
  };
  process.once('exit', cleanup);
  process.once('SIGINT', onSignal);
  process.once('SIGTERM', onSignal);

  try {
    const packedPath = path.join(tmpDir, 'v2-headless.hmp2');
    runCommand(hemBin, ['pack', EXAMPLE_PATH, '-o', packedPath], REPO_ROOT, 'hem pack');
    assertFileAccess(packedPath, fs.constants.R_OK, 'packed HMP2');

    const packedRaw = fs.readFileSync(packedPath);
    const sourceSha256 = sha256Hex(packedRaw);
    const project = parseHmp2(packedRaw);

    const subsets = [
      buildSubsetV1(project, 'fm', isFmPreset),
      buildSubsetV1(project, 'pluck', isPluckPreset),
      buildSubsetV1(project, 'combined', isSupportedPreset),
    ];

    const results = [];
    for (const subset of subsets) {
      const subsetPath = path.join(tmpDir, `subset-${subset.name}.hmp2`);
      fs.writeFileSync(subsetPath, subset.buffer);
      const { stdout } = runCommand(
        spikeBin,
        [
          'bench',
          subsetPath,
          '--blood',
          bloodLib,
          '--stem',
          '-1',
          '--warmup',
          String(warmup),
          '--runs',
          String(runs),
        ],
        REPO_ROOT,
        `rust-dsp-spike bench (${subset.name})`,
      );
      const metrics = parseSpikeBenchOutput(stdout, subset.sha256);
      results.push({
        subset: subset.name,
        channels: subset.channels,
        events: subset.eventCount,
        frames: subset.frames,
        ...metrics,
      });
    }

    const report = {
      repoRoot: REPO_ROOT,
      example: EXAMPLE_PATH,
      env: {
        hemBin,
        spikeBin,
        bloodLib,
        bloodSha256,
        warmup,
        runs,
      },
      host: {
        platform: process.platform,
        arch: process.arch,
        node: process.version,
        cpu: os.cpus()[0]?.model ?? 'unknown',
      },
      source: {
        version: project.version,
        sha256: sourceSha256,
        bytes: packedRaw.length,
        frames: project.frames,
        channels: project.numChannels,
        buses: project.numBuses,
        events: project.numEvents,
        automations: project.numAutomations,
      },
      benchmarks: results,
    };

    console.log(JSON.stringify(report, null, 2));
  } finally {
    process.removeListener('SIGINT', onSignal);
    process.removeListener('SIGTERM', onSignal);
    cleanup();
  }
}

try {
  main();
} catch (err) {
  console.error(`bench-headless failed: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
}
