// tests/issue-17/run.mjs — Master compressor gain reduction, bypass, attack, and recovery (issue #17).
// Measures real bypass (master.bypassComp: true, HMP2 bit 1 = 1) vs active processing (false, bit 1 = 0)
// through the real path: shared/daw.js -> ProjectIR -> Rust packing -> Blood -> PCM16.
// All stimuli are synthetic. No private audio, no builds, isolated TMPDIR/socket/sample root.
//
// Usage:
//   HEM_BIN=/path/to/hem node tests/issue-17/run.mjs
// Optional env:
//   OUT_JSON=/path/to/results.json

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { validateHmp2 } from '../../lib/hmp2.mjs';

const SR = 48_000;
const SOFT_LIMIT_K = 0.35;
const FADE_FRAMES = 480;

// Exact defaults from rust/src/render_plan.rs and engine/mix.blood.
const COMP_MODEL = Object.freeze({
  hpCoeff: 0.985704, // ~110 Hz 1-pole HPF at 48 kHz
  threshDb: -12.0,
  ratio: 3.0,
  attackCoeff: 0.9979188, // ~10 ms
  releaseCoeff: 0.9998264, // ~120 ms
  ceilingLinear: 10 ** (-0.18 / 20), // ceilingDb: -0.18 (~0.9795, strictly inside HMP2 0.5..0.98)
});

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(process.env.HEMIOLA_ROOT || path.resolve(here, '../..'));

function resolveHemBin() {
  if (process.env.HEM_BIN) return path.resolve(process.env.HEM_BIN);
  const rel = path.join(root, 'rust/target/release/hem');
  if (fs.existsSync(rel)) return rel;
  const dbg = path.join(root, 'rust/target/debug/hem');
  if (fs.existsSync(dbg)) return dbg;
  throw new Error('hem binary not found; set HEM_BIN or build rust/target/release/hem');
}

const hemBin = resolveHemBin();
const cacheBase = process.env.TMPDIR && fs.existsSync(process.env.TMPDIR)
  ? process.env.TMPDIR
  : path.join(os.homedir(), '.cache');
fs.mkdirSync(cacheBase, { recursive: true });
const workDir = fs.mkdtempSync(path.join(cacheBase, 'hem17.'));
const samplesDir = path.join(workDir, 'samples');
fs.mkdirSync(samplesDir, { recursive: true });

const hemEnv = {
  ...process.env,
  HEMIOLA_ROOT: root,
  TMPDIR: workDir,
  SB_DAEMON_SOCK: path.join(workDir, 'd.sock'),
  HEMIOLA_SAMPLES: samplesDir,
};

function runHem(args) {
  return spawnSync(hemBin, args, {
    cwd: root,
    env: hemEnv,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  });
}

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function round(v, d = 3) {
  if (v === null || !Number.isFinite(v)) return null;
  const f = 10 ** d;
  return Math.round(v * f) / f;
}

function db(x) {
  return 20 * Math.log10(Math.max(Math.abs(x), 1e-12));
}

function writeMonoWav(filePath, floats) {
  const n = floats.length;
  const dataBytes = n * 2;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(SR, 24);
  buf.writeUInt32LE(SR * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(dataBytes, 40);
  for (let i = 0; i < n; i += 1) {
    const s = Math.max(-1, Math.min(1, floats[i]));
    buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(s * 32767))), 44 + i * 2);
  }
  fs.writeFileSync(filePath, buf);
  return n;
}

function readStereoWav(filePath) {
  const buf = fs.readFileSync(filePath);
  assert.equal(buf.toString('ascii', 0, 4), 'RIFF');
  assert.equal(buf.toString('ascii', 8, 12), 'WAVE');
  let offset = 12;
  let fmt = null;
  let data = null;
  while (offset + 8 <= buf.length) {
    const id = buf.toString('ascii', offset, offset + 4);
    const size = buf.readUInt32LE(offset + 4);
    const bodyStart = offset + 8;
    const bodyEnd = bodyStart + size;
    if (id === 'fmt ') {
      fmt = {
        audioFormat: buf.readUInt16LE(bodyStart),
        channels: buf.readUInt16LE(bodyStart + 2),
        sampleRate: buf.readUInt32LE(bodyStart + 4),
        bitsPerSample: buf.readUInt16LE(bodyStart + 14),
      };
    } else if (id === 'data') {
      data = buf.subarray(bodyStart, bodyEnd);
    }
    offset = bodyEnd + (size % 2);
  }
  assert.ok(fmt && data, 'WAV missing fmt or data');
  assert.equal(fmt.audioFormat, 1);
  assert.equal(fmt.channels, 2);
  assert.equal(fmt.sampleRate, SR);
  assert.equal(fmt.bitsPerSample, 16);
  const frames = data.length / 4;
  const left = new Float64Array(frames);
  const right = new Float64Array(frames);
  for (let i = 0; i < frames; i += 1) {
    left[i] = data.readInt16LE(i * 4) / 32768;
    right[i] = data.readInt16LE(i * 4 + 2) / 32768;
  }
  return { frames, left, right, data, dataSha256: sha256(data) };
}

