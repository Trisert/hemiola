// Reproducible evaluation harness for issue #10.
// Compares shorter bass windows and predictive matching separately against real scripts/analyze-partials.mjs.
// Also validates generated HSP1 files through the real HEM_BIN release binary when available.
import { spawnSync } from 'node:child_process';
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzePcm, parseHsp, renderHsp48k, validateHsp } from './analyze-exp.mjs';
import { buildFixtures, HOP, SR, writeWavStereo16 } from './fixtures.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '../..');
const REAL_ANALYZER = join(REPO, 'scripts/analyze-partials.mjs');
const HEM_BIN = process.env.HEM_BIN || join(REPO, 'rust/target/release/hem');

const VARIANTS = [
  { id: 'base', group: 'control', lowN: 4096, lowWidth: 2400, mode: 'baseline', label: '100 ms / baseline' },
  // Sweep A: shorter bass windows only (baseline matching)
  { id: 'win-1600', group: 'window', lowN: 4096, lowWidth: 1600, mode: 'baseline', label: '66.7 ms (1600/4096) / baseline' },
  { id: 'win-1200', group: 'window', lowN: 4096, lowWidth: 1200, mode: 'baseline', label: '50.0 ms (1200/4096) / baseline' },
  { id: 'win-960', group: 'window', lowN: 4096, lowWidth: 960, mode: 'baseline', label: '40.0 ms (960/4096) / baseline' },
  { id: 'win-720', group: 'window', lowN: 4096, lowWidth: 720, mode: 'baseline', label: '30.0 ms (720/4096) / baseline' },
  { id: 'win-1200-n2048', group: 'window', lowN: 2048, lowWidth: 1200, mode: 'baseline', label: '50.0 ms (1200/2048) / baseline' },
  // Sweep B: predictive matching only (baseline 100 ms bass window)
  { id: 'pred-vel', group: 'predictive', lowN: 4096, lowWidth: 2400, mode: 'pred-vel', label: '100 ms / damped vel' },
  { id: 'pred-vel-ema', group: 'predictive', lowN: 4096, lowWidth: 2400, mode: 'pred-vel-ema', label: '100 ms / EMA vel' },
  { id: 'pred-vel-inst', group: 'predictive', lowN: 4096, lowWidth: 2400, mode: 'pred-vel-inst', label: '100 ms / vel + inst slope' },
  // Informational combined (kept separate from single-variable claims)
  { id: 'win-1200+pred-vel', group: 'combined', lowN: 4096, lowWidth: 1200, mode: 'pred-vel', label: '50.0 ms / damped vel' },
  { id: 'win-960+pred-vel', group: 'combined', lowN: 4096, lowWidth: 960, mode: 'pred-vel', label: '40.0 ms / damped vel' },
  { id: 'win-1200+pred-vel-inst', group: 'combined', lowN: 4096, lowWidth: 1200, mode: 'pred-vel-inst', label: '50.0 ms / vel + inst slope' },
  // Sweep C: adaptive monocomponent glide window + glide-only predictive matching
  { id: 'adapt-960', group: 'adaptive', lowN: 4096, lowWidth: 2400, lowShortWidth: 960, adaptive: 'glide-win', mode: 'baseline', label: '100/40 ms adaptive / baseline' },
  { id: 'adapt-720', group: 'adaptive', lowN: 4096, lowWidth: 2400, lowShortWidth: 720, adaptive: 'glide-win', mode: 'baseline', label: '100/30 ms adaptive / baseline' },
  { id: 'adapt-720+pred', group: 'adaptive', lowN: 4096, lowWidth: 2400, lowShortWidth: 720, adaptive: 'glide-win+pred', mode: 'baseline', label: '100/30 ms adaptive / glide vel' },
  { id: 'adapt-720+match', group: 'adaptive', lowN: 4096, lowWidth: 2400, lowShortWidth: 720, adaptive: 'glide-win+match', mode: 'baseline', label: '100/30 ms adaptive / glide match' },
  { id: 'adapt-720+match+lead', group: 'adaptive', lowN: 4096, lowWidth: 2400, lowShortWidth: 720, adaptive: 'glide-win+match+lead', mode: 'baseline', label: '100/30 ms adaptive+edge / glide match' },
  { id: 'adapt-960+match+lead', group: 'adaptive', lowN: 4096, lowWidth: 2400, lowShortWidth: 960, adaptive: 'glide-win+match+lead', mode: 'baseline', label: '100/40 ms adaptive+edge / glide match' },
];

const cents = (est, ref) => 1200 * Math.log2(est / ref);

function rmsRange(x, lo, hi) {
  const a = Math.max(0, lo);
  const b = Math.min(x.length, hi);
  if (b <= a) return 0;
  let sum = 0;
  for (let i = a; i < b; i++) sum += x[i] * x[i];
  return Math.sqrt(sum / (b - a));
}

function peakRange(x, lo, hi) {
  const a = Math.max(0, lo);
  const b = Math.min(x.length, hi);
  let p = 0;
  for (let i = a; i < b; i++) {
    const v = Math.abs(x[i]);
    if (v > p) p = v;
  }
  return p;
}

function envelope(x, winSamples = 48) {
  // 2 ms RMS envelope at 24 kHz (winSamples=48) or 48 kHz (winSamples=96), hop = 0.5 ms.
  const step = Math.max(1, Math.floor(winSamples / 4));
  const out = [];
  for (let i = 0; i + winSamples <= x.length; i += step) {
    out.push(rmsRange(x, i, i + winSamples));
  }
  return { env: out, step };
}

function median(arr) {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) * 0.5;
}

function isNearOnset(t, onsets, before = 0.01, after = 0.02) {
  return onsets.some((o) => t >= o - before && t <= o + after);
}

