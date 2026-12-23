import fs from 'node:fs';
const mod = new WebAssembly.Module(fs.readFileSync('audio-spike.wasm'));
console.log('imports', WebAssembly.Module.imports(mod));
console.log('exports', WebAssembly.Module.exports(mod).map(x => x.name + ':' + x.kind).join(', '));
const inst = await WebAssembly.instantiate(mod, {});
const e = inst.exports;
e.__wasm_call_ctors?.();
const sr = 48000, frames = sr; // 1s
const ptr = e.blood_alloc(frames * 4, 16);
const rc = e.render_audio_osc(ptr, frames, sr, 110);
const pcm = new Float32Array(e.memory.buffer, ptr, frames).slice();
e.blood_free(ptr, frames * 4);
let peak = 0, nz = 0, finite = true;
for (const v of pcm) { if (!Number.isFinite(v)) finite = false; const a = Math.abs(v); if (a > peak) peak = a; if (a > 1e-4) nz++; }
// fundamental check: zero crossings ~ 220 in 1s for 110 Hz saw
let zc = 0; for (let i = 1; i < frames; i++) if ((pcm[i-1] < 0 && pcm[i] >= 0)) zc++;
console.log(JSON.stringify({ rc, peak: +peak.toFixed(3), nz, finite, zeroCrossingsPositive: zc }));
if (rc !== 0 || !finite || !(peak > 0.1) || Math.abs(zc - 110) > 2) { console.error('FAILED'); process.exit(1); }
console.log('audio pkg wasm spike PASSED');
