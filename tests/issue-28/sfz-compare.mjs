#!/usr/bin/env bun
// Issue #28: Native SFZ parser vs production sampler playback comparison & Issue #15 default_path migration checks.
//
// Important architecture fact on base 8d1ce19:
//   No alternate native SFZ playback backend (e.g. Blood SfzPlayer) exists in this repository.
//   Both SFZ (`params.sampler.sfz`) and explicit WAV zones (`params.sampler.zones`) run through
//   the exact same Rust host playback function `sampler::play(...)` in `rust/src/render_plan/sampler.rs`.
//   Blood only supplies the SFZ text parser export `hem_sfz` (`engine/acoustic.blood` -> `audio.parse_sfz`).
//
// Paths verified by this script:
//   1. `hem_sfz` ABI directly on `engine/engine.wasm` (and optional `HMP2_WASM_ALT` / `--wasm-alt`).
//   2. Full production CLI path via `HEM_BIN`:
//        shared/daw.js -> ProjectIR -> hem render --strict ->
//        sampler/acoustic.rs (`expand`/`parse` via native `hem_sfz`) ->
//        sampler.rs (`prepare`/`play`) -> Blood HMP2 render_project -> 48 kHz stereo PCM16 WAV.
//   3. Baseline comparison path: explicit `params.sampler.zones` through the same production pipeline.
//
// Usage:
//   HEM_BIN=/path/to/hem bun tests/issue-28/sfz-compare.mjs [--wasm PATH] [--wasm-alt PATH] [--json PATH]
// Env:
//   HEM_BIN       Path to `hem` binary (default: rust/target/release/hem).
//   HMP2_WASM     Path to primary engine.wasm (default: engine/engine.wasm).
//   HMP2_WASM_ALT Optional second engine.wasm (e.g., Blood 0.0.25/0.0.30 copy) for default_path delta checks.
//   KEEP_TMP=1    Preserve isolated temp directory with synthetic WAV/SFZ/JS fixtures and renders.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';

const SR = 48_000;
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');

function parseArgs(argv) {
  const opts = {
    wasm: path.resolve(process.env.HMP2_WASM || path.join(ROOT, 'engine/engine.wasm')),
    wasmAlt: process.env.HMP2_WASM_ALT ? path.resolve(process.env.HMP2_WASM_ALT) : null,
    jsonOut: null,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--wasm' || arg === '--wasm-alt' || arg === '--json') {
      const val = argv[++i];
      if (!val || val.startsWith('-')) throw new Error(`${arg} requires a path`);
      if (arg === '--wasm') opts.wasm = path.resolve(val);
      else if (arg === '--wasm-alt') opts.wasmAlt = path.resolve(val);
      else opts.jsonOut = path.resolve(val);
    } else {
      throw new Error(`unknown argument: ${arg}`);
    }
  }
  return opts;
}

const OPTS = parseArgs(process.argv.slice(2));
const EXPLICIT_HEM = Boolean(process.env.HEM_BIN);
const HEM_BIN = path.resolve(process.env.HEM_BIN || path.join(ROOT, 'rust/target/release/hem'));
const KEEP_TMP = process.env.KEEP_TMP === '1';

const round = (x, d = 6) => (Number.isFinite(x) ? Number(x.toFixed(d)) : x);

function writeJsonAtomic(filePath, data) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = path.join(dir, `.${path.basename(filePath)}.${process.pid}.${Date.now()}.tmp`);
  const fd = fs.openSync(tmpPath, 'wx', 0o600);
  try {
    fs.writeFileSync(fd, `${JSON.stringify(data, null, 2)}\n`);
    fs.renameSync(tmpPath, filePath);
  } finally {
    fs.closeSync(fd);
    if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
  }
}

// ---------------------------------------------------------------------------
// Synthetic PCM16 WAV generator & reader (no external recordings)
// ---------------------------------------------------------------------------

function writeMonoWav16(filePath, samples, sampleRate = SR) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const dataBytes = samples.length * 2;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(dataBytes, 40);
  for (let i = 0; i < samples.length; i++) {
    const v = Math.max(-1, Math.min(1, samples[i]));
    buf.writeInt16LE(Math.round(v * 32767), 44 + i * 2);
  }
  fs.writeFileSync(filePath, buf);
}

function makeSine(frames, freqHz, amp = 0.25) {
  const out = new Float32Array(frames);
  for (let i = 0; i < frames; i++) {
    out[i] = amp * Math.sin((2 * Math.PI * freqHz * i) / SR);
  }
  return out;
}

// Distinct attack (0..63, DC-free low-amp marker ramp) + periodic body (64..255) for loop verification.
function makeLoopFixture(frames = 256, loopStart = 64, freqHz = 750, amp = 0.25) {
  const out = new Float32Array(frames);
  for (let i = 0; i < loopStart; i++) {
    const env = i / loopStart;
    out[i] = amp * 0.35 * env * Math.sin((2 * Math.PI * 187.5 * i) / SR);
  }
  for (let i = loopStart; i < frames; i++) {
    out[i] = amp * Math.sin((2 * Math.PI * freqHz * (i - loopStart)) / SR);
  }
  return out;
}

function readWavPcm16(filePath) {
  const b = fs.readFileSync(filePath);
  assert.equal(b.toString('ascii', 0, 4), 'RIFF', 'bad RIFF header');
  assert.equal(b.toString('ascii', 8, 12), 'WAVE', 'bad WAVE header');
  let pos = 12;
  let fmt = null;
  let data = null;
  while (pos + 8 <= b.length) {
    const id = b.toString('ascii', pos, pos + 4);
    const size = b.readUInt32LE(pos + 4);
    const body = pos + 8;
    if (id === 'fmt ') {
      assert.ok(size >= 16 && size <= b.length - body, `truncated fmt chunk: need ${size} bytes at ${body}, got ${b.length}`);
      fmt = {
        tag: b.readUInt16LE(body),
        channels: b.readUInt16LE(body + 2),
        sampleRate: b.readUInt32LE(body + 4),
        bits: b.readUInt16LE(body + 14),
      };
    } else if (id === 'data') {
      assert.ok(size <= b.length - body, `truncated data chunk: need ${body + size} bytes, got ${b.length}`);
      assert.equal(size % 2, 0, `unaligned PCM16 data chunk size: ${size}`);
      data = b.subarray(body, body + size);
      break;
    }
    pos = body + size + (size % 2);
  }
  assert.ok(fmt && data, 'missing fmt or data chunk');
  assert.equal(fmt.tag, 1, 'expected PCM');
  assert.equal(fmt.channels, 2, 'expected stereo output');
  assert.equal(fmt.sampleRate, SR, 'expected 48 kHz');
  assert.equal(fmt.bits, 16, 'expected 16-bit PCM');
  const count = data.length >> 1;
  const pcm = new Int16Array(count);
  for (let i = 0; i < count; i++) pcm[i] = data.readInt16LE(i * 2);
  return pcm;
}

