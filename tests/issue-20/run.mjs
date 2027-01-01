#!/usr/bin/env bun
// Issue #20: Measure detuned saw unison foldback (aliasing) vs an 8x oversampled
// reference across pitches and 1, 3, 5, 9 voices on real engine/engine.wasm.
//
// Exercises the real path: shared/daw.js -> ProjectIR -> hem pack --strict ->
// HMP2 v2 -> engine/engine.wasm (render_project).
//
// Usage:
//   bun tests/issue-20/run.mjs [--smoke | --full] [--detune 15] [--spread 0] [--json out.json]
//
// Defaults to --smoke so verification stays fast; use --full for coordinator timing.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ENGINE_SR, loadEngine, readWavPcm16 } from '../../engine/host.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const WASM_PATH = process.env.HMP2_WASM || path.join(ROOT, 'engine/engine.wasm');
const HEM_BIN = process.env.HEM_BIN || path.join(ROOT, 'rust/target/release/hem');
const SR = ENGINE_SR;
const NYQ = SR * 0.5;
const OS = 8;
const SR_OS = SR * OS;
const ANALYSIS_MIN_HZ = 0;
const ANALYSIS_MAX_HZ = NYQ;
const TARGET_LUFS = -24.0;
const LUFS_TOL_LU = 0.14;
const VOICES_LIST = [1, 3, 5, 9];
const HALF_MASK_BINS = 5;

const args = process.argv.slice(2);
function flagVal(name, def) {
  const i = args.indexOf(name);
  if (i < 0) return def;
  assert.ok(i + 1 < args.length, `missing value for ${name}`);
  const v = args[i + 1];
  assert.ok(v.length > 0 && !v.startsWith('--'), `invalid value for ${name}: ${v}`);
  return v;
}
function checkArgs() {
  const knownValueFlags = new Set(['--detune', '--spread', '--json']);
  const knownBoolFlags = new Set(['--smoke', '--full']);
  const seen = new Set();
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (knownBoolFlags.has(a)) {
      continue;
    }
    if (knownValueFlags.has(a)) {
      assert.ok(!seen.has(a), `duplicate flag: ${a}`);
      seen.add(a);
      assert.ok(i + 1 < args.length, `missing value for ${a}`);
      i++;
      continue;
    }
    throw new Error(`unknown argument: ${a}`);
  }
}
checkArgs();

const isFull = args.includes('--full');
assert.ok(!(isFull && args.includes('--smoke')), 'cannot combine --smoke and --full');
const detuneCents = Number(flagVal('--detune', '15'));
const spread = Number(flagVal('--spread', '0'));
const jsonOut = flagVal('--json', null);

assert.ok(Number.isFinite(detuneCents) && detuneCents >= 0 && detuneCents <= 100, 'invalid --detune');
assert.ok(Number.isFinite(spread) && spread >= 0 && spread <= 1, 'invalid --spread');
assert.equal(spread, 0, 'mono foldback metric requires --spread 0');
fs.accessSync(HEM_BIN, fs.constants.X_OK);

const SMOKE_PITCHES = [
  { name: 'C3', midi: 48 },
  { name: 'C5', midi: 72 },
  { name: 'C7', midi: 96 },
  { name: 'C8', midi: 108 },
];
const FULL_PITCHES = [
  { name: 'C2', midi: 36 },
  { name: 'C3', midi: 48 },
  { name: 'C4', midi: 60 },
  { name: 'C5', midi: 72 },
  { name: 'C6', midi: 84 },
  { name: 'C7', midi: 96 },
  { name: 'C8', midi: 108 },
];

const cfg = isFull
  ? { mode: 'full', bars: 1, tempo: 240, winStart: 24000, fftSize: 16384, preRoll: 2048, reps: 3, warmup: 1, pitches: FULL_PITCHES }
  : { mode: 'smoke', bars: 1, tempo: 480, winStart: 12288, fftSize: 8192, preRoll: 1536, reps: 1, warmup: 0, pitches: SMOKE_PITCHES };
// At 480 BPM, 1 bar = 0.5 s = 24000 frames; at 240 BPM, 1 bar = 1.0 s = 48000 frames.
// winStart leaves >= 12288 frames for va_pad filter_env (0.9986^12288 = 3.4e-8) to settle,
// and winStart + fftSize stays well clear of the 480-sample master end fade.

const round = (x, d = 2) => (Number.isFinite(x) ? Number(x.toFixed(d)) : null);
const db = (powRatio) => (powRatio > 1e-18 ? 10 * Math.log10(powRatio) : -180);
const midiToHz = (m) => 440 * Math.pow(2, (m - 69) / 12);

// Exact inverse of engine/mix.blood mx_soft_limit(x, ceiling) strictly below clamp.
function unlimit(y, ceiling) {
  assert.ok(Number.isFinite(y), 'non-finite sample before unlimit');
  assert.ok(Number.isFinite(ceiling) && ceiling >= 0.5 && ceiling <= 0.98, `invalid ceiling: ${ceiling}`);
  assert.ok(Math.abs(y) < ceiling, `sample clamped at limiter ceiling (${y} vs ${ceiling})`);
  return y / (1 - 0.35 * Math.abs(y));
}

