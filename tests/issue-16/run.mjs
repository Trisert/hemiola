#!/usr/bin/env bun
// Issue #16 regression runner: dense (flag 4) vs paged (flag 8) HMP2 sample
// planes rendered through the production engine.wasm. Mirrors and extends
// rust/src/render_plan.rs:1424 with mixer block boundaries (128 frames),
// 4096-frame page edges, zero pages, shared pages (same-channel and
// cross-channel), partial tails, both stereo channels, and invalid inputs.
import assert from 'node:assert/strict';
import { validateHmp2 } from '../../lib/hmp2.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SR = 48000;
const BLOCK = 128;
const PAGE = 4096;
const PAGE_BYTES = PAGE * 4;
const CEILING = 0.98;
const FLAG_FADE = 1;
const FLAG_BYPASS_COMP = 2;
const FLAG_DENSE = 4;
const FLAG_PAGED = 8;

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..');
const wasmPath = path.resolve(process.env.HMP2_WASM || path.join(repoRoot, 'engine', 'engine.wasm'));

function loadWasm(file) {
  const bytes = fs.readFileSync(file);
  const mod = new WebAssembly.Module(bytes);
  const imports = WebAssembly.Module.imports(mod);
  assert.equal(imports.length, 0, `unexpected WASM imports: ${imports.map((i) => i.name).join(', ')}`);
  const inst = new WebAssembly.Instance(mod, {});
  inst.exports.__wasm_call_ctors?.();
  for (const name of ['memory', 'blood_alloc', 'blood_free', 'render_project']) {
    assert.ok(inst.exports[name], `missing WASM export: ${name}`);
  }
  return inst.exports;
}

function render(wasm, plan, frames, stem = -1) {
  const outFloats = frames * 2;
  const outBytes = outFloats * 4;
  const planPtr = wasm.blood_alloc(plan.length, 16);
  assert.ok(planPtr !== 0, 'blood_alloc failed for HMP2 plan');
  const outPtr = wasm.blood_alloc(outBytes, 16);
  assert.ok(outPtr !== 0, 'blood_alloc failed for PCM buffer');
  try {
    new Uint8Array(wasm.memory.buffer, planPtr, plan.length).set(plan);
    const code = wasm.render_project(planPtr, plan.length, outPtr, outFloats, SR, stem);
    const pcm = code === 0 ? new Float32Array(wasm.memory.buffer, outPtr, outFloats).slice() : null;
    assert.equal(validateHmp2(plan), code, 'reference validator vs Blood');
    return { code, pcm };
  } finally {
    try { wasm.blood_free(outPtr, outBytes); } catch {}
    try { wasm.blood_free(planPtr, plan.length); } catch {}
  }
}

function align8(n) {
  return (n + 7) & ~7;
}