function leftMono(pcmStereo) {
  const n = pcmStereo.length >> 1;
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) out[i] = pcmStereo[i * 2] / 32768;
  return out;
}

function comparePcm16(a, b) {
  assert.equal(a.length, b.length, `PCM length mismatch: ${a.length} vs ${b.length}`);
  let maxLsb = 0;
  let maxAt = -1;
  let sumSq = 0;
  let diffSamples = 0;
  for (let i = 0; i < a.length; i++) {
    const d = Math.abs(a[i] - b[i]);
    if (d > 0) diffSamples++;
    if (d > maxLsb) {
      maxLsb = d;
      maxAt = i;
    }
    sumSq += (d / 32768) ** 2;
  }
  return {
    samples: a.length,
    diffSamples,
    maxLsb,
    maxAt,
    rmsDiff: round(Math.sqrt(sumSq / Math.max(1, a.length)), 9),
  };
}

function dftMag(mono, freqHz, start, len) {
  let re = 0;
  let im = 0;
  const w = (2 * Math.PI * freqHz) / SR;
  for (let i = 0; i < len; i++) {
    const s = mono[start + i];
    const ang = w * i;
    re += s * Math.cos(ang);
    im -= s * Math.sin(ang);
  }
  return (2 * Math.hypot(re, im)) / Math.max(1, len);
}

function segmentRms(mono, start, len) {
  let sumSq = 0;
  const end = Math.min(mono.length, start + len);
  const count = Math.max(1, end - start);
  for (let i = start; i < end; i++) sumSq += mono[i] * mono[i];
  return Math.sqrt(sumSq / count);
}

function dominantFreq(mono, start, len, candidates) {
  let bestFreq = null;
  let bestMag = -1;
  const mags = {};
  for (const f of candidates) {
    const m = dftMag(mono, f, start, len);
    mags[f] = round(m, 6);
    if (m > bestMag) {
      bestMag = m;
      bestFreq = f;
    }
  }
  return { freq: bestFreq, mag: round(bestMag, 6), mags };
}

function assertBoundedPcm(name, pcm) {
  let peak = 0;
  for (let i = 0; i < pcm.length; i++) {
    const a = Math.abs(pcm[i]);
    if (a > peak) peak = a;
  }
  assert.ok(peak <= 32767, `${name}: out-of-range PCM16 peak ${peak}`);
  return peak;
}

// ---------------------------------------------------------------------------
// Direct WASM `hem_sfz` parser helper (engine/acoustic.blood ABI)
// ---------------------------------------------------------------------------

function loadWasm(wasmPath) {
  const bytes = fs.readFileSync(wasmPath);
  const mod = new WebAssembly.Module(bytes);
  const imports = WebAssembly.Module.imports(mod);
  assert.equal(imports.length, 0, `unexpected WASM imports in ${wasmPath}`);
  const inst = new WebAssembly.Instance(mod, {});
  inst.exports.__wasm_call_ctors?.();
  for (const name of ['memory', 'blood_alloc', 'blood_free', 'hem_sfz']) {
    assert.ok(inst.exports[name], `missing export ${name} in ${wasmPath}`);
  }
  return inst.exports;
}

function parseSfzWasm(wasm, sfzText) {
  const src = Buffer.from(sfzText, 'utf8');
  const cap = 64 * 1024;
  const inPtr = wasm.blood_alloc(Math.max(1, src.length), 16);
  const outPtr = wasm.blood_alloc(cap, 16);
  assert.ok(inPtr && outPtr, 'blood_alloc failed');
  try {
    new Uint8Array(wasm.memory.buffer, inPtr, src.length).set(src);
    const t0 = performance.now();
    const written = wasm.hem_sfz(inPtr, src.length, outPtr, cap);
    const elapsedMs = performance.now() - t0;
    if (written < 4 || written > cap) {
      return { ok: false, error: `bad hem_sfz return length ${written}`, elapsedMs: round(elapsedMs, 4), regions: [] };
    }
    const data = Buffer.from(wasm.memory.buffer, outPtr, written);
    const count = data.readUInt32LE(0);
    let off = 4;
    const regions = [];
    for (let i = 0; i < count; i++) {
      assert.ok(off + 36 <= data.length, `truncated SFZ record ${i}`);
      const root = data.readUInt32LE(off);
      const low = data.readUInt32LE(off + 4);
      const high = data.readUInt32LE(off + 8);
      const loVel = data.readUInt32LE(off + 12);
      const hiVel = data.readUInt32LE(off + 16);
      const seqLen = data.readUInt32LE(off + 20);
      const seqPos = data.readUInt32LE(off + 24);
      const volumeDb = data.readFloatLE(off + 28);
      const pathLen = data.readUInt32LE(off + 32);
      off += 36;
      assert.ok(off + pathLen <= data.length, `truncated SFZ path ${i}`);
      const samplePath = data.toString('utf8', off, off + pathLen);
      off += pathLen;
      regions.push({ root, low, high, loVel, hiVel, seqLen, seqPos, volumeDb: round(volumeDb, 6), samplePath });
    }
    assert.equal(off, written, `trailing bytes in hem_sfz buffer: ${written - off}`);
    return { ok: true, count, elapsedMs: round(elapsedMs, 4), regions };
  } finally {
    try { wasm.blood_free(outPtr, cap); } catch {}
    try { wasm.blood_free(inPtr, Math.max(1, src.length)); } catch {}
  }
}

// ---------------------------------------------------------------------------
// Production CLI runner (`HEM_BIN render`)
// ---------------------------------------------------------------------------

function makeDawSong({ title, tempo = 120, bars = 1, sampler, notes }) {
  const samplerJson = JSON.stringify(sampler);
  const notesJson = JSON.stringify(notes);
  return [
    `const p = daw.project({ title: ${JSON.stringify(title)}, tempo: ${tempo}, bars: ${bars}, master: { gainDb: 0, ceilingDb: -1, bypassComp: true } });`,
    `p.channel('s', { gainDb: 0, pan: 0, params: { sampler: ${samplerJson} } });`,
    `const pat = p.pattern('pat', { bars: ${bars} }).notes('s', ${notesJson});`,
    `p.clip(pat, { bar: 0, repeat: 1 });`,
    `p.toIR();`,
    '',
  ].join('\n');
}

