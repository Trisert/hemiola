#!/usr/bin/env bun
// Issue #25: Bounded parallel Blood WASM synthesis vs serial with deterministic
// pre-master summation and single master replay via render_staged.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

if (typeof Bun === 'undefined' || typeof Worker !== 'function') {
  throw new Error('Issue #25 runner requires Bun with Web Worker support.');
}

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const SR = 48000;
const FLAG_FADE = 1;
const FLAG_BYPASS_COMP = 2;

const args = process.argv.slice(2);
const flagVal = (name, def) => {
  const i = args.indexOf(name);
  if (i < 0) return def;
  if (!args[i+1]?.trim() || args[i+1].startsWith('--') || args.lastIndexOf(name) !== i) {
    throw new Error(`expected a single value for ${name}`);
  }
  return args[i+1];
};
const RUN_BENCH = args.includes('--bench') || process.env.ISSUE25_BENCH === '1';
const KEEP_TMP = args.includes('--keep-tmp');
const WASM_PATH = path.resolve(flagVal('--wasm', process.env.HMP2_WASM || path.join(ROOT, 'engine/engine.wasm')));
const HEM_BIN = process.env.HEM_BIN ? path.resolve(process.env.HEM_BIN) : null;
const JSON_OUT = flagVal('--json', null);
const WORKERS = Math.max(1, Math.min(16, Number(flagVal('--workers', Math.min(4, os.cpus().length || 2)))));
const BENCH_CHANNELS = Math.max(2, Math.min(32, Number(flagVal('--channels', 4))));
const BENCH_DURATION = Math.max(0.25, Math.min(10, Number(flagVal('--duration', 2))));
const BENCH_RUNS = Math.max(1, Math.min(10, Number(flagVal('--runs', 3))));
const MAX_INFLIGHT = Math.max(1, Math.min(32, Number(flagVal('--max-inflight', WORKERS))));
if (![WORKERS, BENCH_CHANNELS, BENCH_RUNS, MAX_INFLIGHT].every(Number.isInteger) ||
    !Number.isFinite(BENCH_DURATION)) throw new Error('invalid benchmark dimensions');
if (HEM_BIN && !fs.existsSync(HEM_BIN)) throw new Error('HEM_BIN does not exist');

const tmpBase = process.env.TMPDIR || path.join(os.homedir(), '.cache');
fs.mkdirSync(tmpBase, { recursive: true });
const TMP = fs.mkdtempSync(path.join(tmpBase, 'hem25-'));

function loadHostWasm(wasmPath) {
  const mod = new WebAssembly.Module(fs.readFileSync(wasmPath));
  if (WebAssembly.Module.imports(mod).length) throw new Error('engine.wasm has unexpected imports');
  const inst = new WebAssembly.Instance(mod, {});
  inst.exports.__wasm_call_ctors?.();
  for (const name of ['memory', 'blood_alloc', 'blood_free', 'render_project', 'render_staged']) {
    if (!(name in inst.exports)) throw new Error(`engine.wasm missing export: ${name}`);
  }
  return inst.exports;
}