function analyzeBirthsAndChains(parsed, fixture) {
  let birthsTotal = 0;
  let birthsPostAttack = 0;
  let birthsBassPostAttack = 0;
  let activeHops = 0;
  let stepFalseLinks = 0;

  // Track chain lengths for dominant partial in expected band
  let prevChainLen = [];
  let maxChain = 0;
  let prevRows = [];

  for (let f = 0; f < parsed.count; f++) {
    const t = f * HOP / SR;
    const row = parsed.rows[f];
    if (row.partials.length > 0) activeHops++;
    const near = isNearOnset(t, fixture.onsets, 0.01, 0.02);
    const chainLen = new Array(row.partials.length).fill(1);

    for (let i = 0; i < row.partials.length; i++) {
      const p = row.partials[i];
      if (p.id === 255) {
        birthsTotal++;
        if (!near) {
          birthsPostAttack++;
          if (p.freq < 260) birthsBassPostAttack++;
        }
      } else {
        chainLen[i] = (prevChainLen[p.id] || 0) + 1;
        if (fixture.kind === 'step') {
          const prevP = prevRows[p.id];
          if (Math.abs(t - fixture.stepTime) <= 0.03 && prevP && Math.abs(p.freq - prevP.freq) > 15) {
            stepFalseLinks++;
          }
        }
      }
      if (chainLen[i] > maxChain) maxChain = chainLen[i];
    }
    prevChainLen = chainLen;
    prevRows = row.partials;
  }

  // Also count how many distinct chain IDs carry the kick fundamental per onset.
  let kickFundamentalSwitches = 0;
  if (fixture.kind === 'kick') {
    let lastDom = null;
    for (let f = 0; f < parsed.count; f++) {
      const t = f * HOP / SR;
      const ft = fixture.trueFreq(t);
      const amp = fixture.trueAmp(t);
      if (ft === null || amp < 0.04) {
        lastDom = null;
        continue;
      }
      const row = parsed.rows[f];
      let bestIdx = -1;
      let bestErr = 600; // cents
      for (let i = 0; i < row.partials.length; i++) {
        const p = row.partials[i];
        const e = Math.abs(cents(p.freq, ft));
        if (e < bestErr) {
          bestErr = e;
          bestIdx = i;
        }
      }
      if (bestIdx === -1) {
        lastDom = null;
      } else {
        const linked = row.partials[bestIdx].id;
        if (lastDom !== null && linked !== lastDom) kickFundamentalSwitches++;
        lastDom = bestIdx;
      }
    }
  }

  return {
    birthsTotal,
    birthsPostAttack,
    birthsBassPostAttack,
    birthsPerActiveHop: activeHops ? birthsTotal / activeHops : 0,
    maxChain,
    kickFundamentalSwitches,
    stepFalseLinks,
  };
}

export const DEFAULT_HEM_THRESHOLDS = {
  maxRawEnvNrmse: 0.001,
  maxShapeEnvNrmse: 0.001,
  minHemOverMirrorRms: 0.999,
  maxHemOverMirrorRms: 1.001,
  maxRightOverLeftRms: 0.01,
  maxFrameDiff: 0,
  minHemRms: 1e-4,
};

function makeLowpassFir48to24(taps = 65, cutoffHz = 10500) {
  const half = (taps - 1) >> 1;
  const fNorm = cutoffHz / 48000;
  const h = new Float64Array(taps);
  let sum = 0;
  for (let k = 0; k < taps; k++) {
    const m = k - half;
    const sinc = m === 0 ? 1 : Math.sin(2 * Math.PI * fNorm * m) / (Math.PI * 2 * fNorm * m);
    const w = 0.42 - 0.5 * Math.cos((2 * Math.PI * k) / (taps - 1)) + 0.08 * Math.cos((4 * Math.PI * k) / (taps - 1));
    h[k] = 2 * fNorm * sinc * w;
    sum += h[k];
  }
  for (let k = 0; k < taps; k++) h[k] /= sum;
  return h;
}

const DECIM_LPF = makeLowpassFir48to24(65, 10500);

export function decimate2to1Naive(x48, outLen) {
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) out[i] = x48[i * 2] || 0;
  return out;
}

export function decimate2to1Filtered(x48, outLen) {
  const out = new Float32Array(outLen);
  const taps = DECIM_LPF.length;
  const half = (taps - 1) >> 1;
  const n = x48.length;
  for (let i = 0; i < outLen; i++) {
    const center = i * 2;
    let acc = 0;
    for (let k = 0; k < taps; k++) {
      const idx = center + k - half;
      if (idx >= 0 && idx < n) acc += DECIM_LPF[k] * x48[idx];
    }
    out[i] = acc;
  }
  return out;
}

export function writeReportExclusive(destPath, content) {
  const absDest = resolve(destPath);
  const dir = dirname(absDest);
  mkdirSync(dir, { recursive: true });
  const tmpPath = join(dir, `.hem10-report-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}.tmp`);
  try {
    writeFileSync(tmpPath, content, { flag: 'wx' });
    linkSync(tmpPath, absDest);
  } finally {
    if (existsSync(tmpPath)) {
      try { unlinkSync(tmpPath); } catch {}
    }
  }
}