function diffBytes(a, b) {
  assert.equal(a.length, b.length, 'HMP2 length mismatch');
  const diffs = [];
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) diffs.push({ offset: i, a: a[i], b: b[i] });
  }
  return diffs;
}

function softLimit(x, ceil = COMP_MODEL.ceilingLinear) {
  const y = x / (1 + SOFT_LIMIT_K * Math.abs(x));
  return Math.max(-ceil, Math.min(ceil, y));
}

function invSoftLimit(y) {
  const ay = Math.abs(y);
  const denom = 1 - SOFT_LIMIT_K * ay;
  assert.ok(denom > 0.05, `sample too close to soft-limit pole: ${y}`);
  return y / denom;
}

function stereoRms(left, right, start, end) {
  let sum = 0;
  const n = Math.max(1, end - start);
  for (let i = start; i < end; i += 1) {
    sum += 0.5 * (left[i] * left[i] + right[i] * right[i]);
  }
  return Math.sqrt(sum / n);
}

function stereoPeak(left, right, start, end) {
  let p = 0;
  for (let i = start; i < end; i += 1) {
    const a = Math.max(Math.abs(left[i]), Math.abs(right[i]));
    if (a > p) p = a;
  }
  return p;
}

function runCompModel(inL, inR) {
  const n = inL.length;
  const outL = new Float64Array(n);
  const outR = new Float64Array(n);
  const grDb = new Float64Array(n);
  let x1l = 0;
  let x1r = 0;
  let hpl = 0;
  let hpr = 0;
  let gr = 0;
  const slope = 1 - 1 / COMP_MODEL.ratio;
  for (let i = 0; i < n; i += 1) {
    const l = inL[i];
    const r = inR[i];
    const scl = COMP_MODEL.hpCoeff * (hpl + l - x1l);
    const scr = COMP_MODEL.hpCoeff * (hpr + r - x1r);
    x1l = l;
    x1r = r;
    hpl = scl;
    hpr = scr;
    const env = Math.sqrt(0.5 * (scl * scl + scr * scr) + 1e-12);
    const levelDb = Math.log2(env) * 6.02059991;
    const over = levelDb - COMP_MODEL.threshDb;
    let targetGr = 0;
    if (over >= 3.0) {
      targetGr = -over * slope;
    } else if (over > -3.0) {
      const u = over + 3.0;
      targetGr = (-slope * u * u) / 12.0;
    }
    const ball = targetGr < gr ? COMP_MODEL.attackCoeff : COMP_MODEL.releaseCoeff;
    gr = targetGr + ball * (gr - targetGr);
    const g = 2 ** (gr / 6.02059991);
    grDb[i] = gr;
    outL[i] = softLimit(l * g);
    outR[i] = softLimit(r * g);
  }
  return { outL, outR, grDb };
}

function makeSteppedSine(durationSec, freqHz, ampLow, ampHigh, stepStartSec, stepEndSec) {
  const n = Math.round(durationSec * SR);
  const out = new Float64Array(n);
  const iStart = Math.round(stepStartSec * SR);
  const iEnd = Math.round(stepEndSec * SR);
  const tailSilence = Math.round((durationSec - 0.03) * SR);
  for (let i = 0; i < n; i += 1) {
    if (i >= tailSilence) {
      out[i] = 0;
      continue;
    }
    const amp = i >= iStart && i < iEnd ? ampHigh : ampLow;
    out[i] = amp * Math.sin((2 * Math.PI * freqHz * i) / SR);
  }
  return out;
}