function writeJsonAtomic(outPath, payload) {
  const resolved = path.resolve(outPath);
  const dir = path.dirname(resolved);
  const tmpFile = path.join(dir, `.${path.basename(resolved)}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`);
  const data = JSON.stringify(payload, null, 2) + '\n';
  let created = false;
  try {
    const fd = fs.openSync(tmpFile, 'wx', 0o644);
    created = true;
    try {
      fs.writeFileSync(fd, data);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.linkSync(tmpFile, resolved);
    fs.unlinkSync(tmpFile);
  } catch (err) {
    if (created) {
      try { fs.unlinkSync(tmpFile); } catch {}
    }
    throw err;
  }
}

function writeWavStereoPcm16(file, interleaved, rate = SR) {
  const frames = interleaved.length >> 1;
  const dataBytes = frames * 4;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(2, 22);
  buf.writeUInt32LE(rate, 24);
  buf.writeUInt32LE(rate * 4, 28);
  buf.writeUInt16LE(4, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataBytes, 40);
  for (let i = 0; i < interleaved.length; i++) {
    const v = Math.max(-1, Math.min(1, interleaved[i]));
    buf.writeInt16LE(Math.round(v * 32767), 44 + i * 2);
  }
  fs.writeFileSync(file, buf);
}

function analyzeWavLufs(wavFile, env) {
  const out = execFileSync(HEM_BIN, ['analyze', wavFile], { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const parsed = JSON.parse(out);
  assert.ok(Number.isFinite(parsed.integratedLoudnessLufs), `hem analyze returned invalid LUFS: ${out}`);
  return {
    lufs: parsed.integratedLoudnessLufs,
    rmsDb: parsed.rmsDb,
    peakDb: parsed.peakDb,
    truePeakDb: parsed.truePeakDb,
  };
}

// --- DSP helpers matching engine/voices.blood (preset 7 va_pad) & Blood PolyBlepOsc ---
function polyBlep(t, dt) {
  if (dt <= 1e-7) return 0;
  if (t < dt) {
    const u = t / dt;
    return u + u - u * u - 1;
  }
  if (t > 1 - dt) {
    const u = (t - 1) / dt;
    return u * u + u + u + 1;
  }
  return 0;
}

function besselI0(x) {
  let sum = 1;
  let term = 1;
  const x2 = (x * x) / 4;
  for (let k = 1; k < 40; k++) {
    term *= x2 / (k * k);
    sum += term;
    if (term < 1e-15 * sum) break;
  }
  return sum;
}

// Odd-length zero-phase centered Kaiser-windowed sinc lowpass FIR (SR_OS -> SR).
function designDecimFir(taps = 513, cutoffHz = 20200, beta = 9.0) {
  assert.equal(taps % 2, 1);
  const h = new Float64Array(taps);
  const mid = (taps - 1) / 2;
  const fc = cutoffHz / SR_OS;
  const denom = besselI0(beta);
  let sum = 0;
  for (let n = 0; n < taps; n++) {
    const m = n - mid;
    const sinc = m === 0 ? 2 * fc : Math.sin(2 * Math.PI * fc * m) / (Math.PI * m);
    const r = m / mid;
    const win = besselI0(beta * Math.sqrt(Math.max(0, 1 - r * r))) / denom;
    h[n] = sinc * win;
    sum += h[n];
  }
  for (let n = 0; n < taps; n++) h[n] /= sum;
  return h;
}

const DECIM_FIR = designDecimFir(513, 20200, 9.0);
const DECIM_HALF = (DECIM_FIR.length - 1) / 2; // ±256 taps at 384 kHz (±32 samples at 48 kHz), zero net delay.

// Settled va_pad CytomicSvf: fc = 420 + 1.0 * 3200 = 3620 Hz, Q = 0.8 (brightness = 1.0).
const SVF_FC = 3620;
const SVF_Q = 0.8;
const SVF_G = Math.tan((Math.PI * SVF_FC) / SR);
const SVF_K = 1 / SVF_Q;
const SVF_A1 = 1 / (1 + SVF_G * (SVF_G + SVF_K));
const SVF_A2 = SVF_G * SVF_A1;
const SVF_A3 = SVF_G * SVF_A2;

function applyVaPadPost(saw48, subPhase0, freqHz, outLen, preRoll, gainScale) {
  const out = new Float64Array(outLen);
  let ic1 = 0;
  let ic2 = 0;
  const subDt = (freqHz * 0.5) / SR;
  const total = preRoll + outLen;
  for (let n = 0; n < total; n++) {
    const subPhase = (subPhase0 + n * subDt) % 1;
    const sub = Math.sin(2 * Math.PI * subPhase);
    const x = saw48[n] * 0.72 + sub * 0.28;
    const v3 = x - ic2;
    const v1 = SVF_A1 * ic1 + SVF_A2 * v3;
    const v2 = ic2 + SVF_A2 * ic1 + SVF_A3 * v3;
    ic1 = 2 * v1 - ic1;
    ic2 = 2 * v2 - ic2;
    if (n >= preRoll) {
      // brightness=1 bypasses trailing 1-pole; punch=1 -> 1.28; vel=0.5 prevents hv_step clipping.
      out[n - preRoll] = v2 * 0.5 * 1.28 * gainScale;
    }
  }
  return out;
}

// Reference A: 8x oversampled (384 kHz) PolyBLEP saw, zero-phase decimated to 48 kHz + identical sub & SVF.
function renderOversampledRefVoice(freqHz, winStart, winLen, preRoll, gainScale) {
  const n0 = winStart - preRoll;
  const total48 = preRoll + winLen;
  const saw48 = new Float64Array(total48);
  const dtOs = freqHz / SR_OS;
  const firLen = DECIM_FIR.length;
  for (let n = 0; n < total48; n++) {
    const centerOs = (n0 + n) * OS;
    const startOs = centerOs - DECIM_HALF;
    let acc = 0;
    for (let k = 0; k < firLen; k++) {
      const idxOs = startOs + k;
      if (idxOs < 0) continue;
      let t = (idxOs * dtOs) % 1;
      if (t < 0) t += 1;
      const saw = 2 * t - 1 - polyBlep(t, dtOs);
      acc += saw * DECIM_FIR[k];
    }
    saw48[n] = acc;
  }
  const subPhase0 = ((n0 * (freqHz * 0.5)) / SR) % 1;
  return applyVaPadPost(saw48, subPhase0 < 0 ? subPhase0 + 1 : subPhase0, freqHz, winLen, preRoll, gainScale);
}

// Reference B (self-check): exact band-limited Fourier saw (k * f < SR/2) + identical sub & SVF.
function renderExactBlRefVoice(freqHz, winStart, winLen, preRoll, gainScale) {
  const n0 = winStart - preRoll;
  const total48 = preRoll + winLen;
  const saw48 = new Float64Array(total48);
  const maxK = Math.floor((NYQ - 1e-6) / freqHz);
  const twoPi = 2 * Math.PI;
  const scale = -2 / Math.PI;
  for (let n = 0; n < total48; n++) {
    const t = ((n0 + n) * freqHz) / SR;
    let s = 0;
    for (let k = 1; k <= maxK; k++) {
      s += Math.sin(twoPi * k * t) / k;
    }
    saw48[n] = scale * s;
  }
  const subPhase0 = ((n0 * (freqHz * 0.5)) / SR) % 1;
  return applyVaPadPost(saw48, subPhase0 < 0 ? subPhase0 + 1 : subPhase0, freqHz, winLen, preRoll, gainScale);
}

// --- Windowed radix-2 FFT & full-band [0, Nyquist] spectral decomposition ---
function makeBlackmanHarris(n) {
  const w = new Float64Array(n);
  const denom = n - 1;
  for (let i = 0; i < n; i++) {
    const p = (2 * Math.PI * i) / denom;
    w[i] = 0.35875 - 0.48829 * Math.cos(p) + 0.14128 * Math.cos(2 * p) - 0.01168 * Math.cos(3 * p);
  }
  return w;
}

function fftInPlace(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      let tr = re[i]; re[i] = re[j]; re[j] = tr;
      let ti = im[i]; im[i] = im[j]; im[j] = ti;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wlenRe = Math.cos(ang);
    const wlenIm = Math.sin(ang);
    const half = len >> 1;
    for (let i = 0; i < n; i += len) {
      let wRe = 1;
      let wIm = 0;
      for (let j = 0; j < half; j++) {
        const uRe = re[i + j];
        const uIm = im[i + j];
        const vRe = re[i + j + half] * wRe - im[i + j + half] * wIm;
        const vIm = re[i + j + half] * wIm + im[i + j + half] * wRe;
        re[i + j] = uRe + vRe;
        im[i + j] = uIm + vIm;
        re[i + j + half] = uRe - vRe;
        im[i + j + half] = uIm - vIm;
        const nextRe = wRe * wlenRe - wIm * wlenIm;
        wIm = wRe * wlenIm + wIm * wlenRe;
        wRe = nextRe;
      }
    }
  }
}

function windowedSpectrum(x, win) {
  const n = win.length;
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  for (let i = 0; i < n; i++) re[i] = x[i] * win[i];
  fftInPlace(re, im);
  return { re, im };
}

function buildHarmonicMask(voiceFreqs, fftSize, halfBins = HALF_MASK_BINS) {
  const halfN = fftSize >> 1;
  const mask = new Uint8Array(halfN + 1);
  const df = SR / fftSize;
  let harmonicLines = 0;
  const mark = (hz) => {
    if (hz >= NYQ) return;
    harmonicLines++;
    const c = Math.round(hz / df);
    const lo = Math.max(0, c - halfBins);
    const hi = Math.min(halfN, c + halfBins);
    for (let b = lo; b <= hi; b++) mask[b] = 1;
  };
  for (const f of voiceFreqs) {
    mark(f * 0.5);
    for (let k = 1; k * f < NYQ; k++) mark(k * f);
  }
  return { mask, harmonicLines };
}

function foldbackMaskCollision(voiceFreqs, mask, fftSize) {
  const halfN = fftSize >> 1;
  const df = SR / fftSize;
  let foldedTotal = 0;
  let foldedInMask = 0;
  for (const f of voiceFreqs) {
    const startK = Math.floor(NYQ / f) + 1;
    const endK = Math.floor((SR * 3) / f);
    for (let k = Math.max(2, startK); k <= endK; k++) {
      const raw = k * f;
      const m = Math.round(raw / SR);
      const foldHz = Math.abs(raw - m * SR);
      const b = Math.min(halfN, Math.max(0, Math.round(foldHz / df)));
      foldedTotal++;
      if (mask[b]) foldedInMask++;
    }
  }
  return {
    foldedTotal,
    foldedInMask,
    foldedInMaskPct: foldedTotal > 0 ? round((100 * foldedInMask) / foldedTotal, 1) : 0,
  };
}

function decomposeSpectrum(wasmSig, refSig, voiceFreqs, win) {
  const n = win.length;
  const df = SR / n;
  const bMin = 0;
  const bMax = n >> 1;
  const { mask, harmonicLines } = buildHarmonicMask(voiceFreqs, n, HALF_MASK_BINS);
  const collision = foldbackMaskCollision(voiceFreqs, mask, n);
  const ws = windowedSpectrum(wasmSig, win);
  const rs = windowedSpectrum(refSig, win);

  let eRef = 0;
  let eRefNonHarm = 0;
  let eWasmAlias = 0;
  let eDiffNonHarm = 0;
  let eHarmCplxErr = 0;
  let eHarmMagErr = 0;
  let eAliasDcSub = 0;
  let eAliasAudio = 0;
  let eAliasUltra = 0;
  let maskedBins = 0;
  let totalBins = 0;
  let topAliasPow = 0;
  let topAliasBin = -1;

  for (let b = bMin; b <= bMax; b++) {
    totalBins++;
    const hz = b * df;
    const wr = ws.re[b], wi = ws.im[b];
    const rr = rs.re[b], ri = rs.im[b];
    const pRef = rr * rr + ri * ri;
    const pWasm = wr * wr + wi * wi;
    const dr = wr - rr, di = wi - ri;
    const pDiff = dr * dr + di * di;
    eRef += pRef;
    if (mask[b]) {
      maskedBins++;
      eHarmCplxErr += pDiff;
      const dMag = Math.sqrt(pWasm) - Math.sqrt(pRef);
      eHarmMagErr += dMag * dMag;
    } else {
      eRefNonHarm += pRef;
      eWasmAlias += pWasm;
      eDiffNonHarm += pDiff;
      if (hz < 20) eAliasDcSub += pWasm;
      else if (hz <= 20000) eAliasAudio += pWasm;
      else eAliasUltra += pWasm;
      if (pWasm > topAliasPow) {
        topAliasPow = pWasm;
        topAliasBin = b;
      }
    }
  }

  const maskedBinPct = (100 * maskedBins) / totalBins;
  return {
    aliasDb: round(db(eWasmAlias / eRef)),
    aliasDiffDb: round(db(eDiffNonHarm / eRef)),
    refFloorDb: round(db(eRefNonHarm / eRef)),
    harmCplxMismatchDb: round(db(eHarmCplxErr / eRef)),
    harmMagMismatchDb: round(db(eHarmMagErr / eRef)),
    totalDiffDb: round(db((eHarmCplxErr + eDiffNonHarm) / eRef)),
    aliasBandDb: {
      dcTo20Hz: round(db(eAliasDcSub / eRef)),
      audio20To20kHz: round(db(eAliasAudio / eRef)),
      ultra20kTo24kHz: round(db(eAliasUltra / eRef)),
    },
    coverage: {
      halfMaskBins: HALF_MASK_BINS,
      harmonicLines,
      maskedBins,
      totalBins,
      maskedBinPct: round(maskedBinPct, 1),
      unmaskedBinPct: round(100 - maskedBinPct, 1),
      maskSaturated: maskedBinPct >= 50,
      ...collision,
    },
    topAliasHz: topAliasBin >= 0 ? round(topAliasBin * df, 1) : null,
    topAliasDb: topAliasBin >= 0 ? round(db(topAliasPow / eRef)) : null,
  };
}

function predictNearestFoldbackHz(f0, targetHz) {
  let bestHz = null;
  let bestDist = Infinity;
  let bestK = -1;
  for (let k = 2; k < 200; k++) {
    const raw = k * f0;
    if (raw <= NYQ) continue;
    const m = Math.round(raw / SR);
    const fold = Math.abs(raw - m * SR);
    const d = Math.abs(fold - targetHz);
    if (d < bestDist) {
      bestDist = d;
      bestHz = fold;
      bestK = k;
    }
    if (raw > SR * 3) break;
  }
  return { harmonic: bestK, predictedHz: bestHz !== null ? round(bestHz, 1) : null, errHz: round(bestDist, 1) };
}

function peakAbs(arr) {
  let p = 0;
  for (let i = 0; i < arr.length; i++) {
    const a = Math.abs(arr[i]);
    if (a > p) p = a;
  }
  return p;
}

function inspectStereoBuffer(interleaved, ceiling, expectMono) {
  assert.equal(interleaved.length % 2, 0, 'stereo buffer length must be even');
  let maxLRDiff = 0;
  let maxPostAbs = 0;
  for (let i = 0; i < interleaved.length; i += 2) {
    const l = interleaved[i];
    const r = interleaved[i + 1];
    assert.ok(Number.isFinite(l) && Number.isFinite(r), 'non-finite stereo sample');
    const al = Math.abs(l);
    const ar = Math.abs(r);
    if (al > maxPostAbs) maxPostAbs = al;
    if (ar > maxPostAbs) maxPostAbs = ar;
    assert.ok(al < ceiling && ar < ceiling, `limiter clamp detected: L=${l} R=${r} ceiling=${ceiling}`);
    const d = Math.abs(l - r);
    if (d > maxLRDiff) maxLRDiff = d;
  }
  if (expectMono) {
    assert.equal(maxLRDiff, 0, `expected exact L==R mono sum, got maxLRDiff=${maxLRDiff}`);
  }
  return { maxLRDiff, maxPostAbs };
}

function compareStereoParity(a, b, winStart, winLen, ceiling) {
  let maxPostDiffL = 0;
  let maxPostDiffR = 0;
  let maxPreDiffL = 0;
  let maxPreDiffR = 0;
  let preRefPow = 0;
  let preErrPow = 0;
  for (let i = 0; i < winLen; i++) {
    const idx = (winStart + i) * 2;
    const al = a[idx], ar = a[idx + 1];
    const bl = b[idx], br = b[idx + 1];
    maxPostDiffL = Math.max(maxPostDiffL, Math.abs(al - bl));
    maxPostDiffR = Math.max(maxPostDiffR, Math.abs(ar - br));
    const ual = unlimit(al, ceiling), uar = unlimit(ar, ceiling);
    const ubl = unlimit(bl, ceiling), ubr = unlimit(br, ceiling);
    maxPreDiffL = Math.max(maxPreDiffL, Math.abs(ual - ubl));
    maxPreDiffR = Math.max(maxPreDiffR, Math.abs(uar - ubr));
    preRefPow += ual * ual + uar * uar;
    preErrPow += (ual - ubl) * (ual - ubl) + (uar - ubr) * (uar - ubr);
  }
  return {
    maxPostLimDiffLsbL: round(maxPostDiffL * 32768, 2),
    maxPostLimDiffLsbR: round(maxPostDiffR * 32768, 2),
    maxPostLimDiffLsb: round(Math.max(maxPostDiffL, maxPostDiffR) * 32768, 2),
    maxPreLimDiff: round(Math.max(maxPreDiffL, maxPreDiffR), 6),
    preLimDiffDb: round(db(preErrPow / Math.max(1e-18, preRefPow))),
  };
}

function splitMatchedGainsDb(totalGainDb) {
  // HMP2 caps both channel gain and master gain at linear 2.0 (+6.02 dB).
  const maxStageDb = 6.0;
  const minStageDb = -48.0;
  assert.ok(totalGainDb <= maxStageDb * 2, `required total gain ${totalGainDb.toFixed(2)} dB exceeds HMP2 +12 dB headroom`);
  assert.ok(totalGainDb >= minStageDb * 2, `required total gain ${totalGainDb.toFixed(2)} dB below floor`);
  const channelGainDb = Math.max(minStageDb, Math.min(maxStageDb, totalGainDb));
  const masterGainDb = totalGainDb - channelGainDb;
  assert.ok(masterGainDb >= minStageDb && masterGainDb <= maxStageDb, `masterGainDb out of range: ${masterGainDb}`);
  return { channelGainDb: round(channelGainDb, 3), masterGainDb: round(masterGainDb, 3) };
}

function buildDawScript({ midi, voices, tempo, bars, channelGainDb, masterGainDb }) {
  const unisonPart = voices > 1
    ? `, unison: { voices: ${voices}, detuneCents: ${detuneCents}, spread: ${spread} }`
    : '';
  return `// @hemiola 2
const p = daw.project({ title: 'U20', tempo: ${tempo}, bars: ${bars}, master: { gainDb: ${masterGainDb}, ceilingDb: -0.18, bypassComp: true } });
p.channel('lead', { preset: 'va_pad', gainDb: ${channelGainDb}, pan: 0, brightness: 1.0, punch: 1.0, attack: 0, decay: 0, sustain: 1, release: 0.01${unisonPart} });
p.pattern('pat', { bars: ${bars} }).notes('lead', [{ beat: 0, dur: 4, midi: ${midi}, vel: 0.5 }]);
p.clip('pat', { bar: 0 });
`;
}

function readPackedProject(buf) {
  const flags = buf.readUInt16LE(6);
  const chCount = buf.readUInt16LE(20);
  const fxOff = 32 + chCount * 64;
  const evOff = fxOff + 64;
  const masterGain = buf.readFloatLE(fxOff + 48);
  const ceiling = buf.readFloatLE(fxOff + 60);
  assert.ok((flags & 2) !== 0, 'expected master compressor bypass flag (bit 1)');
  assert.ok(ceiling >= 0.5 && ceiling <= 0.98, `invalid packed ceiling: ${ceiling}`);
  const chs = [];
  for (let c = 0; c < chCount; c++) {
    const o = 32 + c * 64;
    chs.push({
      preset: buf.readUInt16LE(o),
      gain: buf.readFloatLE(o + 4),
      pan: buf.readFloatLE(o + 8),
      tune: buf.readFloatLE(o + 48),
      freq: 0,
    });
  }
  const evCount = buf.readUInt32LE(24);
  for (let e = 0; e < evCount; e++) {
    const o = evOff + e * 32;
    const ch = buf.readUInt16LE(o + 16);
    if (ch < chs.length) chs[ch].freq = buf.readFloatLE(o + 8);
  }
  return { flags, chCount, masterGain, ceiling, chs };
}

function renderWasmOnce(wasm, hmpBuf, frames) {
  const bp = wasm.blood_alloc(hmpBuf.length, 16);
  const op = wasm.blood_alloc(frames * 8, 16);
  assert.ok(bp && op, 'WASM allocation failed');
  try {
    new Uint8Array(wasm.memory.buffer, bp, hmpBuf.length).set(hmpBuf);
    const rc = wasm.render_project(bp, hmpBuf.length, op, frames * 2, SR, -1);
    assert.equal(rc, 0, `render_project failed: ${rc}`);
    return new Float32Array(wasm.memory.buffer, op, frames * 2).slice();
  } finally {
    try { wasm.blood_free(bp, hmpBuf.length); } catch {}
    try { wasm.blood_free(op, frames * 8); } catch {}
  }
}

function renderWasmTimed(wasm, hmpBuf, frames, reps, warmup) {
  const bp = wasm.blood_alloc(hmpBuf.length, 16);
  const op = wasm.blood_alloc(frames * 8, 16);
  assert.ok(bp && op, 'WASM allocation failed');
  let lastPcm = null;
  const walls = [];
  const cpuTotals = [];
  const cpuUsers = [];
  const cpuSyss = [];
  try {
    new Uint8Array(wasm.memory.buffer, bp, hmpBuf.length).set(hmpBuf);
    for (let i = 0; i < warmup; i++) {
      assert.equal(wasm.render_project(bp, hmpBuf.length, op, frames * 2, SR, -1), 0);
    }
    for (let i = 0; i < reps; i++) {
      const c0 = typeof process.cpuUsage === 'function' ? process.cpuUsage() : null;
      const t0 = performance.now();
      const rc = wasm.render_project(bp, hmpBuf.length, op, frames * 2, SR, -1);
      const t1 = performance.now();
      const c1 = c0 ? process.cpuUsage(c0) : null;
      assert.equal(rc, 0, `render_project failed: ${rc}`);
      walls.push(t1 - t0);
      if (c1) {
        cpuUsers.push(c1.user / 1000);
        cpuSyss.push(c1.system / 1000);
        cpuTotals.push((c1.user + c1.system) / 1000);
      }
      if (i === reps - 1) lastPcm = new Float32Array(wasm.memory.buffer, op, frames * 2).slice();
    }
  } finally {
    try { wasm.blood_free(bp, hmpBuf.length); } catch {}
    try { wasm.blood_free(op, frames * 8); } catch {}
  }
  const med = (arr) => {
    if (!arr.length) return null;
    const s = [...arr].sort((a, b) => a - b);
    return s[s.length >> 1];
  };
  return {
    pcm: lastPcm,
    wallMs: med(walls),
    cpuTotalMs: med(cpuTotals),
    cpuUserMs: med(cpuUsers),
    cpuSysMs: med(cpuSyss),
  };
}

// Fast built-in invariants guarding against silent false passes in the harness itself.
function runHarnessSelfChecks(win) {
  assert.throws(() => unlimit(0.98, 0.9795), /clamped/, 'unlimit must reject clamped peak');
  assert.throws(() => unlimit(-0.9795, 0.9795), /clamped/, 'unlimit must reject negative clamped peak');

  const n = win.length;
  const f0 = midiToHz(108);
  const clean = new Float64Array(n);
  const dirty = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const s = 0.2 * Math.sin((2 * Math.PI * f0 * i) / SR);
    clean[i] = s;
    dirty[i] = s + 0.02 * Math.sin((2 * Math.PI * 22884 * i) / SR);
  }
  const sp = decomposeSpectrum(dirty, clean, [f0], win);
  assert.ok(sp.aliasBandDb.ultra20kTo24kHz > -25, `expected 22.9 kHz tone in ultra band, got ${sp.aliasBandDb.ultra20kTo24kHz}`);
  assert.ok(sp.aliasDb > -25, `expected 22.9 kHz tone in full-band aliasDb, got ${sp.aliasDb}`);

  const stereoA = new Float32Array([0.1, 0.1, -0.2, -0.2]);
  const stereoB = new Float32Array([0.1, 0.1, -0.2, -0.25]);
  const par = compareStereoParity(stereoA, stereoB, 0, 2, 0.97);
  assert.ok(par.maxPostLimDiffLsbR > 1000 && par.maxPostLimDiffLsbL === 0, 'stereo parity must detect R-only fault');
  assert.throws(() => inspectStereoBuffer(stereoB, 0.97, true), /mono/, 'mono guard must reject L!=R');
}

function packDaw(script, jsFile, hmpFile, env) {
  fs.writeFileSync(jsFile, script);
  execFileSync(HEM_BIN, ['pack', jsFile, '-o', hmpFile, '--strict'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  const hmpBuf = fs.readFileSync(hmpFile);
  const frames = hmpBuf.readUInt32LE(12);
  const packed = readPackedProject(hmpBuf);
  return { hmpBuf, frames, packed };
}

function main() {
  if (jsonOut) {
    assert.ok(fs.statSync(path.dirname(path.resolve(jsonOut))).isDirectory(), `JSON output directory does not exist: ${jsonOut}`);
  }
  const tmpBase = process.env.TMPDIR || os.tmpdir();
  const tmp = fs.mkdtempSync(path.join(tmpBase, 'iv20-'));
  const env = { ...process.env, HEMIOLA_ROOT: ROOT, TMPDIR: tmp };
  const wasm = loadEngine(WASM_PATH);
  const win = makeBlackmanHarris(cfg.fftSize);
  const panCenterGain = Math.SQRT1_2; // engine/mix.blood mx_cos01(0.125) for pan=0.

  try {
    runHarnessSelfChecks(win);
    // Phase 1: Level-match each case via hem analyze LUFS on temporary PCM and re-pack HMP2 before timing.
    const prepared = [];
    for (const pitch of cfg.pitches) {
      for (const voices of VOICES_LIST) {
        const tag = `${pitch.name}_v${voices}`;
        const probeJs = path.join(tmp, `probe_${tag}.js`);
        const probeHmp = path.join(tmp, `probe_${tag}.hmp2`);
        const probeWav = path.join(tmp, `probe_${tag}.wav`);
        const initChDb = 0;
        const initMasterDb = -6;
        const probe = packDaw(
          buildDawScript({ midi: pitch.midi, voices, tempo: cfg.tempo, bars: cfg.bars, channelGainDb: initChDb, masterGainDb: initMasterDb }),
          probeJs,
          probeHmp,
          env
        );
        const probePcm = renderWasmOnce(wasm, probe.hmpBuf, probe.frames);
        writeWavStereoPcm16(probeWav, probePcm, SR);
        const probeStats = analyzeWavLufs(probeWav, env);

        let totalGainDb = initChDb + initMasterDb + (TARGET_LUFS - probeStats.lufs);
        let gains = splitMatchedGainsDb(totalGainDb);
        const jsFile = path.join(tmp, `u_${tag}.js`);
        const hmpFile = path.join(tmp, `u_${tag}.hmp2`);
        const matchWav = path.join(tmp, `match_${tag}.wav`);
        let matched = packDaw(
          buildDawScript({ midi: pitch.midi, voices, tempo: cfg.tempo, bars: cfg.bars, ...gains }),
          jsFile,
          hmpFile,
          env
        );
        let verifyPcm = renderWasmOnce(wasm, matched.hmpBuf, matched.frames);
        writeWavStereoPcm16(matchWav, verifyPcm, SR);
        let verifyStats = analyzeWavLufs(matchWav, env);

        for (let attempt = 0; attempt < 3 && Math.abs(verifyStats.lufs - TARGET_LUFS) >= 0.06; attempt++) {
          totalGainDb += TARGET_LUFS - verifyStats.lufs;
          gains = splitMatchedGainsDb(totalGainDb);
          matched = packDaw(
            buildDawScript({ midi: pitch.midi, voices, tempo: cfg.tempo, bars: cfg.bars, ...gains }),
            jsFile,
            hmpFile,
            env
          );
          verifyPcm = renderWasmOnce(wasm, matched.hmpBuf, matched.frames);
          writeWavStereoPcm16(matchWav, verifyPcm, SR);
          verifyStats = analyzeWavLufs(matchWav, env);
        }

        const lufsErrLu = verifyStats.lufs - TARGET_LUFS;
        assert.ok(Math.abs(lufsErrLu) < LUFS_TOL_LU, `${tag} LUFS match failed: ${verifyStats.lufs} vs ${TARGET_LUFS} (${lufsErrLu.toFixed(2)} LU)`);
        assert.equal(matched.packed.chCount, voices, `expected ${voices} packed channels`);
        assert.ok(cfg.winStart + cfg.fftSize <= matched.frames - 512, 'window overlaps end fade');
        inspectStereoBuffer(verifyPcm, matched.packed.ceiling, true);

        prepared.push({
          pitch,
          voices,
          tag,
          jsFile,
          hmpBuf: matched.hmpBuf,
          frames: matched.frames,
          audioSec: matched.frames / SR,
          packed: matched.packed,
          levelMatch: {
            targetLufs: TARGET_LUFS,
            probeLufs: probeStats.lufs,
            matchedLufs: verifyStats.lufs,
            lufsErrLu: round(lufsErrLu, 2),
            matchedRmsDb: verifyStats.rmsDb,
            matchedPeakDb: verifyStats.peakDb,
            matchedTruePeakDb: verifyStats.truePeakDb,
            channelGainDb: gains.channelGainDb,
            masterGainDb: gains.masterGainDb,
          },
        });
      }
    }

    const levels = prepared.map(c => c.levelMatch.matchedLufs);
    const spreadLu = round(Math.max(...levels) - Math.min(...levels));
    assert.ok(spreadLu + 0.01 < 0.3, `pairwise spread ${spreadLu} LU exceeds budget`);
    // Phase 2: Pure timed WASM renders (no spectral analysis, no reference synthesis, no disk I/O).
    const timingRows = [];
    const pcms = [];
    for (const c of prepared) {
      const tr = renderWasmTimed(wasm, c.hmpBuf, c.frames, cfg.reps, cfg.warmup);
      const cpuBasis = tr.cpuTotalMs !== null ? tr.cpuTotalMs : tr.wallMs;
      timingRows.push({
        pitch: c.pitch.name,
        midi: c.pitch.midi,
        voices: c.voices,
        frames: c.frames,
        audioSec: c.audioSec,
        levelMatch: c.levelMatch,
        wallMs: round(tr.wallMs),
        cpuTotalMs: round(tr.cpuTotalMs),
        cpuUserMs: round(tr.cpuUserMs),
        cpuSysMs: round(tr.cpuSysMs),
        msPerAudioSec: round(cpuBasis / c.audioSec),
        msPerVoiceSec: round(cpuBasis / c.audioSec / c.voices),
      });
      pcms.push(tr.pcm);
    }

    // Phase 3: Separate spectral diagnostic & parity checks on the level-matched renders.
    let firSelfCheck = null;
    let nativeParity = null;
    const spectralRows = [];
    for (let idx = 0; idx < prepared.length; idx++) {
      const c = prepared[idx];
      const pcm = pcms[idx];
      const { maxLRDiff, maxPostAbs } = inspectStereoBuffer(pcm, c.packed.ceiling, true);

      const wasmL = new Float64Array(cfg.fftSize);
      for (let i = 0; i < cfg.fftSize; i++) {
        wasmL[i] = unlimit(pcm[(cfg.winStart + i) * 2], c.packed.ceiling);
      }

      const voiceFreqs = [];
      const refL = new Float64Array(cfg.fftSize);
      for (const ch of c.packed.chs) {
        assert.equal(ch.preset, 7, 'expected va_pad preset 7');
        const f = ch.freq * Math.pow(2, ch.tune / 12);
        voiceFreqs.push(f);
        const scale = ch.gain * panCenterGain * c.packed.masterGain;
        const vSig = renderOversampledRefVoice(f, cfg.winStart, cfg.fftSize, cfg.preRoll, scale);
        for (let i = 0; i < cfg.fftSize; i++) refL[i] += vSig[i];
      }

      if (c.pitch.midi === 96 && c.voices === 1) {
        const ch = c.packed.chs[0];
        const f = voiceFreqs[0];
        const scale = ch.gain * panCenterGain * c.packed.masterGain;
        const exactBl = renderExactBlRefVoice(f, cfg.winStart, cfg.fftSize, cfg.preRoll, scale);
        const cmp = decomposeSpectrum(refL, exactBl, voiceFreqs, win);
        firSelfCheck = { pitch: c.pitch.name, freqHz: round(f, 2), osFactor: OS, firTaps: DECIM_FIR.length, zeroPhase: true, ...cmp };

        const wavFile = path.join(tmp, 'native_c7_v1.wav');
        execFileSync(HEM_BIN, ['render', c.jsFile, '-o', wavFile, '--strict', '--quiet'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
        const native = readWavPcm16(wavFile);
        assert.equal(native.channels, 2, 'expected stereo native WAV');
        const stPar = compareStereoParity(pcm, native.samples, cfg.winStart, cfg.fftSize, c.packed.ceiling);
        const natL = new Float64Array(cfg.fftSize);
        for (let i = 0; i < cfg.fftSize; i++) natL[i] = unlimit(native.samples[(cfg.winStart + i) * 2], c.packed.ceiling);
        const np = decomposeSpectrum(wasmL, natL, voiceFreqs, win);
        nativeParity = { pitch: c.pitch.name, voices: c.voices, ...stPar, totalDiffDb: np.totalDiffDb };
      }

      const spec = decomposeSpectrum(wasmL, refL, voiceFreqs, win);
      const foldCheck = c.voices === 1 && spec.topAliasHz !== null && spec.aliasDb > spec.refFloorDb + 6
        ? predictNearestFoldbackHz(voiceFreqs[0], spec.topAliasHz)
        : null;

      spectralRows.push({
        pitch: c.pitch.name,
        midi: c.pitch.midi,
        freqHz: round(midiToHz(c.pitch.midi), 2),
        voices: c.voices,
        detuneCents,
        spread,
        maxLRDiff: round(maxLRDiff, 7),
        maxPostPeak: round(maxPostAbs, 4),
        ceiling: round(c.packed.ceiling, 4),
        peakDbPreLim: round(db(Math.pow(peakAbs(wasmL), 2))),
        ...spec,
        foldCheck,
      });
    }

    const report = {
      issue: 20,
      mode: cfg.mode,
      sampleRate: SR,
      osFactor: OS,
      svfSteadyFcHz: SVF_FC,
      svfQ: SVF_Q,
      detuneCents,
      spread,
      fftSize: cfg.fftSize,
      winStart: cfg.winStart,
      analysisBandHz: [ANALYSIS_MIN_HZ, ANALYSIS_MAX_HZ],
      targetLufs: TARGET_LUFS,
      lufsToleranceLu: LUFS_TOL_LU,
      spreadLu,
      firSelfCheck,
      nativeParity,
      timing: timingRows,
      spectral: spectralRows,
    };

    console.log(`Issue #20 detuned saw unison foldback (${cfg.mode}, SR=${SR}, OS=${OS}x, detune=${detuneCents}c, spread=${spread}, fft=${cfg.fftSize}, winStart=${cfg.winStart})`);
    console.log(`Band: [${ANALYSIS_MIN_HZ}, ${ANALYSIS_MAX_HZ}] Hz (full band, includes DC and 20-24 kHz); mask: ±${HALF_MASK_BINS} bins; level target: ${TARGET_LUFS} LUFS (±${LUFS_TOL_LU} LU via hem analyze)`);
    console.log('\n[Timed renders — isolated from spectral diagnostics]');
    console.log('pitch  v  lufs(err)     chGain  mGain  wallMs  cpuMs  ms/v·s');
    for (const r of timingRows) {
      const l = r.levelMatch;
      console.log(
        `${r.pitch.padEnd(5)} ${String(r.voices).padStart(2)} ` +
        `${`${l.matchedLufs}(${l.lufsErrLu >= 0 ? '+' : ''}${l.lufsErrLu})`.padEnd(13)} ` +
        `${String(l.channelGainDb).padStart(6)} ` +
        `${String(l.masterGainDb).padStart(6)} ` +
        `${String(r.wallMs).padStart(7)} ` +
        `${String(r.cpuTotalMs ?? 'n/a').padStart(6)} ` +
        `${String(r.msPerVoiceSec).padStart(7)}`
      );
    }

    console.log('\n[Spectral diagnostic — separate from timing]');
    if (firSelfCheck) {
      console.log(`Ref self-check (${firSelfCheck.pitch} v1 8x PolyBLEP vs exact BL saw): refFloor=${firSelfCheck.refFloorDb} dB, aliasDiff=${firSelfCheck.aliasDiffDb} dB, harmMag=${firSelfCheck.harmMagMismatchDb} dB, harmCplx=${firSelfCheck.harmCplxMismatchDb} dB`);
    }
    if (nativeParity) {
      console.log(`Native hem parity (${nativeParity.pitch} v${nativeParity.voices}, L/R): maxPostLimDiff=${nativeParity.maxPostLimDiffLsb} LSB (L:${nativeParity.maxPostLimDiffLsbL} R:${nativeParity.maxPostLimDiffLsbR}), preLimDiff=${nativeParity.preLimDiffDb} dB, totalDiff=${nativeParity.totalDiffDb} dB`);
    }
    console.log('pitch  v  aliasDb  aDiffDb  ultraDb  harmMag  harmCplx  refFlr   mask%  foldMsk%  topAliasHz(pred)');
    for (const r of spectralRows) {
      const cov = r.coverage;
      const maskTag = `${cov.maskedBinPct}${cov.maskSaturated || cov.foldedInMaskPct >= 50 ? '!' : ''}`;
      const top = r.topAliasHz !== null
        ? `${String(r.topAliasHz).padStart(7)}${r.foldCheck ? `(k${r.foldCheck.harmonic}:${r.foldCheck.predictedHz} e=${r.foldCheck.errHz})` : ''}`
        : '   n/a';
      console.log(
        `${r.pitch.padEnd(5)} ${String(r.voices).padStart(2)} ` +
        `${String(r.aliasDb).padStart(8)} ` +
        `${String(r.aliasDiffDb).padStart(8)} ` +
        `${String(r.aliasBandDb.ultra20kTo24kHz).padStart(8)} ` +
        `${String(r.harmMagMismatchDb).padStart(8)} ` +
        `${String(r.harmCplxMismatchDb).padStart(9)} ` +
        `${String(r.refFloorDb).padStart(7)} ` +
        `${maskTag.padStart(7)} ` +
        `${String(cov.foldedInMaskPct).padStart(9)} ` +
        `  ${top}`
      );
    }
    if (spectralRows.some((r) => r.coverage.maskSaturated || r.coverage.foldedInMaskPct >= 50)) {
      console.log('Note: "!" indicates >=50% bins masked or >=50% folded harmonics colliding with mask; low aliasDb does NOT imply low aliasing (inspect harmMag/harmCplx too).');
    }

    // Assertions covering ref floor, parity, LUFS matching, spectral metrics, foldback prediction and v=1,3,5,9.
    assert.ok(firSelfCheck.refFloorDb < -70, `8x reference floor too high: ${firSelfCheck.refFloorDb} dB`);
    assert.ok(firSelfCheck.aliasDiffDb < -70, `8x reference aliasDiff too high: ${firSelfCheck.aliasDiffDb} dB`);
    assert.ok(firSelfCheck.harmMagMismatchDb < -60, `8x reference harmMag mismatch too high: ${firSelfCheck.harmMagMismatchDb} dB`);
    assert.ok(firSelfCheck.harmCplxMismatchDb < -60, `8x reference harmCplx mismatch too high: ${firSelfCheck.harmCplxMismatchDb} dB`);
    assert.ok(nativeParity.maxPostLimDiffLsb <= 4, `WASM/native post-limiter mismatch: ${nativeParity.maxPostLimDiffLsb} LSB`);
    assert.ok(nativeParity.preLimDiffDb < -60, `WASM/native pre-limiter mismatch: ${nativeParity.preLimDiffDb} dB`);

    const df = SR / cfg.fftSize;
    for (const r of spectralRows) {
      assert.equal(r.maxLRDiff, 0, `${r.pitch} v${r.voices}: expected L==R`);
      assert.ok(r.maxPostPeak < r.ceiling, `${r.pitch} v${r.voices}: hit limiter ceiling`);
      for (const k of ['aliasDb', 'aliasDiffDb', 'refFloorDb', 'harmMagMismatchDb', 'harmCplxMismatchDb', 'totalDiffDb']) {
        assert.ok(Number.isFinite(r[k]), `${r.pitch} v${r.voices}: non-finite ${k}`);
      }
      assert.ok(Math.abs(r.coverage.maskedBinPct + r.coverage.unmaskedBinPct - 100) < 0.2, 'coverage pct must sum to 100');
      assert.ok(r.harmMagMismatchDb < -20, `${r.pitch} v${r.voices}: harmMagMismatchDb too high (${r.harmMagMismatchDb} dB)`);
      assert.ok(r.harmCplxMismatchDb < -20, `${r.pitch} v${r.voices}: harmCplxMismatchDb too high (${r.harmCplxMismatchDb} dB)`);
      assert.ok(r.aliasDiffDb < -35, `${r.pitch} v${r.voices}: aliasDiffDb too high (${r.aliasDiffDb} dB)`);
      if (r.voices === 1 && r.aliasDb > r.refFloorDb + 12) {
        assert.ok(r.foldCheck && r.foldCheck.errHz <= df * 1.5, `${r.pitch} v1 foldback peak mismatch: ${JSON.stringify(r.foldCheck)}`);
      }
    }

    const c8v1 = spectralRows.find((r) => r.midi === 108 && r.voices === 1);
    const c5v1 = spectralRows.find((r) => r.midi === 72 && r.voices === 1);
    if (c8v1 && c5v1) {
      assert.ok(c8v1.aliasDb > c5v1.aliasDb, `expected higher aliasDb at C8 (${c8v1.aliasDb}) than C5 (${c5v1.aliasDb})`);
      assert.ok(c8v1.aliasDiffDb > c5v1.aliasDiffDb, `expected higher aliasDiffDb at C8 (${c8v1.aliasDiffDb}) than C5 (${c5v1.aliasDiffDb})`);
    }
    if (jsonOut) writeJsonAtomic(jsonOut, report);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

main();