export function measurePitch(parsed, fixture) {
  const [tLo, tHi] = fixture.evalWindow;

  if (fixture.kind === 'chord') {
    const compErrs = fixture.trueFreqs.map(() => []);
    let evalHops = 0;
    let allDetected = 0;
    let lowPairDetected = 0;
    for (let f = 0; f < parsed.count; f++) {
      const t = f * HOP / SR;
      if (t < tLo || t > tHi) continue;
      evalHops++;
      const row = parsed.rows[f];
      let hitMask = 0;
      for (let c = 0; c < fixture.trueFreqs.length; c++) {
        const tf = fixture.trueFreqs[c];
        let best = Infinity;
        for (const p of row.partials) {
          const e = Math.abs(cents(p.freq, tf));
          if (e < best) best = e;
        }
        if (best <= 100) {
          compErrs[c].push(best);
          hitMask |= 1 << c;
        }
      }
      if (hitMask === (1 << fixture.trueFreqs.length) - 1) allDetected++;
      if ((hitMask & 0b11) === 0b11) lowPairDetected++;
    }
    const allErrs = compErrs.flat();
    const compEvalHops = evalHops * fixture.trueFreqs.length;
    const missingHops = compEvalHops - allErrs.length;
    return {
      pitchMeanCents: allErrs.length ? allErrs.reduce((a, b) => a + b, 0) / allErrs.length : null,
      pitchRmsCents: allErrs.length ? Math.sqrt(allErrs.reduce((a, b) => a + b * b, 0) / allErrs.length) : null,
      pitchMaxCents: allErrs.length ? Math.max(...allErrs) : null,
      chordDetectPct: evalHops ? (100 * allDetected) / evalHops : null,
      lowPairDetectPct: evalHops ? (100 * lowPairDetected) / evalHops : null,
      evalHops: compEvalHops,
      missingHops,
      coveragePct: compEvalHops ? (100 * allErrs.length) / compEvalHops : null,
    };
  }

  if (fixture.kind === 'step') {
    const errs = [];
    let evalHops = 0;
    let missingHops = 0;
    for (let f = 0; f < parsed.count; f++) {
      const t = f * HOP / SR;
      if ((t >= 0.08 && t <= 0.32) || (t >= 0.38 && t <= 0.62)) {
        evalHops++;
        const tf = t < fixture.stepTime ? fixture.fBefore : fixture.fAfter;
        const row = parsed.rows[f];
        let best = Infinity;
        for (const p of row.partials) {
          const e = Math.abs(cents(p.freq, tf));
          if (e < best) best = e;
        }
        if (best < 400) errs.push(best);
        else missingHops++;
      }
    }
    return {
      pitchMedCents: median(errs),
      pitchRmsCents: errs.length ? Math.sqrt(errs.reduce((a, b) => a + b * b, 0) / errs.length) : null,
      pitchMaxCents: errs.length ? Math.max(...errs) : null,
      evalHops,
      missingHops,
      coveragePct: evalHops ? (100 * errs.length) / evalHops : null,
    };
  }

  const targetFn = fixture.trueFreq || (() => fixture.trueFreqs[0]);
  const errs = [];
  let missingHops = 0;
  let evalHops = 0;
  for (let f = 0; f < parsed.count; f++) {
    const t = f * HOP / SR;
    if (t < tLo || t > tHi) continue;
    const tf = targetFn(t);
    if (tf === null) continue;
    if (fixture.trueAmp && fixture.trueAmp(t) < 0.05) continue;
    evalHops++;
    const row = parsed.rows[f];
    let best = Infinity;
    for (const p of row.partials) {
      if (fixture.glideBand && (p.freq < fixture.glideBand[0] || p.freq > fixture.glideBand[1])) continue;
      const e = Math.abs(cents(p.freq, tf));
      if (e < best) best = e;
    }
    if (best < 600) errs.push(best);
    else missingHops++;
  }

  // Optimal integer-hop lag minimizing pitch RMS error on kicks
  let glideBestLagMs = null;
  if (fixture.kind === 'kick') {
    let bestRms = Infinity;
    for (let lag = -5; lag <= 5; lag++) {
      let sse = 0, cnt = 0;
      for (let f = 0; f < parsed.count; f++) {
        const t = f * HOP / SR;
        if (t < tLo || t > tHi) continue;
        const tf = targetFn(t + lag * HOP / SR);
        if (tf === null || (fixture.trueAmp && fixture.trueAmp(t + lag * HOP / SR) < 0.05)) continue;
        const row = parsed.rows[f];
        let best = Infinity;
        for (const p of row.partials) {
          if (p.freq < fixture.glideBand[0] || p.freq > fixture.glideBand[1]) continue;
          const e = Math.abs(cents(p.freq, tf));
          if (e < best) best = e;
        }
        if (best < 600) {
          sse += best * best;
          cnt++;
        }
      }
      if (cnt > 5) {
        const r = Math.sqrt(sse / cnt);
        if (r < bestRms) {
          bestRms = r;
          glideBestLagMs = lag * 10;
        }
      }
    }
  }

  return {
    pitchMedCents: median(errs),
    pitchRmsCents: errs.length ? Math.sqrt(errs.reduce((a, b) => a + b * b, 0) / errs.length) : null,
    pitchMaxCents: errs.length ? Math.max(...errs) : null,
    missingHops,
    evalHops,
    coveragePct: evalHops ? (100 * errs.length) / evalHops : null,
    glideBestLagMs,
  };
}