function runHemRender({ tmpDir, samplesDir, name, script, allowSilence = false }) {
  const jsPath = path.join(tmpDir, `${name}.js`);
  const wavPath = path.join(tmpDir, `${name}.wav`);
  fs.writeFileSync(jsPath, script);
  const args = ['render', jsPath, '-o', wavPath, '--strict'];
  if (allowSilence) args.push('--allow-silence');
  const t0 = performance.now();
  const proc = Bun.spawnSync([HEM_BIN, ...args], {
    stdout: 'pipe', stderr: 'pipe',
    env: {
      ...process.env,
      HEMIOLA_SAMPLES: samplesDir,
      TMPDIR: tmpDir,
    },
  });
  const wallMs = performance.now() - t0;
  if (proc.exitCode !== 0) {
    return {
      ok: false,
      status: proc.exitCode,
      wallMs: round(wallMs, 2),
      stderr: proc.stderr.toString().trim(),
      stdout: proc.stdout.toString().trim(),
    };
  }
  const meta = JSON.parse(proc.stdout.toString());
  const cpuMs = Number(proc.resourceUsage.cpuTime.total) / 1000;
  assert.ok(Number.isFinite(cpuMs) && cpuMs > 0);
  const pcm = readWavPcm16(wavPath);
  const mono = leftMono(pcm);
  return {
    ok: true,
    status: 0,
    cpuMs,
    wallMs: round(wallMs, 2),
    compileMs: meta.compileMs,
    renderMs: meta.renderMs,
    backend: meta.backend,
    frames: meta.frames,
    peak: meta.peak,
    rms: meta.rms,
    pcmPeak16: assertBoundedPcm(name, pcm),
    wavPath,
    pcm,
    mono,
  };
}

// ---------------------------------------------------------------------------
// Main test harness
// ---------------------------------------------------------------------------

const tmpRoot = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'hem28-'));
const samplesDir = path.join(tmpRoot, 'samples');
fs.mkdirSync(samplesDir, { recursive: true });

const report = {
  issue: 28,
  baseCommit: '8d1ce19',
  alternateSfzBackendPresent: false,
  pathsTested: {
    parserWasm: OPTS.wasm,
    parserWasmAlt: OPTS.wasmAlt,
    productionSfz: 'shared/daw.js -> ProjectIR -> hem render --strict -> sampler/acoustic.rs (native hem_sfz) -> sampler.rs::play(sfz=true) -> Blood HMP2 -> PCM16 WAV',
    productionZones: 'shared/daw.js -> ProjectIR -> hem render --strict -> sampler.rs::play(sfz=false) -> Blood HMP2 -> PCM16 WAV',
  },
  hemBin: fs.existsSync(HEM_BIN) ? HEM_BIN : null,
  checks: {},
  findings: [
    'No alternate native SFZ playback backend (SfzPlayer) exists on base 8d1ce19; both SFZ and explicit WAV zones share rust/src/render_plan/sampler.rs::play().',
    'The only playback divergence between sfz=true and sfz=false in sampler.rs is MIDI velocity quantization: (vel * 127).round().max(1) / 127 vs continuous f32-precision event gain; continuous WAV zone endpoints are aligned to f32 precision to match Event.gain (render_plan.rs:782), so exact f64 63/127 and 64/127 endpoints are audible while SFZ preserves exact f64 MIDI handling and real gaps (e.g. 63.6/127) still drop on zones.',
    'hem_sfz (engine/acoustic.blood) emits only root, lokey, hikey, lovel, hivel, seq_length, seq_position, volumeDb, and samplePath; loop_mode, loop_start, loop_end, and pingPong are not exported by hem_sfz or consumed by acoustic.rs.',
  ],
};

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

