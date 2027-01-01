#!/usr/bin/env bun
// Issue #21: LP/BP/HP Cytomic TPT SVF cutoff & resonance rapid automation checks.
// Exercises production engine/engine.wasm with synthetic HMP2 plans and, when
// HEM_BIN is set, verifies the full daw.js -> ProjectIR -> hem pack --strict ->
// engine.wasm / hem render path using a synthetic mono WAV in TMPDIR.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SR = 48000;
const CEILING = 0.98;
const FLAG_BYPASS_COMP = 2;
const FLAG_DENSE = 4;
const CF_LP = 4;
const CF_HP_ONLY = 16;
const CF_HP = 20; // 4 | 16
const CF_BP_ONLY = 32;
const CF_BP = 36; // 4 | 32
const CF_HP_BP_ONLY = 48; // 16 | 32
const CF_BAD_HP_BP = 52; // 4 | 16 | 32

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const WASM_PATH = path.resolve(process.env.HMP2_WASM || path.join(ROOT, 'engine/engine.wasm'));
const HEM_BIN = process.env.HEM_BIN ? path.resolve(process.env.HEM_BIN) : null;

const args = process.argv.slice(2);
const jsonIdx = args.indexOf('--json');
let jsonOut = null;
if (jsonIdx >= 0) {
  const raw = args[jsonIdx + 1];
  if (!raw || raw.startsWith('-')) {
    console.error('Error: --json requires a valid output file path');
    process.exit(1);
  }
  jsonOut = path.resolve(raw);
}

function writeJsonAtomic(filePath, data) {
  const dir = path.dirname(filePath);
  const tmpPath = path.join(dir, `.${path.basename(filePath)}.${process.pid}.${Date.now()}.tmp`);
  const fd = fs.openSync(tmpPath, 'wx', 0o600);
  try {
    fs.writeFileSync(fd, `${JSON.stringify(data, null, 2)}\n`);
    fs.linkSync(tmpPath, filePath);
  } finally {
    fs.closeSync(fd);
    fs.unlinkSync(tmpPath);
  }
}

const round = (x, d = 6) => (Number.isFinite(x) ? Number(x.toFixed(d)) : x);
const clamp = (x, lo, hi) => (Number.isNaN(x) ? lo : x < lo ? lo : x > hi ? hi : x);
const softLimit = (x, ceil = CEILING) => clamp(x / (1 + 0.35 * Math.abs(x)), -ceil, ceil);
const unlimit = (y) => y / (1 - 0.35 * Math.abs(y));

function loadWasm(file) {
  const bytes = fs.readFileSync(file);
  const mod = new WebAssembly.Module(bytes);
  const imports = WebAssembly.Module.imports(mod);
  assert.equal(imports.length, 0, `unexpected WASM imports: ${imports.map((i) => i.name).join(',')}`);
  const inst = new WebAssembly.Instance(mod, {});
  inst.exports.__wasm_call_ctors?.();
  for (const name of ['memory', 'blood_alloc', 'blood_free', 'render_project']) {
    assert.ok(inst.exports[name], `missing WASM export: ${name}`);
  }
  return inst.exports;
}

function packHmp2({ frames, version = 1, flags = FLAG_BYPASS_COMP, channels, automations = [], planes = null }) {
  assert.ok(version === 1 || version === 2, `unsupported HMP2 version: ${version}`);
  const C = channels.length;
  const A = automations.length;
  const hasPlanes = Array.isArray(planes) && planes.some(Boolean);
  const hdrFlags = hasPlanes ? (flags | FLAG_DENSE) : (flags & ~FLAG_DENSE);
  const extBytes = version === 2 ? C * 32 : 0; // buses = 0
  const tableOff = 32 + C * 64 + 64 + A * 16 + extBytes;
  const planeCount = hasPlanes ? planes.filter(Boolean).length : 0;
  const rawLen = hasPlanes ? tableOff + C * 4 + planeCount * frames * 4 : tableOff;
  const total = Math.ceil(rawLen / 8) * 8;
  const b = Buffer.alloc(total);

  b.write('HMP2', 0, 'ascii');
  b.writeUInt16LE(version, 4);
  b.writeUInt16LE(hdrFlags, 6);
  b.writeUInt32LE(total, 8);
  b.writeUInt32LE(frames, 12);
  b.writeUInt32LE(SR, 16);
  b.writeUInt16LE(C, 20);
  b.writeUInt16LE(0, 22);
  b.writeUInt32LE(0, 24);
  b.writeUInt32LE(A, 28);

  let o = 32;
  for (const ch of channels) {
    b.writeUInt16LE(ch.preset ?? 0, o);
    b.writeUInt16LE(ch.flags ?? 0, o + 2);
    b.writeFloatLE(ch.gain ?? 1.0, o + 4);
    b.writeFloatLE(ch.pan ?? -1.0, o + 8);
    b.writeFloatLE(ch.brightness ?? 0.5, o + 12);
    b.writeFloatLE(ch.space ?? 0.5, o + 16);
    b.writeFloatLE(ch.punch ?? 0.5, o + 20);
    b.writeFloatLE(ch.drive ?? 0.0, o + 24);
    b.writeFloatLE(ch.cutoff ?? 0.0, o + 28);
    b.writeFloatLE(ch.resonance ?? -1.0, o + 32);
    b.writeFloatLE(0.0, o + 36);
    b.writeFloatLE(0.0, o + 40);
    b.writeFloatLE(0.0, o + 44);
    b.writeFloatLE(0.0, o + 48);
    o += 64;
  }

  // Neutral dry FxConfig (all returns 0, masterGain 1, ceiling 0.98)
  b.writeFloatLE(2.0, o + 0);
  b.writeFloatLE(0.4, o + 4);
  b.writeFloatLE(250.0, o + 16);
  b.writeFloatLE(0.5, o + 32);
  b.writeFloatLE(1.0, o + 48);
  b.writeFloatLE(-12.0, o + 52);
  b.writeFloatLE(3.0, o + 56);
  b.writeFloatLE(CEILING, o + 60);
  o += 64;

  for (const a of automations) {
    b.writeUInt32LE(a.frame, o);
    b.writeUInt32LE(a.ramp ?? 0, o + 4);
    b.writeFloatLE(a.value, o + 8);
    b.writeUInt16LE(a.target ?? 0, o + 12);
    b.writeUInt8(a.param, o + 14);
    b.writeUInt8(a.curve ?? 0, o + 15);
    o += 16;
  }

  if (version === 2) {
    // Channel routing extensions (buses = 0): route = 0xffffffff, neutral gains/thresholds.
    for (let i = 0; i < C; i++) {
      b.writeUInt32LE(0xffffffff, o);
      b.writeFloatLE(-1.0, o + 4);
      b.writeFloatLE(-1.0, o + 8);
      b.writeFloatLE(-1.0, o + 12);
      b.writeFloatLE(-1.0, o + 16);
      b.writeFloatLE(0.0, o + 20);
      b.writeFloatLE(0.0, o + 24);
      b.writeFloatLE(0.0, o + 28);
      o += 32;
    }
  }

  if (hasPlanes) {
    let payloadOff = tableOff + C * 4;
    for (let i = 0; i < C; i++) {
      const p = planes[i];
      if (!p) continue;
      assert.equal(p.length, frames);
      b.writeUInt32LE(payloadOff, tableOff + i * 4);
      for (let f = 0; f < frames; f++) b.writeFloatLE(p[f], payloadOff + f * 4);
      payloadOff += frames * 4;
    }
  }
  return b;
}

