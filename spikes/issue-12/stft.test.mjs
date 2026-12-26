import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_FFT_SIZE,
  OVERLAP_SUM,
  computeComplementaryMasks,
  computeOverlapSum,
  createFFTPlan,
  separateTransientSustained,
  stftAnalyze,
  stftSynthesize,
} from './stft.mjs';
import { generateSyntheticFixture } from './fixtures.mjs';
import {
  maskComplementarityCheck,
  measureIsolatedLeakage,
  measureRegionMetrics,
  pcm16SumCheck,
} from './metrics.mjs';

test('reject invalid samples, masks and dimensions; preserve scale invariance', () => {
  for (const bad of [NaN, Infinity, -Infinity]) {
    assert.throws(() => separateTransientSustained([bad]), RangeError);
    assert.throws(() => pcm16SumCheck([0], [bad], [0]), RangeError);
    assert.throws(() => maskComplementarityCheck([bad], [0]), RangeError);
  }
  assert.throws(() => computeComplementaryMasks([1], 2, 2), RangeError);
  for (const scale of [1e-80, 1, 1e80]) {
    const mag = [1,2,1,1,2,1,1,2,1].map(x => x * scale);
    const m = computeComplementaryMasks(mag,3,3,{timeWindow:3,freqWindow:3,power:8});
    assert.equal(m.sustainedMask[4], 256/257);
    assert.equal(maskComplementarityCheck(m.sustainedMask,m.transientMask).maxComplementError,0);
  }
});
import { readWavPcm16 } from './wav.mjs';

const HERE = resolve(fileURLToPath(new URL('.', import.meta.url)));

test('periodic Hann N/8 squared overlap sum equals 3.0 across edges and interior', () => {
  const N = 2048;
  const step = N / 8;
  const lengths = [0, 1, 2, step - 1, step, step + 1, N - 1, N, N + 1, 2 * N + 13];
  for (const len of lengths) {
    const sums = computeOverlapSum(len, N);
    assert.equal(sums.length, len);
    for (let i = 0; i < len; i++) {
      assert.ok(
        Math.abs(sums[i] - OVERLAP_SUM) < 1e-12,
        `len=${len} sample=${i} got=${sums[i]} expected=${OVERLAP_SUM}`,
      );
    }
  }
});

test('unity STFT round-trip matches input on silence, impulses, edges, and fixture', () => {
  const plan = createFFTPlan(DEFAULT_FFT_SIZE);

  // Silence
  const silence = new Float64Array(4096);
  const sOut = stftSynthesize(stftAnalyze(silence, plan), plan);
  for (let i = 0; i < sOut.length; i++) {
    assert.equal(sOut[i], 0);
  }

  // Boundary impulses at sample 0, middle, and last sample
  const imp = new Float64Array(2049);
  imp[0] = 0.7;
  imp[1024] = -0.5;
  imp[2048] = 0.6;
  const iOut = stftSynthesize(stftAnalyze(imp, plan), plan);
  let maxErr = 0;
  for (let i = 0; i < imp.length; i++) {
    maxErr = Math.max(maxErr, Math.abs(iOut[i] - imp[i]));
  }
  assert.ok(maxErr < 1e-12, `impulse round-trip maxErr=${maxErr}`);

  // Full synthetic fixture
  const fixture = generateSyntheticFixture(48000);
  const fOut = stftSynthesize(stftAnalyze(fixture.mixture, plan), plan);
  maxErr = 0;
  for (let i = 0; i < fixture.length; i++) {
    maxErr = Math.max(maxErr, Math.abs(fOut[i] - fixture.mixture[i]));
  }
  assert.ok(maxErr < 1e-12, `fixture round-trip maxErr=${maxErr}`);
});

test('silence input stays exact zero through separation', () => {
  const silence = new Float64Array(8192);
  const res = separateTransientSustained(silence);
  for (let i = 0; i < silence.length; i++) {
    assert.equal(res.sustained[i], 0);
    assert.equal(res.transient[i], 0);
  }
});

test('complementary masks sum to 1 and stems sum to mixture within <=2 PCM16 units', () => {
  const fixture = generateSyntheticFixture(48000);
  const sep = separateTransientSustained(fixture.mixture);

  const maskCheck = maskComplementarityCheck(sep.sustainedMask, sep.transientMask);
  assert.ok(maskCheck.maxComplementError <= 1e-12, `maskErr=${maskCheck.maxComplementError}`);
  assert.ok(maskCheck.minMaskValue >= 0 && maskCheck.maxMaskValue <= 1);

  const sumCheck = pcm16SumCheck(fixture.mixture, sep.sustained, sep.transient);
  assert.ok(sumCheck.maxFloatAbsDiff < 1e-12, `floatDiff=${sumCheck.maxFloatAbsDiff}`);
  assert.ok(sumCheck.maxPcm16Diff <= 2, `pcm16Diff=${sumCheck.maxPcm16Diff}`);
  assert.equal(sumCheck.clipped.mixture, 0);
  assert.equal(sumCheck.clipped.sustained, 0);
  assert.equal(sumCheck.clipped.transient, 0);
  assert.equal(sumCheck.clipped.sumOverflow, 0);
});

