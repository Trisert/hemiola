// Bun-only experimental measurement harness for Issue #24:
// Incremental caching of independent nested bus subgraphs with shared sends and sidechain keys.
//
// Scope: experiment (tests/issue-24 only; no production Rust/Blood subgraph cache exists on this branch).
// Requires real Blood WASM exporting render_events + render_project + render_staged and a real HEM_BIN.
// Explicitly separates real shared/daw.js -> Rust `hem pack --strict` -> Blood WASM execution
// (including staged premaster capture/replay parity) from the JS-simulated 17-node DAG cache.

import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadEngine, renderSong } from "../../engine/host.mjs";
import { packHmp2, renderHmp2, validateHmp2 } from "../../lib/hmp2.mjs";

const ROOT = path.resolve(import.meta.dir, "../..");
const SR = 48000;
const FRAMES = Number(process.env.ISSUE24_FRAMES ?? "12000"); // 0.25 s synthetic fixture for JS sim
const HMP2_WASM = process.env.HMP2_WASM ?? path.join(ROOT, "engine/engine.wasm");
const HEM_BIN = process.env.HEM_BIN ?? "";

assert.ok(Number.isInteger(FRAMES) && FRAMES >= 1024 && FRAMES <= 96000, "ISSUE24_FRAMES out of range");

const tmpBase = process.env.TMPDIR || os.tmpdir();
const workDir = fs.mkdtempSync(path.join(tmpBase, "hem-i24-"));

// ---------- Helpers ----------
const clamp = (x, lo, hi) => (Number.isFinite(x) ? Math.max(lo, Math.min(hi, x)) : lo);
const tanh7 = (x) => {
  if (x >= 3.5) return 1;
  if (x <= -3.5) return -1;
  const x2 = x * x;
  return clamp((x * (945 + x2 * (105 + x2))) / (945 + x2 * (420 + x2 * 15)), -1, 1);
};
const hashObj = (o) => crypto.createHash("sha256").update(JSON.stringify(o)).digest("hex").slice(0, 16);
const hashBuf = (a, b) => {
  const h = crypto.createHash("sha256");
  h.update(Buffer.from(a.buffer, a.byteOffset, a.byteLength));
  if (b) h.update(Buffer.from(b.buffer, b.byteOffset, b.byteLength));
  return h.digest("hex").slice(0, 16);
};
const isAudible = (ch, hasSolo) => !ch.mute && (!hasSolo || Boolean(ch.solo));

function comparePcm(a, b) {
  assert.equal(a.length, b.length, `PCM length mismatch: ${a.length} vs ${b.length}`);
  let maxAbsDiff = 0, mismatched = 0, sq = 0;
  for (let i = 0; i < a.length; i++) {
    const d = Math.abs(a[i] - b[i]);
    if (d > 0) mismatched++;
    if (d > maxAbsDiff) maxAbsDiff = d;
    sq += d * d;
  }
  return { maxAbsDiff, mismatchedSamples: mismatched, rmsDiff: Math.sqrt(sq / Math.max(1, a.length)) };
}

function renderStagedHmp2(wasm, packed, { mode, premaster = null, stem = -1, sampleRate = SR }) {
  const b = Buffer.from(packed);
  assert.equal(validateHmp2(b), 0, "renderStagedHmp2 input must validate");
  assert.ok(mode === 0 || mode === 1 || mode === 2, `invalid render_staged mode ${mode}`);
  const frames = b.readUInt32LE(12);
  const channels = b.readUInt16LE(20);
  assert.ok(Number.isInteger(stem) && stem >= -1 && stem < channels, "stem out of range");
  const samples = frames * 2;
  const outLen = mode === 0 ? samples : samples * 2;
  if (mode === 2) {
    assert.ok(premaster instanceof Float32Array && premaster.length === samples, "mode=2 requires premaster Float32Array");
  }
  const memory = wasm.memory;
  const bp = wasm.blood_alloc(b.length, 16);
  const op = wasm.blood_alloc(outLen * 4, 16);
  assert.ok(bp && op, "WASM allocation failed");
  try {
    new Uint8Array(memory.buffer, bp, b.length).set(b);
    if (mode === 2) {
      new Float32Array(memory.buffer, op + samples * 4, samples).set(premaster);
    }
    const code = wasm.render_staged(bp, b.length, op, outLen, sampleRate, stem, mode);
    assert.equal(code, 0, `render_staged(mode=${mode}) returned ${code}`);
    const master = new Float32Array(memory.buffer, op, samples).slice();
    const captured = mode === 1 ? new Float32Array(memory.buffer, op + samples * 4, samples).slice() : null;
    assert.ok(master.every(Number.isFinite), "non-finite master PCM from render_staged");
    if (captured) assert.ok(captured.every(Number.isFinite), "non-finite premaster PCM from render_staged");
    return { master, premaster: captured };
  } finally {
    try { wasm.blood_free?.(op, outLen * 4); } catch {}
    try { wasm.blood_free?.(bp, b.length); } catch {}
  }
}

function packWithRustCli(label, scriptSrc) {
  const src = path.join(workDir, `${label}.js`);
  const out = path.join(workDir, `${label}.hmp2`);
  fs.writeFileSync(src, scriptSrc);
  const r = Bun.spawnSync([HEM_BIN, "pack", src, "--strict", "-o", out], {
    stdout: "pipe",
    stderr: "pipe",
    env: {
      ...process.env,
      TMPDIR: workDir,
      HEMIOLA_SAMPLES: workDir,
      SB_DAEMON_SOCK: path.join(workDir, "d.sock"),
    },
  });
  const stderr = new TextDecoder().decode(r.stderr).trim();
  assert.equal(r.exitCode, 0, `HEM_BIN pack --strict failed for ${label}: ${stderr}`);
  const bytes = fs.readFileSync(out);
  assert.equal(validateHmp2(bytes), 0, `Rust-packed ${label}.hmp2 failed validateHmp2`);
  return bytes;
}