function makeKickWithPilot(durationSec, kickStartSec, { fStart, fEnd, clickAmp, bodyAmp, pilotAmp }) {
  const n = Math.round(durationSec * SR);
  const out = new Float64Array(n);
  const iStart = Math.round(kickStartSec * SR);
  const tailSilence = Math.round((durationSec - 0.03) * SR);
  let phase = 0;
  for (let i = 0; i < n; i += 1) {
    if (i >= tailSilence) {
      out[i] = 0;
      continue;
    }
    let s = pilotAmp > 0 ? pilotAmp * Math.sin((2 * Math.PI * 1000 * i) / SR) : 0;
    if (i >= iStart) {
      const t = (i - iStart) / SR;
      if (t < 0.35) {
        const freq = fEnd + (fStart - fEnd) * Math.exp(-t / 0.025);
        phase += (2 * Math.PI * freq) / SR;
        const env = Math.min(1, t / 0.001) * Math.exp(-t / 0.095);
        s += bodyAmp * env * Math.sin(phase);
        if (clickAmp > 0 && t < 0.015) {
          // Deterministic high-frequency attack transient (2.8 kHz + 4.3 kHz damped burst).
          const cEnv = Math.exp(-t / 0.0025);
          s += clickAmp * cEnv * (0.6 * Math.sin(2 * Math.PI * 2800 * t) + 0.4 * Math.sin(2 * Math.PI * 4300 * t));
        }
      }
    }
    out[i] = Math.max(-0.98, Math.min(0.98, s));
  }
  return out;
}

function samplerScript(title, file, durationSec, wavFrames, bypassComp, gainDb = 3) {
  const durBeats = (wavFrames / SR) * 2;
  return `// @hemiola 2
const proj = daw.project({
  title: ${JSON.stringify(title)},
  tempo: 120,
  bars: 1,
  durationSec: ${durationSec},
  master: { gainDb: 0, ceilingDb: -0.18, bypassComp: ${bypassComp} },
});
proj.channel('stim', {
  preset: 'bell',
  gainDb: ${gainDb},
  pan: 0,
  sampler: {
    attack: 0,
    release: 0,
    synthMix: 0,
    gain: 1,
    zones: [{ file: ${JSON.stringify(file)}, root: 69, low: 69, high: 69 }],
  },
});
const pat = proj.pattern('stim', { bars: 1 })
  .notes('stim', [{ beat: 0, dur: ${durBeats}, note: 'a4', vel: 1.0 }]);
proj.clip(pat, { bar: 0, repeat: 1 });
`;
}

function synthScript(title, preset, note, startSec, durSec, totalSec, bypassComp, gainDb = 3) {
  return `// @hemiola 2
const proj = daw.project({
  title: ${JSON.stringify(title)},
  tempo: 120,
  bars: 1,
  durationSec: ${totalSec},
  master: { gainDb: 0, ceilingDb: -0.18, bypassComp: ${bypassComp} },
});
proj.channel('stim', { preset: ${JSON.stringify(preset)}, gainDb: ${gainDb}, pan: 0 });
const pat = proj.pattern('stim', { bars: 1 })
  .notes('stim', [{ beat: ${startSec * 2}, dur: ${durSec * 2}, note: ${JSON.stringify(note)}, vel: 1.0 }]);
proj.clip(pat, { bar: 0, repeat: 1 });
`;
}

function renderPair(name, makeScript, { hasSampler = false } = {}) {
  const baseFlags = hasSampler ? 5 : 1; // bit 0 = end fade, bit 2 = dense sample plane
  const res = {};
  const hmp2s = {};
  for (const [label, bypass] of [['bypass', true], ['active', false]]) {
    const srcPath = path.join(workDir, `${name}-${label}.js`);
    const hmp2Path = path.join(workDir, `${name}-${label}.hmp2`);
    const wavPath = path.join(workDir, `${name}-${label}.wav`);
    fs.writeFileSync(srcPath, makeScript(bypass));

    const pck = runHem(['pack', srcPath, '-o', hmp2Path, '--strict']);
    assert.equal(pck.status, 0, `${name}-${label} pack failed: ${pck.stdout}\n${pck.stderr}`);
    const hmp2Buf = fs.readFileSync(hmp2Path);
    assert.equal(validateHmp2(hmp2Buf), 0, `${name}-${label} validateHmp2 failed`);
    const flags = hmp2Buf.readUInt16LE(6);
    const expectFlags = bypass ? (baseFlags | 2) : baseFlags;
    assert.equal(flags, expectFlags, `${name}-${label} flags expected ${expectFlags}, got ${flags}`);
    hmp2s[label] = hmp2Buf;

    const rnd = runHem(['render', srcPath, '--strict', '-o', wavPath]);
    assert.equal(rnd.status, 0, `${name}-${label} render failed: ${rnd.stdout}\n${rnd.stderr}`);
    const rep = JSON.parse(rnd.stdout);
    assert.equal(rep.backend, 'blood-hmp2');
    assert.equal(rep.channels, 2);
    res[label] = { wav: readStereoWav(wavPath), flags };
  }

  // Flipping bypassComp false -> true must alter ONLY HMP2 header flags byte 6 (bit 1).
  const flagDiff = diffBytes(hmp2s.active, hmp2s.bypass);
  assert.deepEqual(flagDiff, [{ offset: 6, a: baseFlags, b: baseFlags | 2 }], `${name}: unexpected HMP2 diff`);
  return { ...res, flagDiff };
}

