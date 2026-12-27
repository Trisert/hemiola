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
  return i >= 0 && args[i + 1] ? args[i + 1] : def;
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

function packHmp2({ frames, version = 1, flags = FLAG_FADE, channels, fx = {}, events = [], buses = [], routes = [] }) {
  const chCount = channels.length;
  const busCount = version === 2 ? buses.length : 0;
  const chOff = 32;
  const fxOff = chOff + chCount * 64;
  const evOff = fxOff + 64;
  const auOff = evOff + events.length * 32;
  const extOff = auOff;
  const end = version === 2 ? extOff + (chCount + busCount) * 32 : auOff;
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
  return b;
}

function inspectPlan(plan) {
  const version = plan.readUInt16LE(4);
  const flags = plan.readUInt16LE(6);
  const frames = plan.readUInt32LE(12);
  const channels = plan.readUInt16LE(20);
  const buses = version === 2 ? plan.readUInt16LE(22) : 0;
  const ec = plan.readUInt32LE(24);
  const ac = plan.readUInt32LE(28);
  const chOff = 32;
  const evOff = chOff + channels * 64 + 64;
  const extOff = evOff + ec * 32 + ac * 16;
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
  let hasBusNonlinear = false;
  if (version === 2 && buses > 0 && (flags & 12) === 0) {
    for (let i = 0; i < buses; i++) {
      const p = extOff + (channels + i) * 32;
      if ((plan.readUInt32LE(p + 4) & 1) !== 0 || plan.readFloatLE(p + 28) > 0) hasBusNonlinear = true;
    }
  }
  const voiceStealRisk = ec > 1024;
  return {
    version, flags, frames, channels, buses, ec,
    bypassComp: (flags & FLAG_BYPASS_COMP) !== 0,
    endFade: (flags & FLAG_FADE) !== 0,
    hasSidechain, hasBusNonlinear, voiceStealRisk, activeChannels,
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
    wasm.blood_free(outPtr, samples * 4);
    wasm.blood_free(planPtr, plan.length);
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
    wasm.blood_free(outPtr, outFloats * 4);
    wasm.blood_free(planPtr, plan.length);
  }
}

async function createPool(wasmPath, size) {
  const url = new URL('./worker.mjs', import.meta.url).href;
  const workers = [];
  for (let i = 0; i < size; i++) {
    const w = new Worker(url, { type: 'module' });
    await new Promise((resolve, reject) => {
      const onMsg = (ev) => {
        if (ev.data.type === 'ready') { w.removeEventListener('message', onMsg); resolve(); }
        else if (ev.data.type === 'init-error') reject(new Error(ev.data.error));
      };
      w.addEventListener('message', onMsg);
      w.addEventListener('error', (err) => reject(err.error || new Error(err.message || 'worker error')));
      w.postMessage({ type: 'init', wasmPath });
    });
    workers.push(w);
  }
  return {
    workers,
    close() { for (const w of workers) w.terminate(); },
  };
}

// Deterministic sliding-window summation: dispatches channel k only when
// (k - nextCommit) < maxInflight, keeping pending buffers strictly bounded.
async function renderParallelStaged(hostWasm, pool, plan, maxInflight = pool.workers.length) {
  const info = inspectPlan(plan);
  const frames = info.frames;
  const samples = frames * 2;
  const stems = info.activeChannels;
  const acc = new Float32Array(samples);
  const tStart = performance.now();
  let peakBufferedStems = 0;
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
          peakBufferedStems = Math.max(peakBufferedStems, inflight + pending.size);
          worker.onmessage = (ev) => {
            const d = ev.data;
            inflight--;
            idle.push(worker);
            if (d.type !== 'done') return fail(new Error(d.error || 'worker failed'));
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
  return {
    pcm, info, totalMs, masterMs, workerMsSum,
    peakBufferedStems,
    peakPendingBytes: peakBufferedStems * samples * 4,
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
  const channels = [];
  const events = [];
  for (let c = 0; c < chCount; c++) {
    channels.push({
      preset: presets[c % presets.length],
      cf: opts.muteLast && c === chCount - 1 ? 1 : (opts.soloZero ? (c === 0 ? 2 : 0) : (c === 0 ? 4 : 0)),
      gain: 0.72, pan: chCount === 1 ? 0 : -0.6 + (1.2 * c) / (chCount - 1),
      cutoff: c === 0 ? 1800 : 0, rev: 0.22, delay: 0.16, chorus: 0.12,
    });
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
    fx: { masterGain: 1.3, threshold: -18, ratio: 4.5, ceiling: 0.94, revReturn: 0.28, delayReturn: 0.22, chorusReturn: 0.15 },
  });
}

function median(arr) {
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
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
    'HMP2 v2 bus drive/compressor (bus_drive > 0 or bus_flags & 1) are nonlinear across channels summed onto a bus.',
    'Plans exceeding the 1024-voice global pool cap can steal across channels in serial mode only.',
    'render_staged(mode=2) re-validates the full plan and allocates mixer state; parallel overhead can exceed gains on short clips.',
    'Legacy v1 mono render_events has no pre-master capture/replay ABI.',
  ],
};