test('measures low cross-leakage on isolated impulses, sustained tone, tails, and silence', () => {
  const fixture = generateSyntheticFixture(48000);
  const mixSep = separateTransientSustained(fixture.mixture);
  const regions = measureRegionMetrics(fixture, mixSep.sustained, mixSep.transient);

  // Isolated impulse region routes predominantly to transient stem.
  assert.ok(
    regions.isolatedImpulses.leakageIntoOtherDb < -12,
    `impulse leakage=${regions.isolatedImpulses.leakageIntoOtherDb} dB`,
  );
  // Sustained harmonic region routes predominantly to sustained stem.
  assert.ok(
    regions.sustainedOnly.leakageIntoOtherDb < -12,
    `sustained leakage=${regions.sustainedOnly.leakageIntoOtherDb} dB`,
  );
  // Leading and trailing silence stay far below signal floor.
  assert.ok(regions.leadingSilence.transientPeakDb < -100);
  assert.ok(regions.leadingSilence.sustainedPeakDb < -100);
  assert.ok(regions.trailingSilence.transientPeakDb < -60);
  assert.ok(regions.trailingSilence.sustainedPeakDb < -60);
  // Decaying harmonic tail stays predominantly in sustained stem.
  assert.ok(regions.decayTail.sustainedEnergyRatio > 0.7);

  // Isolated reference separation checks.
  const isoT = separateTransientSustained(fixture.refTransient);
  const isoS = separateTransientSustained(fixture.refSustained);
  const leakT = measureIsolatedLeakage(fixture.refTransient, isoT.transient, isoT.sustained);
  const leakS = measureIsolatedLeakage(fixture.refSustained, isoS.sustained, isoS.transient);
  assert.ok(leakT.sirDb > 12, `isolated transient SIR=${leakT.sirDb}`);
  assert.ok(leakS.sirDb > 12, `isolated sustained SIR=${leakS.sirDb}`);
});

test('rejects invalid bounded parameters', () => {
  const x = new Float64Array(512);
  assert.throws(() => separateTransientSustained(x, { fftSize: 1000 }), RangeError);
  assert.throws(() => separateTransientSustained(x, { fftSize: 64 }), RangeError);
  assert.throws(() => separateTransientSustained(x, { fftSize: 16384 }), RangeError);
  assert.throws(() => separateTransientSustained(x, { fftSize: 2048, hopSize: 512 }), RangeError);
  assert.throws(() => separateTransientSustained(x, { timeWindow: 16 }), RangeError);
  assert.throws(() => separateTransientSustained(x, { freqWindow: 1 }), RangeError);
  assert.throws(() => separateTransientSustained(x, { power: 0 }), RangeError);
});

test('CLI writes valid WAV stems and report.json with PCM16 sum <=2 units', () => {
  const cacheBase = join(homedir(), '.cache');
  const tmpDir = mkdtempSync(join(cacheBase, 'hem-12-test-'));
  try {
    execFileSync(process.execPath, [join(HERE, 'cli.mjs'), '--out', tmpDir], {
      stdio: 'pipe',
    });

    const expected = [
      'mixture.wav',
      'ref_transient.wav',
      'ref_sustained.wav',
      'stem_transient.wav',
      'stem_sustained.wav',
      'stem_sum.wav',
      'residual.wav',
      'report.json',
    ];
    for (const name of expected) {
      assert.ok(existsSync(join(tmpDir, name)), `missing ${name}`);
    }

    const mix = readWavPcm16(join(tmpDir, 'mixture.wav'));
    const stemT = readWavPcm16(join(tmpDir, 'stem_transient.wav'));
    const stemS = readWavPcm16(join(tmpDir, 'stem_sustained.wav'));
    const stemSum = readWavPcm16(join(tmpDir, 'stem_sum.wav'));

    assert.equal(mix.sampleRate, 48000);
    assert.equal(mix.pcm16.length, stemT.pcm16.length);
    assert.equal(mix.pcm16.length, stemS.pcm16.length);

    let maxDiff = 0;
    for (let i = 0; i < mix.pcm16.length; i++) {
      const s = stemT.pcm16[i] + stemS.pcm16[i];
      assert.equal(stemSum.pcm16[i], s);
      maxDiff = Math.max(maxDiff, Math.abs(s - mix.pcm16[i]));
    }
    assert.ok(maxDiff <= 2, `WAV PCM16 sum maxDiff=${maxDiff}`);

    const report = JSON.parse(readFileSync(join(tmpDir, 'report.json'), 'utf8'));
    assert.equal(report.listeningPerformed, false);
    assert.equal(report.reconstruction.withinTwoUnits, true);
    assert.ok(report.reconstruction.maxPcm16Diff <= 2);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});