function crossingTimeMs(windows, refGrDb, frac, direction, tStartMs, tEndMs) {
  const target = refGrDb * frac;
  for (const w of windows) {
    if (w.tMs < tStartMs || w.tMs > tEndMs) continue;
    if (direction === 'attack' && w.grDb <= target) return w.tMs - tStartMs;
    if (direction === 'recovery' && w.grDb >= target) return w.tMs - tStartMs;
  }
  return null;
}

function analyzePair(name, category, pair, opts = {}) {
  const {
    windowMs = 10,
    preRollRangeSec = null,
    loudRangeSec = null,
    stepStartSec = null,
    stepEndSec = null,
    steadyRangeSec = null,
    recoveryEndSec = null,
    isTransient = false,
  } = opts;

  const b = pair.bypass.wav;
  const a = pair.active.wav;
  assert.equal(b.frames, a.frames, `${name}: frame count mismatch`);
  const validEnd = Math.max(1, b.frames - FADE_FRAMES);

  // Confirm bypass is strictly below the hard ceiling clamp so softLimit is invertible.
  const bypassPeak = stereoPeak(b.left, b.right, 0, validEnd);
  const activePeak = stereoPeak(a.left, a.right, 0, validEnd);
  assert.ok(bypassPeak < COMP_MODEL.ceilingLinear - 1e-4, `${name}: bypass hit ceiling clamp (${bypassPeak})`);
  assert.ok(activePeak < COMP_MODEL.ceilingLinear - 1e-4, `${name}: active hit ceiling clamp (${activePeak})`);

  // Recover pre-limiter stereo signal from bypass & active PCM16.
  const bxL = new Float64Array(validEnd);
  const bxR = new Float64Array(validEnd);
  const axL = new Float64Array(validEnd);
  const axR = new Float64Array(validEnd);
  for (let i = 0; i < validEnd; i += 1) {
    bxL[i] = invSoftLimit(b.left[i]);
    bxR[i] = invSoftLimit(b.right[i]);
    axL[i] = invSoftLimit(a.left[i]);
    axR[i] = invSoftLimit(a.right[i]);
  }

  // Raw PCM16 comparison (bypass vs active).
  let maxDeltaLsb = 0;
  let diffSamples = 0;
  for (let i = 0; i < validEnd * 2; i += 1) {
    const d = Math.abs(b.data.readInt16LE(i * 2) - a.data.readInt16LE(i * 2));
    if (d > 0) diffSamples += 1;
    if (d > maxDeltaLsb) maxDeltaLsb = d;
  }

  // Analytical mix.blood compressor model run on recovered pre-limiter bypass input.
  const model = runCompModel(bxL, bxR);
  let modelMaxDeltaLsb = 0;
  let modelErrSq = 0;
  for (let i = 0; i < validEnd; i += 1) {
    const ml = Math.max(-32768, Math.min(32767, Math.round(model.outL[i] * 32767)));
    const mr = Math.max(-32768, Math.min(32767, Math.round(model.outR[i] * 32767)));
    const al = a.data.readInt16LE(i * 4);
    const ar = a.data.readInt16LE(i * 4 + 2);
    modelMaxDeltaLsb = Math.max(modelMaxDeltaLsb, Math.abs(ml - al), Math.abs(mr - ar));
    modelErrSq += (model.outL[i] - a.left[i]) ** 2 + (model.outR[i] - a.right[i]) ** 2;
  }
  const modelRmsErr = Math.sqrt(modelErrSq / (validEnd * 2));

  // Windowed inferred gain reduction curve (dB).
  const winFrames = Math.max(1, Math.round((windowMs / 1000) * SR));
  const windows = [];
  for (let s = 0; s + winFrames <= validEnd; s += winFrames) {
    const e = s + winFrames;
    const br = stereoRms(bxL, bxR, s, e);
    const ar = stereoRms(axL, axR, s, e);
    const grMeas = br > 1e-4 ? 20 * Math.log10(Math.max(ar, 1e-12) / br) : null;
    let mGrSum = 0;
    for (let i = s; i < e; i += 1) mGrSum += model.grDb[i];
    windows.push({
      tMs: ((s + e) / 2 / SR) * 1000,
      bypassRmsDb: db(br),
      grDb: grMeas,
      modelGrDb: mGrSum / winFrames,
    });
  }

  const measureRangeGr = (rangeSec) => {
    if (!rangeSec) return null;
    const s = Math.max(0, Math.round(rangeSec[0] * SR));
    const e = Math.min(validEnd, Math.round(rangeSec[1] * SR));
    const br = stereoRms(bxL, bxR, s, e);
    const ar = stereoRms(axL, axR, s, e);
    return br > 1e-4 ? 20 * Math.log10(Math.max(ar, 1e-12) / br) : null;
  };

  const audibleWindows = windows.filter((w) => w.grDb !== null && w.bypassRmsDb > -45);
  let maxGrWin = null;
  for (const w of audibleWindows) {
    if (!maxGrWin || w.grDb < maxGrWin.grDb) maxGrWin = w;
  }
  const modelMinGrDb = model.grDb.reduce((m, v) => (v < m ? v : m), 0);

  const preRollGrDb = measureRangeGr(preRollRangeSec);
  const steadyGrDb = measureRangeGr(steadyRangeSec);
  const loudRmsBypass = loudRangeSec
    ? stereoRms(b.left, b.right, Math.round(loudRangeSec[0] * SR), Math.round(loudRangeSec[1] * SR))
    : stereoRms(b.left, b.right, 0, validEnd);
  const loudRmsActive = loudRangeSec
    ? stereoRms(a.left, a.right, Math.round(loudRangeSec[0] * SR), Math.round(loudRangeSec[1] * SR))
    : stereoRms(a.left, a.right, 0, validEnd);
  const loudPeakBypass = loudRangeSec
    ? stereoPeak(b.left, b.right, Math.round(loudRangeSec[0] * SR), Math.round(loudRangeSec[1] * SR))
    : bypassPeak;
  const loudPeakActive = loudRangeSec
    ? stereoPeak(a.left, a.right, Math.round(loudRangeSec[0] * SR), Math.round(loudRangeSec[1] * SR))
    : activePeak;

  // Matched-level comparison (analysis-only gain match of active RMS to bypass RMS).
  const makeupGain = loudRmsActive > 1e-9 ? loudRmsBypass / loudRmsActive : 1;
  const makeupDb = db(makeupGain);
  const bypassCrestDb = db(loudPeakBypass) - db(loudRmsBypass);
  const activeCrestDb = db(loudPeakActive) - db(loudRmsActive);

  // Attack and recovery timing (from windowed measured GR curve).
  let timing = null;
  if (audibleWindows.length > 0 && maxGrWin && maxGrWin.grDb < -0.5) {
    if (!isTransient && stepStartSec !== null && stepEndSec !== null && steadyGrDb !== null) {
      const tOnMs = stepStartSec * 1000;
      const tOffMs = stepEndSec * 1000;
      const tRecEndMs = (recoveryEndSec ?? validEnd / SR) * 1000;
      timing = {
        attack50Ms: round(crossingTimeMs(audibleWindows, steadyGrDb, 0.5, 'attack', tOnMs, tOffMs), 1),
        attack63Ms: round(crossingTimeMs(audibleWindows, steadyGrDb, 1 - Math.exp(-1), 'attack', tOnMs, tOffMs), 1),
        attack90Ms: round(crossingTimeMs(audibleWindows, steadyGrDb, 0.9, 'attack', tOnMs, tOffMs), 1),
        recovery50Ms: round(crossingTimeMs(audibleWindows, steadyGrDb, 0.5, 'recovery', tOffMs, tRecEndMs), 1),
        recovery63Ms: round(crossingTimeMs(audibleWindows, steadyGrDb, Math.exp(-1), 'recovery', tOffMs, tRecEndMs), 1),
        recovery90Ms: round(crossingTimeMs(audibleWindows, steadyGrDb, 0.1, 'recovery', tOffMs, tRecEndMs), 1),
      };
    } else if (isTransient && stepStartSec !== null) {
      const tOnMs = stepStartSec * 1000;
      const tPeakMs = maxGrWin.tMs;
      const tRecEndMs = (recoveryEndSec ?? validEnd / SR) * 1000;
      const peakGr = maxGrWin.grDb;
      timing = {
        timeToPeakGrMs: round(tPeakMs - tOnMs, 1),
        recovery50Ms: round(crossingTimeMs(audibleWindows, peakGr, 0.5, 'recovery', tPeakMs, tRecEndMs), 1),
        recovery63Ms: round(crossingTimeMs(audibleWindows, peakGr, Math.exp(-1), 'recovery', tPeakMs, tRecEndMs), 1),
        recovery90Ms: round(crossingTimeMs(audibleWindows, peakGr, 0.1, 'recovery', tPeakMs, tRecEndMs), 1),
      };
    }
  }

  return {
    name,
    category,
    flags: { bypass: pair.bypass.flags, active: pair.active.flags },
    frames: b.frames,
    windowMs,
    bypassPeak: round(bypassPeak, 5),
    activePeak: round(activePeak, 5),
    bypassRmsDb: round(db(loudRmsBypass), 3),
    activeRmsDb: round(db(loudRmsActive), 3),
    rawRmsDiffDb: round(db(loudRmsActive) - db(loudRmsBypass), 3),
    matchedLevelMakeupDb: round(makeupDb, 3),
    bypassCrestDb: round(bypassCrestDb, 3),
    activeCrestDb: round(activeCrestDb, 3),
    crestDeltaDb: round(activeCrestDb - bypassCrestDb, 3),
    pcm16Diff: { maxDeltaLsb, diffSamples, totalSamples: validEnd * 2 },
    gr: {
      preRollDb: round(preRollGrDb, 3),
      steadyStateDb: round(steadyGrDb, 3),
      maxWindowGrDb: maxGrWin ? round(maxGrWin.grDb, 3) : null,
      maxWindowTimeMs: maxGrWin ? round(maxGrWin.tMs, 1) : null,
      modelMinSampleGrDb: round(modelMinGrDb, 3),
    },
    timing,
    modelParity: {
      maxDeltaLsb: modelMaxDeltaLsb,
      rmsError: Number(modelRmsErr.toExponential(3)),
    },
    // Compact GR trace sample (12 evenly spaced points across valid duration) for readability.
    grTrace: windows.filter((_, idx) => idx % Math.max(1, Math.floor(windows.length / 12)) === 0)
      .map((w) => ({ tMs: round(w.tMs, 1), grDb: round(w.grDb, 2), modelGrDb: round(w.modelGrDb, 2) })),
  };
}

