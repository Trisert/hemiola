// Bun Web Worker for isolated Blood WASM per-channel pre-master synthesis.
import fs from 'node:fs';

const SR = 48000;
let wasm = null;

function loadWasm(wasmPath) {
  const mod = new WebAssembly.Module(fs.readFileSync(wasmPath));
  const imports = WebAssembly.Module.imports(mod);
  if (imports.length) throw new Error(`unexpected wasm imports: ${imports.map((x) => x.name).join(',')}`);
  const inst = new WebAssembly.Instance(mod, {});
  inst.exports.__wasm_call_ctors?.();
  for (const name of ['memory', 'blood_alloc', 'blood_free', 'render_staged']) {
    if (!(name in inst.exports)) throw new Error(`engine.wasm missing export: ${name}`);
  }
  return inst.exports;
}

self.onmessage = (event) => {
  const msg = event.data;
  if (msg.type === 'init') {
    try {
      wasm = loadWasm(msg.wasmPath);
      self.postMessage({ type: 'ready', wasmMemoryBytes: wasm.memory.buffer.byteLength });
    } catch (err) {
      self.postMessage({ type: 'init-error', error: String(err?.message || err) });
    }
    return;
  }
  const { id, order, stem, frames, planBytes } = msg;
  const plan = planBytes instanceof Uint8Array ? planBytes : new Uint8Array(planBytes);
  const samples = frames * 2;
  const outFloats = samples * 2;
  let planPtr = 0;
  let outPtr = 0;
  try {
    if (!wasm) throw new Error('worker wasm not initialized');
    const t0 = performance.now();
    planPtr = wasm.blood_alloc(plan.length, 16);
    outPtr = wasm.blood_alloc(outFloats * 4, 16);
    if (!planPtr || !outPtr) throw new Error('blood_alloc failed');
    new Uint8Array(wasm.memory.buffer, planPtr, plan.length).set(plan);
    const rc = wasm.render_staged(planPtr, plan.length, outPtr, outFloats, SR, stem, 1);
    if (rc !== 0) throw new Error(`render_staged(stem=${stem}, mode=1) returned ${rc}`);
    // Re-read wasm.memory.buffer after the call in case linear memory grew.
    // Note: .slice() allocates a transient samples*4 byte copy to detach from WASM memory before transfer.
    const premaster = new Float32Array(wasm.memory.buffer, outPtr + samples * 4, samples).slice();
    const wasmMemoryBytes = wasm.memory.buffer.byteLength;
    for (let i = 0; i < premaster.length; i++) {
      if (!Number.isFinite(premaster[i])) throw new Error(`non-finite sample at ${i} (stem=${stem})`);
    }
    const ms = performance.now() - t0;
    self.postMessage({ type: 'done', id, order, stem, frames, ms, wasmMemoryBytes, premaster }, [premaster.buffer]);
  } catch (err) {
    self.postMessage({ type: 'error', id, order, stem, error: String(err?.message || err) });
  } finally {
    if (wasm && outPtr) try { wasm.blood_free(outPtr, outFloats * 4); } catch {}
    if (wasm && planPtr) try { wasm.blood_free(planPtr, plan.length); } catch {}
  }
};
