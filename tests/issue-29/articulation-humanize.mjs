#!/usr/bin/env bun
// Issue #29: Acoustic articulation and humanization evaluation.
// Compares synthetic dry vs. expressive phrases at matched integrated loudness via `hem analyze`,
// and verifies seed reproducibility, note overlaps, timing limits, and velocity/gain bounds.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SR = 48_000;
const testDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(testDir, '../..');
const hemiolaRoot = path.resolve(process.env.HEMIOLA_ROOT || repoRoot);
const hemBin = path.resolve(
  process.env.HEM_BIN || path.join(hemiolaRoot, 'rust/target/release/hem'),
);

if (!fs.existsSync(hemBin)) {
  throw new Error(`hem binary not found at ${hemBin} (set HEM_BIN to override)`);
}

const baseTmp = process.env.TMPDIR || path.join(os.homedir(), '.cache');
fs.mkdirSync(baseTmp, { recursive: true });
const runDir = fs.mkdtempSync(path.join(baseTmp, 'hem29.'));
const sockPath = path.join(runDir, 'd.sock');
const sampleRoot = path.join(runDir, 'samples');
fs.mkdirSync(sampleRoot, { recursive: true });

const env = {
  ...process.env,
  HEMIOLA_ROOT: hemiolaRoot,
  HEMIOLA_SAMPLES: sampleRoot,
  SB_DAEMON_SOCK: sockPath,
  TMPDIR: runDir,
};

function runHem(args, { expectOk = true } = {}) {
  const res = spawnSync(hemBin, args, {
    cwd: repoRoot,
    env,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  });
  if (res.error) throw res.error;
  if (expectOk && res.status !== 0) {
    throw new Error(
      `hem ${args.join(' ')} exited ${res.status}\nstdout: ${res.stdout}\nstderr: ${res.stderr}`,
    );
  }
  return res;
}

function runHemJson(args) {
  const res = runHem(args, { expectOk: true });
  return JSON.parse(res.stdout);
}

function writeScript(name, source) {
  const p = path.join(runDir, name);
  fs.writeFileSync(p, source, 'utf8');
  return p;
}

