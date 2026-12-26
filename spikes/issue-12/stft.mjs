// Bounded standalone STFT and complementary HPSS-style transient/sustained separation.
// Convention matches rust/src/render_plan/sampler/phase.rs:
// periodic Hann window, N = 2048 default, hop = N / 8, squared overlap sum = 3.

export const DEFAULT_FFT_SIZE = 2048;
export const OVERLAP_DIVISOR = 8;
export const OVERLAP_SUM = 3.0;
export const MIN_FFT_SIZE = 128;
export const MAX_FFT_SIZE = 8192;
export const MAX_SAMPLES = 48000 * 10;
export const MIN_MEDIAN_WINDOW = 3;
export const MAX_MEDIAN_WINDOW = 65;

function assertPowerOfTwo(n, label) {
  if (!Number.isInteger(n) || n < MIN_FFT_SIZE || n > MAX_FFT_SIZE || (n & (n - 1)) !== 0) {
    throw new RangeError(`${label} must be a power of 2 in [${MIN_FFT_SIZE}, ${MAX_FFT_SIZE}], got ${n}`);
  }
}

function assertOddWindow(n, label) {
  if (!Number.isInteger(n) || n < MIN_MEDIAN_WINDOW || n > MAX_MEDIAN_WINDOW || (n & 1) === 0) {
    throw new RangeError(`${label} must be an odd integer in [${MIN_MEDIAN_WINDOW}, ${MAX_MEDIAN_WINDOW}], got ${n}`);
  }
}

export function normalizeOptions(options = {}) {
  const fftSize = options.fftSize ?? DEFAULT_FFT_SIZE;
  assertPowerOfTwo(fftSize, 'fftSize');
  const hopSize = options.hopSize ?? fftSize / OVERLAP_DIVISOR;
  if (!Number.isInteger(hopSize) || hopSize !== fftSize / OVERLAP_DIVISOR) {
    throw new RangeError(`hopSize must equal fftSize / ${OVERLAP_DIVISOR} (${fftSize / OVERLAP_DIVISOR}), got ${hopSize}`);
  }
  const timeWindow = options.timeWindow ?? 17;
  const freqWindow = options.freqWindow ?? 17;
  assertOddWindow(timeWindow, 'timeWindow');
  assertOddWindow(freqWindow, 'freqWindow');

  const power = options.power ?? 2;
  if (!Number.isFinite(power) || power < 0.5 || power > 8) {
    throw new RangeError(`power must be finite in [0.5, 8], got ${power}`);
  }

  return { fftSize, hopSize, timeWindow, freqWindow, power };
}

export function createFFTPlan(fftSize = DEFAULT_FFT_SIZE) {
  assertPowerOfTwo(fftSize, 'fftSize');
  const cos = new Float64Array(fftSize);
  const sin = new Float64Array(fftSize);
  const window = new Float64Array(fftSize);
  const bitRev = new Uint32Array(fftSize);
  const bits = Math.log2(fftSize);

  for (let i = 0; i < fftSize; i++) {
    const angle = (2 * Math.PI * i) / fftSize;
    cos[i] = Math.cos(angle);
    sin[i] = Math.sin(angle);
    // Periodic Hann window: w[i] = 0.5 - 0.5 * cos(2*pi*i/N)
    window[i] = 0.5 - 0.5 * cos[i];

    let x = i;
    let r = 0;
    for (let b = 0; b < bits; b++) {
      r = (r << 1) | (x & 1);
      x >>>= 1;
    }
    bitRev[i] = r;
  }

  return { fftSize, hopSize: fftSize / OVERLAP_DIVISOR, cos, sin, window, bitRev };
}