const results = [];
try {
  // 1. Sub-threshold control (1 kHz @ -24.4 dBFS): bypass and active must match.
  {
    const wav = makeSteppedSine(1.0, 1000, 0.06, 0.06, 0.2, 0.5);
    const n = writeMonoWav(path.join(samplesDir, 'ctrl_quiet_1k.wav'), wav);
    const pair = renderPair('ctrl_quiet_1k', (bypass) => samplerScript('CtrlQuiet1k', 'ctrl_quiet_1k.wav', 1.0, n, bypass), { hasSampler: true });
    const r = analyzePair('ctrl_quiet_1k', 'control', pair, {
      windowMs: 10,
      preRollRangeSec: [0.05, 0.90],
      loudRangeSec: [0.05, 0.90],
    });
    assert.ok(Math.abs(r.gr.maxWindowGrDb) < 0.05, `quiet control had unexpected GR: ${r.gr.maxWindowGrDb}`);
    assert.ok(r.pcm16Diff.maxDeltaLsb <= 1, `quiet control PCM delta too large: ${r.pcm16Diff.maxDeltaLsb}`);
    assert.ok(r.modelParity.maxDeltaLsb <= 1, `quiet control model mismatch: ${r.modelParity.maxDeltaLsb}`);
    results.push(r);
  }

  // 2. Sustained 1 kHz step (quiet -> loud -> quiet): cleanest attack & recovery curve.
  {
    const wav = makeSteppedSine(2.0, 1000, 0.06, 0.90, 0.25, 0.85);
    const n = writeMonoWav(path.join(samplesDir, 'tone_1k_step.wav'), wav);
    const pair = renderPair('tone_1k_step', (bypass) => samplerScript('Tone1kStep', 'tone_1k_step.wav', 2.0, n, bypass), { hasSampler: true });
    const r = analyzePair('tone_1k_step', 'sustained_tone_wav', pair, {
      windowMs: 5,
      preRollRangeSec: [0.05, 0.24],
      loudRangeSec: [0.25, 0.85],
      stepStartSec: 0.25,
      stepEndSec: 0.85,
      steadyRangeSec: [0.60, 0.84],
      recoveryEndSec: 1.90,
    });
    assert.ok(r.gr.preRollDb !== null && Math.abs(r.gr.preRollDb) < 0.05, '1 kHz pre-roll must stay uncompressed');
    assert.ok(r.gr.steadyStateDb < -3.0, `1 kHz expected >3 dB GR, got ${r.gr.steadyStateDb}`);
    assert.ok(r.timing.attack63Ms > 5 && r.timing.attack63Ms < 120, `unexpected 1 kHz attack63: ${r.timing.attack63Ms}`);
    assert.ok(r.timing.recovery63Ms > 80 && r.timing.recovery63Ms < 200, `unexpected 1 kHz recovery63: ${r.timing.recovery63Ms}`);
    results.push(r);
  }

  // 3. Bass 80 Hz pure sine vs 220 Hz sine (exposes 110 Hz sidechain HPF).
  for (const [name, freqHz] of [['bass_80hz_step', 80], ['bass_220hz_step', 220]]) {
    const wav = makeSteppedSine(2.0, freqHz, 0.06, 0.90, 0.25, 0.85);
    const n = writeMonoWav(path.join(samplesDir, `${name}.wav`), wav);
    const pair = renderPair(name, (bypass) => samplerScript(name, `${name}.wav`, 2.0, n, bypass), { hasSampler: true });
    const r = analyzePair(name, 'bass_wav', pair, {
      windowMs: 25, // 2 full cycles at 80 Hz
      preRollRangeSec: [0.05, 0.24],
      loudRangeSec: [0.25, 0.85],
      stepStartSec: 0.25,
      stepEndSec: 0.85,
      steadyRangeSec: [0.60, 0.84],
      recoveryEndSec: 1.90,
    });
    results.push(r);
  }
  const bass80 = results.find((r) => r.name === 'bass_80hz_step');
  const bass220 = results.find((r) => r.name === 'bass_220hz_step');
  assert.ok(bass220.gr.steadyStateDb < bass80.gr.steadyStateDb - 1.0, '110 Hz HPF should cause less GR at 80 Hz than 220 Hz');

  // 4. Isolated synthetic kick (no pilot) and kick with sub-threshold -32 dBFS 1 kHz pilot (for recovery readout).
  {
    const kickClean = makeKickWithPilot(1.2, 0.15, { fStart: 180, fEnd: 50, clickAmp: 0.35, bodyAmp: 0.70, pilotAmp: 0 });
    const n1 = writeMonoWav(path.join(samplesDir, 'kick_clean.wav'), kickClean);
    const pair1 = renderPair('kick_clean', (bypass) => samplerScript('KickClean', 'kick_clean.wav', 1.2, n1, bypass), { hasSampler: true });
    const r1 = analyzePair('kick_clean', 'kick_wav', pair1, {
      windowMs: 10,
      loudRangeSec: [0.15, 0.45],
      stepStartSec: 0.15,
      recoveryEndSec: 1.10,
      isTransient: true,
    });
    assert.ok(r1.gr.maxWindowGrDb < -0.5, `kick_clean expected GR, got ${r1.gr.maxWindowGrDb}`);
    results.push(r1);

    const kickProbe = makeKickWithPilot(1.2, 0.15, { fStart: 180, fEnd: 50, clickAmp: 0.35, bodyAmp: 0.70, pilotAmp: 0.025 });
    const n2 = writeMonoWav(path.join(samplesDir, 'kick_probe.wav'), kickProbe);
    const pair2 = renderPair('kick_probe', (bypass) => samplerScript('KickProbe', 'kick_probe.wav', 1.2, n2, bypass), { hasSampler: true });
    const r2 = analyzePair('kick_probe', 'kick_wav_probe', pair2, {
      windowMs: 10,
      preRollRangeSec: [0.02, 0.14],
      loudRangeSec: [0.15, 0.45],
      stepStartSec: 0.15,
      recoveryEndSec: 1.10,
      isTransient: true,
    });
    assert.ok(Math.abs(r2.gr.preRollDb) < 0.05, 'kick_probe pre-roll must stay uncompressed');
    assert.ok(r2.gr.maxWindowGrDb < -0.5, `kick_probe expected GR, got ${r2.gr.maxWindowGrDb}`);
    assert.ok(r2.timing.recovery63Ms > 50, `kick_probe expected measurable recovery, got ${r2.timing.recovery63Ms}`);
    results.push(r2);
  }

  // 5. Native Hemiola synth presets (production generators, isolated single channel).
  const synthCases = [
    { name: 'synth_kick', category: 'kick_synth', preset: 'kick', note: 'c2', start: 0.15, dur: 0.40, total: 1.2, loud: [0.15, 0.45], isTransient: true, windowMs: 10 },
    { name: 'synth_sub_bass', category: 'bass_synth', preset: 'sub_bass', note: 'c2', start: 0.15, dur: 0.65, total: 1.5, loud: [0.15, 0.80], isTransient: false, windowMs: 25, steady: [0.50, 0.78], stepEnd: 0.80 },
    { name: 'synth_acid_bass', category: 'bass_synth', preset: 'acid_bass', note: 'c2', start: 0.15, dur: 0.65, total: 1.5, loud: [0.15, 0.80], isTransient: false, windowMs: 25, steady: [0.50, 0.78], stepEnd: 0.80 },
    { name: 'synth_fm_lead', category: 'sustained_tone_synth', preset: 'fm_lead', note: 'a4', start: 0.15, dur: 0.65, total: 1.5, loud: [0.15, 0.80], isTransient: false, windowMs: 10, steady: [0.50, 0.78], stepEnd: 0.80 },
  ];

  for (const sc of synthCases) {
    const pair = renderPair(sc.name, (bypass) => synthScript(sc.name, sc.preset, sc.note, sc.start, sc.dur, sc.total, bypass), { hasSampler: false });
    const r = analyzePair(sc.name, sc.category, pair, {
      windowMs: sc.windowMs,
      loudRangeSec: sc.loud,
      stepStartSec: sc.start,
      stepEndSec: sc.stepEnd ?? null,
      steadyRangeSec: sc.steady ?? null,
      recoveryEndSec: sc.total - 0.05,
      isTransient: sc.isTransient,
    });
    assert.ok(r.gr.maxWindowGrDb < -0.5, `${sc.name}: expected gain reduction`);
    results.push(r);
  }

  for (const r of results) assert.ok(r.modelParity.maxDeltaLsb <= 2, `${r.name}: ${r.modelParity.maxDeltaLsb} LSB model error`);
  const report = {
    issue: 17,
    sampleRate: SR,
    compressorModel: COMP_MODEL,
    cases: results,
  };

  if (process.env.OUT_JSON) {
    fs.mkdirSync(path.dirname(path.resolve(process.env.OUT_JSON)), { recursive: true });
    fs.writeFileSync(path.resolve(process.env.OUT_JSON), JSON.stringify(report, null, 2) + '\n');
  }

  console.log('case                 cat                   steadyGR  maxWinGR  modelMin  atk63   rec63   rec90   makeup  crestD  modLSB  rawDiff');
  console.log('-------------------  --------------------  --------  --------  --------  ------  ------  ------  ------  ------  ------  -------');
  const fmt = (v, w) => String(v === null || v === undefined ? '-' : v).padStart(w);
  for (const r of results) {
    console.log(
      `${r.name.padEnd(19)}  ${r.category.padEnd(20)}  ${fmt(r.gr.steadyStateDb, 8)}  ${fmt(r.gr.maxWindowGrDb, 8)}  ${fmt(r.gr.modelMinSampleGrDb, 8)}  ${fmt(r.timing?.attack63Ms ?? r.timing?.timeToPeakGrMs, 6)}  ${fmt(r.timing?.recovery63Ms, 6)}  ${fmt(r.timing?.recovery90Ms, 6)}  ${fmt(r.matchedLevelMakeupDb, 6)}  ${fmt(r.crestDeltaDb, 6)}  ${fmt(r.modelParity.maxDeltaLsb, 6)}  ${fmt(r.rawRmsDiffDb, 7)}`,
    );
  }
  console.log(`\nok - ${results.length} cases passed (all HMP2 bit-1 flag checks and mix.blood model parity verified)`);
} finally {
  fs.rmSync(workDir, { recursive: true, force: true });
}
