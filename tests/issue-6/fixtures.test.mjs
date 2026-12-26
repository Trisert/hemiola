import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {
  SAMPLE_RATE,
  PCM16_NORM,
  decodeWavPcm16,
  generateFixtures,
  measurePcm,
  writeFixtures,
} from './generate.mjs';

const GENERATE_SCRIPT = fileURLToPath(new URL('./generate.mjs', import.meta.url));
const HEM_BIN = process.env.HEM_BIN || null;

function sha256(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

function estimateFreqZeroCrossings(samples, start, length, sampleRate) {
  let crossings = 0;
  let first = -1;
  let last = -1;
  for (let i = start + 1; i < start + length; i++) {
    if (samples[i - 1] <= 0 && samples[i] > 0) {
      if (first === -1) first = i;
      last = i;
      crossings++;
    }
  }
  assert(crossings >= 3, `Expected >= 3 rising zero crossings, got ${crossings}`);
  return ((crossings - 1) * sampleRate) / (last - first);
}

test('determinism and CLI output match manifest and SHA-256 hashes', (t) => {
  const dirA = mkdtempSync(join(tmpdir(), 'hem6-a-'));
  const dirB = mkdtempSync(join(tmpdir(), 'hem6-b-'));
  t.after(() => {
    rmSync(dirA, {recursive: true, force: true});
    rmSync(dirB, {recursive: true, force: true});
  });

  const written = writeFixtures(dirA);
  execFileSync(process.execPath, [GENERATE_SCRIPT, dirB], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  const manifestA = JSON.parse(readFileSync(join(dirA, 'manifest.json'), 'utf8'));
  const manifestB = JSON.parse(readFileSync(join(dirB, 'manifest.json'), 'utf8'));
  assert.deepEqual(manifestA, manifestB);
  assert.deepEqual(manifestA, written.manifest);
  assert.equal(manifestA.fixtures.length, 5);

  for (const entry of manifestA.fixtures) {
    const bufA = readFileSync(join(dirA, entry.file));
    const bufB = readFileSync(join(dirB, entry.file));
    assert(bufA.equals(bufB), `${entry.file} must be byte-identical across runs`);
    assert.equal(bufA.length, entry.bytes);
    assert.equal(sha256(bufA), entry.sha256);

    const decoded = decodeWavPcm16(bufA);
    assert.equal(decoded.format, 1);
    assert.equal(decoded.bitsPerSample, 16);
    assert.equal(decoded.sampleRate, SAMPLE_RATE);
    assert.equal(decoded.channels, entry.channels);
    assert.equal(decoded.frames, entry.frames);
    assert.deepEqual(measurePcm(decoded.rawChannels), entry.expected);
    assert.equal(entry.expected.clippedSamples, 0);
  }
});

test('clicks fixture has exact impulse frames, polarity, and silent gaps', () => {
  const {manifest, files} = generateFixtures();
  const meta = manifest.fixtures.find((f) => f.file === 'clicks.wav');
  const decoded = decodeWavPcm16(files.get('clicks.wav'));
  assert.equal(decoded.channels, 1);
  assert.deepEqual(meta.channelLayout, ['M']);

  const expectedFrames = new Map(meta.events.map((ev) => [ev.frame, ev.amplitude]));
  const raw = decoded.rawChannels[0];
  let nonzeroCount = 0;

  for (let i = 0; i < raw.length; i++) {
    if (expectedFrames.has(i)) {
      const target = expectedFrames.get(i);
      const actual = raw[i] / PCM16_NORM;
      assert(
        Math.abs(actual - target) <= 0.0002,
        `Click at frame ${i}: expected ${target}, got ${actual}`,
      );
      assert.equal(Math.sign(actual), Math.sign(target));
      nonzeroCount++;
    } else {
      assert.equal(raw[i], 0, `Expected exact silence at frame ${i}, got ${raw[i]}`);
    }
  }
  assert.equal(nonzeroCount, meta.events.length);
  assert.equal(meta.events[0].frame, 0);
  assert.equal(meta.expected.peak, 0.8);
});

test('kick-sweeps fixture has exact onsets, downward pitch sweeps, and silent gaps', () => {
  const {manifest, files} = generateFixtures();
  const meta = manifest.fixtures.find((f) => f.file === 'kick-sweeps.wav');
  const decoded = decodeWavPcm16(files.get('kick-sweeps.wav'));
  assert.equal(decoded.channels, 1);
  assert.deepEqual(meta.channelLayout, ['M']);

  const samples = decoded.floatChannels[0];
  for (const hit of meta.events) {
    // Active region begins with immediate transient energy.
    let onsetMax = 0;
    for (let i = hit.frame; i < hit.frame + 48; i++) {
      onsetMax = Math.max(onsetMax, Math.abs(samples[i]));
    }
    assert(onsetMax > 0.05, `Kick ${hit.index} missing onset energy at frame ${hit.frame}`);

    // Measure pitch sweep: early window (10-60 ms) must be higher than late window (180-320 ms).
    const earlyHz = estimateFreqZeroCrossings(samples, hit.frame + 480, 2400, SAMPLE_RATE);
    const lateHz = estimateFreqZeroCrossings(samples, hit.frame + 8640, 6720, SAMPLE_RATE);
    assert(
      earlyHz > lateHz * 1.4,
      `Kick ${hit.index} should sweep down (early=${earlyHz.toFixed(1)} Hz, late=${lateHz.toFixed(1)} Hz)`,
    );
    assert(
      Math.abs(lateHz - hit.fEndHz) <= 8,
      `Kick ${hit.index} late freq ${lateHz.toFixed(1)} Hz too far from target ${hit.fEndHz} Hz`,
    );

    // Gap after active body (until next slot start) must be exact zero.
    const gapEnd = hit.frame + SAMPLE_RATE;
    for (let i = hit.endFrame; i < gapEnd; i++) {
      assert.equal(decoded.rawChannels[0][i], 0, `Expected silence at kick gap frame ${i}`);
    }
  }
});

test('bass fixture has exact note timing, target pitches, and click-free silent gaps', () => {
  const {manifest, files} = generateFixtures();
  const meta = manifest.fixtures.find((f) => f.file === 'bass.wav');
  const decoded = decodeWavPcm16(files.get('bass.wav'));
  assert.equal(decoded.channels, 1);
  assert.deepEqual(meta.channelLayout, ['M']);

  const samples = decoded.floatChannels[0];
  for (const note of meta.events) {
    // Check raised-cosine attack starts cleanly at zero and decays cleanly before endFrame.
    assert.equal(decoded.rawChannels[0][note.frame], 0);
    assert(Math.abs(samples[note.endFrame - 1]) < 0.001);

    // Verify peak matches target peak within PCM16 rounding.
    let notePeak = 0;
    for (let i = note.frame; i < note.endFrame; i++) {
      notePeak = Math.max(notePeak, Math.abs(samples[i]));
    }
    assert(
      Math.abs(notePeak - note.targetPeak) <= 0.0002,
      `Bass ${note.note}: expected peak ${note.targetPeak}, got ${notePeak}`,
    );

    // Verify steady-state pitch from rising zero crossings.
    const measuredHz = estimateFreqZeroCrossings(samples, note.frame + 2400, 28800, SAMPLE_RATE);
    assert(
      Math.abs(measuredHz - note.frequencyHz) <= 0.5,
      `Bass ${note.note}: expected ${note.frequencyHz} Hz, got ${measuredHz.toFixed(2)} Hz`,
    );

    // Gap must be exact silence.
    const gapEnd = note.frame + SAMPLE_RATE;
    for (let i = note.endFrame; i < gapEnd; i++) {
      assert.equal(decoded.rawChannels[0][i], 0, `Expected silence at bass gap frame ${i}`);
    }
  }
});

test('stereo-impulses fixture has exact channel routing, polarity, and ITD timing', () => {
  const {manifest, files} = generateFixtures();
  const meta = manifest.fixtures.find((f) => f.file === 'stereo-impulses.wav');
  const decoded = decodeWavPcm16(files.get('stereo-impulses.wav'));
  assert.equal(decoded.channels, 2);
  assert.deepEqual(meta.channelLayout, ['L', 'R']);
  assert.equal(meta.seed, null);

  const expectedL = new Map();
  const expectedR = new Map();
  for (const ev of meta.events) {
    if (ev.frameL !== null) expectedL.set(ev.frameL, ev.ampL);
    if (ev.frameR !== null) expectedR.set(ev.frameR, ev.ampR);
  }

  for (let i = 0; i < decoded.frames; i++) {
    const l = decoded.rawChannels[0][i];
    const r = decoded.rawChannels[1][i];
    if (expectedL.has(i)) {
      assert(Math.abs(l / PCM16_NORM - expectedL.get(i)) <= 0.0002, `L impulse mismatch at ${i}`);
    } else {
      assert.equal(l, 0, `Unexpected L sample at frame ${i}: ${l}`);
    }
    if (expectedR.has(i)) {
      assert(Math.abs(r / PCM16_NORM - expectedR.get(i)) <= 0.0002, `R impulse mismatch at ${i}`);
    } else {
      assert.equal(r, 0, `Unexpected R sample at frame ${i}: ${r}`);
    }
  }

  const lLeads = meta.events.find((e) => e.role === 'left-leads-1ms');
  const rLeads = meta.events.find((e) => e.role === 'right-leads-5ms');
  assert.equal(lLeads.itdFramesRMinusL, 48);
  assert.equal(rLeads.itdFramesRMinusL, -240);

  // Verify analytical stereo correlation from the six impulse pairs.
  // L*R = 0.70*0.70 - 0.60*0.60 = 0.13; sum(L^2) = sum(R^2) = 0.8^2 + 0.7^2 + 0.6^2 + 2*0.75^2 = 2.615
  const theoreticalCorr = (0.7 * 0.7 - 0.6 * 0.6) / (0.8 ** 2 + 0.7 ** 2 + 0.6 ** 2 + 2 * 0.75 ** 2);
  assert(
    Math.abs(meta.expected.stereoCorrelation - theoreticalCorr) <= 0.0002,
    `Expected stereo correlation ~${theoreticalCorr.toFixed(6)}, got ${meta.expected.stereoCorrelation}`,
  );
});

test('stereo-ir fixture has direct spike, early reflections, decaying tail, and low correlation', () => {
  const {manifest, files} = generateFixtures();
  const meta = manifest.fixtures.find((f) => f.file === 'stereo-ir.wav');
  const decoded = decodeWavPcm16(files.get('stereo-ir.wav'));
  assert.equal(decoded.channels, 2);
  assert.deepEqual(meta.channelLayout, ['L', 'R']);

  const [rawL, rawR] = decoded.rawChannels;
  const [l, r] = decoded.floatChannels;

  // Direct spike at frame 0 and exact pre-tail silence on frames 1..tail.startFrame-1.
  assert(Math.abs(l[0] - 0.5) <= 0.0002);
  assert(Math.abs(r[0] - 0.5) <= 0.0002);
  for (let i = 1; i < meta.tail.startFrame; i++) {
    assert.equal(rawL[i], 0, `Expected pre-tail silence on L at frame ${i}`);
    assert.equal(rawR[i], 0, `Expected pre-tail silence on R at frame ${i}`);
  }

  // Tail energy must decay from early tail (100-200 ms) to late tail (700-900 ms).
  const rmsWindow = (arr, start, len) => {
    let acc = 0;
    for (let i = start; i < start + len; i++) acc += arr[i] * arr[i];
    return Math.sqrt(acc / len);
  };
  const earlyRms = rmsWindow(l, 4800, 4800);
  const lateRms = rmsWindow(l, 33600, 9600);
  assert(earlyRms > lateRms * 10, `IR tail should decay sharply (early=${earlyRms}, late=${lateRms})`);

  // End sample fades smoothly to zero.
  assert(Math.abs(l[decoded.frames - 1]) < 0.001);
  assert(Math.abs(r[decoded.frames - 1]) < 0.001);

  // Decorrelated L/R tails keep overall correlation near zero.
  assert(Math.abs(meta.expected.stereoCorrelation) < 0.1);
});

test(
  'hem analyze matches generated fixture metadata',
  {skip: !HEM_BIN ? 'HEM_BIN not set' : false},
  (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'hem6-analyze-'));
    t.after(() => rmSync(dir, {recursive: true, force: true}));

    const {manifest} = writeFixtures(dir);
    for (const entry of manifest.fixtures) {
      const out = execFileSync(HEM_BIN, ['analyze', join(dir, entry.file)], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      const report = JSON.parse(out);
      assert.equal(report.channels, entry.channels, entry.file);
      assert.equal(report.sampleRate, entry.sampleRate, entry.file);
      assert.equal(report.frames, entry.frames, entry.file);
      assert.equal(report.peak, entry.expected.peak, entry.file);
      assert.equal(report.peakDb, entry.expected.peakDb, entry.file);
      assert.equal(report.rms, entry.expected.rms, entry.file);
      assert.equal(report.rmsDb, entry.expected.rmsDb, entry.file);
      assert.equal(report.dcOffset, entry.expected.dcOffset, entry.file);
      assert.equal(report.clippedSamples, 0, entry.file);
      assert.equal(report.silentPct, entry.expected.silentPct, entry.file);
      if (entry.expected.stereoCorrelation === null) {
        assert.equal(report.stereoCorrelation, null, entry.file);
      } else {
        assert(
          Math.abs(report.stereoCorrelation - entry.expected.stereoCorrelation) <= 1e-5,
          `${entry.file} stereoCorrelation mismatch`,
        );
      }
    }
  },
);