// Build a synthetic HMP2 v1 header + dry channel rows + dry FX row.
// Reverb/delay/chorus returns and sends are zero so non-impulse frames must be
// exact silence and impulses match the memoryless pan + soft-limiter formula.
function buildBasePlan(frames, channels, flags) {
  const headerBytes = 32;
  const chBytes = channels.length * 64;
  const fxBytes = 64;
  const tableOffset = headerBytes + chBytes + fxBytes;
  const buf = Buffer.alloc(tableOffset);
  buf.write('HMP2', 0, 'ascii');
  buf.writeUInt16LE(1, 4);
  buf.writeUInt16LE(flags, 6);
  buf.writeUInt32LE(tableOffset, 8);
  buf.writeUInt32LE(frames, 12);
  buf.writeUInt32LE(SR, 16);
  buf.writeUInt16LE(channels.length, 20);
  buf.writeUInt16LE(0, 22);
  buf.writeUInt32LE(0, 24);
  buf.writeUInt32LE(0, 28);

  channels.forEach((ch, idx) => {
    const o = headerBytes + idx * 64;
    buf.writeUInt16LE(ch.preset ?? 0, o);
    buf.writeUInt16LE(0, o + 2);
    buf.writeFloatLE(ch.gain ?? 1.0, o + 4);
    buf.writeFloatLE(ch.pan ?? 0.0, o + 8);
    buf.writeFloatLE(0.5, o + 12); // brightness
    buf.writeFloatLE(0.5, o + 16); // space
    buf.writeFloatLE(0.5, o + 20); // punch
    buf.writeFloatLE(0.0, o + 24); // drive
    buf.writeFloatLE(0.0, o + 28); // cutoffHz (bypass)
    buf.writeFloatLE(-1.0, o + 32); // resonance (default)
    // sends and tune remain 0.0; reserved bytes remain 0
  });

  const fx = headerBytes + chBytes;
  buf.writeFloatLE(2.0, fx + 0); // reverbTime
  buf.writeFloatLE(0.4, fx + 4); // reverbDamp
  buf.writeFloatLE(0.0, fx + 8); // reverbPredelayMs
  buf.writeFloatLE(0.0, fx + 12); // reverbReturn
  buf.writeFloatLE(375.0, fx + 16); // delayTimeMs
  buf.writeFloatLE(0.35, fx + 20); // delayFeedback
  buf.writeFloatLE(0.0, fx + 24); // delayReturn
  buf.writeFloatLE(0.0, fx + 28); // delayCutoffHz
  buf.writeFloatLE(0.5, fx + 32); // chorusRate
  buf.writeFloatLE(0.0, fx + 36); // chorusDepth
  buf.writeFloatLE(0.0, fx + 40); // chorusMix
  buf.writeFloatLE(0.0, fx + 44); // chorusReturn
  buf.writeFloatLE(1.0, fx + 48); // masterGain
  buf.writeFloatLE(-12.0, fx + 52); // compThresholdDb
  buf.writeFloatLE(3.0, fx + 56); // compRatio
  buf.writeFloatLE(CEILING, fx + 60); // ceiling
  return buf;
}

function finalize(buf) {
  const aligned = align8(buf.length);
  const out = aligned === buf.length ? buf : Buffer.concat([buf, Buffer.alloc(aligned - buf.length)]);
  out.writeUInt32LE(out.length, 8);
  return out;
}

// Pack dense sample planes (flag 4): array of Float32Array | null per channel.
function packDense(frames, channels, planes, extraFlags = FLAG_BYPASS_COMP) {
  const base = buildBasePlan(frames, channels, extraFlags | FLAG_DENSE);
  const tableOffset = base.length;
  const tableBytes = channels.length * 4;
  let offset = tableOffset + tableBytes;
  const offsets = [];
  const chunks = [];
  for (const plane of planes) {
    if (!plane) {
      offsets.push(0);
      continue;
    }
    assert.equal(plane.length, frames);
    offsets.push(offset);
    const bytes = Buffer.alloc(frames * 4);
    for (let i = 0; i < frames; i++) bytes.writeFloatLE(plane[i], i * 4);
    chunks.push(bytes);
    offset += bytes.length;
  }
  const table = Buffer.alloc(tableBytes);
  offsets.forEach((off, i) => table.writeUInt32LE(off, i * 4));
  return finalize(Buffer.concat([base, table, ...chunks]));
}

// Pack paged sample planes (flag 8): channel-major array of page keys (null for silence).
// Reusing the same page key emits a back-reference to the first validated page offset.
function packPaged(frames, channels, pageRefs, pageData, extraFlags = FLAG_BYPASS_COMP) {
  const pages = Math.ceil(frames / PAGE);
  assert.equal(pageRefs.length, channels.length * pages);
  const base = buildBasePlan(frames, channels, extraFlags | FLAG_PAGED);
  const tableOffset = base.length;
  const tableBytes = channels.length * pages * 4;
  const payloadStart = tableOffset + tableBytes;
  let end = payloadStart;
  const table = Buffer.alloc(tableBytes);
  const placed = new Map();
  const chunks = [];

  for (let i = 0; i < pageRefs.length; i++) {
    const key = pageRefs[i];
    if (key == null) {
      table.writeUInt32LE(0, i * 4);
      continue;
    }
    if (placed.has(key)) {
      table.writeUInt32LE(placed.get(key), i * 4);
      continue;
    }
    const samples = pageData[key];
    assert.ok(samples instanceof Float32Array && samples.length === PAGE, `page ${key} must be ${PAGE} floats`);
    const bytes = Buffer.alloc(PAGE_BYTES);
    for (let j = 0; j < PAGE; j++) bytes.writeFloatLE(samples[j], j * 4);
    placed.set(key, end);
    table.writeUInt32LE(end, i * 4);
    chunks.push(bytes);
    end += PAGE_BYTES;
  }
  return {
    plan: finalize(Buffer.concat([base, table, ...chunks])),
    tableOffset,
    payloadStart,
  };
}

