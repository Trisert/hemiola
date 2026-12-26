// Quantitative audio diagnostics for STFT separation spike (no listening claims).
import { encodePcm16Array, floatToPcm16 } from './wav.mjs';

const DB_FLOOR = -160;

function toDb(ratio) {
  if (!Number.isFinite(ratio) || ratio <= 0) return DB_FLOOR;
  return Math.max(DB_FLOOR, 20 * Math.log10(ratio));
}

export function rangeStats(samples, start = 0, end = samples.length) {
  let peak = 0;
  let sumSq = 0;
  let clipped = 0;
  const n = Math.max(0, end - start);
  for (let i = start; i < end; i++) {
    const v = samples[i];
    const a = Math.abs(v);
    if (a > peak) peak = a;
    if (a > 1.0) clipped++;
    sumSq += v * v;
  }
  const rms = n > 0 ? Math.sqrt(sumSq / n) : 0;
  return {
    samples: n,
    energy: sumSq,
    rms,
    rmsDb: toDb(rms),
    peak,
    peakDb: toDb(peak),
    clipped,
  };
}

export function diffStats(a, b, start = 0, end = a.length) {
  let maxAbs = 0;
  let sumSq = 0;
  const n = Math.max(0, end - start);
  for (let i = start; i < end; i++) {
    const d = a[i] - b[i];
    const ad = Math.abs(d);
    if (ad > maxAbs) maxAbs = ad;
    sumSq += d * d;
  }
  const rms = n > 0 ? Math.sqrt(sumSq / n) : 0;
  return { maxAbs, rms, rmsDb: toDb(rms) };
}

export function pcm16SumCheck(mixture, sustained, transient) {
  if (sustained.length !== mixture.length || transient.length !== mixture.length) throw new RangeError('Stem length mismatch');
  const mixPcm = encodePcm16Array(mixture);
  const sustPcm = encodePcm16Array(sustained);
  const transPcm = encodePcm16Array(transient);

  let maxFloatAbsDiff = 0;
  let sumFloatSqDiff = 0;
  let maxPcm16Diff = 0;
  let sumPcm16SqDiff = 0;
  let sumOverflow = 0;

  const sumPcm = new Int16Array(mixture.length);
  const residualPcm = new Int16Array(mixture.length);

  for (let i = 0; i < mixture.length; i++) {
    const fSum = sustained[i] + transient[i];
    const fDiff = fSum - mixture[i];
    const af = Math.abs(fDiff);
    if (af > maxFloatAbsDiff) maxFloatAbsDiff = af;
    sumFloatSqDiff += fDiff * fDiff;

    const rawIntSum = sustPcm.pcm16[i] + transPcm.pcm16[i];
    const clampedSum = rawIntSum < -32768 ? -32768 : rawIntSum > 32767 ? 32767 : rawIntSum;
    if (clampedSum !== rawIntSum) sumOverflow++;
    sumPcm[i] = clampedSum;

    const iDiff = rawIntSum - mixPcm.pcm16[i];
    residualPcm[i] = iDiff < -32768 ? -32768 : iDiff > 32767 ? 32767 : iDiff;
    const ai = Math.abs(iDiff);
    if (ai > maxPcm16Diff) maxPcm16Diff = ai;
    sumPcm16SqDiff += iDiff * iDiff;
  }

  const n = mixture.length;
  return {
    mixPcm: mixPcm.pcm16,
    sustPcm: sustPcm.pcm16,
    transPcm: transPcm.pcm16,
    sumPcm,
    residualPcm,
    clipped: {
      mixture: mixPcm.clipped,
      sustained: sustPcm.clipped,
      transient: transPcm.clipped,
      sumOverflow,
    },
    maxFloatAbsDiff,
    rmsFloatDiff: n > 0 ? Math.sqrt(sumFloatSqDiff / n) : 0,
    maxPcm16Diff,
    rmsPcm16Diff: n > 0 ? Math.sqrt(sumPcm16SqDiff / n) : 0,
    withinTwoUnits: maxPcm16Diff <= 2 && !mixPcm.clipped && !sustPcm.clipped && !transPcm.clipped,
  };
}