export function fftInPlace(re, im, plan, inverse = false) {
  const { fftSize: n, cos, sin, bitRev } = plan;
  for (let i = 1; i < n; i++) {
    const j = bitRev[i];
    if (j > i) {
      const tr = re[i];
      const ti = im[i];
      re[i] = re[j];
      im[i] = im[j];
      re[j] = tr;
      im[j] = ti;
    }
  }

  const sign = inverse ? 1 : -1;
  for (let half = 1; half < n; half <<= 1) {
    const step = n / (half << 1);
    const blockSize = half << 1;
    for (let start = 0; start < n; start += blockSize) {
      for (let j = 0; j < half; j++) {
        const tw = j * step;
        const c = cos[tw];
        const s = sign * sin[tw];
        const lo = start + j;
        const hi = lo + half;
        const rx = re[hi];
        const ry = im[hi];
        const tr = rx * c - ry * s;
        const ti = rx * s + ry * c;
        re[hi] = re[lo] - tr;
        im[hi] = im[lo] - ti;
        re[lo] += tr;
        im[lo] += ti;
      }
    }
  }
}

export function hopEnds(length, fftSize, hopSize) {
  const ends = [];
  for (let end = hopSize; end < length + fftSize; end += hopSize) {
    ends.push(end);
  }
  return ends;
}

export function hopBounds(length, fftSize, end) {
  const lo = end < fftSize ? fftSize - end : 0;
  const hi = end > length ? fftSize - (end - length) : fftSize;
  return [lo, hi];
}

export function computeOverlapSum(length, fftSize = DEFAULT_FFT_SIZE) {
  if (!Number.isInteger(length) || length < 0 || length > MAX_SAMPLES) {
    throw new RangeError(`length must be an integer in [0, ${MAX_SAMPLES}], got ${length}`);
  }
  const plan = createFFTPlan(fftSize);
  const { hopSize, window } = plan;
  const sums = new Float64Array(length);
  for (let end = hopSize; end < length + fftSize; end += hopSize) {
    const [lo, hi] = hopBounds(length, fftSize, end);
    const base = end - fftSize;
    for (let j = lo; j < hi; j++) {
      sums[base + j] += window[j] * window[j];
    }
  }
  return sums;
}

export function stftAnalyze(samples, plan) {
  if (!(samples instanceof Float64Array) && !(samples instanceof Float32Array) && !Array.isArray(samples)) {
    throw new TypeError('samples must be Float64Array, Float32Array, or Array');
  }
  const length = samples.length;
  if (length > MAX_SAMPLES) {
    throw new RangeError(`samples.length (${length}) exceeds MAX_SAMPLES (${MAX_SAMPLES})`);
  }
  for (const sample of samples) {
    if (!Number.isFinite(sample)) throw new RangeError('Non-finite STFT input');
  }
  const { fftSize, hopSize, window } = plan;
  const bins = (fftSize >> 1) + 1;
  const ends = hopEnds(length, fftSize, hopSize);
  const frameCount = ends.length;
  const specRe = new Float64Array(frameCount * bins);
  const specIm = new Float64Array(frameCount * bins);
  const mag = new Float64Array(frameCount * bins);
  const re = new Float64Array(fftSize);
  const im = new Float64Array(fftSize);

  for (let f = 0; f < frameCount; f++) {
    const end = ends[f];
    const [lo, hi] = hopBounds(length, fftSize, end);
    const base = end - fftSize;
    re.fill(0);
    im.fill(0);
    for (let j = lo; j < hi; j++) {
      re[j] = window[j] * samples[base + j];
    }
    fftInPlace(re, im, plan, false);
    const offset = f * bins;
    for (let k = 0; k < bins; k++) {
      const rv = re[k];
      const iv = im[k];
      specRe[offset + k] = rv;
      specIm[offset + k] = iv;
      mag[offset + k] = Math.hypot(rv, iv);
    }
  }

  return { length, fftSize, hopSize, bins, frameCount, ends, specRe, specIm, mag };
}

export function stftSynthesize(analysis, plan, mask = null) {
  const { length, fftSize, bins, frameCount, ends, specRe, specIm } = analysis;
  const { window } = plan;
  const out = new Float64Array(length);
  const re = new Float64Array(fftSize);
  const im = new Float64Array(fftSize);
  const norm = 1 / (OVERLAP_SUM * fftSize);
  const half = fftSize >> 1;

  for (let f = 0; f < frameCount; f++) {
    const offset = f * bins;
    for (let k = 0; k < bins; k++) {
      const g = mask ? mask[offset + k] : 1;
      const rv = specRe[offset + k] * g;
      const iv = specIm[offset + k] * g;
      re[k] = rv;
      im[k] = iv;
      if (k > 0 && k < half) {
        re[fftSize - k] = rv;
        im[fftSize - k] = -iv;
      }
    }
    fftInPlace(re, im, plan, true);
    const end = ends[f];
    const [lo, hi] = hopBounds(length, fftSize, end);
    const base = end - fftSize;
    for (let j = lo; j < hi; j++) {
      out[base + j] += window[j] * re[j] * norm;
    }
  }

  return out;
}