function hmp2Metadata(buf) {
  const version = buf.readUInt16LE(4);
  const flags = buf.readUInt16LE(6);
  const frames = buf.readUInt32LE(12);
  const channels = buf.readUInt16LE(20);
  const buses = buf.readUInt16LE(22);
  const events = buf.readUInt32LE(24);
  let sidechainChannels = 0;
  let mutedChannels = 0;
  let soloedChannels = 0;
  for (let i = 0; i < channels; i++) {
    const cf = buf.readUInt16LE(32 + 64 * i + 2);
    if (cf & 1) mutedChannels++;
    if (cf & 2) soloedChannels++;
    if (cf & 64) sidechainChannels++;
  }
  return { bytes: buf.length, version, flags, frames, channels, buses, events, sidechainChannels, mutedChannels, soloedChannels };
}

// Build a real shared/daw.js (// @hemiola 2) nested-bus/sends/sidechain project for Rust packing + Blood WASM.
function buildDawScript(opts = {}) {
  const padCutoff = opts.padCutoff ?? 3200;
  const padPan = opts.padPan ?? -0.15;
  const delayTime = opts.delayTime ?? 0.04;
  const delayFeedback = opts.delayFeedback ?? 0.45;
  const masterGainDb = opts.masterGainDb ?? 0;
  const masterCeilingDb = opts.masterCeilingDb ?? -0.2;
  const bypassComp = Boolean(opts.bypassComp);
  const kickGainDb = opts.kickGainDb ?? 0;
  const kickVel = opts.kickVel ?? 0.95;
  const kickMute = Boolean(opts.kickMute);
  const bassSolo = Boolean(opts.bassSolo);
  const sfxSolo = Boolean(opts.sfxSolo);
  const padGainDb = opts.padGainDb ?? -3;
  const bassSidechain = opts.noSidechain ? "" : ",sidechain:{source:'kick',depth:0.85,release:0.05}";
  const masterComp = bypassComp ? "" : `,comp:{threshDb:${opts.compThreshDb ?? -12},ratio:${opts.compRatio ?? 2}}`;
  return `// @hemiola 2
const p=daw.project({title:'i24',tempo:240,bars:1,master:{gainDb:${masterGainDb},ceilingDb:${masterCeilingDb},bypassComp:${bypassComp}${masterComp}}})
p.send('hall',{type:'reverb',params:{decay:0.55}})
p.send('echo',{type:'delay',params:{time:${delayTime},feedback:${delayFeedback}}})
p.send('choir',{type:'chorus',params:{depth:0.6,mix:0.3}})
p.bus('music',{gainDb:-1,insert:{comp:{threshDb:-14,ratio:2}}})
p.bus('low',{bus:'music',gainDb:-1,insert:{cutoff:900,drive:0.25}})
p.bus('pads',{bus:'music',gainDb:-1.5,pan:${padPan},insert:{cutoff:${padCutoff},comp:{threshDb:-18,ratio:2.5}}})
p.bus('leads',{bus:'music',gainDb:-1.5,pan:0.2,insert:{drive:0.15}})
p.bus('drums',{gainDb:-0.5,insert:{comp:{threshDb:-16,ratio:3}}})
p.bus('sfx',{gainDb:-2})
p.channel('kick',{synth:'kick',bus:'drums',gainDb:${kickGainDb},mute:${kickMute}})
p.channel('snare',{preset:'snare',bus:'drums',gainDb:-3,pan:-0.05,sends:{hall:0.35,echo:0.25}})
p.channel('bass',{preset:'bass',bus:'low',gainDb:-1.5,solo:${bassSolo}${bassSidechain}})
p.channel('pad',{preset:'pad',bus:'pads',gainDb:${padGainDb},pan:-0.1,sends:{hall:0.45,choir:0.3}})
p.channel('lead',{preset:'lead',bus:'leads',gainDb:-5,pan:0.2,sends:{echo:0.35}})
p.channel('sfx',{preset:'pluck',bus:'sfx',gainDb:-8,pan:0.35,solo:${sfxSolo}})
p.pattern('main',{bars:1})
  .notes('kick',[{beat:0,dur:0.4,midi:36,vel:${kickVel}},{beat:2,dur:0.4,midi:36,vel:${kickVel}}])
  .notes('snare',[{beat:1,dur:0.3,midi:38,vel:0.75},{beat:3,dur:0.3,midi:38,vel:0.75}])
  .notes('bass',[{beat:0,dur:3.5,midi:33,vel:0.9}])
  .notes('pad',[{beat:0,dur:3.5,midi:57,vel:0.75}])
  .notes('lead',[{beat:0.5,dur:2.0,midi:69,vel:0.7}])
  .notes('sfx',[{beat:1.5,dur:0.8,midi:81,vel:0.6}])
p.clip('main',{bar:0})
`;
}

// ---------- JS-simulated DSP primitives (mirroring routes.blood / mix.blood concepts) ----------
function svfCoeffs(cutoffHz) {
  if (!(cutoffHz > 0)) return null;
  const fc = clamp(cutoffHz, 20, 18000);
  const g = Math.tan((Math.PI * fc) / SR);
  const k = Math.SQRT2;
  const a1 = 1 / (1 + g * (g + k));
  return { a1, a2: g * a1, a3: g * g * a1 };
}