export function summarizeKickRows(ks) {
  const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
  const sum = (k) => {
    const vals = ks.map((r) => r[k]);
    if (!vals.length || vals.some((v) => !isNum(v))) return null;
    return vals.reduce((a, b) => a + b, 0);
  };
  const avg = (k) => {
    const vals = ks.map((r) => r[k]).filter(isNum);
    if (!vals.length || vals.length !== ks.length) return null;
    return vals.reduce((a, b) => a + b, 0) / vals.length;
  };
  const evalHops = sum('evalHops');
  const missingHops = sum('missingHops');
  const coveragePct = isNum(evalHops) && evalHops > 0 && isNum(missingHops)
    ? (100 * (evalHops - missingHops)) / evalHops
    : null;
  return {
    birthsTotal: sum('birthsTotal'),
    birthsPostAttack: sum('birthsPostAttack'),
    birthsBassPostAttack: sum('birthsBassPostAttack'),
    kickFundamentalSwitches: sum('kickFundamentalSwitches'),
    evalHops,
    missingHops,
    coveragePct,
    pitchRmsCents: avg('pitchRmsCents'),
    glideBestLagMs: avg('glideBestLagMs'),
    envNrmseAttack: avg('envNrmseAttack'),
    preRingRatio: avg('preRingRatio'),
    onsetShiftMs: avg('onsetShiftMs'),
    peakCrestErrDb: avg('peakCrestErrDb'),
  };
}

export function checkRowCompleteness(rows) {
  const errors = [];
  for (const r of rows) {
    const tag = `${r.fixture || '?'}:${r.variant || '?'}`;
    if (typeof r.evalHops !== 'number' || r.evalHops <= 0) {
      errors.push(`${tag}: evalHops=${r.evalHops}`);
      continue;
    }
    if (r.missingHops === r.evalHops || r.coveragePct === 0 || r.coveragePct === null) {
      errors.push(`${tag}: all hops missed (${r.missingHops}/${r.evalHops})`);
    }
    if (r.pitchRmsCents === null || !Number.isFinite(r.pitchRmsCents)) {
      errors.push(`${tag}: pitchRmsCents is null/non-finite`);
    }
    if (r.kind === 'kick') {
      for (const k of ['glideBestLagMs', 'envNrmseAttack', 'preRingRatio', 'onsetShiftMs', 'peakCrestErrDb']) {
        if (typeof r[k] !== 'number' || !Number.isFinite(r[k])) {
          errors.push(`${tag}: kick metric ${k} is null/non-finite`);
        }
      }
    }
  }
  return errors;
}

function measureTransient(hspBuf, fixture) {
  const synth48 = renderHsp48k(hspBuf, { side: 0, width: 0.65, noise: 0.0 });
  // Anti-aliased 2:1 decimation to 24 kHz (<12 kHz Nyquist) before comparing against fixture.left.
  const synth24 = decimate2to1Filtered(synth48, fixture.frames);
  const ref24 = fixture.left;

  const refRms = rmsRange(ref24, 0, fixture.frames);
  const synRms = rmsRange(synth24, 0, fixture.frames);
  const rmsRatio = refRms > 0 ? synRms / refRms : 0;

  // Envelope metrics (2 ms RMS window, 0.5 ms step)
  const { env: refEnv, step } = envelope(ref24, 48);
  const { env: synEnv } = envelope(synth24, 48);

  const onset = fixture.onsets[0];
  let envSse = 0, envRefE = 0;
  for (const o of fixture.onsets) {
    const eLo = Math.max(0, Math.floor((o - 0.01) * SR / step));
    const eHi = Math.min(refEnv.length, Math.ceil((o + 0.06) * SR / step));
    for (let i = eLo; i < eHi; i++) {
      const d = synEnv[i] - refEnv[i];
      envSse += d * d;
      envRefE += refEnv[i] * refEnv[i];
    }
  }
  const envNrmseAttack = envRefE > 0 ? Math.sqrt(envSse / envRefE) : 0;

  let preRingRatio = null;
  let onsetShiftMs = null;
  let peakCrestErrDb = null;

  if (onset >= 0.03) {
    const preLo = Math.round((onset - 0.03) * SR);
    const preHi = Math.round((onset - 0.002) * SR);
    const atkLo = Math.round(onset * SR);
    const atkHi = Math.round((onset + 0.05) * SR);
    const atkRms = rmsRange(ref24, atkLo, atkHi);
    const preRms = rmsRange(synth24, preLo, preHi);
    preRingRatio = atkRms > 0 ? preRms / atkRms : 0;

    // -6 dB attack crossing in [onset - 0.04, onset + 0.04]
    const searchLo = Math.max(0, Math.floor((onset - 0.04) * SR / step));
    const searchHi = Math.min(refEnv.length, Math.ceil((onset + 0.04) * SR / step));
    const crossTime = (env) => {
      let mx = 0;
      for (let i = searchLo; i < searchHi; i++) if (env[i] > mx) mx = env[i];
      const th = mx * 0.5;
      for (let i = searchLo; i < searchHi; i++) if (env[i] >= th) return (i * step + 24) / SR;
      return null;
    };
    const rCross = crossTime(refEnv);
    const sCross = crossTime(synEnv);
    if (rCross !== null && sCross !== null) onsetShiftMs = (sCross - rCross) * 1000;

    const rCrest = 20 * Math.log10((peakRange(ref24, atkLo, atkHi) + 1e-12) / (rmsRange(ref24, atkLo, atkHi) + 1e-12));
    const sCrest = 20 * Math.log10((peakRange(synth24, atkLo, atkHi) + 1e-12) / (rmsRange(synth24, atkLo, atkHi) + 1e-12));
    peakCrestErrDb = sCrest - rCrest;
  }

  return { rmsRatio, envNrmseAttack, preRingRatio, onsetShiftMs, peakCrestErrDb };
}

