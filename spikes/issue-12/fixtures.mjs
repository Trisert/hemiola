// Original deterministic synthetic fixture generator for transient/sustained separation.
// Includes: leading silence, isolated impulses & damped bursts, sustained harmonic tone,
// overlapping transient+sustained passage, harmonic decay tail, and trailing silence.

export const DEFAULT_SAMPLE_RATE = 48000;

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function addImpulseBurst(target, start, sampleRate, peak, decayMs, rng) {
  // Single-sample Dirac transient spike plus a short broadband damped tail.
  if (start >= 0 && start < target.length) {
    target[start] += peak;
  }
  const len = Math.max(1, Math.round((decayMs * sampleRate) / 1000));
  const tau = (decayMs * 0.22 * sampleRate) / 1000;
  for (let i = 1; i < len && start + i < target.length; i++) {
    const noise = rng() * 2 - 1;
    target[start + i] += peak * 0.45 * Math.exp(-i / tau) * noise;
  }
}

function addHarmonicTone(target, start, duration, sampleRate, peak, freqs, fadeInMs, fadeOutMs, tailDecayMs = 0) {
  const fadeIn = Math.max(1, Math.round((fadeInMs * sampleRate) / 1000));
  const fadeOut = Math.max(1, Math.round((fadeOutMs * sampleRate) / 1000));
  const tailTau = tailDecayMs > 0 ? (tailDecayMs * sampleRate) / 1000 : 0;
  const end = Math.min(target.length, start + duration);
  const weightSum = freqs.reduce((acc, [, w]) => acc + w, 0);

  for (let i = start; i < end; i++) {
    const n = i - start;
    const t = n / sampleRate;
    let env = 1;
    if (n < fadeIn) {
      env = 0.5 - 0.5 * Math.cos((Math.PI * n) / fadeIn);
    } else if (tailTau > 0) {
      env = Math.exp(-(n - fadeIn) / tailTau);
      const remain = end - 1 - i;
      if (remain < fadeOut) {
        env *= 0.5 - 0.5 * Math.cos((Math.PI * remain) / fadeOut);
      }
    } else {
      const remain = end - 1 - i;
      if (remain < fadeOut) {
        env = 0.5 - 0.5 * Math.cos((Math.PI * remain) / fadeOut);
      }
    }
    let s = 0;
    for (const [hz, w] of freqs) {
      s += w * Math.sin(2 * Math.PI * hz * t);
    }
    target[i] += (peak * env * s) / weightSum;
  }
}

export function generateSyntheticFixture(sampleRate = DEFAULT_SAMPLE_RATE) {
  if (!Number.isInteger(sampleRate) || sampleRate < 16000 || sampleRate > 96000) {
    throw new RangeError(`sampleRate must be an integer in [16000, 96000], got ${sampleRate}`);
  }
  const sec = (s) => Math.round(s * sampleRate);
  const length = sec(3.0);

  const refTransient = new Float64Array(length);
  const refSustained = new Float64Array(length);
  const rng = mulberry32(0x12c0ffee);

  const regions = {
    leadingSilence: [0, sec(0.25)],
    isolatedImpulses: [sec(0.25), sec(0.95)],
    sustainedOnly: [sec(1.05), sec(1.65)],
    overlap: [sec(1.65), sec(2.25)],
    decayTail: [sec(2.25), sec(2.70)],
    trailingSilence: [sec(2.75), length],
  };

  // Region 1: isolated pure Dirac impulses + short percussive bursts.
  refTransient[sec(0.35)] += 0.48;
  refTransient[sec(0.55)] -= 0.44;
  addImpulseBurst(refTransient, sec(0.72), sampleRate, 0.42, 10, rng);
  addImpulseBurst(refTransient, sec(0.86), sampleRate, 0.36, 7, rng);

  // Region 2: sustained harmonic complex (A3 + overtones) with smooth cosine fades.
  addHarmonicTone(
    refSustained,
    sec(1.05),
    sec(1.20),
    sampleRate,
    0.34,
    [
      [220, 1.0],
      [440, 0.55],
      [660, 0.32],
      [1100, 0.16],
    ],
    45,
    40,
  );

  // Region 3: overlapping transients during the second half of the sustained chord,
  // plus a harmonic decaying tail that fades smoothly into trailing silence.
  addHarmonicTone(
    refSustained,
    sec(1.65),
    sec(0.60),
    sampleRate,
    0.16,
    [
      [330, 1.0],
      [554.37, 0.65],
    ],
    35,
    25,
  );
  addImpulseBurst(refTransient, sec(1.75), sampleRate, 0.38, 9, rng);
  addImpulseBurst(refTransient, sec(1.92), sampleRate, 0.34, 6, rng);
  refTransient[sec(2.08)] += 0.40;

  // Decaying harmonic tail into trailing silence.
  addHarmonicTone(
    refSustained,
    sec(2.20),
    sec(0.50),
    sampleRate,
    0.30,
    [
      [220, 1.0],
      [440, 0.45],
      [880, 0.15],
    ],
    15,
    40,
    130,
  );

  const mixture = new Float64Array(length);
  for (let i = 0; i < length; i++) {
    mixture[i] = refTransient[i] + refSustained[i];
  }

  return { sampleRate, length, regions, refTransient, refSustained, mixture };
}