function renderWasm(wasm, plan, stem = -1) {
  const frames = plan.readUInt32LE(12);
  const outFloats = frames * 2;
  const planPtr = wasm.blood_alloc(plan.length, 16);
  const outPtr = wasm.blood_alloc(outFloats * 4, 16);
  if (!planPtr || !outPtr) throw new Error('blood_alloc failed');
  try {
    new Uint8Array(wasm.memory.buffer, planPtr, plan.length).set(plan);
    const rc = wasm.render_project(planPtr, plan.length, outPtr, outFloats, SR, stem);
    const pcm = rc === 0 ? new Float32Array(wasm.memory.buffer, outPtr, outFloats).slice() : null;
    return { rc, pcm, frames };
  } finally {
    try { wasm.blood_free(outPtr, outFloats * 4); } catch {}
    try { wasm.blood_free(planPtr, plan.length); } catch {}
  }
}

function leftChannel(pcm) {
  const n = pcm.length >> 1;
  const L = new Float32Array(n);
  for (let i = 0; i < n; i++) L[i] = pcm[i * 2];
  return L;
}

function rightChannel(pcm) {
  const n = pcm.length >> 1;
  const R = new Float32Array(n);
  for (let i = 0; i < n; i++) R[i] = pcm[i * 2 + 1];
  return R;
}

// Exact mirror of engine/mix.blood mx_sin01, mx_cos01, mx_svf_g (lines 24-41, 97-103).
const f32 = Math.fround;
function mxSin01(phase) {
  let p = f32(phase);
  let k = 0;
  while (p >= 1.0 && k < 8) { p = f32(p - 1.0); k++; }
  while (p < 0.0 && k < 8) { p = f32(p + 1.0); k++; }
  if (Number.isNaN(p) || p >= 1.0 || p < 0.0) p = 0.0;
  let sign = 1.0;
  if (p > 0.5) { sign = -1.0; p = f32(p - 0.5); }
  if (p > 0.25) { p = f32(0.5 - p); }
  const w = f32(p * f32(6.283185307179586));
  const w2 = f32(w * w);
  const s = f32(w * f32(1.0 - f32(w2 * f32(0.16666667 - f32(w2 * f32(0.008333333 - f32(w2 * f32(0.0001984127 - f32(w2 * 0.000002755732)))))))));
  return f32(sign * s);
}
function mxCos01(phase) {
  return mxSin01(f32(phase + 0.25));
}
function mxSvfG(cutoffHz) {
  const fc = f32(clamp(cutoffHz, 20.0, 18000.0));
  const p = f32(fc * f32(1.0 / 96000.0));
  const s = mxSin01(p);
  const c = mxCos01(p);
  return c < 1.0e-5 ? 1.0 : f32(s / c);
}
// Approximates audio.fast_exp2 (external locked blood dep in engine/package.lock);
// exact 1.0 at x === 0 (default bright=0.5 with cutoff>0).
function fastExp2(x) {
  return x === 0 ? 1.0 : f32(Math.pow(2.0, x));
}

// Reference model mirroring engine/mix.blood channel SVF (lines 254-291).
function svfRef(input, { cf, cutoffAt, resAt, bright = 0.5, punch = 0.5 }) {
  const out = new Float32Array(input.length);
  let ic1 = 0;
  let ic2 = 0;
  let a1 = 1;
  let a2 = 0;
  let a3 = 0;
  let lastFc = -1;
  let lastQ = -1;

  for (let i = 0; i < input.length; i++) {
    let x = Number.isNaN(input[i]) ? 0 : f32(clamp(input[i], -8, 8));
    if ((cf & 4) !== 0) {
      const c = f32(cutoffAt(i));
      const r = f32(resAt(i));
      const baseFc = c > 0 ? f32(c * fastExp2(f32((bright - 0.5) * 1.5))) : f32(180 * fastExp2(f32(bright * 6.3)));
      const fc = f32(clamp(baseFc, 20, 18000));
      const rNorm = r >= 0 ? f32(clamp(r, 0, 1)) : f32(0.18 + 0.14 * punch);
      const q = f32(clamp(f32(0.5 + f32(7.5 * f32(rNorm * rNorm))), 0.5, 8.0));
      if (Math.abs(fc - lastFc) > 0.5 || Math.abs(q - lastQ) > 0.002) {
        const g = mxSvfG(fc);
        const k = f32(1 / q);
        a1 = f32(1 / f32(1 + f32(g * f32(g + k))));
        a2 = f32(g * a1);
        a3 = f32(g * a2);
        lastFc = fc;
        lastQ = q;
      }
      const v3 = f32(x - ic2);
      const v1 = f32(f32(a1 * ic1) + f32(a2 * v3));
      const v2 = f32(f32(ic2 + f32(a2 * ic1)) + f32(a3 * v3));
      const n1 = f32(f32(2 * v1) - ic1);
      const n2 = f32(f32(2 * v2) - ic2);
      ic1 = f32(clamp(Math.abs(n1) < 1e-18 ? 0 : n1, -32, 32));
      ic2 = f32(clamp(Math.abs(n2) < 1e-18 ? 0 : n2, -32, 32));
      x = (cf & 16) !== 0 ? f32(f32(x - v2) - f32(v1 / q)) : (cf & 32) !== 0 ? v1 : v2;
    }
    out[i] = f32(softLimit(x, CEILING));
  }
  return out;
}

// Reference lane evaluator matching engine/lanes.blood for single-lane sorted events.
function evalLane(base, events) {
  let mode = 0;
  let startVal = base;
  let targetVal = base;
  let startFrame = 0;
  let endFrame = 0;
  let idx = 0;
  return (f) => {
    while (idx < events.length && events[idx].frame <= f) {
      const ev = events[idx++];
      const ramp = ev.ramp ?? 0;
      const curve = ev.curve ?? 0;
      if (ramp === 0 || curve === 2) {
        mode = 1;
        startVal = ev.value;
        targetVal = ev.value;
        startFrame = ev.frame;
        endFrame = ev.frame;
      } else {
        const prev =
          mode === 0 ? startVal :
          mode === 1 ? targetVal :
          ev.frame >= endFrame ? targetVal :
          interpVal(mode, startVal, targetVal, startFrame, endFrame, ev.frame);
        startVal = prev;
        targetVal = ev.value;
        startFrame = ev.frame;
        endFrame = ev.frame + ramp;
        mode = curve === 1 && prev > 0 && ev.value > 0 ? 3 : 2;
      }
    }
    if (mode === 0) return base;
    if (mode === 1) return targetVal;
    return interpVal(mode, startVal, targetVal, startFrame, endFrame, f);
  };
}

function interpVal(mode, sv, tv, sf, ef, f) {
  if (f >= ef) return tv;
  if (f <= sf) return sv;
  const t = (f - sf) / (ef - sf);
  if (mode === 2 || sv <= 0 || tv <= 0) return sv + (tv - sv) * t;
  return clamp(sv * Math.pow(tv / sv, t), Math.min(sv, tv), Math.max(sv, tv));
}

function analyze(arr, start = 0, end = arr.length) {
  let peak = 0;
  let sumSq = 0;
  let nearCeil = 0;
  let nonFinite = 0;
  let maxStep = 0;
  let maxStepAt = -1;
  let maxD2 = 0;
  let maxD2At = -1;
  for (let i = start; i < end; i++) {
    const v = arr[i];
    if (!Number.isFinite(v)) {
      nonFinite++;
      continue;
    }
    const a = Math.abs(v);
    if (a > peak) peak = a;
    if (a >= CEILING - 0.001) nearCeil++;
    sumSq += v * v;
    if (i > start) {
      const d = Math.abs(v - arr[i - 1]);
      if (d > maxStep) {
        maxStep = d;
        maxStepAt = i;
      }
    }
    if (i > start + 1) {
      const d2 = Math.abs(v - 2 * arr[i - 1] + arr[i - 2]);
      if (d2 > maxD2) {
        maxD2 = d2;
        maxD2At = i;
      }
    }
  }
  const n = Math.max(1, end - start);
  return {
    peak: round(peak),
    rms: round(Math.sqrt(sumSq / n)),
    nearCeil,
    nonFinite,
    maxStep: round(maxStep),
    maxStepAt,
    maxD2: round(maxD2),
    maxD2At,
  };
}

