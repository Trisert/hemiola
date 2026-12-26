#!/usr/bin/env node
// Issue #14 verification suite:
// Compare native (`hem render`) and WebAssembly (`engine/engine.wasm`) DSP under
// identical synthetic inputs, matching sample rates (48 kHz), and channel mappings.
// Quantifies PCM16 & float errors, rejects non-finite output, checks rate/channel/
// non-finite error paths, and explicitly distinguishes the browser mono bridge.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ENGINE_SR,
  loadEngine,
  renderSong as renderHostMono,
  writeWav as writeHostMonoWav,
} from '../../engine/host.mjs';
import { encodeWavStereo, renderHmp2, validateHmp2 } from '../../lib/hmp2.mjs';
import {
  SR as BROWSER_SR,
  encodeWav as encodeBrowserMonoWav,
  renderSong as renderBrowserMono,
} from '../../web/engine.js';
import {
  decodeWavPcm16,
  encodeWavPcm16,
  generateFixtures,
} from '../issue-6/generate.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..');
const root = path.resolve(process.env.HEMIOLA_ROOT || repoRoot);
const issue30Fixtures = path.join(repoRoot, 'tests', 'issue-30', 'fixtures');

const args = process.argv.slice(2);
const jsonOutIdx = args.indexOf('--json');
const jsonOutPath = jsonOutIdx >= 0 ? args[jsonOutIdx + 1] : null;
if (jsonOutIdx >= 0 && !jsonOutPath) {
  console.error('Usage: node tests/issue-14/run.mjs [--json <path>]');
  process.exit(1);
}

const releaseBin = path.join(root, 'rust/target/release/hem');
const debugBin = path.join(root, 'rust/target/debug/hem');
const hemBin = process.env.HEM_BIN || (fs.existsSync(releaseBin) ? releaseBin : debugBin);
if (!hemBin || !fs.existsSync(hemBin)) {
  console.error('Missing hem binary. Set HEM_BIN or provide rust/target/{release,debug}/hem.');
  process.exit(1);
}

const cacheBase = process.env.TMPDIR && fs.existsSync(process.env.TMPDIR)
  ? process.env.TMPDIR
  : path.join(os.homedir(), '.cache');
fs.mkdirSync(cacheBase, { recursive: true });
const workDir = fs.mkdtempSync(path.join(cacheBase, 'h14.'));
const samplesDir = path.join(workDir, 'samples');
const sockPath = path.join(workDir, 'd.sock');
fs.mkdirSync(samplesDir, { recursive: true });

const env = {
  ...process.env,
  HEMIOLA_ROOT: root,
  TMPDIR: workDir,
  SB_DAEMON_SOCK: sockPath,
  HEMIOLA_SAMPLES: samplesDir,
};

function hem(cmdArgs) {
  return spawnSync(hemBin, cmdArgs, {
    cwd: root,
    env,
    encoding: 'utf8',
    timeout: 60000,
  });
}

function hemOk(cmdArgs) {
  const r = hem(cmdArgs);
  assert.equal(
    r.status,
    0,
    `hem ${cmdArgs.join(' ')} failed (${r.status}):\nstderr: ${r.stderr}\nstdout: ${r.stdout}`,
  );
  return r.stdout;
}

function hemJson(cmdArgs) {
  return JSON.parse(hemOk(cmdArgs));
}

function round(x, digits = 6) {
  if (!Number.isFinite(x)) return x;
  const f = 10 ** digits;
  return Math.round(x * f) / f;
}

function assertAllFinite(samples, label) {
  for (let i = 0; i < samples.length; i++) {
    const v = samples[i];
    if (!Number.isFinite(v)) {
      throw new Error(`Non-finite output in ${label} at sample ${i}: ${v}`);
    }
  }
}

function readWavHeader(buf) {
  assert.equal(buf.toString('ascii', 0, 4), 'RIFF', 'WAV RIFF magic');
  assert.equal(buf.toString('ascii', 8, 12), 'WAVE', 'WAV WAVE magic');
  let pos = 12;
  let fmt = null;
  let data = null;
  while (pos + 8 <= buf.length) {
    const id = buf.toString('ascii', pos, pos + 4);
    const size = buf.readUInt32LE(pos + 4);
    const body = pos + 8;
    if (id === 'fmt ') {
      fmt = {
        format: buf.readUInt16LE(body),
        channels: buf.readUInt16LE(body + 2),
        sampleRate: buf.readUInt32LE(body + 4),
        bitsPerSample: buf.readUInt16LE(body + 14),
      };
    } else if (id === 'data') {
      data = buf.subarray(body, body + size);
      break;
    }
    pos = body + size + (size % 2);
  }
  assert.ok(fmt && data, 'WAV must contain fmt and data chunks');
  assert.equal(fmt.format, 1, 'WAV format must be PCM (1)');
  assert.equal(fmt.bitsPerSample, 16, 'WAV must be PCM16');
  return { ...fmt, frames: data.length / (fmt.channels * 2), data };
}

