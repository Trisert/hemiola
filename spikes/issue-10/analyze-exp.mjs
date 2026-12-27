// Experimental HSP1 partial analyzer for issue #10.
// Defaults replicate scripts/analyze-partials.mjs on base b5d8ad6. Noise is disabled for this study.
// Supports evaluating shorter bass windows and predictive matching separately.
import { spawnSync } from 'node:child_process';
import { statSync } from 'node:fs';

const SR = 24000;
const HOP = 240;
const TAU = 2 * Math.PI;
// Match scripts/analyze-partials.mjs and rust/src/render_plan/sampler/spectral.rs BANDS.
const EDGES = [90, 450, 850, 1500, 2400, 3700, 5500, 8000, 11200];
const bandOf = (hz) => {
  if (hz < EDGES[0] || hz >= EDGES[8]) return -1;
  let j = 0;
  while (j < 7 && hz >= EDGES[j + 1]) j++;
  return j;
};
// Near 90 Hz only part of a tracked sinusoid's Hann lobe was counted.
// Integrate that fraction on the same zero-padded grid before subtraction.
function lowFraction(freq, n = 4096, width = 2400) {
  const sinc = (x) => (Math.abs(x) < 1e-9 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x));
  let fraction = 0;
  for (let k = Math.ceil(EDGES[0] * n / SR); k < Math.round(225 * n / SR); k++) {
    const u = (k - freq * n / SR) * width / n;
    const response = sinc(u) + 0.5 * (sinc(u - 1) + sinc(u + 1));
    fraction += response * response * width / (1.5 * n);
  }
  return Math.min(1, fraction);
}

export function decodeAudio(file) {
  if (!statSync(file).isFile()) throw Error(`not a file: ${file}`);
  const r = spawnSync(
    process.env.FFMPEG || 'ffmpeg',
    ['-v', 'error', '-protocol_whitelist', 'file,pipe', '-i', file, '-vn', '-t', '900.01', '-ac', '2', '-ar', String(SR), '-f', 'f32le', 'pipe:1'],
    { maxBuffer: 180000000 },
  );
  if (r.error || r.status) throw Error(String(r.error || r.stderr));
  return new Float32Array(r.stdout.buffer, r.stdout.byteOffset, r.stdout.length / 4);
}

function summarizeLowPeaks(peaks, energy, n, width) {
  const begin = Math.max(2, Math.round(20 * n / SR));
  const end = Math.round(225 * n / SR);
  let sum = 0;
  let topP = 0;
  for (let k = begin; k < end; k++) {
    sum += energy[k];
    if (energy[k] > topP) topP = energy[k];
  }
  let pkP = 0;
  let pkF = 0;
  for (const p of peaks) {
    if (p.power > pkP) {
      pkP = p.power;
      pkF = p.freq;
    }
  }
  let nearE = 0;
  if (pkF > 0) {
    const lobeHalf = (2 * SR) / width;
    for (let k = begin; k < end; k++) {
      if (Math.abs((k * SR) / n - pkF) <= lobeHalf) nearE += energy[k];
    }
  }
  const bandE = (sum * width) / (1.5 * n);
  return {
    peaks,
    f: pkF,
    p: pkP,
    topP,
    nearFrac: sum > 0 ? nearE / sum : 0,
    conc: bandE > 0 ? topP / bandE : 0,
  };
}

