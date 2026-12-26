#!/usr/bin/env node
// Issue #1 verification suite:
// Independent JS gain / equal-power pan / master compressor / soft limiter /
// end-fade / PCM16 differential test for native stereo HMP2 rendering.
//
// Exercises synthetic mono 48 kHz PCM16 fixtures through the real native path:
//   shared/daw.js -> ProjectIR (direct IR override for bypass/comp/fade, #3 is separate)
//   -> Rust HMP2 packing -> native Blood engine -> stereo PCM16 WAV.
//
// Fails if any sample on either channel differs from the independent reference
// by more than 1 PCM16 LSB (unit).

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..');
const SR = 48_000;
const MAX_LSB_DELTA = 1;

function resolveHemBin() {
  if (process.env.HEM_BIN) return path.resolve(process.env.HEM_BIN);
  const rel = path.join(repoRoot, 'rust/target/release/hem');
  if (fs.existsSync(rel)) return rel;
  const dbg = path.join(repoRoot, 'rust/target/debug/hem');
  if (fs.existsSync(dbg)) return dbg;
  throw new Error('Missing hem binary. Set HEM_BIN or build rust/target/{release,debug}/hem.');
}

function makeSandbox(t) {
  const base = process.env.TMPDIR && fs.existsSync(process.env.TMPDIR)
    ? process.env.TMPDIR
    : path.join(os.homedir(), '.cache');
  fs.mkdirSync(base, { recursive: true });
  const dir = fs.mkdtempSync(path.join(base, 'h1ns.'));
  const samplesDir = path.join(dir, 'samples');
  fs.mkdirSync(samplesDir, { recursive: true });
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return {
    dir,
    samplesDir,
    env: {
      ...process.env,
      HEMIOLA_ROOT: repoRoot,
      TMPDIR: dir,
      SB_DAEMON_SOCK: path.join(dir, 'd.sock'),
      HEMIOLA_SAMPLES: samplesDir,
    },
  };
}

function runHem(hemBin, env, args) {
  const res = spawnSync(hemBin, args, {
    cwd: repoRoot,
    env,
    encoding: 'utf8',
    timeout: 60_000,
  });
  assert.equal(
    res.status,
    0,
    `hem ${args.join(' ')} failed (${res.status}):\nstderr: ${res.stderr}\nstdout: ${res.stdout}`,
  );
  return res.stdout;
}

function writeMonoWav(filePath, i16Samples, sampleRate = SR) {
  const pcm = new Int16Array(i16Samples);
  const dataBytes = pcm.length * 2;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(dataBytes, 40);
  const decoded = new Float32Array(pcm.length);
  for (let i = 0; i < pcm.length; i += 1) {
    buf.writeInt16LE(pcm[i], 44 + i * 2);
    // Matches PCM16 signed-integer normalization (i16 / 32768).
    decoded[i] = pcm[i] / 32768;
  }
  fs.writeFileSync(filePath, buf);
  return decoded;
}

function readStereoWavPcm16(wavPath) {
  const buf = fs.readFileSync(wavPath);
  assert.equal(buf.toString('ascii', 0, 4), 'RIFF', 'RIFF magic');
  assert.equal(buf.toString('ascii', 8, 12), 'WAVE', 'WAVE magic');
  let pos = 12;
  let fmt = null;
  let data = null;
  while (pos + 8 <= buf.length) {
    const id = buf.toString('ascii', pos, pos + 4);
    const size = buf.readUInt32LE(pos + 4);
    const body = pos + 8;
    if (id === 'fmt ') {
      fmt = {
        format: buf.readUInt16LE(body),
        channels: buf.readUInt16LE(body + 2),
        sampleRate: buf.readUInt32LE(body + 4),
        bitsPerSample: buf.readUInt16LE(body + 14),
      };
    } else if (id === 'data') {
      data = buf.subarray(body, body + size);
      break;
    }
    pos = body + size + (size % 2);
  }
  assert.ok(fmt && data, 'WAV must contain fmt and data chunks');
  assert.equal(fmt.format, 1, 'PCM format');
  assert.equal(fmt.channels, 2, 'stereo channels');
  assert.equal(fmt.sampleRate, SR, '48 kHz sample rate');
  assert.equal(fmt.bitsPerSample, 16, 'PCM16');
  assert.equal(data.length % 4, 0, 'whole stereo frames');
  const out = new Int16Array(data.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = data.readInt16LE(i * 2);
  }
  return out;
}

