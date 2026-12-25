#!/usr/bin/env node
import { spawn } from 'node:child_process';

const SR = 12000, SEG_S = 30, FFT_N = 2048, HOP = 512, ON_N = 256, ON_HOP = 128;
const BANDS = 24, SILENCE_RMS = 1e-3, ONSET_MIN = 0.12, BINS = FFT_N / 2 + 1;
const r4 = (x) => Math.round(x * 1e4) / 1e4;
const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const db = (x) => r4(20 * Math.log10(Math.max(x, 1e-6)));
const silState = (a, b) => (!a && !b ? 'both' : !a ? 'ref_only' : !b ? 'cand_only' : 'none');
const rmsOf = (x, s, e) => { let sum = 0; for (let i = s; i < e; i++) sum += x[i] * x[i]; return e > s ? Math.sqrt(sum / (e - s)) : 0; };
const cosine = (a, b) => {
  let num = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) { num += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  return na > 0 && nb > 0 ? clamp01(num / Math.sqrt(na * nb)) : 0;
};

function makeHann(n) {
  const w = new Float64Array(n);
  let pow = 0;
  for (let i = 0; i < n; i++) { w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1)); pow += w[i] * w[i]; }
  return { w, pow };
}

function makeFft(n) {
  const bits = Math.log2(n) | 0, rev = new Uint32Array(n), cos = new Float64Array(n / 2), sin = new Float64Array(n / 2);
  for (let i = 0; i < n; i++) { let x = i, y = 0; for (let b = 0; b < bits; b++) { y = (y << 1) | (x & 1); x >>= 1; } rev[i] = y; }
  for (let i = 0; i < n / 2; i++) { const a = (-2 * Math.PI * i) / n; cos[i] = Math.cos(a); sin[i] = Math.sin(a); }
  return (re, im) => {
    for (let i = 0; i < n; i++) { const j = rev[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
    for (let len = 2; len <= n; len <<= 1) {
      const half = len >> 1, step = n / len;
      for (let i = 0; i < n; i += len) for (let k = 0; k < half; k++) {
        const idx = k * step, c = cos[idx], s = sin[idx], p = i + k, q = p + half;
        const tr = c * re[q] - s * im[q], ti = s * re[q] + c * im[q];
        re[q] = re[p] - tr; im[q] = im[p] - ti; re[p] += tr; im[p] += ti;
      }
    }
  };
}

function makeMapping() {
  const df = SR / FFT_N, fMin = 40, ratio = 5500 / fMin;
  const bandStart = new Int16Array(BANDS), bandEnd = new Int16Array(BANDS);
  for (let b = 0; b < BANDS; b++) {
    bandStart[b] = Math.max(1, Math.round((fMin * ratio ** (b / BANDS)) / df));
    bandEnd[b] = Math.min(BINS - 1, Math.max(bandStart[b], Math.round((fMin * ratio ** ((b + 1) / BANDS)) / df)));
  }
  const pcOf = new Int8Array(BINS).fill(-1), pcWt = new Float64Array(BINS);
  for (let k = 1; k < BINS; k++) {
    const f = k * df;
    if (f < 55 || f > 4186) continue;
    const m = 69 + 12 * Math.log2(f / 440), rm = Math.round(m), d = (m - rm) / 0.25;
    pcOf[k] = ((rm % 12) + 12) % 12;
    pcWt[k] = Math.exp(-0.5 * d * d);
  }
  return { bandStart, bandEnd, pcOf, pcWt, bassK0: Math.max(1, Math.ceil(30 / df)), bassK1: Math.min(BINS - 1, Math.floor(120 / df)) };
}

const fft = makeFft(FFT_N), hann = makeHann(FFT_N), onHann = makeHann(ON_N), MAP = makeMapping();

function computeOnset(pcm, n) {
  const nf = n >= ON_N ? Math.floor((n - ON_N) / ON_HOP) + 1 : (n > 0 ? 1 : 0);
  const raw = new Float32Array(nf), out = new Float32Array(nf), { w, pow } = onHann;
  for (let f = 0, prev = 0; f < nf; f++) {
    const off = f * ON_HOP, end = Math.min(ON_N, n - off);
    let e = 0, p = off > 0 ? pcm[off - 1] : 0;
    for (let i = 0; i < end; i++) { const x = pcm[off + i], d = (x - 0.95 * p) * w[i]; p = x; e += d * d; }
    const le = Math.log(Math.sqrt(e / pow) + 1e-4);
    raw[f] = f > 0 && le > prev ? le - prev : 0; prev = le;
  }
  for (let f = 0; f < nf; f++) out[f] = (f > 0 ? 0.25 * raw[f - 1] : 0) + 0.5 * raw[f] + (f + 1 < nf ? 0.25 * raw[f + 1] : 0);
  return out;
}

function analyzeFrame(pcm, n, off, re, im, band, chr, timVec, meta) {
  const end = Math.min(FFT_N, n - off), scale = 2 / (FFT_N * hann.pow);
  let sumSq = 0, bTot = 0, cTot = 0, bassP = 0;
  for (let i = 0; i < end; i++) { const x = pcm[off + i]; sumSq += x * x; re[i] = x * hann.w[i]; im[i] = 0; }
  for (let i = end; i < FFT_N; i++) { re[i] = 0; im[i] = 0; }
  fft(re, im);
  for (let k = 1; k < BINS; k++) re[k] = (re[k] * re[k] + im[k] * im[k]) * scale;
  for (let b = 0; b < BANDS; b++) { let s = 0; for (let k = MAP.bandStart[b]; k <= MAP.bandEnd[b]; k++) s += re[k]; band[b] = s; bTot += s; }
  for (let b = 0; b < BANDS; b++) timVec[b] = bTot > 0 ? Math.log10(1 + 1000 * (band[b] / bTot)) : 0;
  chr.fill(0);
  for (let k = 1; k < BINS; k++) { const pc = MAP.pcOf[k]; if (pc >= 0) { const v = re[k] * MAP.pcWt[k]; chr[pc] += v; cTot += v; } }
  for (let k = MAP.bassK0; k <= MAP.bassK1; k++) bassP += re[k];
  meta[0] = Math.sqrt(sumSq / Math.max(1, end)); meta[1] = Math.sqrt(bassP); meta[2] = cTot >= SILENCE_RMS * SILENCE_RMS * 0.25 ? 1 : 0;
}

function evalBass(bR, bC, f0, f1) {
  const cnt = f1 - f0;
  if (cnt <= 0) return { score: 1, corr: 1, refRangeDb: 0, candRangeDb: 0, silence: 'both' };
  const dR = new Float64Array(cnt), dC = new Float64Array(cnt);
  let eR = 0, eC = 0, mR = -120, mC = -120;
  for (let i = 0; i < cnt; i++) {
    const r = bR[f0 + i], c = bC[f0 + i]; eR += r * r; eC += c * c;
    const lr = 20 * Math.log10(Math.max(r, 1e-6)), lc = 20 * Math.log10(Math.max(c, 1e-6));
    dR[i] = lr; dC[i] = lc; if (lr > mR) mR = lr; if (lc > mC) mC = lc;
  }
  const sil = silState(Math.sqrt(eR / cnt) >= SILENCE_RMS, Math.sqrt(eC / cnt) >= SILENCE_RMS);
  if (sil !== 'none') return { score: sil === 'both' ? 1 : 0, corr: sil === 'both' ? 1 : 0, refRangeDb: 0, candRangeDb: 0, silence: sil };
  let muR = 0, muC = 0, mnR = mR, mnC = mC, vR = 0, vC = 0, cov = 0;
  for (let i = 0; i < cnt; i++) {
    dR[i] = Math.max(dR[i], mR - 40); dC[i] = Math.max(dC[i], mC - 40);
    if (dR[i] < mnR) mnR = dR[i]; if (dC[i] < mnC) mnC = dC[i];
    muR += dR[i]; muC += dC[i];
  }
  muR /= cnt; muC /= cnt;
  for (let i = 0; i < cnt; i++) { const x = dR[i] - muR, y = dC[i] - muC; vR += x * x; vC += y * y; cov += x * y; }
  const fR = Math.sqrt(vR / cnt) < 0.5, fC = Math.sqrt(vC / cnt) < 0.5;
  const corr = fR && fC ? 1 : fR || fC ? 0 : cov / Math.sqrt(vR * vC);
  return { score: r4(clamp01(corr)), corr: r4(corr), refRangeDb: r4(mR - mnR), candRangeDb: r4(mC - mnC), silence: 'none' };
}

function evalOnset(oR, oC, s0, s1, sil) {
  if (sil !== 'none') return { score: sil === 'both' ? 1 : 0, corr: sil === 'both' ? 1 : 0, silence: sil };
  let num = 0, nR = 0, nC = 0, mxR = 0, mxC = 0;
  for (let i = s0; i < s1; i++) { const r = oR[i], c = oC[i]; num += r * c; nR += r * r; nC += c * c; if (r > mxR) mxR = r; if (c > mxC) mxC = c; }
  const aR = mxR >= ONSET_MIN, aC = mxC >= ONSET_MIN;
  if (!aR && !aC) return { score: 1, corr: 1, silence: 'none' };
  if (!aR || !aC) return { score: 0, corr: 0, silence: 'none' };
  const corr = nR > 0 && nC > 0 ? num / Math.sqrt(nR * nC) : 0;
  return { score: r4(clamp01(corr)), corr: r4(corr), silence: 'none' };
}

function comparePcm(ref, cand, refPath = 'ref', candPath = 'cand') {
  const n = Math.min(ref.length, cand.length);
  const nFrames = n >= FFT_N ? Math.floor((n - FFT_N) / HOP) + 1 : (n > 0 ? 1 : 0);
  const timScore = new Float32Array(nFrames), chrScore = new Float32Array(nFrames);
  const timMask = new Uint8Array(nFrames), chrMask = new Uint8Array(nFrames);
  const bassR = new Float32Array(nFrames), bassC = new Float32Array(nFrames);
  const re = new Float64Array(FFT_N), im = new Float64Array(FFT_N), mA = new Float64Array(3), mB = new Float64Array(3);
  const bR = new Float64Array(BANDS), bC = new Float64Array(BANDS), tR = new Float64Array(BANDS), tC = new Float64Array(BANDS);
  const cR = new Float64Array(12), cC = new Float64Array(12);
  for (let f = 0; f < nFrames; f++) {
    const off = f * HOP;
    analyzeFrame(ref, n, off, re, im, bR, cR, tR, mA);
    analyzeFrame(cand, n, off, re, im, bC, cC, tC, mB);
    bassR[f] = mA[1]; bassC[f] = mB[1];
    const tA = mA[0] >= SILENCE_RMS, tB = mB[0] >= SILENCE_RMS;
    if (tA || tB) { timMask[f] = 1; timScore[f] = tA && tB ? cosine(tR, tC) : 0; }
    if (mA[2] || mB[2]) { chrMask[f] = 1; chrScore[f] = mA[2] && mB[2] ? cosine(cR, cC) : 0; }
  }
  const onsetR = computeOnset(ref, n), onsetC = computeOnset(cand, n);
  const summarize = (s0, s1) => {
    const sil = silState(rmsOf(ref, s0, s1) >= SILENCE_RMS, rmsOf(cand, s0, s1) >= SILENCE_RMS);
    const f0 = Math.min(nFrames, Math.ceil(s0 / HOP)), f1 = Math.max(f0, Math.min(nFrames, Math.floor(s1 / HOP) + (s1 === n ? 1 : 0)));
    let tSum = 0, tCnt = 0, cSum = 0, cCnt = 0;
    for (let f = f0; f < f1; f++) { if (timMask[f]) { tSum += timScore[f]; tCnt++; } if (chrMask[f]) { cSum += chrScore[f]; cCnt++; } }
    const timbre = sil !== 'none' ? { score: sil === 'both' ? 1 : 0, silence: sil } : { score: r4(tCnt ? tSum / tCnt : 1), silence: tCnt ? 'none' : 'both' };
    const chroma = sil !== 'none' ? { score: sil === 'both' ? 1 : 0, silence: sil } : { score: r4(cCnt ? cSum / cCnt : 1), silence: cCnt ? 'none' : 'both' };
    const bassDynamics = evalBass(bassR, bassC, f0, f1);
    const onset = evalOnset(onsetR, onsetC, Math.min(onsetR.length, Math.floor(s0 / ON_HOP)), Math.min(onsetR.length, Math.ceil(s1 / ON_HOP)), sil);
    return { silence: sil, score: r4((timbre.score + chroma.score + bassDynamics.score + onset.score) / 4), timbre, chroma, bassDynamics, onset };
  };
  const segLen = SEG_S * SR, segments = [];
  for (let s0 = 0, idx = 0; s0 < n; s0 += segLen, idx++) {
    const s1 = Math.min(n, s0 + segLen);
    segments.push({ index: idx, startSeconds: r4(s0 / SR), endSeconds: r4(s1 / SR), ...summarize(s0, s1) });
  }
  const eS = silState(ref.length > 0, cand.length > 0), eq = ref.length === cand.length ? 1 : 0;
  return {
    sampleRate: SR, segmentSeconds: SEG_S,
    reference: { path: refPath, seconds: r4(ref.length / SR), rmsDb: db(rmsOf(ref, 0, ref.length)) },
    candidate: { path: candPath, seconds: r4(cand.length / SR), rmsDb: db(rmsOf(cand, 0, cand.length)) },
    alignedSeconds: r4(n / SR), durationDiffSeconds: r4((cand.length - ref.length) / SR),
    overall: n > 0 ? summarize(0, n) : { silence: eS, score: eq, timbre: { score: eq, silence: eS }, chroma: { score: eq, silence: eS }, bassDynamics: { score: eq, corr: eq, refRangeDb: 0, candRangeDb: 0, silence: eS }, onset: { score: eq, corr: eq, silence: eS } },
    segments,
  };
}

function decodeAudio(filePath) {
  const bin = process.env.FFMPEG || 'ffmpeg';
  return new Promise((resolve, reject) => {
    const p = spawn(bin, ['-v', 'error', '-i', filePath, '-vn', '-ac', '1', '-ar', String(SR), '-f', 'f32le', 'pipe:1'], { stdio: ['ignore', 'pipe', 'pipe'] });
    const chunks = []; let total = 0, err = '';
    p.stdout.on('data', (c) => { chunks.push(c); total += c.length; });
    p.stderr.on('data', (c) => { err += c; });
    p.on('error', (e) => reject(new Error(`ffmpeg spawn failed (${bin}): ${e.message}`)));
    p.on('close', (code) => {
      if (code !== 0) return reject(new Error(`ffmpeg exit ${code}: ${err.trim() || filePath}`));
      const out = new Uint8Array(total - (total % 4));
      for (let i = 0, off = 0; i < chunks.length && off < out.length; i++) { const take = Math.min(chunks[i].length, out.length - off); out.set(chunks[i].subarray(0, take), off); off += take; }
      resolve(new Float32Array(out.buffer));
    });
  });
}

const synth = (sec, fn) => { const n = Math.round(sec * SR), o = new Float32Array(n); for (let i = 0; i < n; i++) o[i] = fn(i / SR); return o; };
function runSelfTest() {
  const click = (t, off = 0.1) => { const x = (((t - off) % 0.5) + 0.5) % 0.5; return x < 0.008 ? 0.6 * (0.5 - 0.5 * Math.cos((2 * Math.PI * x) / 0.008)) * Math.sin(2 * Math.PI * 2400 * x) : 0; };
  const tone = (freq, sgn = 1, off = 0.1) => synth(32, (t) => 0.25 * Math.sin(2 * Math.PI * freq * t) + 0.18 * (0.5 + sgn * 0.35 * Math.sin(2 * Math.PI * 0.5 * t)) * Math.sin(2 * Math.PI * 65 * t) + click(t, off));
  const base = tone(220), silence = new Float32Array(32 * SR), t0 = performance.now();
  const cId = comparePcm(base, base), cSc = comparePcm(base, base.map((x) => x * 0.25)), cOct = comparePcm(base, tone(440));
  const cPc = comparePcm(base, tone(261.63)), cBa = comparePcm(base, tone(220, -1)), cOn = comparePcm(base, tone(220, 1, 0.22));
  const cSS = comparePcm(silence, silence), cST = comparePcm(silence, base);
  const checks = [
    ['identical', cId.overall.score === 1 && cId.segments.length === 2, cId.overall.score],
    ['gain_invariant', cSc.overall.score > 0.99, cSc.overall.score],
    ['octave_chroma_vs_timbre', cOct.overall.chroma.score > 0.9 && cOct.overall.timbre.score < 0.85, `${cOct.overall.chroma.score}/${cOct.overall.timbre.score}`],
    ['diff_pitch_class', cPc.overall.chroma.score < cId.overall.chroma.score - 0.3, cPc.overall.chroma.score],
    ['antiphase_bass', cBa.overall.bassDynamics.score === 0 && cBa.overall.bassDynamics.corr < -0.9, cBa.overall.bassDynamics.corr],
    ['shifted_clicks', cOn.overall.onset.score < 0.1, cOn.overall.onset.score],
    ['silence_vs_silence', cSS.overall.silence === 'both' && cSS.overall.score === 1, cSS.overall.score],
    ['silence_vs_tone', cST.overall.silence === 'ref_only' && cST.overall.score === 0, cST.overall.score],
  ].map(([name, pass, value]) => ({ name, pass, value }));
  const ok = checks.every((c) => c.pass);
  console.log(JSON.stringify({ selfTest: true, ok, elapsedMs: Math.round(performance.now() - t0), checks }, null, 2));
  process.exitCode = ok ? 0 : 1;
}

const args = process.argv.slice(2);
if (args.length === 1 && args[0] === '--self-test') runSelfTest();
else if (args.length !== 2) { console.error(JSON.stringify({ error: 'Usage: audio-compare.mjs <reference.wav> <candidate.wav> | --self-test' })); process.exitCode = 2; }
else {
  try { const [ref, cand] = await Promise.all([decodeAudio(args[0]), decodeAudio(args[1])]); console.log(JSON.stringify(comparePcm(ref, cand, args[0], args[1]), null, 2)); }
  catch (e) { console.error(JSON.stringify({ error: e.message })); process.exitCode = 1; }
}
