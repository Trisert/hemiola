import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import {
  SAMPLE_RATE,
  SEC_PER_BEAT,
  FRAMES_PER_BEAT,
  CHANNEL_GAIN_LIN,
  MIDI_TO_HZ,
  noteToMidi,
  VELOCITY_NOTES,
  LEGATO_NOTES,
  SUSTAIN_NOTES,
  REPEATED_BAR_NOTES,
  expandRepeated,
  SUSTAIN_ADSR,
  SUSTAIN_EXPRESSION,
  buildVelocityPhrase,
  buildVelocityFlatPhrase,
  buildLegatoPhrase,
  buildLegatoNaturalPhrase,
  buildSustainPhrase,
  buildSustainDryPhrase,
  buildRepeatedPhrase,
  buildRepeatedFlatPhrase,
} from './phrases.mjs';

const HEM_BIN = process.env.HEM_BIN || 'hem';
const SKIP_RENDER = process.env.ISSUE8_SKIP_RENDER === '1';

function makeTempDir(prefix) {
  const base = process.env.TMPDIR || join(homedir(), '.cache');
  mkdirSync(base, { recursive: true });
  return mkdtempSync(join(base, prefix));
}

function makeEnv(dir) {
  const samplesDir = process.env.HEMIOLA_SAMPLES || join(dir, 'samples');
  mkdirSync(samplesDir, { recursive: true });
  return {
    ...process.env,
    HEMIOLA_ROOT: process.env.HEMIOLA_ROOT || process.cwd(),
    HEMIOLA_SAMPLES: samplesDir,
    SB_DAEMON_SOCK: process.env.SB_DAEMON_SOCK || join(dir, 'd.sock'),
  };
}