function packHmp2({ frames, version = 1, flags = FLAG_FADE, channels, fx = {}, events = [], buses = [], routes = [], samplePlanes = null, pagedPlanes = null }) {
  const chCount = channels.length;
  const busCount = version === 2 ? buses.length : 0;
  const hasSamplePlanes = (flags & 4) !== 0;
  const hasPagedPlanes = (flags & 8) !== 0;
  const chOff = 32;
  const fxOff = chOff + chCount * 64;
  const evOff = fxOff + 64;
  const auOff = evOff + events.length * 32;
  const extOff = auOff;
  // Per engine/hmp2.blood:64-69, v2 ext section always precedes sample/paged planes.
  const planesOff = version === 2 ? extOff + (chCount + busCount) * 32 : auOff;
  const pages = Math.floor((frames + 4095) / 4096);
  let planeTableBytes = 0;
  const extraChunks = [];
  if (hasSamplePlanes) {
    planeTableBytes = chCount * 4;
    for (let i = 0; i < chCount; i++) {
      const plane = samplePlanes?.[i] ?? null;
      if (plane) extraChunks.push(plane);
    }
  }
  if (hasPagedPlanes) {
    planeTableBytes = chCount * pages * 4;
    for (let i = 0; i < chCount; i++) {
      for (let pg = 0; pg < pages; pg++) {
        const page = pagedPlanes?.[i]?.[pg] ?? null;
        if (page) extraChunks.push(page);
      }
    }
  }
  let end = planesOff + planeTableBytes;
  for (const chunk of extraChunks) end += chunk.length * 4;
  const total = Math.ceil(end / 8) * 8;
  const b = Buffer.alloc(total);

  b.writeUInt32LE(0x32504d48, 0);
  b.writeUInt16LE(version, 4);
  b.writeUInt16LE(flags, 6);
  b.writeUInt32LE(total, 8);
  b.writeUInt32LE(frames, 12);
  b.writeUInt32LE(SR, 16);
  b.writeUInt16LE(chCount, 20);
  b.writeUInt16LE(busCount, 22);
  b.writeUInt32LE(events.length, 24);
  b.writeUInt32LE(0, 28);

  channels.forEach((c, i) => {
    const p = chOff + i * 64;
    const cf = c.cf ?? 0;
    b.writeUInt16LE(c.preset ?? 0, p);
    b.writeUInt16LE(cf, p + 2);
    b.writeFloatLE(c.gain ?? 0.6, p + 4);
    b.writeFloatLE(c.pan ?? 0, p + 8);
    b.writeFloatLE(c.bright ?? 0.5, p + 12);
    b.writeFloatLE(c.space ?? 0.5, p + 16);
    b.writeFloatLE(c.punch ?? 0.4, p + 20);
    b.writeFloatLE(c.drive ?? 0, p + 24);
    b.writeFloatLE(c.cutoff ?? 0, p + 28);
    b.writeFloatLE(c.res ?? -1, p + 32);
    b.writeFloatLE(c.rev ?? 0, p + 36);
    b.writeFloatLE(c.delay ?? 0, p + 40);
    b.writeFloatLE(c.chorus ?? 0, p + 44);
    b.writeFloatLE(c.tune ?? 0, p + 48);
    if (cf & 64) {
      b.writeUInt16LE(c.scKey, p + 52);
      b.writeUInt16LE(c.scDepth ?? 45000, p + 54);
      b.writeFloatLE(c.scRelease ?? 0.0008, p + 56);
    }
    if (cf & 128) {
      b.writeUInt16LE(c.panRateMHz ?? 500, p + 60);
      b.writeUInt16LE(c.panDepth ?? 16000, p + 62);
    }
  });

  const fxVals = [
    fx.decay ?? 1.2, fx.damp ?? 0.35, fx.predelayMs ?? 12, fx.revReturn ?? 0.25,
    fx.delayMs ?? 180, fx.feedback ?? 0.3, fx.delayReturn ?? 0.22, fx.delayCutoff ?? 0,
    fx.chorusRate ?? 0.8, fx.chorusDepth ?? 0.35, fx.chorusMix ?? 0.5, fx.chorusReturn ?? 0.16,
    fx.masterGain ?? 1.15, fx.threshold ?? -16, fx.ratio ?? 4.0, fx.ceiling ?? 0.95,
  ];
  fxVals.forEach((v, i) => b.writeFloatLE(v, fxOff + i * 4));

  const sorted = [...events].sort((x, y) => x.start - y.start);
  sorted.forEach((e, i) => {
    const p = evOff + i * 32;
    b.writeUInt32LE(e.start, p);
    b.writeUInt32LE(e.length, p + 4);
    b.writeFloatLE(e.freq ?? 220, p + 8);
    b.writeFloatLE(e.gain ?? 0.8, p + 12);
    b.writeUInt16LE(e.ch, p + 16);
    b.writeUInt16LE(e.presetOverride ?? 0xffff, p + 18);
    b.writeUInt32LE(e.seed ?? 0, p + 20);
  });

  if (version === 2) {
    for (let i = 0; i < chCount; i++) {
      const p = extOff + i * 32;
      const r = routes[i] ?? {};
      b.writeUInt32LE(r.bus ?? 0xffffffff, p);
      b.writeFloatLE(r.a ?? -1, p + 4);
      b.writeFloatLE(r.d ?? -1, p + 8);
      b.writeFloatLE(r.s ?? -1, p + 12);
      b.writeFloatLE(r.r ?? -1, p + 16);
      b.writeFloatLE(r.dlySec ?? 0, p + 20);
      b.writeFloatLE(r.dlyFb ?? 0, p + 24);
      b.writeFloatLE(r.dlyMix ?? 0, p + 28);
    }
    buses.forEach((bus, i) => {
      const p = extOff + (chCount + i) * 32;
      b.writeUInt32LE(bus.parent ?? 0xffffffff, p);
      b.writeUInt32LE(bus.flags ?? 0, p + 4);
      b.writeFloatLE(bus.gain ?? 1.0, p + 8);
      b.writeFloatLE(bus.pan ?? 0, p + 12);
      b.writeFloatLE(bus.thr ?? -18, p + 16);
      b.writeFloatLE(bus.rat ?? 4.0, p + 20);
      b.writeFloatLE(bus.lpHz ?? 0, p + 24);
      b.writeFloatLE(bus.drive ?? 0, p + 28);
    });
  }

  let cursor = planesOff + planeTableBytes;
  if (hasSamplePlanes) {
    for (let i = 0; i < chCount; i++) {
      const plane = samplePlanes?.[i] ?? null;
      if (plane) {
        if (plane.length !== frames) throw new Error(`sample plane ${i} length ${plane.length} != ${frames}`);
        b.writeUInt32LE(cursor, planesOff + i * 4);
        for (let s = 0; s < frames; s++) b.writeFloatLE(plane[s], cursor + s * 4);
        cursor += frames * 4;
      }
    }
  }
  if (hasPagedPlanes) {
    for (let i = 0; i < chCount; i++) {
      for (let pg = 0; pg < pages; pg++) {
        const page = pagedPlanes?.[i]?.[pg] ?? null;
        if (page) {
          if (page.length !== 4096) throw new Error(`paged plane ch=${i} page=${pg} length ${page.length} != 4096`);
          b.writeUInt32LE(cursor, planesOff + (i * pages + pg) * 4);
          for (let s = 0; s < 4096; s++) b.writeFloatLE(page[s], cursor + s * 4);
          cursor += 4096 * 4;
        }
      }
    }
  }
  return b;
}

function inspectPlan(plan) {
  const unsupportedReasons = [];
  if (!plan || plan.length < 32) {
    return {
      supportedHeader: false, linearlySeparable: false,
      unsupportedReasons: ['plan shorter than 32 bytes'],
      activeChannels: [],
    };
  }
  const magic = plan.readUInt32LE(0);
  const version = plan.readUInt16LE(4);
  const flags = plan.readUInt16LE(6);
  const total = plan.readUInt32LE(8);
  const frames = plan.readUInt32LE(12);
  const sr = plan.readUInt32LE(16);
  const channels = plan.readUInt16LE(20);
  const reserved = plan.readUInt16LE(22);
  const buses = version === 2 ? reserved : 0;
  const ec = plan.readUInt32LE(24);
  const ac = plan.readUInt32LE(28);
  const chOff = 32;
  const evOff = chOff + channels * 64 + 64;
  const extOff = evOff + ec * 32 + ac * 16;
  const extBytes = version === 2 ? (channels + buses) * 32 : 0;

  let supportedHeader = true;
  if (magic !== 0x32504d48) { supportedHeader = false; unsupportedReasons.push(`unsupported magic 0x${magic.toString(16)}`); }
  if (version !== 1 && version !== 2) { supportedHeader = false; unsupportedReasons.push(`unsupported HMP2 version ${version}`); }
  if (flags > 11) { supportedHeader = false; unsupportedReasons.push(`unsupported HMP2 flags ${flags}`); }
  if (version === 1 && reserved !== 0) { supportedHeader = false; unsupportedReasons.push('non-zero reserved field in HMP2 v1'); }
  if (channels < 1 || channels > 256 || buses > 128 || ec > 65536 || ac > 65536 || frames < 1 || frames > 43200000) {
    supportedHeader = false; unsupportedReasons.push('header counts out of bounds');
  }
  if (sr !== SR) { supportedHeader = false; unsupportedReasons.push(`unsupported sample rate ${sr}`); }
  if (total !== plan.length || extOff + extBytes > plan.length) {
    supportedHeader = false; unsupportedReasons.push('truncated or length-mismatched plan');
  }
  if (!supportedHeader) {
    return {
      supportedHeader: false, version, flags, frames, channels, buses, ec,
      hasSamplePlanes: (flags & 4) !== 0, hasPagedPlanes: (flags & 8) !== 0,
      hasSidechain: false, hasBusNonlinear: false, voiceStealRisk: false,
      activeChannels: [], unsupportedReasons, linearlySeparable: false,
    };
  }

  let hasSolo = false;
  let hasSidechain = false;
  for (let i = 0; i < channels; i++) {
    const cf = plan.readUInt16LE(chOff + i * 64 + 2);
    if (cf & 2) hasSolo = true;
    if (cf & 64) hasSidechain = true;
  }
  const activeChannels = [];
  for (let i = 0; i < channels; i++) {
    const cf = plan.readUInt16LE(chOff + i * 64 + 2);
    if ((cf & 1) === 0 && (!hasSolo || (cf & 2) !== 0)) activeChannels.push(i);
  }
  // Per engine/hmp2.blood:64-69, ext always precedes sample/paged planes (flags & 12),
  // so inspect v2 bus nonlinearities regardless of flags & 4 or flags & 8.
  let hasBusNonlinear = false;
  if (version === 2 && buses > 0) {
    for (let i = 0; i < buses; i++) {
      const p = extOff + (channels + i) * 32;
      const busFlags = plan.readUInt32LE(p + 4);
      const busDrive = plan.readFloatLE(p + 28);
      if ((busFlags & 1) !== 0 || busDrive > 0 || !Number.isFinite(busDrive)) {
        hasBusNonlinear = true;
      }
    }
  }
  const voiceStealRisk = ec > 1024;
  if (hasSidechain) unsupportedReasons.push('sidechain ducking (cf & 64)');
  if (hasBusNonlinear) unsupportedReasons.push('v2 bus nonlinearity (bus_flags & 1 or bus_drive > 0)');
  if (voiceStealRisk) unsupportedReasons.push(`voice-steal risk (ec=${ec} > 1024)`);
  return {
    supportedHeader: true,
    version, flags, frames, channels, buses, ec,
    hasSamplePlanes: (flags & 4) !== 0,
    hasPagedPlanes: (flags & 8) !== 0,
    bypassComp: (flags & FLAG_BYPASS_COMP) !== 0,
    endFade: (flags & FLAG_FADE) !== 0,
    hasSidechain, hasBusNonlinear, voiceStealRisk, activeChannels,
    unsupportedReasons,
    linearlySeparable: !hasSidechain && !hasBusNonlinear && !voiceStealRisk,
  };
}