export function readWav48k(path) {
  const b = readFileSync(path);
  let off = 12;
  let channels = 0, sampleRate = 0, bits = 0;
  while (off + 8 <= b.length) {
    const id = b.subarray(off, off + 4).toString();
    const size = b.readUInt32LE(off + 4);
    off += 8;
    if (id === 'fmt ') {
      channels = b.readUInt16LE(off + 2);
      sampleRate = b.readUInt32LE(off + 4);
      bits = b.readUInt16LE(off + 14);
    } else if (id === 'data') {
      if (bits !== 16 || sampleRate !== 48000 || (channels !== 1 && channels !== 2)) {
        throw Error(`unexpected WAV fmt: sr=${sampleRate} bits=${bits} ch=${channels}`);
      }
      const samples = size / (2 * channels);
      const left = new Float32Array(samples);
      const right = new Float32Array(samples);
      for (let i = 0; i < samples; i++) {
        const base = off + i * 2 * channels;
        left[i] = b.readInt16LE(base) / 32768;
        right[i] = channels === 2 ? b.readInt16LE(base + 2) / 32768 : 0;
      }
      return { left, right, channels, sampleRate, bits };
    }
    off += size + (size & 1);
  }
  throw Error('missing data chunk');
}

// Match the output stage of this hard-left, unity-gain probe. Compressor bypass
// leaves the HMP2 soft limiter and the final 480-frame fade enabled.
export function masterProbe(samples) {
  const fade = Math.min(480, samples.length);
  const ceiling = 10 ** (-1 / 20);
  return samples.map((x, i) => {
    const limited = Math.max(-ceiling, Math.min(ceiling, x / (1 + 0.35 * Math.abs(x))));
    return limited * Math.min(1, (samples.length - 1 - i) / fade);
  });
}

export function verifyWithHem(tmpRoot, hspFiles, opts = {}) {
  const hemBin = opts.hemBin || HEM_BIN;
  const thresholds = { ...DEFAULT_HEM_THRESHOLDS, ...(opts.thresholds || {}) };
  if (!existsSync(hemBin)) return { skipped: `HEM_BIN not found: ${hemBin}` };
  const sampleRoot = join(tmpRoot, 'samples');
  const sock = join(tmpRoot, 'd.sock');
  mkdirSync(sampleRoot, { recursive: true });
  const results = [];

  for (const item of hspFiles) {
    const name = `${item.fixture.id}_${item.variant.id}.hsp`;
    writeFileSync(join(sampleRoot, name), item.hsp);
    const durSec = item.fixture.duration.toFixed(3);
    const songPath = join(tmpRoot, `${item.fixture.id}_${item.variant.id}.js`);
    const wavPath = join(tmpRoot, `${item.fixture.id}_${item.variant.id}.hem.wav`);
    const song = `// @hemiola 2
const p = daw.project({tempo:120,bars:2,durationSec:${durSec},master:{bypassComp:true}});
p.channel('probe',{preset:'bell',pan:-1,sampler:{spectral:"${name}",side:'left',noise:0,width:0.65,tilt:0}});
p.clip(p.pattern('test',{bars:2}).notes('probe',[{beat:0,dur:${durSec}*2,note:'c4',vel:1}]),{bar:0});
`;
    writeFileSync(songPath, song);
    const r = spawnSync(
      hemBin,
      ['render', songPath, '-o', wavPath, '--strict'],
      {
        env: {
          ...process.env,
          HEMIOLA_ROOT: REPO,
          HEMIOLA_SAMPLES: sampleRoot,
          SB_DAEMON_SOCK: sock,
          TMPDIR: tmpRoot,
        },
        encoding: 'utf8',
      },
    );
    if (r.status !== 0) {
      results.push({
        fixture: item.fixture.id,
        variant: item.variant.id,
        ok: false,
        error: `${name}: ${r.error || r.stderr || r.stdout}`.trim(),
      });
      continue;
    }
    const wav = readWav48k(wavPath);
    const mirror = masterProbe(renderHsp48k(item.hsp, { side: 0, width: 0.65, noise: 0.0 }));
    const n = Math.min(wav.left.length, mirror.length);
    const refRms = rmsRange(item.fixture.left, 0, item.fixture.frames);
    const wavRms = rmsRange(wav.left, 0, n);
    const rightRms = wav.channels === 2 ? rmsRange(wav.right, 0, n) : 0;
    const mirRms = rmsRange(mirror, 0, n);
    const { env: envW } = envelope(wav.left.subarray(0, n), 96);
    const { env: envM } = envelope(mirror.subarray(0, n), 96);
    let rawSse = 0, rawRefE = 0, shapeSse = 0, shapeRefE = 0;
    const nEnv = Math.min(envW.length, envM.length);
    for (let i = 0; i < nEnv; i++) {
      const d = envW[i] - envM[i];
      rawSse += d * d;
      rawRefE += envM[i] * envM[i];
      const nw = wavRms > 0 ? envW[i] / wavRms : 0;
      const nm = mirRms > 0 ? envM[i] / mirRms : 0;
      const nd = nw - nm;
      shapeSse += nd * nd;
      shapeRefE += nm * nm;
    }
    const hemOverMirrorRms = mirRms > 0 ? wavRms / mirRms : null;
    const hemVsMirrorEnvNrmse = rawRefE > 0 ? Math.sqrt(rawSse / rawRefE) : null;
    const hemVsMirrorShapeEnvNrmse = shapeRefE > 0 ? Math.sqrt(shapeSse / shapeRefE) : null;
    const rightOverLeftRms = wavRms > 0 ? rightRms / wavRms : (rightRms > 0 ? Infinity : 0);
    const frameDiff = Math.abs(wav.left.length - mirror.length);

    const reasons = [];
    if (wav.channels !== 2) reasons.push('expected stereo native output');
    if (frameDiff > thresholds.maxFrameDiff) reasons.push(`frameDiff=${frameDiff}>${thresholds.maxFrameDiff}`);
    if (wavRms < thresholds.minHemRms) reasons.push(`hemRms=${wavRms.toExponential(2)}<${thresholds.minHemRms}`);
    if (hemOverMirrorRms === null || hemOverMirrorRms < thresholds.minHemOverMirrorRms || hemOverMirrorRms > thresholds.maxHemOverMirrorRms) {
      reasons.push(`hem/mirrorRMS=${fmt(hemOverMirrorRms, 3)} outside [${thresholds.minHemOverMirrorRms},${thresholds.maxHemOverMirrorRms}]`);
    }
    if (hemVsMirrorEnvNrmse === null || hemVsMirrorEnvNrmse > thresholds.maxRawEnvNrmse) {
      reasons.push(`rawEnvNRMSE=${fmt(hemVsMirrorEnvNrmse, 4)}>${thresholds.maxRawEnvNrmse}`);
    }
    if (hemVsMirrorShapeEnvNrmse === null || hemVsMirrorShapeEnvNrmse > thresholds.maxShapeEnvNrmse) {
      reasons.push(`shapeEnvNRMSE=${fmt(hemVsMirrorShapeEnvNrmse, 4)}>${thresholds.maxShapeEnvNrmse}`);
    }
    if (rightOverLeftRms > thresholds.maxRightOverLeftRms) {
      reasons.push(`R/L=${fmt(rightOverLeftRms, 4)}>${thresholds.maxRightOverLeftRms}`);
    }

    results.push({
      fixture: item.fixture.id,
      variant: item.variant.id,
      ok: reasons.length === 0,
      error: reasons.length ? reasons.join('; ') : null,
      frames: wav.left.length,
      channels: wav.channels,
      hemRms: wavRms,
      hemRightRms: rightRms,
      mirrorRms: mirRms,
      hemOverRefRms: refRms > 0 ? wavRms / refRms : null,
      hemOverMirrorRms,
      hemVsMirrorEnvNrmse,
      hemVsMirrorShapeEnvNrmse,
      rightOverLeftRms,
    });
  }
  return { skipped: null, thresholds, results };
}