function maxDiff(a, b, start = 0, end = Math.min(a.length, b.length)) {
  let max = 0;
  let at = -1;
  for (let i = start; i < end; i++) {
    const d = Math.abs(a[i] - b[i]);
    if (d > max) {
      max = d;
      at = i;
    }
  }
  return { max, at };
}

function assertBoundedFinite(name, pcm) {
  let peak = 0;
  for (let i = 0; i < pcm.length; i++) {
    const v = pcm[i];
    assert.ok(Number.isFinite(v), `${name}: non-finite sample at ${i}: ${v}`);
    const a = Math.abs(v);
    assert.ok(a <= CEILING + 1e-6, `${name}: out-of-bounds sample at ${i}: ${v}`);
    if (a > peak) peak = a;
  }
  return peak;
}

function dftMag(arr, freqHz, start, len) {
  let re = 0;
  let im = 0;
  const w = (2 * Math.PI * freqHz) / SR;
  for (let i = 0; i < len; i++) {
    const s = arr[start + i];
    const ang = w * i;
    re += s * Math.cos(ang);
    im -= s * Math.sin(ang);
  }
  return (2 * Math.hypot(re, im)) / len;
}

function makeSaw(frames, freqHz, amp = 0.25) {
  const out = new Float32Array(frames);
  let phase = 0;
  for (let i = 0; i < frames; i++) {
    out[i] = amp * (2 * phase - 1);
    phase += freqHz / SR;
    if (phase >= 1) phase -= 1;
  }
  return out;
}

function makeNoise(frames, amp = 0.25, seed = 0x12345678) {
  const out = new Float32Array(frames);
  let s = seed >>> 0;
  for (let i = 0; i < frames; i++) {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    out[i] = amp * (((s >>> 0) / 0xffffffff) * 2 - 1);
  }
  return out;
}

function makeSine(frames, freqHz, amp = 0.25) {
  const out = new Float32Array(frames);
  for (let i = 0; i < frames; i++) out[i] = amp * Math.sin((2 * Math.PI * freqHz * i) / SR);
  return out;
}

function makeTwoTone(frames, f1, f2, amp = 0.25) {
  const out = new Float32Array(frames);
  for (let i = 0; i < frames; i++) {
    out[i] = amp * (Math.sin((2 * Math.PI * f1 * i) / SR) + Math.sin((2 * Math.PI * f2 * i) / SR));
  }
  return out;
}

function makeDc(frames, amp, endFrame = frames) {
  const out = new Float32Array(frames);
  for (let i = 0; i < endFrame; i++) out[i] = amp;
  return out;
}