function sha256File(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function writeSyntheticToneWav(filePath, durationSec = 1.5, freq = 261.6256) {
  const frames = Math.round(durationSec * SR);
  const attackFrames = Math.round(0.004 * SR);
  const releaseFrames = Math.round(0.04 * SR);
  const buf = Buffer.alloc(44 + frames * 2);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(buf.length - 8, 4);
  buf.write('WAVEfmt ', 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(SR, 24);
  buf.writeUInt32LE(SR * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(frames * 2, 40);
  for (let i = 0; i < frames; i++) {
    const t = i / SR;
    let envAmp = 1.0;
    if (i < attackFrames) envAmp = i / attackFrames;
    else if (i >= frames - releaseFrames) envAmp = (frames - i) / releaseFrames;
    const raw =
      0.62 * Math.sin(2 * Math.PI * freq * t) +
      0.24 * Math.sin(4 * Math.PI * freq * t) +
      0.10 * Math.sin(6 * Math.PI * freq * t) +
      0.04 * Math.sin(8 * Math.PI * freq * t);
    const sample = Math.max(-1, Math.min(1, raw * envAmp * 0.65));
    buf.writeInt16LE(Math.round(sample * 32767), 44 + i * 2);
  }
  fs.writeFileSync(filePath, buf);
}

function readWavPcm16(filePath) {
  const buf = fs.readFileSync(filePath);
  assert.equal(buf.toString('ascii', 0, 4), 'RIFF');
  assert.equal(buf.toString('ascii', 8, 12), 'WAVE');
  let offset = 12;
  let channels = 0;
  let sampleRate = 0;
  let bitsPerSample = 0;
  let dataStart = -1;
  let dataLen = 0;
  while (offset + 8 <= buf.length) {
    const id = buf.toString('ascii', offset, offset + 4);
    const size = buf.readUInt32LE(offset + 4);
    const body = offset + 8;
    if (id === 'fmt ') {
      channels = buf.readUInt16LE(body + 2);
      sampleRate = buf.readUInt32LE(body + 4);
      bitsPerSample = buf.readUInt16LE(body + 14);
    } else if (id === 'data') {
      dataStart = body;
      dataLen = size;
      break;
    }
    offset = body + size + (size % 2);
  }
  assert.equal(bitsPerSample, 16, 'expected PCM16 WAV');
  assert.ok(dataStart > 0 && dataStart + dataLen <= buf.length, 'valid WAV data chunk');
  const count = Math.floor(dataLen / 2);
  const samples = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    samples[i] = buf.readInt16LE(dataStart + i * 2) / 32768;
  }
  return { channels, sampleRate, frames: Math.floor(count / channels), samples };
}

function windowRms(wav, startFrame, endFrame) {
  const lo = Math.max(0, startFrame);
  const hi = Math.min(wav.frames, endFrame);
  if (hi <= lo) return 0;
  let sumSq = 0;
  let n = 0;
  for (let f = lo; f < hi; f++) {
    for (let c = 0; c < wav.channels; c++) {
      const x = wav.samples[f * wav.channels + c];
      sumSq += x * x;
      n++;
    }
  }
  return Math.sqrt(sumSq / n);
}

function pcmRmsDiff(a, b) {
  assert.equal(a.samples.length, b.samples.length, 'WAV sample lengths must match');
  let sumSq = 0;
  for (let i = 0; i < a.samples.length; i++) {
    const d = a.samples[i] - b.samples[i];
    sumSq += d * d;
  }
  return Math.sqrt(sumSq / a.samples.length);
}

function parseHmp2(filePath) {
  const buf = fs.readFileSync(filePath);
  assert.ok(buf.length >= 32, 'HMP2 buffer must contain 32-byte header');
  assert.equal(buf.toString('ascii', 0, 4), 'HMP2');
  const version = buf.readUInt16LE(4);
  const flags = buf.readUInt16LE(6);
  const totalBytes = buf.readUInt32LE(8);
  const frames = buf.readUInt32LE(12);
  const sampleRate = buf.readUInt32LE(16);
  const channelCount = buf.readUInt16LE(20);
  const eventCount = buf.readUInt32LE(24);
  const autoCount = buf.readUInt32LE(28);
  assert.equal(version, 1);
  assert.equal(sampleRate, SR);
  assert.ok(totalBytes <= buf.length, 'HMP2 totalBytes fits in file');
  const eventsOffset = 32 + channelCount * 64 + 64;
  assert.ok(
    eventsOffset <= totalBytes && eventsOffset + eventCount * 32 <= totalBytes,
    `HMP2 events table (${eventsOffset} + ${eventCount} * 32) exceeds totalBytes (${totalBytes})`,
  );
  const events = [];
  for (let i = 0; i < eventCount; i++) {
    const o = eventsOffset + i * 32;
    events.push({
      frame: buf.readUInt32LE(o),
      length: buf.readUInt32LE(o + 4),
      freq: buf.readFloatLE(o + 8),
      gain: buf.readFloatLE(o + 12),
      channel: buf.readUInt16LE(o + 16),
      preset: buf.readUInt16LE(o + 18),
      seed: buf.readUInt32LE(o + 20),
    });
  }
  return { flags, totalBytes, frames, sampleRate, channelCount, eventCount, autoCount, events };
}

function hashSeed(text) {
  let h = 1n;
  for (const byte of Buffer.from(text, 'utf8')) {
    h = (h * 31n + BigInt(byte)) % 2147483647n;
  }
  return Number(h);
}

function unitRand(seed, idx, mul, add) {
  return ((BigInt(seed) + BigInt(idx + 1) * BigInt(mul) + BigInt(add)) % 2147483647n);
}

function approxEq(actual, expected, tol, label) {
  assert.ok(
    Math.abs(actual - expected) <= tol,
    `${label}: expected ${expected} (+/- ${tol}), got ${actual}`,
  );
}

function buildPhraseSource({
  title,
  chId = 'lead',
  masterGainDb = 0,
  expression,
  groove,
  sampler = true,
  bars = 4,
  tempo = 120,
  notes,
}) {
  const defaultNotes = [
    { beat: 0.0, dur: 0.95, note: 'c4', vel: 0.65 },
    { beat: 1.0, dur: 0.95, note: 'e4', vel: 0.65 },
    { beat: 2.0, dur: 0.95, note: 'g4', vel: 0.65 },
    { beat: 3.0, dur: 0.95, note: 'a4', vel: 0.65 },
    { beat: 4.0, dur: 0.95, note: 'g4', vel: 0.65 },
    { beat: 5.0, dur: 0.48, note: 'f4', vel: 0.62 },
    { beat: 5.5, dur: 0.48, note: 'e4', vel: 0.60 },
    { beat: 6.0, dur: 0.95, note: 'd4', vel: 0.65 },
    { beat: 7.0, dur: 0.95, note: 'c4', vel: 0.65 },
    { beat: 8.0, dur: 0.95, note: 'e4', vel: 0.65 },
    { beat: 9.0, dur: 0.48, note: 'f4', vel: 0.62 },
    { beat: 9.5, dur: 0.48, note: 'g4', vel: 0.62 },
    { beat: 10.0, dur: 0.95, note: 'a4', vel: 0.68 },
    { beat: 11.0, dur: 0.95, note: 'b4', vel: 0.68 },
    { beat: 12.0, dur: 0.95, note: 'c5', vel: 0.70 },
    { beat: 13.0, dur: 0.95, note: 'g4', vel: 0.64 },
    { beat: 14.0, dur: 1.9, note: 'c4', vel: 0.62 },
  ];
  const params = {};
  if (sampler) {
    params.sampler = {
      zones: [{ file: 'tone.wav', root: 60, low: 0, high: 127 }],
      synthMix: 0,
      attack: 0.004,
      release: 0.08,
    };
  }
  if (expression) params.expression = expression;
  const chOpts = {
    synth: 'pluck',
    gainDb: -12,
    params,
  };
  if (groove) chOpts.groove = groove;
  return `// @hemiola 2
const proj = daw.project({
  title: ${JSON.stringify(title)},
  tempo: ${tempo},
  bars: ${bars},
  master: { bypassComp: true, gainDb: ${masterGainDb}, ceilingDb: -0.5 },
});
proj.channel(${JSON.stringify(chId)}, ${JSON.stringify(chOpts)});
proj.pattern('phrase', { bars: ${bars} }).notes(${JSON.stringify(chId)}, ${JSON.stringify(notes || defaultNotes)});
proj.clip('phrase', { bar: 0 });
`;
}

function packSource(name, source) {
  const jsPath = writeScript(`${name}.js`, source);
  const outPath = path.join(runDir, `${name}.hmp2`);
  runHem(['pack', jsPath, '-o', outPath]);
  return { jsPath, outPath, plan: parseHmp2(outPath) };
}

function renderAndAnalyze(name, source) {
  const jsPath = writeScript(`${name}.js`, source);
  const wavPath = path.join(runDir, `${name}.wav`);
  runHem(['render', jsPath, '-o', wavPath]);
  const analysis = runHemJson(['analyze', wavPath]);
  return { jsPath, wavPath, analysis };
}

function checkExpectFail(name, source, expected = {}) {
  const jsPath = writeScript(`${name}.js`, source);
  const res = runHem(['check', jsPath], { expectOk: false });
  assert.equal(res.status, 1, `${name}: expected hem check exit status 1, got ${res.status}`);
  const parsed = JSON.parse(res.stdout);
  assert.equal(parsed.ok, false, `${name}: expected ok: false`);
  assert.ok(
    Array.isArray(parsed.errors) && parsed.errors.length > 0,
    `${name}: expected non-empty errors array`,
  );
  const matched = parsed.errors.some((e) => {
    const msgOk = !expected.message || (typeof e.message === 'string' && e.message.includes(expected.message));
    const pathOk = !expected.path || e.path === expected.path;
    return msgOk && pathOk;
  });
  assert.ok(
    matched,
    `${name}: expected error matching ${JSON.stringify(expected)}, got ${JSON.stringify(parsed.errors)}`,
  );
  return parsed;
}

const summary = {};

try {
  if (Buffer.byteLength(sockPath) >= 104) {
    throw new Error(`Unix socket path too long (${Buffer.byteLength(sockPath)} bytes): ${sockPath}`);
  }
  writeSyntheticToneWav(path.join(sampleRoot, 'tone.wav'));

  // 1. Dry vs expressive phrase comparison at matched integrated loudness via `hem analyze`.
  {
    const dryExpr = { articulation: 'natural' };
    const exprExpr = {
      articulation: 'legato',
      phraseBeats: 4,
      breathMs: 120,
      arc: 0.35,
      vibratoCents: 22,
      vibratoHz: 5.4,
      vibratoDelayMs: 120,
    };
    const exprGroove = { swing: 0.14, humanize: 0.008, humanizeGain: 0.15 };

    let dryGainDb = 0;
    let exprGainDb = 0;
    let dry = renderAndAnalyze(
      'dry-base',
      buildPhraseSource({ title: 'Dry', expression: dryExpr, masterGainDb: dryGainDb }),
    );
    let expr = renderAndAnalyze(
      'expr-base',
      buildPhraseSource({
        title: 'Expressive',
        expression: exprExpr,
        groove: exprGroove,
        masterGainDb: exprGainDb,
      }),
    );

    assert.equal(dry.analysis.sampleRate, SR);
    assert.equal(expr.analysis.sampleRate, SR);
    assert.equal(dry.analysis.channels, 2);
    assert.equal(expr.analysis.channels, 2);
    assert.equal(dry.analysis.durationSec, 8);
    assert.equal(expr.analysis.durationSec, 8);
    assert.equal(dry.analysis.clippedSamples, 0);
    assert.equal(expr.analysis.clippedSamples, 0);
    assert.equal(typeof dry.analysis.integratedLoudnessLufs, 'number');
    assert.equal(typeof expr.analysis.integratedLoudnessLufs, 'number');

    // Attenuate the louder render downward so master.gainDb stays within linear 0..1 (below limiter).
    for (let iter = 0; iter < 2; iter++) {
      const diff = dry.analysis.integratedLoudnessLufs - expr.analysis.integratedLoudnessLufs;
      if (Math.abs(diff) <= 0.15) break;
      if (diff > 0) {
        dryGainDb = Math.max(-24, Number((dryGainDb - diff).toFixed(2)));
        dry = renderAndAnalyze(
          `dry-match-${iter}`,
          buildPhraseSource({ title: 'Dry', expression: dryExpr, masterGainDb: dryGainDb }),
        );
      } else {
        exprGainDb = Math.max(-24, Number((exprGainDb + diff).toFixed(2)));
        expr = renderAndAnalyze(
          `expr-match-${iter}`,
          buildPhraseSource({
            title: 'Expressive',
            expression: exprExpr,
            groove: exprGroove,
            masterGainDb: exprGainDb,
          }),
        );
      }
    }

    const lufsDiff = Math.abs(
      dry.analysis.integratedLoudnessLufs - expr.analysis.integratedLoudnessLufs,
    );
    assert.ok(lufsDiff <= 0.25, `expected matched LUFS within 0.25 LU, got ${lufsDiff.toFixed(2)}`);
    assert.equal(dry.analysis.clippedSamples, 0);
    assert.equal(expr.analysis.clippedSamples, 0);
    assert.ok(dry.analysis.truePeakDb < 0, `dry truePeakDb expected < 0, got ${dry.analysis.truePeakDb}`);
    assert.ok(expr.analysis.truePeakDb < 0, `expr truePeakDb expected < 0, got ${expr.analysis.truePeakDb}`);
    assert.ok(Math.abs(dry.analysis.dcOffset) < 0.01);
    assert.ok(Math.abs(expr.analysis.dcOffset) < 0.01);

    const dryWav = readWavPcm16(dry.wavPath);
    const exprWav = readWavPcm16(expr.wavPath);
    const rmsDiff = pcmRmsDiff(dryWav, exprWav);
    assert.ok(rmsDiff > 0.02, `expected audible waveform difference, got rmsDiff=${rmsDiff}`);

    const crestDiff = Math.abs(dry.analysis.crestFactorDb - expr.analysis.crestFactorDb);
    const peakDiff = Math.abs(dry.analysis.peakDb - expr.analysis.peakDb);
    const silentDiff = Math.abs(dry.analysis.silentPct - expr.analysis.silentPct);
    assert.ok(
      crestDiff >= 0.05 || peakDiff >= 0.1 || silentDiff >= 0.5,
      `expected analyze metric delta between dry and expressive (crestDiff=${crestDiff}, peakDiff=${peakDiff}, silentDiff=${silentDiff})`,
    );

    // Verify phrase boundary breath shortens event 3 (beat 3 -> beat 4) relative to dry.
    // Pack with sampler: false (and without vibrato keys) so HMP2 carries the pre-sampler event list.
    const exprNoVib = {
      articulation: exprExpr.articulation,
      phraseBeats: exprExpr.phraseBeats,
      breathMs: exprExpr.breathMs,
      arc: exprExpr.arc,
    };
    const dryPlan = packSource(
      'dry-plan',
      buildPhraseSource({ title: 'Dry', sampler: false, expression: dryExpr, masterGainDb: dryGainDb }),
    ).plan;
    const exprPlan = packSource(
      'expr-plan',
      buildPhraseSource({
        title: 'Expressive',
        sampler: false,
        expression: exprNoVib,
        groove: exprGroove,
        masterGainDb: exprGainDb,
      }),
    ).plan;
    assert.equal(dryPlan.eventCount, 17, 'expected 17 dry events in HMP2 plan');
    assert.equal(exprPlan.eventCount, dryPlan.eventCount);
    assert.ok(
      exprPlan.events[3].length < dryPlan.events[3].length,
      `expected phrase-boundary breath to shorten event 3 (${exprPlan.events[3].length} vs ${dryPlan.events[3].length})`,
    );
    const breathEnd = exprPlan.events[4].frame - 480;
    const breathStart = exprPlan.events[3].frame + exprPlan.events[3].length;
    const releaseFrames = Math.round(0.08 * SR);
    assert.ok(
      breathEnd > breathStart + 1200 && breathEnd > breathStart + releaseFrames,
      `expected breath gap > ${releaseFrames} frames (start=${breathStart}, end=${breathEnd})`,
    );
    const bodyRms = windowRms(exprWav, exprPlan.events[3].frame + 2400, exprPlan.events[3].frame + 7200);
    const gapRms = windowRms(exprWav, breathStart + releaseFrames, breathEnd);
    const dryGapRms = windowRms(dryWav, breathStart + releaseFrames, breathEnd);
    assert.ok(bodyRms > 0.01, `expected audible note body RMS > 0.01, got ${bodyRms}`);
    assert.ok(
      gapRms < 0.25 * bodyRms,
      `expected breath-gap RMS (${gapRms.toFixed(4)}) < 0.25 * note-body RMS (${(0.25 * bodyRms).toFixed(4)})`,
    );
    assert.ok(
      gapRms < dryGapRms,
      `expected expressive breath-gap RMS (${gapRms.toFixed(4)}) < dry RMS (${dryGapRms.toFixed(4)})`,
    );

    // Isolated vibrato control: vibratoCents 0 vs 22 with groove/arc/breath/articulation neutral.
    const vibOff = renderAndAnalyze(
      'vib-off',
      buildPhraseSource({
        title: 'VibOff',
        expression: {
          articulation: 'natural',
          phraseBeats: 4,
          breathMs: 0,
          arc: 0,
          vibratoCents: 0,
          vibratoHz: 5.4,
          vibratoDelayMs: 120,
        },
        masterGainDb: 0,
      }),
    );
    const vibOn = renderAndAnalyze(
      'vib-on',
      buildPhraseSource({
        title: 'VibOn',
        expression: {
          articulation: 'natural',
          phraseBeats: 4,
          breathMs: 0,
          arc: 0,
          vibratoCents: 22,
          vibratoHz: 5.4,
          vibratoDelayMs: 120,
        },
        masterGainDb: 0,
      }),
    );
    const vibOffWav = readWavPcm16(vibOff.wavPath);
    const vibOnWav = readWavPcm16(vibOn.wavPath);
    const vibRmsDiff = pcmRmsDiff(vibOffWav, vibOnWav);
    assert.ok(
      vibRmsDiff > 0.02,
      `expected isolated vibrato waveform difference > 0.02, got ${vibRmsDiff.toFixed(4)}`,
    );
    // Before vibrato delay (120 ms = 5760 frames) on note 0, waveforms must match closely.
    let preDiffSq = 0;
    const preFrames = 4800; // 100 ms (< 120 ms delay)
    for (let f = 0; f < preFrames; f++) {
      for (let c = 0; c < vibOffWav.channels; c++) {
        const d = vibOffWav.samples[f * vibOffWav.channels + c] - vibOnWav.samples[f * vibOnWav.channels + c];
        preDiffSq += d * d;
      }
    }
    const vibPreDelayRmsDiff = Math.sqrt(preDiffSq / (preFrames * vibOffWav.channels));
    assert.ok(
      vibPreDelayRmsDiff < 1e-4,
      `expected pre-delay vibrato diff < 1e-4, got ${vibPreDelayRmsDiff}`,
    );

    // Isolated HMP2 arc gain-curve check: groove off, breathMs 0, articulation natural.
    const arcDryPlan = packSource(
      'arc-dry',
      buildPhraseSource({
        title: 'ArcDry',
        sampler: false,
        expression: { articulation: 'natural', phraseBeats: 4, breathMs: 0, arc: 0 },
      }),
    ).plan;
    const arcVal = 0.35;
    const arcPhraseBeats = 4;
    const arcOnPlan = packSource(
      'arc-on',
      buildPhraseSource({
        title: 'ArcOn',
        sampler: false,
        expression: { articulation: 'natural', phraseBeats: arcPhraseBeats, breathMs: 0, arc: arcVal },
      }),
    ).plan;
    assert.equal(arcOnPlan.eventCount, arcDryPlan.eventCount);
    const beatFrames = (60 / 120) * SR;
    const phraseFrames = beatFrames * arcPhraseBeats;
    for (let i = 0; i < arcDryPlan.eventCount; i++) {
      const d = arcDryPlan.events[i];
      const a = arcOnPlan.events[i];
      assert.equal(a.frame, d.frame, `arc event ${i} frame unchanged`);
      const phase = (((d.frame + 0.02 * SR) / phraseFrames) % 1 + 1) % 1;
      const dynamic = 1 + arcVal * (2 * Math.sin(Math.PI * phase) - 1);
      const expectedGain = Math.max(0, Math.min(1.25, d.gain * dynamic));
      approxEq(a.gain, expectedGain, 1e-5, `arc event ${i} gain`);
    }
    // Mid-phrase (beat 2.0, idx 2) must be louder than phrase start (beat 0.0, idx 0) and end (beat 3.0, idx 3).
    assert.ok(
      arcOnPlan.events[2].gain > arcOnPlan.events[0].gain &&
        arcOnPlan.events[2].gain > arcOnPlan.events[3].gain,
      'expected arc peak at mid-phrase (beat 2.0)',
    );

    summary.matchedComparison = {
      dryLufs: dry.analysis.integratedLoudnessLufs,
      exprLufs: expr.analysis.integratedLoudnessLufs,
      lufsDiff: Number(lufsDiff.toFixed(2)),
      dryGainDb,
      exprGainDb,
      dryCrestDb: dry.analysis.crestFactorDb,
      exprCrestDb: expr.analysis.crestFactorDb,
      dryPeakDb: dry.analysis.peakDb,
      exprPeakDb: expr.analysis.peakDb,
      drySilentPct: dry.analysis.silentPct,
      exprSilentPct: expr.analysis.silentPct,
      pcmRmsDiff: Number(rmsDiff.toFixed(4)),
      breathGapFrames: breathEnd - breathStart,
      breathGapToBodyRatio: Number((gapRms / bodyRms).toFixed(4)),
      vibRmsDiff: Number(vibRmsDiff.toFixed(4)),
      vibPreDelayRmsDiff: Number(vibPreDelayRmsDiff.toFixed(6)),
    };
  }

  // 2. Seed reproducibility (pack + render byte identity, channel-ID seed independence).
  {
    const groove = { swing: 0.1, humanize: 0.012, humanizeGain: 0.25 };
    const expr = { articulation: 'legato', phraseBeats: 4, breathMs: 80, arc: 0.25, vibratoCents: 18 };
    const exprNoVib = { articulation: 'legato', phraseBeats: 4, breathMs: 80, arc: 0.25 };
    const srcA1 = buildPhraseSource({ title: 'SeedA', chId: 'voiceA', expression: expr, groove });
    const srcA1Events = buildPhraseSource({
      title: 'SeedA',
      chId: 'voiceA',
      sampler: false,
      expression: exprNoVib,
      groove,
    });
    const srcBEvents = buildPhraseSource({
      title: 'SeedB',
      chId: 'acoustic_melody_29',
      sampler: false,
      expression: exprNoVib,
      groove,
    });

    const pack1 = packSource('seed-a1', srcA1Events);
    const pack2 = packSource('seed-a2', srcA1Events);
    const packB = packSource('seed-b', srcBEvents);
    assert.equal(sha256File(pack1.outPath), sha256File(pack2.outPath), 'HMP2 pack must be deterministic');
    assert.equal(pack1.plan.eventCount, 17, 'expected 17 events in non-sampler HMP2 plan');
    assert.ok(pack1.plan.events.every((e) => e.seed !== 0), 'event seeds must be non-zero');
    assert.deepEqual(
      pack1.plan.events.map((e) => e.seed),
      pack2.plan.events.map((e) => e.seed),
    );
    const expectedSeed0 = hashSeed('voiceA') || 1;
    assert.equal(pack1.plan.events[0].seed, expectedSeed0, 'event[0].seed matches channel hash');

    const seedsDiffer = pack1.plan.events.some((e, i) => e.seed !== packB.plan.events[i].seed);
    const framesDiffer = pack1.plan.events.some((e, i) => e.frame !== packB.plan.events[i].frame);
    const gainsDiffer = pack1.plan.events.some((e, i) => Math.abs(e.gain - packB.plan.events[i].gain) > 1e-6);
    assert.ok(seedsDiffer && framesDiffer && gainsDiffer, 'distinct channel IDs must yield distinct seeds and jitter');

    // Sampler HMP2 pack (with vibrato) and rendered WAV must also be byte-identical.
    const packSampler1 = packSource('seed-sampler-1', srcA1);
    const packSampler2 = packSource('seed-sampler-2', srcA1);
    assert.equal(
      sha256File(packSampler1.outPath),
      sha256File(packSampler2.outPath),
      'sampler HMP2 pack must be deterministic',
    );
    const render1 = renderAndAnalyze('seed-wav-1', srcA1);
    const render2 = renderAndAnalyze('seed-wav-2', srcA1);
    assert.equal(
      sha256File(render1.wavPath),
      sha256File(render2.wavPath),
      'rendered WAV must be byte-identical across repeated runs',
    );
    summary.seedReproducibility = {
      events: pack1.plan.eventCount,
      seedA0: pack1.plan.events[0].seed,
      seedB0: packB.plan.events[0].seed,
      wavMatch: true,
    };
  }

  // 3. Note overlaps across articulations, chord grouping, wide-gap isolation, and breath override.
  {
    const overlapNotes = [
      { beat: 0.0, dur: 1.0, note: 'c4', vel: 0.8 },
      { beat: 0.02, dur: 1.0, note: 'e4', vel: 0.8 }, // 10 ms (< 25 ms chord grouping)
      { beat: 1.0, dur: 1.0, note: 'g4', vel: 0.8 },
      { beat: 2.0, dur: 0.9, note: 'a4', vel: 0.8 }, // gap - len = 50 ms (<= 100 ms join window)
      { beat: 3.0, dur: 0.5, note: 'c5', vel: 0.8 }, // gap - len = 250 ms (> 100 ms join window)
      { beat: 4.0, dur: 1.0, note: 'd5', vel: 0.8 },
    ];
    const packArt = (name, expression, notes = overlapNotes, bars = 2) =>
      packSource(
        name,
        buildPhraseSource({ title: name, sampler: false, bars, notes, expression }),
      ).plan.events;

    const nat = packArt('art-natural', { articulation: 'natural' });
    const stac = packArt('art-staccato', { articulation: 'staccato' });
    const ten = packArt('art-tenuto', { articulation: 'tenuto' });
    const marc = packArt('art-marcato', { articulation: 'marcato' });
    const leg = packArt('art-legato', { articulation: 'legato', phraseBeats: 16, breathMs: 0 });

    assert.equal(nat[0].length, 24000);
    assert.equal(stac[0].length, Math.round(24000 * 0.48));
    assert.ok(stac[0].frame + stac[0].length < stac[2].frame, 'staccato must not overlap next beat');
    assert.equal(ten[0].length, Math.round(24000 * 1.06));
    assert.ok(ten[2].frame + ten[2].length > ten[3].frame, 'tenuto overlaps contiguous notes');
    assert.equal(marc[0].length, Math.round(24000 * 0.8));
    approxEq(marc[0].gain, 0.8 * 1.14, 1e-5, 'marcato accent gain');

    // Legato chord pair shares lookahead to beat 1 (frame 24000) with +480 frame (10 ms) overlap.
    assert.equal(leg[0].length, 24480);
    assert.equal(leg[1].length, 24480 - leg[1].frame);
    assert.equal(leg[2].length, 24480);
    assert.equal(leg[3].length, 24480); // extended across 50 ms gap
    assert.equal(leg[4].length, 12000); // wide 250 ms gap stays detached
    assert.equal(leg[5].length, 24000); // final note untouched

    // Breath overrides legato join at phrase boundary and respects 0.35 * gap floor.
    const breathNotes = [
      { beat: 0.0, dur: 0.95, note: 'c4', vel: 0.8 },
      { beat: 1.0, dur: 0.95, note: 'e4', vel: 0.8 },
      { beat: 2.0, dur: 0.95, note: 'g4', vel: 0.8 },
    ];
    const br100 = packArt(
      'art-breath-100',
      { articulation: 'legato', phraseBeats: 2, breathMs: 100 },
      breathNotes,
      1,
    );
    assert.equal(br100[0].length, 24480);
    assert.equal(br100[1].length, 19200); // 24000 - 100 * 48
    assert.equal(br100[2].length, 22800);

    const br500 = packArt(
      'art-breath-500',
      { articulation: 'legato', phraseBeats: 2, breathMs: 500 },
      breathNotes,
      1,
    );
    assert.equal(br500[1].length, 8400); // max(0, 24000 * 0.35)

    summary.overlaps = {
      staccatoLen: stac[0].length,
      tenutoLen: ten[0].length,
      legatoChordOverlapFrames: leg[0].frame + leg[0].length - leg[2].frame,
      legatoWideGapLen: leg[4].length,
      breath100Len: br100[1].length,
      breath500FloorLen: br500[1].length,
    };
  }

  // 4. Timing limits: clamping at 0, clamping groove bounds, dropping past end, and rejecting bad expression params.
  {
    const beat0Cluster = Array.from({ length: 16 }, (_, i) => ({
      beat: 0.0,
      dur: 0.5,
      note: 'c4',
      vel: 0.5 + (i % 2) * 0.1,
    }));
    const clampedLo = packSource(
      'timing-clamp-0',
      buildPhraseSource({
        title: 'Clamp0',
        sampler: false,
        bars: 1,
        notes: beat0Cluster,
        groove: { humanize: 0.25 },
      }),
    ).plan;
    const clampedOver = packSource(
      'timing-clamp-over',
      buildPhraseSource({
        title: 'ClampOver',
        sampler: false,
        bars: 1,
        notes: beat0Cluster,
        groove: { humanize: 0.9 },
      }),
    ).plan;
    assert.deepEqual(clampedLo.events, clampedOver.events, 'groove.humanize > 0.25 must clamp to 0.25');
    assert.ok(clampedLo.events.some((e) => e.frame === 0), 'negative humanized starts must clamp to frame 0');
    assert.ok(
      clampedLo.events.every((e) => e.frame >= 0 && e.frame <= 12000),
      'humanized beat-0 frames must stay in 0..12000 (0..250 ms)',
    );

    // Notes at and past durationSec (beat 4.0 and 5.0) must always be dropped.
    const boundaryNotes = [
      { beat: 4.0, dur: 0.5, note: 'c4', vel: 0.5 }, // exactly at durationSec
      { beat: 5.0, dur: 0.5, note: 'c4', vel: 0.5 }, // past durationSec
    ];
    const boundaryPlan = packSource(
      'timing-boundary',
      buildPhraseSource({
        title: 'Boundary',
        chId: 'acoustic_melody_29',
        sampler: false,
        bars: 1,
        notes: boundaryNotes,
      }),
    ).plan;
    assert.equal(boundaryPlan.eventCount, 0, 'beat 4.0/5.0 notes must be dropped');

    // End-of-project truncation / dropping of near-end notes humanized past durationSec.
    const edgeNotes = Array.from({ length: 16 }, () => ({ beat: 3.9, dur: 0.5, note: 'c4', vel: 0.5 }));
    const edgePlan = packSource(
      'timing-edge',
      buildPhraseSource({
        title: 'Edge',
        chId: 'acoustic_melody_29',
        sampler: false,
        bars: 1,
        notes: edgeNotes,
        groove: { humanize: 0.25 },
      }),
    ).plan;
    assert.ok(edgePlan.eventCount < 16, 'expected some near-end humanized events to be dropped');
    assert.ok(
      edgePlan.events.every((e) => e.frame < edgePlan.frames),
      'all packed events must start strictly before total frames',
    );

    // Confirm swing > 0.5 on channel.groove clamps to 0.5 identically.
    const swingNotes = [
      { beat: 0.0, dur: 0.4, note: 'c4', vel: 0.7 },
      { beat: 0.5, dur: 0.4, note: 'e4', vel: 0.7 },
    ];
    const sw05 = packSource(
      'swing-05',
      buildPhraseSource({ title: 'Sw05', sampler: false, bars: 1, notes: swingNotes, groove: { swing: 0.5 } }),
    ).plan;
    const sw09 = packSource(
      'swing-09',
      buildPhraseSource({ title: 'Sw09', sampler: false, bars: 1, notes: swingNotes, groove: { swing: 0.9 } }),
    ).plan;
    assert.deepEqual(sw05.events, sw09.events, 'channel.groove.swing > 0.5 must clamp to 0.5');
    // At 120 BPM, beat 0.5 = 12000 frames (odd eighth); swing 0.5 delays it by +6000 frames.
    assert.equal(sw05.events[1].frame - 12000, 6000);

    // Verify invalid expression parameters are rejected cleanly by `hem check`.
    checkExpectFail(
      'bad-articulation',
      buildPhraseSource({ title: 'Bad', sampler: false, bars: 1, expression: { articulation: 'pizzicato' } }),
      { message: 'invalid expression.articulation' },
    );
    checkExpectFail(
      'bad-phrase-beats-low',
      buildPhraseSource({ title: 'Bad', sampler: false, bars: 1, expression: { phraseBeats: 0 } }),
      { message: 'expression.phraseBeats must be 1..128' },
    );
    checkExpectFail(
      'bad-phrase-beats-high',
      buildPhraseSource({ title: 'Bad', sampler: false, bars: 1, expression: { phraseBeats: 129 } }),
      { message: 'expression.phraseBeats must be 1..128' },
    );
    checkExpectFail(
      'bad-breath-low',
      buildPhraseSource({ title: 'Bad', sampler: false, bars: 1, expression: { breathMs: -1 } }),
      { message: 'expression.breathMs must be 0..500' },
    );
    checkExpectFail(
      'bad-breath-high',
      buildPhraseSource({ title: 'Bad', sampler: false, bars: 1, expression: { breathMs: 501 } }),
      { message: 'expression.breathMs must be 0..500' },
    );
    checkExpectFail(
      'bad-arc-high',
      buildPhraseSource({ title: 'Bad', sampler: false, bars: 1, expression: { arc: 0.61 } }),
      { message: 'expression.arc must be 0..0.6' },
    );
    checkExpectFail(
      'bad-vibrato-no-sampler',
      buildPhraseSource({ title: 'Bad', sampler: false, bars: 1, expression: { vibratoCents: 15 } }),
      { message: 'vibrato requires sampled or SF2 audio' },
    );
    checkExpectFail(
      'bad-vibrato-cents',
      buildPhraseSource({ title: 'Bad', sampler: true, bars: 1, expression: { vibratoCents: 61 } }),
      { message: 'expression.vibratoCents must be 0..60' },
    );
    checkExpectFail(
      'bad-vibrato-hz-low',
      buildPhraseSource({ title: 'Bad', sampler: true, bars: 1, expression: { vibratoCents: 10, vibratoHz: 1.9 } }),
      { message: 'expression.vibratoHz must be 2..9' },
    );
    checkExpectFail(
      'bad-vibrato-hz-high',
      buildPhraseSource({ title: 'Bad', sampler: true, bars: 1, expression: { vibratoCents: 10, vibratoHz: 9.1 } }),
      { message: 'expression.vibratoHz must be 2..9' },
    );
    checkExpectFail(
      'bad-vibrato-delay',
      buildPhraseSource({ title: 'Bad', sampler: true, bars: 1, expression: { vibratoCents: 10, vibratoDelayMs: 1001 } }),
      { message: 'expression.vibratoDelayMs must be 0..1000' },
    );
    checkExpectFail(
      'bad-expr-key',
      buildPhraseSource({ title: 'Bad', sampler: false, bars: 1, expression: { unknownKey: 1 } }),
      { message: 'unknown expression.unknownKey' },
    );

    summary.timingLimits = {
      beat0ClampedCount: clampedLo.events.filter((e) => e.frame === 0).length,
      nearEndDropped: 16 - edgePlan.eventCount,
      swing05DelayFrames: sw05.events[1].frame - 12000,
    };
  }

  // 5. Velocity and gain bounds (zero-vel omission, accent cap, humanizeGain clamp, out-of-range rejection).
  {
    const zeroVelPlan = packSource(
      'vel-zero',
      buildPhraseSource({
        title: 'VelZero',
        sampler: false,
        bars: 1,
        notes: [{ beat: 0, dur: 0.5, note: 'c4', vel: 0 }],
      }),
    ).plan;
    assert.equal(zeroVelPlan.eventCount, 0, 'vel: 0 events must be omitted');

    const boundNotes = [
      { beat: 0.0, dur: 0.5, note: 'c4', vel: 0.002 },
      { beat: 0.5, dur: 0.5, note: 'e4', vel: 1.0, accent: true },
      { beat: 1.0, dur: 0.5, note: 'g4', vel: 1.0, accent: false },
    ];
    const noJitter = packSource(
      'vel-exact',
      buildPhraseSource({ title: 'VelExact', sampler: false, bars: 1, notes: boundNotes }),
    ).plan;
    approxEq(noJitter.events[0].gain, 0.002, 1e-6, 'low vel preserved');
    approxEq(noJitter.events[1].gain, 1.25, 1e-6, 'vel 1.0 + accent hits exact 1.25 ceiling');
    approxEq(noJitter.events[2].gain, 1.0, 1e-6, 'vel 1.0 without accent');

    // humanizeGain clamping: 5.0 must pack identically to 1.0, and stay in [0.001, 1.25].
    const hgNotes = Array.from({ length: 24 }, (_, i) => ({
      beat: (i % 8) * 0.5,
      dur: 0.25,
      note: 'c4',
      vel: i % 2 === 0 ? 0.002 : 1.0,
      accent: i % 2 === 1,
    }));
    const hg1 = packSource(
      'vel-hg-1',
      buildPhraseSource({
        title: 'HG1',
        sampler: false,
        bars: 1,
        notes: hgNotes,
        groove: { humanizeGain: 1.0 },
        expression: { articulation: 'marcato', arc: 0.6 },
      }),
    ).plan;
    const hg5 = packSource(
      'vel-hg-5',
      buildPhraseSource({
        title: 'HG5',
        sampler: false,
        bars: 1,
        notes: hgNotes,
        groove: { humanizeGain: 5.0 },
        expression: { articulation: 'marcato', arc: 0.6 },
      }),
    ).plan;
    assert.deepEqual(hg1.events, hg5.events, 'groove.humanizeGain > 1.0 must clamp to 1.0');
    assert.ok(
      hg1.events.every((e) => Number.isFinite(e.gain) && e.gain >= 0 && e.gain <= 1.25),
      'all humanized/expressed gains must remain finite and <= 1.25',
    );
    // Without expression arc/marcato, humanizeGain floor is 0.001.
    const hgFloor = packSource(
      'vel-hg-floor',
      buildPhraseSource({
        title: 'HGFloor',
        sampler: false,
        bars: 1,
        notes: hgNotes,
        groove: { humanizeGain: 1.0 },
      }),
    ).plan;
    const hgCeil = packSource(
      'vel-hg-ceil',
      buildPhraseSource({
        title: 'HGCeil',
        chId: 'acoustic_melody_29',
        sampler: false,
        bars: 1,
        notes: hgNotes,
        groove: { humanizeGain: 1.0 },
      }),
    ).plan;
    assert.ok(
      hgFloor.events.every((e) => e.gain >= 0.001 - 1e-7 && e.gain <= 1.25 + 1e-7),
      'humanizeGain events must stay clamped in 0.001..1.25',
    );
    assert.ok(
      hgCeil.events.every((e) => e.gain >= 0.001 - 1e-7 && e.gain <= 1.25 + 1e-7),
      'positive-jitter humanizeGain events must stay clamped in 0.001..1.25',
    );
    approxEq(Math.min(...hgFloor.events.map((e) => e.gain)), 0.001, 1e-6, 'humanizeGain lower clamp');
    approxEq(Math.max(...hgCeil.events.map((e) => e.gain)), 1.25, 1e-6, 'humanizeGain upper clamp');
    const seed = hashSeed('lead');
    const r2Sample = unitRand(seed, 0, 69621, 12345);
    assert.ok(r2Sample >= 0n && r2Sample < 2147483647n);

    // Reject out-of-range velocities and gain overflow (vel 1.0 + accent + positive clip gainDb).
    checkExpectFail(
      'vel-negative',
      buildPhraseSource({
        title: 'BadVel',
        sampler: false,
        bars: 1,
        notes: [{ beat: 0, dur: 0.5, note: 'c4', vel: -0.1 }],
      }),
      { message: 'vel must be a number in 0..1' },
    );
    checkExpectFail(
      'vel-over-one',
      buildPhraseSource({
        title: 'BadVel',
        sampler: false,
        bars: 1,
        notes: [{ beat: 0, dur: 0.5, note: 'c4', vel: 1.1 }],
      }),
      { message: 'vel must be a number in 0..1' },
    );
    checkExpectFail(
      'vel-clip-overflow',
      `// @hemiola 2
const proj = daw.project({ title: 'GainOverflow', tempo: 120, bars: 1 });
proj.channel('lead', { synth: 'pluck', gainDb: -6 });
proj.pattern('p', { bars: 1 }).notes('lead', [{ beat: 0, dur: 0.5, note: 'c4', vel: 1.0, accent: true }]);
proj.clip('p', { bar: 0, gainDb: 1.0 });
`,
      { message: 'exceeds HMP2 gain range 0..1.25' },
    );

    summary.velocityBounds = {
      zeroVelEvents: zeroVelPlan.eventCount,
      minHgFloorGain: Number(Math.min(...hgFloor.events.map((e) => e.gain)).toFixed(6)),
      maxHgCeilGain: Number(Math.max(...hgCeil.events.map((e) => e.gain)).toFixed(6)),
      maxExpressedGain: Number(Math.max(...hg1.events.map((e) => e.gain)).toFixed(6)),
    };
  }

  console.log(JSON.stringify({ ok: true, ...summary }, null, 2));
} finally {
  if (process.env.KEEP_TMP !== '1') {
    fs.rmSync(runDir, { recursive: true, force: true });
  }
}
