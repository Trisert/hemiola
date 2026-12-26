#!/usr/bin/env node
// CLI for standalone STFT transient/sustained separation spike (Hemiola issue #12).
// Writes synthetic mixture, isolated references, separated WAV stems, residual, and JSON report.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  DEFAULT_FFT_SIZE,
  OVERLAP_SUM,
  computeOverlapSum,
  separateTransientSustained,
} from './stft.mjs';
import { DEFAULT_SAMPLE_RATE, generateSyntheticFixture } from './fixtures.mjs';
import {
  maskComplementarityCheck,
  measureIsolatedLeakage,
  measureRegionMetrics,
  pcm16SumCheck,
  rangeStats,
} from './metrics.mjs';
import { encodePcm16Array, writeWavAtomic } from './wav.mjs';

function parseArgs(argv) {
  const args = {
    outDir: null,
    sampleRate: DEFAULT_SAMPLE_RATE,
    fftSize: DEFAULT_FFT_SIZE,
    timeWindow: 17,
    freqWindow: 17,
    power: 2,
  };

  for (let i = 0; i < argv.length; i++) {
    const key = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) {
        throw new Error(`Missing value for ${key}`);
      }
      return argv[++i];
    };
    switch (key) {
      case '--out':
        args.outDir = next();
        break;
      case '--sample-rate':
        args.sampleRate = Number(next());
        break;
      case '--fft-size':
        args.fftSize = Number(next());
        break;
      case '--time-window':
        args.timeWindow = Number(next());
        break;
      case '--freq-window':
        args.freqWindow = Number(next());
        break;
      case '--power':
        args.power = Number(next());
        break;
      case '--help':
      case '-h':
        return { help: true };
      default:
        throw new Error(`Unknown argument: ${key}`);
    }
  }
  return args;
}

function usage() {
  return [
    'Usage: node spikes/issue-12/cli.mjs --out <dir> [options]',
    'Options:',
    '  --sample-rate <hz>     Sample rate in [16000, 96000] (default: 48000)',
    '  --fft-size <n>         Power-of-2 FFT size in [128, 8192] (default: 2048)',
    '  --time-window <odd>    Temporal median frames in [3, 65] (default: 17)',
    '  --freq-window <odd>    Spectral median bins in [3, 65] (default: 17)',
    '  --power <p>            Wiener mask exponent in [0.5, 8] (default: 2)',
  ].join('\n');
}