// Quantify sample error between two PCM16 WAV buffers (same rate, channels, frames).
function comparePcm16Wavs(wavA, wavB, label) {
  const a = readWavHeader(wavA);
  const b = readWavHeader(wavB);
  assert.equal(a.sampleRate, b.sampleRate, `${label}: sample rate mismatch`);
  assert.equal(a.channels, b.channels, `${label}: channel count mismatch`);
  assert.equal(a.data.length, b.data.length, `${label}: PCM byte length mismatch`);
  const ch = a.channels;
  const totalSamples = a.data.length / 2;
  const perChannel = Array.from({ length: ch }, () => ({
    maxDeltaLsb: 0,
    diffSamples: 0,
    sumSqErr: 0,
    sumSqRef: 0,
    peakRef: 0,
    peakB: 0,
  }));
  let maxDeltaLsb = 0;
  let diffSamples = 0;
  let sumSqErr = 0;
  let sumSqRef = 0;
  let peakRef = 0;
  let peakB = 0;
  let dotAB = 0;
  let sumSqB = 0;
  for (let i = 0; i < totalSamples; i++) {
    const sa = a.data.readInt16LE(i * 2);
    const sb = b.data.readInt16LE(i * 2);
    const fa = sa / 32768;
    const fb = sb / 32768;
    const dLsb = Math.abs(sa - sb);
    const err = fa - fb;
    const c = perChannel[i % ch];
    if (dLsb > 0) {
      diffSamples++;
      c.diffSamples++;
    }
    if (dLsb > maxDeltaLsb) maxDeltaLsb = dLsb;
    if (dLsb > c.maxDeltaLsb) c.maxDeltaLsb = dLsb;
    const e2 = err * err;
    const r2 = fa * fa;
    const b2 = fb * fb;
    sumSqErr += e2;
    sumSqRef += r2;
    sumSqB += b2;
    dotAB += fa * fb;
    c.sumSqErr += e2;
    c.sumSqRef += r2;
    if (Math.abs(fa) > peakRef) peakRef = Math.abs(fa);
    if (Math.abs(fb) > peakB) peakB = Math.abs(fb);
    if (Math.abs(fa) > c.peakRef) c.peakRef = Math.abs(fa);
    if (Math.abs(fb) > c.peakB) c.peakB = Math.abs(fb);
  }
  const rmsErr = Math.sqrt(sumSqErr / Math.max(1, totalSamples));
  const snrDb = sumSqErr === 0 ? null : round(10 * Math.log10(Math.max(sumSqRef, 1e-30) / sumSqErr), 2);
  const denom = Math.sqrt(sumSqRef * sumSqB);
  return {
    sampleRate: a.sampleRate,
    channels: ch,
    frames: a.frames,
    totalSamples,
    maxDeltaLsb,
    diffSamples,
    maxAbsError: round(maxDeltaLsb / 32768, 8),
    rmsError: round(rmsErr, 8),
    snrDb,
    correlation: denom > 0 ? round(dotAB / denom, 6) : 1,
    peakRef: round(peakRef, 6),
    peakWasm: round(peakB, 6),
    perChannel: perChannel.map((c, idx) => ({
      channel: ch === 1 ? 'M' : idx === 0 ? 'L' : 'R',
      maxDeltaLsb: c.maxDeltaLsb,
      diffSamples: c.diffSamples,
      rmsError: round(Math.sqrt(c.sumSqErr / Math.max(1, a.frames)), 8),
      snrDb: c.sumSqErr === 0 ? null : round(10 * Math.log10(Math.max(c.sumSqRef, 1e-30) / c.sumSqErr), 2),
      peakRef: round(c.peakRef, 6),
      peakWasm: round(c.peakB, 6),
    })),
  };
}

function stereoSeparation(wavBuf) {
  const w = readWavHeader(wavBuf);
  assert.equal(w.channels, 2, 'stereoSeparation requires 2-channel WAV');
  let maxLrDiff = 0;
  let dot = 0;
  let l2 = 0;
  let r2 = 0;
  for (let f = 0; f < w.frames; f++) {
    const l = w.data.readInt16LE(f * 4) / 32768;
    const r = w.data.readInt16LE(f * 4 + 2) / 32768;
    const d = Math.abs(l - r);
    if (d > maxLrDiff) maxLrDiff = d;
    dot += l * r;
    l2 += l * l;
    r2 += r * r;
  }
  const denom = Math.sqrt(l2 * r2);
  return {
    maxLrDiff: round(maxLrDiff, 6),
    correlation: denom > 0 ? round(dot / denom, 6) : 1,
  };
}

function swapStereoWav(wavBuf) {
  const copy = Buffer.from(wavBuf);
  const w = readWavHeader(copy);
  assert.equal(w.channels, 2);
  const dataOff = copy.length - w.data.length;
  for (let f = 0; f < w.frames; f++) {
    const o = dataOff + f * 4;
    const l = copy.readInt16LE(o);
    const r = copy.readInt16LE(o + 2);
    copy.writeInt16LE(r, o);
    copy.writeInt16LE(l, o + 2);
  }
  return copy;
}

function downmixStereoMidToMonoWav(stereoWav) {
  const w = readWavHeader(stereoWav);
  assert.equal(w.channels, 2);
  const mid = new Float32Array(w.frames);
  for (let f = 0; f < w.frames; f++) {
    const l = w.data.readInt16LE(f * 4) / 32768;
    const r = w.data.readInt16LE(f * 4 + 2) / 32768;
    mid[f] = 0.5 * (l + r);
  }
  return encodeWavPcm16([mid], w.sampleRate);
}