function applySvfStereo(lBuf, rBuf, cutoffHz) {
  const c = svfCoeffs(cutoffHz);
  if (!c) return [lBuf, rBuf];
  const ol = new Float32Array(lBuf.length), or = new Float32Array(rBuf.length);
  let ic1l = 0, ic2l = 0, ic1r = 0, ic2r = 0;
  for (let i = 0; i < lBuf.length; i++) {
    const v3l = lBuf[i] - ic2l, v1l = c.a1 * ic1l + c.a2 * v3l, v2l = ic2l + c.a2 * ic1l + c.a3 * v3l;
    ic1l = clamp(2 * v1l - ic1l, -32, 32); ic2l = clamp(2 * v2l - ic2l, -32, 32); ol[i] = v2l;
    const v3r = rBuf[i] - ic2r, v1r = c.a1 * ic1r + c.a2 * v3r, v2r = ic2r + c.a2 * ic1r + c.a3 * v3r;
    ic1r = clamp(2 * v1r - ic1r, -32, 32); ic2r = clamp(2 * v2r - ic2r, -32, 32); or[i] = v2r;
  }
  return [ol, or];
}

function processBusNode(cfg, inL, inR) {
  let [l, r] = applySvfStereo(inL, inR, cfg.cutoff ?? 0);
  if (l === inL) { l = inL.slice(); r = inR.slice(); }
  const dr = clamp(cfg.drive ?? 0, 0, 1);
  if (dr > 0) {
    const pre = 1 + 3.5 * dr, inv = 1 / Math.max(1e-5, tanh7(pre));
    for (let i = 0; i < l.length; i++) {
      l[i] = l[i] + dr * (tanh7(l[i] * pre) * inv - l[i]);
      r[i] = r[i] + dr * (tanh7(r[i] * pre) * inv - r[i]);
    }
  }
  if (cfg.comp) {
    const thr = clamp(cfg.comp.threshDb ?? -12, -60, 0);
    const slope = 1 - 1 / clamp(cfg.comp.ratio ?? 3, 1, 20);
    let gr = 0;
    for (let i = 0; i < l.length; i++) {
      const db = Math.log2(Math.sqrt(0.5 * (l[i] * l[i] + r[i] * r[i]) + 1e-12)) * 6.02059991;
      const over = db - thr;
      const target = over <= -3 ? 0 : over >= 3 ? -over * slope : -slope * (over + 3) ** 2 / 12;
      gr = target + (target < gr ? 0.9979188 : 0.9998264) * (gr - target);
      const g = Math.pow(2, gr / 6.02059991);
      l[i] *= g; r[i] *= g;
    }
  }
  const gain = clamp(cfg.gain ?? 1, 0, 4), pan = clamp(cfg.pan ?? 0, -1, 1);
  const gl = gain * (pan > 0 ? 1 - pan : 1), gr = gain * (pan < 0 ? 1 + pan : 1);
  for (let i = 0; i < l.length; i++) { l[i] *= gl; r[i] *= gr; }
  return { l, r };
}

function processSendNode(kind, params, inL, inR) {
  const n = inL.length, ol = new Float32Array(n), or = new Float32Array(n);
  if (kind === "delay") {
    const [fl, fr] = applySvfStereo(inL, inR, params.cutoffHz ?? 0);
    const tap = Math.max(1, Math.min(n - 1, Math.round((params.timeMs ?? 40) * SR / 1000)));
    const fb = clamp(params.feedback ?? 0.42, 0, 0.82), ret = clamp(params.return ?? 0.4, 0, 1.5);
    const dl = new Float32Array(n), dr = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const tl = i >= tap ? dl[i - tap] : 0, tr = i >= tap ? dr[i - tap] : 0;
      dl[i] = (fl[i] + fr[i]) * 0.70710678 + tr * fb;
      dr[i] = tl * fb;
      ol[i] = tl * ret; or[i] = tr * ret;
    }
  } else if (kind === "reverb") {
    const d1 = 1117, d2 = 1361, g = clamp(params.decay ?? 0.55, 0.1, 0.9), ret = clamp(params.return ?? 0.35, 0, 1.5);
    const b1 = new Float32Array(n), b2 = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const y1 = i >= d1 ? b1[i - d1] : 0, y2 = i >= d2 ? b2[i - d2] : 0;
      b1[i] = inL[i] + y1 * g; b2[i] = inR[i] + y2 * g;
      ol[i] = (y1 + 0.3 * y2) * ret; or[i] = (y2 + 0.3 * y1) * ret;
    }
  } else {
    const tap = 672, depth = Math.round(120 * clamp(params.depth ?? 0.5, 0, 2)), ret = clamp(params.return ?? 0.3, 0, 1.5);
    for (let i = 0; i < n; i++) {
      const off = Math.round(tap + depth * Math.sin((2 * Math.PI * 0.8 * i) / SR));
      const idx = i - off;
      ol[i] = (idx >= 0 ? inL[idx] : 0) * ret;
      or[i] = (idx >= 0 ? inR[idx] : 0) * ret;
    }
  }
  return { l: ol, r: or };
}