function runHem(args, env) {
  return execFileSync(HEM_BIN, args, {
    encoding: 'utf8',
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function approx(actual, expected, tol, label) {
  assert.ok(
    Math.abs(actual - expected) <= tol,
    `${label}: expected ${expected}, got ${actual} (diff ${Math.abs(actual - expected)} > ${tol})`,
  );
}

function parseHmp2(buf) {
  assert.equal(buf.subarray(0, 4).toString('ascii'), 'HMP2', 'HMP2 magic');
  const version = buf.readUInt16LE(4);
  assert.ok(version === 1 || version === 2, `unexpected HMP2 version ${version}`);
  const flags = buf.readUInt16LE(6);
  const totalBytes = buf.readUInt32LE(8);
  assert.equal(totalBytes, buf.length, 'HMP2 totalBytes matches file size');
  const frames = buf.readUInt32LE(12);
  const sampleRate = buf.readUInt32LE(16);
  assert.equal(sampleRate, SAMPLE_RATE, 'HMP2 sample rate');
  const channelCount = buf.readUInt16LE(20);
  const busCount = version === 2 ? buf.readUInt16LE(22) : 0;
  const eventCount = buf.readUInt32LE(24);
  const autoCount = buf.readUInt32LE(28);

  let offset = 32 + 64 * channelCount + 64;
  const events = [];
  for (let i = 0; i < eventCount; i++) {
    events.push({
      frame: buf.readUInt32LE(offset),
      length: buf.readUInt32LE(offset + 4),
      freq: buf.readFloatLE(offset + 8),
      gain: buf.readFloatLE(offset + 12),
      channel: buf.readUInt16LE(offset + 16),
      preset: buf.readUInt16LE(offset + 18),
      seed: buf.readUInt32LE(offset + 20),
    });
    offset += 32;
  }
  offset += autoCount * 16;

  const channelExt = [];
  if (version === 2) {
    for (let i = 0; i < channelCount; i++) {
      channelExt.push({
        bus: buf.readUInt32LE(offset),
        attack: buf.readFloatLE(offset + 4),
        decay: buf.readFloatLE(offset + 8),
        sustain: buf.readFloatLE(offset + 12),
        release: buf.readFloatLE(offset + 16),
        delay: buf.readFloatLE(offset + 20),
        delayFeedback: buf.readFloatLE(offset + 24),
        delayMix: buf.readFloatLE(offset + 28),
      });
      offset += 32;
    }
  }

  return { version, flags, frames, sampleRate, channelCount, busCount, events, channelExt };
}

function maxSimultaneousVoices(events) {
  const edges = [];
  for (const e of events) {
    edges.push([e.frame, 1]);
    edges.push([e.frame + e.length, -1]);
  }
  // Process note-offs before note-ons at the exact same frame.
  edges.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let active = 0;
  let maxActive = 0;
  for (const [, delta] of edges) {
    active += delta;
    if (active > maxActive) maxActive = active;
  }
  return maxActive;
}

function preparePhrase(dir, env, name, source) {
  const file = join(dir, `${name}.js`);
  const hmp2Path = join(dir, `${name}.hmp2`);
  const wavPath = join(dir, `${name}.wav`);
  writeFileSync(file, source);

  const check = JSON.parse(runHem(['check', file, '--strict'], env));
  assert.equal(check.ok, true, `${name}: check --strict failed`);
  assert.equal(check.format, 'v2', `${name}: expected v2 format`);

  const eventsJson = runHem(['events', file, '--format', 'json'], env);
  const eventsJson2 = runHem(['events', file, '--format', 'json'], env);
  assert.equal(eventsJson, eventsJson2, `${name}: events export must be deterministic`);
  const song = JSON.parse(eventsJson);

  runHem(['pack', file, '-o', hmp2Path, '--strict'], env);
  const hmp2 = parseHmp2(readFileSync(hmp2Path));

  // Confirm HMP2 events are non-decreasing in start frame.
  for (let i = 1; i < hmp2.events.length; i++) {
    assert.ok(
      hmp2.events[i].frame >= hmp2.events[i - 1].frame,
      `${name}: HMP2 events out of order at index ${i}`,
    );
  }

  let wav = null;
  let renderReport = null;
  if (!SKIP_RENDER) {
    renderReport = JSON.parse(runHem(['render', file, '--strict', '-o', wavPath], env));
    assert.equal(renderReport.sampleRate, SAMPLE_RATE, `${name}: render sample rate`);
    assert.ok(renderReport.peak > 0 && Number.isFinite(renderReport.peak), `${name}: non-silent finite peak`);
    assert.ok(renderReport.rms > 0 && Number.isFinite(renderReport.rms), `${name}: non-silent finite rms`);
    wav = readFileSync(wavPath);
  }

  return { song, hmp2, wav, renderReport };
}

test('issue #8: velocity contour timing, velocity scaling, accent cap, and layer brackets', (t) => {
  const dir = makeTempDir('hem8-vel-');
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const env = makeEnv(dir);

  const dyn = preparePhrase(dir, env, 'velocity', buildVelocityPhrase());
  const flat = preparePhrase(dir, env, 'velocity_flat', buildVelocityFlatPhrase());

  assert.equal(dyn.song.events.length, VELOCITY_NOTES.length);
  assert.equal(dyn.hmp2.events.length, VELOCITY_NOTES.length);

  for (let i = 0; i < VELOCITY_NOTES.length; i++) {
    const spec = VELOCITY_NOTES[i];
    const accent = spec.accent ? 1.25 : 1.0;
    const expectedStart = spec.beat * SEC_PER_BEAT;
    const expectedDur = spec.dur * SEC_PER_BEAT;
    const expectedFreq = MIDI_TO_HZ(noteToMidi(spec.note));
    const expectedBridgeGain = spec.vel * CHANNEL_GAIN_LIN * accent;
    const expectedHmpGain = spec.vel * accent;

    const ev = dyn.song.events[i];
    approx(ev.start, expectedStart, 1e-9, `vel[${i}].start`);
    approx(ev.dur, expectedDur, 1e-9, `vel[${i}].dur`);
    approx(ev.freq, expectedFreq, 1e-6, `vel[${i}].freq`);
    approx(ev.gain, expectedBridgeGain, 1e-9, `vel[${i}].gain`);

    const hv = dyn.hmp2.events[i];
    assert.equal(hv.frame, Math.floor(expectedStart * SAMPLE_RATE), `vel hmp2[${i}].frame`);
    assert.equal(hv.length, Math.ceil(expectedDur * SAMPLE_RATE), `vel hmp2[${i}].length`);
    approx(hv.freq, expectedFreq, 1e-3, `vel hmp2[${i}].freq`);
    approx(hv.gain, expectedHmpGain, 1e-5, `vel hmp2[${i}].gain`);
    assert.ok(hv.gain > 0 && hv.gain <= 1.25, `vel hmp2[${i}].gain within HMP2 bounds`);
  }

  // Strictly ascending dynamic ramp through the climax at index 7 (0.92 * 1.25 = 1.15).
  for (let i = 1; i <= 7; i++) {
    assert.ok(dyn.hmp2.events[i].gain > dyn.hmp2.events[i - 1].gain, `ramp step ${i}`);
  }
  assert.ok(dyn.hmp2.events[8].gain < dyn.hmp2.events[7].gain, 'post-climax drop');
  assert.ok(dyn.hmp2.events[9].gain < dyn.hmp2.events[8].gain, 'final resolution drop');

  // Verify velocity layer brackets around 0.49 and 0.79 for acoustic studio_upright reuse.
  assert.ok(dyn.hmp2.events[2].gain < 0.49 && dyn.hmp2.events[3].gain > 0.49, 'brackets 0.49 threshold');
  assert.ok(dyn.hmp2.events[5].gain < 0.79 && dyn.hmp2.events[6].gain > 0.79, 'brackets 0.79 threshold');
  approx(dyn.hmp2.events[7].gain, 1.15, 1e-5, 'accented climax gain');

  if (!SKIP_RENDER) {
    assert.ok(!dyn.wav.equals(flat.wav), 'dynamic velocity render must differ from flat control');
  }
});

test('issue #8: legato overlap, dyad grouping, >100 ms rest separation, and phrase breath', (t) => {
  const dir = makeTempDir('hem8-leg-');
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const env = makeEnv(dir);

  const leg = preparePhrase(dir, env, 'legato', buildLegatoPhrase());
  const nat = preparePhrase(dir, env, 'legato_natural', buildLegatoNaturalPhrase());

  assert.equal(leg.song.events.length, LEGATO_NOTES.length);
  assert.equal(leg.hmp2.events.length, LEGATO_NOTES.length);
  assert.equal(nat.hmp2.events.length, LEGATO_NOTES.length);

  // Confirm legacy bridge preserves authored timing/velocity (expression is native HMP2 only).
  for (let i = 0; i < LEGATO_NOTES.length; i++) {
    const spec = LEGATO_NOTES[i];
    approx(leg.song.events[i].start, spec.beat * SEC_PER_BEAT, 1e-9, `legato bridge[${i}].start`);
    approx(leg.song.events[i].dur, spec.dur * SEC_PER_BEAT, 1e-9, `legato bridge[${i}].dur`);
    approx(leg.song.events[i].gain, spec.vel * CHANNEL_GAIN_LIN, 1e-9, `legato bridge[${i}].gain`);
    assert.equal(nat.hmp2.events[i].length, Math.ceil(spec.dur * SEC_PER_BEAT * SAMPLE_RATE), `natural hmp2[${i}].length`);
  }

  // Exact post-expression HMP2 lengths at 48 kHz:
  // - indices 0..3: close gaps (<= 100 ms) extended to next onset + 480 frames (+10 ms)
  // - indices 4..5: dyad at 4.0 and 4.02 beats (96000 and 96479 via f64 floor of 4.02*0.5*48000,
  //                 offset 479 frames < 1200 frame / 25 ms chord threshold),
  //                 both bridged to beat 5.0 (frame 120000) + 480 frames = 120480
  // - index 6: 200 ms rest gap (> 100 ms) MUST NOT bridge; stays 14400 frames
  // - index 7: bridged to beat 7.0 + 480 frames
  // - index 8: phrase boundary at beat 8.0 with breathMs=120 -> 24000 - 5760 = 18240 frames
  // - indices 9..11: bridged +480 frames
  // - index 12: final note has no follower -> stays 19200 frames
  const dyadFrame1 = Math.floor(LEGATO_NOTES[5].beat * SEC_PER_BEAT * SAMPLE_RATE);
  const expectedFrames = [
    24480, 24480, 24480, 24480,
    24480, 120480 - dyadFrame1,
    14400,
    24480,
    18240,
    24480, 24480, 24480,
    19200,
  ];
  for (let i = 0; i < expectedFrames.length; i++) {
    assert.equal(leg.hmp2.events[i].length, expectedFrames[i], `legato hmp2[${i}].length`);
    assert.equal(leg.hmp2.events[i].frame, Math.floor(LEGATO_NOTES[i].beat * SEC_PER_BEAT * SAMPLE_RATE), `legato hmp2[${i}].frame`);
  }

  // Dyad voices both release at exact same overlapped frame (120480 = 120000 + 480).
  assert.equal(leg.hmp2.events[4].frame + leg.hmp2.events[4].length, 120480);
  assert.equal(leg.hmp2.events[5].frame + leg.hmp2.events[5].length, 120480);
  assert.equal(leg.hmp2.events[5].frame - leg.hmp2.events[4].frame, dyadFrame1 - 96000, 'dyad onset offset within 25 ms');

  // Verify the 200 ms rest stays open in legato mode.
  const restGap = leg.hmp2.events[7].frame - (leg.hmp2.events[6].frame + leg.hmp2.events[6].length);
  assert.equal(restGap, 9600, '200 ms rest gap preserved');

  // Verify phrase boundary breath creates a 120 ms (5760 frame) release gap.
  const breathGap = leg.hmp2.events[9].frame - (leg.hmp2.events[8].frame + leg.hmp2.events[8].length);
  assert.equal(breathGap, 5760, '120 ms phrase breath gap');

  if (!SKIP_RENDER) {
    assert.ok(!leg.wav.equals(nat.wav), 'legato render must differ from natural control');
  }
});

test('issue #8: sustain envelope metadata, overlapping voices, and phrase arc dynamics', (t) => {
  const dir = makeTempDir('hem8-sus-');
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const env = makeEnv(dir);

  const sus = preparePhrase(dir, env, 'sustain', buildSustainPhrase());
  const dry = preparePhrase(dir, env, 'sustain_dry', buildSustainDryPhrase());

  assert.equal(sus.song.events.length, SUSTAIN_NOTES.length);
  assert.equal(sus.hmp2.events.length, SUSTAIN_NOTES.length);
  assert.equal(sus.hmp2.version, 2, 'ADSR channel extension requires HMP2 v2');

  // Verify ADSR metadata in both legacy bridge events and HMP2 v2 channel extension.
  for (let i = 0; i < SUSTAIN_NOTES.length; i++) {
    const ev = sus.song.events[i];
    approx(ev.attack, SUSTAIN_ADSR.attack, 1e-9, `sus bridge[${i}].attack`);
    approx(ev.decay, SUSTAIN_ADSR.decay, 1e-9, `sus bridge[${i}].decay`);
    approx(ev.sustain, SUSTAIN_ADSR.sustain, 1e-9, `sus bridge[${i}].sustain`);
    approx(ev.release, SUSTAIN_ADSR.release, 1e-9, `sus bridge[${i}].release`);
    approx(ev.dur, SUSTAIN_NOTES[i].dur * SEC_PER_BEAT, 1e-9, `sus bridge[${i}].dur`);
  }
  const chExt = sus.hmp2.channelExt[0];
  approx(chExt.attack, SUSTAIN_ADSR.attack, 1e-6, 'hmp2 ext attack');
  approx(chExt.decay, SUSTAIN_ADSR.decay, 1e-6, 'hmp2 ext decay');
  approx(chExt.sustain, SUSTAIN_ADSR.sustain, 1e-6, 'hmp2 ext sustain');
  approx(chExt.release, SUSTAIN_ADSR.release, 1e-6, 'hmp2 ext release');

  // Verify overlapping polyphonic sustain (up to 4 simultaneous held notes) vs dry control (1).
  assert.equal(maxSimultaneousVoices(sus.hmp2.events), 4, 'sustain overlaps 4 voices');
  assert.equal(maxSimultaneousVoices(dry.hmp2.events), 1, 'dry control has no overlap');

  // Verify phrase arc scaling matches expression.rs formula.
  const phraseFrames = SUSTAIN_EXPRESSION.phraseBeats * FRAMES_PER_BEAT;
  for (let i = 0; i < SUSTAIN_NOTES.length; i++) {
    const hv = sus.hmp2.events[i];
    const spec = SUSTAIN_NOTES[i];
    const start = Math.floor(spec.beat * FRAMES_PER_BEAT);
    const phase = ((start + 0.02 * SAMPLE_RATE) / phraseFrames) % 1;
    const dynamic = 1 + SUSTAIN_EXPRESSION.arc * (2 * Math.sin(Math.PI * phase) - 1);
    approx(hv.frame, start, 0, `sus hmp2[${i}].frame`);
    assert.equal(hv.length, Math.ceil(spec.dur * FRAMES_PER_BEAT), `sus hmp2[${i}].length`);
    approx(hv.gain, spec.vel * dynamic, 1e-5, `sus hmp2[${i}].gain (arc)`);
  }

  // Phrase center (beat 4) swells louder relative to authored vel than phrase edges (beats 0 and 8).
  const ratioEdge0 = sus.hmp2.events[0].gain / SUSTAIN_NOTES[0].vel;
  const ratioMid = sus.hmp2.events[4].gain / SUSTAIN_NOTES[4].vel;
  const ratioEdge1 = sus.hmp2.events[8].gain / SUSTAIN_NOTES[8].vel;
  assert.ok(ratioMid > ratioEdge0 && ratioMid > ratioEdge1, 'phrase arc peaks mid-phrase');

  if (!SKIP_RENDER) {
    assert.ok(!sus.wav.equals(dry.wav), 'sustain render must differ from dry control');
  }
});

test('issue #8: repeated notes exact IOI, pitch invariance, distinct seeds, and repeat expansion', (t) => {
  const dir = makeTempDir('hem8-rep-');
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const env = makeEnv(dir);

  const rep = preparePhrase(dir, env, 'repeated_notes', buildRepeatedPhrase());
  const flat = preparePhrase(dir, env, 'repeated_flat', buildRepeatedFlatPhrase());
  const expanded = expandRepeated(REPEATED_BAR_NOTES, 2, 4);

  assert.equal(rep.song.events.length, expanded.length);
  assert.equal(rep.hmp2.events.length, expanded.length);

  for (let i = 0; i < expanded.length; i++) {
    const spec = expanded[i];
    const accent = spec.accent ? 1.25 : 1.0;
    const expectedStart = spec.beat * SEC_PER_BEAT;
    const expectedFreq = MIDI_TO_HZ(noteToMidi(spec.note));
    const ev = rep.song.events[i];
    const hv = rep.hmp2.events[i];

    approx(ev.start, expectedStart, 1e-9, `rep bridge[${i}].start`);
    approx(ev.dur, spec.dur * SEC_PER_BEAT, 1e-9, `rep bridge[${i}].dur`);
    approx(ev.freq, expectedFreq, 1e-6, `rep bridge[${i}].freq`);
    approx(ev.gain, spec.vel * CHANNEL_GAIN_LIN * accent, 1e-9, `rep bridge[${i}].gain`);

    assert.equal(hv.frame, Math.floor(expectedStart * SAMPLE_RATE), `rep hmp2[${i}].frame`);
    assert.equal(hv.length, Math.ceil(spec.dur * FRAMES_PER_BEAT), `rep hmp2[${i}].length`);
    approx(hv.freq, expectedFreq, 1e-3, `rep hmp2[${i}].freq`);
    approx(hv.gain, spec.vel * accent, 1e-5, `rep hmp2[${i}].gain`);
    assert.ok(hv.seed > 0, `rep hmp2[${i}].seed must be non-zero`);
  }

  // Exact frame-level IOIs: 16th notes (6000 frames = 125 ms) and 8th notes (12000 frames = 250 ms).
  for (const r of [0, 12]) {
    for (let i = 0; i < 3; i++) {
      assert.equal(rep.hmp2.events[r + i + 1].frame - rep.hmp2.events[r + i].frame, 6000, '16th IOI');
      assert.equal(rep.hmp2.events[r + i + 1].freq, rep.hmp2.events[r + i].freq, 'same pitch c4');
    }
    for (let i = 4; i < 7; i++) {
      assert.equal(rep.hmp2.events[r + i + 1].frame - rep.hmp2.events[r + i].frame, 12000, '8th IOI');
      assert.equal(rep.hmp2.events[r + i + 1].freq, rep.hmp2.events[r + i].freq, 'same pitch c4');
    }
    for (let i = 8; i < 11; i++) {
      assert.equal(rep.hmp2.events[r + i + 1].frame - rep.hmp2.events[r + i].frame, 6000, 'turnaround 16th IOI');
      assert.equal(rep.hmp2.events[r + i + 1].freq, rep.hmp2.events[r + i].freq, 'same pitch g3');
    }
  }

  // Distinct deterministic seeds across all repeated events (no duplicate seed collapse).
  const seeds = new Set(rep.hmp2.events.map((e) => e.seed));
  assert.equal(seeds.size, expanded.length, 'every repeated hit has a unique deterministic seed');

  // Playlist repeat must reproduce identical gains without double-applying gain.
  for (let i = 0; i < 12; i++) {
    approx(rep.hmp2.events[i + 12].gain, rep.hmp2.events[i].gain, 1e-6, `repeat[${i}] gain parity`);
  }
  // Accented turnaround note hits 0.94 * 1.25 = 1.175 within HMP2 limit.
  approx(rep.hmp2.events[8].gain, 1.175, 1e-5, 'turnaround accent gain');

  if (!SKIP_RENDER) {
    assert.ok(!rep.wav.equals(flat.wav), 'dynamic repeated-note render must differ from flat control');
  }
});