// Render HMP2 via WASM directly, supporting both v1/v2 flags<=7 and paged flag 8.
// Refreshes typed-array views after `render_project` in case WASM memory grew,
// and strictly rejects non-finite output before returning.
async function renderHmp2WasmStrict(wasmExports, packed, { stem = -1, sampleRate = ENGINE_SR } = {}) {
  const flags = packed.readUInt16LE(6);
  const frames = packed.readUInt32LE(12);
  const channels = packed.readUInt16LE(20);
  if ((flags & 8) === 0 && (flags & ~7) === 0) {
    const pcm = await renderHmp2({ exports: wasmExports }, packed, { stem, sampleRate });
    assertAllFinite(pcm, `wasm render_project(stem=${stem})`);
    return pcm;
  }
  assert.ok(stem >= -1 && stem < channels, 'stem out of range');
  const outFloats = frames * 2;
  const bp = wasmExports.blood_alloc(packed.length, 16);
  assert.ok(bp, 'wasm blood_alloc failed for HMP2 buffer');
  let op = 0;
  try {
    op = wasmExports.blood_alloc(outFloats * 4, 16);
    assert.ok(op, 'wasm blood_alloc failed for PCM output');
    new Uint8Array(wasmExports.memory.buffer, bp, packed.length).set(packed);
    const rc = wasmExports.render_project(bp, packed.length, op, outFloats, sampleRate, stem);
    assert.equal(rc, 0, `wasm render_project returned ${rc} (flags=${flags}, stem=${stem})`);
    const pcm = new Float32Array(wasmExports.memory.buffer, op, outFloats).slice();
    assertAllFinite(pcm, `wasm render_project(flags=${flags}, stem=${stem})`);
    return pcm;
  } finally {
    if (op) try { wasmExports.blood_free(op, outFloats * 4); } catch {}
    try { wasmExports.blood_free(bp, packed.length); } catch {}
  }
}

function renderMonoHostStrict(song, wasmExports, sr = ENGINE_SR) {
  const pcm = renderHostMono(song, wasmExports, sr);
  assertAllFinite(pcm, 'wasm render_events (engine/host.mjs)');
  return pcm;
}

function renderMonoBrowserStrict(song, wasmExports) {
  const res = renderBrowserMono(song, wasmExports);
  assert.equal(res.mode, 'wasm', 'browser mono bridge must execute WASM (not JS fallback)');
  assertAllFinite(res.pcm, 'browser mono bridge (web/engine.js)');
  return res;
}

function callWasmConvolve(wasmExports, input, ir) {
  const n = input.length;
  const inPtr = wasmExports.blood_alloc(Math.max(4, n * 4), 16);
  const irPtr = wasmExports.blood_alloc(Math.max(4, ir.length * 4), 16);
  const outPtr = wasmExports.blood_alloc(Math.max(4, n * 4), 16);
  assert.ok(inPtr && irPtr && outPtr, 'wasm allocation failed for hem_convolve');
  try {
    new Float32Array(wasmExports.memory.buffer, inPtr, n).set(input);
    new Float32Array(wasmExports.memory.buffer, irPtr, ir.length).set(ir);
    const rc = wasmExports.hem_convolve(inPtr, n, irPtr, ir.length, outPtr, n);
    assert.equal(rc, 0, `hem_convolve returned ${rc}`);
    const out = new Float32Array(wasmExports.memory.buffer, outPtr, n).slice();
    assertAllFinite(out, 'wasm hem_convolve');
    return out;
  } finally {
    try { wasmExports.blood_free(inPtr, Math.max(4, n * 4)); } catch {}
    try { wasmExports.blood_free(irPtr, Math.max(4, ir.length * 4)); } catch {}
    try { wasmExports.blood_free(outPtr, Math.max(4, n * 4)); } catch {}
  }
}

function floatArrayToMonoWavBuffer(pcm, sr = ENGINE_SR) {
  const out = path.join(workDir, 'tmp-host-mono.wav');
  writeHostMonoWav(out, pcm, sr);
  return fs.readFileSync(out);
}

// Create a shallow copy of wasmExports with one function poisoned to confirm
// our wrappers reject non-finite output instead of clamping it to zero.
// (WebAssembly.Instance.exports is frozen/non-configurable, so avoid Proxy.)
function makePoisonedWasm(base, targetFn, badValue) {
  const clone = {};
  for (const key of Object.keys(base)) {
    clone[key] = base[key];
  }
  const orig = base[targetFn];
  clone[targetFn] = (...callArgs) => {
    const rc = orig(...callArgs);
    if (rc === 0) {
      const outPtr = callArgs[2];
      const outLen = callArgs[3];
      const view = new Float32Array(base.memory.buffer, outPtr, outLen);
      view[Math.min(17, outLen - 1)] = badValue;
    }
    return rc;
  };
  return clone;
}

function writeSyntheticSamplerFixture(filePath, { title, channels, master = {}, durationSec = 2 }) {
  const lines = [
    '// @hemiola 2',
    `const p = daw.project({`,
    `  title: ${JSON.stringify(title)},`,
    `  tempo: 120,`,
    `  bars: 1,`,
    `  durationSec: ${durationSec},`,
    `  master: ${JSON.stringify(master)},`,
    '});',
  ];
  const patLines = [];
  for (const ch of channels) {
    const samplerCfg = {
      attack: 0,
      release: 0,
      synthMix: 0,
      gain: ch.samplerGain ?? 1,
      zones: [{ file: ch.file, root: 69, low: 69, high: 69 }],
    };
    lines.push(
      `p.channel(${JSON.stringify(ch.id)}, {`,
      `  preset: 'bell',`,
      `  gainDb: ${ch.gainDb ?? 0},`,
      `  pan: ${ch.pan ?? 0},`,
      `  sampler: ${JSON.stringify(samplerCfg)},`,
      ...(ch.convolution ? [`  convolution: ${JSON.stringify(ch.convolution)},`] : []),
      '});',
    );
    patLines.push(`  .notes(${JSON.stringify(ch.id)}, [{ beat: 0, dur: ${durationSec * 2}, note: 'a4', vel: ${ch.vel ?? 1} }])`);
  }
  lines.push(`p.pattern('p', { bars: 1 })`);
  lines.push(...patLines);
  lines.push(`p.clip('p', { bar: 0, repeat: 1 });`);
  fs.writeFileSync(filePath, lines.join('\n') + '\n');
}