try {
  // -------------------------------------------------------------------------
  // 1. Direct WASM `hem_sfz` checks: Issue #15 default_path migration matrix
  // -------------------------------------------------------------------------
  const wasm = loadWasm(OPTS.wasm);
  const wasmAlt = OPTS.wasmAlt ? loadWasm(OPTS.wasmAlt) : null;

  const DEFAULT_PATH_CASES = [
    { prefix: 'kit/', expected023: 'kit/hit.wav', expected025: 'kit/hit.wav', portable: true },
    { prefix: 'kit\\', expected023: 'kit/hit.wav', expected025: 'kit/hit.wav', portable: true },
    { prefix: 'kit', expected023: 'kit/hit.wav', expected025: 'kithit.wav', portable: false },
    { prefix: 'kit_', expected023: 'kit_/hit.wav', expected025: 'kit_hit.wav', portable: false },
    { prefix: 'a/b/', expected023: 'a/b/hit.wav', expected025: 'a/b/hit.wav', portable: true },
    { prefix: 'a\\b', expected023: 'a/b/hit.wav', expected025: 'a/bhit.wav', portable: false },
    { prefix: '', expected023: 'hit.wav', expected025: 'hit.wav', portable: true },
    { prefix: '../', expected023: null, expected025: null, portable: true },
  ];

  check('wasm_hem_sfz_default_path_issue15', () => {
    const results = [];
    let detectedProfile = null;
    for (const c of DEFAULT_PATH_CASES) {
      const src = `<control> default_path=${c.prefix}\n<region> key=60 sample=hit.wav\n`;
      const r = parseSfzWasm(wasm, src);
      assert.equal(r.ok, true, `hem_sfz failed on prefix=${JSON.stringify(c.prefix)}`);
      if (c.expected023 === null) {
        assert.equal(r.count, 0, `expected traversal prefix ${JSON.stringify(c.prefix)} to yield 0 regions`);
        if (wasmAlt) assert.equal(parseSfzWasm(wasmAlt, src).count, 0);
        results.push({ prefix: c.prefix, count: 0, rejected: true });
        continue;
      }
      assert.equal(r.count, 1, `expected 1 region for prefix=${JSON.stringify(c.prefix)}`);
      const got = r.regions[0].samplePath;
      if (c.portable) {
        assert.equal(got, c.expected023, `portable prefix ${JSON.stringify(c.prefix)}: got ${got}, expected ${c.expected023}`);
      } else {
        assert.ok(
          got === c.expected023 || got === c.expected025,
          `unexpected default_path result for ${JSON.stringify(c.prefix)}: ${got}`,
        );
        // 0.0.25+ and 0.0.30 share literal concatenation; 0.0.23 auto-inserts a slash.
        const profile = got === c.expected023 ? 'blood-0.0.23-auto-slash' : 'blood-0.0.25+-literal-concat';
        if (detectedProfile === null) detectedProfile = profile;
        assert.equal(profile, detectedProfile, `inconsistent default_path profile on ${JSON.stringify(c.prefix)}`);
      }
      const row = { prefix: c.prefix, samplePath: got, portable: c.portable, elapsedMs: r.elapsedMs };
      if (wasmAlt) {
        const rAlt = parseSfzWasm(wasmAlt, src);
        assert.equal(rAlt.ok, true);
        assert.equal(rAlt.count, 1);
        row.altSamplePath = rAlt.regions[0].samplePath;
        row.changedAcrossCompilers = row.samplePath !== row.altSamplePath;
      }
      results.push(row);
    }
    return {
      detectedProfile,
      comparedAgainstAlt: Boolean(wasmAlt),
      cases: results,
    };
  });

  // -------------------------------------------------------------------------
  // 2. Direct WASM `hem_sfz` opcode surface: confirms loop opcodes omitted
  // -------------------------------------------------------------------------
  check('wasm_hem_sfz_opcode_surface', () => {
    const sfz = [
      '<group> lovel=32 hivel=100 seq_length=3',
      '<region> lokey=58 hikey=60 pitch_keycenter=60 seq_position=2 volume=-6 loop_mode=loop_continuous loop_start=64 loop_end=255 sample=b.wav',
      '<region> lokey=61 hikey=63 pitch_keycenter=62 seq_position=1 volume=0 sample=a.wav',
      '',
    ].join('\n');
    const parsed = parseSfzWasm(wasm, sfz);
    assert.equal(parsed.ok, true);
    assert.equal(parsed.count, 2);
    assert.deepEqual(parsed.regions[0], {
      root: 60, low: 58, high: 60, loVel: 32, hiVel: 100, seqLen: 3, seqPos: 2, volumeDb: -6, samplePath: 'b.wav',
    });
    assert.deepEqual(parsed.regions[1], {
      root: 62, low: 61, high: 63, loVel: 32, hiVel: 100, seqLen: 3, seqPos: 1, volumeDb: 0, samplePath: 'a.wav',
    });
    return { recordFields: Object.keys(parsed.regions[0]), loopOpcodesExported: false, elapsedMs: parsed.elapsedMs };
  });

  // -------------------------------------------------------------------------
  // 3. Production CLI tests (fail explicitly when hem binary is missing)
  // -------------------------------------------------------------------------
  if (!fs.existsSync(HEM_BIN)) {
    const why = EXPLICIT_HEM
      ? `HEM_BIN does not exist: ${HEM_BIN}`
      : `HEM_BIN not set and default ${HEM_BIN} not found`;
    check('cli_hem_binary_present', () => {
      throw new Error(why);
    });
  } else {
    // Generate synthetic 48 kHz mono PCM16 WAV fixtures inside isolated HEMIOLA_SAMPLES.
    const toneFrames = 4800; // 100 ms
    writeMonoWav16(path.join(samplesDir, 'kit/hit.wav'), makeSine(toneFrames, 500, 0.25));
    writeMonoWav16(path.join(samplesDir, 'key/lo.wav'), makeSine(toneFrames, 300, 0.25));
    writeMonoWav16(path.join(samplesDir, 'key/hi.wav'), makeSine(toneFrames, 600, 0.25));
    writeMonoWav16(path.join(samplesDir, 'vel/soft.wav'), makeSine(toneFrames, 250, 0.25));
    writeMonoWav16(path.join(samplesDir, 'vel/hard.wav'), makeSine(toneFrames, 750, 0.25));
    writeMonoWav16(path.join(samplesDir, 'rr/rr1.wav'), makeSine(toneFrames, 300, 0.25));
    writeMonoWav16(path.join(samplesDir, 'rr/rr2.wav'), makeSine(toneFrames, 500, 0.25));
    writeMonoWav16(path.join(samplesDir, 'rr/rr3.wav'), makeSine(toneFrames, 800, 0.25));
    writeMonoWav16(path.join(samplesDir, 'loop/tone.wav'), makeLoopFixture(256, 64, 750, 0.25));

    // 3a. Key boundaries: SFZ vs explicit zones
    check('cli_key_boundaries_sfz_vs_zones', () => {
      const sfzText = [
        '<region> lokey=58 hikey=60 pitch_keycenter=60 sample=lo.wav',
        '<region> lokey=61 hikey=63 pitch_keycenter=62 sample=hi.wav',
        '',
      ].join('\n');
      fs.writeFileSync(path.join(samplesDir, 'key/keys.sfz'), sfzText);

      // tempo=120 -> 1 beat = 0.5 s = 24000 frames; 4 beats = 1 bar = 96000 frames.
      const notes = [
        { beat: 0.0, dur: 0.25, note: 'a3', vel: 1.0 },  // MIDI 57 (below lokey 58 -> silent)
        { beat: 0.5, dur: 0.25, note: 'bb3', vel: 1.0 }, // MIDI 58 (lo lower bound -> lo.wav)
        { beat: 1.0, dur: 0.25, note: 'c4', vel: 1.0 },  // MIDI 60 (lo upper bound -> lo.wav)
        { beat: 1.5, dur: 0.25, note: 'cs4', vel: 1.0 }, // MIDI 61 (hi lower bound -> hi.wav)
        { beat: 2.0, dur: 0.25, note: 'eb4', vel: 1.0 }, // MIDI 63 (hi upper bound -> hi.wav)
        { beat: 2.5, dur: 0.25, note: 'e4', vel: 1.0 },  // MIDI 64 (above hikey 63 -> silent)
      ];
      const sfzRes = runHemRender({
        tmpDir: tmpRoot,
        samplesDir,
        name: 'key_sfz',
        script: makeDawSong({ title: 'key-sfz', sampler: { sfz: 'key/keys.sfz' }, notes }),
      });
      const zoneRes = runHemRender({
        tmpDir: tmpRoot,
        samplesDir,
        name: 'key_zones',
        script: makeDawSong({
          title: 'key-zones',
          sampler: {
            zones: [
              { file: 'key/lo.wav', low: 58, high: 60, root: 60, minVelocity: 0, maxVelocity: 127 / 127 },
              { file: 'key/hi.wav', low: 61, high: 63, root: 62, minVelocity: 0, maxVelocity: 127 / 127 },
            ],
          },
          notes,
        }),
      });
      assert.equal(sfzRes.ok, true, sfzRes.stderr);
      assert.equal(zoneRes.ok, true, zoneRes.stderr);
      const diff = comparePcm16(sfzRes.pcm, zoneRes.pcm);
      assert.equal(diff.maxLsb, 0, `SFZ vs zones key boundary PCM mismatch: maxLsb=${diff.maxLsb} at ${diff.maxAt}`);

      // Verify out-of-range notes stay silent and in-range boundaries play distinct pitched frequencies.
      assert.ok(segmentRms(sfzRes.mono, 0, 4800) === 0, 'MIDI 57 should be silent');
      for (const [start, expected, other] of [[12240, 300 * 2 ** (-2/12), 600], [48240, 600 * 2 ** (1/12), 300]]) {
        assert.ok(segmentRms(sfzRes.mono, start, 2400) > 0.01);
        assert.equal(dominantFreq(sfzRes.mono, start, 2400, [other, expected]).freq, expected);
      }
      assert.ok(segmentRms(sfzRes.mono, 24000, 3600) > 0.01, 'MIDI 60 should be audible');
      assert.ok(segmentRms(sfzRes.mono, 36000, 3600) > 0.01, 'MIDI 61 should be audible');
      assert.ok(segmentRms(sfzRes.mono, 60000, 4800) === 0, 'MIDI 64 should be silent');
      const d60 = dominantFreq(sfzRes.mono, 24000 + 240, 2400, [300, 600]);
      const d61 = dominantFreq(sfzRes.mono, 36000 + 240, 2400, [300, 600 * Math.pow(2, -1 / 12)]);
      assert.equal(d60.freq, 300, `MIDI 60 expected 300 Hz, got ${JSON.stringify(d60)}`);
        assert.equal(d61.freq, 600 * Math.pow(2, -1 / 12), `MIDI 61 expected hi zone (~566 Hz), got ${JSON.stringify(d61)}`);

      return {
        diff,
        cpu: {
          sfz: { cpuMs: sfzRes.cpuMs, wallMs: sfzRes.wallMs, compileMs: sfzRes.compileMs, renderMs: sfzRes.renderMs },
          zones: { cpuMs: zoneRes.cpuMs, wallMs: zoneRes.wallMs, compileMs: zoneRes.compileMs, renderMs: zoneRes.renderMs },
        },
        peak: { sfz: sfzRes.peak, zones: zoneRes.peak },
      };
    });

    // 3b. Velocity boundaries + volumeDb + MIDI quantization / f32 narrowing difference
    check('cli_velocity_boundaries_and_quantization', () => {
      const sfzText = [
        '<region> key=60 lovel=1 hivel=63 volume=-6 sample=soft.wav',
        '<region> key=60 lovel=64 hivel=127 volume=0 sample=hard.wav',
        '',
      ].join('\n');
      fs.writeFileSync(path.join(samplesDir, 'vel/vel.sfz'), sfzText);

      // shared/daw.js .notes() preserves full f64 precision, and rust/src/render_plan.rs:782 narrows
      // Event.gain to f32. Continuous WAV zones align endpoint matching to f32 precision (#35), so
      // both f32-matched and strict f64 63/127 and 64/127 bounds produce audible parity with SFZ,
      // while SFZ keeps exact f64 MIDI handling and real gaps (e.g. 63.6/127) remain silent on zones.
      const quantizedNotes = [
        { beat: 0.0, dur: 0.25, note: 'c4', vel: 63 / 127 },
        { beat: 0.5, dur: 0.25, note: 'c4', vel: 64 / 127 },
        { beat: 1.0, dur: 0.25, note: 'c4', vel: 1.0 },
      ];
      const zonesCfgF32 = [
        { file: 'vel/soft.wav', low: 60, high: 60, root: 60, minVelocity: Math.fround(1 / 127), maxVelocity: Math.fround(63 / 127), volumeDb: -6 },
        { file: 'vel/hard.wav', low: 60, high: 60, root: 60, minVelocity: Math.fround(64 / 127), maxVelocity: 1.0, volumeDb: 0 },
      ];
      const zonesCfgStrict = [
        { file: 'vel/soft.wav', low: 60, high: 60, root: 60, minVelocity: 1 / 127, maxVelocity: 63 / 127, volumeDb: -6 },
        { file: 'vel/hard.wav', low: 60, high: 60, root: 60, minVelocity: 64 / 127, maxVelocity: 1.0, volumeDb: 0 },
      ];
      const sfzExact = runHemRender({
        tmpDir: tmpRoot,
        samplesDir,
        name: 'vel_sfz_exact',
        script: makeDawSong({ title: 'vel-sfz', sampler: { sfz: 'vel/vel.sfz' }, notes: quantizedNotes }),
      });
      const zoneExact = runHemRender({
        tmpDir: tmpRoot,
        samplesDir,
        name: 'vel_zones_exact',
        script: makeDawSong({ title: 'vel-zones', sampler: { zones: zonesCfgF32 }, notes: quantizedNotes }),
      });
      assert.equal(sfzExact.ok, true, sfzExact.stderr);
      assert.equal(zoneExact.ok, true, zoneExact.stderr);
      const exactDiff = comparePcm16(sfzExact.pcm, zoneExact.pcm);
      assert.ok(exactDiff.maxLsb <= 1, `expected quantized vel SFZ vs zones <= 1 LSB, got ${exactDiff.maxLsb}`);

      // Both SFZ and f32-matched zones must be audible at both boundary notes (frames 240 and 12240).
      const zoneRms63 = segmentRms(zoneExact.mono, 240, 2400);
      const zoneRms64 = segmentRms(zoneExact.mono, 12000 + 240, 2400);
      assert.ok(zoneRms63 > 0.01, `zones should play vel=63/127 at frame 240 (rms=${zoneRms63})`);
      assert.ok(zoneRms64 > 0.01, `zones should play vel=64/127 at frame 12240 (rms=${zoneRms64})`);
      assert.equal(dominantFreq(sfzExact.mono, 240, 2400, [250, 750]).freq, 250);
      assert.equal(dominantFreq(sfzExact.mono, 12000 + 240, 2400, [250, 750]).freq, 750);
      assert.equal(dominantFreq(zoneExact.mono, 240, 2400, [250, 750]).freq, 250);
      assert.equal(dominantFreq(zoneExact.mono, 12000 + 240, 2400, [250, 750]).freq, 750);

      // Strict f64 bounds (matching acoustic.rs lo/127, hi/127) must match exact 63/127, 64/127,
      // and 1.0 audibly at <= 1 LSB parity with SFZ after aligning continuous endpoints to f32 (#35).
      const strictBoundary = runHemRender({
        tmpDir: tmpRoot,
        samplesDir,
        name: 'vel_zones_strict_boundary',
        script: makeDawSong({ title: 'vel-zones-strict-boundary', sampler: { zones: zonesCfgStrict }, notes: quantizedNotes }),
      });
      assert.equal(strictBoundary.ok, true, strictBoundary.stderr);
      const strictBoundaryDiff = comparePcm16(sfzExact.pcm, strictBoundary.pcm);
      assert.ok(strictBoundaryDiff.maxLsb <= 1, `expected strict f64 boundary SFZ vs zones <= 1 LSB, got ${strictBoundaryDiff.maxLsb}`);
      const strictRms63 = segmentRms(strictBoundary.mono, 240, 2400);
      const strictRms64 = segmentRms(strictBoundary.mono, 12000 + 240, 2400);
      const strictRms127 = segmentRms(strictBoundary.mono, 24000 + 240, 2400);
      assert.ok(strictRms63 > 0.01, `strict f64 zones should play vel=63/127 at frame 240 (rms=${strictRms63})`);
      assert.ok(strictRms64 > 0.01, `strict f64 zones should play vel=64/127 at frame 12240 (rms=${strictRms64})`);
      assert.ok(strictRms127 > 0.01, `vel=1.0 should remain audible on strict f64 zones (rms=${strictRms127})`);
      assert.equal(dominantFreq(strictBoundary.mono, 240, 2400, [250, 750]).freq, 250);
      assert.equal(dominantFreq(strictBoundary.mono, 12000 + 240, 2400, [250, 750]).freq, 750);

      const interiorNotes = [
        { beat: 0.0, dur: 0.25, note: 'c4', vel: 62 / 127 },
        { beat: 0.5, dur: 0.25, note: 'c4', vel: 65 / 127 },
        { beat: 1.0, dur: 0.25, note: 'c4', vel: 1.0 },
      ];
      const sfzInterior = runHemRender({
        tmpDir: tmpRoot,
        samplesDir,
        name: 'vel_sfz_interior',
        script: makeDawSong({ title: 'vel-sfz-interior', sampler: { sfz: 'vel/vel.sfz' }, notes: interiorNotes }),
      });
      const zoneInterior = runHemRender({
        tmpDir: tmpRoot,
        samplesDir,
        name: 'vel_zones_interior',
        script: makeDawSong({ title: 'vel-zones-interior', sampler: { zones: zonesCfgStrict }, notes: interiorNotes }),
      });
      assert.equal(sfzInterior.ok, true, sfzInterior.stderr);
      assert.equal(zoneInterior.ok, true, zoneInterior.stderr);
      const interiorDiff = comparePcm16(sfzInterior.pcm, zoneInterior.pcm);
      for (const [frame, freq] of [[240, 250], [12240, 750], [24240, 750]]) {
        assert.ok(segmentRms(zoneInterior.mono, frame, 2400) > 0.01);
        assert.equal(dominantFreq(zoneInterior.mono, frame, 2400, [250, 750]).freq, freq);
      }
      assert.ok(interiorDiff.maxLsb <= 1, `expected interior vel SFZ vs strict zones <= 1 LSB, got ${interiorDiff.maxLsb}`);

      // Discriminate continuous vs MIDI-quantized velocity gap: 63.6 / 127 lies strictly between
      // f32(63/127) and f32(64/127) -> zones (continuous) drops it (silent), sfz rounds to 64 -> hard.wav.
      const gapNote = [{ beat: 0.0, dur: 0.25, note: 'c4', vel: 63.6 / 127 }];
      const sfzGap = runHemRender({
        tmpDir: tmpRoot,
        samplesDir,
        name: 'vel_sfz_gap',
        script: makeDawSong({ title: 'vel-sfz-gap', sampler: { sfz: 'vel/vel.sfz' }, notes: gapNote }),
      });
      const zoneGap = runHemRender({
        tmpDir: tmpRoot,
        samplesDir,
        name: 'vel_zones_gap',
        allowSilence: true,
        script: makeDawSong({ title: 'vel-zones-gap', sampler: { zones: zonesCfgStrict }, notes: gapNote }),
      });
      assert.equal(sfzGap.ok, true, sfzGap.stderr);
      assert.equal(zoneGap.ok, true, zoneGap.stderr);
      const sfzGapRms = segmentRms(sfzGap.mono, 240, 2400);
      const zoneGapRms = segmentRms(zoneGap.mono, 240, 2400);
      assert.equal(dominantFreq(sfzGap.mono, 240, 2400, [250, 750]).freq, 750);
      assert.ok(sfzGapRms > 0.01, `SFZ should round 63.6/127 -> 64/127 and play hard.wav (rms=${sfzGapRms})`);
      assert.equal(zoneGapRms, 0, `zones (continuous) should miss gap (63/127, 64/127) (rms=${zoneGapRms})`);

      return {
        exactQuantizedDiff: exactDiff,
        zonesF32BoundaryRms: { v63: round(zoneRms63, 6), v64: round(zoneRms64, 6) },
        strictF64BoundaryDiff: strictBoundaryDiff,
        strictF64BoundaryParityRms: { v63: round(strictRms63, 6), v64: round(strictRms64, 6), v127: round(strictRms127, 6) },
        interiorStrictDiff: interiorDiff,
        gapVelocity: round(63.6 / 127, 6),
        sfzGapRms: round(sfzGapRms, 6),
        zonesGapRms: round(zoneGapRms, 6),
        cpu: {
          sfz: { cpuMs: sfzExact.cpuMs, wallMs: sfzExact.wallMs, renderMs: sfzExact.renderMs },
          zones: { cpuMs: zoneExact.cpuMs, wallMs: zoneExact.wallMs, renderMs: zoneExact.renderMs },
        },
      };
    });

    // 3c. Round robin: out-of-order seq_position sorting + per-note independence
    check('cli_round_robin_sfz_vs_zones', () => {
      const sfzText = [
        '<group> key=60 seq_length=3',
        '<region> seq_position=2 sample=rr2.wav',
        '<region> seq_position=3 sample=rr3.wav',
        '<region> seq_position=1 sample=rr1.wav',
        '<group> key=62 seq_length=3',
        '<region> seq_position=1 sample=rr1.wav',
        '<region> seq_position=2 sample=rr2.wav',
        '<region> seq_position=3 sample=rr3.wav',
        '',
      ].join('\n');
      fs.writeFileSync(path.join(samplesDir, 'rr/rr.sfz'), sfzText);

      const notes = [
        { beat: 0.0, dur: 0.25, note: 'c4', vel: 1.0 }, // rr1 (300 Hz)
        { beat: 0.5, dur: 0.25, note: 'd4', vel: 1.0 }, // rr1 on D4 (independent per MIDI note)
        { beat: 1.0, dur: 0.25, note: 'c4', vel: 1.0 }, // rr2 (500 Hz)
        { beat: 1.5, dur: 0.25, note: 'c4', vel: 1.0 }, // rr3 (800 Hz)
        { beat: 2.0, dur: 0.25, note: 'c4', vel: 1.0 }, // rr1 (300 Hz wrap)
      ];
      const sfzRes = runHemRender({
        tmpDir: tmpRoot,
        samplesDir,
        name: 'rr_sfz',
        script: makeDawSong({ title: 'rr-sfz', sampler: { sfz: 'rr/rr.sfz' }, notes }),
      });
      const zoneRes = runHemRender({
        tmpDir: tmpRoot,
        samplesDir,
        name: 'rr_zones',
        script: makeDawSong({
          title: 'rr-zones',
          sampler: {
            zones: [
              { file: 'rr/rr1.wav', low: 60, high: 60, root: 60, roundRobin: 3 },
              { file: 'rr/rr1.wav', low: 62, high: 62, root: 62, roundRobin: 3 },
              { file: 'rr/rr2.wav', low: 60, high: 60, root: 60, roundRobin: 3 },
              { file: 'rr/rr2.wav', low: 62, high: 62, root: 62, roundRobin: 3 },
              { file: 'rr/rr3.wav', low: 60, high: 60, root: 60, roundRobin: 3 },
              { file: 'rr/rr3.wav', low: 62, high: 62, root: 62, roundRobin: 3 },
            ],
          },
          notes,
        }),
      });
      assert.equal(sfzRes.ok, true, sfzRes.stderr);
      assert.equal(zoneRes.ok, true, zoneRes.stderr);
      const diff = comparePcm16(sfzRes.pcm, zoneRes.pcm);
      assert.equal(diff.maxLsb, 0, `round-robin SFZ vs zones mismatch: maxLsb=${diff.maxLsb} at ${diff.maxAt}`);

      const c4Order = [
        dominantFreq(sfzRes.mono, 240, 2400, [300, 500, 800]).freq,
        dominantFreq(sfzRes.mono, 24000 + 240, 2400, [300, 500, 800]).freq,
        dominantFreq(sfzRes.mono, 36000 + 240, 2400, [300, 500, 800]).freq,
        dominantFreq(sfzRes.mono, 48000 + 240, 2400, [300, 500, 800]).freq,
      ];
      assert.deepEqual(c4Order, [300, 500, 800, 300], `unexpected C4 RR sequence: ${c4Order}`);
      const d4First = dominantFreq(sfzRes.mono, 12000 + 240, 2400, [300, 500, 800]).freq;
      assert.equal(d4First, 300, `expected D4 independent RR start at 300 Hz, got ${d4First}`);

      return {
        diff,
        c4Order,
        d4First,
        cpu: {
          sfz: { cpuMs: sfzRes.cpuMs, wallMs: sfzRes.wallMs, renderMs: sfzRes.renderMs },
          zones: { cpuMs: zoneRes.cpuMs, wallMs: zoneRes.wallMs, renderMs: zoneRes.renderMs },
        },
      };
    });

    // 3d. Loops: production `zones` supports loop/loopStart/pingPong; SFZ ignores loop opcodes
    check('cli_loops_zones_vs_sfz_limitation', () => {
      fs.writeFileSync(
        path.join(samplesDir, 'loop/loop.sfz'),
        '<region> key=60 loop_mode=loop_continuous loop_start=64 loop_end=255 sample=tone.wav\n',
      );
      const notes = [{ beat: 0.0, dur: 0.3, note: 'c4', vel: 1.0 }]; // 0.15 s = 7200 frames >> 256-frame wav
      const oneShot = runHemRender({
        tmpDir: tmpRoot,
        samplesDir,
        name: 'loop_oneshot',
        script: makeDawSong({
          title: 'loop-oneshot',
          sampler: { zones: [{ file: 'loop/tone.wav', low: 60, high: 60, root: 60, loop: false }] },
          notes,
        }),
      });
      const sfzLoop = runHemRender({
        tmpDir: tmpRoot,
        samplesDir,
        name: 'loop_sfz',
        script: makeDawSong({ title: 'loop-sfz', sampler: { sfz: 'loop/loop.sfz' }, notes }),
      });
      const fwdLoop = runHemRender({
        tmpDir: tmpRoot,
        samplesDir,
        name: 'loop_fwd',
        script: makeDawSong({
          title: 'loop-fwd',
          sampler: { zones: [{ file: 'loop/tone.wav', low: 60, high: 60, root: 60, loop: true, loopStart: 64 }] },
          notes,
        }),
      });
      const ppLoop = runHemRender({
        tmpDir: tmpRoot,
        samplesDir,
        name: 'loop_pingpong',
        script: makeDawSong({
          title: 'loop-pp',
          sampler: { zones: [{ file: 'loop/tone.wav', low: 60, high: 60, root: 60, loop: true, loopStart: 64, pingPong: true }] },
          notes,
        }),
      });
      for (const r of [oneShot, sfzLoop, fwdLoop, ppLoop]) assert.equal(r.ok, true, r.stderr);

      // Confirm SFZ currently drops loop opcodes (exact match to one-shot).
      const sfzVsOneShot = comparePcm16(sfzLoop.pcm, oneShot.pcm);
      assert.equal(sfzVsOneShot.maxLsb, 0, 'expected SFZ render to match one-shot because hem_sfz omits loop opcodes');

      // Confirm one-shot is silent after frame 256 while forward and ping-pong sustain cleanly.
      const tailOneShotRms = segmentRms(oneShot.mono, 1024, 4096);
      const tailFwdRms = segmentRms(fwdLoop.mono, 1024, 4096);
      const tailPpRms = segmentRms(ppLoop.mono, 1024, 4096);
      assert.equal(tailOneShotRms, 0, `expected silent tail on one-shot, got ${tailOneShotRms}`);
      assert.ok(tailFwdRms > 0.05, `expected sustained tail on forward loop, got ${tailFwdRms}`);
      assert.ok(tailPpRms > 0.05, `expected sustained tail on ping-pong loop, got ${tailPpRms}`);

      // Forward and ping-pong must differ once past the first loop endpoint (frame 256).
      const fwdVsPpTail = comparePcm16(
        fwdLoop.pcm.subarray(512 * 2, 4096 * 2),
        ppLoop.pcm.subarray(512 * 2, 4096 * 2),
      );
      assert.ok(fwdVsPpTail.diffSamples > 1000, 'forward and ping-pong loop tails should differ');

      return {
        sfzMatchesOneShotMaxLsb: sfzVsOneShot.maxLsb,
        sfzLoopSupported: false,
        tailRms: { oneShot: round(tailOneShotRms, 6), forward: round(tailFwdRms, 6), pingPong: round(tailPpRms, 6) },
        fwdVsPpTailDiffSamples: fwdVsPpTail.diffSamples,
        cpu: {
          processCpuMs: [oneShot, sfzLoop, fwdLoop, ppLoop].map(r => r.cpuMs),
          oneShotMs: oneShot.renderMs,
          sfzMs: sfzLoop.renderMs,
          forwardMs: fwdLoop.renderMs,
          pingPongMs: ppLoop.renderMs,
        },
      };
    });

    // 3e. Production CLI `default_path` migration cases (#15)
    check('cli_default_path_migration_issue15', () => {
      const notes = [{ beat: 0.0, dur: 0.25, note: 'c4', vel: 1.0 }];
      const zoneRef = runHemRender({
        tmpDir: tmpRoot,
        samplesDir,
        name: 'dp_zones_ref',
        script: makeDawSong({
          title: 'dp-ref',
          sampler: { zones: [{ file: 'kit/hit.wav', low: 60, high: 60, root: 60 }] },
          notes,
        }),
      });
      assert.equal(zoneRef.ok, true, zoneRef.stderr);

      const portable = {};
      for (const [label, prefix] of [['slash', 'kit/'], ['backslash', 'kit\\']]) {
        const rel = `dp_${label}.sfz`;
        fs.writeFileSync(path.join(samplesDir, rel), `<control> default_path=${prefix}\n<region> key=60 sample=hit.wav\n`);
        const r = runHemRender({
          tmpDir: tmpRoot,
          samplesDir,
          name: `dp_${label}`,
          script: makeDawSong({ title: `dp-${label}`, sampler: { sfz: rel }, notes }),
        });
        assert.equal(r.ok, true, `default_path=${prefix} failed: ${r.stderr}`);
        const d = comparePcm16(r.pcm, zoneRef.pcm);
        assert.equal(d.maxLsb, 0, `default_path=${prefix} PCM mismatch: ${d.maxLsb}`);
        portable[label] = { ok: true, maxLsb: d.maxLsb, renderMs: r.renderMs };
      }

      // Ambiguous legacy prefix `kit` (no trailing slash): works on 0.0.23, fails cleanly on 0.0.25+/0.0.30 when kithit.wav is absent.
      fs.writeFileSync(path.join(samplesDir, 'dp_noslash.sfz'), '<control> default_path=kit\n<region> key=60 sample=hit.wav\n');
      const noSlash = runHemRender({
        tmpDir: tmpRoot,
        samplesDir,
        name: 'dp_noslash',
        script: makeDawSong({ title: 'dp-noslash', sampler: { sfz: 'dp_noslash.sfz' }, notes }),
      });
      let noSlashInfo;
      if (noSlash.ok) {
        const d = comparePcm16(noSlash.pcm, zoneRef.pcm);
        assert.equal(d.maxLsb, 0, `default_path=kit auto-slash PCM mismatch: maxLsb=${d.maxLsb}`);
        noSlashInfo = { ok: true, behavior: 'blood-0.0.23-auto-slash', maxLsb: d.maxLsb };
      } else {
        assert.match(
          noSlash.stderr,
          /RenderPlanError:\s*channels\[\d+\]\.params\.sampler\.zones\[0\]\.file:.*(?:No such file or directory|cannot find|not found|kithit\.wav)/i,
          `unexpected default_path=kit failure stderr: ${noSlash.stderr}`,
        );
        noSlashInfo = { ok: false, behavior: 'blood-0.0.25+-literal-concat-missing', stderr: noSlash.stderr.slice(0, 200) };
      }

      // Traversal prefix `../` must always be rejected by SFZ/traversal validation (not an unrelated error).
      fs.writeFileSync(path.join(samplesDir, 'dp_escape.sfz'), '<control> default_path=../\n<region> key=60 sample=hit.wav\n');
      const escape = runHemRender({
        tmpDir: tmpRoot,
        samplesDir,
        name: 'dp_escape',
        allowSilence: true,
        script: makeDawSong({ title: 'dp-escape', sampler: { sfz: 'dp_escape.sfz' }, notes }),
      });
      assert.equal(escape.ok, false, 'default_path=../ must be rejected by hem render');
      assert.ok(typeof escape.status === 'number' && escape.status !== 0, `expected nonzero exit status for default_path=../, got ${escape.status}`);
      assert.match(
        escape.stderr,
        /SFZ requires 1\.\.96 regions|SFZ requires relative WAV samples|outside sample library|SFZ parse failed|path traversal/i,
        `expected SFZ/traversal rejection stderr for default_path=../, got: ${escape.stderr}`,
      );

      return { portable, noSlash: noSlashInfo, traversalRejected: true, traversalStderr: escape.stderr.slice(0, 200) };
    });
  }
} finally {
  if (!KEEP_TMP) {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  } else {
    console.log(`[KEEP_TMP] preserved ${tmpRoot}`);
  }
}

report.failed = failed;
if (OPTS.jsonOut) {
  writeJsonAtomic(OPTS.jsonOut, report);
}
if (failed > 0) {
  console.error(`\nIssue #28 SFZ comparison finished with ${failed} failure(s).`);
  process.exit(1);
}
console.log('\nIssue #28 SFZ comparison checks passed.');