function softLimit(x, ceiling = CEILING) {
  const y = x / (1.0 + 0.35 * Math.abs(x));
  return Math.max(-ceiling, Math.min(ceiling, y));
}

function panGains(pan) {
  if (pan === -1.0) return [1.0, 0.0];
  if (pan === 1.0) return [0.0, 1.0];
  const angle = ((pan + 1.0) * 0.125) * (2 * Math.PI);
  return [Math.cos(angle), Math.sin(angle)];
}

function expectedFrame(channels, planes, frame, stem = -1) {
  let l = 0;
  let r = 0;
  channels.forEach((ch, idx) => {
    if (stem >= 0 && idx !== stem) return;
    const plane = planes[idx];
    if (!plane) return;
    const x = Math.max(-8, Math.min(8, plane[frame])) * (ch.gain ?? 1.0);
    const [gl, gr] = panGains(ch.pan ?? 0.0);
    l += x * gl;
    r += x * gr;
  });
  return [softLimit(l), softLimit(r)];
}

function assertMatchesOracle(name, pcm, frames, channels, planes, { stem = -1, fade = false, tol = 1e-5 } = {}) {
  assert.equal(pcm.length, frames * 2, `${name}: wrong stereo sample count`);
  let nonzeroL = 0;
  let nonzeroR = 0;
  let silenceCount = 0;
  const fadeLen = fade ? Math.min(frames, 480) : 0;

  for (let f = 0; f < frames; f++) {
    const l = pcm[f * 2];
    const r = pcm[f * 2 + 1];
    assert.ok(Number.isFinite(l) && Number.isFinite(r), `${name}: non-finite sample at frame ${f}`);
    let [el, er] = expectedFrame(channels, planes, f, stem);
    if (fadeLen > 0 && f >= frames - fadeLen) {
      const fi = f - (frames - fadeLen);
      const g = (fadeLen - fi - 1) / fadeLen;
      el *= g;
      er *= g;
    }
    if (el === 0) {
      assert.equal(l, 0, `${name}: expected L silence at frame ${f}, got ${l}`);
    } else {
      assert.ok(Math.abs(l - el) <= tol, `${name}: L mismatch at frame ${f}: got ${l}, expected ${el}`);
      nonzeroL++;
    }
    if (er === 0) {
      assert.equal(r, 0, `${name}: expected R silence at frame ${f}, got ${r}`);
    } else {
      assert.ok(Math.abs(r - er) <= tol, `${name}: R mismatch at frame ${f}: got ${r}, expected ${er}`);
      nonzeroR++;
    }
    if (el === 0 && er === 0) silenceCount++;
  }
  return { nonzeroL, nonzeroR, silenceCount };
}

function assertBitEqual(name, actual, expected) {
  assert.equal(actual.length, expected.length, `${name}: length mismatch`);
  const a = new Uint32Array(actual.buffer, actual.byteOffset, actual.length);
  const b = new Uint32Array(expected.buffer, expected.byteOffset, expected.length);
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) {
      const frame = Math.floor(i / 2);
      const ch = i % 2 === 0 ? 'L' : 'R';
      assert.fail(`${name}: mismatch at frame ${frame} (${ch}): paged=${actual[i]} dense=${expected[i]}`);
    }
  }
}

