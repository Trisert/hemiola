// Targeted regression checks for issue #10 evaluation harness safeguards.
// Run: bun spikes/issue-10/self-test.mjs
import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { analyzePcm, renderHsp48k } from './analyze-exp.mjs';
import {
  checkRowCompleteness,
  decimate2to1Filtered,
  decimate2to1Naive,
  measurePitch,
  summarizeKickRows,
  verifyWithHem,
  writeReportExclusive,
} from './evaluate.mjs';
import { buildFixtures } from './fixtures.mjs';

function rms(x) {
  let s = 0;
  for (let i = 0; i < x.length; i++) s += x[i] * x[i];
  return Math.sqrt(s / x.length);
}

function writeStereoWav48k(path, left, right) {
  const n = left.length;
  const buf = Buffer.alloc(44 + n * 4);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + n * 4, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(2, 22);
  buf.writeUInt32LE(48000, 24);
  buf.writeUInt32LE(48000 * 4, 28);
  buf.writeUInt16LE(4, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(n * 4, 40);
  for (let i = 0; i < n; i++) {
    buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, left[i])) * 32767), 44 + i * 4);
    buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, right[i])) * 32767), 46 + i * 4);
  }
  writeFileSync(path, buf);
}

const tmpRoot = mkdtempSync(join(homedir(), '.cache', 'hem10-test.'));
try {
  const fixtures = buildFixtures();
  const kick = fixtures.find((f) => f.id === 'kick_classic');
  const chord = fixtures.find((f) => f.id === 'tone_bass_chord');

  // 1. All-miss / null rows must report null and fail completeness (never coerce to 0).
  const emptyParsed = {
    count: Math.ceil(kick.frames / 240),
    len: kick.frames,
    rows: Array.from({ length: Math.ceil(kick.frames / 240) }, () => ({ noise: [], partials: [] })),
  };
  const missKick = measurePitch(emptyParsed, kick);
  assert.equal(missKick.pitchRmsCents, null);
  assert.equal(missKick.glideBestLagMs, null);
  assert.ok(missKick.evalHops > 0);
  assert.equal(missKick.missingHops, missKick.evalHops);
  assert.equal(missKick.coveragePct, 0);

  const missChord = measurePitch({
    count: Math.ceil(chord.frames / 240),
    len: chord.frames,
    rows: Array.from({ length: Math.ceil(chord.frames / 240) }, () => ({ noise: [], partials: [] })),
  }, chord);
  assert.equal(missChord.pitchRmsCents, null);
  assert.equal(missChord.missingHops, missChord.evalHops);
  assert.equal(missChord.coveragePct, 0);

  const summaryNull = summarizeKickRows([{
    variant: 'miss',
    fixture: 'kick_classic',
    kind: 'kick',
    birthsTotal: 0,
    birthsPostAttack: 0,
    birthsBassPostAttack: 0,
    kickFundamentalSwitches: 0,
    ...missKick,
    envNrmseAttack: null,
    preRingRatio: null,
    onsetShiftMs: null,
    peakCrestErrDb: null,
  }]);
  assert.equal(summaryNull.pitchRmsCents, null);
  assert.equal(summaryNull.glideBestLagMs, null);
  assert.equal(summaryNull.envNrmseAttack, null);
  assert.equal(summaryNull.coveragePct, 0);

  const errs = checkRowCompleteness([{
    variant: 'miss',
    fixture: 'kick_classic',
    kind: 'kick',
    ...missKick,
    envNrmseAttack: null,
    preRingRatio: null,
    onsetShiftMs: null,
    peakCrestErrDb: null,
  }]);
  assert.ok(errs.length >= 2, `expected completeness errors, got ${errs}`);

  // 2. 15 kHz tone: filtered decimation suppresses aliasing; naive aliases heavily.
  const n48 = 4800;
  const tone15k = new Float32Array(n48);
  const tone1k = new Float32Array(n48);
  for (let i = 0; i < n48; i++) {
    tone15k[i] = Math.sin((2 * Math.PI * 15000 * i) / 48000);
    tone1k[i] = Math.sin((2 * Math.PI * 1000 * i) / 48000);
  }
  const naive15 = decimate2to1Naive(tone15k, n48 / 2);
  const filt15 = decimate2to1Filtered(tone15k, n48 / 2);
  const filt1 = decimate2to1Filtered(tone1k, n48 / 2);
  const naiveRms15 = rms(naive15);
  const filtRms15 = rms(filt15);
  const filtRms15Steady = rms(filt15.subarray(32, filt15.length - 32));
  const filtRms1 = rms(filt1);
  assert.ok(naiveRms15 > 0.6, `expected naive 15 kHz alias RMS > 0.6, got ${naiveRms15}`);
  assert.ok(filtRms15 < 0.01, `expected full filtered 15 kHz RMS < 0.01, got ${filtRms15}`);
  assert.ok(filtRms15Steady < 0.001, `expected steady-state filtered 15 kHz RMS < 0.001, got ${filtRms15Steady}`);
  assert.ok(filtRms1 > 0.68 && filtRms1 < 0.72, `expected 1 kHz passband RMS ~0.707, got ${filtRms1}`);

  // 3. Scaled / shifted / right-leaky HEM outputs must be rejected by verifyWithHem.
  const pcm = new Float32Array(kick.frames * 2);
  for (let i = 0; i < kick.frames; i++) {
    const v = Math.round(Math.max(-1, Math.min(1, kick.left[i])) * 32767) / 32768;
    pcm[i * 2] = v;
    pcm[i * 2 + 1] = v;
  }
  const { hsp } = analyzePcm(pcm, { lowN: 4096, lowWidth: 2400, mode: 'baseline' });
  const mirror = renderHsp48k(hsp, { side: 0, width: 0.65, noise: 0.0 });
  const zeros = new Float32Array(mirror.length);

  const makeFakeHem = (id, wavLeft, wavRight) => {
    const srcWav = join(tmpRoot, `${id}.src.wav`);
    writeStereoWav48k(srcWav, wavLeft, wavRight);
    const bin = join(tmpRoot, `${id}.sh`);
    writeFileSync(bin, `#!/bin/sh\ncp "${srcWav}" "$4"\n`);
    chmodSync(bin, 0o755);
    return bin;
  };

  const shifted = new Float32Array(mirror.length);
  shifted.set(mirror.subarray(0, mirror.length - 480), 480); // 10 ms shift
  const cases = [
    ['ok', mirror.map((v) => v * 0.85), zeros, true],
    ['scale_05', mirror.map((v) => v * 0.5), zeros, false],
    ['scale_15', mirror.map((v) => Math.max(-1, Math.min(1, v * 1.5))), zeros, false],
    ['shifted_10ms', shifted.map((v) => v * 0.85), zeros, false],
    ['right_leak', mirror.map((v) => v * 0.85), mirror.map((v) => v * 0.2), false],
  ];
  for (const [id, wl, wr, expectOk] of cases) {
    const bin = makeFakeHem(id, wl, wr);
    const res = verifyWithHem(join(tmpRoot, `hem-${id}`), [{ fixture: kick, variant: { id: 'base' }, hsp }], { hemBin: bin });
    assert.equal(res.skipped, null);
    assert.equal(res.results[0].ok, expectOk, `${id}: expected ok=${expectOk}, got ${JSON.stringify(res.results[0])}`);
  }

  // 4. Existing OUT_JSON must be refused without overwriting.
  const reportPath = join(tmpRoot, 'report.json');
  writeReportExclusive(reportPath, '{"first":true}\n');
  assert.throws(() => writeReportExclusive(reportPath, '{"second":true}\n'), /EEXIST/);
  assert.equal(readFileSync(reportPath, 'utf8'), '{"first":true}\n');

  console.log(
    `PASS self-test: all-miss/null fail, 15kHz decimation naive=${naiveRms15.toFixed(3)} vs filtered=${filtRms15.toExponential(2)} (steady=${filtRms15Steady.toExponential(2)}, 1kHz=${filtRms1.toFixed(3)}), verifyWithHem rejects scaled/shifted/leaky, OUT_JSON refuses overwrite.`,
  );
} finally {
  rmSync(tmpRoot, { recursive: true, force: true });
}