function makeSpectrum(x, n, width) {
  const re = new Float64Array(n);
  const im = re.slice();
  const co = re.map((_, i) => Math.cos(i * TAU / n));
  const si = re.map((_, i) => -Math.sin(i * TAU / n));
  const win = re.map((_, i) => (i < width ? 0.5 - 0.5 * Math.cos(i * TAU / width) : 0));
  const rev = new Uint32Array(n);
  for (let i = 1; i < n; i++) rev[i] = (rev[i >> 1] >> 1) | ((i & 1) * n / 2);
  const left = re.slice(), right = re.slice(), energy = re.slice(), phase = re.slice(), prev = re.slice();
  return (center, min, max, peaks, noise, wantStats = false) => {
    const start = center - width / 2;
    for (let i = 0; i < n; i++) {
      const j = 2 * (start + i);
      re[rev[i]] = win[i] * (x[j] || 0);
      im[rev[i]] = win[i] * (x[j + 1] || 0);
    }
    for (let h = 1; h < n; h *= 2) {
      for (let j = 0; j < n; j += 2 * h) {
        for (let k = 0; k < h; k++) {
          const l = j + k, r = l + h, w = k * n / (h * 2);
          const a = re[r] * co[w] - im[r] * si[w];
          const b = re[r] * si[w] + im[r] * co[w];
          re[r] = re[l] - a;
          re[l] += a;
          im[r] = im[l] - b;
          im[l] += b;
        }
      }
    }
    const begin = Math.max(2, Math.round(min * n / SR));
    const end = Math.round(max * n / SR);
    const scale = 2 / width;
    for (let k = begin - 1; k <= end; k++) {
      const a = (re[k] + re[n - k]) * scale;
      const b = (im[k] - im[n - k]) * scale;
      const c = (im[k] + im[n - k]) * scale;
      const d = (re[n - k] - re[k]) * scale;
      left[k] = a * a + b * b;
      right[k] = c * c + d * d;
      energy[k] = (left[k] + right[k]) * 0.5;
      prev[k] = phase[k];
      phase[k] = Math.atan2(b + d, a + c);
    }
    for (let k = begin; k < end; k++) {
      const hz = k * SR / n;
      if (noise) {
        const band = bandOf(hz);
        if (band >= 0) noise[band] += energy[k] * width / (1.5 * n);
      }
      if (energy[k] < 1e-8 || energy[k] < energy[k - 1] || energy[k] <= energy[k + 1]) continue;
      const l = Math.log(energy[k - 1] + 1e-20);
      const m = Math.log(energy[k]);
      const u = Math.log(energy[k + 1] + 1e-20);
      const delta = 0.5 * (l - u) / (l + u - 2 * m);
      const freq = (k + delta) * SR / n;
      let err = (phase[k] - prev[k]) / TAU - freq * HOP / SR;
      err -= Math.round(err);
      const hzInst = freq + err * SR / HOP;
      const amp = Math.exp(-0.125 * (l - u) * delta);
      if (freq < 24 || freq > 11200) continue;
      peaks.push({ freq, inst: hzInst, l: Math.sqrt(left[k]) * amp, r: Math.sqrt(right[k]) * amp, power: energy[k] * amp * amp });
    }
    return wantStats ? summarizeLowPeaks(peaks, energy, n, width) : null;
  };
}

const db = (v) => Math.max(0, Math.min(255, Math.round(240 + 50 * Math.log10(v + 1e-10))));
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

function predictFreq(p, mode, glideVel = null) {
  if (mode === 'baseline') return p.freq;
  const maxStep = Math.min(60, 0.25 * p.freq);
  if (mode === 'pred-vel') {
    // Damped 1-step linear velocity extrapolation from prior matched frame.
    const dv = p.hasVel ? clamp(0.85 * p.vel, -maxStep, maxStep) : 0;
    return clamp(p.freq + dv, 24, 11200);
  }
  if (mode === 'glide-match') {
    // On confirmed monocomponent glide frames, fall back to the short-window
    // frame-to-frame glide slope when a partial has no tracked velocity yet.
    const vel = p.hasVel ? 0.85 * p.vel : (glideVel !== null ? glideVel : 0);
    const dv = clamp(vel, -maxStep, maxStep);
    return clamp(p.freq + dv, 24, 11200);
  }
  if (mode === 'pred-vel-ema') {
    // Exponentially smoothed velocity extrapolation with conservative damping.
    const dv = p.hasVel ? clamp(0.9 * p.vel, -maxStep, maxStep) : 0;
    return clamp(p.freq + dv, 24, 11200);
  }
  if (mode === 'pred-vel-inst') {
    // Use tracked velocity when available; on first post-birth hop use clamped instantaneous-frequency slope hint.
    if (p.hasVel) {
      return clamp(p.freq + clamp(0.85 * p.vel, -maxStep, maxStep), 24, 11200);
    }
    const instDiff = Number.isFinite(p.inst) ? p.inst - p.freq : 0;
    const gate = Math.max(12, 0.18 * p.freq);
    const dv = Math.abs(instDiff) <= gate ? 0.5 * instDiff : 0;
    return clamp(p.freq + dv, 24, 11200);
  }
  throw Error(`unknown mode: ${mode}`);
}

