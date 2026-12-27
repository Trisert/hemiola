// Bun-only measurement harness for Issue #24:
// Incremental caching of independent nested bus subgraphs with shared sends and sidechain keys.
// Labels real Blood WASM execution vs simulated subgraph DAG cache boundaries explicitly.

import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadEngine, renderSong } from "../../engine/host.mjs";
import { packHmp2, renderHmp2, validateHmp2 } from "../../lib/hmp2.mjs";

const ROOT = path.resolve(import.meta.dir, "../..");
const SR = 48000;
const FRAMES = Number(process.env.ISSUE24_FRAMES ?? "12000"); // 0.25 s synthetic fixture
const HMP2_WASM = process.env.HMP2_WASM ?? path.join(ROOT, "engine/engine.wasm");
const HEM_BIN = process.env.HEM_BIN ?? "";

assert.ok(Number.isInteger(FRAMES) && FRAMES >= 1024 && FRAMES <= 96000, "ISSUE24_FRAMES out of range");

const tmpBase = process.env.TMPDIR || os.tmpdir();
const workDir = fs.mkdtempSync(path.join(tmpBase, "hem-i24-"));

// ---------- DSP primitives mirroring engine/routes.blood & engine/mix.blood ----------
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

// ---------- Synthetic nested-bus project with shared sends & sidechain key ----------
function baseGraph() {
  return {
    channels: [
      { id: "kick", preset: 10, timbre: 2, bus: "drums", freq: 55, gain: 0.9, pan: 0, sendReverb: 0, sendDelay: 0, sendChorus: 0, sidechain: null },
      { id: "snare", preset: 12, timbre: 3, bus: "drums", freq: 180, gain: 0.65, pan: -0.05, sendReverb: 0.35, sendDelay: 0.25, sendChorus: 0, sidechain: null },
      { id: "bass", preset: 6, timbre: 1, bus: "low", freq: 110, gain: 0.85, pan: 0, sendReverb: 0, sendDelay: 0, sendChorus: 0, sidechain: { source: "kick", depth: 0.85, releaseSec: 0.05 } },
      { id: "pad", preset: 2, timbre: 0, bus: "pads", freq: 220, gain: 0.65, pan: -0.1, sendReverb: 0.45, sendDelay: 0, sendChorus: 0.3, sidechain: null },
      { id: "lead", preset: 0, timbre: 0, bus: "leads", freq: 440, gain: 0.55, pan: 0.2, sendReverb: 0, sendDelay: 0.35, sendChorus: 0, sidechain: null },
      { id: "sfx", preset: 4, timbre: 3, bus: "sfx", freq: 880, gain: 0.4, pan: 0.35, sendReverb: 0, sendDelay: 0, sendChorus: 0, sidechain: null },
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
    flags: 0,
    channels: g.channels.map((c) => ({
      preset: c.preset, flags: 0, gain: c.gain, pan: c.pan, bus: busIdx.get(c.bus),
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
  // Patch HMP2 sidechain extension (flags bit 64, +52 1-based key, +54 Q16 depth, +56 release coeff).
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

// ---------- Simulated incremental subgraph DAG cache ----------
function evalGraph(g, voices, cache, opts = { trackSidechain: true }) {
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
  const rawCh = new Map();
  // Pass 1: channel dry/sidechain nodes (matches key_prev ordering in engine/hmp2.blood).
  for (const c of g.channels) {
    const v = voices.get(c.id);
    const sc = c.sidechain;
    const key = hashObj({
      v: hashBuf(v), gain: c.gain, pan: c.pan,
      sr: c.sendReverb, sd: c.sendDelay, sc: c.sendChorus,
      sidechain: sc,
      keyDigest: opts.trackSidechain && sc ? hashBuf(voices.get(sc.source)) : null,
    });
    const entry = memo(`ch:${c.id}`, key, () => {
      const n = v.length, l = new Float32Array(n), r = new Float32Array(n);
      const pNorm = (clamp(c.pan, -1, 1) + 1) * 0.125;
      const cl = Math.cos(pNorm * 2 * Math.PI), cr = Math.sin(pNorm * 2 * Math.PI);
      const kv = sc ? voices.get(sc.source) : null;
      const rel = sc ? 1 - Math.exp(-1 / (sc.releaseSec * SR)) : 0;
      let env = 0;
      for (let i = 0; i < n; i++) {
        let gain = clamp(c.gain, 0, 2);
        if (sc) {
          const prev = i > 0 ? kv[i - 1] : 0;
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
  // Pass 3: shared send nodes (tap post-fader, post-pan channel outputs, matching engine/mix.blood).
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

function comparePcm(a, b) {
  let maxAbsDiff = 0, mismatched = 0, sq = 0;
  for (let i = 0; i < a.length; i++) {
    const d = Math.abs(a[i] - b[i]);
    if (d > 0) mismatched++;
    if (d > maxAbsDiff) maxAbsDiff = d;
    sq += d * d;
  }
  return { maxAbsDiff, mismatchedSamples: mismatched, rmsDiff: Math.sqrt(sq / a.length) };
}

// ---------- Main ----------
try {
  // 1. Load real Blood WASM (detect HMP2 render_project vs mono render_events ABI).
  const wasmExports = loadEngine(HMP2_WASM);
  const hasRenderProject = typeof wasmExports.render_project === "function";
  const hasRenderStaged = typeof wasmExports.render_staged === "function";
  const voices = new Map();
  const base = baseGraph();
  for (const c of base.channels) {
    voices.set(c.id, renderSong({
      durationSec: FRAMES / SR,
      events: [{ start: 0, dur: (FRAMES * 0.8) / SR, freq: c.freq, gain: 0.85, timbre: c.timbre, release: 0.08 }],
    }, wasmExports, SR));
  }

  // 2. Cold baseline & mutation scenarios on simulated subgraph DAG cache fed by real Blood audio.
  const mutate = (fn) => { const g = structuredClone(base); fn(g); return g; };
  const scKick = base.channels.find((c) => c.id === "kick");
  const scVoices = new Map(voices);
  scVoices.set("kick", renderSong({
    durationSec: FRAMES / SR,
    events: [{ start: 0, dur: (FRAMES * 0.8) / SR, freq: scKick.freq, gain: 0.35, timbre: scKick.timbre, release: 0.08 }],
  }, wasmExports, SR));
  const scenarios = [
    ["nested_bus_edit", mutate((g) => { const p = g.buses.find((b) => b.id === "pads"); p.cutoff = 1400; p.pan = 0.25; }), voices, 4],
    ["shared_send_edit", mutate((g) => { g.sends.delay.cutoffHz = 1200; g.sends.delay.return = 0.65; }), voices, 3],
    ["master_edit", mutate((g) => { g.master.masterGain = 0.72; g.master.compThresholdDb = -20; }), voices, 1],
    ["sidechain_key_edit", mutate((g) => { g.channels.find((c) => c.id === "kick").eventGain = 0.35; }), scVoices, 7],
    ["channel_with_send_edit", mutate((g) => { g.channels.find((c) => c.id === "pad").gain = 0.35; }), voices, 7],
  ];

  const coldBase = evalGraph(base, voices, null);
  assert.equal(coldBase.recomputed.length, 17);
  assert.ok(coldBase.pcm.every(Number.isFinite));

  const results = [];
  for (const [name, g, vMap, expectedRecomputed] of scenarios) {
    const warmCache = new Map();
    evalGraph(base, voices, warmCache); // Prime cache from baseline.
    const warm = evalGraph(g, vMap, warmCache);
    const cold = evalGraph(g, vMap, null);
    const parity = comparePcm(warm.pcm, cold.pcm);
    const delta = comparePcm(cold.pcm, coldBase.pcm);
    const noop = evalGraph(g, vMap, warmCache);
    assert.equal(warm.recomputed.length, expectedRecomputed, `${name} recomputed=${warm.recomputed}`);
    assert.equal(parity.mismatchedSamples, 0, `${name} warm vs cold mismatch`);
    assert.ok(delta.maxAbsDiff > 1e-4, `${name} produced no audible change`);
    assert.equal(noop.recomputed.length, 0, `${name} warm noop should hit all 17 nodes`);
    results.push({ name, recomputed: warm.recomputed.length, cacheHits: warm.cacheHits, nodes: warm.recomputed, parityVsCold: parity, deltaVsBaseMax: +delta.maxAbsDiff.toFixed(6) });
  }

  // Negative control: dropping sidechain dependency edge produces stale PCM.
  const [, scMut, scMutVoices] = scenarios.find(([n]) => n === "sidechain_key_edit");
  const naiveCache = new Map();
  evalGraph(base, voices, naiveCache, { trackSidechain: false });
  const naiveWarm = evalGraph(scMut, scMutVoices, naiveCache, { trackSidechain: false });
  const naiveCold = evalGraph(scMut, scMutVoices, null, { trackSidechain: true });
  const naiveErr = comparePcm(naiveWarm.pcm, naiveCold.pcm);
  assert.ok(naiveErr.mismatchedSamples > 0 && naiveErr.maxAbsDiff > 1e-4, "naive graph must fail parity on sidechain key edit");

  // 3. Real Blood HMP2 WASM comparison (when HMP2_WASM exports render_project).
  const basePlan = packGraphHmp2(base);
  const bloodHmp2 = hasRenderProject ? { status: "executed", hasRenderStaged, scenarios: {} } : { status: "unavailable", reason: `${path.basename(HMP2_WASM)} exports render_events only (no render_project)` };
  if (hasRenderProject) {
    const bloodBase = await renderHmp2(wasmExports, basePlan, { stem: -1 });
    assert.ok(bloodBase.every(Number.isFinite));
    for (const [name, g] of scenarios) {
      const mutPcm = await renderHmp2(wasmExports, packGraphHmp2(g), { stem: -1 });
      const d = comparePcm(mutPcm, bloodBase);
      assert.ok(d.maxAbsDiff > 1e-5, `Blood WASM ${name} produced no PCM change`);
      bloodHmp2.scenarios[name] = { frames: FRAMES, maxAbsDiffVsBase: +d.maxAbsDiff.toFixed(6), rmsDiffVsBase: +d.rmsDiff.toFixed(6) };
    }
  }

  // 4. Optional native HEM_BIN check (isolated temp dir, no daemon started).
  let nativeCli = { status: "skipped", reason: "HEM_BIN not set" };
  if (HEM_BIN && fs.existsSync(HEM_BIN)) {
    const src = path.join(workDir, "probe.js"), out = path.join(workDir, "probe.hmp2");
    fs.writeFileSync(src, `// @hemiola 2\nconst p=daw.project({title:'i24',tempo:120,bars:1})\np.bus('music')\np.bus('pads',{bus:'music',insert:{cutoff:3200}})\np.channel('pad',{preset:'pad',bus:'pads'})\np.pattern('t',{bars:1}).notes('pad',[{beat:0,dur:1,note:'c4',vel:0.8}])\np.clip('t',{bar:0})\n`);
    const r = Bun.spawnSync([HEM_BIN, "pack", src, "--strict", "-o", out], {
      stdout: "pipe", stderr: "pipe",
      env: { ...process.env, TMPDIR: workDir, HEMIOLA_SAMPLES: workDir, SB_DAEMON_SOCK: path.join(workDir, "d.sock") },
    });
    assert.equal(r.exitCode, 0, new TextDecoder().decode(r.stderr));
    assert.equal(validateHmp2(fs.readFileSync(out)), 0);
    nativeCli = { status: "executed", packedBytes: fs.statSync(out).size, validHmp2: true };
  }

  console.log(JSON.stringify({
    ok: true,
    base: "8d1ce19",
    frames: FRAMES,
    sampleRate: SR,
    boundaries: {
      realBloodWasm: hasRenderProject ? "render_events + render_project" : "render_events (mono v1 voice synthesis)",
      simulated: "nested bus subgraph DAG cache, HMP2 bus/send/sidechain/master DSP in JS",
      hmp2Validation: "lib/hmp2.mjs packHmp2 + validateHmp2 (v2 routing + sidechain bit 64)",
    },
    hmp2PlanBytes: basePlan.length,
    bloodHmp2,
    nativeCli,
    subgraphScenarios: results,
    sidechainNegativeControl: { recomputed: naiveWarm.recomputed.length, staleSamples: naiveErr.mismatchedSamples, maxAbsDiff: +naiveErr.maxAbsDiff.toFixed(6) },
  }, null, 2));
} finally {
  fs.rmSync(workDir, { recursive: true, force: true });
}