export function maskComplementarityCheck(sustainedMask, transientMask) {
  if (sustainedMask.length !== transientMask.length) throw new RangeError('Mask length mismatch');
  let maxErr = 0;
  let minVal = Infinity;
  let maxVal = -Infinity;
  for (let i = 0; i < sustainedMask.length; i++) {
    const s = sustainedMask[i];
    const t = transientMask[i];
    if (!(s >= 0 && s <= 1 && t >= 0 && t <= 1)) throw new RangeError('Invalid mask value');
    const err = Math.abs(s + t - 1);
    if (err > maxErr) maxErr = err;
    if (s < minVal) minVal = s;
    if (t < minVal) minVal = t;
    if (s > maxVal) maxVal = s;
    if (t > maxVal) maxVal = t;
  }
  return {
    maxComplementError: maxErr,
    minMaskValue: minVal === Infinity ? 0 : minVal,
    maxMaskValue: maxVal === -Infinity ? 0 : maxVal,
  };
}

export function measureRegionMetrics(fixture, sustained, transient) {
  const { regions, refSustained, refTransient, mixture } = fixture;
  const out = {};
  for (const [name, [start, end]] of Object.entries(regions)) {
    const refT = rangeStats(refTransient, start, end);
    const refS = rangeStats(refSustained, start, end);
    const estT = rangeStats(transient, start, end);
    const estS = rangeStats(sustained, start, end);
    const mix = rangeStats(mixture, start, end);

    const tErr = diffStats(transient, refTransient, start, end);
    const sErr = diffStats(sustained, refSustained, start, end);

    out[name] = {
      range: [start, end],
      mixtureRmsDb: mix.rmsDb,
      mixturePeakDb: mix.peakDb,
      transientEnergyRatio: refT.energy > 0 ? estT.energy / refT.energy : null,
      sustainedEnergyRatio: refS.energy > 0 ? estS.energy / refS.energy : null,
      transientRmsDb: estT.rmsDb,
      sustainedRmsDb: estS.rmsDb,
      transientPeakDb: estT.peakDb,
      sustainedPeakDb: estS.peakDb,
      transientErrorVsRefDb: refT.rms > 0 ? toDb(tErr.rms / refT.rms) : null,
      sustainedErrorVsRefDb: refS.rms > 0 ? toDb(sErr.rms / refS.rms) : null,
      leakageIntoOtherDb:
        refT.energy > 0 && refS.energy === 0
          ? 10 * Math.log10(Math.max(estS.energy, 1e-30) / refT.energy)
          : refS.energy > 0 && refT.energy === 0
            ? 10 * Math.log10(Math.max(estT.energy, 1e-30) / refS.energy)
            : null,
    };
  }
  return out;
}

export function measureIsolatedLeakage(refSignal, separatedTarget, separatedOther) {
  const refStats = rangeStats(refSignal);
  const targetStats = rangeStats(separatedTarget);
  const otherStats = rangeStats(separatedOther);
  const retentionDb = refStats.energy > 0 ? 10 * Math.log10(Math.max(targetStats.energy, 1e-30) / refStats.energy) : DB_FLOOR;
  const leakageDb = refStats.energy > 0 ? 10 * Math.log10(Math.max(otherStats.energy, 1e-30) / refStats.energy) : DB_FLOOR;
  const sirDb = targetStats.energy > 0 ? 10 * Math.log10(targetStats.energy / Math.max(otherStats.energy, 1e-30)) : DB_FLOOR;
  return {
    refRmsDb: refStats.rmsDb,
    targetRmsDb: targetStats.rmsDb,
    otherRmsDb: otherStats.rmsDb,
    retentionDb,
    leakageDb,
    sirDb,
  };
}

export function verifyQuantizedDirect(floatSamples) {
  let maxErr = 0;
  for (let i = 0; i < floatSamples.length; i++) {
    const q = floatToPcm16(floatSamples[i]) / 32768;
    const e = Math.abs(q - floatSamples[i]);
    if (e > maxErr) maxErr = e;
  }
  return maxErr;
}