function renderSerial(wasm, plan, stem = -1) {
  const frames = plan.readUInt32LE(12);
  const samples = frames * 2;
  const planPtr = wasm.blood_alloc(plan.length, 16);
  const outPtr = wasm.blood_alloc(samples * 4, 16);
  if (!planPtr || !outPtr) throw new Error('blood_alloc failed');
  try {
    new Uint8Array(wasm.memory.buffer, planPtr, plan.length).set(plan);
    const rc = wasm.render_project(planPtr, plan.length, outPtr, samples, SR, stem);
    if (rc !== 0) throw new Error(`render_project returned ${rc}`);
    return new Float32Array(wasm.memory.buffer, outPtr, samples).slice();
  } finally {
    try { wasm.blood_free(outPtr, samples * 4); } catch {}
    try { wasm.blood_free(planPtr, plan.length); } catch {}
  }
}

function replayMaster(wasm, plan, premaster) {
  const frames = plan.readUInt32LE(12);
  const samples = frames * 2;
  const outFloats = samples * 2;
  const planPtr = wasm.blood_alloc(plan.length, 16);
  const outPtr = wasm.blood_alloc(outFloats * 4, 16);
  if (!planPtr || !outPtr) throw new Error('blood_alloc failed');
  try {
    new Uint8Array(wasm.memory.buffer, planPtr, plan.length).set(plan);
    new Float32Array(wasm.memory.buffer, outPtr + samples * 4, samples).set(premaster);
    const rc = wasm.render_staged(planPtr, plan.length, outPtr, outFloats, SR, -1, 2);
    if (rc !== 0) throw new Error(`render_staged(mode=2) returned ${rc}`);
    return new Float32Array(wasm.memory.buffer, outPtr, samples).slice();
  } finally {
    try { wasm.blood_free(outPtr, outFloats * 4); } catch {}
    try { wasm.blood_free(planPtr, plan.length); } catch {}
  }
}

async function createPool(wasmPath, size) {
  const url = new URL('./worker.mjs', import.meta.url).href;
  const workers = [];
  const workerMemoryBytes = new Map();
  for (let i = 0; i < size; i++) {
    const w = new Worker(url, { type: 'module' });
    const readyData = await new Promise((resolve, reject) => {
      const onMsg = (ev) => {
        if (ev.data.type === 'ready') { w.removeEventListener('message', onMsg); resolve(ev.data); }
        else if (ev.data.type === 'init-error') reject(new Error(ev.data.error));
      };
      w.addEventListener('message', onMsg);
      w.addEventListener('error', (err) => reject(err.error || new Error(err.message || 'worker error')));
      w.postMessage({ type: 'init', wasmPath });
    });
    workers.push(w);
    workerMemoryBytes.set(w, readyData.wasmMemoryBytes ?? 0);
  }
  return {
    workers,
    recordWorkerMemory(w, bytes) {
      if (typeof bytes === 'number' && bytes > (workerMemoryBytes.get(w) ?? 0)) {
        workerMemoryBytes.set(w, bytes);
      }
    },
    totalWorkerWasmMemoryBytes() {
      let sum = 0;
      for (const b of workerMemoryBytes.values()) sum += b;
      return sum;
    },
    close() { for (const w of workers) w.terminate(); },
  };
}