function denseToPaged(frames, planes) {
  const pages = Math.ceil(frames / PAGE);
  const pageRefs = [];
  const pageData = {};
  let next = 0;
  for (const plane of planes) {
    for (let p = 0; p < pages; p++) {
      if (!plane) {
        pageRefs.push(null);
        continue;
      }
      const start = p * PAGE;
      const end = Math.min(frames, start + PAGE);
      let any = false;
      for (let f = start; f < end; f++) {
        if (plane[f] !== 0) { any = true; break; }
      }
      if (!any) {
        pageRefs.push(null);
        continue;
      }
      const key = `p${next++}`;
      const buf = new Float32Array(PAGE);
      buf.set(plane.subarray(start, end), 0);
      pageData[key] = buf;
      pageRefs.push(key);
    }
  }
  return { pageRefs, pageData };
}

function makePlane(frames, impulses) {
  const p = new Float32Array(frames);
  for (const [idx, val] of impulses) p[idx] = val;
  return p;
}

const wasm = loadWasm(wasmPath);
const summary = [];
let failed = 0;

function formatRenderError(label, code) {
  if (code === 8) {
    return `${label}: render_project returned 8 (unsupported header flags — paged flag 8 requires a DSP 2.8+ engine.wasm built after commit 650e6e1; checked-in engine/engine.wasm predates it and has render_staged=${'render_staged' in wasm})`;
  }
  return `${label}: render_project returned ${code}`;
}

function runCase(name, fn) {
  try {
    const detail = fn();
    summary.push({ name, status: 'PASS', ...detail });
    console.log(`PASS ${name} ${JSON.stringify(detail)}`);
  } catch (err) {
    failed++;
    const message = err instanceof Error ? err.message : String(err);
    summary.push({ name, status: 'FAIL', error: message });
    console.log(`FAIL ${name}: ${message}`);
  }
}

// 1. render_plan.rs:1424 geometry + zero middle page + mixer block edges + partial tail (no fade).
runCase('block-and-page-edges-with-zero-page', () => {
  const frames = 12000; // 2*4096 + 3808 (partial tail, 93*128 + 96)
  const channels = [{ pan: 0.0 }];
  const impulses = [
    [0, 0.25],          // start of block 0, page 0
    [BLOCK - 1, -0.25], // 127: end of block 0
    [BLOCK, 0.3],       // 128: start of block 1
    [PAGE - 1, 0.25],   // 4095: end of page 0 & block 31
    // page 1 (4096..8191) intentionally silent (zero page)
    [PAGE * 2, 0.25],   // 8192: start of partial tail page 2 & block 64
    [11903, -0.2],      // end of block 92
    [11904, 0.35],      // start of last partial block 93
    [11921, 0.25],      // render_plan.rs:1424 tail interior frame
    [frames - 1, 0.4],  // 11999: last frame of partial tail
  ];
  const planes = [makePlane(frames, impulses)];
  const dense = packDense(frames, channels, planes);
  const { pageRefs, pageData } = denseToPaged(frames, planes);
  assert.equal(pageRefs[1], null, 'middle page must be a zero page');
  const { plan: paged } = packPaged(frames, channels, pageRefs, pageData);

  const d = render(wasm, dense, frames, -1);
  assert.equal(d.code, 0, formatRenderError('dense master', d.code));
  const dStats = assertMatchesOracle('dense master', d.pcm, frames, channels, planes);
  assert.equal(dStats.nonzeroL, impulses.length);
  assert.equal(dStats.nonzeroR, impulses.length);
  for (let f = PAGE; f < PAGE * 2; f++) {
    assert.equal(d.pcm[f * 2], 0, `dense zero page L nonzero at ${f}`);
    assert.equal(d.pcm[f * 2 + 1], 0, `dense zero page R nonzero at ${f}`);
  }
  const sDense = render(wasm, dense, frames, 0);
  assert.equal(sDense.code, 0, formatRenderError('dense stem0', sDense.code));
  assertBitEqual('dense stem0 vs master', sDense.pcm, d.pcm);

  const p = render(wasm, paged, frames, -1);
  assert.equal(p.code, 0, formatRenderError('paged master', p.code));
  assertBitEqual('master dense vs paged', p.pcm, d.pcm);
  const stats = assertMatchesOracle('paged master', p.pcm, frames, channels, planes);
  assert.equal(stats.nonzeroL, impulses.length);
  assert.equal(stats.nonzeroR, impulses.length);
  for (let f = PAGE; f < PAGE * 2; f++) {
    assert.equal(p.pcm[f * 2], 0, `zero page L nonzero at ${f}`);
    assert.equal(p.pcm[f * 2 + 1], 0, `zero page R nonzero at ${f}`);
  }
  const sPaged = render(wasm, paged, frames, 0);
  assert.equal(sPaged.code, 0, formatRenderError('paged stem0', sPaged.code));
  assertBitEqual('stem0 dense vs paged', sPaged.pcm, sDense.pcm);
  return { frames, impulses: impulses.length, zeroPages: 1, ...stats };
});