function processMasterStage(cfg, inL, inR) {
  const n = inL.length, out = new Float32Array(n * 2);
  const mg = clamp(cfg.masterGain ?? 1, 0, 2), thr = clamp(cfg.compThresholdDb ?? -12, -30, 0);
  const slope = 1 - 1 / clamp(cfg.compRatio ?? 2, 1.2, 12), ceil = clamp(cfg.ceiling ?? 0.98, 0.5, 0.98);
  let x1l = 0, x1r = 0, hpl = 0, hpr = 0, gr = 0;
  for (let i = 0; i < n; i++) {
    let l = inL[i] * mg, r = inR[i] * mg;
    const scl = 0.985704 * (hpl + l - x1l), scr = 0.985704 * (hpr + r - x1r);
    x1l = l; x1r = r; hpl = scl; hpr = scr;
    if (!cfg.bypassComp) {
      const db = Math.log2(Math.sqrt(0.5 * (scl * scl + scr * scr) + 1e-12)) * 6.02059991;
      const over = db - thr;
      const target = over <= -3 ? 0 : over >= 3 ? -over * slope : -slope * (over + 3) ** 2 / 12;
      gr = target + (target < gr ? 0.9979188 : 0.9998264) * (gr - target);
      const g = Math.pow(2, gr / 6.02059991);
      l *= g; r *= g;
    }
    out[i * 2] = clamp(l / (1 + 0.35 * Math.abs(l)), -ceil, ceil);
    out[i * 2 + 1] = clamp(r / (1 + 0.35 * Math.abs(r)), -ceil, ceil);
  }
  return out;
}

// ---------- Synthetic graph fixture for JS-simulated subgraph DAG cache ----------
function baseGraph() {
  return {
    channels: [
      { id: "kick", preset: 10, timbre: 2, bus: "drums", freq: 55, gain: 0.9, eventGain: 0.85, pan: 0, mute: false, solo: false, sendReverb: 0, sendDelay: 0, sendChorus: 0, sidechain: null },
      { id: "snare", preset: 12, timbre: 3, bus: "drums", freq: 180, gain: 0.65, eventGain: 0.85, pan: -0.05, mute: false, solo: false, sendReverb: 0.35, sendDelay: 0.25, sendChorus: 0, sidechain: null },
      { id: "bass", preset: 6, timbre: 1, bus: "low", freq: 110, gain: 0.85, eventGain: 0.85, pan: 0, mute: false, solo: false, sendReverb: 0, sendDelay: 0, sendChorus: 0, sidechain: { source: "kick", depth: 0.85, releaseSec: 0.05 } },
      { id: "pad", preset: 2, timbre: 0, bus: "pads", freq: 220, gain: 0.65, eventGain: 0.85, pan: -0.1, mute: false, solo: false, sendReverb: 0.45, sendDelay: 0, sendChorus: 0.3, sidechain: null },
      { id: "lead", preset: 0, timbre: 0, bus: "leads", freq: 440, gain: 0.55, eventGain: 0.85, pan: 0.2, mute: false, solo: false, sendReverb: 0, sendDelay: 0.35, sendChorus: 0, sidechain: null },
      { id: "sfx", preset: 4, timbre: 3, bus: "sfx", freq: 880, gain: 0.4, eventGain: 0.85, pan: 0.35, mute: false, solo: false, sendReverb: 0, sendDelay: 0, sendChorus: 0, sidechain: null },
    ],
    // Child-before-parent topological order (matches rust/src/routing.rs).
    buses: [
      { id: "drums", parent: null, gain: 0.95, pan: 0, cutoff: 0, drive: 0.1, comp: { threshDb: -16, ratio: 3 } },
      { id: "low", parent: "music", gain: 0.9, pan: 0, cutoff: 900, drive: 0.25, comp: null },
      { id: "pads", parent: "music", gain: 0.85, pan: -0.15, cutoff: 3200, drive: 0, comp: { threshDb: -18, ratio: 2.5 } },
      { id: "leads", parent: "music", gain: 0.85, pan: 0.2, cutoff: 0, drive: 0.15, comp: null },
      { id: "music", parent: null, gain: 0.9, pan: 0, cutoff: 0, drive: 0, comp: { threshDb: -14, ratio: 2 } },
      { id: "sfx", parent: null, gain: 0.8, pan: 0, cutoff: 0, drive: 0, comp: null },
    ],
    sends: {
      reverb: { decay: 0.55, return: 0.4 },
      delay: { timeMs: 40, feedback: 0.45, cutoffHz: 4000, return: 0.45 },
      chorus: { depth: 0.6, return: 0.3 },
    },
    master: { masterGain: 1.0, compThresholdDb: -12, compRatio: 2, ceiling: 0.98, bypassComp: false },
  };
}

