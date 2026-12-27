#!/usr/bin/env bun
// Self-test for tests/issue-18/listening-variants.mjs.
// Generates original synthetic audio in TMPDIR, runs the CLI end-to-end,
// and verifies real 5s pre-roll, <0.3 LU loudness matching via `hem analyze`,
// exact marker timestamps, stereo preservation, source immutability,
// no-overwrite protection, and clipping/true-peak/error rejection.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { encodePcm16Wav, parseWavHeader, publishNoClobber, runHemAnalyze } from './listening-variants.mjs';

const SR = 48000;
const CLI_PATH = resolve(import.meta.dir, 'listening-variants.mjs');
const HEM_BIN = process.env.HEM_BIN || 'hem';

function sha256(filePath) {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex');
}

function readPcm16(filePath) {
  const hdr = parseWavHeader(filePath);
  const buf = readFileSync(filePath);
  const out = new Int16Array(hdr.frames * hdr.channels);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = buf.readInt16LE(hdr.dataOffset + i * 2);
  }
  return { header: hdr, samples: out };
}

function quantize(x) {
  let q = Math.round(x * 32768.0);
  if (q > 32767) q = 32767;
  if (q < -32768) q = -32768;
  return q;
}

function writeStereoSynth(filePath, { durationSec, ampL, ampR, freqL, freqR, markers = [] }) {
  const frames = Math.round(durationSec * SR);
  const samples = new Int16Array(frames * 2);
  const markerMap = new Map(markers.map((m) => [m.frame, m]));
  for (let i = 0; i < frames; i += 1) {
    const t = i / SR;
    // Gentle modulation keeps signal realistic while remaining deterministic.
    const env = 0.85 + 0.15 * Math.sin(2 * Math.PI * 0.5 * t);
    let l = ampL * env * Math.sin(2 * Math.PI * freqL * t);
    let r = ampR * env * Math.sin(2 * Math.PI * freqR * t);
    const m = markerMap.get(i);
    if (m) {
      l = m.left;
      r = m.right;
    }
    samples[i * 2] = quantize(l);
    samples[i * 2 + 1] = quantize(r);
  }
  writeFileSync(filePath, encodePcm16Wav(samples, SR, 2));
  return { frames, samples };
}

function writeMonoSynth(filePath, { durationSec, amp, freq, markers = [] }) {
  const frames = Math.round(durationSec * SR);
  const samples = new Int16Array(frames);
  const markerMap = new Map(markers.map((m) => [m.frame, m]));
  for (let i = 0; i < frames; i += 1) {
    const t = i / SR;
    const m = markerMap.get(i);
    samples[i] = quantize(m ? m.value : amp * Math.sin(2 * Math.PI * freq * t));
  }
  writeFileSync(filePath, encodePcm16Wav(samples, SR, 1));
  return { frames, samples };
}