// 2. Direct render_plan.rs:1424 parity with end fade-out flag (bit 0).
runCase('render-plan-1424-fade-parity', () => {
  const frames = 12000;
  const channels = [{ pan: 0.0 }];
  const impulses = [[4095, 0.25], [8192, 0.25], [11921, 0.25]];
  const planes = [makePlane(frames, impulses)];
  const dense = packDense(frames, channels, planes, FLAG_FADE);
  const { pageRefs, pageData } = denseToPaged(frames, planes);
  assert.deepEqual(pageRefs, ['p0', null, 'p1']);
  const { plan: paged } = packPaged(frames, channels, pageRefs, pageData, FLAG_FADE);

  const d = render(wasm, dense, frames, -1);
  assert.equal(d.code, 0, formatRenderError('dense fade', d.code));
  const dStats = assertMatchesOracle('dense fade', d.pcm, frames, channels, planes, { fade: true });
  assert.equal(dStats.nonzeroL, 3);
  assert.equal(dStats.nonzeroR, 3);
  assert.ok(d.pcm[11921 * 2] < d.pcm[8192 * 2], '11921 must be attenuated by 480-frame fade');

  const p = render(wasm, paged, frames, -1);
  assert.equal(p.code, 0, formatRenderError('paged fade', p.code));
  assertBitEqual('fade dense vs paged', p.pcm, d.pcm);
  const stats = assertMatchesOracle('paged fade', p.pcm, frames, channels, planes, { fade: true });
  return { frames, impulses: 3, zeroPages: 1, fade: true, ...stats };
});

// 3. Adjacent impulses across every 128/4096 boundary + unused tail sentinel.
runCase('adjacent-edges-and-tail-sentinel', () => {
  const frames = 12000;
  const channels = [{ pan: 0.0 }];
  const impulses = [
    [0, 0.15],
    [127, -0.2],
    [128, 0.22],
    [4095, 0.3],
    [4096, -0.35],
    [8191, 0.4],
    [8192, -0.45],
    [11903, 0.18],
    [11904, -0.28],
    [11921, 0.25],
    [11999, 0.5],
  ];
  const planes = [makePlane(frames, impulses)];
  const dense = packDense(frames, channels, planes);
  const { pageRefs, pageData } = denseToPaged(frames, planes);
  // Populate unused slots beyond frames (3808..4095) in the partial tail page.
  const tailPage = pageData[pageRefs[2]];
  tailPage[3808] = 0.75;
  tailPage[3809] = -0.6;
  tailPage[PAGE - 1] = 0.5;
  const { plan: paged } = packPaged(frames, channels, pageRefs, pageData);

  const d = render(wasm, dense, frames, -1);
  assert.equal(d.code, 0, formatRenderError('dense adjacent edges', d.code));
  const dStats = assertMatchesOracle('dense adjacent edges', d.pcm, frames, channels, planes);
  assert.equal(dStats.nonzeroL, impulses.length);
  assert.equal(dStats.nonzeroR, impulses.length);

  const p = render(wasm, paged, frames, -1);
  assert.equal(p.code, 0, formatRenderError('paged adjacent edges', p.code));
  assertBitEqual('adjacent edges dense vs paged', p.pcm, d.pcm);
  const stats = assertMatchesOracle('paged adjacent edges', p.pcm, frames, channels, planes);
  return { frames, impulses: impulses.length, tailSentinel: 'ignored', ...stats };
});