async function main() {
  const report = {
    schemaVersion: 1,
    engine: null,
    wasmExports: [],
    fixtures: {},
    browserMonoBridge: {},
    negativeChecks: {},
  };

  try {
    // 1. Engine & WASM ABI handshake.
    const version = hemJson(['version']);
    const doctor = hemJson(['doctor']);
    assert.equal(doctor.ok, true, 'hem doctor ok');
    assert.equal(doctor.engine, 'blood-native', 'hem doctor engine');
    assert.equal(BROWSER_SR, ENGINE_SR, 'browser and engine sample rates must match');
    assert.deepEqual(version.hmp2, [1, 2], 'supported HMP2 versions');

    const wasmExports = loadEngine(path.join(root, 'engine/engine.wasm'));
    const exportNames = Object.keys(wasmExports).sort();
    for (const req of ['memory', 'blood_alloc', 'blood_free', 'render_events', 'render_project', 'hem_convolve']) {
      assert.ok(req in wasmExports, `missing WASM export: ${req}`);
    }
    report.wasmExports = exportNames;
    report.engine = {
      dspVersion: version.dspVersion,
      bloodVersion: version.bloodVersion,
      hostVersion: version.hostVersion,
      sampleRate: ENGINE_SR,
      legacyChannels: version.legacyChannels,
      projectChannels: version.projectChannels,
      hmp2: version.hmp2,
    };

    // 2. Legacy v1 mono fixture (native mono vs WASM render_events vs browser mono bridge).
    {
      const src = path.join(issue30Fixtures, 'v1-legacy.js');
      const song = hemJson(['events', src, '--format', 'json']);
      const nativeWavPath = path.join(workDir, 'v1-native.wav');
      const rep = hemJson(['render', src, '-o', nativeWavPath]);
      assert.equal(rep.sampleRate, ENGINE_SR);
      assert.equal(rep.channels, 1);

      const nativeWav = fs.readFileSync(nativeWavPath);
      const wasmPcm = renderMonoHostStrict(song, wasmExports, ENGINE_SR);
      const wasmWav = floatArrayToMonoWavBuffer(wasmPcm, ENGINE_SR);
      const cmp = comparePcm16Wavs(nativeWav, wasmWav, 'v1-legacy native vs wasm');
      assert.equal(cmp.sampleRate, ENGINE_SR);
      assert.equal(cmp.channels, 1);
      assert.ok(cmp.maxDeltaLsb <= 1, `v1-legacy native vs wasm maxDeltaLsb=${cmp.maxDeltaLsb} > 1`);

      const browserRes = renderMonoBrowserStrict(song, wasmExports);
      assert.deepEqual(browserRes.pcm, wasmPcm, 'browser mono WASM Float32 must equal host render_events');
      const browserWav = Buffer.from(await encodeBrowserMonoWav(browserRes.pcm, BROWSER_SR).arrayBuffer());
      const browserCmp = comparePcm16Wavs(nativeWav, browserWav, 'v1-legacy native vs browser mono bridge');
      assert.ok(browserCmp.maxDeltaLsb <= 1, `v1-legacy browser bridge maxDeltaLsb=${browserCmp.maxDeltaLsb} > 1`);

      report.fixtures.v1LegacyMono = {
        source: 'tests/issue-30/fixtures/v1-legacy.js',
        targetPair: 'native hem render (mono) vs wasm render_events (mono)',
        nativeVsWasm: cmp,
      };
      report.browserMonoBridge.v1Legacy = {
        bridge: 'web/engine.js renderSong + encodeWav (render_events, mono-only)',
        pcmFloatExactMatchWithHost: true,
        roundingNote: 'web/engine.js scales negatives by 32768 while native/host scale symmetrically by 32767',
        vsNativeMono: browserCmp,
      };
      console.log(
        `ok - v1-legacy mono: native vs wasm maxDelta=${cmp.maxDeltaLsb} LSB (diff=${cmp.diffSamples}), ` +
        `browser bridge maxDelta=${browserCmp.maxDeltaLsb} LSB (diff=${browserCmp.diffSamples})`,
      );
    }

    // 3. HMP2 v1 and v2 stereo fixtures (reusing tests/issue-30/fixtures/).
    for (const [key, fileName, expectedVersion] of [
      ['hmp2V1Stereo', 'v2-hmp2-v1.js', 1],
      ['hmp2V2Stereo', 'v2-hmp2-v2.js', 2],
    ]) {
      const src = path.join(issue30Fixtures, fileName);
      const song = hemJson(['events', src, '--format', 'json']);
      const packedPath = path.join(workDir, `${key}.hmp2`);
      hemJson(['pack', src, '--strict', '-o', packedPath]);
      const packed = fs.readFileSync(packedPath);
      assert.equal(packed.readUInt16LE(4), expectedVersion, `${key} version`);
      assert.equal(validateHmp2(packed), 0, `${key} validateHmp2`);

      const masterWavPath = path.join(workDir, `${key}-master.wav`);
      const stem0WavPath = path.join(workDir, `${key}-stem0.wav`);
      const masterRep = hemJson(['render', src, '--strict', '-o', masterWavPath]);
      const stem0Rep = hemJson(['render', src, '--strict', '--stem', '0', '-o', stem0WavPath]);
      assert.equal(masterRep.channels, 2);
      assert.equal(stem0Rep.channels, 2);
      assert.equal(masterRep.sampleRate, ENGINE_SR);

      const nativeMaster = fs.readFileSync(masterWavPath);
      const nativeStem0 = fs.readFileSync(stem0WavPath);
      const wasmMasterPcm = await renderHmp2WasmStrict(wasmExports, packed, { stem: -1, sampleRate: ENGINE_SR });
      const wasmStem0Pcm = await renderHmp2WasmStrict(wasmExports, packed, { stem: 0, sampleRate: ENGINE_SR });
      const wasmMaster = encodeWavStereo(wasmMasterPcm, ENGINE_SR);
      const wasmStem0 = encodeWavStereo(wasmStem0Pcm, ENGINE_SR);

      const masterCmp = comparePcm16Wavs(nativeMaster, wasmMaster, `${key} master`);
      const stem0Cmp = comparePcm16Wavs(nativeStem0, wasmStem0, `${key} stem0`);
      assert.ok(masterCmp.maxDeltaLsb <= 1, `${key} master maxDeltaLsb=${masterCmp.maxDeltaLsb}`);
      assert.ok(stem0Cmp.maxDeltaLsb <= 1, `${key} stem0 maxDeltaLsb=${stem0Cmp.maxDeltaLsb}`);

      const sep = stereoSeparation(nativeMaster);
      assert.ok(sep.maxLrDiff > 0.05, `${key} stereo separation too small: ${sep.maxLrDiff}`);

      // Negative control: swapping L/R must clearly fail channel-mapping parity.
      const swappedCmp = comparePcm16Wavs(nativeMaster, swapStereoWav(wasmMaster), `${key} swapped`);
      assert.ok(swappedCmp.maxDeltaLsb > 1000, `${key} L/R swap check did not detect swap`);

      // Explicitly distinguish the browser mono bridge from native stereo HMP2 output.
      const browserRes = renderMonoBrowserStrict(song, wasmExports);
      const browserWav = Buffer.from(await encodeBrowserMonoWav(browserRes.pcm, BROWSER_SR).arrayBuffer());
      const nativeMidWav = downmixStereoMidToMonoWav(nativeMaster);
      const browserVsMid = comparePcm16Wavs(nativeMidWav, browserWav, `${key} native mid vs browser mono`);
      assert.equal(readWavHeader(browserWav).channels, 1, `${key} browser bridge must stay mono`);
      assert.ok(
        browserVsMid.maxDeltaLsb > 100,
        `${key} browser mono preview unexpectedly matched HMP2 stereo mid (${browserVsMid.maxDeltaLsb} LSB)`,
      );

      report.fixtures[key] = {
        source: `tests/issue-30/fixtures/${fileName}`,
        hmp2Version: expectedVersion,
        flags: packed.readUInt16LE(6),
        stereoSeparation: sep,
        master: masterCmp,
        stem0: stem0Cmp,
        swapControlMaxDeltaLsb: swappedCmp.maxDeltaLsb,
      };
      report.browserMonoBridge[key] = {
        note: 'Browser bridge renders compiled events as mono render_events; ignores HMP2 stereo panning, buses, sends, and automation.',
        browserChannels: 1,
        nativeChannels: 2,
        vsNativeMidDownmix: browserVsMid,
      };
      console.log(
        `ok - ${key} (v${expectedVersion}, flags=${packed.readUInt16LE(6)}): ` +
        `master maxDelta=${masterCmp.maxDeltaLsb} LSB (diff=${masterCmp.diffSamples}), ` +
        `stem0 maxDelta=${stem0Cmp.maxDeltaLsb} LSB, browserVsMid maxDelta=${browserVsMid.maxDeltaLsb} LSB`,
      );
    }

    // 4. HMP2 v2 with master.bypassComp = true (flags bit 1 = 2, so flags = 3).
    {
      const src = path.join(workDir, 'hmp2-v2-bypass.js');
      const baseText = fs.readFileSync(path.join(issue30Fixtures, 'v2-hmp2-v2.js'), 'utf8');
      const patched = baseText.replace(
        'master: { gainDb: -1, ceilingDb: -1 },',
        'master: { gainDb: 0, ceilingDb: -0.5, bypassComp: true },',
      );
      assert.notEqual(patched, baseText, 'failed to patch bypassComp fixture');
      fs.writeFileSync(src, patched);

      const packedPath = path.join(workDir, 'hmp2-v2-bypass.hmp2');
      hemJson(['pack', src, '--strict', '-o', packedPath]);
      const packed = fs.readFileSync(packedPath);
      const flags = packed.readUInt16LE(6);
      assert.equal((flags & 2) !== 0, true, 'bypassComp bit 1 must be set');
      assert.equal(validateHmp2(packed), 0, 'bypassComp HMP2 valid');

      const nativePath = path.join(workDir, 'hmp2-v2-bypass.wav');
      hemJson(['render', src, '--strict', '-o', nativePath]);
      const nativeWav = fs.readFileSync(nativePath);
      const wasmPcm = await renderHmp2WasmStrict(wasmExports, packed, { stem: -1, sampleRate: ENGINE_SR });
      const cmp = comparePcm16Wavs(nativeWav, encodeWavStereo(wasmPcm, ENGINE_SR), 'hmp2-v2 bypassComp');
      assert.ok(cmp.maxDeltaLsb <= 1, `bypassComp maxDeltaLsb=${cmp.maxDeltaLsb} > 1`);

      report.fixtures.hmp2V2BypassComp = {
        hmp2Version: packed.readUInt16LE(4),
        flags,
        bypassComp: true,
        master: cmp,
      };
      console.log(`ok - hmp2-v2 bypassComp (flags=${flags}): maxDelta=${cmp.maxDeltaLsb} LSB (diff=${cmp.diffSamples})`);
    }

    // 5. Synthetic stereo sampler fixture reusing issue-6 `stereo-impulses.wav` (tests paged/dense planes + L/R routing).
    {
      const { files } = generateFixtures();
      const stereoImp = decodeWavPcm16(files.get('stereo-impulses.wav'));
      const leftWav = encodeWavPcm16([stereoImp.floatChannels[0]], ENGINE_SR);
      const rightWav = encodeWavPcm16([stereoImp.floatChannels[1]], ENGINE_SR);
      fs.writeFileSync(path.join(samplesDir, 'imp-l.wav'), leftWav);
      fs.writeFileSync(path.join(samplesDir, 'imp-r.wav'), rightWav);

      const src = path.join(workDir, 'sampler-stereo.js');
      writeSyntheticSamplerFixture(src, {
        title: 'Issue 14 Stereo Sampler',
        durationSec: 2,
        master: { gainDb: 0, ceilingDb: -0.5, bypassComp: true },
        channels: [
          { id: 'left', file: 'imp-l.wav', pan: -1, gainDb: 0 },
          { id: 'right', file: 'imp-r.wav', pan: 1, gainDb: 0 },
        ],
      });

      const packedPath = path.join(workDir, 'sampler-stereo.hmp2');
      hemJson(['pack', src, '--strict', '-o', packedPath]);
      const packed = fs.readFileSync(packedPath);
      const flags = packed.readUInt16LE(6);

      const masterPath = path.join(workDir, 'sampler-master.wav');
      const stem0Path = path.join(workDir, 'sampler-stem0.wav');
      const stem1Path = path.join(workDir, 'sampler-stem1.wav');
      hemJson(['render', src, '--strict', '-o', masterPath]);
      hemJson(['render', src, '--strict', '--stem', '0', '-o', stem0Path]);
      hemJson(['render', src, '--strict', '--stem', '1', '-o', stem1Path]);

      const nativeMaster = fs.readFileSync(masterPath);
      const nativeStem0 = fs.readFileSync(stem0Path);
      const nativeStem1 = fs.readFileSync(stem1Path);

      const wasmMaster = encodeWavStereo(
        await renderHmp2WasmStrict(wasmExports, packed, { stem: -1, sampleRate: ENGINE_SR }),
        ENGINE_SR,
      );
      const wasmStem0 = encodeWavStereo(
        await renderHmp2WasmStrict(wasmExports, packed, { stem: 0, sampleRate: ENGINE_SR }),
        ENGINE_SR,
      );
      const wasmStem1 = encodeWavStereo(
        await renderHmp2WasmStrict(wasmExports, packed, { stem: 1, sampleRate: ENGINE_SR }),
        ENGINE_SR,
      );

      const masterCmp = comparePcm16Wavs(nativeMaster, wasmMaster, 'sampler stereo master');
      const stem0Cmp = comparePcm16Wavs(nativeStem0, wasmStem0, 'sampler stereo stem0');
      const stem1Cmp = comparePcm16Wavs(nativeStem1, wasmStem1, 'sampler stereo stem1');
      assert.ok(masterCmp.maxDeltaLsb <= 1, `sampler master maxDeltaLsb=${masterCmp.maxDeltaLsb}`);
      assert.ok(stem0Cmp.maxDeltaLsb <= 1, `sampler stem0 maxDeltaLsb=${stem0Cmp.maxDeltaLsb}`);
      assert.ok(stem1Cmp.maxDeltaLsb <= 1, `sampler stem1 maxDeltaLsb=${stem1Cmp.maxDeltaLsb}`);

      // Verify left-only impulse at frame 4800 stays on L and right-only at 19200 stays on R.
      const mHdr = readWavHeader(nativeMaster);
      const lAt4800 = Math.abs(mHdr.data.readInt16LE(4800 * 4));
      const rAt4800 = Math.abs(mHdr.data.readInt16LE(4800 * 4 + 2));
      const lAt19200 = Math.abs(mHdr.data.readInt16LE(19200 * 4));
      const rAt19200 = Math.abs(mHdr.data.readInt16LE(19200 * 4 + 2));
      assert.ok(lAt4800 > 10000 && rAt4800 === 0, `expected left-only impulse at 4800, got L=${lAt4800} R=${rAt4800}`);
      assert.ok(rAt19200 > 10000 && lAt19200 === 0, `expected right-only impulse at 19200, got L=${lAt19200} R=${rAt19200}`);

      report.fixtures.samplerStereoImpulses = {
        source: 'tests/issue-6/generate.mjs stereo-impulses.wav split to hard-panned L/R',
        hmp2Version: packed.readUInt16LE(4),
        flags,
        planeEncoding: (flags & 8) !== 0 ? 'paged-4096' : (flags & 4) !== 0 ? 'dense' : 'none',
        master: masterCmp,
        stem0: stem0Cmp,
        stem1: stem1Cmp,
        channelIsolation: { lAt4800, rAt4800, lAt19200, rAt19200 },
      };
      console.log(
        `ok - sampler stereo-impulses (flags=${flags}, ${(flags & 8) !== 0 ? 'paged' : 'dense'}): ` +
        `master=${masterCmp.maxDeltaLsb} LSB, stem0=${stem0Cmp.maxDeltaLsb} LSB, stem1=${stem1Cmp.maxDeltaLsb} LSB`,
      );
    }

    // 6. Synthetic convolution sampler fixture (clicks.wav convolved with mono IR slice) + direct WASM hem_convolve check.
    {
      const { files } = generateFixtures();
      fs.writeFileSync(path.join(samplesDir, 'clicks.wav'), files.get('clicks.wav'));
      const irTwoTap = new Float32Array([1.0, 0.5]);
      fs.writeFileSync(path.join(samplesDir, 'ir-2tap.wav'), encodeWavPcm16([irTwoTap], ENGINE_SR));

      // Direct WASM hem_convolve analytical check (matches rust/src/render_plan/sampler/acoustic.rs unit test).
      const impIn = new Float32Array(2051);
      impIn[1023] = 1.0;
      impIn[2050] = 1.0;
      const convOut = callWasmConvolve(wasmExports, impIn, irTwoTap);
      let maxConvErr = 0;
      for (let i = 0; i < impIn.length; i++) {
        const expected = i === 1023 || i === 2050 ? 1.0 : i === 1024 ? 0.5 : 0.0;
        const e = Math.abs(convOut[i] - expected);
        if (e > maxConvErr) maxConvErr = e;
      }
      assert.ok(maxConvErr < 1e-4, `hem_convolve impulse error ${maxConvErr} >= 1e-4`);

      // Non-finite input sanitization check for hem_convolve (documented in engine/acoustic.blood).
      const nanIn = new Float32Array([NaN, Infinity, -Infinity, 1.0, 0.0]);
      const nanOut = callWasmConvolve(wasmExports, nanIn, new Float32Array([1.0]));
      const sanitizeMaxErr = Math.max(Math.abs(nanOut[0]), Math.abs(nanOut[1]), Math.abs(nanOut[2]));
      assert.ok(sanitizeMaxErr < 1e-6, `hem_convolve non-finite sanitization residual ${sanitizeMaxErr}`);
      assert.ok(Math.abs(nanOut[3] - 1.0) < 1e-5);
      assert.ok(Math.abs(nanOut[4]) < 1e-6);

      const src = path.join(workDir, 'sampler-conv.js');
      writeSyntheticSamplerFixture(src, {
        title: 'Issue 14 Convolution',
        durationSec: 2,
        master: { gainDb: 0, ceilingDb: -0.5, bypassComp: true },
        channels: [
          { id: 'clicks', file: 'clicks.wav', pan: 0, convolution: { ir: 'ir-2tap.wav', mix: 1.0 } },
        ],
      });
      const packedPath = path.join(workDir, 'sampler-conv.hmp2');
      hemJson(['pack', src, '--strict', '-o', packedPath]);
      const packed = fs.readFileSync(packedPath);
      // Playback alone compares two consumers of the same pre-convolved plane.
      // Feed the dry plane to WASM independently and verify the native wet plane.
      const drySrc = path.join(workDir, 'dry.js');
      writeSyntheticSamplerFixture(drySrc, {
        title: 'Issue 14 Convolution', durationSec: 2,
        master: { gainDb: 0, ceilingDb: -0.5, bypassComp: true },
        channels: [{ id: 'clicks', file: 'clicks.wav', pan: 0 }],
      });
      hemJson(['pack', drySrc, '--strict', '-o', drySrc + '.hmp2']);
      function plane(buf) {
        assert.equal(buf.readUInt16LE(4), 1);
        assert.equal(buf.readUInt32LE(20), 1);
        assert.equal(buf.readUInt32LE(24) + buf.readUInt32LE(28), 0);
        assert.equal(buf.readUInt32LE(160), 164);
        return Float32Array.from({ length: 2 * ENGINE_SR }, (_, i) => buf.readFloatLE(164 + i * 4));
      }
      const dry = plane(fs.readFileSync(drySrc + '.hmp2'));
      const wet = plane(packed);
      const irBytes = fs.readFileSync(path.join(samplesDir, 'ir-2tap.wav'));
      const taps = Float32Array.from([44, 46], i => irBytes.readInt16LE(i) / 32768);
      const independent = callWasmConvolve(wasmExports, dry, taps);
      let wetError = 0, effect = 0;
      for (let i = 0; i < dry.length; i++) {
        wetError = Math.max(wetError, Math.abs(wet[i] - independent[i]));
        effect = Math.max(effect, Math.abs(wet[i] - dry[i]));
      }
      assert.ok(effect > 0.03, `missing convolution: ${effect}`);
      assert.ok(wetError < 1e-4, `native/WASM convolution mismatch: ${wetError}`);
      const nativePath = path.join(workDir, 'sampler-conv.wav');
      hemJson(['render', src, '--strict', '-o', nativePath]);
      const wasmWav = encodeWavStereo(
        await renderHmp2WasmStrict(wasmExports, packed, { stem: -1, sampleRate: ENGINE_SR }),
        ENGINE_SR,
      );
      const cmp = comparePcm16Wavs(fs.readFileSync(nativePath), wasmWav, 'sampler convolution');
      assert.ok(cmp.maxDeltaLsb <= 1, `convolution maxDeltaLsb=${cmp.maxDeltaLsb} > 1`);

      report.fixtures.samplerConvolution = {
        wetError, effect,
        wasmDirectImpulseMaxErr: round(maxConvErr, 8),
        wasmSanitizesNonFiniteInput: true,
        flags: packed.readUInt16LE(6),
        master: cmp,
      };
      console.log(`ok - convolution: direct WASM impulse err=${maxConvErr.toExponential(2)}, native vs wasm=${cmp.maxDeltaLsb} LSB`);
    }

    // 7. Negative checks: non-finite rejection, sample-rate mismatch, channel/length mismatch, invalid HMP2 float.
    {
      for (const [name, bad] of [['NaN', NaN], ['+Infinity', Infinity], ['-Infinity', -Infinity]]) {
        assert.throws(
          () => assertAllFinite(new Float32Array([0, bad, 0]), name),
          /Non-finite output/,
          `assertAllFinite must reject ${name}`,
        );
      }

      // Poisoned render_events output must be rejected by both host and browser strict wrappers.
      const v1Song = hemJson(['events', path.join(issue30Fixtures, 'v1-legacy.js'), '--format', 'json']);
      const poisonedEventsWasm = makePoisonedWasm(wasmExports, 'render_events', NaN);
      assert.throws(() => renderMonoHostStrict(v1Song, poisonedEventsWasm, ENGINE_SR), /Non-finite output/);
      assert.throws(() => renderMonoBrowserStrict(v1Song, poisonedEventsWasm), /Non-finite output/);

      // Poisoned render_project output must be rejected (not clamped by encodeWavStereo).
      const v2Packed = fs.readFileSync(path.join(workDir, 'hmp2V2Stereo.hmp2'));
      const poisonedProjWasm = makePoisonedWasm(wasmExports, 'render_project', Infinity);
      await assert.rejects(
        () => renderHmp2WasmStrict(poisonedProjWasm, v2Packed, { stem: -1, sampleRate: ENGINE_SR }),
        /non-finite/i,
      );

      // Sample-rate mismatch returns code 3, wrong length returns code 1, NaN FX returns code 7.
      const v2Floats = v2Packed.readUInt32LE(12) * 2;
      const outPtr = wasmExports.blood_alloc(16, 16);
      const fullOutPtr = wasmExports.blood_alloc(v2Floats * 4, 16);
      const evPtr = wasmExports.blood_alloc(64, 16);
      const planPtr = wasmExports.blood_alloc(v2Packed.length, 16);
      let badSrEventsRc;
      let badSrProjRc;
      let badLenProjRc;
      let nanPlanRc;
      try {
        new Uint8Array(wasmExports.memory.buffer, planPtr, v2Packed.length).set(v2Packed);
        new Uint8Array(wasmExports.memory.buffer, evPtr, 64).fill(0);
        badSrEventsRc = wasmExports.render_events(evPtr, 64, outPtr, 4, 44100);
        badSrProjRc = wasmExports.render_project(planPtr, v2Packed.length, fullOutPtr, v2Floats, 44100, -1);
        badLenProjRc = wasmExports.render_project(planPtr, v2Packed.length, outPtr, 4, ENGINE_SR, -1);

        // Inject NaN into master gain float (fx offset + 48) inside a copy of v2Packed.
        const nanPlan = Buffer.from(v2Packed);
        const fxOffset = 32 + 64 * nanPlan.readUInt16LE(20);
        nanPlan.writeFloatLE(NaN, fxOffset + 48);
        assert.equal(validateHmp2(nanPlan), 7, 'validateHmp2 must reject NaN masterGain');
        new Uint8Array(wasmExports.memory.buffer, planPtr, nanPlan.length).set(nanPlan);
        nanPlanRc = wasmExports.render_project(planPtr, nanPlan.length, fullOutPtr, v2Floats, ENGINE_SR, -1);
      } finally {
        try { wasmExports.blood_free(outPtr, 16); } catch {}
        try { wasmExports.blood_free(fullOutPtr, v2Floats * 4); } catch {}
        try { wasmExports.blood_free(evPtr, 64); } catch {}
        try { wasmExports.blood_free(planPtr, v2Packed.length); } catch {}
      }
      assert.equal(badSrEventsRc, 3, 'render_events must reject 44100 Hz with code 3');
      assert.equal(badSrProjRc, 3, 'render_project must reject 44100 Hz with code 3');
      assert.equal(badLenProjRc, 1, 'render_project must reject mismatched float length with code 1');
      assert.equal(nanPlanRc, 7, 'render_project must reject NaN masterGain with code 7');

      report.negativeChecks = {
        rejectsNanOutput: true,
        rejectsPosInfOutput: true,
        rejectsNegInfOutput: true,
        rejectsPoisonedRenderEvents: true,
        rejectsPoisonedRenderProject: true,
        badSampleRateEventsRc: badSrEventsRc,
        badSampleRateProjectRc: badSrProjRc,
        badOutputLengthProjectRc: badLenProjRc,
        nanMasterGainProjectRc: nanPlanRc,
      };
      console.log('ok - negative checks: non-finite rejection, 44100 Hz (rc=3), bad length (rc=1), NaN HMP2 (rc=7)');
    }

    if (jsonOutPath) {
      fs.mkdirSync(path.dirname(path.resolve(jsonOutPath)), { recursive: true });
      fs.writeFileSync(jsonOutPath, JSON.stringify(report, null, 2) + '\n');
    }
    console.log('\nISSUE 14 PASSED (native vs WASM parity, non-finite rejection, channel mapping, browser mono bridge distinguished)');
  } finally {
    try { hem(['daemon', 'stop']); } catch {}
    fs.rmSync(workDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 });
  }
}

await main();
