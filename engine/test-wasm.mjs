#!/usr/bin/env bun
// Engine self-test: load engine.wasm, render a pattern, check determinism and write WAV.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const wasmPath = path.join(here, 'engine.wasm');
const bytes = fs.readFileSync(wasmPath);
const mod = new WebAssembly.Module(bytes);
const imports = WebAssembly.Module.imports(mod);
if (imports.length) {
  console.error('engine.wasm must have no imports, got:', imports);
  process.exit(1);
}
const instance = await WebAssembly.instantiate(mod, {});
const e = instance.exports;
e.__wasm_call_ctors?.();

const sr = 48000;
const durationSec = 2;
const frames = Math.round(sr * durationSec);

function packEvent({ start, dur, freq, gain, timbre, attack = 0, decay = 0.62, sustain = 0.42, release = 0.35, cutoff = 0, delay = 0, delayFeedback = 0.35, delayMix = 0.3 }) {
  const b = new ArrayBuffer(64);
  const dv = new DataView(b);
  dv.setUint32(0, Math.round(start * sr), true);
  dv.setUint32(4, Math.max(1, Math.round(dur * sr)), true);
  dv.setFloat32(8, freq, true);
  dv.setFloat32(12, gain, true);
  dv.setUint32(16, timbre, true);
  dv.setFloat32(20, 0, true);
  dv.setFloat32(24, attack, true);
  dv.setFloat32(28, decay, true);
  dv.setFloat32(32, sustain, true);
  dv.setFloat32(36, release, true);
  dv.setFloat32(40, cutoff, true);
  dv.setFloat32(44, delay, true);
  dv.setFloat32(48, delayFeedback, true);
  dv.setFloat32(52, delayMix, true);
  return new Uint8Array(b);
}

const evs = [];
for (let i = 0; i < 8; i++) {
  evs.push({ start: i * 0.25, dur: 0.12, freq: 55, gain: 0.9, timbre: 2 }); // kick
  evs.push({ start: i * 0.25 + 0.125, dur: 0.06, freq: 8000, gain: 0.35, timbre: 3 }); // hat
}
for (let i = 0; i < 8; i++) {
  const freqs = [110, 110, 130.81, 110, 146.83, 110, 98, 110];
  evs.push({ start: i * 0.25, dur: 0.22, freq: freqs[i], gain: 0.5, timbre: 1 });
}
[220, 261.63, 329.63, 392].forEach((f, i) => evs.push({ start: 0.5 + i * 0.25, dur: 0.22, freq: f, gain: 0.3, timbre: 0 }));

const packed = new Uint8Array(evs.length * 64);
evs.forEach((ev, i) => packed.set(packEvent(ev), i * 64));

function renderPacked(packedEvents, frameCount, guardFloats = 0) {
  const totalFrames = frameCount + guardFloats;
  const evAlloc = Math.max(1, packedEvents.length);
  const outAlloc = Math.max(1, totalFrames) * 4;
  const evPtr = e.blood_alloc(evAlloc, 16);
  const outPtr = e.blood_alloc(outAlloc, 16);
  if (!evPtr || !outPtr) throw new Error('alloc failed');
  try {
    if (packedEvents.length > 0) new Uint8Array(e.memory.buffer, evPtr, packedEvents.length).set(packedEvents);
    if (totalFrames > 0) new Float32Array(e.memory.buffer, outPtr, totalFrames).fill(0);
    const rc = e.render_events(evPtr, packedEvents.length, outPtr, frameCount, sr);
    if (rc !== 0) throw new Error('render_events failed rc=' + rc);
    const out = new Float32Array(e.memory.buffer, outPtr, totalFrames).slice();
    return { pcm: out.subarray(0, frameCount), guard: out.subarray(frameCount) };
  } finally {
    e.blood_free(evPtr, evAlloc);
    e.blood_free(outPtr, outAlloc);
  }
}

function renderEvent(event, frameCount, guardFloats = 0) {
  return renderPacked(packEvent(event), frameCount, guardFloats);
}