// Independent textbook-math reference for HMP2 channel gain, equal-power pan,
// stereo-linked master glue compressor, soft limiter, optional 10 ms end fade,
// and PCM16 quantization. Does not reuse Blood or lib/hmp2.mjs code.
function clamp(x, lo, hi) {
  if (!Number.isFinite(x)) return lo;
  return x < lo ? lo : x > hi ? hi : x;
}

function dbToLin(db) {
  return Math.pow(10, db / 20);
}

function denormZero(x) {
  return Number.isFinite(x) && Math.abs(x) >= 1e-18 ? x : 0;
}

function quantizePcm16(x) {
  const c = clamp(x, -1, 1);
  const q = Math.sign(c) * Math.round(Math.abs(c) * 32767);
  return q === 0 ? 0 : q;
}

function referenceStereoPcm16({ frames, channels, master }) {
  const mg = clamp(dbToLin(master.gainDb ?? 0), 0, 2);
  const ceiling = clamp(dbToLin(master.ceilingDb ?? -1), 0.5, 0.98);
  const bypassComp = Boolean(master.bypassComp);
  const fade = master.fade !== false;
  const threshDb = clamp(master.compThreshDb ?? -12, -30, 0);
  const ratio = clamp(master.compRatio ?? 3, 1.2, 12);
  const slope = 1 - 1 / ratio;

  // Precompute constant channel gains and equal-power pan angles.
  const chState = channels.map((ch) => {
    const g = clamp(dbToLin(ch.gainDb ?? 0), 0, 2);
    const theta = ((clamp(ch.pan ?? 0, -1, 1) + 1) * Math.PI) / 4;
    return {
      samples: ch.samples,
      startFrame: ch.startFrame ?? 0,
      lengthFrames: ch.lengthFrames ?? ch.samples.length,
      eventGain: ch.eventGain ?? 1,
      samplerGain: ch.samplerGain ?? 1,
      leftMul: g * Math.cos(theta),
      rightMul: g * Math.sin(theta),
    };
  });

  // 1-pole 110 Hz high-pass sidechain coefficients (tau = 1 / (2*pi*110)) and
  // ballistics (10 ms attack / 120 ms release at 48 kHz).
  const hpCoeff = 0.985704;
  // The recursive envelope retains the coefficient rounding across many frames.
  const atkCoeff = Math.fround(0.9979188);
  const relCoeff = Math.fround(0.9998264);
  const dbPerOctave = 20 * Math.LOG10E * Math.LN2;

  let hpL = 0;
  let hpR = 0;
  let prevL = 0;
  let prevR = 0;
  let grDb = 0;

  const floatOut = new Float64Array(frames * 2);
  for (let f = 0; f < frames; f += 1) {
    let sumL = 0;
    let sumR = 0;
    for (let c = 0; c < chState.length; c += 1) {
      const ch = chState[c];
      const idx = f - ch.startFrame;
      if (idx >= 0 && idx < ch.lengthFrames && idx < ch.samples.length) {
        const raw = ch.samples[idx] * ch.eventGain * ch.samplerGain;
        const x = clamp(raw, -8, 8);
        sumL += x * ch.leftMul;
        sumR += x * ch.rightMul;
      }
    }

    let outL = sumL * mg;
    let outR = sumR * mg;

    const scL = denormZero(hpCoeff * (hpL + outL - prevL));
    const scR = denormZero(hpCoeff * (hpR + outR - prevR));
    prevL = outL;
    prevR = outR;
    hpL = scL;
    hpR = scR;

    if (!bypassComp) {
      const env = Math.sqrt(0.5 * (scL * scL + scR * scR) + 1e-12);
      const levelDb = Math.log2(env) * dbPerOctave;
      const over = levelDb - threshDb;
      let targetGr = 0;
      if (over <= -3) {
        targetGr = 0;
      } else if (over >= 3) {
        targetGr = -over * slope;
      } else {
        const u = over + 3;
        targetGr = (-slope * (u * u)) / 12;
      }
      const coeff = targetGr < grDb ? atkCoeff : relCoeff;
      grDb = denormZero(Math.fround(targetGr + Math.fround(coeff * Math.fround(grDb - targetGr))));
      const compGain = Math.pow(2, grDb / dbPerOctave);
      outL *= compGain;
      outR *= compGain;
    }

    // Soft limiter curve x / (1 + 0.35 * |x|), clamped to ceiling (always active).
    floatOut[f * 2] = clamp(outL / (1 + 0.35 * Math.abs(outL)), -ceiling, ceiling);
    floatOut[f * 2 + 1] = clamp(outR / (1 + 0.35 * Math.abs(outR)), -ceiling, ceiling);
  }

  if (fade) {
    const fadeLen = Math.min(frames, 480);
    for (let fi = 0; fi < fadeLen; fi += 1) {
      const ix = frames - fadeLen + fi;
      const g = (fadeLen - fi - 1) / fadeLen;
      floatOut[ix * 2] *= g;
      floatOut[ix * 2 + 1] *= g;
    }
  }

  const out = new Int16Array(frames * 2);
  for (let i = 0; i < floatOut.length; i += 1) {
    out[i] = quantizePcm16(floatOut[i]);
  }
  return out;
}