/**
 * Analyze stereo interleaved 24 kHz Float32Array into an HSP1 Buffer.
 * Options:
 *   lowN: FFT size for low band (default 4096)
 *   lowWidth: Hann window length for low band (default 2400 = 100 ms)
 *   mode: 'baseline' | 'pred-vel' | 'pred-vel-ema' | 'pred-vel-inst'
 *   maxPeaks: 4..48 (default 40)
 *   minSepLow: optional peak suppression Hz below 220 Hz (default 11)
 *   adaptive: optional 'glide-win' | 'glide-win+pred' | 'glide-win+match' | 'glide-win+match+lead'
 *   lowShortWidth: short Hann window for adaptive glide mode (default 720 = 30 ms)
 */
export function analyzePcm(x, opts = {}) {
  const {
    lowN = 4096,
    lowWidth = 2400,
    mode = 'baseline',
    maxPeaks: K = 40,
    minSepLow = 11,
    adaptive = null,
    lowShortWidth = 720,
  } = opts;
  if (lowWidth % 2 !== 0 || lowWidth <= 0 || lowWidth > lowN) {
    throw Error(`invalid lowWidth=${lowWidth} for lowN=${lowN}`);
  }
  if (adaptive && (lowShortWidth % 2 !== 0 || lowShortWidth <= 0 || lowShortWidth >= lowWidth)) {
    throw Error(`invalid lowShortWidth=${lowShortWidth} for lowWidth=${lowWidth}`);
  }
  if (!Number.isInteger(K) || K < 4 || K > 48) {
    throw Error('maxPeaks must be integer in 4..48');
  }
  const frames = Math.ceil(x.length / 2 / HOP);
  if (!frames || frames > 90000) throw Error('duration must be in (0,900] seconds');

  const low = makeSpectrum(x, lowN, lowWidth);
  const lowShort = adaptive ? makeSpectrum(x, lowN, lowShortWidth) : null;
  const mid = makeSpectrum(x, 2048, 1200);
  const high = makeSpectrum(x, 1024, 600);

  let lowLongRows = null;
  let lowShortRows = null;
  let useShort = null;
  let coreGlide = null;
  let glideTriggers = 0;

  if (adaptive) {
    lowLongRows = new Array(frames);
    lowShortRows = new Array(frames);
    for (let f = 0; f < frames; f++) {
      const t = f * HOP;
      lowLongRows[f] = low(t, 20, 225, [], null, true);
      lowShortRows[f] = lowShort(t, 20, 225, [], null, true);
    }
    coreGlide = new Uint8Array(frames);
    for (let f = 1; f + 1 < frames; f++) {
      const cur = lowShortRows[f];
      const lng = lowLongRows[f];
      if (cur.p < 1e-6 || lng.p < 1e-7) continue;
      const prev = lowShortRows[f - 1];
      const next = lowShortRows[f + 1];
      if (prev.p < 1e-6 || next.p < 1e-6) continue;
      // Monocomponent glide test: short window concentrates energy into one lobe,
      // beats long window (long window smeared by sweep), and drifts monotonically.
      const gain = cur.topP / lng.topP;
      const dPrev = cur.f - prev.f;
      const dNext = next.f - cur.f;
      const mono =
        Math.sign(dPrev) !== 0 &&
        Math.sign(dPrev) === Math.sign(dNext) &&
        Math.abs(dPrev) >= 2 &&
        Math.abs(dNext) >= 2 &&
        Math.abs(dPrev) <= 45 &&
        Math.abs(dNext) <= 45;
      if (cur.nearFrac >= 0.90 && cur.conc >= 0.70 && gain >= 1.25 && mono) {
        coreGlide[f] = 1;
      }
    }
    useShort = new Uint8Array(coreGlide);
    if (adaptive === 'glide-win+pred+lead' || adaptive === 'glide-win+match+lead') {
      for (let f = 0; f < frames; f++) {
        if (coreGlide[f]) continue;
        const nearCore =
          (f > 0 && coreGlide[f - 1]) ||
          (f + 1 < frames && coreGlide[f + 1]);
        const preCore =
          (f + 1 < frames && coreGlide[f + 1]) ||
          (f + 2 < frames && coreGlide[f + 2]);
        const cur = lowShortRows[f];
        const lng = lowLongRows[f];
        // Pre-onset: long window bleeds energy backward from an upcoming glide while short window is still quiet.
        if (preCore && lng.p >= 1e-7 && cur.topP < 0.5 * lng.topP) {
          useShort[f] = 1;
          continue;
        }
        // Onset/offset edge: single-component short peak still sharper than smeared long window.
        if (nearCore && cur.p >= 1e-6 && lng.p >= 1e-7 && cur.nearFrac >= 0.85 && cur.topP >= 1.15 * lng.topP) {
          useShort[f] = 1;
        }
      }
    }
    for (let f = 0; f < frames; f++) glideTriggers += useShort[f];
  }

  const out = Buffer.alloc(12 + frames * (9 + 5 * K));
  out.write('HSP1');
  out.writeUInt32LE(frames, 4);
  out.writeUInt32LE(x.length / 2, 8);

  let pos = 12;
  let previous = [];
  let num = 0;

  for (let f = 0; f < frames; f++) {
    const peaks = [];
    const noise = new Float64Array(8);
    const t = f * HOP;
    const isGlide = useShort ? useShort[f] === 1 : false;
    const isCore = coreGlide ? coreGlide[f] === 1 : false;
    const useGlideMatch = adaptive === 'glide-win+match' || adaptive === 'glide-win+match+lead';
    const frameMode = useGlideMatch
      ? (isGlide ? 'glide-match' : 'baseline')
      : (adaptive && adaptive !== 'glide-win' ? (isGlide ? 'pred-vel' : 'baseline') : mode);
    let glideVel = null;
    if (useGlideMatch && isGlide && f > 0 && lowShortRows[f - 1].p >= 1e-6 && lowShortRows[f].p >= 1e-6) {
      glideVel = lowShortRows[f].f - lowShortRows[f - 1].f;
    }
    if (useShort) {
      const lowSrc = isGlide ? lowShortRows[f].peaks : lowLongRows[f].peaks;
      const domLow = lowShortRows[f].p;
      // On confirmed monocomponent glide frames, drop tiny short-window Hann sidelobes below -26 dB of dominant.
      const sidelobeFloor = useGlideMatch && isGlide && domLow > 0 ? domLow * 0.0025 : 0;
      for (const p of lowSrc) {
        if (sidelobeFloor && p.power < sidelobeFloor) continue;
        peaks.push({ ...p });
      }
    } else {
      low(t, 20, 225, peaks, noise);
    }
    mid(t, 225, 1450, peaks, noise);
    high(t, 1450, 11200, peaks, noise);
    peaks.sort((a, b) => b.power - a.power);

    const chosen = [];
    for (const a of peaks) {
      if (chosen.length === K || a.power < peaks[0].power * 0.000045) break;
      const sep = a.freq < 220 ? minSepLow : a.freq < 1450 ? 21 : 44;
      if (chosen.some((p) => Math.abs(p.freq - a.freq) < sep)) continue;

      let dist = 1;
      let id = 255;
      const freqGate = (useGlideMatch && isCore && a.freq < 225)
        ? Math.max(18, a.freq * 0.08)
        : Math.max(12, a.freq * 0.032);
      for (let i = 0; i < previous.length; i++) {
        const p = previous[i];
        if (p.used) continue;
        const pf = predictFreq(p, frameMode, a.freq < 225 ? glideVel : null);
        const d = Math.abs(pf - a.freq) / freqGate + 0.055 * Math.abs(Math.log(p.power / a.power));
        if (d < dist) {
          dist = d;
          id = i;
        }
      }

      if (id !== 255) {
        const p = previous[id];
        p.used = true;
        const rawVel = a.freq - p.freq;
        if (frameMode === 'pred-vel-ema' && p.hasVel) {
          a.vel = 0.65 * rawVel + 0.35 * p.vel;
        } else {
          a.vel = rawVel;
        }
        a.hasVel = true;
      } else {
        a.vel = 0;
        a.hasVel = false;
      }

      let hz = a.freq;
      if (id !== 255 && Math.abs(a.inst - a.freq) < Math.max(4, a.freq * 0.012)) {
        hz = 0.25 * a.freq + 0.75 * a.inst;
      }
      a.id = id;
      a.pitch = Math.max(1, Math.min(65535, Math.round(6000 * Math.log2(hz / 16))));
      chosen.push(a);

      if (Math.abs(a.freq - EDGES[0]) < 30) {
        noise[0] -= a.power * lowFraction(a.freq, lowN, isGlide ? lowShortWidth : lowWidth);
      } else {
        const j = bandOf(a.freq);
        if (j >= 0) noise[j] -= a.power;
      }
    }

    out[pos++] = chosen.length;
    num += chosen.length;
    for (let j = 0; j < 8; j++) out[pos++] = db(Math.sqrt(Math.max(0, noise[j]) * 0.5));
    for (const p of chosen) {
      out[pos++] = p.id;
      out.writeUInt16LE(p.pitch, pos);
      pos += 2;
      out[pos++] = db(p.l);
      out[pos++] = db(p.r);
    }
    previous = chosen;
  }

  return { hsp: out.subarray(0, pos), frames, partials: num, glideTriggers };
}

