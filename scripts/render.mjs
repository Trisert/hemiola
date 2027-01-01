#!/usr/bin/env bun
// Headless, Baku-style render: PsychoScript + Strudel song script -> Blood wasm -> WAV.
// Usage: bun scripts/render.mjs [song.ps.js] [out.wav] [--json out.json] [--sr 44100]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { run } from '../runtime/src/run.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
let sourcePath = path.join(root, 'runtime/examples/demo-song.js');
let outPath = path.join(root, 'tests/demo.wav');
let jsonOut = null;
let sr = 48000;
const positional = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--json') jsonOut = args[++i];
  else if (args[i] === '--sr') sr = Number(args[++i]);
  else positional.push(args[i]);
}
if (positional[0]) sourcePath = path.resolve(positional[0]);
if (positional[1]) outPath = path.resolve(positional[1]);

const source = fs.readFileSync(sourcePath, 'utf8');
const t0 = performance.now();
const song = await run(source);
const compileMs = performance.now() - t0;

const wasmBytes = fs.readFileSync(path.join(root, 'engine/engine.wasm'));
const mod = await WebAssembly.compile(wasmBytes);
const imports = WebAssembly.Module.imports(mod);
if (imports.length) throw new Error('engine.wasm has unexpected imports');
const instance = await WebAssembly.instantiate(mod, {});
const e = instance.exports;
e.__wasm_call_ctors?.();

const frames = Math.max(1, Math.round(song.durationSec * sr));
const packed = new Uint8Array(song.events.length * 32);
const dv = new DataView(packed.buffer);
song.events.forEach((ev, i) => {
  const o = i * 32;
  dv.setUint32(o + 0, Math.max(0, Math.round(ev.start * sr)), true);
  dv.setUint32(o + 4, Math.max(1, Math.round(ev.dur * sr)), true);
  dv.setFloat32(o + 8, ev.freq, true);
  dv.setFloat32(o + 12, ev.gain, true);
  dv.setUint32(o + 16, ev.timbre, true);
  dv.setFloat32(o + 20, 0, true);
});
let evPtr = 0, outPtr = 0, pcm, renderMs = 0;
try {
  evPtr = e.blood_alloc(packed.length, 16);
  outPtr = e.blood_alloc(frames * 4, 16);
  if (!evPtr || !outPtr) throw new Error('wasm allocation failed');
  new Uint8Array(e.memory.buffer, evPtr, packed.length).set(packed);
  const tr0 = performance.now();
  const rc = e.render_events(evPtr, packed.length, outPtr, frames, sr);
  if (rc !== 0) throw new Error('render_events returned ' + rc);
  pcm = new Float32Array(e.memory.buffer, outPtr, frames).slice();
  renderMs = performance.now() - tr0;
} finally {
  // Blood >= 0.0.27 retires the allocator after a trap; never mask the original error.
  if (evPtr) try { e.blood_free(evPtr, packed.length); } catch {}
  if (outPtr) try { e.blood_free(outPtr, frames * 4); } catch {}
}

let peak = 0, sumSq = 0;
for (let i = 0; i < pcm.length; i++) {
  const a = Math.abs(pcm[i]);
  if (a > peak) peak = a;
  sumSq += pcm[i] * pcm[i];
}
const rms = Math.sqrt(sumSq / pcm.length);

// 16-bit mono WAV
function writeWav(file, samples, rate) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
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
    const v = Math.max(-1, Math.min(1, samples[i]));
    buf.writeInt16LE(Math.round(v * 32767), 44 + i * 2);
  }
  fs.writeFileSync(file, buf);
}
writeWav(outPath, pcm, sr);
if (jsonOut) {
  fs.mkdirSync(path.dirname(path.resolve(jsonOut)), { recursive: true });
  fs.writeFileSync(path.resolve(jsonOut), JSON.stringify(song, null, 2));
}
const report = {
  title: song.title,
  tempo: song.tempo,
  durationSec: song.durationSec,
  events: song.events.length,
  tracks: [...new Set(song.events.map((x) => x.track))],
  sampleRate: sr,
  frames,
  compileMs: +compileMs.toFixed(1),
  renderMs: +renderMs.toFixed(1),
  peak: +peak.toFixed(4),
  rms: +rms.toFixed(4),
  wav: outPath,
  wavBytes: fs.statSync(outPath).size,
};
console.log(JSON.stringify(report, null, 2));
if (!(peak > 0.01)) throw new Error('rendered audio is silent');