function fmt(v, digits = 2) {
  if (v === null || v === undefined || Number.isNaN(v)) return '—';
  return v.toFixed(digits);
}

function fmtInt(v) {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  return String(v);
}

function pcm16InterleavedF32(left, right) {
  const out = new Float32Array(left.length * 2);
  for (let i = 0; i < left.length; i++) {
    const l = Math.max(-1, Math.min(1, left[i]));
    const r = Math.max(-1, Math.min(1, right[i]));
    out[i * 2] = Math.round(l * 32767) / 32768;
    out[i * 2 + 1] = Math.round(r * 32767) / 32768;
  }
  return out;
}

function main() {
  const cacheBase = join(homedir(), '.cache');
  mkdirSync(cacheBase, { recursive: true });
  const tmpRoot = mkdtempSync(join(cacheBase, 'hem10.'));
  try {
    const fixtures = buildFixtures();
    const decoded = new Map();

    // Noise is disabled in both renderers. Only the eight residual bytes
    // per hop vary with #9; compare every partial, link and header byte.
    function partialBytes(hsp) {
      const copy = Buffer.from(hsp);
      for (let p = 12; p < copy.length; p += 9 + 5 * copy[p]) copy.fill(0, p+1, p+9);
      return copy;
    }
    // (runs real analyze-partials.mjs + ffmpeg on every fixture once; no redundant ffmpeg decode).
    let baselinePartialsByteIdentical = false;
    if (!process.env.SKIP_GATE1) {
      for (const fx of fixtures) {
        const wavPath = join(tmpRoot, `${fx.id}.wav`);
        const hspPath = join(tmpRoot, `${fx.id}.real.hsp`);
        writeWavStereo16(wavPath, fx.left, fx.right);
        const pcm = pcm16InterleavedF32(fx.left, fx.right);
        decoded.set(fx.id, pcm);

        const t0 = Date.now();
        const r = spawnSync(process.execPath, [REAL_ANALYZER, wavPath, hspPath], { encoding: 'utf8' });
        if (r.status !== 0) throw Error(`real analyze-partials.mjs failed on ${fx.id}: ${r.stderr || r.stdout}`);
        const realBuf = readFileSync(hspPath);
        validateHsp(realBuf);

        const rep = analyzePcm(pcm, { lowN: 4096, lowWidth: 2400, mode: 'baseline' });
        if (!partialBytes(rep.hsp).equals(partialBytes(realBuf))) {
          throw Error(`baseline replica diverged from real analyze-partials.mjs on ${fx.id} (len ${rep.hsp.length} vs ${realBuf.length})`);
        }
        console.error(`[gate1] ${fx.id}: identical partials (${realBuf.length} B, ${Date.now() - t0} ms)`);
      }
      baselinePartialsByteIdentical = true;
      console.log(`PASS: baseline partials match scripts/analyze-partials.mjs across all ${fixtures.length} fixtures.`);
    } else {
      for (const fx of fixtures) {
        decoded.set(fx.id, pcm16InterleavedF32(fx.left, fx.right));
      }
      console.log('SKIP_GATE1=1: skipped subprocess comparison against real scripts/analyze-partials.mjs.');
    }

    const rows = [];
    const hemTargets = [];
    const hemPairs = process.env.HEM_CHECK_FULL
      ? null
      : new Set([
          'kick_classic:base',
          'kick_classic:win-1200',
          'kick_classic:pred-vel',
          'kick_classic:adapt-720+match',
          'kick_classic:adapt-720+match+lead',
          'tone_110:base',
          'tone_110:adapt-720+match+lead',
        ]);
    const hemPickVariants = new Set(['base', 'win-1200', 'win-960', 'pred-vel', 'pred-vel-inst', 'win-1200+pred-vel', 'adapt-720+match', 'adapt-720+match+lead']);
    const hemPickFixtures = new Set(['kick_classic', 'kick_fast', 'tone_110', 'tone_bass_chord', 'pair_55_73']);

    for (const v of VARIANTS) {
      for (const fx of fixtures) {
        const { hsp, glideTriggers } = analyzePcm(decoded.get(fx.id), v);
        validateHsp(hsp);
        const parsed = parseHsp(hsp);
        const births = analyzeBirthsAndChains(parsed, fx);
        const pitch = measurePitch(parsed, fx);
        const trans = measureTransient(hsp, fx);
        rows.push({ variant: v.id, group: v.group, fixture: fx.id, kind: fx.kind, glideTriggers, ...births, ...pitch, ...trans });
        const includeHem = hemPairs
          ? hemPairs.has(`${fx.id}:${v.id}`)
          : (hemPickVariants.has(v.id) && (hemPickFixtures.has(fx.id) ||
              (fx.kind === 'kick' && ['base', 'adapt-720+match'].includes(v.id))));
        if (includeHem) {
          hemTargets.push({ variant: v, fixture: fx, hsp });
        }
      }
    }

    // Print concise comparison tables
    const byGroup = ['control', 'window', 'predictive', 'combined', 'adaptive'];
    const printKickSummary = () => {
      console.log('\n=== Kicks (sum across kick_classic, kick_fast, kick_sub_long, kick_multi) ===');
      console.log('variant                group      births  postAtk  bassPost  switches  miss/eval  rmsCent  lagMs  envNRMSE  preRing  onsetMs  crestErrDb');
      for (const v of VARIANTS) {
        const s = summarizeKickRows(rows.filter((r) => r.variant === v.id && r.kind === 'kick'));
        console.log(
          `${v.id.padEnd(22)} ${v.group.padEnd(10)} ` +
          `${fmtInt(s.birthsTotal).padStart(6)}  ` +
          `${fmtInt(s.birthsPostAttack).padStart(7)}  ` +
          `${fmtInt(s.birthsBassPostAttack).padStart(8)}  ` +
          `${fmtInt(s.kickFundamentalSwitches).padStart(8)}  ` +
          `${`${fmtInt(s.missingHops)}/${fmtInt(s.evalHops)}`.padStart(9)}  ` +
          `${fmt(s.pitchRmsCents, 1).padStart(7)}  ` +
          `${fmt(s.glideBestLagMs, 1).padStart(5)}  ` +
          `${fmt(s.envNrmseAttack, 3).padStart(8)}  ` +
          `${fmt(s.preRingRatio, 3).padStart(7)}  ` +
          `${fmt(s.onsetShiftMs, 2).padStart(7)}  ` +
          `${fmt(s.peakCrestErrDb, 2).padStart(10)}`,
        );
      }
    };

    const printPerKick = () => {
      console.log('\n=== Per-kick post-attack bass births & attack envelope NRMSE ===');
      console.log('fixture         variant                births  bassPost  switches  miss/eval  rmsCent  envNRMSE  preRing  onsetMs');
      for (const fxId of ['kick_classic', 'kick_fast', 'kick_sub_long', 'kick_multi']) {
        for (const v of VARIANTS) {
          const r = rows.find((x) => x.fixture === fxId && x.variant === v.id);
          console.log(
            `${fxId.padEnd(15)} ${v.id.padEnd(22)} ` +
            `${fmtInt(r.birthsTotal).padStart(6)}  ` +
            `${fmtInt(r.birthsBassPostAttack).padStart(8)}  ` +
            `${fmtInt(r.kickFundamentalSwitches).padStart(8)}  ` +
            `${`${fmtInt(r.missingHops)}/${fmtInt(r.evalHops)}`.padStart(9)}  ` +
            `${fmt(r.pitchRmsCents, 1).padStart(7)}  ` +
            `${fmt(r.envNrmseAttack, 3).padStart(8)}  ` +
            `${fmt(r.preRingRatio, 3).padStart(7)}  ` +
            `${fmt(r.onsetShiftMs, 2).padStart(7)}`,
          );
        }
      }
    };

    const printTones = () => {
      console.log('\n=== Steady tones, bass chord (55+73.4+110+220 Hz) & discrete step control ===');
      console.log('variant                t55_c  t110_c  t440_c  vib_c  t55_b  t110_b  chord%  chLow2%  chMiss  chord_c  stepFL  stepMiss  step_c');
      for (const v of VARIANTS) {
        const g = (id) => rows.find((r) => r.variant === v.id && r.fixture === id);
        const t55 = g('tone_55'), t110 = g('tone_110'), t440 = g('tone_440'), vib = g('tone_vibrato');
        const ch = g('tone_bass_chord'), st = g('step_bass');
        console.log(
          `${v.id.padEnd(22)} ` +
          `${fmt(t55.pitchRmsCents, 2).padStart(5)}  ` +
          `${fmt(t110.pitchRmsCents, 2).padStart(6)}  ` +
          `${fmt(t440.pitchRmsCents, 2).padStart(6)}  ` +
          `${fmt(vib.pitchRmsCents, 1).padStart(5)}  ` +
          `${fmtInt(t55.birthsPostAttack).padStart(5)}  ` +
          `${fmtInt(t110.birthsPostAttack).padStart(6)}  ` +
          `${fmt(ch.chordDetectPct, 1).padStart(6)}  ` +
          `${fmt(ch.lowPairDetectPct, 1).padStart(7)}  ` +
          `${fmtInt(ch.missingHops).padStart(6)}  ` +
          `${fmt(ch.pitchMeanCents, 2).padStart(7)}  ` +
          `${fmtInt(st.stepFalseLinks).padStart(6)}  ` +
          `${fmtInt(st.missingHops).padStart(8)}  ` +
          `${fmt(st.pitchRmsCents, 2).padStart(6)}`,
        );
      }
    };

    const printExtras = () => {
      console.log('\n=== Extra controls: pair_55_73, kick_plus_bass, bass_glide_up (and adaptive trigger frames) ===');
      console.log('variant                pair%  pMiss  pair_c  mixB  mixBP  mMiss  mix_c  mixEnv  upB  upBP  uMiss  up_c  upEnv  trig(k/ch/p/mix/up/st)');
      for (const v of VARIANTS) {
        const g = (id) => rows.find((r) => r.variant === v.id && r.fixture === id);
        const pr = g('pair_55_73'), mx = g('kick_plus_bass'), up = g('bass_glide_up');
        const tr = [
          g('kick_classic').glideTriggers,
          g('tone_bass_chord').glideTriggers,
          pr.glideTriggers,
          mx.glideTriggers,
          up.glideTriggers,
          g('step_bass').glideTriggers,
        ].join('/');
        console.log(
          `${v.id.padEnd(22)} ` +
          `${fmt(pr.lowPairDetectPct, 1).padStart(5)}  ` +
          `${fmtInt(pr.missingHops).padStart(5)}  ` +
          `${fmt(pr.pitchMeanCents, 2).padStart(6)}  ` +
          `${fmtInt(mx.birthsTotal).padStart(4)}  ` +
          `${fmtInt(mx.birthsBassPostAttack).padStart(5)}  ` +
          `${fmtInt(mx.missingHops).padStart(5)}  ` +
          `${fmt(mx.pitchRmsCents, 1).padStart(5)}  ` +
          `${fmt(mx.envNrmseAttack, 3).padStart(6)}  ` +
          `${fmtInt(up.birthsTotal).padStart(3)}  ` +
          `${fmtInt(up.birthsBassPostAttack).padStart(4)}  ` +
          `${fmtInt(up.missingHops).padStart(5)}  ` +
          `${fmt(up.pitchRmsCents, 1).padStart(4)}  ` +
          `${fmt(up.envNrmseAttack, 3).padStart(5)}  ` +
          tr,
        );
      }
    };

    printKickSummary();
    printPerKick();
    printTones();
    printExtras();

    // Keep the deliberately over-short ablation visible as a negative control.
    // A total miss in any other row, including the candidate, fails the run.
    const negative = rows.filter(r => r.fixture === 'pair_55_73' && r.variant === 'win-720');
    const negativeControlErrors = checkRowCompleteness(negative);
    for (const error of negativeControlErrors) console.warn(`Negative control: ${error}`);
    const completenessErrors = checkRowCompleteness(rows.filter(r => !negative.includes(r)));
    const candidateErrors = [];
    for (const base of rows.filter(r => r.variant === 'base')) {
      const next = rows.find(r => r.fixture === base.fixture && r.variant === 'adapt-720+match');
      if (!next || next.missingHops > base.missingHops) {
        candidateErrors.push(`${base.fixture}: reduced pitch coverage`);
      } else if (base.kind === 'kick') {
        if (next.birthsBassPostAttack >= base.birthsBassPostAttack ||
            next.envNrmseAttack > base.envNrmseAttack) candidateErrors.push(`${base.fixture}: reset or attack regression`);
      } else if (next.pitchRmsCents > base.pitchRmsCents + 1e-6) {
        candidateErrors.push(`${base.fixture}: pitch regression`);
      }
    }
    if (candidateErrors.length) {
      console.error(candidateErrors);
      process.exitCode = 1;
    }
    if (completenessErrors.length) {
      console.error('\nFAIL: incomplete/all-miss rows:');
      for (const e of completenessErrors) console.error(`  - ${e}`);
      process.exitCode = 1;
    }

    // End-to-end HEM_BIN verification
    const hemCheck = process.env.SKIP_HEM ? { skipped: 'SKIP_HEM=1' } : verifyWithHem(tmpRoot, hemTargets);
    console.log('\n=== Real HEM_BIN HSP1 render check ===');
    if (hemCheck.skipped) {
      console.log(`SKIPPED: ${hemCheck.skipped}`);
      if (process.env.HEM_CHECK_FULL) process.exitCode = 1;
    } else {
      for (const res of hemCheck.results) {
        if (!res.ok) {
          console.log(`FAIL ${res.fixture.padEnd(13)} ${res.variant.padEnd(18)} ${res.error}`);
          process.exitCode = 1;
        } else {
          console.log(
            `OK   ${res.fixture.padEnd(13)} ${res.variant.padEnd(18)} frames=${res.frames} ` +
            `hem/refRMS=${fmt(res.hemOverRefRms, 3)} hem/mirRMS=${fmt(res.hemOverMirrorRms, 3)} ` +
            `rawEnvNRMSE=${fmt(res.hemVsMirrorEnvNrmse, 4)} shapeEnvNRMSE=${fmt(res.hemVsMirrorShapeEnvNrmse, 4)} ` +
            `R/L=${fmt(res.rightOverLeftRms, 4)}`,
          );
        }
      }
    }

    const outJson = {
      generatedAt: new Date().toISOString(),
      variants: VARIANTS,
      baselinePartialsByteIdentical,
      groups: byGroup,
      completenessErrors,
      negativeControlErrors,
      candidateErrors,
      rows,
      hemCheck,
    };
    if (process.env.OUT_JSON) writeReportExclusive(process.env.OUT_JSON, JSON.stringify(outJson, null, 2) + '\n');
  } finally {
    rmSync(tmpRoot, { recursive: true, force: true });
  }
}

if (import.meta.main) main();