function packGraphHmp2(g) {
  const busIdx = new Map(g.buses.map((b, i) => [b.id, i]));
  const chIdx = new Map(g.channels.map((c, i) => [c.id, i]));
  const buf = Buffer.from(packHmp2({
    frames: FRAMES,
    flags: g.master.bypassComp ? 2 : 0,
    channels: g.channels.map((c) => ({
      preset: c.preset, flags: (c.mute ? 1 : 0) | (c.solo ? 2 : 0), gain: c.gain, pan: c.pan, bus: busIdx.get(c.bus),
      sendReverb: c.sendReverb, sendDelay: c.sendDelay, sendChorus: c.sendChorus,
    })),
    buses: g.buses.map((b) => ({
      bus: b.parent ? busIdx.get(b.parent) : null,
      gain: b.gain, pan: b.pan, cutoff: b.cutoff, drive: b.drive, comp: b.comp ?? undefined,
    })),
    fx: {
      reverbReturn: g.sends.reverb.return, delayTimeMs: g.sends.delay.timeMs,
      delayFeedback: g.sends.delay.feedback, delayReturn: g.sends.delay.return,
      delayCutoffHz: g.sends.delay.cutoffHz, chorusDepth: g.sends.chorus.depth,
      chorusReturn: g.sends.chorus.return, masterGain: g.master.masterGain,
      compThresholdDb: g.master.compThresholdDb, compRatio: g.master.compRatio,
      ceiling: g.master.ceiling,
    },
    events: g.channels.map((c, i) => ({
      startFrame: 0, lengthFrames: Math.round(FRAMES * 0.8), freqHz: c.freq,
      gain: c.eventGain ?? 0.85, channel: i, presetOverride: 0xffff, seed: 100 + i,
    })),
    automations: [],
  }));
  g.channels.forEach((c, i) => {
    if (!c.sidechain) return;
    const off = 32 + 64 * i;
    buf.writeUInt16LE(buf.readUInt16LE(off + 2) | 64, off + 2);
    buf.writeUInt16LE(chIdx.get(c.sidechain.source) + 1, off + 52);
    buf.writeUInt16LE(Math.round(c.sidechain.depth * 65535), off + 54);
    buf.writeFloatLE(Math.fround(1 - Math.exp(-1 / (c.sidechain.releaseSec * SR))), off + 56);
  });
  assert.equal(validateHmp2(buf), 0, "packed HMP2 v2 graph must validate");
  return buf;
}

// Simulated incremental subgraph DAG cache (JS only; NOT Blood internal caching).
function evalGraph(g, voices, cache, opts = { trackSidechain: true, trackSidechainFlags: true }) {
  const recomputed = [];
  const memo = (id, key, fn) => {
    const prev = cache?.get(id);
    if (prev && prev.key === key) return prev;
    const value = fn();
    const entry = { key, value, digest: hashBuf(value.l ?? value, value.r) };
    cache?.set(id, entry);
    recomputed.push(id);
    return entry;
  };
  const chById = new Map(g.channels.map((c) => [c.id, c]));
  const hasSolo = g.channels.some((c) => Boolean(c.solo));
  const rawCh = new Map();
  // Pass 1: channel dry/sidechain nodes (matches key_prev & mute/solo semantics in engine/hmp2.blood:277-283,357-358).
  for (const c of g.channels) {
    const v = voices.get(c.id);
    const sc = c.sidechain;
    const srcCh = sc ? chById.get(sc.source) : null;
    const audible = isAudible(c, hasSolo);
    const srcAudible = srcCh ? isAudible(srcCh, hasSolo) : false;
    const keyDigest = (opts.trackSidechain && sc)
      ? {
          pcm: hashBuf(voices.get(sc.source)),
          ...(opts.trackSidechainFlags
            ? { srcAudible, srcMute: Boolean(srcCh.mute), srcSolo: Boolean(srcCh.solo) }
            : {}),
        }
      : null;
    const key = hashObj({
      v: hashBuf(v), gain: c.gain, pan: c.pan,
      mute: Boolean(c.mute), solo: Boolean(c.solo), audible,
      sr: c.sendReverb, sd: c.sendDelay, sc: c.sendChorus,
      sidechain: sc,
      keyDigest,
    });
    const entry = memo(`ch:${c.id}`, key, () => {
      const n = v.length, l = new Float32Array(n), r = new Float32Array(n);
      if (!audible) return { l, r };
      const pNorm = (clamp(c.pan, -1, 1) + 1) * 0.125;
      const cl = Math.cos(pNorm * 2 * Math.PI), cr = Math.sin(pNorm * 2 * Math.PI);
      const kv = sc && srcAudible ? voices.get(sc.source) : null;
      const rel = sc ? 1 - Math.exp(-1 / (sc.releaseSec * SR)) : 0;
      let env = 0;
      for (let i = 0; i < n; i++) {
        let gain = clamp(c.gain, 0, 2);
        if (sc) {
          const prev = kv && i > 0 ? kv[i - 1] : 0;
          const level = clamp(Math.abs(prev) * 4, 0, 1);
          env += (level - env) * (level > env ? 0.005195 : rel);
          gain *= 1 - env * sc.depth;
        }
        l[i] = v[i] * gain * cl;
        r[i] = v[i] * gain * cr;
      }
      return { l, r };
    });
    rawCh.set(c.id, entry);
  }
  // Pass 2: nested bus nodes in child-before-parent topological order.
  const busOut = new Map();
  for (const b of g.buses) {
    const chDeps = g.channels.filter((c) => c.bus === b.id).map((c) => rawCh.get(c.id));
    const busDeps = g.buses.filter((k) => k.parent === b.id).map((k) => busOut.get(k.id));
    const key = hashObj({ cfg: b, ch: chDeps.map((d) => d.digest), sub: busDeps.map((d) => d.digest) });
    busOut.set(b.id, memo(`bus:${b.id}`, key, () => {
      const inL = new Float32Array(FRAMES), inR = new Float32Array(FRAMES);
      for (const d of [...chDeps, ...busDeps]) {
        for (let i = 0; i < FRAMES; i++) { inL[i] += d.value.l[i]; inR[i] += d.value.r[i]; }
      }
      return processBusNode(b, inL, inR);
    }));
  }
  // Pass 3: shared send nodes (tap post-fader, post-pan channel outputs).
  const sendOut = {};
  for (const [kind, field] of [["reverb", "sendReverb"], ["delay", "sendDelay"], ["chorus", "sendChorus"]]) {
    const fed = g.channels.filter((c) => c[field] > 0).map((c) => ({ amt: c[field], d: rawCh.get(c.id) }));
    const key = hashObj({ kind, p: g.sends[kind], fed: fed.map((x) => [x.amt, x.d.digest]) });
    sendOut[kind] = memo(`send:${kind}`, key, () => {
      const inL = new Float32Array(FRAMES), inR = new Float32Array(FRAMES);
      for (const { amt, d } of fed) {
        for (let i = 0; i < FRAMES; i++) { inL[i] += d.value.l[i] * amt; inR[i] += d.value.r[i] * amt; }
      }
      return processSendNode(kind, g.sends[kind], inL, inR);
    });
  }
  // Pass 4: master sum + master compressor/limiter stage.
  const rootBuses = g.buses.filter((b) => !b.parent).map((b) => busOut.get(b.id));
  const sumKey = hashObj({ roots: rootBuses.map((x) => x.digest), sends: Object.values(sendOut).map((x) => x.digest) });
  const sumNode = memo("master:sum", sumKey, () => {
    const l = new Float32Array(FRAMES), r = new Float32Array(FRAMES);
    for (const d of [...rootBuses, ...Object.values(sendOut)]) {
      for (let i = 0; i < FRAMES; i++) { l[i] += d.value.l[i]; r[i] += d.value.r[i]; }
    }
    return { l, r };
  });
  const stageNode = memo("master:stage", hashObj({ cfg: g.master, sum: sumNode.digest }), () =>
    processMasterStage(g.master, sumNode.value.l, sumNode.value.r)
  );
  return { pcm: stageNode.value, recomputed, totalNodes: 17, cacheHits: 17 - recomputed.length };
}