function runCli(args, envOverrides = {}) {
  try {
    const stdout = execFileSync(process.execPath, [CLI_PATH, ...args], {
      encoding: 'utf8',
      env: { ...process.env, ...envOverrides },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { status: 0, stdout, stderr: '' };
  } catch (err) {
    return {
      status: err.status ?? 1,
      stdout: err.stdout?.toString() ?? '',
      stderr: err.stderr?.toString() ?? '',
    };
  }
}

function expectFail(name, args, pattern, envOverrides = {}) {
  const res = runCli(args, envOverrides);
  assert.notEqual(res.status, 0, `${name}: expected failure, got exit 0`);
  assert.match(res.stderr, pattern, `${name}: unexpected stderr: ${res.stderr}`);
  console.log(`  PASS [fail] ${name}`);
}

const tmpBase = process.env.TMPDIR || tmpdir();
mkdirSync(tmpBase, { recursive: true });
const workDir = mkdtempSync(join(tmpBase, 'hem18-selftest-'));

try {
  console.log(`Issue #18 self-test (HEM_BIN=${HEM_BIN})`);

  // 1. Stereo synchronized variants with 5s real pre-roll and synthetic markers.
  const srcA = join(workDir, 'ref.wav');
  const srcB = join(workDir, 'cand_loud.wav');
  const srcC = join(workDir, 'cand_quiet.wav');
  const markers = [
    { frame: Math.round(2.0 * SR), left: 0.72, right: -0.68 }, // inside real pre-roll (t=2.0s)
    { frame: Math.round(6.0 * SR), left: -0.78, right: 0.74 }, // exact targetStart (t=6.0s)
    { frame: Math.round(7.25 * SR), left: 0.80, right: 0.55 }, // inside target window (t=7.25s)
    { frame: Math.round(8.5 * SR), left: -0.65, right: -0.75 }, // near target end (t=8.5s)
  ];

  // Distinct stereo tones and amplitudes (~12 dB spread across variants).
  const synthA = writeStereoSynth(srcA, { durationSec: 10, ampL: 0.28, ampR: 0.19, freqL: 440, freqR: 660, markers });
  const synthB = writeStereoSynth(srcB, { durationSec: 10, ampL: 0.48, ampR: 0.34, freqL: 440, freqR: 554.37, markers });
  const synthC = writeStereoSynth(srcC, { durationSec: 10, ampL: 0.14, ampR: 0.11, freqL: 330, freqR: 495, markers });

  const preHashes = {
    a: sha256(srcA),
    b: sha256(srcB),
    c: sha256(srcC),
  };

  const outStereo = join(workDir, 'out-stereo');
  const ok = runCli([
    '--variant', `ref=${srcA}`,
    '--variant', `cand_loud=${srcB}`,
    '--variant', `cand_quiet=${srcC}`,
    '--start', '6.0',
    '--duration', '3.0',
    '--out', outStereo,
    '--emit-mono',
    '--json',
  ]);
  assert.equal(ok.status, 0, `stereo run failed: ${ok.stderr}`);
  const manifest = JSON.parse(ok.stdout);
  assert.equal(manifest.sampleRate, SR);
  assert.equal(manifest.channels, 2);
  assert.equal(manifest.timing.prerollSec, 5);
  assert.equal(manifest.timing.prerollFrames, 5 * SR);
  assert.equal(manifest.timing.sliceStartFrame, SR);
  assert.equal(manifest.timing.targetStartFrame, 6 * SR);
  assert.equal(manifest.timing.targetEndFrame, 9 * SR);
  assert.equal(manifest.timing.sliceDurationFrames, 8 * SR);
  assert.equal(manifest.timing.excerptOffsetInOutputFrames, 5 * SR);
  assert.ok(manifest.loudness.measuredSpreadLu < 0.3, `spread ${manifest.loudness.measuredSpreadLu} >= 0.3 LU`);

  // Verify sources preserved byte-for-byte.
  assert.equal(sha256(srcA), preHashes.a, 'source A modified');
  assert.equal(sha256(srcB), preHashes.b, 'source B modified');
  assert.equal(sha256(srcC), preHashes.c, 'source C modified');

  // Verify output WAVs independently with hem analyze and sample-by-sample checks.
  const synthByLabel = { ref: synthA, cand_loud: synthB, cand_quiet: synthC };
  const measuredLufs = [];
  const measuredMonoLufs = [];
  for (const v of manifest.variants) {
    const analysis = runHemAnalyze(v.outputPath, HEM_BIN);
    assert.equal(analysis.channels, 2);
    assert.equal(analysis.sampleRate, SR);
    assert.equal(analysis.frames, 8 * SR);
    assert.equal(analysis.clippedSamples, 0);
    assert.ok(analysis.truePeakDb <= -0.1, `${v.label}: truePeakDb ${analysis.truePeakDb} > -0.1`);
    assert.ok(Math.abs(analysis.stereoCorrelation) < 0.2, `${v.label}: expected distinct stereo channels`);
    measuredLufs.push(analysis.integratedLoudnessLufs);

    const out = readPcm16(v.outputPath);
    const src = synthByLabel[v.label];
    const gain = v.appliedGainLinear;
    const sliceStart = manifest.timing.sliceStartFrame;

    // Real pre-roll check: compare entire 5s pre-roll against source * gain within ±1 LSB.
    let maxPreErr = 0;
    for (let f = 0; f < 5 * SR; f += 1) {
      const sL = src.samples[(sliceStart + f) * 2];
      const sR = src.samples[(sliceStart + f) * 2 + 1];
      const eL = Math.round((sL / 32768.0) * gain * 32768.0);
      const eR = Math.round((sR / 32768.0) * gain * 32768.0);
      maxPreErr = Math.max(maxPreErr, Math.abs(out.samples[f * 2] - eL), Math.abs(out.samples[f * 2 + 1] - eR));
    }
    assert.ok(maxPreErr <= 1, `${v.label}: real pre-roll mismatch maxErr=${maxPreErr} LSB`);

    // Marker timestamp check: exact 0-frame offset for all 4 markers in both L and R.
    for (const m of markers) {
      const outFrame = m.frame - sliceStart;
      const expL = quantize(m.left * gain);
      const expR = quantize(m.right * gain);
      assert.ok(Math.abs(out.samples[outFrame * 2] - expL) <= 1, `${v.label} marker@${m.frame} L mismatch`);
      assert.ok(Math.abs(out.samples[outFrame * 2 + 1] - expR) <= 1, `${v.label} marker@${m.frame} R mismatch`);
      // Confirm marker is strictly localized (neighbors are continuous sine, far smaller jump).
      const prevL = out.samples[(outFrame - 1) * 2];
      assert.ok(Math.abs(out.samples[outFrame * 2] - prevL) > 1000, `${v.label} marker@${m.frame} L not localized`);
    }

    // Mono fold-down check (timing, clipping, true peak, loudness).
    assert.ok(v.monoPath && existsSync(v.monoPath), `${v.label}: missing mono fold-down`);
    const monoAnalysis = runHemAnalyze(v.monoPath, HEM_BIN);
    assert.equal(monoAnalysis.channels, 1);
    assert.equal(monoAnalysis.sampleRate, SR);
    assert.equal(monoAnalysis.frames, 8 * SR);
    assert.equal(monoAnalysis.clippedSamples, 0);
    assert.equal(typeof monoAnalysis.truePeakDb, 'number');
    assert.ok(monoAnalysis.truePeakDb <= -0.1, `${v.label}: mono truePeakDb ${monoAnalysis.truePeakDb} > -0.1`);
    assert.equal(typeof monoAnalysis.integratedLoudnessLufs, 'number');
    assert.ok(Number.isFinite(monoAnalysis.integratedLoudnessLufs));
    measuredMonoLufs.push(monoAnalysis.integratedLoudnessLufs);

    const mono = readPcm16(v.monoPath);
    assert.equal(mono.header.channels, 1);
    assert.equal(mono.header.frames, 8 * SR);
    for (const m of markers) {
      const outFrame = m.frame - sliceStart;
      const expMono = quantize(0.5 * (out.samples[outFrame * 2] / 32768.0 + out.samples[outFrame * 2 + 1] / 32768.0));
      assert.ok(Math.abs(mono.samples[outFrame] - expMono) <= 1, `${v.label} mono marker@${m.frame} mismatch`);
    }
  }
  const actualSpread = Math.max(...measuredLufs) - Math.min(...measuredLufs);
  assert.ok(actualSpread + 0.01 < 0.3, `independent hem analyze spread ${actualSpread.toFixed(3)} LU (+0.01 margin) >= 0.3`);
  const actualMonoSpread = Math.max(...measuredMonoLufs) - Math.min(...measuredMonoLufs);
  assert.ok(
    actualMonoSpread + 0.01 < 0.3,
    `independent mono spread ${actualMonoSpread.toFixed(3)} LU (+0.01 margin) >= 0.3`,
  );
  assert.equal(manifest.loudness.roundingMarginLu, 0.01);
  assert.ok(manifest.loudness.conservativeSpreadLu < 0.3);
  assert.equal(typeof manifest.loudness.monoLoudnessSpreadLu, 'number');
  assert.ok(manifest.loudness.monoConservativeSpreadLu < 0.3);
  console.log(
    `  PASS [ok] stereo + 5s real pre-roll + markers + mono fold-down (spread=${actualSpread.toFixed(2)} LU, mono=${actualMonoSpread.toFixed(2)} LU)`,
  );

  // 2. Mono source support with --end.
  const monoA = join(workDir, 'mono_a.wav');
  const monoB = join(workDir, 'mono_b.wav');
  writeMonoSynth(monoA, { durationSec: 8, amp: 0.25, freq: 500, markers: [{ frame: 6 * SR, value: 0.7 }] });
  writeMonoSynth(monoB, { durationSec: 8, amp: 0.12, freq: 500, markers: [{ frame: 6 * SR, value: 0.7 }] });
  const outMono = join(workDir, 'out-mono');
  const okMono = runCli([
    '--variant', `m1=${monoA}`,
    '--variant', `m2=${monoB}`,
    '--start', '5.5',
    '--end', '7.5',
    '--out', outMono,
  ]);
  assert.equal(okMono.status, 0, `mono run failed: ${okMono.stderr}`);
  const monoManifest = JSON.parse(readFileSync(join(outMono, 'manifest.json'), 'utf8'));
  assert.equal(monoManifest.channels, 1);
  assert.ok(monoManifest.loudness.measuredSpreadLu < 0.3);
  console.log(`  PASS [ok] mono input + --end (spread=${monoManifest.loudness.measuredSpreadLu} LU)`);

  // 3. No-overwrite protection (existing manifest/WAV must stay untouched).
  const manifestBefore = readFileSync(join(outStereo, 'manifest.json'), 'utf8');
  expectFail(
    'refuse overwrite',
    [
      '--variant', `ref=${srcA}`,
      '--variant', `cand_loud=${srcB}`,
      '--start', '6.0',
      '--duration', '3.0',
      '--out', outStereo,
    ],
    /Refusing to overwrite existing path/,
  );
  assert.equal(readFileSync(join(outStereo, 'manifest.json'), 'utf8'), manifestBefore, 'manifest overwritten');

  // 4. Insufficient real pre-roll.
  const outFailPreroll = join(workDir, 'out-fail-preroll');
  expectFail(
    'insufficient pre-roll',
    [
      '--variant', `ref=${srcA}`,
      '--variant', `cand_loud=${srcB}`,
      '--start', '4.0',
      '--duration', '2.0',
      '--out', outFailPreroll,
    ],
    /Insufficient real pre-roll/,
  );
  assert.equal(existsSync(outFailPreroll), false, 'failed run created outDir');

  // 5. Out-of-bounds target end.
  expectFail(
    'end past source duration',
    [
      '--variant', `ref=${srcA}`,
      '--variant', `cand_loud=${srcB}`,
      '--start', '6.0',
      '--duration', '5.0',
      '--out', join(workDir, 'out-fail-oob'),
    ],
    /before requested end/,
  );

  // 6. Clipped output rejection (explicit target-lufs pushes peaks to clip).
  const outFailClip = join(workDir, 'out-fail-clip');
  expectFail(
    'clipped output',
    [
      '--variant', `ref=${srcA}`,
      '--variant', `cand_loud=${srcB}`,
      '--start', '6.0',
      '--duration', '3.0',
      '--target-lufs', '-1.0',
      '--out', outFailClip,
    ],
    /clipped after gain/,
  );
  assert.equal(existsSync(outFailClip), false, 'clipped run created outDir');

  // 7. True-peak failure with ZERO clipped samples (fs/4 burst at pi/4 phase).
  const tpHot = join(workDir, 'tp_hot.wav');
  const framesTp = 8 * SR;
  const tpSamples = new Int16Array(framesTp * 2);
  const burstStart = Math.round(6.0 * SR);
  const burstEnd = Math.round(6.2 * SR);
  for (let i = 0; i < framesTp; i += 1) {
    // At fs/4 (12 kHz) and pi/4 phase, sample values stay near ±0.884 while true peak > 0 dBTP.
    const val =
      i >= burstStart && i < burstEnd
        ? 1.25 * Math.sin((Math.PI / 2) * i + Math.PI / 4)
        : 0.16 * Math.sin(2 * Math.PI * 1000 * (i / SR));
    const q = quantize(val);
    tpSamples[i * 2] = q;
    tpSamples[i * 2 + 1] = q;
  }
  writeFileSync(tpHot, encodePcm16Wav(tpSamples, SR, 2));
  const tpAnalysis = runHemAnalyze(tpHot, HEM_BIN);
  assert.equal(tpAnalysis.clippedSamples, 0, 'fixture must have 0 clipped samples');
  assert.ok(tpAnalysis.truePeakDb > 0, `fixture must exceed 0 dBTP, got ${tpAnalysis.truePeakDb}`);

  const tpSafe = join(workDir, 'tp_safe.wav');
  writeStereoSynth(tpSafe, { durationSec: 8, ampL: 0.55, ampR: 0.55, freqL: 4000, freqR: 4000 });
  const outFailTp = join(workDir, 'out-fail-tp');
  expectFail(
    'true-peak > ceiling with 0 clipped samples',
    [
      '--variant', `hot=${tpHot}`,
      '--variant', `safe=${tpSafe}`,
      '--start', '5.5',
      '--duration', '2.0',
      '--max-true-peak-db', '0.0',
      '--out', outFailTp,
    ],
    /exceeds true-peak ceiling.*clippedSamples=0/,
  );
  assert.equal(existsSync(outFailTp), false, 'true-peak failed run created outDir');

  // 8. Sample rate mismatch.
  const src44 = join(workDir, 'src44.wav');
  const samples44 = new Int16Array(8 * 44100 * 2);
  writeFileSync(src44, encodePcm16Wav(samples44, 44100, 2));
  expectFail(
    'sample rate mismatch',
    [
      '--variant', `ref=${srcA}`,
      '--variant', `sr44=${src44}`,
      '--start', '5.5',
      '--duration', '2.0',
      '--out', join(workDir, 'out-fail-sr'),
    ],
    /Sample rate mismatch/,
  );

  // 9. Channel count mismatch.
  expectFail(
    'channel mismatch',
    [
      '--variant', `ref=${srcA}`,
      '--variant', `mono=${monoA}`,
      '--start', '5.5',
      '--duration', '2.0',
      '--out', join(workDir, 'out-fail-ch'),
    ],
    /Channel count mismatch/,
  );

  // 10. Silent / gated-null variant.
  const srcSilent = join(workDir, 'silent.wav');
  writeFileSync(srcSilent, encodePcm16Wav(new Int16Array(8 * SR * 2), SR, 2));
  expectFail(
    'silent variant unmeasurable loudness',
    [
      '--variant', `ref=${srcA}`,
      '--variant', `silent=${srcSilent}`,
      '--start', '5.5',
      '--duration', '2.0',
      '--out', join(workDir, 'out-fail-silent'),
    ],
    /no measurable integrated loudness/,
  );

  // 11. Malformed & non-PCM16 WAV inputs.
  const badWav = join(workDir, 'bad.wav');
  writeFileSync(badWav, Buffer.from('NOT_A_WAV_FILE_AT_ALL'));
  expectFail(
    'malformed WAV',
    [
      '--variant', `ref=${srcA}`,
      '--variant', `bad=${badWav}`,
      '--start', '5.5',
      '--duration', '2.0',
      '--out', join(workDir, 'out-fail-bad'),
    ],
    /Not a RIFF\/WAVE file/,
  );

  const floatWav = encodePcm16Wav(new Int16Array(SR * 2), SR, 2);
  floatWav.writeUInt16LE(3, 20); // IEEE float format code
  const floatPath = join(workDir, 'float.wav');
  writeFileSync(floatPath, floatWav);
  expectFail(
    'non-PCM16 WAV',
    [
      '--variant', `ref=${srcA}`,
      '--variant', `flt=${floatPath}`,
      '--start', '5.5',
      '--duration', '2.0',
      '--out', join(workDir, 'out-fail-flt'),
    ],
    /Only PCM16 WAV supported/,
  );

  // 12. Invalid CLI flags.
  expectFail(
    'fewer than 2 variants',
    ['--variant', `ref=${srcA}`, '--start', '5.5', '--duration', '2.0', '--out', join(workDir, 'x')],
    /At least two/,
  );
  expectFail(
    'duplicate variant labels',
    ['--variant', `a=${srcA}`, '--variant', `a=${srcB}`, '--start', '5.5', '--duration', '2.0', '--out', join(workDir, 'x')],
    /Duplicate variant label/,
  );
  expectFail(
    'both --end and --duration',
    ['--variant', `a=${srcA}`, '--variant', `b=${srcB}`, '--start', '5.5', '--end', '7.0', '--duration', '1.5', '--out', join(workDir, 'x')],
    /exactly one of --end/,
  );

  // 13. Dangling symlink at second output leaves no extra files or staging dirs.
  const outDangling = join(workDir, 'out-dangling');
  mkdirSync(outDangling);
  const danglingCand = join(outDangling, 'cand.wav');
  symlinkSync(join(workDir, 'does-not-exist-target.wav'), danglingCand);
  expectFail(
    'dangling symlink at cand.wav',
    [
      '--variant', `ref=${srcA}`,
      '--variant', `cand=${srcB}`,
      '--start', '6.0',
      '--duration', '2.0',
      '--out', outDangling,
    ],
    /Refusing to overwrite existing path/,
  );
  assert.deepEqual(readdirSync(outDangling), ['cand.wav']);
  assert.equal(lstatSync(danglingCand).isSymbolicLink(), true);

  // Dangling symlink as outDir itself is rejected without creating anything.
  const danglingOutDir = join(workDir, 'out-dangling-dir');
  symlinkSync(join(workDir, 'does-not-exist-dir'), danglingOutDir);
  expectFail(
    'dangling symlink as outDir',
    [
      '--variant', `ref=${srcA}`,
      '--variant', `cand=${srcB}`,
      '--start', '6.0',
      '--duration', '2.0',
      '--out', danglingOutDir,
    ],
    /dangling symlink/,
  );
  assert.equal(lstatSync(danglingOutDir).isSymbolicLink(), true);
  assert.equal(existsSync(join(workDir, 'does-not-exist-dir')), false);

  // Mid-publish rollback (foreign dangling symlink race): removes first published
  // file and staging dir while preserving the foreign dangling symlink.
  const rollbackRaceOut = join(workDir, 'rollback-race');
  assert.throws(
    () =>
      publishNoClobber(
        rollbackRaceOut,
        [
          { fileName: 'ref.wav', buf: Buffer.from('ref') },
          { fileName: 'cand.wav', buf: Buffer.from('cand') },
          { fileName: 'manifest.json', buf: Buffer.from('{}') },
        ],
        {
          onBeforeLink(targetPath, idx) {
            if (idx === 1) symlinkSync(join(workDir, 'missing.wav'), targetPath);
          },
        },
      ),
    (err) => err && err.code === 'EEXIST',
  );
  assert.deepEqual(readdirSync(rollbackRaceOut), ['cand.wav']);
  assert.equal(lstatSync(join(rollbackRaceOut, 'cand.wav')).isSymbolicLink(), true);

  // Mid-publish rollback (internal error): removes first published file,
  // staging dir, outDir, and newly created parent dir.
  const rollbackRoot = join(workDir, 'rollback-root');
  const rollbackOut = join(rollbackRoot, 'pack');
  assert.throws(
    () =>
      publishNoClobber(
        rollbackOut,
        [
          { fileName: 'ref.wav', buf: Buffer.from('ref') },
          { fileName: 'cand.wav', buf: Buffer.from('cand') },
        ],
        {
          onBeforeLink(_targetPath, idx) {
            if (idx === 1) throw new Error('simulated link failure');
          },
        },
      ),
    /simulated link failure/,
  );
  assert.equal(existsSync(rollbackOut), false, 'rollback failed to remove outDir');
  assert.equal(existsSync(rollbackRoot), false, 'rollback failed to remove created parent dir');
  console.log('  PASS [ok] publishNoClobber rollback leaves zero owned files/dirs');
  assert.throws(() => publishNoClobber(rollbackOut, [
    { fileName: '../escaped.wav', buf: Buffer.from('unsafe') },
  ]), /Invalid output name/);
  const raceDir = join(workDir, 'rollback-race');
  const replacement = join(raceDir, 'first.wav');
  assert.throws(() => publishNoClobber(raceDir, [
    { fileName: 'first.wav', buf: Buffer.from('original') },
    { fileName: 'second.wav', buf: Buffer.from('second') },
  ], {
    onBeforeLink(_, index) {
      if (index !== 1) return;
      rmSync(replacement);
      writeFileSync(replacement, 'replacement');
      throw new Error('injected failure');
    },
  }), /injected failure/);
  assert.equal(readFileSync(replacement, 'utf8'), 'replacement');

  // 14. Out-of-phase stereo (L = -R) with --emit-mono cancels to silence -> reject.
  const oopA = join(workDir, 'oop_a.wav');
  const oopB = join(workDir, 'oop_b.wav');
  for (const [p, amp, freq] of [[oopA, 0.25, 440], [oopB, 0.18, 520]]) {
    const frames = 8 * SR;
    const samples = new Int16Array(frames * 2);
    for (let i = 0; i < frames; i += 1) {
      const q = quantize(amp * Math.sin(2 * Math.PI * freq * (i / SR)));
      samples[i * 2] = q;
      samples[i * 2 + 1] = -q;
    }
    writeFileSync(p, encodePcm16Wav(samples, SR, 2));
  }
  const outOop = join(workDir, 'out-oop');
  expectFail(
    'out-of-phase L=-R mono silence',
    [
      '--variant', `ref=${oopA}`,
      '--variant', `cand=${oopB}`,
      '--start', '5.5',
      '--duration', '2.0',
      '--emit-mono',
      '--out', outOop,
    ],
    /mono fold-down.*(invalid truePeakDb|no measurable integrated loudness)/,
  );
  assert.equal(existsSync(outOop), false, 'out-of-phase run created outDir');

  // 15. Mock HEM_BIN tests: missing/null metrics and 2-decimal LUFS rounding boundary.
  const mockScript = join(workDir, 'mock-hem.mjs');
  writeFileSync(
    mockScript,
    `#!/usr/bin/env bun
import { basename } from 'node:path';
const file = process.argv[3] || '';
const name = basename(file);
const mode = process.env.MOCK_HEM_MODE || '';
const isRaw = name.endsWith('.raw.wav');
const isMono = name.endsWith('.mono.wav');
const base = {
  channels: isMono ? 1 : 2,
  sampleRate: 48000,
  frames: 384000,
  clippedSamples: 0,
  peakDb: -6.0,
  truePeakDb: -5.8,
  integratedLoudnessLufs: -20.0,
};
if (!isRaw && mode === 'null-both') {
  base.clippedSamples = null;
  base.truePeakDb = null;
} else if (!isRaw && mode === 'null-clip') {
  base.clippedSamples = null;
} else if (!isRaw && mode === 'null-tp') {
  base.truePeakDb = null;
} else if (isMono && mode === 'mono-null-both') {
  base.clippedSamples = null;
  base.truePeakDb = null;
} else if (isMono && mode === 'mono-null-lufs') {
  base.integratedLoudnessLufs = null;
} else if (!isRaw && !isMono && mode === 'spread-0305') {
  // True -19.9951 and -20.3001 (spread 0.305 LU) round to -20.00 and -20.30.
  base.integratedLoudnessLufs = name.startsWith('ref.') ? Math.round(-19.9951 * 100) / 100 : Math.round(-20.3001 * 100) / 100;
} else if (!isRaw && !isMono && mode === 'spread-029') {
  // Reported spread 0.29 LU + 0.01 rounding margin = 0.30 >= 0.30 -> must reject.
  base.integratedLoudnessLufs = name.startsWith('ref.') ? -20.0 : -20.29;
} else if (!isRaw && !isMono && mode === 'spread-028') {
  // Reported spread 0.28 LU + 0.01 rounding margin = 0.29 < 0.30 -> must accept.
  base.integratedLoudnessLufs = name.startsWith('ref.') ? -20.0 : -20.28;
} else if (isMono && mode === 'mono-spread-029') {
  base.integratedLoudnessLufs = name.startsWith('ref.') ? -20.0 : -20.29;
}
console.log(JSON.stringify(base));
`,
  );
  const mockBin = join(workDir, 'mock-hem.sh');
  const escapedExec = process.execPath.replaceAll("'", "'\\''");
  const escapedScript = mockScript.replaceAll("'", "'\\''");
  writeFileSync(mockBin, `#!/bin/sh\nexec '${escapedExec}' '${escapedScript}' "$@"\n`);
  chmodSync(mockBin, 0o755);

  const mockArgs = (out) => [
    '--variant', `ref=${srcA}`,
    '--variant', `cand=${srcB}`,
    '--start', '6.0',
    '--duration', '2.0',
    '--out', out,
  ];

  const outMockNullBoth = join(workDir, 'out-mock-null-both');
  expectFail(
    'mock HEM_BIN clippedSamples:null truePeakDb:null',
    mockArgs(outMockNullBoth),
    /missing or invalid clippedSamples/,
    { HEM_BIN: mockBin, MOCK_HEM_MODE: 'null-both' },
  );
  assert.equal(existsSync(outMockNullBoth), false);

  expectFail(
    'mock HEM_BIN clippedSamples:null',
    mockArgs(join(workDir, 'out-mock-null-clip')),
    /missing or invalid clippedSamples/,
    { HEM_BIN: mockBin, MOCK_HEM_MODE: 'null-clip' },
  );
  expectFail(
    'mock HEM_BIN truePeakDb:null',
    mockArgs(join(workDir, 'out-mock-null-tp')),
    /missing or invalid truePeakDb/,
    { HEM_BIN: mockBin, MOCK_HEM_MODE: 'null-tp' },
  );
  expectFail(
    'mock HEM_BIN mono null metrics',
    [...mockArgs(join(workDir, 'out-mock-mono-null')), '--emit-mono'],
    /mono fold-down: missing or invalid clippedSamples/,
    { HEM_BIN: mockBin, MOCK_HEM_MODE: 'mono-null-both' },
  );
  expectFail(
    'mock HEM_BIN mono null LUFS',
    [...mockArgs(join(workDir, 'out-mock-mono-lufs')), '--emit-mono'],
    /mono fold-down: no measurable integrated loudness/,
    { HEM_BIN: mockBin, MOCK_HEM_MODE: 'mono-null-lufs' },
  );
  expectFail(
    'mock HEM_BIN true spread 0.305 LU (rounded 0.30)',
    mockArgs(join(workDir, 'out-mock-0305')),
    /Output loudness spread 0\.3 LU \(conservative bound 0\.31 LU/,
    { HEM_BIN: mockBin, MOCK_HEM_MODE: 'spread-0305' },
  );
  expectFail(
    'mock HEM_BIN reported spread 0.29 LU (conservative 0.30 >= 0.30)',
    mockArgs(join(workDir, 'out-mock-029')),
    /Output loudness spread 0\.29 LU \(conservative bound 0\.3 LU/,
    { HEM_BIN: mockBin, MOCK_HEM_MODE: 'spread-029' },
  );
  expectFail(
    'mock HEM_BIN mono spread 0.29 LU (conservative 0.30 >= 0.30)',
    [...mockArgs(join(workDir, 'out-mock-mono-029')), '--emit-mono'],
    /Mono fold-down loudness spread 0\.29 LU \(conservative bound 0\.3 LU/,
    { HEM_BIN: mockBin, MOCK_HEM_MODE: 'mono-spread-029' },
  );

  const outMock028 = join(workDir, 'out-mock-028');
  const ok028 = runCli(mockArgs(outMock028), { HEM_BIN: mockBin, MOCK_HEM_MODE: 'spread-028' });
  assert.equal(ok028.status, 0, `expected spread 0.28 LU (conservative 0.29 < 0.30) to pass: ${ok028.stderr}`);
  const m028 = JSON.parse(readFileSync(join(outMock028, 'manifest.json'), 'utf8'));
  assert.equal(m028.loudness.measuredSpreadLu, 0.28);
  assert.equal(m028.loudness.conservativeSpreadLu, 0.29);
  console.log('  PASS [ok] mock HEM_BIN reported spread 0.28 LU accepted (conservative 0.29 < 0.30 LU)');

  // Confirm source hashes remain untouched after all failure tests.
  assert.equal(sha256(srcA), preHashes.a, 'source A changed after failure tests');
  assert.equal(sha256(srcB), preHashes.b, 'source B changed after failure tests');
  assert.equal(sha256(srcC), preHashes.c, 'source C changed after failure tests');

  // Confirm stereo output directory has only expected files (no leaked temp files).
  assert.deepEqual(
    readdirSync(outStereo).sort(),
    [
      'cand_loud.mono.wav',
      'cand_loud.wav',
      'cand_quiet.mono.wav',
      'cand_quiet.wav',
      'manifest.json',
      'ref.mono.wav',
      'ref.wav',
    ],
  );

  console.log('ALL ISSUE #18 SELF-TESTS PASSED');
} finally {
  rmSync(workDir, { recursive: true, force: true });
}