export function validateHsp(b) {
  if (b.length < 12 || b.length > 24 * 1024 * 1024 || b.subarray(0, 4).toString() !== 'HSP1') {
    throw Error('bad spectral header');
  }
  const count = b.readUInt32LE(4);
  const len = b.readUInt32LE(8);
  if (count === 0 || count > 90000 || Math.ceil(len / HOP) !== count) {
    throw Error('bad spectral duration');
  }
  let off = 12;
  let prev = 0;
  for (let r = 0; r < count; r++) {
    if (off + 9 > b.length) throw Error('missing spectral row');
    const n = b[off];
    off += 9;
    if (n > 48) throw Error('too many partials');
    if (off + n * 5 > b.length) throw Error('truncated spectral row');
    let used = 0n;
    for (let i = 0; i < n; i++) {
      const id = b[off + i * 5];
      const pitch = b.readUInt16LE(off + i * 5 + 1);
      if (id !== 255) {
        if (id >= prev || (used & (1n << BigInt(id))) !== 0n) {
          throw Error(`invalid partial link at frame ${r}: id=${id} prev=${prev}`);
        }
        used |= 1n << BigInt(id);
      }
      if (pitch > 57000) throw Error(`partial outside frequency limit at frame ${r}: pitch=${pitch}`);
    }
    prev = n;
    off += n * 5;
  }
  if (off !== b.length) throw Error('trailing spectral data');
  return { count, len };
}

