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
const OS = 8;
const SR_OS = SR * OS;
const ANALYSIS_MIN_HZ = 20;
const ANALYSIS_MAX_HZ = 20000;
const TARGET_RMS_DB = -24;
const VOICES_LIST = [1, 3, 5, 9];

const args = process.argv.slice(2);
const flagVal = (name, def) => {
  const i = args.indexOf(name);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : def;
};
const isFull = args.includes('--full');
const detuneCents = Number(flagVal('--detune', '15'));
const spread = Number(flagVal('--spread', '0'));
const jsonOut = flagVal('--json', null);

assert.ok(Number.isFinite(detuneCents) && detuneCents >= 0 && detuneCents <= 100, 'invalid --detune');
assert.ok(Number.isFinite(spread) && spread >= 0 && spread <= 1, 'invalid --spread');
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
const unlimit = (y) => y / (1 - 0.35 * Math.abs(y));
const midiToHz = (m) => 440 * Math.pow(2, (m - 69) / 12);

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

// Modified Bessel I0 for Kaiser window design.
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

// Odd-length Kaiser-windowed sinc lowpass FIR for OS decimation (SR_OS -> SR).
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
const DECIM_HALF = (DECIM_FIR.length - 1) / 2; // 256 at 384 kHz = 32 samples at 48 kHz.
const DECIM_DELAY_48K = DECIM_HALF / OS;

// Settled va_pad CytomicSvf: fc = 420 + 1.0 * 3200 = 3620 Hz, Q = 0.8 (brightness = 1.0).
const SVF_FC = 3620;
const SVF_Q = 0.8;
const SVF_G = Math.tan((Math.PI * SVF_FC) / SR);
const SVF_K = 1 / SVF_Q;
const SVF_A1 = 1 / (1 + SVF_G * (SVF_G + SVF_K));
const SVF_A2 = SVF_G * SVF_A1;
const SVF_A3 = SVF_G * SVF_A2;