function round(v, digits = 3) {
  return typeof v === 'number' && Number.isFinite(v) ? Number(v.toFixed(digits)) : v;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(usage());
    return;
  }
  if (!args.outDir || !args.outDir.trim()) {
    console.error('Error: explicit --out <dir> is required.\n' + usage());
    process.exitCode = 2;
    return;
  }

  const outDir = resolve(args.outDir);
  mkdirSync(outDir, { recursive: true });

  const t0 = performance.now();
  const fixture = generateSyntheticFixture(args.sampleRate);
  const stftOpts = {
    fftSize: args.fftSize,
    timeWindow: args.timeWindow,
    freqWindow: args.freqWindow,
    power: args.power,
  };

  // Run separation on mixture and on each isolated reference to measure intrinsic leakage.
  const mixSep = separateTransientSustained(fixture.mixture, stftOpts);
  const isoTransSep = separateTransientSustained(fixture.refTransient, stftOpts);
  const isoSustSep = separateTransientSustained(fixture.refSustained, stftOpts);
  const elapsedMs = performance.now() - t0;

  const overlapSums = computeOverlapSum(fixture.length, stftOpts.fftSize);
  let maxOverlapErr = 0;
  for (let i = 0; i < overlapSums.length; i++) {
    const e = Math.abs(overlapSums[i] - OVERLAP_SUM);
    if (e > maxOverlapErr) maxOverlapErr = e;
  }

  const sumCheck = pcm16SumCheck(fixture.mixture, mixSep.sustained, mixSep.transient);
  const maskCheck = maskComplementarityCheck(mixSep.sustainedMask, mixSep.transientMask);
  const regions = measureRegionMetrics(fixture, mixSep.sustained, mixSep.transient);
  const isoTransLeak = measureIsolatedLeakage(fixture.refTransient, isoTransSep.transient, isoTransSep.sustained);
  const isoSustLeak = measureIsolatedLeakage(fixture.refSustained, isoSustSep.sustained, isoSustSep.transient);

  const refTransPcm = encodePcm16Array(fixture.refTransient);
  const refSustPcm = encodePcm16Array(fixture.refSustained);

  const files = {
    mixture: join(outDir, 'mixture.wav'),
    refTransient: join(outDir, 'ref_transient.wav'),
    refSustained: join(outDir, 'ref_sustained.wav'),
    stemTransient: join(outDir, 'stem_transient.wav'),
    stemSustained: join(outDir, 'stem_sustained.wav'),
    stemSum: join(outDir, 'stem_sum.wav'),
    residual: join(outDir, 'residual.wav'),
    report: join(outDir, 'report.json'),
  };

  writeWavAtomic(files.mixture, sumCheck.mixPcm, fixture.sampleRate);
  writeWavAtomic(files.refTransient, refTransPcm.pcm16, fixture.sampleRate);
  writeWavAtomic(files.refSustained, refSustPcm.pcm16, fixture.sampleRate);
  writeWavAtomic(files.stemTransient, sumCheck.transPcm, fixture.sampleRate);
  writeWavAtomic(files.stemSustained, sumCheck.sustPcm, fixture.sampleRate);
  writeWavAtomic(files.stemSum, sumCheck.sumPcm, fixture.sampleRate);
  writeWavAtomic(files.residual, sumCheck.residualPcm, fixture.sampleRate);

  const report = {
    experiment: 'hemiola-issue-12-stft-transient-sustained',
    listeningPerformed: false,
    nodeVersion: process.version,
    sampleRate: fixture.sampleRate,
    samples: fixture.length,
    durationSec: round(fixture.length / fixture.sampleRate, 4),
    stft: mixSep.options,
    overlapSumTarget: OVERLAP_SUM,
    maxOverlapSumError: maxOverlapErr,
    frameCount: mixSep.analysis.frameCount,
    elapsedMs: round(elapsedMs, 2),
    maskComplementarity: maskCheck,
    reconstruction: {
      maxFloatAbsDiff: sumCheck.maxFloatAbsDiff,
      rmsFloatDiff: sumCheck.rmsFloatDiff,
      maxPcm16Diff: sumCheck.maxPcm16Diff,
      rmsPcm16Diff: round(sumCheck.rmsPcm16Diff, 6),
      withinTwoUnits: sumCheck.withinTwoUnits,
      clipped: {
        ...sumCheck.clipped,
        refTransient: refTransPcm.clipped,
        refSustained: refSustPcm.clipped,
      },
    },
    levels: {
      mixture: rangeStats(fixture.mixture),
      refTransient: rangeStats(fixture.refTransient),
      refSustained: rangeStats(fixture.refSustained),
      stemTransient: rangeStats(mixSep.transient),
      stemSustained: rangeStats(mixSep.sustained),
    },
    isolatedLeakage: {
      transientOnly: isoTransLeak,
      sustainedOnly: isoSustLeak,
    },
    regions,
    files,
  };

  writeFileSync(files.report, JSON.stringify(report, null, 2) + '\n', 'utf8');

  console.log(`Wrote ${Object.keys(files).length} artifacts to ${outDir} (${report.elapsedMs} ms)`);
  console.log(
    `STFT: N=${stftOpts.fftSize} hop=${mixSep.options.hopSize} (N/8) frames=${report.frameCount} overlapErr=${maxOverlapErr.toExponential(2)}`,
  );
  console.log(
    `Mask complementarity maxErr=${maskCheck.maxComplementError.toExponential(2)} | Sum vs input: float=${sumCheck.maxFloatAbsDiff.toExponential(2)} pcm16=${sumCheck.maxPcm16Diff} (<=2: ${sumCheck.withinTwoUnits})`,
  );
  console.log(
    `Isolated leakage: transient->sustained=${round(isoTransLeak.leakageDb, 2)} dB (SIR ${round(isoTransLeak.sirDb, 2)} dB) | sustained->transient=${round(isoSustLeak.leakageDb, 2)} dB (SIR ${round(isoSustLeak.sirDb, 2)} dB)`,
  );
  console.log(
    `Regions: impulses leak=${round(regions.isolatedImpulses.leakageIntoOtherDb, 2)} dB | sustained leak=${round(regions.sustainedOnly.leakageIntoOtherDb, 2)} dB | silence peak=${round(Math.max(regions.leadingSilence.transientPeakDb, regions.trailingSilence.transientPeakDb), 2)} dB (T) / ${round(Math.max(regions.leadingSilence.sustainedPeakDb, regions.trailingSilence.sustainedPeakDb), 2)} dB (S)`,
  );

  if (!sumCheck.withinTwoUnits || maxOverlapErr > 1e-12 || maskCheck.maxComplementError > 1e-12) {
    process.exitCode = 1;
  }
}

main();