runCase('distinct-stereo-pages', () => {
  const frames = PAGE * 2 + 1;
  const channels = [{ pan: -1 }, { pan: 1 }];
  const planes = [
    makePlane(frames, [[0, .1], [PAGE*2, -.2]]),
    makePlane(frames, [[0, -.3], [PAGE, .4], [PAGE*2, .5]]),
  ];
  const { pageRefs, pageData } = denseToPaged(frames, planes);
  const dense = render(wasm, packDense(frames, channels, planes), frames);
  const paged = render(wasm, packPaged(frames, channels, pageRefs, pageData).plan, frames);
  assert.equal(dense.code, 0);
  assert.equal(paged.code, 0);
  assertBitEqual('distinct stereo pages', paged.pcm, dense.pcm);
  return assertMatchesOracle('distinct stereo pages', paged.pcm, frames, channels, planes);
});

// 4. Stereo shared pages: same-channel reuse, cross-channel reuse, zero pages,
//    and shared page reused as partial tail (in-range in pages 0/1, truncated in page 2).
runCase('stereo-shared-and-zero-pages-partial-tail', () => {
  const frames = 12000;
  const channels = [{ pan: -1.0 }, { pan: 1.0 }];
  const sharedLocal = [
    [0, 0.25],
    [127, -0.2],
    [128, 0.35],
    [3807, 0.3],   // 8192 + 3807 = 11999 (last valid frame of partial tail)
    [3808, 0.5],   // valid in full pages 0/1, beyond frames in partial tail page 2
    [4095, -0.45], // valid in full pages 0/1, beyond frames in partial tail page 2
  ];
  const sharedPage = makePlane(PAGE, sharedLocal);
  const ch0 = new Float32Array(frames);
  const ch1 = new Float32Array(frames);
  for (const [off, val] of sharedLocal) {
    ch0[off] = val; // page 0 (L)
    if (PAGE + off < PAGE * 2) ch1[PAGE + off] = val; // page 1 (R)
    if (PAGE * 2 + off < frames) {
      ch0[PAGE * 2 + off] = val; // page 2 (L partial tail)
      ch1[PAGE * 2 + off] = val; // page 2 (R partial tail)
    }
  }
  const planes = [ch0, ch1];
  const dense = packDense(frames, channels, planes);
  const pageRefs = ['shared', null, 'shared', null, 'shared', 'shared'];
  const { plan: paged } = packPaged(frames, channels, pageRefs, { shared: sharedPage });
  assert.ok(paged.length < dense.length, 'shared+zero paged plan must be smaller than dense plan');

  const d = render(wasm, dense, frames, -1);
  assert.equal(d.code, 0, formatRenderError('dense stereo master', d.code));
  const dStats = assertMatchesOracle('dense stereo master', d.pcm, frames, channels, planes);
  assert.equal(dStats.nonzeroL, 10); // 6 in page 0 + 0 in page 1 + 4 in partial tail
  assert.equal(dStats.nonzeroR, 10); // 0 in page 0 + 6 in page 1 + 4 in partial tail

  const p = render(wasm, paged, frames, -1);
  assert.equal(p.code, 0, formatRenderError('paged stereo master', p.code));
  assertBitEqual('stereo master dense vs paged', p.pcm, d.pcm);
  const stats = assertMatchesOracle('paged stereo master', p.pcm, frames, channels, planes);

  for (const stem of [0, 1]) {
    const sd = render(wasm, dense, frames, stem);
    assert.equal(sd.code, 0, formatRenderError(`dense stereo stem ${stem}`, sd.code));
    assertMatchesOracle(`dense stereo stem ${stem}`, sd.pcm, frames, channels, planes, { stem });
    const sp = render(wasm, paged, frames, stem);
    assert.equal(sp.code, 0, formatRenderError(`paged stereo stem ${stem}`, sp.code));
    assertBitEqual(`stereo stem ${stem}`, sp.pcm, sd.pcm);
    assertMatchesOracle(`paged stereo stem ${stem}`, sp.pcm, frames, channels, planes, { stem });
  }
  return { frames, denseBytes: dense.length, pagedBytes: paged.length, ...stats };
});