function diffPcm16(actual, expected) {
  assert.equal(actual.length, expected.length, `PCM16 length mismatch: ${actual.length} vs ${expected.length}`);
  let maxDelta = 0;
  let maxDeltaL = 0;
  let maxDeltaR = 0;
  let diffSamples = 0;
  let exceedCount = 0;
  let peakActual = 0;
  let peakExpected = 0;
  let firstExceed = null;

  for (let i = 0; i < actual.length; i += 1) {
    const a = actual[i];
    const e = expected[i];
    const d = Math.abs(a - e);
    if (Math.abs(a) > peakActual) peakActual = Math.abs(a);
    if (Math.abs(e) > peakExpected) peakExpected = Math.abs(e);
    if (d > 0) diffSamples += 1;
    if (d > maxDelta) maxDelta = d;
    if ((i & 1) === 0) {
      if (d > maxDeltaL) maxDeltaL = d;
    } else if (d > maxDeltaR) {
      maxDeltaR = d;
    }
    if (d > MAX_LSB_DELTA) {
      exceedCount += 1;
      if (!firstExceed) {
        firstExceed = {
          frame: i >> 1,
          channel: (i & 1) === 0 ? 'L' : 'R',
          actual: a,
          expected: e,
          diff: d,
        };
      }
    }
  }

  return {
    samples: actual.length,
    frames: actual.length / 2,
    maxDelta,
    maxDeltaL,
    maxDeltaR,
    diffSamples,
    exceedCount,
    peakActual,
    peakExpected,
    firstExceed,
  };
}

function assertWithinOneLsb(label, stats) {
  assert.equal(
    stats.exceedCount,
    0,
    `${label}: ${stats.exceedCount} samples exceed ${MAX_LSB_DELTA} LSB ` +
      `(maxDelta=${stats.maxDelta}, first=${JSON.stringify(stats.firstExceed)})`,
  );
}