export function parseHsp(b) {
  const { count, len } = validateHsp(b);
  const rows = [];
  let off = 12;
  for (let r = 0; r < count; r++) {
    const n = b[off];
    const noise = Array.from(b.subarray(off + 1, off + 9));
    off += 9;
    const partials = [];
    for (let i = 0; i < n; i++) {
      const id = b[off];
      const pitch = b.readUInt16LE(off + 1);
      const l = b[off + 3];
      const rGain = b[off + 4];
      off += 5;
      partials.push({
        id,
        pitch,
        freq: 16 * 2 ** (pitch / 6000),
        l: l === 0 ? 0 : 10 ** ((l - 240) / 50),
        r: rGain === 0 ? 0 : 10 ** ((rGain - 240) / 50),
      });
    }
    rows.push({ noise, partials });
  }
  return { count, len, rows };
}

// Deterministic JS mirror of rust/src/render_plan/sampler/spectral.rs::render (at 48 kHz, noise=0 control).
// Used for fast transient/phase-reset scoring; evaluate.mjs also cross-checks key cases via real HEM_BIN.
export function renderHsp48k(b, { side = 0, width = 0.65, noise = 0.0, tilt = 0.0 } = {}) {
  const { count, len, rows } = parseHsp(b);
  const sr48 = 48000;
  const hop48 = 480;
  const total = len * 2;
  const out = new Float32Array(total);
  const gains = new Float64Array(256);
  for (let j = 1; j < 256; j++) gains[j] = 10 ** ((j - 240) / 50);

  let seed = 12478593 >>> 0;
  const rand = () => {
    let x = seed;
    x ^= (x << 13) >>> 0;
    x ^= x >>> 17;
    x ^= (x << 5) >>> 0;
    seed = x >>> 0;
    return seed / 4294967296 - 0.5;
  };

  const segment = (start, dstLen, a, bb) => {
    const step = (a.freq + bb.freq) * 0.5 / sr48;
    const sn = Math.sin(step * TAU);
    const cs = Math.cos(step * TAU);
    let y = Math.sin(a.phase * TAU);
    let x = Math.cos(a.phase * TAU);
    let amp = a.amp;
    const inc = (bb.amp - a.amp) / hop48;
    for (let i = 0; i < dstLen; i++) {
      out[start + i] += amp * y;
      const nx = x * cs - y * sn;
      y = x * sn + y * cs;
      x = nx;
      amp += inc;
    }
    const ph = a.phase + step * hop48;
    return ph - Math.floor(ph);
  };

  let prev = [];
  for (let h = 0; h < count; h++) {
    const start = h * hop48;
    const dstLen = Math.min(hop48, total - start);
    const row = rows[h];
    const used = new Uint8Array(prev.length);
    const next = [];
    for (const p of row.partials) {
      const f = p.freq;
      const lg = side === 0 ? p.l : p.r;
      const center = (p.l + p.r) * 0.5;
      const amp = (center + (lg - center) * width) * (f / 440) ** (tilt / 6.0206);
      let a;
      if (p.id === 255) {
        const phase = rand();
        const spread = rand() * width * Math.max(0, Math.min(1, (f - 100) / 900));
        a = { freq: f, phase: phase + side * spread, amp: 0 };
      } else {
        used[p.id] = 1;
        a = prev[p.id];
      }
      const bb = { freq: f, phase: 0, amp };
      bb.phase = segment(start, dstLen, a, bb);
      next.push(bb);
    }
    for (let j = 0; j < prev.length; j++) {
      if (!used[j]) {
        segment(start, dstLen, prev[j], { freq: prev[j].freq, phase: prev[j].phase, amp: 0 });
      }
    }
    prev = next;
  }
  // Ignore noise unless requested (default 0.0 for deterministic sinusoidal/transient evaluation).
  if (noise !== 0) {
    throw Error('noise synthesis is only verified via real HEM_BIN');
  }
  for (let k = 0; k < Math.min(240, total); k++) {
    out[total - 1 - k] *= k / 240;
  }
  return out;
}