let pool = null;
try {
  const host = loadHostWasm(WASM_PATH);
  pool = await createPool(WASM_PATH, Math.max(2, WORKERS));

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

  // 2. Compressor bypass bit 1 preservation and mute/solo filtering.
  const bypassPlan = makeFixture(24000, 3, { flags: FLAG_FADE | FLAG_BYPASS_COMP, muteLast: true });
  const bpSerial = renderSerial(host, bypassPlan, -1);
  const bpPar = await renderParallelStaged(host, pool, bypassPlan, MAX_INFLIGHT);
  const bpDiff = comparePcm(bpSerial, bpPar.pcm);
  assert(bpPar.info.bypassComp && bpPar.info.activeChannels.length === 2);
  assert(bpDiff.maxAbs < 1e-4 && bpDiff.maxLsb <= 1, `bypass/mute drifted: ${JSON.stringify(bpDiff)}`);

  // 3. Non-separable controls: sidechain ducking and v2 bus drive/comp.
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
  const scPar = await renderParallelStaged(host, pool, scPlan, 2);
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
  const busPar = await renderParallelStaged(host, pool, busPlan, 2);
  const busDiff = comparePcm(renderSerial(host, busPlan, -1), busPar.pcm);
  assert(!busPar.info.linearlySeparable && busPar.info.hasBusNonlinear);
  assert(busDiff.maxAbs > 1e-2, 'expected v2 bus nonlinear control to diverge');

  report.checks = {
    separable: { ...sepDiff, sha256: sha256(parA.pcm), deterministic: true, peakBufferedStems: parA.peakBufferedStems },
    naivePostMaster: naiveDiff,
    bypassAndMute: bpDiff,
    sidechainControl: { flagged: scPar.info.hasSidechain, ...scDiff },
    busNonlinearControl: { flagged: busPar.info.hasBusNonlinear, ...busDiff },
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
    const nativePcm = readWavPcm16(wavPath);
    const parReal = await renderParallelStaged(host, pool, realPlan, MAX_INFLIGHT);
    const serReal = renderSerial(host, realPlan, -1);
    const nativeVsPar = comparePcm(nativePcm, parReal.pcm);
    const serVsPar = comparePcm(serReal, parReal.pcm);
    if (parReal.info.linearlySeparable) {
      assert(nativeVsPar.maxLsb <= 2, `native vs parallel PCM16 diff too large: ${JSON.stringify(nativeVsPar)}`);
    }
    report.checks.nativeOffline = { linearlySeparable: parReal.info.linearlySeparable, nativeVsPar, serVsPar };
  } else {
    report.checks.nativeOffline = { skipped: true, reason: 'set HEM_BIN to compare against offline hem render WAV' };
  }

  // 5. Opt-in timing benchmark (--bench or ISSUE25_BENCH=1).
  if (RUN_BENCH) {
    const frames = Math.round(BENCH_DURATION * SR);
    const bPlan = makeFixture(frames, BENCH_CHANNELS, { flags: FLAG_FADE });
    renderSerial(host, bPlan, -1);
    await renderParallelStaged(host, pool, bPlan, MAX_INFLIGHT);
    const serMs = [];
    const parMs = [];
    let peakStems = 0;
    let lastPar = null;
    for (let r = 0; r < BENCH_RUNS; r++) {
      const t0 = performance.now();
      renderSerial(host, bPlan, -1);
      serMs.push(performance.now() - t0);
      const pr = await renderParallelStaged(host, pool, bPlan, MAX_INFLIGHT);
      parMs.push(pr.totalMs);
      peakStems = Math.max(peakStems, pr.peakBufferedStems);
      lastPar = pr;
    }
    const serMed = median(serMs);
    const parMed = median(parMs);
    const serRef = renderSerial(host, bPlan, -1);
    report.bench = {
      channels: BENCH_CHANNELS, durationSec: BENCH_DURATION, frames, runs: BENCH_RUNS,
      serialMedianMs: +serMed.toFixed(2),
      parallelMedianMs: +parMed.toFixed(2),
      speedup: +(serMed / Math.max(0.01, parMed)).toFixed(3),
      peakBufferedStems: peakStems,
      peakPendingBytes: lastPar.peakPendingBytes,
      rssMB: +(process.memoryUsage().rss / 1048576).toFixed(2),
      diff: comparePcm(serRef, lastPar.pcm),
    };
  }

  if (JSON_OUT) fs.writeFileSync(path.resolve(JSON_OUT), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report, null, 2));
} finally {
  pool?.close();
  if (!KEEP_TMP) fs.rmSync(TMP, { recursive: true, force: true });
}