// Build a v2 script using shared/daw.js and injecting master bypass/comp/fade
// directly into the emitted ProjectIR (issue #3 tracks exposing those in daw.js).
function buildProjectScript({ title, durationSec, channels, master }) {
  const irMasterPatch = {};
  if (master.bypassComp === true) irMasterPatch.bypassComp = true;
  if (master.fade !== undefined) irMasterPatch.fade = master.fade;
  if (master.comp !== undefined) irMasterPatch.comp = master.comp;

  const lines = [
    '// @hemiola 2',
    'const origToIR = daw.toIR;',
    `const p = daw.project({`,
    `  title: ${JSON.stringify(title)},`,
    `  tempo: 120,`,
    `  bars: 1,`,
    `  durationSec: ${durationSec},`,
    `  master: { gainDb: ${master.gainDb ?? 0}, ceilingDb: ${master.ceilingDb ?? -1} },`,
    '});',
  ];

  const patLines = [];
  for (const ch of channels) {
    lines.push(
      `p.channel(${JSON.stringify(ch.id)}, {`,
      `  preset: 'bell',`,
      `  gainDb: ${ch.gainDb ?? 0},`,
      `  pan: ${ch.pan ?? 0},`,
      `  sampler: {`,
      `    attack: 0,`,
      `    release: 0,`,
      `    synthMix: 0,`,
      `    gain: ${ch.samplerGain ?? 1},`,
      `    zones: [{ file: ${JSON.stringify(ch.file)}, root: 69, low: 69, high: 69 }],`,
      `  },`,
      `});`,
    );
    const beat = ((ch.startFrame ?? 0) / SR) * 2;
    const dur = ((ch.lengthFrames ?? ch.samples.length) / SR) * 2;
    patLines.push(
      `  .notes(${JSON.stringify(ch.id)}, [{ beat: ${beat}, dur: ${dur}, note: 'a4', vel: ${ch.eventGain ?? 1} }])`,
    );
  }

  lines.push(`p.pattern('stim', { bars: 1 })`);
  lines.push(...patLines);
  lines.push(`p.clip('stim', { bar: 0, repeat: 1 });`);

  if (Object.keys(irMasterPatch).length > 0) {
    lines.push(
      `daw.toIR = function () {`,
      `  const ir = origToIR();`,
      `  const patch = ${JSON.stringify(irMasterPatch)};`,
      `  for (const k in patch) {`,
      `    ir.mixer.master[k] = patch[k];`,
      `  }`,
      `  return ir;`,
      `};`,
    );
  }

  return `${lines.join('\n')}\n`;
}

function packAndRender(hemBin, sandbox, name, spec) {
  const scriptPath = path.join(sandbox.dir, `${name}.js`);
  const planPath = path.join(sandbox.dir, `${name}.hmp2`);
  const wavPath = path.join(sandbox.dir, `${name}.wav`);
  const source = buildProjectScript({ title: name, ...spec });
  fs.writeFileSync(scriptPath, source);

  const packOut = JSON.parse(runHem(hemBin, sandbox.env, ['pack', scriptPath, '-o', planPath, '--strict']));
  assert.deepEqual(packOut.capabilities.ignored, [], `${name}: unexpected ignored capabilities`);
  const plan = fs.readFileSync(planPath);
  const headerFlags = plan.readUInt16LE(6);

  const renderOut = JSON.parse(runHem(hemBin, sandbox.env, ['render', scriptPath, '-o', wavPath, '--strict']));
  const pcm16 = readStereoWavPcm16(wavPath);

  const expectFade = spec.master.fade !== false;
  const expectBypass =
    spec.master.bypassComp === true ||
    spec.master.comp?.bypass === true ||
    spec.master.comp?.enabled === false;
  assert.equal((headerFlags & 1) !== 0, expectFade, `${name}: HMP2 header fade bit (bit 0)`);
  assert.equal((headerFlags & 2) !== 0, expectBypass, `${name}: HMP2 header bypassComp bit (bit 1)`);
  assert.equal((headerFlags & 4) !== 0, true, `${name}: HMP2 dense sample plane bit (bit 2)`);

  return { pcm16, headerFlags, renderOut, plan };
}