// Deterministic sliding-window summation: dispatches channel k only when
// (k - nextCommit) < maxInflight, keeping pending buffers strictly bounded.
// Rejects unsupported or non-linearly-separable plans unless allowNonSeparable is true.
async function renderParallelStaged(hostWasm, pool, plan, maxInflight = pool.workers.length, opts = {}) {
  const info = inspectPlan(plan);
  if (!info.supportedHeader) {
    throw new Error(`Unsupported HMP2 plan: ${info.unsupportedReasons.join('; ')}`);
  }
  if (!info.linearlySeparable && !opts.allowNonSeparable) {
    throw new Error(`Unsupported non-separable plan for parallel staged render: ${info.unsupportedReasons.join('; ')}`);
  }
  const frames = info.frames;
  const samples = frames * 2;
  const stems = info.activeChannels;
  const acc = new Float32Array(samples);
  const tStart = performance.now();
  let peakBufferedStems = 0;
  let peakInflight = 0;
  let workerMsSum = 0;
  if (stems.length > 0) {
    const windowCap = Math.max(1, maxInflight);
    const activeWorkers = pool.workers.slice(0, Math.min(pool.workers.length, stems.length));
    const idle = [...activeWorkers];
    const pending = new Map();
    let inflight = 0;
    let nextDispatch = 0;
    let nextCommit = 0;
    const planBuf = new Uint8Array(plan.buffer, plan.byteOffset, plan.byteLength);
    await new Promise((resolve, reject) => {
      let failed = false;
      const fail = (err) => {
        if (failed) return;
        failed = true;
        reject(err);
      };
      const pump = () => {
        while (!failed && idle.length > 0 && nextDispatch < stems.length && nextDispatch - nextCommit < windowCap) {
          const worker = idle.pop();
          const order = nextDispatch++;
          const stem = stems[order];
          inflight++;
          peakInflight = Math.max(peakInflight, inflight);
          peakBufferedStems = Math.max(peakBufferedStems, inflight + pending.size);
          worker.onmessage = (ev) => {
            const d = ev.data;
            inflight--;
            idle.push(worker);
            if (d.type !== 'done') return fail(new Error(d.error || 'worker failed'));
            pool.recordWorkerMemory(worker, d.wasmMemoryBytes);
            workerMsSum += d.ms;
            pending.set(d.order, d.premaster);
            peakBufferedStems = Math.max(peakBufferedStems, inflight + pending.size);
            while (pending.has(nextCommit)) {
              const stemPcm = pending.get(nextCommit);
              pending.delete(nextCommit);
              for (let i = 0; i < samples; i++) acc[i] += stemPcm[i];
              nextCommit++;
            }
            if (nextCommit === stems.length) resolve();
            else pump();
          };
          worker.onerror = (err) => fail(err.error || new Error(err.message || 'worker error'));
          worker.postMessage({ type: 'render', id: order, order, stem, frames, planBytes: planBuf });
        }
      };
      pump();
    });
  }
  const tMaster = performance.now();
  const pcm = replayMaster(hostWasm, plan, acc);
  const masterMs = performance.now() - tMaster;
  const totalMs = performance.now() - tStart;
  const pendingStemBytes = peakBufferedStems * samples * 4;
  const accumulatorBytes = acc.byteLength;
  const workerSliceCopyBytes = peakInflight * samples * 4;
  const inflightPlanCopyBytes = peakInflight * plan.byteLength;
  const hostWasmMemoryBytes = hostWasm.memory.buffer.byteLength;
  const workerWasmMemoryBytes = pool.totalWorkerWasmMemoryBytes();
  const estimatedPeakBytes =
    pendingStemBytes + accumulatorBytes + workerSliceCopyBytes +
    inflightPlanCopyBytes + hostWasmMemoryBytes + workerWasmMemoryBytes;
  return {
    pcm, info, totalMs, masterMs, workerMsSum,
    peakBufferedStems,
    peakPendingBytes: pendingStemBytes,
    memory: {
      peakBufferedStems,
      peakInflight,
      pendingStemBytes,
      accumulatorBytes,
      workerSliceCopyBytes,
      inflightPlanCopyBytes,
      hostWasmMemoryBytes,
      workerWasmMemoryBytes,
      estimatedPeakBytes,
    },
  };
}

function comparePcm(a, b) {
  assert.equal(a.length, b.length, 'PCM length mismatch');
  let maxAbs = 0;
  let sumSq = 0;
  let maxLsb = 0;
  for (let i = 0; i < a.length; i++) {
    assert(Number.isFinite(a[i]) && Number.isFinite(b[i]), `non-finite sample at ${i}`);
    const d = Math.abs(a[i] - b[i]);
    if (d > maxAbs) maxAbs = d;
    sumSq += d * d;
    const qa = Math.round(Math.max(-1, Math.min(1, a[i])) * 32767);
    const qb = Math.round(Math.max(-1, Math.min(1, b[i])) * 32767);
    const lsb = Math.abs(qa - qb);
    if (lsb > maxLsb) maxLsb = lsb;
  }
  return { maxAbs, rms: Math.sqrt(sumSq / Math.max(1, a.length)), maxLsb };
}

function sha256(f32) {
  return crypto.createHash('sha256').update(new Uint8Array(f32.buffer, f32.byteOffset, f32.byteLength)).digest('hex');
}

