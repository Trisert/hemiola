#!/usr/bin/env node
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

function render() {
  const evPtr = e.blood_alloc(packed.length, 16);
  const outPtr = e.blood_alloc(frames * 4, 16);
  if (!evPtr || !outPtr) throw new Error('alloc failed');
  new Uint8Array(e.memory.buffer, evPtr, packed.length).set(packed);
  const rc = e.render_events(evPtr, packed.length, outPtr, frames, sr);
  if (rc !== 0) throw new Error('render_events failed rc=' + rc);
  const out = new Float32Array(e.memory.buffer, outPtr, frames).slice();
  e.blood_free(evPtr, packed.length);
  e.blood_free(outPtr, frames * 4);
  return out;
}

const pcm = render();
const pcm2 = render();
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