function makeImpulsePair(frames) {
  const left = new Int16Array(frames);
  const right = new Int16Array(frames);
  // Include early, mid, 4096-frame page boundary, and end-fade region impulses.
  const leftHits = [
    [16, 3277],
    [127, -16384],
    [128, 32440],
    [1000, -32768],
    [4095, 29491],
    [4096, -29491],
    [8191, 24576],
    [frames - 240, 32000],
    [frames - 2, -32000],
  ];
  const rightHits = [
    [64, -4915],
    [255, 26214],
    [256, -32768],
    [1500, 31129],
    [4094, -22938],
    [4097, 22938],
    [8192, -28000],
    [frames - 120, -32000],
    [frames - 1, 32000],
  ];
  for (const [idx, val] of leftHits) {
    if (idx >= 0 && idx < frames) left[idx] = val;
  }
  for (const [idx, val] of rightHits) {
    if (idx >= 0 && idx < frames) right[idx] = val;
  }
  return { left, right };
}

function makeBurstPair(frames) {
  const left = new Int16Array(frames);
  const right = new Int16Array(frames);
  for (let f = 0; f < frames; f += 1) {
    // Left: quiet tone -> hot burst -> overlapping loud burst -> silent tail.
    if (f >= 480 && f < 2400) {
      left[f] = Math.round(0.125 * 32767 * Math.sin((2 * Math.PI * 1000 * f) / SR));
    } else if (f >= 3600 && f < 6600) {
      left[f] = Math.round(0.95 * 32767 * Math.sin((2 * Math.PI * 440 * f) / SR));
    } else if (f >= 9600 && f < 13200) {
      // Alternates near full-scale polarity to test limiter curve & ceiling clamp.
      const env = f < 11400 ? 0.8 : 1.0;
      left[f] = Math.round(env * 32767 * (Math.sin((2 * Math.PI * 750 * f) / SR) >= 0 ? 1 : -1));
    } else if (f >= 15600 && f < 18600) {
      left[f] = Math.round(0.6 * 32767 * Math.sin((2 * Math.PI * 1800 * f) / SR));
    }
    // Right: distinct bursts, overlapping L at [9600..13200] (stereo-linked comp test)
    // and [15600..18600] (quiet R ducked by loud L when comp is active).
    if (f >= 1200 && f < 3000) {
      right[f] = Math.round(0.25 * 32767 * Math.sin((2 * Math.PI * 2200 * f) / SR));
    } else if (f >= 6800 && f < 9200) {
      right[f] = Math.round(0.98 * 32767 * Math.sin((2 * Math.PI * 330 * f) / SR));
    } else if (f >= 9600 && f < 13200) {
      right[f] = Math.round(0.2 * 32767 * Math.sin((2 * Math.PI * 1200 * f) / SR));
    } else if (f >= 15600 && f < 19200) {
      right[f] = Math.round(0.9 * 32767 * Math.sin((2 * Math.PI * 660 * f) / SR));
    }
  }
  return { left, right };
}

function makeSweepPair(frames) {
  const left = new Int16Array(frames);
  const right = new Int16Array(frames);
  const dur = frames / SR;
  const f0 = 80;
  const f1 = 6000;
  const ratio = f1 / f0;
  const lnRatio = Math.log(ratio);
  for (let f = 0; f < frames; f += 1) {
    const t = f / SR;
    // Log-frequency chirp phase: integral of f0 * (f1/f0)^(t/dur).
    const phaseUp = 2 * Math.PI * f0 * dur * ((Math.pow(ratio, t / dur) - 1) / lnRatio);
    const phaseDown = 2 * Math.PI * f1 * dur * ((Math.pow(1 / ratio, t / dur) - 1) / -lnRatio);
    // Modulate amplitude slightly across the sweep to cover soft and loud regions.
    const ampL = 0.25 + 0.72 * (0.5 - 0.5 * Math.cos((2 * Math.PI * f) / frames));
    const ampR = 0.25 + 0.72 * (0.5 + 0.5 * Math.cos((2 * Math.PI * f) / frames));
    left[f] = Math.round(ampL * 32767 * Math.sin(phaseUp));
    right[f] = Math.round(ampR * 32767 * Math.sin(phaseDown));
  }
  return { left, right };
}

