// Blood wasm engine bridge: events -> 64-byte records -> PCM @ 48 kHz -> WAV.
export const SR = 48000;
export const TIMBRES = ['fm', 'pluck', 'kick', 'hat'];
export const TIMBRE_LABEL = { 0: 'FM Synth', 1: 'Pluck', 2: 'Kick', 3: 'Hat' };

export async function loadEngine() {
  try {
    const res = await fetch('/engine.wasm');
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const bytes = await res.arrayBuffer();
    const mod = await WebAssembly.compile(bytes);
    const imports = WebAssembly.Module.imports(mod);
    if (imports.length) throw new Error('unexpected imports: ' + imports.map((i) => i.module + '.' + i.name).join(', '));
    const instance = await WebAssembly.instantiate(mod, {});
    instance.exports.__wasm_call_ctors?.();
    return { wasm: instance.exports, error: null };
  } catch (e) {
    return { wasm: null, error: String(e && e.message ? e.message : e) };
  }
}

function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
function num(v, d) { return Number.isFinite(v) ? v : d; }

export function packEvents(events, sr = SR) {
  const REC = 64;
  const buf = new ArrayBuffer(events.length * REC);
  const dv = new DataView(buf);
  events.forEach((ev, i) => {
    const o = i * REC;
    const start = Math.max(0, Math.round(ev.start * sr));
    const len = Math.max(1, Math.round(ev.dur * sr));
    dv.setUint32(o + 0, start, true);
    dv.setUint32(o + 4, len, true);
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
  return new Uint8Array(buf);
}

export function renderWithWasm(wasm, song, sr = SR) {
  if (!wasm || !wasm.memory || !wasm.render_events) throw new Error('wasm engine unavailable');
  const frames = Math.max(1, Math.round(song.durationSec * sr));
  if (!song.events.length) return new Float32Array(frames);
  const packed = packEvents(song.events, sr);
  const alloc = wasm.blood_alloc || wasm.alloc;
  const free = wasm.blood_free || wasm.dealloc;
  if (!alloc) throw new Error('no allocator export');
  const evPtr = alloc(packed.length, 16);
  if (!evPtr) throw new Error('wasm allocation failed');
  let outPtr;
  try {
    outPtr = alloc(frames * 4, 16);
    if (!outPtr) throw new Error('wasm allocation failed');
    new Uint8Array(wasm.memory.buffer, evPtr, packed.length).set(packed);
    const rc = wasm.render_events(evPtr, packed.length, outPtr, frames, sr);
    if (rc !== 0) throw new Error('render_events rc=' + rc);
    return new Float32Array(wasm.memory.buffer, outPtr, frames).slice();
  } finally {
    if (free) {
      try { free(evPtr, packed.length); } catch {}
      try { if (outPtr) free(outPtr, frames * 4); } catch {}
    }
  }
}

// Lightweight JS synth used only if engine.wasm is unavailable.
export function renderFallback(song, sr = SR) {
  const frames = Math.max(1, Math.round(song.durationSec * sr));
  const out = new Float32Array(frames);
  const TAU = Math.PI * 2;
  for (let ei = 0; ei < song.events.length; ei++) {
    const ev = song.events[ei];
    const start = Math.max(0, Math.round(ev.start * sr));
    const len = Math.max(1, Math.round(ev.dur * sr));
    if (start >= frames) continue;
    const stop = Math.min(frames, start + len);
    const durS = len / sr;
    const f = ev.freq > 0 ? ev.freq : 440;
    let st = (0x9e3779b9 ^ Math.imul(ei + 1, 2654435761)) >>> 0;
    let prev = 0;
    for (let fr = start; fr < stop; fr++) {
      const t = (fr - start) / sr;
      const rem = durS - t;
      const edge = Math.min(t < 0.004 ? t / 0.004 : 1, rem < 0.012 ? Math.max(0, rem / 0.012) : 1);
      let s = 0;
      if (ev.timbre === 0) s = Math.sin(TAU * f * t) * edge;
      else if (ev.timbre === 1) {
        const ph = TAU * f * t;
        s = (Math.sin(ph) + 0.45 * Math.sin(ph * 2) + 0.2 * Math.sin(ph * 3)) * Math.exp(-t * 5) * edge * 0.65;
      } else if (ev.timbre === 2) {
        const phase = TAU * (44 * t + 125 * (1 - Math.exp(-t * 26)) / 26);
        const click = t < 0.006 ? (1 - t / 0.006) * 0.35 : 0;
        s = (Math.sin(phase) * Math.exp(-t * 9) + click) * edge * 0.95;
      } else {
        st ^= st << 13; st >>>= 0; st ^= st >>> 17; st ^= st << 5; st >>>= 0;
        const n = ((st & 0xffff) / 32768) - 1;
        s = (n - prev) * Math.exp(-t * 34) * edge * 0.28;
        prev = n;
      }
      out[fr] += s * ev.gain;
    }
  }
  for (let i = 0; i < frames; i++) {
    const x = out[i];
    const ax = Math.abs(x);
    out[i] = Math.max(-0.98, Math.min(0.98, ax > 0 ? x / (1 + ax * 0.35) : 0));
  }
  return out;
}

export function renderSong(song, wasm) {
  const t0 = performance.now();
  let pcm;
  let mode;
  if (wasm) {
    try {
      pcm = renderWithWasm(wasm, song, SR);
      mode = 'wasm';
    } catch (e) {
      console.warn('wasm render failed, using JS fallback:', e);
      pcm = renderFallback(song, SR);
      mode = 'js-fallback';
    }
  } else {
    pcm = renderFallback(song, SR);
    mode = 'js-fallback';
  }
  let peak = 0;
  let sumSq = 0;
  for (let i = 0; i < pcm.length; i++) {
    const a = Math.abs(pcm[i]);
    if (a > peak) peak = a;
    sumSq += pcm[i] * pcm[i];
  }
  return {
    pcm,
    mode,
    renderMs: performance.now() - t0,
    peak,
    rms: Math.sqrt(sumSq / Math.max(1, pcm.length)),
  };
}

export function encodeWav(pcm, sr = SR) {
  const n = pcm.length;
  const buf = new ArrayBuffer(44 + n * 2);
  const dv = new DataView(buf);
  const str = (o, s) => { for (let i = 0; i < s.length; i++) dv.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF');
  dv.setUint32(4, 36 + n * 2, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  dv.setUint32(16, 16, true);
  dv.setUint16(20, 1, true);
  dv.setUint16(22, 1, true);
  dv.setUint32(24, sr, true);
  dv.setUint32(28, sr * 2, true);
  dv.setUint16(32, 2, true);
  dv.setUint16(34, 16, true);
  str(36, 'data');
  dv.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) {
    const s = Math.max(-1, Math.min(1, pcm[i]));
    dv.setInt16(44 + i * 2, Math.round(s < 0 ? s * 32768 : s * 32767), true);
  }
  return new Blob([buf], { type: 'audio/wav' });
}