function applyVaPadPost(saw48, subPhase0, freqHz, outStart, outLen, preRoll, gainScale) {
  const out = new Float64Array(outLen);
  let ic1 = 0;
  let ic2 = 0;
  const subDt = freqHz * 0.5 / SR;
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

// Reference A: 8x oversampled (384 kHz) PolyBLEP saw decimated to 48 kHz + identical sub & SVF.
function renderOversampledRefVoice(freqHz, winStart, winLen, preRoll, gainScale) {
  const n0 = winStart - preRoll;
  const total48 = preRoll + winLen;
  const saw48 = new Float64Array(total48);
  const dtOs = freqHz / SR_OS;
  const firLen = DECIM_FIR.length;
  for (let n = 0; n < total48; n++) {
    // Center FIR tap around frame (n0 + n) in 384 kHz coordinates.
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
  return applyVaPadPost(saw48, subPhase0 < 0 ? subPhase0 + 1 : subPhase0, freqHz, winStart, winLen, preRoll, gainScale);
}

// Reference B (self-check): exact band-limited Fourier saw (k * f < SR/2) + identical sub & SVF.
function renderExactBlRefVoice(freqHz, winStart, winLen, preRoll, gainScale) {
  const n0 = winStart - preRoll;
  const total48 = preRoll + winLen;
  const saw48 = new Float64Array(total48);
  const maxK = Math.floor((SR * 0.5 - 1e-6) / freqHz);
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
  return applyVaPadPost(saw48, subPhase0 < 0 ? subPhase0 + 1 : subPhase0, freqHz, winStart, winLen, preRoll, gainScale);
}

// --- Windowed radix-2 FFT & spectral decomposition ---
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

function buildHarmonicMask(voiceFreqs, fftSize, halfBins = 5) {
  const halfN = fftSize >> 1;
  const mask = new Uint8Array(halfN + 1);
  const df = SR / fftSize;
  const mark = (hz) => {
    if (hz >= SR * 0.5) return;
    const c = Math.round(hz / df);
    const lo = Math.max(0, c - halfBins);
    const hi = Math.min(halfN, c + halfBins);
    for (let b = lo; b <= hi; b++) mask[b] = 1;
  };
  for (const f of voiceFreqs) {
    mark(f * 0.5); // va_pad sub-octave sine
    for (let k = 1; k * f < SR * 0.5; k++) mark(k * f);
  }
  return mask;
}

function decomposeSpectrum(wasmSig, refSig, voiceFreqs, win) {
  const n = win.length;
  const df = SR / n;
  const bMin = Math.max(1, Math.ceil(ANALYSIS_MIN_HZ / df));
  const bMax = Math.min((n >> 1) - 1, Math.floor(ANALYSIS_MAX_HZ / df));
  const mask = buildHarmonicMask(voiceFreqs, n, 5);
  const ws = windowedSpectrum(wasmSig, win);
  const rs = windowedSpectrum(refSig, win);

  let eRef = 0;
  let eRefNonHarm = 0;
  let eWasmAlias = 0;
  let eDiffNonHarm = 0;
  let eHarmCplxErr = 0;
  let eHarmMagErr = 0;
  let maskedBins = 0;
  let totalBins = 0;
  let topAliasPow = 0;
  let topAliasBin = -1;

  for (let b = bMin; b <= bMax; b++) {
    totalBins++;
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
      if (pWasm > topAliasPow) {
        topAliasPow = pWasm;
        topAliasBin = b;
      }
    }
  }

  return {
    aliasDb: round(db(eWasmAlias / eRef)),
    aliasDiffDb: round(db(eDiffNonHarm / eRef)),
    refFloorDb: round(db(eRefNonHarm / eRef)),
    harmCplxMismatchDb: round(db(eHarmCplxErr / eRef)),
    harmMagMismatchDb: round(db(eHarmMagErr / eRef)),
    totalDiffDb: round(db((eHarmCplxErr + eDiffNonHarm) / eRef)),
    maskedBinPct: round((100 * maskedBins) / totalBins, 1),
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
    if (raw <= SR * 0.5) continue;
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

function rmsLinear(arr) {
  let sumSq = 0;
  for (let i = 0; i < arr.length; i++) sumSq += arr[i] * arr[i];
  return Math.sqrt(sumSq / Math.max(1, arr.length));
}

function peakLinear(arr) {
  let p = 0;
  for (let i = 0; i < arr.length; i++) {
    const a = Math.abs(arr[i]);
    if (a > p) p = a;
  }
  return p;
}

function buildDawScript({ midi, voices, tempo, bars }) {
  const unisonPart = voices > 1
    ? `, unison: { voices: ${voices}, detuneCents: ${detuneCents}, spread: ${spread} }`
    : '';
  return `// @hemiola 2
const p = daw.project({ title: 'U20', tempo: ${tempo}, bars: ${bars}, master: { gainDb: -12, ceilingDb: -0.18, bypassComp: true } });
p.channel('lead', { preset: 'va_pad', gainDb: -6, pan: 0, brightness: 1.0, punch: 1.0, attack: 0, decay: 0, sustain: 1, release: 0.01${unisonPart} });
p.pattern('pat', { bars: ${bars} }).notes('lead', [{ beat: 0, dur: 4, midi: ${midi}, vel: 0.5 }]);
p.clip('pat', { bar: 0 });
`;
}

function readPackedChannels(buf) {
  const chCount = buf.readUInt16LE(20);
  const fxOff = 32 + chCount * 64;
  const evOff = fxOff + 64;
  const masterGain = buf.readFloatLE(fxOff + 48);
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
  return { chCount, masterGain, chs };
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
    wasm.blood_free(bp, hmpBuf.length);
    wasm.blood_free(op, frames * 8);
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

function main() {
  const tmpBase = process.env.TMPDIR || os.tmpdir();
  const tmp = fs.mkdtempSync(path.join(tmpBase, 'iv20-'));
  const env = { ...process.env, HEMIOLA_ROOT: ROOT, TMPDIR: tmp };
  const wasm = loadEngine(WASM_PATH);
  const win = makeBlackmanHarris(cfg.fftSize);
  const panCenterGain = Math.SQRT1_2; // engine/mix.blood mx_cos01(0.125) for pan=0.

  try {
    const rows = [];
    let firSelfCheck = null;
    let nativeParity = null;

    for (const pitch of cfg.pitches) {
      for (const voices of VOICES_LIST) {
        const jsFile = path.join(tmp, `u_${pitch.name}_v${voices}.js`);
        const hmpFile = path.join(tmp, `u_${pitch.name}_v${voices}.hmp2`);
        const script = buildDawScript({ midi: pitch.midi, voices, tempo: cfg.tempo, bars: cfg.bars });
        fs.writeFileSync(jsFile, script);
        execFileSync(HEM_BIN, ['pack', jsFile, '-o', hmpFile, '--strict'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
        const hmpBuf = fs.readFileSync(hmpFile);
        const frames = hmpBuf.readUInt32LE(12);
        const audioSec = frames / SR;
        const packed = readPackedChannels(hmpBuf);
        assert.equal(packed.chCount, voices, `expected ${voices} packed channels`);
        assert.ok(cfg.winStart + cfg.fftSize <= frames - 512, 'window overlaps end fade');

        // 1. Render real engine/engine.wasm output.
        const tr = renderWasmTimed(wasm, hmpBuf, frames, cfg.reps, cfg.warmup);
        let maxLRDiff = 0;
        const wasmL = new Float64Array(cfg.fftSize);
        for (let i = 0; i < frames; i++) {
          const l = tr.pcm[i * 2];
          const r = tr.pcm[i * 2 + 1];
          assert.ok(Number.isFinite(l) && Number.isFinite(r), 'non-finite WASM output');
          const d = Math.abs(l - r);
          if (d > maxLRDiff) maxLRDiff = d;
        }
        for (let i = 0; i < cfg.fftSize; i++) {
          wasmL[i] = unlimit(tr.pcm[(cfg.winStart + i) * 2]);
        }

        // 2. Build matched 8x oversampled reference (with exact packed tune/gain/pan).
        const voiceFreqs = [];
        const refL = new Float64Array(cfg.fftSize);
        for (const ch of packed.chs) {
          assert.equal(ch.preset, 7, 'expected va_pad preset 7');
          const f = ch.freq * Math.pow(2, ch.tune / 12);
          voiceFreqs.push(f);
          const pNorm = (Math.max(-1, Math.min(1, ch.pan)) + 1) * 0.125;
          const panL = spread === 0 ? panCenterGain : Math.cos(2 * Math.PI * pNorm);
          const scale = ch.gain * panL * packed.masterGain;
          const vSig = renderOversampledRefVoice(f, cfg.winStart, cfg.fftSize, cfg.preRoll, scale);
          for (let i = 0; i < cfg.fftSize; i++) refL[i] += vSig[i];
        }

        // Sanity-check FIR / 8x PolyBLEP reference floor against exact additive band-limited saw on C7 v1.
        if (pitch.midi === 96 && voices === 1) {
          const ch = packed.chs[0];
          const f = voiceFreqs[0];
          const scale = ch.gain * panCenterGain * packed.masterGain;
          const exactBl = renderExactBlRefVoice(f, cfg.winStart, cfg.fftSize, cfg.preRoll, scale);
          const cmp = decomposeSpectrum(refL, exactBl, voiceFreqs, win);
          firSelfCheck = { pitch: pitch.name, freqHz: round(f, 2), osFactor: OS, firTaps: DECIM_FIR.length, decimDelay48k: DECIM_DELAY_48K, ...cmp };

          // Native hem render parity check (PCM16 stereo WAV vs WASM f32).
          const wavFile = path.join(tmp, 'native_c7_v1.wav');
          execFileSync(HEM_BIN, ['render', jsFile, '-o', wavFile, '--strict', '--quiet'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
          const native = readWavPcm16(wavFile);
          const natL = new Float64Array(cfg.fftSize);
          for (let i = 0; i < cfg.fftSize; i++) natL[i] = unlimit(native.samples[(cfg.winStart + i) * 2]);
          const np = decomposeSpectrum(wasmL, natL, voiceFreqs, win);
          let maxDiff = 0;
          for (let i = 0; i < cfg.fftSize; i++) maxDiff = Math.max(maxDiff, Math.abs(wasmL[i] - natL[i]));
          nativeParity = { pitch: pitch.name, voices, maxPreLimDiffLsb: Math.round(maxDiff * 32768), totalDiffDb: np.totalDiffDb };
        }

        // 3. Decompose harmonic mismatch vs non-harmonic alias energy.
        const spec = decomposeSpectrum(wasmL, refL, voiceFreqs, win);
        const foldCheck = voices === 1 && spec.topAliasHz !== null && spec.aliasDb > spec.refFloorDb + 6
          ? predictNearestFoldbackHz(voiceFreqs[0], spec.topAliasHz)
          : null;

        // 4. Matched-loudness RMS accounting (pre-limiter steady-state window).
        const preMatchRms = rmsLinear(wasmL);
        const preMatchRmsDb = db(preMatchRms * preMatchRms);
        const trimDb = TARGET_RMS_DB - preMatchRmsDb;
        const trimLin = Math.pow(10, trimDb / 20);
        const matchedRmsDb = db(Math.pow(preMatchRms * trimLin, 2));
        const peakDb = db(Math.pow(peakLinear(wasmL), 2));
        assert.ok(Math.abs(matchedRmsDb - TARGET_RMS_DB) < 0.01, 'RMS match mismatch');
        assert.ok(peakLinear(wasmL) < 0.5, 'unexpected high peak near limiter/clip');

        const cpuBasis = tr.cpuTotalMs !== null ? tr.cpuTotalMs : tr.wallMs;
        rows.push({
          pitch: pitch.name,
          midi: pitch.midi,
          freqHz: round(midiToHz(pitch.midi), 2),
          voices,
          detuneCents,
          spread,
          frames,
          audioSec,
          maxLRDiff: spread === 0 ? round(maxLRDiff, 7) : null,
          ...spec,
          foldCheck,
          preMatchRmsDb: round(preMatchRmsDb),
          matchedRmsDb: round(matchedRmsDb),
          trimDb: round(trimDb),
          peakDb: round(peakDb),
          wallMs: round(tr.wallMs),
          cpuTotalMs: round(tr.cpuTotalMs),
          cpuUserMs: round(tr.cpuUserMs),
          cpuSysMs: round(tr.cpuSysMs),
          msPerAudioSec: round(cpuBasis / audioSec),
          msPerVoiceSec: round(cpuBasis / audioSec / voices),
        });
      }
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
      targetRmsDb: TARGET_RMS_DB,
      firSelfCheck,
      nativeParity,
      rows,
    };

    if (jsonOut) {
      fs.writeFileSync(jsonOut, JSON.stringify(report, null, 2) + '\n');
    }

    console.log(`Issue #20 detuned saw unison foldback (${cfg.mode}, SR=${SR}, OS=${OS}x, detune=${detuneCents}c, spread=${spread}, fft=${cfg.fftSize}, winStart=${cfg.winStart})`);
    if (firSelfCheck) {
      console.log(`Ref self-check (${firSelfCheck.pitch} v1 8x PolyBLEP vs exact BL saw): aliasFloor=${firSelfCheck.refFloorDb} dB, nonHarmDiff=${firSelfCheck.aliasDiffDb} dB, harmMagMismatch=${firSelfCheck.harmMagMismatchDb} dB`);
    }
    if (nativeParity) {
      console.log(`Native hem parity (${nativeParity.pitch} v${nativeParity.voices}): maxPreLimDiff=${nativeParity.maxPreLimDiffLsb} LSB, totalDiff=${nativeParity.totalDiffDb} dB`);
    }
    console.log('pitch  v  aliasDb  harmMagDb  harmCplxDb  refFlrDb  mask%  topAliasHz(pred)       rmsDb  trimDb  wallMs  cpuMs  ms/v·s');
    for (const r of rows) {
      const top = r.topAliasHz !== null
        ? `${String(r.topAliasHz).padStart(7)}${r.foldCheck ? `(k${r.foldCheck.harmonic}:${r.foldCheck.predictedHz})` : ''}`
        : '   n/a';
      console.log(
        `${r.pitch.padEnd(5)} ${String(r.voices).padStart(2)} ` +
        `${String(r.aliasDb).padStart(8)} ` +
        `${String(r.harmMagMismatchDb).padStart(10)} ` +
        `${String(r.harmCplxMismatchDb).padStart(11)} ` +
        `${String(r.refFloorDb).padStart(9)} ` +
        `${String(r.maskedBinPct).padStart(6)} ` +
        `${top.padEnd(22)} ` +
        `${String(r.preMatchRmsDb).padStart(6)} ` +
        `${String(r.trimDb).padStart(7)} ` +
        `${String(r.wallMs).padStart(7)} ` +
        `${String(r.cpuTotalMs ?? 'n/a').padStart(6)} ` +
        `${String(r.msPerVoiceSec).padStart(7)}`
      );
    }

    // Minimal correctness assertions (smoke invariants; no arbitrary timing thresholds).
    assert.ok(firSelfCheck.refFloorDb < -70, `8x reference floor too high: ${firSelfCheck.refFloorDb} dB`);
    assert.ok(nativeParity.maxPreLimDiffLsb <= 4, `WASM/native mismatch: ${nativeParity.maxPreLimDiffLsb} LSB`);
    if (spread === 0) {
      assert.ok(rows.every((r) => r.maxLRDiff === 0), 'expected exact L==R mono sum for spread=0');
    }
    const c8v1 = rows.find((r) => r.midi === 108 && r.voices === 1);
    const c5v1 = rows.find((r) => r.midi === 72 && r.voices === 1);
    if (c8v1 && c5v1) {
      assert.ok(c8v1.aliasDb > c5v1.aliasDb, `expected higher alias energy at C8 (${c8v1.aliasDb}) than C5 (${c5v1.aliasDb})`);
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

main();