function maxOppositeChannelAbs(pcm16, side, startFrame, endFrame) {
  let maxAbs = 0;
  const offset = side === 'L' ? 1 : 0; // opposite channel
  for (let f = startFrame; f < endFrame; f += 1) {
    const v = Math.abs(pcm16[f * 2 + offset]);
    if (v > maxAbs) maxAbs = v;
  }
  return maxAbs;
}

function reportCase(t, name, stats, extra = {}) {
  t.diagnostic(JSON.stringify({ case: name, ...stats, ...extra }));
}

test('differential comparator rejects >1 LSB and accepts <=1 LSB', () => {
  const base = Int16Array.from([0, 100, -100, 32000]);
  assertWithinOneLsb('exact', diffPcm16(base, base));
  assertWithinOneLsb('one-lsb', diffPcm16(Int16Array.from([1, 99, -101, 32001]), base));
  const two = diffPcm16(Int16Array.from([0, 102, -100, 32000]), base);
  assert.equal(two.exceedCount, 1);
  assert.equal(two.maxDelta, 2);
  assert.deepEqual(two.firstExceed, { frame: 0, channel: 'R', actual: 102, expected: 100, diff: 2 });
  assert.throws(() => assertWithinOneLsb('two-lsb', two), /exceed 1 LSB/);
});

test('hard-panned impulses match independent gain, limiter, fade, and bypass reference within 1 LSB', (t) => {
  const hemBin = resolveHemBin();
  const sandbox = makeSandbox(t);
  const frames = 12_000; // 0.25 s, crosses 4096 and 8192 page boundaries
  const durationSec = frames / SR;
  const { left, right } = makeImpulsePair(frames);
  const leftF = writeMonoWav(path.join(sandbox.samplesDir, 'imp-l.wav'), left);
  const rightF = writeMonoWav(path.join(sandbox.samplesDir, 'imp-r.wav'), right);

  const channels = [
    { id: 'left', file: 'imp-l.wav', samples: leftF, gainDb: 3, pan: -1 },
    { id: 'right', file: 'imp-r.wav', samples: rightF, gainDb: -6, pan: 1 },
  ];

  const cases = [
    {
      name: 'impulses-bypass-nofade',
      master: { gainDb: 0, ceilingDb: -1, bypassComp: true, fade: false },
    },
    {
      name: 'impulses-bypass-fade',
      master: { gainDb: 0, ceilingDb: -1, bypassComp: true, fade: true },
    },
    {
      name: 'impulses-comp-active',
      master: {
        gainDb: 0,
        ceilingDb: -1,
        bypassComp: false,
        fade: false,
        comp: { threshDb: -24, ratio: 8 },
        compThreshDb: -24,
        compRatio: 8,
      },
    },
  ];

  let bypassRefPcm = null;
  for (const c of cases) {
    const res = packAndRender(hemBin, sandbox, c.name, { durationSec, channels, master: c.master });
    const expected = referenceStereoPcm16({ frames, channels, master: c.master });
    const stats = diffPcm16(res.pcm16, expected);
    // Non-overlapping hard-panned impulses must have zero crosstalk on the opposite side.
    const crosstalkAtL = maxOppositeChannelAbs(res.pcm16, 'L', 16, 17);
    const crosstalkAtR = maxOppositeChannelAbs(res.pcm16, 'R', 64, 65);
    assert.equal(crosstalkAtL, 0, `${c.name}: unexpected R crosstalk on hard-left impulse`);
    assert.equal(crosstalkAtR, 0, `${c.name}: unexpected L crosstalk on hard-right impulse`);
    assertWithinOneLsb(c.name, stats);
    reportCase(t, c.name, stats, {
      flags: res.headerFlags,
      renderMs: res.renderOut.renderMs,
      crosstalkL: crosstalkAtL,
      crosstalkR: crosstalkAtR,
    });
    if (c.name === 'impulses-bypass-nofade') bypassRefPcm = res.pcm16;
  }

  // Verify alternative IR bypass forms emit header bit 1 and match bypassComp: true identically.
  for (const [alias, comp] of [
    ['impulses-comp-bypass-flag', { threshDb: -24, ratio: 8, bypass: true }],
    ['impulses-comp-enabled-false', { threshDb: -24, ratio: 8, enabled: false }],
  ]) {
    const master = { gainDb: 0, ceilingDb: -1, fade: false, comp };
    const res = packAndRender(hemBin, sandbox, alias, { durationSec, channels, master });
    assert.equal(res.headerFlags & 2, 2, `${alias}: bit 1 must be set`);
    assert.deepEqual(res.pcm16, bypassRefPcm, `${alias}: must match bypassComp:true identically`);
  }
});

