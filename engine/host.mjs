// Node-side host helpers around engine.wasm (shared by CLI, render script, daemon).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const ENGINE_SR = 48000;

export function loadEngine(wasmPath = path.join(here, 'engine.wasm')) {
  const wasm = fs.readFileSync(wasmPath);
  const mod = new WebAssembly.Module(wasm);
  const imports = WebAssembly.Module.imports(mod);
  if (imports.length) throw new Error('engine.wasm has unexpected imports: ' + imports.map((x) => x.name).join(','));
  const inst = new WebAssembly.Instance(mod, {});
  inst.exports.__wasm_call_ctors?.();
  return inst.exports;
}

export const EVENT_RECORD_BYTES = 64;

export function packEvents(events, sr) {
  const packed = new Uint8Array(events.length * EVENT_RECORD_BYTES);
  const dv = new DataView(packed.buffer);
  const num = (v, d) => (Number.isFinite(v) ? v : d);
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  events.forEach((ev, i) => {
    const o = i * EVENT_RECORD_BYTES;
    dv.setUint32(o + 0, Math.max(0, Math.round(ev.start * sr)), true);
    dv.setUint32(o + 4, Math.max(1, Math.round(ev.dur * sr)), true);
    dv.setFloat32(o + 8, Number.isFinite(ev.freq) ? ev.freq : 0, true);
    dv.setFloat32(o + 12, Number.isFinite(ev.gain) ? ev.gain : 0, true);
    dv.setUint32(o + 16, (ev.timbre | 0) & 3, true);
    dv.setFloat32(o + 20, 0, true);
    dv.setFloat32(o + 24, clamp(num(ev.attack, 0), 0, 5), true);
    dv.setFloat32(o + 28, clamp(num(ev.decay, 0.62), 0.01, 5), true);
    dv.setFloat32(o + 32, clamp(num(ev.sustain, 0.42), 0, 1), true);
    dv.setFloat32(o + 36, clamp(num(ev.release, 0.35), 0.01, 5), true);
    dv.setFloat32(o + 40, clamp(num(ev.cutoff, 0), 0, 20000), true);
    dv.setFloat32(o + 44, clamp(num(ev.delay, 0), 0, 2), true);
    dv.setFloat32(o + 48, clamp(num(ev.delayFeedback, 0.35), 0, 0.9), true);
    dv.setFloat32(o + 52, clamp(num(ev.delayMix, 0.3), 0, 1), true);
    dv.setFloat32(o + 56, 0, true);
    dv.setFloat32(o + 60, 0, true);
  });
  return packed;
}

export function renderSong(song, e, sr = ENGINE_SR) {
  if (sr !== ENGINE_SR) throw new Error(`engine requires sampleRate ${ENGINE_SR}`);
  const frames = Math.max(1, Math.round(song.durationSec * sr));
  const packed = packEvents(song.events, sr);
  const evPtr = e.blood_alloc(packed.length, 16);
  const outPtr = e.blood_alloc(frames * 4, 16);
  if (!evPtr || !outPtr) throw new Error('wasm allocation failed');
  try {
    new Uint8Array(e.memory.buffer, evPtr, packed.length).set(packed);
    const rc = e.render_events(evPtr, packed.length, outPtr, frames, sr);
    if (rc !== 0) throw new Error('render_events returned ' + rc);
    return new Float32Array(e.memory.buffer, outPtr, frames).slice();
  } finally {
    if (e.blood_free) {
      try { e.blood_free(evPtr, packed.length); } catch {}
      try { e.blood_free(outPtr, frames * 4); } catch {}
    }
  }
}

export function writeWav(file, samples, rate = ENGINE_SR) {
  fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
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

export function pcmStats(pcm) {
  let peak = 0, sumSq = 0, silent = 0;
  for (let i = 0; i < pcm.length; i++) {
    const v = pcm[i];
    const a = Math.abs(v);
    if (a > peak) peak = a;
    sumSq += v * v;
    if (a < 0.001) silent++;
  }
  return {
    frames: pcm.length,
    peak: +peak.toFixed(4),
    rms: +Math.sqrt(sumSq / Math.max(1, pcm.length)).toFixed(4),
    peakDb: peak > 0 ? +(20 * Math.log10(peak)).toFixed(2) : null,
    rmsDb: sumSq > 0 ? +(10 * Math.log10(sumSq / pcm.length)).toFixed(2) : null,
    silentPct: +((silent / pcm.length) * 100).toFixed(1),
  };
}

export function readWavPcm16(file) {
  const b = fs.readFileSync(file);
  if (b.toString('ascii', 0, 4) !== 'RIFF' || b.toString('ascii', 8, 12) !== 'WAVE') throw new Error('not a WAV file');
  let pos = 12, fmt = null, data = null;
  while (pos + 8 <= b.length) {
    const id = b.toString('ascii', pos, pos + 4);
    const size = b.readUInt32LE(pos + 4);
    const body = pos + 8;
    if (id === 'fmt ') fmt = { format: b.readUInt16LE(body), channels: b.readUInt16LE(body + 2), rate: b.readUInt32LE(body + 4), bits: b.readUInt16LE(body + 14) };
    if (id === 'data') { data = b.subarray(body, body + size); break; }
    pos = body + size + (size % 2);
  }
  if (!fmt || !data) throw new Error('WAV missing fmt/data');
  if (fmt.format !== 1 || fmt.bits !== 16) throw new Error('only PCM16 WAV supported');
  const n = Math.floor(data.length / 2);
  const samples = new Float32Array(n);
  for (let i = 0; i < n; i++) samples[i] = data.readInt16LE(i * 2) / 32768;
  return { ...fmt, frames: Math.floor(n / fmt.channels), samples };
}