const softLimit = (x) => {
  if (!(x > 0) && !(x < 0)) return 0;
  return Math.max(-0.98, Math.min(0.98, x / (1 + 0.35 * Math.abs(x))));
};
const invSoftLimit = (y) => y / (1 - 0.35 * Math.abs(y));
function assert(ok, message) {
  if (!ok) throw new Error('engine postprocess test FAILED: ' + message);
}

// render_events postprocessing: echo bypass, exactly 4 echo taps, and output end bounds.
function testEchoBypass() {
  const frameCount = 2400;
  const base = { start: 0, dur: 480 / sr, freq: 8000, gain: 0.05, timbre: 3, delay: 0, delayFeedback: 0.6, delayMix: 0.5 };
  const dry = renderEvent(base, frameCount).pcm;
  let dryPeak = 0;
  for (const v of dry) dryPeak = Math.max(dryPeak, Math.abs(v));
  assert(dryPeak > 0.001, 'dry reference must be audible, peak=' + dryPeak);
  const variants = [
    ['delay=0', { ...base, delay: 0 }],
    ['delay<=5ms threshold', { ...base, delay: 0.004 }],
    ['negative delay', { ...base, delay: -1 }],
    ['delayMix=0', { ...base, delay: 0.015625, delayMix: 0 }],
    ['negative delayMix', { ...base, delay: 0.015625, delayMix: -0.5 }],
  ];
  for (const [name, ev] of variants) {
    const out = renderEvent(ev, frameCount).pcm;
    let diff = 0;
    for (let i = 0; i < frameCount; i++) diff = Math.max(diff, Math.abs(out[i] - dry[i]));
    assert(diff === 0, `echo bypass (${name}) changed dry output by ${diff}`);
  }
}

function testFourEchoTaps() {
  const delayFrames = 750; // 750 / 48000 = 0.015625 is exact in f32.
  const delaySec = delayFrames / sr;
  const delayFeedback = 0.5;
  const delayMix = 0.5;
  const frameCount = 6000;
  const dur = 480;
  const base = { start: 0, dur: dur / sr, freq: 8000, gain: 0.05, timbre: 3, delay: 0, delayFeedback, delayMix };
  const dry = renderEvent(base, frameCount).pcm;
  const wet = renderEvent({ ...base, delay: delaySec }, frameCount).pcm;
  let dryPeak = 0;
  for (let i = 0; i < dur; i++) dryPeak = Math.max(dryPeak, Math.abs(dry[i]));
  assert(dryPeak > 0.001 && dryPeak < 0.1, 'dry reference peak out of range: ' + dryPeak);
  for (let i = 0; i < dur; i++) {
    const diff = Math.abs(wet[i] - dry[i]);
    assert(diff === 0, `dry region changed by echo at ${i}: ${diff}`);
  }
  for (let tap = 1; tap <= 4; tap++) {
    const gain = delayMix * Math.pow(delayFeedback, tap - 1);
    let maxErr = 0;
    let tapPeak = 0;
    for (let i = 0; i < dur; i++) {
      const raw = invSoftLimit(dry[i]);
      const expected = softLimit(raw * gain);
      const actual = wet[tap * delayFrames + i];
      maxErr = Math.max(maxErr, Math.abs(actual - expected));
      tapPeak = Math.max(tapPeak, Math.abs(actual));
    }
    assert(maxErr < 1e-6, `echo tap ${tap} mismatch: maxErr=${maxErr}`);
    assert(tapPeak > 1e-5, `echo tap ${tap} missing: peak=${tapPeak}`);
    const gapStart = tap * delayFrames + dur;
    const gapEnd = (tap + 1) * delayFrames;
    for (let i = gapStart; i < Math.min(gapEnd, frameCount); i++) {
      assert(Math.abs(wet[i]) < 1e-7, `non-silent gap after tap ${tap} at ${i}: ${wet[i]}`);
    }
  }
  for (let i = 5 * delayFrames; i < frameCount; i++) {
    assert(Math.abs(wet[i]) < 1e-7, `unexpected sample beyond 4 echo taps at ${i}: ${wet[i]}`);
  }
}