test('hard-panned bursts verify gain staging, soft limiter, ceiling clamp, stereo-linked comp, and bypass', (t) => {
  const hemBin = resolveHemBin();
  const sandbox = makeSandbox(t);
  const frames = 24_000; // 0.5 s
  const durationSec = frames / SR;
  const { left, right } = makeBurstPair(frames);
  const leftF = writeMonoWav(path.join(sandbox.samplesDir, 'burst-l.wav'), left);
  const rightF = writeMonoWav(path.join(sandbox.samplesDir, 'burst-r.wav'), right);

  // Hot gain staging drives samples well above unity (up to ~3.98x) to test
  // both the smooth x/(1+0.35|x|) curve and the hard ceiling clamp.
  const hotChannels = [
    { id: 'left', file: 'burst-l.wav', samples: leftF, gainDb: 6, pan: -1 },
    { id: 'right', file: 'burst-r.wav', samples: rightF, gainDb: 0, pan: 1 },
  ];

  const bypassHot = {
    gainDb: 6,
    ceilingDb: -1,
    bypassComp: true,
    fade: false,
    comp: { threshDb: -18, ratio: 4, bypass: true },
    compThreshDb: -18,
    compRatio: 4,
  };
  const compHot = {
    gainDb: 6,
    ceilingDb: -1,
    bypassComp: false,
    fade: false,
    comp: { threshDb: -18, ratio: 4 },
    compThreshDb: -18,
    compRatio: 4,
  };
  const ceilingHot = {
    gainDb: 6,
    ceilingDb: -3.5,
    bypassComp: true,
    fade: true,
  };

  const rBypass = packAndRender(hemBin, sandbox, 'bursts-bypass-hot', { durationSec, channels: hotChannels, master: bypassHot });
  const rComp = packAndRender(hemBin, sandbox, 'bursts-comp-hot', { durationSec, channels: hotChannels, master: compHot });
  const rCeil = packAndRender(hemBin, sandbox, 'bursts-ceiling-clamp', { durationSec, channels: hotChannels, master: ceilingHot });

  for (const [name, res, master] of [
    ['bursts-bypass-hot', rBypass, bypassHot],
    ['bursts-comp-hot', rComp, compHot],
    ['bursts-ceiling-clamp', rCeil, ceilingHot],
  ]) {
    const expected = referenceStereoPcm16({ frames, channels: hotChannels, master });
    const stats = diffPcm16(res.pcm16, expected);
    assertWithinOneLsb(name, stats);
    const ceilInt = Math.round(dbToLin(master.ceilingDb) * 32767);
    assert.ok(stats.peakActual <= ceilInt, `${name}: peak ${stats.peakActual} exceeds ceiling ${ceilInt}`);
    // Confirm the soft limiter actually engaged at the hot ceiling.
    assert.ok(stats.peakActual >= ceilInt - 1, `${name}: expected limiter to reach ceiling ${ceilInt}, got ${stats.peakActual}`);
    // Silent region of R during L-only burst [3600..6600] must stay strictly zero.
    assert.equal(maxOppositeChannelAbs(res.pcm16, 'L', 3600, 6600), 0, `${name}: crosstalk L->R`);
    // Silent region of L during R-only burst [6800..9200] must stay strictly zero.
    assert.equal(maxOppositeChannelAbs(res.pcm16, 'R', 6800, 9200), 0, `${name}: crosstalk R->L`);
    reportCase(t, name, stats, { flags: res.headerFlags, renderMs: res.renderOut.renderMs, ceilInt });
  }

  // Discriminating check: compressor active vs bypassed must differ measurably on the hot burst,
  // and bypass must still clamp below linear peak (soft limiter stays on).
  const compVsBypass = diffPcm16(rComp.pcm16, rBypass.pcm16);
  assert.ok(compVsBypass.maxDelta > 1000, `expected strong compressor delta, got ${compVsBypass.maxDelta} LSB`);
  // During [9600..13200], quiet R overlaps loud L; stereo-linked compression must reduce R peak.
  let maxRBypass = 0;
  let maxRComp = 0;
  for (let f = 9600; f < 13200; f += 1) {
    maxRBypass = Math.max(maxRBypass, Math.abs(rBypass.pcm16[f * 2 + 1]));
    maxRComp = Math.max(maxRComp, Math.abs(rComp.pcm16[f * 2 + 1]));
  }
  assert.ok(maxRComp < maxRBypass * 0.85, `expected stereo-linked ducking on R: ${maxRComp} vs ${maxRBypass}`);
  reportCase(t, 'bursts-comp-vs-bypass', { maxDelta: compVsBypass.maxDelta, maxRBypass, maxRComp });
});