// ---------- Main ----------
try {
  // 0. Strict environment preconditions (never report ok:true when WASM or HEM_BIN is missing).
  assert.ok(fs.existsSync(HMP2_WASM), `HMP2_WASM path does not exist: ${HMP2_WASM}`);
  if (!HEM_BIN) throw new Error("HEM_BIN is required (unset)");
  if (!fs.existsSync(HEM_BIN)) throw new Error(`HEM_BIN path does not exist: ${HEM_BIN}`);

  const wasmExports = loadEngine(HMP2_WASM);
  for (const sym of ["memory", "blood_alloc", "render_events", "render_project", "render_staged"]) {
    assert.ok(wasmExports[sym] !== undefined, `${HMP2_WASM} missing required export: ${sym}`);
  }

  // 1. Real path: shared/daw.js -> Rust `hem pack --strict` -> Blood WASM (render_project + render_staged).
  const dawScenarios = [
    ["nested_bus_edit", { padCutoff: 1400, padPan: 0.25 }, false],
    ["shared_send_edit", { delayTime: 0.08, delayFeedback: 0.65 }, false],
    ["master_edit", { masterGainDb: -3, compThreshDb: -20, compRatio: 4, masterCeilingDb: -1 }, true],
    ["master_bypass_edit", { bypassComp: true, masterGainDb: -2 }, true],
    ["sidechain_key_edit", { kickVel: 0.25 }, false],
    ["sidechain_key_mute_edit", { kickMute: true }, false],
    ["sidechain_key_solo_edit", { bassSolo: true, sfxSolo: true }, false],
    ["channel_with_send_edit", { padGainDb: -12 }, false],
  ];

  const basePacked = packWithRustCli("base", buildDawScript());
  const baseMeta = hmp2Metadata(basePacked);
  assert.equal(baseMeta.version, 2, "Rust-packed base plan must be HMP2 v2");
  assert.ok(baseMeta.buses >= 6, `expected >= 6 nested buses, got ${baseMeta.buses}`);
  assert.ok(baseMeta.sidechainChannels >= 1, "expected sidechain extension bit 64 on bass channel");

  const baseCold = await renderHmp2(wasmExports, basePacked, { stem: -1 });
  const baseStaged = renderStagedHmp2(wasmExports, basePacked, { mode: 1, stem: -1 });
  const baseCaptureParity = comparePcm(baseStaged.master, baseCold);
  assert.equal(baseCaptureParity.mismatchedSamples, 0, "base render_staged(mode=1) master must match render_project");
  const baseReplay = renderStagedHmp2(wasmExports, basePacked, { mode: 2, premaster: baseStaged.premaster, stem: -1 });
  const baseReplayParity = comparePcm(baseReplay.master, baseCold);
  assert.equal(baseReplayParity.mismatchedSamples, 0, "base render_staged(mode=2) replay must match render_project");

  // Full-mix sidechain controls (stem renders skip non-stem channels in engine/hmp2.blood, omitting sidechain keys).
  const noScBase = await renderHmp2(wasmExports, packWithRustCli("no_sc_base", buildDawScript({ noSidechain: true })), { stem: -1 });
  const baseSidechainDelta = comparePcm(baseCold, noScBase);
  assert.ok(baseSidechainDelta.maxAbsDiff > 1e-4, "Blood WASM sidechain ducking had no effect in base full mix");
  const noScKickMuted = await renderHmp2(wasmExports, packWithRustCli("no_sc_kick_muted", buildDawScript({ noSidechain: true, kickMute: true })), { stem: -1 });
  const noScSolo = await renderHmp2(wasmExports, packWithRustCli("no_sc_solo", buildDawScript({ noSidechain: true, bassSolo: true, sfxSolo: true })), { stem: -1 });

  const realBloodResults = {};
  for (const [name, opts, masterOnly] of dawScenarios) {
    const packed = packWithRustCli(name, buildDawScript(opts));
    const meta = hmp2Metadata(packed);
    const cold = await renderHmp2(wasmExports, packed, { stem: -1 });
    const deltaVsBase = comparePcm(cold, baseCold);
    assert.ok(deltaVsBase.maxAbsDiff > 1e-4, `Real Blood WASM ${name} produced no audible change`);

    const stagedCapture = renderStagedHmp2(wasmExports, packed, { mode: 1, stem: -1 });
    const captureParity = comparePcm(stagedCapture.master, cold);
    assert.equal(captureParity.mismatchedSamples, 0, `${name} render_staged(mode=1) master != render_project`);

    const entry = {
      hmp2: meta,
      deltaVsBaseMax: +deltaVsBase.maxAbsDiff.toFixed(6),
      deltaVsBaseRms: +deltaVsBase.rmsDiff.toFixed(6),
      stagedCaptureParityVsCold: captureParity,
    };

    if (masterOnly) {
      // Master-only edit MUST achieve bit-exact cold parity when replaying basePremaster!
      const replayed = renderStagedHmp2(wasmExports, packed, { mode: 2, premaster: baseStaged.premaster, stem: -1 });
      const replayParity = comparePcm(replayed.master, cold);
      assert.equal(replayParity.mismatchedSamples, 0, `${name} staged replay (mode=2) failed cold parity`);
      entry.stagedReplayParityVsCold = replayParity;
      entry.premasterReused = true;
    } else {
      // Non-master edit: feeding stale basePremaster into mode=2 MUST diverge from cold!
      const staleReplay = renderStagedHmp2(wasmExports, packed, { mode: 2, premaster: baseStaged.premaster, stem: -1 });
      const staleErr = comparePcm(staleReplay.master, cold);
      assert.ok(staleErr.mismatchedSamples > 0 && staleErr.maxAbsDiff > 1e-4, `${name} stale premaster replay unexpectedly matched cold`);
      entry.staleReplayNegativeControl = {
        mismatchedSamples: staleErr.mismatchedSamples,
        maxAbsDiff: +staleErr.maxAbsDiff.toFixed(6),
      };
      entry.premasterReused = false;
    }

    if (name === "sidechain_key_mute_edit") {
      // Muting kick must stop ducking in Blood WASM: full mix must equal no-sidechain mix with kick muted.
      const eq = comparePcm(cold, noScKickMuted);
      assert.equal(eq.mismatchedSamples, 0, "kick mute did not fully stop sidechain ducking in Blood WASM");
      entry.matchesNoSidechainControl = eq;
    }
    if (name === "sidechain_key_solo_edit") {
      // Soloing bass+sfx silences kick via solo: full mix must equal no-sidechain mix with bass+sfx soloed.
      const eq = comparePcm(cold, noScSolo);
      assert.equal(eq.mismatchedSamples, 0, "solo excluding kick did not fully stop sidechain ducking in Blood WASM");
      entry.matchesNoSidechainControl = eq;
    }

    realBloodResults[name] = entry;
  }

  // 2. Simulated JS 17-node DAG cache fed by real Blood render_events mono voices.
  const base = baseGraph();
  const synthVoices = (g) => {
    const m = new Map();
    for (const c of g.channels) {
      m.set(c.id, renderSong({
        durationSec: FRAMES / SR,
        events: [{
          start: 0,
          dur: (FRAMES * 0.8) / SR,
          freq: c.freq,
          gain: c.eventGain ?? 0.85,
          timbre: c.timbre,
          release: 0.08,
        }],
      }, wasmExports, SR));
    }
    return m;
  };
  const voices = synthVoices(base);
  const mutate = (fn) => { const g = structuredClone(base); fn(g); return g; };

  const scEditGraph = mutate((g) => { g.channels.find((c) => c.id === "kick").eventGain = 0.35; });
  const scEditVoices = synthVoices(scEditGraph);
  const scMuteGraph = mutate((g) => { g.channels.find((c) => c.id === "kick").mute = true; });
  const scSoloGraph = mutate((g) => { g.channels.find((c) => c.id === "bass").solo = true; g.channels.find((c) => c.id === "sfx").solo = true; });

  const simScenarios = [
    ["nested_bus_edit", mutate((g) => { const p = g.buses.find((b) => b.id === "pads"); p.cutoff = 1400; p.pan = 0.25; }), voices, 4],
    ["shared_send_edit", mutate((g) => { g.sends.delay.cutoffHz = 1200; g.sends.delay.return = 0.65; }), voices, 3],
    ["master_edit", mutate((g) => { g.master.masterGain = 0.72; g.master.compThresholdDb = -20; }), voices, 1],
    ["sidechain_key_edit", scEditGraph, scEditVoices, 7],
    ["sidechain_key_mute_edit", scMuteGraph, voices, 7],
    ["sidechain_key_solo_edit", scSoloGraph, voices, 16],
    ["channel_with_send_edit", mutate((g) => { g.channels.find((c) => c.id === "pad").gain = 0.35; }), voices, 7],
  ];

  const coldBase = evalGraph(base, voices, null);
  assert.equal(coldBase.recomputed.length, 17);
  assert.ok(coldBase.pcm.every(Number.isFinite));

  const simResults = [];
  for (const [name, g, vMap, expectedRecomputed] of simScenarios) {
    const warmCache = new Map();
    evalGraph(base, voices, warmCache);
    const warm = evalGraph(g, vMap, warmCache);
    const cold = evalGraph(g, vMap, null);
    const parity = comparePcm(warm.pcm, cold.pcm);
    const delta = comparePcm(cold.pcm, coldBase.pcm);
    const noop = evalGraph(g, vMap, warmCache);
    assert.equal(warm.recomputed.length, expectedRecomputed, `sim ${name} recomputed=${warm.recomputed}`);
    assert.equal(parity.mismatchedSamples, 0, `sim ${name} warm vs cold mismatch`);
    assert.ok(delta.maxAbsDiff > 1e-4, `sim ${name} produced no audible change`);
    assert.equal(noop.recomputed.length, 0, `sim ${name} warm noop should hit all 17 nodes`);
    simResults.push({
      name,
      recomputed: warm.recomputed.length,
      cacheHits: warm.cacheHits,
      nodes: warm.recomputed,
      parityVsCold: parity,
      deltaVsBaseMax: +delta.maxAbsDiff.toFixed(6),
    });
  }

  // Negative controls for the JS-simulated DAG cache:
  // (a) Omitting sidechain PCM dependency leaves stale bass ducking on key eventGain edit.
  const naivePcmCache = new Map();
  evalGraph(base, voices, naivePcmCache, { trackSidechain: false, trackSidechainFlags: false });
  const naivePcmWarm = evalGraph(scEditGraph, scEditVoices, naivePcmCache, { trackSidechain: false, trackSidechainFlags: false });
  const naivePcmCold = evalGraph(scEditGraph, scEditVoices, null, { trackSidechain: true, trackSidechainFlags: true });
  const naivePcmErr = comparePcm(naivePcmWarm.pcm, naivePcmCold.pcm);
  assert.ok(naivePcmErr.mismatchedSamples > 0 && naivePcmErr.maxAbsDiff > 1e-4, "naive PCM graph must fail parity on sidechain key edit");

  // (b) Omitting source mute/solo flags from keyDigest leaves stale ducking on kick mute AND key solo change.
  const naiveMuteCache = new Map();
  evalGraph(base, voices, naiveMuteCache, { trackSidechain: true, trackSidechainFlags: false });
  const naiveMuteWarm = evalGraph(scMuteGraph, voices, naiveMuteCache, { trackSidechain: true, trackSidechainFlags: false });
  const naiveMuteCold = evalGraph(scMuteGraph, voices, null, { trackSidechain: true, trackSidechainFlags: true });
  const naiveMuteErr = comparePcm(naiveMuteWarm.pcm, naiveMuteCold.pcm);
  assert.ok(naiveMuteErr.mismatchedSamples > 0 && naiveMuteErr.maxAbsDiff > 1e-4, "naive mute graph must fail parity on sidechain key mute");

  const scSoloKeyOnGraph = mutate((g) => {
    g.channels.find((c) => c.id === "bass").solo = true;
    g.channels.find((c) => c.id === "sfx").solo = true;
    g.channels.find((c) => c.id === "kick").solo = true;
  });
  const naiveSoloCache = new Map();
  evalGraph(scSoloGraph, voices, naiveSoloCache, { trackSidechain: true, trackSidechainFlags: false });
  const naiveSoloWarm = evalGraph(scSoloKeyOnGraph, voices, naiveSoloCache, { trackSidechain: true, trackSidechainFlags: false });
  const naiveSoloCold = evalGraph(scSoloKeyOnGraph, voices, null, { trackSidechain: true, trackSidechainFlags: true });
  const naiveSoloErr = comparePcm(naiveSoloWarm.pcm, naiveSoloCold.pcm);
  assert.ok(naiveSoloErr.mismatchedSamples > 0 && naiveSoloErr.maxAbsDiff > 1e-4, "naive solo graph must fail parity on sidechain key solo toggle");

  // Validate reference JS HMP2 packer as a secondary format check (kept separate from Rust-packed Blood path).
  const refJsPlan = packGraphHmp2(base);

  console.log(JSON.stringify({
    ok: true,
    scope: "experiment",
    base: "8d1ce19",
    sampleRate: SR,
    simFrames: FRAMES,
    wasmPath: HMP2_WASM,
    hemBin: HEM_BIN,
    boundaries: {
      realRustPackAndBloodWasm: "shared/daw.js -> HEM_BIN pack --strict -> HMP2 v2 -> Blood WASM render_project & render_staged (mode 1 capture, mode 2 replay)",
      simulatedDagCache: "JS-only 17-node per-bus/send/sidechain DAG cache simulation fed by real Blood render_events mono voices; NOT a production Rust/Blood subgraph cache and NOT full-mix Blood-vs-JS DSP parity",
      notImplementedInProduction: "per-bus/per-send incremental subgraph cache hooks do not exist in Rust/Blood on this branch",
    },
    realBloodPath: {
      baseHmp2: baseMeta,
      baseCaptureParityVsCold: baseCaptureParity,
      baseReplayParityVsCold: baseReplayParity,
      baseSidechainActiveDeltaMax: +baseSidechainDelta.maxAbsDiff.toFixed(6),
      scenarios: realBloodResults,
    },
    simulatedDagCache: {
      refJsHmp2Bytes: refJsPlan.length,
      scenarios: simResults,
      negativeControls: {
        omitSidechainKeyPcm: { staleSamples: naivePcmErr.mismatchedSamples, maxAbsDiff: +naivePcmErr.maxAbsDiff.toFixed(6) },
        omitSidechainKeyMute: { staleSamples: naiveMuteErr.mismatchedSamples, maxAbsDiff: +naiveMuteErr.maxAbsDiff.toFixed(6) },
        omitSidechainKeySolo: { staleSamples: naiveSoloErr.mismatchedSamples, maxAbsDiff: +naiveSoloErr.maxAbsDiff.toFixed(6) },
      },
    },
  }, null, 2));
} finally {
  fs.rmSync(workDir, { recursive: true, force: true });
}