function testEchoEndBounds() {
  const delayFrames = 750;
  const delaySec = delayFrames / sr;
  const delayFeedback = 0.5;
  const delayMix = 0.5;
  const start = 100;
  const dur = 40;
  const guardFloats = 1024;
  const base = { start: start / sr, dur: dur / sr, freq: 8000, gain: 0.05, timbre: 3, delay: 0, delayFeedback, delayMix };
  for (let boundaryTap = 1; boundaryTap <= 4; boundaryTap++) {
    // The boundary tap starts exactly at the output end and must be skipped.
    const frameCount = start + delayFrames * boundaryTap;
    const dryRes = renderEvent(base, frameCount, guardFloats);
    const wetRes = renderEvent({ ...base, delay: delaySec }, frameCount, guardFloats);
    for (let i = 0; i < guardFloats; i++) {
      assert(dryRes.guard[i] === 0, `dry guard modified at ${i}`);
      assert(wetRes.guard[i] === 0, `echo guard modified at ${i} for boundary tap ${boundaryTap}`);
    }
    const raw = new Float64Array(dur);
    for (let i = 0; i < dur; i++) raw[i] = invSoftLimit(dryRes.pcm[start + i]);
    const expected = new Float64Array(frameCount);
    for (let i = 0; i < dur; i++) {
      expected[start + i] += raw[i];
      for (let tap = 1; tap < boundaryTap; tap++) {
        const gain = delayMix * Math.pow(delayFeedback, tap - 1);
        expected[start + tap * delayFrames + i] += raw[i] * gain;
      }
    }
    for (let i = 0; i < frameCount; i++) {
      const diff = Math.abs(wetRes.pcm[i] - softLimit(expected[i]));
      assert(diff < 1e-6, `end bound tap ${boundaryTap} mismatch at ${i}: diff=${diff}`);
    }
    for (let tap = 1; tap < boundaryTap; tap++) {
      let peak = 0;
      for (let i = 0; i < dur; i++) peak = Math.max(peak, Math.abs(wetRes.pcm[start + tap * delayFrames + i]));
      assert(peak > 1e-5, `expected tap ${tap} missing before boundary ${boundaryTap}`);
    }
  }
}

const pcm = renderPacked(packed, frames).pcm;
const pcm2 = renderPacked(packed, frames).pcm;
let peak = 0;
let nonzero = 0;
let finite = true;
let maxDiff = 0;
for (let i = 0; i < frames; i++) {
  const v = pcm[i];
  if (!Number.isFinite(v)) finite = false;
  const a = Math.abs(v);
  if (a > peak) peak = a;
  if (a > 1e-5) nonzero++;
  maxDiff = Math.max(maxDiff, Math.abs(v - pcm2[i]));
}
console.log(JSON.stringify({ events: evs.length, frames, peak, nonzero, finite, deterministic: maxDiff === 0, lastSample: pcm[frames - 1] }));
if (!finite || peak > 1.0 || nonzero < frames * 0.05 || maxDiff !== 0 || pcm[frames - 1] !== 0) {
  console.error('engine self-test FAILED');
  process.exit(1);
}

testEchoBypass();
testFourEchoTaps();
testEchoEndBounds();
console.log('mono render_events postprocessing PASSED (bypass, 4 echo taps, end bounds)');

// write 16-bit mono WAV
function writeWav(file, samples, rate) {
  const buf = Buffer.alloc(44 + samples.length * 2);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + samples.length * 2, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(rate, 24);
  buf.writeUInt32LE(rate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(samples.length * 2, 40);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    buf.writeInt16LE(Math.round(s * 32767), 44 + i * 2);
  }
  fs.writeFileSync(file, buf);
}
writeWav(path.join(here, 'test-out.wav'), pcm, sr);
console.log('wrote engine/test-out.wav; engine self-test PASSED');