function insertionMedian(scratch, count) {
  for (let i = 1; i < count; i++) {
    const key = scratch[i];
    let j = i - 1;
    while (j >= 0 && scratch[j] > key) {
      scratch[j + 1] = scratch[j];
      j--;
    }
    scratch[j + 1] = key;
  }
  return scratch[count >> 1];
}

export function computeComplementaryMasks(mag, frameCount, bins, options) {
  const { timeWindow, freqWindow, power } = normalizeOptions(options);
  const total = frameCount * bins;
  if (!Number.isSafeInteger(frameCount) || frameCount < 0 ||
      !Number.isSafeInteger(bins) || bins < 1 || bins > MAX_FFT_SIZE / 2 + 1 ||
      total > 2_000_000 || total !== mag.length) throw new RangeError('Invalid mask dimensions');
  for (const value of mag) {
    if (!Number.isFinite(value) || value < 0) throw new RangeError('Invalid spectral magnitude');
  }
  const sustainedMask = new Float64Array(total);
  const transientMask = new Float64Array(total);
  if (total === 0) {
    return { sustainedMask, transientMask };
  }

  const timeHalf = timeWindow >> 1;
  const freqHalf = freqWindow >> 1;
  const timeScratch = new Float64Array(timeWindow);
  const freqScratch = new Float64Array(freqWindow);
  const harm = sustainedMask;
  const perc = transientMask;

  // Temporal median enhances sustained (harmonic) components.
  for (let k = 0; k < bins; k++) {
    for (let f = 0; f < frameCount; f++) {
      let c = 0;
      for (let d = -timeHalf; d <= timeHalf; d++) {
        const fi = f + d;
        timeScratch[c++] = fi >= 0 && fi < frameCount ? mag[fi * bins + k] : 0;
      }
      harm[f * bins + k] = insertionMedian(timeScratch, c);
    }
  }

  // Spectral median enhances transient (broadband percussive) components.
  for (let f = 0; f < frameCount; f++) {
    const offset = f * bins;
    for (let k = 0; k < bins; k++) {
      let c = 0;
      for (let d = -freqHalf; d <= freqHalf; d++) {
        const ki = k + d;
        freqScratch[c++] = ki >= 0 && ki < bins ? mag[offset + ki] : 0;
      }
      perc[offset + k] = insertionMedian(freqScratch, c);
    }
  }

  // Exact complementary Wiener masks: sustainedMask[i] + transientMask[i] === 1.
  for (let i = 0; i < total; i++) {
    const scale = Math.max(harm[i], perc[i]);
    const hp = scale ? Math.pow(harm[i] / scale, power) : 0;
    const pp = scale ? Math.pow(perc[i] / scale, power) : 0;
    const ms = scale ? hp / (hp + pp) : 0.5;
    sustainedMask[i] = ms;
    transientMask[i] = 1 - ms;
  }

  return { sustainedMask, transientMask };
}

export function separateTransientSustained(samples, options = {}) {
  const opts = normalizeOptions(options);
  const plan = createFFTPlan(opts.fftSize);
  const analysis = stftAnalyze(samples, plan);
  const { sustainedMask, transientMask } = computeComplementaryMasks(
    analysis.mag,
    analysis.frameCount,
    analysis.bins,
    opts,
  );
  const sustained = stftSynthesize(analysis, plan, sustainedMask);
  const transient = stftSynthesize(analysis, plan, transientMask);

  return {
    options: opts,
    plan,
    analysis,
    sustainedMask,
    transientMask,
    sustained,
    transient,
  };
}