// 5. Boundary frame counts: 128, 129, and 4097 (1-frame partial tails + silent channel 0).
runCase('short-and-one-frame-partial-tails', () => {
  const configs = [
    { frames: 128, ch1Impulses: [[0, 0.3], [127, -0.3]] },
    { frames: 129, ch1Impulses: [[0, 0.3], [127, -0.25], [128, 0.4]] },
    { frames: 4097, ch1Impulses: [[0, 0.25], [4095, -0.3], [4096, 0.45]] },
  ];
  const channels = [{ pan: -1.0 }, { pan: 0.0 }];
  for (const cfg of configs) {
    const planes = [null, makePlane(cfg.frames, cfg.ch1Impulses)];
    const dense = packDense(cfg.frames, channels, planes);
    const { pageRefs, pageData } = denseToPaged(cfg.frames, planes);
    const { plan: paged } = packPaged(cfg.frames, channels, pageRefs, pageData);
    const d = render(wasm, dense, cfg.frames, -1);
    assert.equal(d.code, 0, formatRenderError(`dense frames=${cfg.frames}`, d.code));
    const dStats = assertMatchesOracle(`dense frames=${cfg.frames}`, d.pcm, cfg.frames, channels, planes);
    assert.equal(dStats.nonzeroL, cfg.ch1Impulses.length);
    assert.equal(dStats.nonzeroR, cfg.ch1Impulses.length);

    const p = render(wasm, paged, cfg.frames, -1);
    assert.equal(p.code, 0, formatRenderError(`paged frames=${cfg.frames}`, p.code));
    assertBitEqual(`frames=${cfg.frames}`, p.pcm, d.pcm);
    assertMatchesOracle(`paged frames=${cfg.frames}`, p.pcm, cfg.frames, channels, planes);
  }
  return { frameCounts: configs.map((c) => c.frames) };
});

// 6. Malformed paged/dense plans are rejected with documented codes (no traps).
runCase('validation-rejects-corrupt-offsets-and-nan', () => {
  const frames = 12000;
  const channels = [{ pan: 0.0 }];
  const planes = [makePlane(frames, [[4095, 0.25], [8192, 0.25]])];
  const { pageRefs, pageData } = denseToPaged(frames, planes);
  const { plan: basePaged, tableOffset, payloadStart } = packPaged(frames, channels, pageRefs, pageData);

  const badDense = packDense(frames, channels, planes);
  badDense.writeFloatLE(NaN, 160 + 4);
  assert.equal(render(wasm, badDense, frames).code, 7, 'NaN in dense plane must return 7');

  const badSentinel = Buffer.from(basePaged);
  badSentinel.writeUInt32LE(0xffffffff, tableOffset + 4);
  assert.equal(render(wasm, badSentinel, frames).code, 2, 'u32::MAX offset must return 2');

  const badUnaligned = Buffer.from(basePaged);
  badUnaligned.writeUInt32LE(payloadStart + 4, tableOffset + 4);
  assert.equal(render(wasm, badUnaligned, frames).code, 2, 'unaligned page offset must return 2');

  const badForward = Buffer.from(basePaged);
  badForward.writeUInt32LE(payloadStart + PAGE_BYTES, tableOffset);
  assert.equal(render(wasm, badForward, frames).code, 2, 'forward page offset must return 2');

  const badTailNan = Buffer.from(basePaged);
  badTailNan.writeFloatLE(NaN, payloadStart + PAGE_BYTES + (PAGE - 1) * 4);
  assert.equal(render(wasm, badTailNan, frames).code, 7, 'NaN in unused tail slot must return 7');

  const padding = Buffer.from(basePaged);
  padding[padding.length - 1] = 1;
  assert.equal(render(wasm, padding, frames).code, 2);
  padding.writeFloatLE(NaN, payloadStart);
  assert.equal(render(wasm, padding, frames).code, 7);
  const conflicting = Buffer.from(basePaged);
  conflicting.writeUInt16LE(12, 6);
  assert.equal(render(wasm, conflicting, frames).code, 8);
  return { checks: 8 };
});

const passed = summary.length - failed;
console.log(`${failed === 0 ? 'OK' : 'FAIL'} ${passed}/${summary.length} cases passed using ${wasmPath}`);
if (failed > 0) process.exit(1);