test('hard-panned and mid-panned sweeps match independent reference within 1 LSB', (t) => {
  const hemBin = resolveHemBin();
  const sandbox = makeSandbox(t);
  const frames = 24_000; // 0.5 s (80 Hz <-> 6 kHz log chirps)
  const durationSec = frames / SR;
  const { left, right } = makeSweepPair(frames);
  const leftF = writeMonoWav(path.join(sandbox.samplesDir, 'sweep-l.wav'), left);
  const rightF = writeMonoWav(path.join(sandbox.samplesDir, 'sweep-r.wav'), right);

  const hardChannels = [
    { id: 'left', file: 'sweep-l.wav', samples: leftF, gainDb: 0, pan: -1 },
    { id: 'right', file: 'sweep-r.wav', samples: rightF, gainDb: -2, pan: 1 },
  ];
  const midChannels = [
    { id: 'left', file: 'sweep-l.wav', samples: leftF, gainDb: -3, pan: -0.5 },
    { id: 'right', file: 'sweep-r.wav', samples: rightF, gainDb: -3, pan: 0.5 },
  ];

  const cases = [
    {
      name: 'sweeps-hard-bypass-limiter',
      channels: hardChannels,
      master: { gainDb: 4, ceilingDb: -1, bypassComp: true, fade: true },
    },
    {
      name: 'sweeps-hard-comp-active',
      channels: hardChannels,
      master: {
        gainDb: 2,
        ceilingDb: -1,
        bypassComp: false,
        fade: true,
        comp: { threshDb: -15, ratio: 4 },
        compThreshDb: -15,
        compRatio: 4,
      },
    },
    {
      name: 'sweeps-midpan-bypass',
      channels: midChannels,
      master: { gainDb: 0, ceilingDb: -1, bypassComp: true, fade: true },
    },
  ];

  for (const c of cases) {
    const res = packAndRender(hemBin, sandbox, c.name, { durationSec, channels: c.channels, master: c.master });
    const expected = referenceStereoPcm16({ frames, channels: c.channels, master: c.master });
    const stats = diffPcm16(res.pcm16, expected);
    assertWithinOneLsb(c.name, stats);
    reportCase(t, c.name, stats, { flags: res.headerFlags, renderMs: res.renderOut.renderMs });
  }
});