function writeMonoWav16(file, samples) {
  const buf = Buffer.alloc(44 + samples.length * 2);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + samples.length * 2, 4);
  buf.write('WAVEfmt ', 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(SR, 24);
  buf.writeUInt32LE(SR * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(samples.length * 2, 40);
  for (let i = 0; i < samples.length; i++) {
    const v = clamp(samples[i], -1, 1);
    buf.writeInt16LE(Math.round(v * 32767), 44 + i * 2);
  }
  fs.writeFileSync(file, buf);
}

function readWavPcm16(file) {
  const b = fs.readFileSync(file);
  assert.equal(b.toString('ascii', 0, 4), 'RIFF');
  assert.equal(b.toString('ascii', 8, 12), 'WAVE');
  let pos = 12;
  let fmt = null;
  let data = null;
  while (pos + 8 <= b.length) {
    const id = b.toString('ascii', pos, pos + 4);
    const size = b.readUInt32LE(pos + 4);
    const body = pos + 8;
    if (id === 'fmt ') fmt = { channels: b.readUInt16LE(body + 2), rate: b.readUInt32LE(body + 4), bits: b.readUInt16LE(body + 14) };
    if (id === 'data') { data = b.subarray(body, body + size); break; }
    pos = body + size + (size % 2);
  }
  assert.ok(fmt && data && fmt.channels === 2 && fmt.rate === SR && fmt.bits === 16);
  const n = data.length >> 1;
  const samples = new Int16Array(n);
  for (let i = 0; i < n; i++) samples[i] = data.readInt16LE(i * 2);
  return samples;
}

const MODES = [
  { name: 'LP', cf: CF_LP, dawMode: 'lowpass' },
  { name: 'BP', cf: CF_BP, dawMode: 'bandpass' },
  { name: 'HP', cf: CF_HP, dawMode: 'highpass' },
];

const report = { issue: 21, wasmPath: WASM_PATH, hemBin: HEM_BIN ? path.basename(HEM_BIN) : null, sampleRate: SR, checks: {}, limitations: [] };
let failed = 0;
function check(name, fn) {
  try {
    const detail = fn();
    report.checks[name] = { ok: true, ...detail };
    console.log(`[PASS] ${name}: ${JSON.stringify(detail)}`);
  } catch (err) {
    failed++;
    const error = err instanceof Error ? err.message : String(err);
    report.checks[name] = { ok: false, error };
    console.log(`[FAIL] ${name}: ${error}`);
  }
}

const wasm = loadWasm(WASM_PATH);

// 1. Validation codes and neutral compatibility for filter flags & automation bounds.
check('validation_and_neutral_flag_compat', () => {
  const frames = 256;
  const sig = makeNoise(frames, 0.25);
  const bypass = renderWasm(wasm, packHmp2({ frames, channels: [{ flags: 0, cutoff: 0, resonance: -1 }], planes: [sig] }));
  assert.equal(bypass.rc, 0);
  const bypassL = leftChannel(bypass.pcm);
  const bypassR = rightChannel(bypass.pcm);
  for (let i = 0; i < frames; i++) {
    assert.ok(Math.abs(bypassL[i] - softLimit(sig[i])) <= 1e-6, `neutral bypass mismatch at ${i}`);
    assert.equal(bypassR[i], 0, `expected silent R on pan=-1 at ${i}`);
  }

  // Flag bits 16 (HP) and 32 (BP) without bit 2 (4) are accepted and act as bypass.
  for (const cf of [CF_HP_ONLY, CF_BP_ONLY]) {
    const r = renderWasm(wasm, packHmp2({ frames, channels: [{ flags: cf, cutoff: 1000, resonance: 0.8 }], planes: [sig] }));
    assert.equal(r.rc, 0);
    assert.equal(maxDiff(r.pcm, bypass.pcm).max, 0, `cf=${cf} without bit2 must bypass filter`);
  }

  // Combined HP+BP (48 = 16|32 and 52 = 4|16|32) and out-of-range parameters rejected with code 7.
  for (const badCf of [CF_HP_BP_ONLY, CF_BAD_HP_BP]) {
    assert.equal(renderWasm(wasm, packHmp2({ frames, channels: [{ flags: badCf, cutoff: 1000, resonance: 0.5 }], planes: [sig] })).rc, 7);
  }
  for (const badCutoff of [-1, 10, 20001, NaN]) {
    assert.equal(renderWasm(wasm, packHmp2({ frames, channels: [{ flags: CF_LP, cutoff: badCutoff, resonance: 0.5 }], planes: [sig] })).rc, 7);
  }
  for (const badRes of [-0.5, 1.1, NaN]) {
    assert.equal(renderWasm(wasm, packHmp2({ frames, channels: [{ flags: CF_LP, cutoff: 1000, resonance: badRes }], planes: [sig] })).rc, 7);
  }
  // Lane resonance=-1 is rejected with code 7 (only static channel row accepts -1 default).
  assert.equal(renderWasm(wasm, packHmp2({
    frames,
    channels: [{ flags: CF_LP, cutoff: 1000, resonance: 0.5 }],
    automations: [{ frame: 0, ramp: 0, value: -1.0, target: 0, param: 3, curve: 2 }],
    planes: [sig],
  })).rc, 7);
  // Exponential curve forbidden for resonance (param 3) and zero target with ramp>0 for cutoff (param 2).
  assert.equal(renderWasm(wasm, packHmp2({
    frames,
    channels: [{ flags: CF_LP, cutoff: 1000, resonance: 0.5 }],
    automations: [{ frame: 0, ramp: 32, value: 0.9, target: 0, param: 3, curve: 1 }],
    planes: [sig],
  })).rc, 7);
  assert.equal(renderWasm(wasm, packHmp2({
    frames,
    channels: [{ flags: CF_LP, cutoff: 1000, resonance: 0.5 }],
    automations: [{ frame: 0, ramp: 32, value: 0.0, target: 0, param: 2, curve: 1 }],
    planes: [sig],
  })).rc, 7);
  // Valid exp cutoff ramp accepted in both HMP2 v1 and v2.
  for (const version of [1, 2]) {
    assert.equal(renderWasm(wasm, packHmp2({
      version,
      frames,
      channels: [{ flags: CF_LP, cutoff: 1000, resonance: 0.5 }],
      automations: [{ frame: 0, ramp: 32, value: 4000, target: 0, param: 2, curve: 1 }],
      planes: [sig],
    })).rc, 0);
  }

  return { neutralBypassMaxErr: round(maxDiff(bypassL, sig.map((x) => softLimit(x))).max, 9), hpWithoutBit2Bypassed: true, bpWithoutBit2Bypassed: true, badFlag48Rc: 7, badFlag52Rc: 7, laneResNeg1Rc: 7 };
});

// 2. Mode discrimination, resonance scaling, oracle parity & documented parameter limits.
check('mode_discrimination_and_dsp_limits', () => {
  const frames = 9600;
  const twoTone = makeTwoTone(frames, 120, 6000, 0.25);
  const probe1k = makeSine(frames, 1000, 0.2);
  const noise = makeNoise(frames, 0.25, 0x9e3779b9);

  const measure = (cf, cutoff, res, sig) => {
    const r = renderWasm(wasm, packHmp2({ frames, channels: [{ flags: cf, cutoff, resonance: res }], planes: [sig] }));
    assert.equal(r.rc, 0);
    assertBoundedFinite(`mode_${cf}`, r.pcm);
    return leftChannel(r.pcm);
  };

  const lp = measure(CF_LP, 1000, 0.25, twoTone);
  const hp = measure(CF_HP, 1000, 0.25, twoTone);
  const bp = measure(CF_BP, 1000, 0.25, twoTone);
  const lpLow = dftMag(lp, 120, 2400, 4800);
  const lpHigh = dftMag(lp, 6000, 2400, 4800);
  const hpLow = dftMag(hp, 120, 2400, 4800);
  const hpHigh = dftMag(hp, 6000, 2400, 4800);
  const bpUnlim = bp.map(unlimit);
  const bpLow = dftMag(bpUnlim, 120, 2400, 4800);
  const bpHigh = dftMag(bpUnlim, 6000, 2400, 4800);

  assert.ok(lpLow / lpHigh > 10, `LP failed to separate 120 vs 6000 Hz: ${lpLow}/${lpHigh}`);
  assert.ok(hpHigh / hpLow > 10, `HP failed to separate 6000 vs 120 Hz: ${hpHigh}/${hpLow}`);

  // BP resonance scaling at cutoff=1000 Hz (unnormalized v1 output scales with Q).
  const bpQ025 = measure(CF_BP, 1000, 0.25, probe1k); // matches res=0.25 used for bpLow/bpHigh
  const bpQlow = measure(CF_BP, 1000, 0.0, probe1k);  // Q = 0.5
  const bpQhi = measure(CF_BP, 1000, 0.9, probe1k);   // Q = 6.575
  const bpQmax = measure(CF_BP, 1000, 1.0, makeSine(frames, 1000, 0.25)); // Q = 8.0 -> saturates limiter
  const mag025 = dftMag(bpQ025.map(unlimit), 1000, 2400, 4800);
  const magLow = dftMag(bpQlow.map(unlimit), 1000, 2400, 4800);
  const magHi = dftMag(bpQhi.map(unlimit), 1000, 2400, 4800);
  assert.ok(magHi / magLow > 8, `BP resonance Q scaling too weak: ${magHi}/${magLow}`);
  assert.ok(mag025 / bpLow > 3 && mag025 / bpHigh > 3, `BP out-of-band attenuation too weak at res=0.25: 1k=${mag025}, 120=${bpLow}, 6k=${bpHigh}`);

  // Verify 18000 Hz internal clamp vs 20000 Hz HMP2 legal max.
  const lp18k = measure(CF_LP, 18000, 0.5, noise);
  const lp20k = measure(CF_LP, 20000, 0.5, noise);
  const clamp18kDiff = maxDiff(lp18k, lp20k).max;
  assert.equal(clamp18kDiff, 0, 'expected cutoff > 18000 Hz to clamp identically to 18000 Hz');

  // Verify cutoff=0 with cf=4 uses brightness fallback: 180 * 2^(0.5*6.3) ≈ 1599.13 Hz.
  const fallbackCutoff = 180 * Math.pow(2, 0.5 * 6.3);
  const lpZero = measure(CF_LP, 0, 0.25, noise);
  const lpFb = measure(CF_LP, fallbackCutoff, 0.25, noise);
  const fallbackDiff = maxDiff(lpZero, lpFb).max;
  assert.ok(fallbackDiff < 1e-4, `cutoff=0 fallback mismatch: ${fallbackDiff}`);

  // Verify default resonance=-1 with punch=0.5 matches explicit res=0.25 (0.18 + 0.14*0.5).
  const lpResDef = measure(CF_LP, 1000, -1.0, noise);
  const lpRes025 = measure(CF_LP, 1000, 0.25, noise);
  const defaultResDiff = maxDiff(lpResDef, lpRes025).max;
  assert.equal(defaultResDiff, 0, `resonance=-1 mismatch vs 0.25: ${defaultResDiff}`);

  // Verify coefficient update deadbands (|Δfc| <= 0.5 Hz and |ΔQ| <= 0.002).
  const deadbandFrames = 2048;
  const deadbandNoise = makeNoise(deadbandFrames, 0.25, 0x55aa55aa);
  const dbRef = leftChannel(renderWasm(wasm, packHmp2({
    frames: deadbandFrames,
    channels: [{ flags: CF_LP, cutoff: 1000, resonance: 0.5 }],
    planes: [deadbandNoise],
  })).pcm);
  const dbTinyFc = leftChannel(renderWasm(wasm, packHmp2({
    frames: deadbandFrames,
    channels: [{ flags: CF_LP, cutoff: 1000, resonance: 0.5 }],
    automations: [{ frame: 512, ramp: 0, value: 1000.4, target: 0, param: 2, curve: 2 }],
    planes: [deadbandNoise],
  })).pcm);
  const dbTinyFcDiff = maxDiff(dbRef, dbTinyFc).max;
  assert.equal(dbTinyFcDiff, 0, `expected 0.4 Hz step inside deadband to keep cached coeffs, got ${dbTinyFcDiff}`);

  // Starting at res=0.5 (Q=2.375): res=0.5002 gives ΔQ≈0.00150 <= 0.002 (cached);
  // res=0.5004 gives ΔQ≈0.00300 > 0.002 (updated).
  const dbTinyQ = leftChannel(renderWasm(wasm, packHmp2({
    frames: deadbandFrames,
    channels: [{ flags: CF_LP, cutoff: 1000, resonance: 0.5 }],
    automations: [{ frame: 512, ramp: 0, value: 0.5002, target: 0, param: 3, curve: 2 }],
    planes: [deadbandNoise],
  })).pcm);
  const dbTinyQDiff = maxDiff(dbRef, dbTinyQ).max;
  assert.equal(dbTinyQDiff, 0, `expected ΔQ≈0.0015 inside deadband to keep cached coeffs, got ${dbTinyQDiff}`);

  const dbAboveQ = leftChannel(renderWasm(wasm, packHmp2({
    frames: deadbandFrames,
    channels: [{ flags: CF_LP, cutoff: 1000, resonance: 0.5 }],
    automations: [{ frame: 512, ramp: 0, value: 0.5004, target: 0, param: 3, curve: 2 }],
    planes: [deadbandNoise],
  })).pcm);
  const dbAboveQDiff = maxDiff(dbRef, dbAboveQ).max;
  assert.ok(dbAboveQDiff > 1e-5, `expected ΔQ≈0.0030 above deadband to update coeffs, got ${dbAboveQDiff}`);

  // HMP2 v2 exponential cutoff ramp exercises engine/lanes.blood:141 has_hmp2==false fallback path.
  const v2Auto = [{ frame: 256, ramp: 128, value: 3200, target: 0, param: 2, curve: 1 }];
  const v1Exp = renderWasm(wasm, packHmp2({
    version: 1,
    frames: deadbandFrames,
    channels: [{ flags: CF_LP, cutoff: 200, resonance: 0.5 }],
    automations: v2Auto,
    planes: [deadbandNoise],
  }));
  const v2Exp = renderWasm(wasm, packHmp2({
    version: 2,
    frames: deadbandFrames,
    channels: [{ flags: CF_LP, cutoff: 200, resonance: 0.5 }],
    automations: v2Auto,
    planes: [deadbandNoise],
  }));
  assert.equal(v1Exp.rc, 0);
  assert.equal(v2Exp.rc, 0);
  const v1ExpL = leftChannel(v1Exp.pcm);
  const v2ExpL = leftChannel(v2Exp.pcm);
  const v2RefL = svfRef(deadbandNoise, { cf: CF_LP, cutoffAt: evalLane(200, v2Auto), resAt: () => 0.5 });
  const v2VsV1Diff = maxDiff(v2ExpL, v1ExpL).max;
  const v2VsOracleDiff = maxDiff(v2ExpL, v2RefL).max;
  assert.ok(v2VsV1Diff < 1e-4, `HMP2 v2 vs v1 exp ramp mismatch: ${v2VsV1Diff}`);
  assert.ok(v2VsOracleDiff < 1e-4, `HMP2 v2 exp ramp vs oracle mismatch: ${v2VsOracleDiff}`);
  const v2Static200 = leftChannel(renderWasm(wasm, packHmp2({
    version: 2,
    frames: deadbandFrames,
    channels: [{ flags: CF_LP, cutoff: 200, resonance: 0.5 }],
    planes: [deadbandNoise],
  })).pcm);
  assert.ok(maxDiff(v2ExpL, v2Static200, 256, 384).max > 0.01, 'HMP2 v2 exp ramp had no audible effect during ramp');

  // JS SVF oracle parity across LP/BP/HP on broadband noise (tolerance < 1e-4).
  const oracleErrs = {};
  for (const m of MODES) {
    const actual = measure(m.cf, 1200, 0.7, noise);
    const ref = svfRef(noise, { cf: m.cf, cutoffAt: () => 1200, resAt: () => 0.7 });
    const d = maxDiff(actual, ref);
    assert.ok(d.max < 1e-4, `${m.name} oracle error too large: ${d.max} at ${d.at}`);
    oracleErrs[m.name] = round(d.max, 6);
  }

  // Exact BP unnormalized peak check.
  const bpQmaxStats = analyze(bpQmax);
  report.limitations.push('cutoff is clamped to [20, 18000] Hz in mix.blood even though HMP2 accepts up to 20000 Hz.');
  report.limitations.push('BP output is unnormalized Cytomic SVF v1 (gain ~Q up to 8.0 / +18 dB at res=1.0), driving the soft limiter to ceiling 0.98 on 0.25-amp resonant sine.');
  report.limitations.push('SVF coefficients are only recomputed when |Δfc| > 0.5 Hz or |ΔQ| > 0.002.');
  report.limitations.push('With cf & 4 enabled, cutoff=0 falls back to 180*2^(brightness*6.3) Hz rather than bypassing the filter.');

  return {
    lpRatioDb: round(20 * Math.log10(lpLow / lpHigh), 2),
    hpRatioDb: round(20 * Math.log10(hpHigh / hpLow), 2),
    bp1kQ05ToQ6575GainRatio: round(magHi / magLow, 3),
    bp025OutOfBandRatio: { low: round(mag025 / bpLow, 2), high: round(mag025 / bpHigh, 2) },
    bpQmaxPeakLimited: bpQmaxStats.peak,
    bpQmaxNearCeil: bpQmaxStats.nearCeil,
    clamp18kVs20kMaxDiff: clamp18kDiff,
    cutoffZeroFallbackMaxDiff: round(fallbackDiff, 6),
    defaultResVs025MaxDiff: defaultResDiff,
    deadband04HzMaxDiff: dbTinyFcDiff,
    deadbandQ0015MaxDiff: dbTinyQDiff,
    aboveDeadbandQ0030MaxDiff: round(dbAboveQDiff, 6),
    hmp2V2ExpRampVsV1MaxDiff: round(v2VsV1Diff, 6),
    hmp2V2ExpRampVsOracleMaxDiff: round(v2VsOracleDiff, 6),
    oracleMaxErr: oracleErrs,
  };
});

// 3. Rapid cutoff & resonance automation sweeps across LP, BP, HP with controls.
check('rapid_automation_sweeps_and_discontinuities', () => {
  const frames = 9600; // 200 ms @ 48 kHz (crosses 128-frame blocks and 4096-frame page boundary)
  const saw = makeSaw(frames, 220, 0.25);
  const noise = makeNoise(frames, 0.25, 0xabcdef01);
  const dc = makeDc(frames, 0.5, frames);
  const sine1k = makeSine(frames, 1000, 0.2);
  const zero = new Float32Array(frames);

  // Build alternating rapid step events (strictly increasing frame per lane).
  const makeZigzag = (start, count, period, lo, hi, param, curve = 2, ramp = 0) => {
    const out = [];
    for (let i = 0; i < count; i++) {
      out.push({ frame: start + i * period, ramp, value: i % 2 === 0 ? lo : hi, target: 0, param, curve });
    }
    return out;
  };

  const summary = {};
  let maxObservedStepOverall = 0;

  for (const m of MODES) {
    const staticBase = leftChannel(renderWasm(wasm, packHmp2({
      frames,
      channels: [{ flags: m.cf, cutoff: 1000, resonance: 0.8 }],
      planes: [saw],
    })).pcm);
    const staticStats = analyze(staticBase, 256, frames);

    const slowSweepAuto = [
      { frame: 256, ramp: 4096, value: 18000, target: 0, param: 2, curve: 1 },
      { frame: 4352, ramp: 4096, value: 20, target: 0, param: 2, curve: 1 },
    ];
    const slowSweep = leftChannel(renderWasm(wasm, packHmp2({
      frames,
      channels: [{ flags: m.cf, cutoff: 20, resonance: 0.9 }],
      automations: slowSweepAuto,
      planes: [saw],
    })).pcm);
    const slowStats = analyze(slowSweep, 256, frames);

    // Determinism check on rapid dual sweep.
    const dualEvents = [
      ...makeZigzag(128, 32, 64, 20, 18000, 2, 0, 16), // 16-frame rapid cutoff ramp
      ...makeZigzag(128, 32, 64, 0.0, 1.0, 3, 0, 16),   // 16-frame rapid res ramp
    ];
    const dualPlan = packHmp2({
      frames,
      channels: [{ flags: m.cf, cutoff: 1000, resonance: 0.5 }],
      automations: dualEvents,
      planes: [saw],
    });
    const d1 = renderWasm(wasm, dualPlan);
    const d2 = renderWasm(wasm, dualPlan);
    assert.equal(d1.rc, 0);
    assert.equal(d2.rc, 0);
    assert.equal(maxDiff(d1.pcm, d2.pcm).max, 0, `${m.name}: rapid dual sweep non-deterministic`);
    assertBoundedFinite(`${m.name}_dual_saw`, d1.pcm);
    const dualStats = analyze(leftChannel(d1.pcm), 256, frames);

    // Oracle check on rapid cutoff+res exp/linear sweep over noise.
    const refCutAuto = [
      { frame: 100, ramp: 64, value: 16000, target: 0, param: 2, curve: 1 },
      { frame: 200, ramp: 32, value: 40, target: 0, param: 2, curve: 1 },
      { frame: 4095, ramp: 1, value: 18000, target: 0, param: 2, curve: 0 },
      { frame: 4096, ramp: 8, value: 20, target: 0, param: 2, curve: 0 },
    ];
    const refResAuto = [
      { frame: 100, ramp: 32, value: 1.0, target: 0, param: 3, curve: 0 },
      { frame: 200, ramp: 32, value: 0.0, target: 0, param: 3, curve: 0 },
      { frame: 4095, ramp: 1, value: 1.0, target: 0, param: 3, curve: 0 },
    ];
    const rNoise = renderWasm(wasm, packHmp2({
      frames,
      channels: [{ flags: m.cf, cutoff: 80, resonance: 0.2 }],
      automations: [...refCutAuto, ...refResAuto],
      planes: [noise],
    }));
    assert.equal(rNoise.rc, 0);
    assertBoundedFinite(`${m.name}_rapid_noise`, rNoise.pcm);
    const noiseL = leftChannel(rNoise.pcm);
    const refL = svfRef(noise, {
      cf: m.cf,
      cutoffAt: evalLane(80, refCutAuto),
      resAt: evalLane(0.2, refResAuto),
    });
    const oracleDiff = maxDiff(noiseL, refL);
    assert.ok(oracleDiff.max < 1e-4, `${m.name}: rapid automation oracle diff ${oracleDiff.max} at ${oracleDiff.at}`);

    // Instantaneous alternating cutoff steps (20 <-> 18000 Hz every 16 frames) at res=1.0 on saw + DC.
    const stepCutAuto = makeZigzag(128, 64, 16, 18000, 20, 2, 2, 0);
    const stepSaw = renderWasm(wasm, packHmp2({
      frames,
      channels: [{ flags: m.cf, cutoff: 20, resonance: 1.0 }],
      automations: stepCutAuto,
      planes: [saw],
    }));
    assert.equal(stepSaw.rc, 0);
    assertBoundedFinite(`${m.name}_step_saw`, stepSaw.pcm);
    const stepSawStats = analyze(leftChannel(stepSaw.pcm), 128, 128 + 64 * 16 + 64);

    // DC discontinuity control: static filter produces smooth settled output; rapid steps produce measurable jumps.
    const dcStatic = leftChannel(renderWasm(wasm, packHmp2({
      frames,
      channels: [{ flags: m.cf, cutoff: 200, resonance: 1.0 }],
      planes: [dc],
    })).pcm);
    const dcStaticStats = analyze(dcStatic, 4096, 6000);
    const dcStepAuto = [
      { frame: 4096, ramp: 0, value: 18000, target: 0, param: 2, curve: 2 },
      { frame: 4160, ramp: 0, value: 20, target: 0, param: 2, curve: 2 },
      { frame: 4224, ramp: 0, value: 18000, target: 0, param: 2, curve: 2 },
    ];
    const dcStep = leftChannel(renderWasm(wasm, packHmp2({
      frames,
      channels: [{ flags: m.cf, cutoff: 200, resonance: 1.0 }],
      automations: dcStepAuto,
      planes: [dc],
    })).pcm);
    assertBoundedFinite(`${m.name}_dc_step`, dcStep);
    const dcStepStats = analyze(dcStep, 4090, 4400);
    assert.ok(dcStepStats.maxStep > dcStaticStats.maxStep * 10 && dcStepStats.maxStep > 2e-4, `${m.name}: DC step jump too weak vs static (${dcStepStats.maxStep} vs ${dcStaticStats.maxStep})`);
    assert.ok(dcStepStats.maxStepAt >= 4096, `${m.name}: DC step peak occurred before transition at ${dcStepStats.maxStepAt}`);

    // Exact silence stays exact 0.0 under wild step modulation.
    const silRes = renderWasm(wasm, packHmp2({
      frames,
      channels: [{ flags: m.cf, cutoff: 1000, resonance: 1.0 }],
      automations: [
        ...makeZigzag(0, 64, 16, 20, 20000, 2, 2, 0),
        ...makeZigzag(0, 64, 16, 0.0, 1.0, 3, 2, 0),
      ],
      planes: [zero],
    }));
    assert.equal(silRes.rc, 0);
    const silPeak = assertBoundedFinite(`${m.name}_silence`, silRes.pcm);
    assert.equal(silPeak, 0, `${m.name}: silent input became nonzero (${silPeak}) under rapid automation`);

    // Extreme-amplitude (8.0 clamp boundary) resonant instability stress + tail recovery.
    const burst = new Float32Array(frames);
    for (let i = 0; i < 2048; i++) burst[i] = i % 2 === 0 ? 8.0 : -8.0;
    const extRes = renderWasm(wasm, packHmp2({
      frames,
      channels: [{ flags: m.cf, cutoff: 1000, resonance: 1.0 }],
      automations: [
        ...makeZigzag(0, 128, 16, 20, 20000, 2, 2, 0),
        ...makeZigzag(0, 128, 16, 1.0, 0.0, 3, 0, 8),
      ],
      planes: [burst],
    }));
    assert.equal(extRes.rc, 0);
    assertBoundedFinite(`${m.name}_extreme_burst`, extRes.pcm);
    const extL = leftChannel(extRes.pcm);
    const tailStats = analyze(extL, frames - 1024, frames);
    const burstStats = analyze(extL, 0, 2200);
    assert.ok(burstStats.rms > 0.1 && tailStats.rms < 0.01 * burstStats.rms, `${m.name}: tail failed to decay <1% after extreme burst (tail=${tailStats.rms}, burst=${burstStats.rms})`);

    // Confirm rapid step automation creates larger discontinuity than static baseline.
    // On sawtooth, LP/BP show >4x jump; HP static already carries the 220 Hz sawtooth wrap edge (~0.43).
    assert.ok(stepSawStats.maxStep > staticStats.maxStep * (m.name === 'HP' ? 1.01 : 4.0) && stepSawStats.maxStep > 0.3, `${m.name}: expected rapid step maxStep significantly > static (${stepSawStats.maxStep} vs ${staticStats.maxStep})`);
    maxObservedStepOverall = Math.max(maxObservedStepOverall, stepSawStats.maxStep, dcStepStats.maxStep);

    // Also measure rapid ramp duration sweep (0, 1, 8, 32, 128, 480 frames) on 20->18000 Hz jump at frame 4096.
    const rampSteps = {};
    for (const rampLen of [0, 1, 8, 32, 128, 480]) {
      const rPlan = packHmp2({
        frames,
        channels: [{ flags: m.cf, cutoff: 20, resonance: 1.0 }],
        automations: [{ frame: 4096, ramp: rampLen, value: 18000, target: 0, param: 2, curve: rampLen === 0 ? 2 : 1 }],
        planes: [saw],
      });
      const rOut = renderWasm(wasm, rPlan);
      assert.equal(rOut.rc, 0);
      assertBoundedFinite(`${m.name}_ramp_${rampLen}`, rOut.pcm);
      rampSteps[`ramp_${rampLen}`] = analyze(leftChannel(rOut.pcm), 4090, 4096 + Math.max(rampLen, 64)).maxStep;
    }
    if (m.name !== 'HP') {
      assert.ok(rampSteps.ramp_480 < rampSteps.ramp_0 * 0.3, `${m.name}: expected 480-frame ramp to reduce sawtooth step vs ramp=0 (${rampSteps.ramp_480} vs ${rampSteps.ramp_0})`);
    }

    // Smooth 1 kHz resonant sine control: isolates filter-induced step transients
    // from input waveform edges (unlike a naive sawtooth wrap discontinuity).
    const resStaticL = leftChannel(renderWasm(wasm, packHmp2({
      frames,
      channels: [{ flags: m.cf, cutoff: 1000, resonance: 1.0 }],
      planes: [sine1k],
    })).pcm);
    const resStatic = analyze(resStaticL, 4090, 4160);
    const resSlow = analyze(leftChannel(renderWasm(wasm, packHmp2({
      frames,
      channels: [{ flags: m.cf, cutoff: 1000, resonance: 1.0 }],
      automations: [{ frame: 4096, ramp: 4800, value: 18000, target: 0, param: 2, curve: 1 }],
      planes: [sine1k],
    })).pcm), 4090, 4160);
    const resStepCutUp = analyze(leftChannel(renderWasm(wasm, packHmp2({
      frames,
      channels: [{ flags: m.cf, cutoff: 1000, resonance: 1.0 }],
      automations: [{ frame: 4096, ramp: 0, value: 18000, target: 0, param: 2, curve: 2 }],
      planes: [sine1k],
    })).pcm), 4090, 4160);
    const resStepCutDnL = leftChannel(renderWasm(wasm, packHmp2({
      frames,
      channels: [{ flags: m.cf, cutoff: 1000, resonance: 1.0 }],
      automations: [{ frame: 4096, ramp: 0, value: 20, target: 0, param: 2, curve: 2 }],
      planes: [sine1k],
    })).pcm);
    const resStepCutDn = analyze(resStepCutDnL, 4090, 4160);
    const resStepQDnL = leftChannel(renderWasm(wasm, packHmp2({
      frames,
      channels: [{ flags: m.cf, cutoff: 1000, resonance: 1.0 }],
      automations: [{ frame: 4096, ramp: 0, value: 0.0, target: 0, param: 3, curve: 2 }],
      planes: [sine1k],
    })).pcm);
    const resStepQDn = analyze(resStepQDnL, 4090, 4160);
    const resStepBoth = analyze(leftChannel(renderWasm(wasm, packHmp2({
      frames,
      channels: [{ flags: m.cf, cutoff: 1000, resonance: 1.0 }],
      automations: [
        { frame: 4096, ramp: 0, value: 18000, target: 0, param: 2, curve: 2 },
        { frame: 4096, ramp: 0, value: 0.0, target: 0, param: 3, curve: 2 },
      ],
      planes: [sine1k],
    })).pcm), 4090, 4160);

    // Resonant sine ramp duration sweep (0, 32, 128, 480 frames) verifies monotonic smoothing without sawtooth wrap edge.
    const resRampSteps = {};
    for (const rampLen of [0, 32, 128, 480]) {
      const rl = leftChannel(renderWasm(wasm, packHmp2({
        frames,
        channels: [{ flags: m.cf, cutoff: 1000, resonance: 1.0 }],
        automations: [{ frame: 4096, ramp: rampLen, value: 18000, target: 0, param: 2, curve: rampLen === 0 ? 2 : 1 }],
        planes: [sine1k],
      })).pcm);
      resRampSteps[`ramp_${rampLen}`] = analyze(rl, 4090, 4096 + Math.max(rampLen, 64)).maxStep;
    }
    assert.ok(resRampSteps.ramp_0 > resRampSteps.ramp_128 && resRampSteps.ramp_128 > resRampSteps.ramp_480, `${m.name}: resonant sine ramp maxStep not monotonically decreasing: ${JSON.stringify(resRampSteps)}`);
    assert.ok(resRampSteps.ramp_480 < resStatic.maxStep * 2.0, `${m.name}: 480-frame sine ramp step too high (${resRampSteps.ramp_480} vs static ${resStatic.maxStep})`);

    assert.ok(resStepCutUp.maxStep > resStatic.maxStep * 3.0, `${m.name}: resonant sine cutoff step should exceed 3x static (${resStepCutUp.maxStep} vs ${resStatic.maxStep})`);
    assert.ok(resStepBoth.maxStep > resSlow.maxStep * 1.8, `${m.name}: resonant sine dual step should exceed 1.8x slow ramp (${resStepBoth.maxStep} vs ${resSlow.maxStep})`);
    assert.ok(maxDiff(resStepCutDnL, resStaticL, 4096, 4160).max > 0.05, `${m.name}: resStepCutDn had negligible effect after frame 4096`);
    assert.ok(maxDiff(resStepQDnL, resStaticL, 4096, 4160).max > 0.05, `${m.name}: resStepQDn had negligible effect after frame 4096`);
    if (m.name === 'BP') {
      assert.ok(resStepCutDn.maxStep < resStatic.maxStep * 0.5, `BP: expected downward cutoff step to attenuate sine step (${resStepCutDn.maxStep} vs ${resStatic.maxStep})`);
    } else if (m.name === 'HP') {
      assert.ok(resStepQDn.maxStep > resStatic.maxStep * 2.0, `HP: expected downward Q step to jump >2x static (${resStepQDn.maxStep} vs ${resStatic.maxStep})`);
    }

    summary[m.name] = {
      staticMaxStep: staticStats.maxStep,
      slowSweepMaxStep: slowStats.maxStep,
      dualRamp16MaxStep: dualStats.maxStep,
      dualRamp16NearCeil: dualStats.nearCeil,
      stepSawMaxStep: stepSawStats.maxStep,
      stepSawMaxStepAt: stepSawStats.maxStepAt,
      stepVsStaticRatio: round(stepSawStats.maxStep / Math.max(1e-6, staticStats.maxStep), 2),
      stepVsSlowRatio: round(stepSawStats.maxStep / Math.max(1e-6, slowStats.maxStep), 2),
      dcStaticMaxStep: dcStaticStats.maxStep,
      dcStepMaxStep: dcStepStats.maxStep,
      dcStepMaxStepAt: dcStepStats.maxStepAt,
      oracleRapidMaxErr: round(oracleDiff.max, 6),
      extremeTailRms: tailStats.rms,
      rampSweepMaxStep: rampSteps,
      resonantSineControl: {
        staticMaxStep: resStatic.maxStep,
        slowRamp4800MaxStep: resSlow.maxStep,
        rampSweepMaxStep: resRampSteps,
        stepCutUpMaxStep: resStepCutUp.maxStep,
        stepCutUpAt: resStepCutUp.maxStepAt,
        stepCutDnMaxStep: resStepCutDn.maxStep,
        stepCutDnAt: resStepCutDn.maxStepAt,
        stepQDnMaxStep: resStepQDn.maxStep,
        stepQDnAt: resStepQDn.maxStepAt,
        stepBothMaxStep: resStepBoth.maxStep,
        stepBothAt: resStepBoth.maxStepAt,
      },
    };
  }

  report.limitations.push('Rapid cutoff steps (ramp=0) at high resonance (res=1.0, Q=8.0) produce large single-sample discontinuities (up to full-scale flips bounded by soft_limit at 0.98) because SVF coefficients jump immediately without parameter smoothing.');
  return { maxObservedStepOverall: round(maxObservedStepOverall), modes: summary };
});

// 4. End-to-end daw.js -> ProjectIR -> hem pack --strict -> engine.wasm / hem render check.
check('end_to_end_hem_pack_and_render_parity', () => {
  if (!HEM_BIN) return { skipped: true, reason: 'HEM_BIN not set' };
  fs.accessSync(HEM_BIN, fs.constants.X_OK);
  const tmpBase = process.env.TMPDIR && fs.existsSync(process.env.TMPDIR) ? process.env.TMPDIR : os.tmpdir();
  const tmp = fs.mkdtempSync(path.join(tmpBase, 'iv21-'));
  const samplesDir = path.join(tmp, 'samples');
  fs.mkdirSync(samplesDir, { recursive: true });
  const env = {
    ...process.env,
    HEMIOLA_ROOT: ROOT,
    TMPDIR: tmp,
    HEMIOLA_SAMPLES: samplesDir,
    SB_DAEMON_SOCK: path.join(tmp, 'd.sock'),
  };

  try {
    const frames = 24000; // 0.5 s @ 48 kHz (1 bar @ 480 BPM)
    const saw = makeSaw(frames, 220, 0.25);
    writeMonoWav16(path.join(samplesDir, 'saw220.wav'), saw);

    const runScript = (label, src) => {
      const jsPath = path.join(tmp, `${label}.js`);
      const hmpPath = path.join(tmp, `${label}.hmp2`);
      const wavPath = path.join(tmp, `${label}.wav`);
      fs.writeFileSync(jsPath, src);
      execFileSync(HEM_BIN, ['pack', jsPath, '--strict', '-o', hmpPath], { env, stdio: ['ignore', 'pipe', 'pipe'] });
      execFileSync(HEM_BIN, ['render', jsPath, '--strict', '-o', wavPath, '--allow-silence', '--quiet'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
      return { hmp: fs.readFileSync(hmpPath), wavI16: readWavPcm16(wavPath) };
    };

    const makeScript = (modeOpt, autoJs = '') => `// @hemiola 2
const p = daw.project({ title: 'Issue21', tempo: 480, bars: 1, master: { gainDb: 0, ceilingDb: -0.18, bypassComp: true } });
p.channel('sig', ${JSON.stringify({
      pan: -1,
      gainDb: 0,
      ...modeOpt,
      sampler: { attack: 0, release: 0, zones: [{ file: 'saw220.wav', root: 69, low: 69, high: 69 }] },
    })});
p.pattern('pat', { bars: 1 }).notes('sig', [{ beat: 0, dur: 4, midi: 69, vel: 1 }]);
p.clip('pat', { bar: 0 });
${autoJs}`;

    // Neutral channel without filterMode/cutoff/resonance packs cf=0.
    const neutral = runScript('neutral', makeScript({}));
    assert.equal(neutral.hmp.readUInt16LE(32 + 2), 0, 'neutral channel must pack cf=0');
    const neutralWasm = renderWasm(wasm, neutral.hmp);
    assert.equal(neutralWasm.rc, 0);
    assertBoundedFinite('e2e_neutral', neutralWasm.pcm);

    const results = {};
    const outputs = {};
    for (const m of MODES) {
      const autoJs = `
p.automate('sig.cutoff', [
  { bar: 0.0, val: 120, curve: 'exp' },
  { bar: 0.125, val: 16000, curve: 'exp' },
  { bar: 0.25, val: 80, curve: 'step' },
  { bar: 0.375, val: 12000, curve: 'linear' },
  { bar: 0.75, val: 250, curve: 'linear' }
]);
p.automate('sig.resonance', [
  { bar: 0.0, val: 0.1, curve: 'linear' },
  { bar: 0.25, val: 0.95, curve: 'linear' },
  { bar: 0.5, val: 0.0, curve: 'step' },
  { bar: 0.75, val: 1.0, curve: 'linear' }
]);`;
      const { hmp, wavI16 } = runScript(m.name, makeScript({ filterMode: m.dawMode, cutoff: 800, resonance: 0.5 }, autoJs));
      const cf = hmp.readUInt16LE(32 + 2);
      const packedCutoff = hmp.readFloatLE(32 + 28);
      const packedRes = hmp.readFloatLE(32 + 32);
      const autoCount = hmp.readUInt32LE(28);
      assert.equal(cf, m.cf, `${m.name}: packed cf mismatch (${cf} != ${m.cf})`);
      assert.equal(packedCutoff, 800, `${m.name}: packed cutoff mismatch`);
      assert.equal(packedRes, 0.5, `${m.name}: packed resonance mismatch`);
      assert.ok(autoCount >= 8, `${m.name}: expected cutoff+resonance automation records, got ${autoCount}`);
      const autoOff = 32 + 64 + 64;
      const laneParams = new Set();
      for (let i = 0; i < autoCount; i++) laneParams.add(hmp.readUInt8(autoOff + i * 16 + 14));
      assert.ok(laneParams.has(2) && laneParams.has(3), `${m.name}: packed lanes missing cutoff(2) or resonance(3): ${[...laneParams]}`);

      const w = renderWasm(wasm, hmp);
      assert.equal(w.rc, 0);
      assertBoundedFinite(`e2e_${m.name}`, w.pcm);

      // Compare native hem render PCM16 vs WASM PCM16.
      assert.equal(w.pcm.length, wavI16.length);
      let maxLsb = 0;
      for (let i = 0; i < w.pcm.length; i++) {
        const wi = Math.round(clamp(w.pcm[i], -1, 1) * 32767);
        const diff = Math.abs(wi - wavI16[i]);
        if (diff > maxLsb) maxLsb = diff;
      }
      assert.ok(maxLsb <= 1, `${m.name}: native vs WASM PCM16 diff ${maxLsb} LSB > 1`);
      outputs[m.name] = leftChannel(w.pcm);
      results[m.name] = { cf, autoCount, nativeVsWasmMaxLsb: maxLsb, peak: analyze(outputs[m.name]).peak };
    }

    // Confirm all three modes and neutral produce distinct audio.
    const neutralL = leftChannel(neutralWasm.pcm);
    assert.ok(maxDiff(outputs.LP, outputs.BP).max > 0.1, 'LP and BP outputs must differ');
    assert.ok(maxDiff(outputs.LP, outputs.HP).max > 0.1, 'LP and HP outputs must differ');
    assert.ok(maxDiff(outputs.BP, outputs.HP).max > 0.1, 'BP and HP outputs must differ');
    for (const m of MODES) {
      assert.ok(maxDiff(outputs[m.name], neutralL).max > 0.1, `${m.name} must differ from neutral bypass`);
    }

    return { neutralCf: 0, modes: results };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

if (jsonOut) writeJsonAtomic(jsonOut, report);
const total = Object.keys(report.checks).length;
console.log(`${failed === 0 ? 'OK' : 'FAIL'} ${total - failed}/${total} checks passed using ${path.basename(WASM_PATH)}`);
if (failed > 0) process.exit(1);