function readWavPcm16(file) {
  const b = fs.readFileSync(file);
  if (b.toString('ascii', 0, 4) !== 'RIFF' || b.toString('ascii', 8, 12) !== 'WAVE') throw new Error('not a WAV');
  let pos = 12, fmt = null, data = null;
  while (pos + 8 <= b.length) {
    const id = b.toString('ascii', pos, pos + 4);
    const size = b.readUInt32LE(pos + 4);
    if (id === 'fmt ') fmt = { format: b.readUInt16LE(pos + 8), channels: b.readUInt16LE(pos + 10), rate: b.readUInt32LE(pos + 12), bits: b.readUInt16LE(pos + 22) };
    if (id === 'data') { data = b.subarray(pos + 8, pos + 8 + size); break; }
    pos += 8 + size + (size % 2);
  }
  if (!fmt || !data || fmt.format !== 1 || fmt.bits !== 16 || fmt.channels !== 2) throw new Error('unsupported WAV');
  const out = new Float32Array(data.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = data.readInt16LE(i * 2) / 32768;
  return out;
}

function makeFixture(frames, chCount, opts = {}) {
  const presets = [0, 9, 10, 13, 2, 4, 7, 11];
  const silence = new Set(opts.silenceChannels ?? []);
  const channels = [];
  const events = [];
  for (let c = 0; c < chCount; c++) {
    const baseCf = c === 0 ? 4 : 0;
    const cf = opts.channelFlags?.[c] ?? (
      baseCf |
      (opts.muteLast && c === chCount - 1 ? 1 : 0) |
      (opts.soloZero && c === 0 ? 2 : 0)
    );
    channels.push({
      preset: presets[c % presets.length],
      cf,
      gain: 0.72, pan: chCount === 1 ? 0 : -0.6 + (1.2 * c) / (chCount - 1),
      cutoff: c === 0 ? 1800 : 0, rev: 0.22, delay: 0.16, chorus: 0.12,
    });
    if (silence.has(c)) continue;
    const hits = Math.max(2, Math.floor((frames / SR) * 3));
    const step = Math.floor(frames / hits);
    for (let h = 0; h < hits; h++) {
      events.push({
        start: Math.min(frames - 1, h * step + ((c * 1973) % Math.max(1, step >> 1))),
        length: Math.max(1, Math.min(step, 9600)),
        freq: [110, 164.81, 220, 293.66, 329.63, 392][((c + h) % 6)],
        gain: 0.85, ch: c, seed: 1000 + c * 97 + h * 31,
      });
    }
  }
  return packHmp2({
    frames, flags: opts.flags ?? FLAG_FADE, channels, events,
    fx: {
      masterGain: 1.3, threshold: -18, ratio: 4.5, ceiling: 0.94,
      revReturn: 0.28, delayReturn: 0.22, chorusReturn: 0.15,
      ...(opts.fx ?? {}),
    },
  });
}

function median(arr) {
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

async function expectRejects(fn, pattern, label) {
  let rejected = false;
  try {
    await fn();
  } catch (err) {
    rejected = true;
    if (pattern && !pattern.test(String(err?.message || err))) {
      throw new Error(`${label}: unexpected rejection message: ${err?.message || err}`);
    }
  }
  assert(rejected, `${label}: expected plan to be rejected`);
}

const report = {
  wasmPath: WASM_PATH,
  hemBin: HEM_BIN,
  workers: WORKERS,
  maxInflight: MAX_INFLIGHT,
  benchEnabled: RUN_BENCH,
  checks: {},
  limitations: [
    'Sidechain ducking (cf & 64) reads key_prev from another channel; isolated stem renders see silence on the key.',
    'HMP2 v2 bus drive/compressor (bus_drive > 0 or bus_flags & 1) are nonlinear across channels summed onto a bus, including sample (flags & 4) and paged (flags & 8) plans.',
    'Plans exceeding the 1024-voice global pool cap can steal across channels in serial mode only (conservatively gated at ec > 1024).',
    'peakPendingBytes counts only coordinator inflight/pending stem buffers; total memory also includes the host accumulator (frames * 8 B), worker.mjs:46 .slice() copies (frames * 8 B per inflight worker), postMessage planBytes copies, and host + per-worker WASM linear memory (which grows on demand and does not shrink).',
    'render_staged(mode=2) re-validates the full plan and allocates mixer state; parallel overhead can exceed gains on short clips.',
    'Legacy v1 mono render_events has no pre-master capture/replay ABI and is rejected by inspectPlan.',
  ],
};

let pool = null;
try {
  const host = loadHostWasm(WASM_PATH);
  const hostOnlyRssMB = +(process.memoryUsage().rss / 1048576).toFixed(2);

  // If --bench is enabled, collect the serial baseline and RSS BEFORE creating workers.
  let benchPlan = null;
  let serBenchMs = [];
  let serBenchRef = null;
  let serialRssMB = null;
  if (RUN_BENCH) {
    const benchFrames = Math.round(BENCH_DURATION * SR);
    benchPlan = makeFixture(benchFrames, BENCH_CHANNELS, { flags: FLAG_FADE });
    serBenchRef = renderSerial(host, benchPlan, -1);
    for (let r = 0; r < BENCH_RUNS; r++) {
      const t0 = performance.now();
      renderSerial(host, benchPlan, -1);
      serBenchMs.push(performance.now() - t0);
    }
    serialRssMB = +(process.memoryUsage().rss / 1048576).toFixed(2);
  }

  pool = await createPool(WASM_PATH, WORKERS);
  const afterPoolRssMB = +(process.memoryUsage().rss / 1048576).toFixed(2);
  const ctrlWindow = Math.min(2, MAX_INFLIGHT);

  // 1. Separable v1 with active master comp, limiter, sends, and end fade.
  const sepPlan = makeFixture(SR, 4, { flags: FLAG_FADE });
  const serial = renderSerial(host, sepPlan, -1);
  const parA = await renderParallelStaged(host, pool, sepPlan, MAX_INFLIGHT);
  const parB = await renderParallelStaged(host, pool, sepPlan, 1);
  const sepDiff = comparePcm(serial, parA.pcm);
  const detDiff = comparePcm(parA.pcm, parB.pcm);
  assert(parA.info.linearlySeparable, 'fixture must be linearly separable');
  assert(sepDiff.maxAbs < 1e-4 && sepDiff.maxLsb <= 1, `parallel vs serial drifted: ${JSON.stringify(sepDiff)}`);
  assert.equal(detDiff.maxAbs, 0, 'parallel summation must be bit-deterministic across window sizes');
  assert.equal(sha256(parA.pcm), sha256(parB.pcm), 'SHA-256 mismatch across parallel runs');
  assert(parA.peakBufferedStems <= MAX_INFLIGHT, 'bounded in-flight window exceeded');

  // Naive post-master sum must diverge when master comp/limiter are active.
  const naive = new Float32Array(serial.length);
  for (let c = 0; c < 4; c++) {
    const s = renderSerial(host, sepPlan, c);
    for (let i = 0; i < naive.length; i++) naive[i] += s[i];
  }
  const naiveDiff = comparePcm(serial, naive);
  assert(naiveDiff.maxAbs > 1e-2, `expected naive post-master sum to diverge, got ${naiveDiff.maxAbs}`);

  // 2. Independent compressor bypass bit 1, mute, soloZero, and mute+solo checks.
  const bpHeavyPlan = makeFixture(24000, 3, { flags: FLAG_FADE | FLAG_BYPASS_COMP, fx: { threshold: -30, ratio: 12.0 } });
  const bpLightPlan = makeFixture(24000, 3, { flags: FLAG_FADE | FLAG_BYPASS_COMP, fx: { threshold: -1, ratio: 1.2 } });
  const compHeavyPlan = makeFixture(24000, 3, { flags: FLAG_FADE, fx: { threshold: -30, ratio: 12.0 } });
  const compLightPlan = makeFixture(24000, 3, { flags: FLAG_FADE, fx: { threshold: -1, ratio: 1.2 } });

  const bpHeavySer = renderSerial(host, bpHeavyPlan, -1);
  const bpHeavyPar = await renderParallelStaged(host, pool, bpHeavyPlan, MAX_INFLIGHT);
  const bpLightSer = renderSerial(host, bpLightPlan, -1);
  const bpLightPar = await renderParallelStaged(host, pool, bpLightPlan, MAX_INFLIGHT);
  const compHeavyPar = await renderParallelStaged(host, pool, compHeavyPlan, MAX_INFLIGHT);
  const compLightPar = await renderParallelStaged(host, pool, compLightPlan, MAX_INFLIGHT);

  const bpHeavyDiff = comparePcm(bpHeavySer, bpHeavyPar.pcm);
  const bpParamDiffPar = comparePcm(bpHeavyPar.pcm, bpLightPar.pcm);
  const bpParamDiffSer = comparePcm(bpHeavySer, bpLightSer);
  const compParamDiff = comparePcm(compHeavyPar.pcm, compLightPar.pcm);
  const bpVsCompDiff = comparePcm(bpHeavyPar.pcm, compHeavyPar.pcm);

  assert(bpHeavyPar.info.bypassComp && !compHeavyPar.info.bypassComp, 'bypass flag detection mismatch');
  assert(bpHeavyDiff.maxAbs < 1e-4 && bpHeavyDiff.maxLsb <= 1, `bypass parallel vs serial drifted: ${JSON.stringify(bpHeavyDiff)}`);
  assert.equal(bpParamDiffPar.maxAbs, 0, 'bypass bit 1 must make parallel output invariant to compressor threshold/ratio');
  assert.equal(bpParamDiffSer.maxAbs, 0, 'bypass bit 1 must make serial output invariant to compressor threshold/ratio');
  assert(compParamDiff.maxAbs > 1e-2, `expected active comp to react to threshold/ratio, got ${compParamDiff.maxAbs}`);
  assert(bpVsCompDiff.maxAbs > 1e-2, `expected bypass vs active comp to diverge, got ${bpVsCompDiff.maxAbs}`);

  // Mute (cf & 1) independently checked against silenced-channel baseline and unmuted render.
  const unmutedPlan = makeFixture(24000, 3, { flags: FLAG_FADE });
  const mutedPlan = makeFixture(24000, 3, { flags: FLAG_FADE, muteLast: true });
  const silencedLastPlan = makeFixture(24000, 3, { flags: FLAG_FADE, silenceChannels: [2] });
  const unmutedPar = await renderParallelStaged(host, pool, unmutedPlan, MAX_INFLIGHT);
  const mutedSer = renderSerial(host, mutedPlan, -1);
  const mutedPar = await renderParallelStaged(host, pool, mutedPlan, MAX_INFLIGHT);
  const silencedLastPar = await renderParallelStaged(host, pool, silencedLastPlan, MAX_INFLIGHT);
  const muteVsSer = comparePcm(mutedSer, mutedPar.pcm);
  const muteVsSilenced = comparePcm(mutedPar.pcm, silencedLastPar.pcm);
  const muteVsUnmuted = comparePcm(mutedPar.pcm, unmutedPar.pcm);
  assert.deepEqual(mutedPar.info.activeChannels, [0, 1], 'muted channel must be excluded from activeChannels');
  assert(muteVsSer.maxAbs < 1e-4 && muteVsSer.maxLsb <= 1, `mute parallel vs serial drifted: ${JSON.stringify(muteVsSer)}`);
  assert.equal(muteVsSilenced.maxAbs, 0, 'muted channel must contribute exact zero');
  assert(muteVsUnmuted.maxAbs > 1e-2, `expected muting ch2 to change output, got ${muteVsUnmuted.maxAbs}`);

  // Solo (cf & 2 / soloZero) independently checked against silenced-others baseline and unmuted render.
  const soloPlan = makeFixture(24000, 3, { flags: FLAG_FADE, soloZero: true });
  const silencedOthersPlan = makeFixture(24000, 3, { flags: FLAG_FADE, silenceChannels: [1, 2] });
  const soloSer = renderSerial(host, soloPlan, -1);
  const soloPar = await renderParallelStaged(host, pool, soloPlan, MAX_INFLIGHT);
  const silencedOthersPar = await renderParallelStaged(host, pool, silencedOthersPlan, MAX_INFLIGHT);
  const soloVsSer = comparePcm(soloSer, soloPar.pcm);
  const soloVsSilenced = comparePcm(soloPar.pcm, silencedOthersPar.pcm);
  const soloVsUnmuted = comparePcm(soloPar.pcm, unmutedPar.pcm);
  assert.deepEqual(soloPar.info.activeChannels, [0], 'soloZero must keep only channel 0 active');
  assert(soloVsSer.maxAbs < 1e-4 && soloVsSer.maxLsb <= 1, `soloZero parallel vs serial drifted: ${JSON.stringify(soloVsSer)}`);
  assert.equal(soloVsSilenced.maxAbs, 0, 'non-solo channels must contribute exact zero');
  assert(soloVsUnmuted.maxAbs > 1e-2, `expected soloZero to change output, got ${soloVsUnmuted.maxAbs}`);

  // Mute + solo on the same channel (cf = 1 | 2) must yield silence.
  const muteSoloPlan = makeFixture(4096, 3, { flags: FLAG_FADE, channelFlags: [4 | 1 | 2, 0, 0] });
  const muteSoloSer = renderSerial(host, muteSoloPlan, -1);
  const muteSoloPar = await renderParallelStaged(host, pool, muteSoloPlan, MAX_INFLIGHT);
  const muteSoloZero = comparePcm(muteSoloPar.pcm, new Float32Array(muteSoloPar.pcm.length));
  const muteSoloVsSer = comparePcm(muteSoloSer, muteSoloPar.pcm);
  assert.deepEqual(muteSoloPar.info.activeChannels, [], 'muted+soloed channel must leave no active channels');
  assert.equal(muteSoloZero.maxAbs, 0, 'muted+soloed plan must be exact silence');
  assert.equal(muteSoloVsSer.maxAbs, 0, 'muted+soloed parallel must match serial silence');

  // 3. Gating and non-separable controls: invalid header, voice-steal risk, sidechain,
  //    plain v2 bus nonlinear, sample-plane v2 bus nonlinear (flags & 4), paged v2 bus nonlinear (flags & 8).
  const badMagicPlan = Buffer.alloc(64);
  badMagicPlan.writeUInt32LE(0x31504d48, 0); // legacy/unsupported magic
  const badMagicInfo = inspectPlan(badMagicPlan);
  assert(!badMagicInfo.supportedHeader && !badMagicInfo.linearlySeparable, 'invalid magic must be unsupported');
  await expectRejects(() => renderParallelStaged(host, pool, badMagicPlan, 1), /Unsupported HMP2 plan/, 'invalid magic');

  const voiceStealEvents = [];
  for (let i = 0; i < 1025; i++) voiceStealEvents.push({ start: i, length: 64, freq: 220, gain: 0.1, ch: i % 2, seed: i + 1 });
  const voiceStealPlan = packHmp2({ frames: 4096, flags: FLAG_FADE, channels: [{ preset: 0 }, { preset: 0 }], events: voiceStealEvents });
  const vsInfo = inspectPlan(voiceStealPlan);
  assert(vsInfo.voiceStealRisk && !vsInfo.linearlySeparable, 'ec > 1024 must flag voiceStealRisk');
  await expectRejects(() => renderParallelStaged(host, pool, voiceStealPlan, ctrlWindow), /voice-steal risk/, 'voice-steal gating');

  const scPlan = packHmp2({
    frames: 24000, flags: FLAG_FADE,
    channels: [
      { preset: 10, cf: 0, gain: 1.0 },
      { preset: 0, cf: 64, gain: 0.8, scKey: 1, scDepth: 58000, scRelease: 0.0005 },
    ],
    events: [
      { start: 0, length: 8000, freq: 55, gain: 1.0, ch: 0 },
      { start: 0, length: 20000, freq: 220, gain: 0.9, ch: 1 },
    ],
  });
  await expectRejects(() => renderParallelStaged(host, pool, scPlan, ctrlWindow), /sidechain/, 'sidechain gating');
  const scPar = await renderParallelStaged(host, pool, scPlan, ctrlWindow, { allowNonSeparable: true });
  const scDiff = comparePcm(renderSerial(host, scPlan, -1), scPar.pcm);
  assert(!scPar.info.linearlySeparable && scPar.info.hasSidechain);
  assert(scDiff.maxAbs > 1e-2, 'expected sidechain control to diverge');

  const busPlan = packHmp2({
    version: 2, frames: 24000, flags: FLAG_FADE,
    channels: [{ preset: 0, gain: 0.9 }, { preset: 9, gain: 0.9 }],
    buses: [{ flags: 1, gain: 1.0, thr: -22, rat: 8.0, drive: 0.8 }],
    routes: [{ bus: 0 }, { bus: 0 }],
    events: [
      { start: 0, length: 16000, freq: 220, gain: 1.0, ch: 0 },
      { start: 0, length: 16000, freq: 110, gain: 1.0, ch: 1 },
    ],
  });
  await expectRejects(() => renderParallelStaged(host, pool, busPlan, ctrlWindow), /bus nonlinearity/, 'v2 bus gating');
  const busPar = await renderParallelStaged(host, pool, busPlan, ctrlWindow, { allowNonSeparable: true });
  const busDiff = comparePcm(renderSerial(host, busPlan, -1), busPar.pcm);
  assert(!busPar.info.linearlySeparable && busPar.info.hasBusNonlinear);
  assert(busDiff.maxAbs > 1e-2, 'expected v2 bus nonlinear control to diverge');

  // Regression for finding #1: sample-plane (flags & 4) and paged (flags & 8) v2 plans
  // with nonlinear buses MUST be detected because ext precedes planes (engine/hmp2.blood:64-69).
  const makeTone = (len, freq, amp) => {
    const a = new Float32Array(len);
    for (let i = 0; i < len; i++) a[i] = Math.sin((2 * Math.PI * freq * i) / SR) * amp;
    return a;
  };
  const sampleBusPlan = packHmp2({
    version: 2, frames: 4096, flags: FLAG_FADE | 4,
    channels: [{ preset: 0, gain: 0.9 }, { preset: 9, gain: 0.9 }],
    buses: [{ flags: 1, gain: 1.0, thr: -22, rat: 8.0, drive: 0.8 }],
    routes: [{ bus: 0 }, { bus: 0 }],
    samplePlanes: [makeTone(4096, 220, 0.8), makeTone(4096, 110, 0.8)],
  });
  const sampleBusInfo = inspectPlan(sampleBusPlan);
  assert(sampleBusInfo.supportedHeader && sampleBusInfo.hasSamplePlanes && sampleBusInfo.hasBusNonlinear && !sampleBusInfo.linearlySeparable,
    'sample-plane v2 plan with nonlinear bus must NOT pass as linearlySeparable');
  await expectRejects(() => renderParallelStaged(host, pool, sampleBusPlan, ctrlWindow), /bus nonlinearity/, 'sample-plane v2 bus gating');
  const sampleBusPar = await renderParallelStaged(host, pool, sampleBusPlan, ctrlWindow, { allowNonSeparable: true });
  const sampleBusDiff = comparePcm(renderSerial(host, sampleBusPlan, -1), sampleBusPar.pcm);
  assert(sampleBusDiff.maxAbs > 1e-2, `expected sample-plane v2 bus nonlinear control to diverge, got ${sampleBusDiff.maxAbs}`);

  const pagedBusPlan = packHmp2({
    version: 2, frames: 4096, flags: FLAG_FADE | 8,
    channels: [{ preset: 0, gain: 0.9 }, { preset: 9, gain: 0.9 }],
    buses: [{ flags: 1, gain: 1.0, thr: -22, rat: 8.0, drive: 0.8 }],
    routes: [{ bus: 0 }, { bus: 0 }],
    pagedPlanes: [[makeTone(4096, 220, 0.8)], [makeTone(4096, 110, 0.8)]],
  });
  const pagedBusInfo = inspectPlan(pagedBusPlan);
  assert(pagedBusInfo.supportedHeader && pagedBusInfo.hasPagedPlanes && pagedBusInfo.hasBusNonlinear && !pagedBusInfo.linearlySeparable,
    'paged v2 plan with nonlinear bus must NOT pass as linearlySeparable');
  await expectRejects(() => renderParallelStaged(host, pool, pagedBusPlan, ctrlWindow), /bus nonlinearity/, 'paged v2 bus gating');
  let pagedBusWasm = null;
  try {
    const pagedBusSer = renderSerial(host, pagedBusPlan, -1);
    const pagedBusPar = await renderParallelStaged(host, pool, pagedBusPlan, ctrlWindow, { allowNonSeparable: true });
    const pagedBusDiff = comparePcm(pagedBusSer, pagedBusPar.pcm);
    assert(pagedBusDiff.maxAbs > 1e-2, `expected paged v2 bus nonlinear control to diverge, got ${pagedBusDiff.maxAbs}`);
    pagedBusWasm = { ...pagedBusDiff };
  } catch (err) {
    if (/returned 8\b/.test(String(err?.message || err))) {
      pagedBusWasm = { skipped: true, reason: 'engine.wasm returned 8 (paged flag 8 requires newer DSP build)' };
    } else {
      throw err;
    }
  }

  report.checks = {
    separable: {
      ...sepDiff, sha256: sha256(parA.pcm), deterministic: true,
      peakBufferedStems: parA.peakBufferedStems, memory: parA.memory,
    },
    naivePostMaster: naiveDiff,
    bypassBit1: {
      parallelVsSerial: bpHeavyDiff,
      bypassParamInvariancePar: bpParamDiffPar,
      bypassParamInvarianceSer: bpParamDiffSer,
      activeCompParamContrast: compParamDiff,
      bypassVsActiveComp: bpVsCompDiff,
    },
    mute: { activeChannels: mutedPar.info.activeChannels, vsSerial: muteVsSer, vsSilenced: muteVsSilenced, vsUnmuted: muteVsUnmuted },
    soloZero: { activeChannels: soloPar.info.activeChannels, vsSerial: soloVsSer, vsSilenced: soloVsSilenced, vsUnmuted: soloVsUnmuted },
    muteAndSolo: { activeChannels: muteSoloPar.info.activeChannels, vsZero: muteSoloZero, vsSerial: muteSoloVsSer },
    gating: { invalidHeaderRejected: true, voiceStealRejected: true, sidechainRejected: true, busNonlinearRejected: true, samplePlaneBusRejected: true, pagedBusRejected: true },
    sidechainControl: { flagged: scPar.info.hasSidechain, ...scDiff },
    busNonlinearControl: { flagged: busPar.info.hasBusNonlinear, ...busDiff },
    samplePlaneBusControl: { flagged: sampleBusInfo.hasBusNonlinear, hasSamplePlanes: sampleBusInfo.hasSamplePlanes, ...sampleBusDiff },
    pagedBusControl: { flagged: pagedBusInfo.hasBusNonlinear, hasPagedPlanes: pagedBusInfo.hasPagedPlanes, wasm: pagedBusWasm },
  };

  // 4. Optional offline PCM comparison via real path (daw.js -> hem pack --strict -> hem render --strict).
  if (HEM_BIN && fs.existsSync(HEM_BIN)) {
    const src = path.join(TMP, 'song.js');
    const packedPath = path.join(TMP, 'song.hmp');
    const wavPath = path.join(TMP, 'song.wav');
    fs.writeFileSync(src, `// @hemiola 2
const p=daw.project({title:'par25',tempo:120,bars:1})
p.channel('bass',{preset:'bass',gainDb:-3,pan:-0.3})
p.channel('lead',{preset:'bell',gainDb:-5,pan:0.3})
p.channel('kick',{preset:'kick',gainDb:-1,pan:0})
p.channel('hat',{preset:'hat',gainDb:-9,pan:0.2})
p.pattern('main',{bars:1}).notes('bass',[{beat:0,dur:0.5,note:'a2',vel:0.85},{beat:2,dur:0.5,note:'c3',vel:0.8}]).notes('lead',[{beat:0.5,dur:0.5,note:'e4',vel:0.75},{beat:2.5,dur:0.5,note:'g4',vel:0.75}]).notes('kick',[{beat:0,dur:0.25,note:'c2',vel:0.95},{beat:2,dur:0.25,note:'c2',vel:0.95}]).notes('hat',[{beat:1,dur:0.125,note:'a6',vel:0.6},{beat:3,dur:0.125,note:'a6',vel:0.6}])
p.clip('main',{bar:0})\n`);
    const env = { ...process.env, HEMIOLA_SAMPLES: TMP, TMPDIR: TMP };
    const pRes = spawnSync(HEM_BIN, ['pack', src, '--strict', '-o', packedPath], { encoding: 'utf8', env });
    assert.equal(pRes.status, 0, pRes.stderr + pRes.stdout);
    const rRes = spawnSync(HEM_BIN, ['render', src, '--strict', '-o', wavPath], { encoding: 'utf8', env });
    assert.equal(rRes.status, 0, rRes.stderr + rRes.stdout);
    const realPlan = fs.readFileSync(packedPath);
    const realInfo = inspectPlan(realPlan);
    const nativePcm = readWavPcm16(wavPath);
    const serReal = renderSerial(host, realPlan, -1);
    const nativeVsSer = comparePcm(nativePcm, serReal);
    assert(nativeVsSer.maxLsb <= 2, `native vs serial PCM16 diff too large: ${JSON.stringify(nativeVsSer)}`);
    assert(realInfo.linearlySeparable, `native offline fixture must be linearly separable, got: ${JSON.stringify(realInfo.unsupportedReasons)}`);
    const parReal = await renderParallelStaged(host, pool, realPlan, MAX_INFLIGHT);
    const serVsPar = comparePcm(serReal, parReal.pcm);
    const nativeVsPar = comparePcm(nativePcm, parReal.pcm);
    assert(serVsPar.maxAbs < 1e-4 && serVsPar.maxLsb <= 1, `native serial vs parallel drifted: ${JSON.stringify(serVsPar)}`);
    assert(nativeVsPar.maxLsb <= 2, `native vs parallel PCM16 diff too large: ${JSON.stringify(nativeVsPar)}`);
    report.checks.nativeOffline = { linearlySeparable: realInfo.linearlySeparable, nativeVsSer, serVsPar, nativeVsPar, memory: parReal.memory };
  } else {
    report.checks.nativeOffline = { skipped: true, reason: 'set HEM_BIN to compare against offline hem render WAV' };
  }

  // 5. Opt-in timing benchmark (--bench or ISSUE25_BENCH=1).
  if (RUN_BENCH) {
    const frames = benchPlan.readUInt32LE(12);
    await renderParallelStaged(host, pool, benchPlan, MAX_INFLIGHT);
    const parMs = [];
    const workerMsSums = [];
    const masterMsList = [];
    let peakStems = 0;
    let peakEstBytes = 0;
    let peakRssMB = afterPoolRssMB;
    let lastPar = null;
    for (let r = 0; r < BENCH_RUNS; r++) {
      const pr = await renderParallelStaged(host, pool, benchPlan, MAX_INFLIGHT);
      parMs.push(pr.totalMs);
      workerMsSums.push(pr.workerMsSum);
      masterMsList.push(pr.masterMs);
      peakStems = Math.max(peakStems, pr.peakBufferedStems);
      peakEstBytes = Math.max(peakEstBytes, pr.memory.estimatedPeakBytes);
      peakRssMB = Math.max(peakRssMB, +(process.memoryUsage().rss / 1048576).toFixed(2));
      lastPar = pr;
    }
    const benchDiff = comparePcm(serBenchRef, lastPar.pcm);
    assert(lastPar.info.linearlySeparable, 'bench fixture must be linearly separable');
    assert(peakStems <= MAX_INFLIGHT, 'bench bounded in-flight window exceeded');
    assert(benchDiff.maxAbs < 1e-4 && benchDiff.maxLsb <= 1, `bench parallel vs serial drifted: ${JSON.stringify(benchDiff)}`);
    const serMed = median(serBenchMs);
    const parMed = median(parMs);
    report.bench = {
      channels: BENCH_CHANNELS, durationSec: BENCH_DURATION, frames, runs: BENCH_RUNS,
      serialMedianMs: +serMed.toFixed(2),
      parallelMedianMs: +parMed.toFixed(2),
      workerMsSumMedian: +median(workerMsSums).toFixed(2),
      masterMsMedian: +median(masterMsList).toFixed(2),
      speedup: +(serMed / Math.max(0.01, parMed)).toFixed(3),
      peakBufferedStems: peakStems,
      peakPendingBytes: lastPar.peakPendingBytes,
      memory: { ...lastPar.memory, estimatedPeakBytesMax: peakEstBytes },
      rssMB: {
        hostOnly: hostOnlyRssMB,
        serialBaseline: serialRssMB,
        afterPoolInit: afterPoolRssMB,
        parallelPeak: peakRssMB,
      },
      diff: benchDiff,
    };
  }

  if (JSON_OUT) fs.writeFileSync(path.resolve(JSON_OUT), JSON.stringify(report, null, 2) + '\n', {flag:'wx', mode:0o600});
  console.log(JSON.stringify(report, null, 2));
} finally {
  pool?.close();
  if (!KEEP_TMP) fs.rmSync(TMP, { recursive: true, force: true });
}
