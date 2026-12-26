#!/usr/bin/env node
// tests/issue-13/run.mjs — Phase-preserving .s16le discovery, metadata, and validation (issue #13).
// Tests actual MCP discovery (tools/list, engine_info, hemiola_guide, song_validate),
// MCP song_script/song_render, and hem pack --strict against synthetic assets in an isolated root.
// No builds, no private audio, no network, no shared daemons.
//
// Usage:
//   HEM_BIN=/path/to/hem node tests/issue-13/run.mjs
// Optional env:
//   OUT_JSON=/path/to/results.json

import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const SR = 48_000;
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(process.env.HEMIOLA_ROOT || path.resolve(here, '../..'));

function resolveHemBin() {
  if (process.env.HEM_BIN) return path.resolve(process.env.HEM_BIN);
  const rel = path.join(root, 'rust/target/release/hem');
  if (fs.existsSync(rel)) return rel;
  const dbg = path.join(root, 'rust/target/debug/hem');
  if (fs.existsSync(dbg)) return dbg;
  throw new Error('hem binary not found; set HEM_BIN or build rust/target/release/hem');
}

const hemBin = resolveHemBin();
const cacheBase = process.env.TMPDIR && fs.existsSync(process.env.TMPDIR)
  ? process.env.TMPDIR
  : path.join(os.homedir(), '.cache');
fs.mkdirSync(cacheBase, { recursive: true });
const workDir = fs.mkdtempSync(path.join(cacheBase, 'hem13.'));
const samplesDir = path.join(workDir, 'samples');
const outDir = path.join(workDir, 'out');
fs.mkdirSync(samplesDir, { recursive: true });
fs.mkdirSync(outDir, { recursive: true });

const sockPath = path.join(workDir, 'd.sock');
const hemEnv = {
  ...process.env,
  HEMIOLA_ROOT: root,
  TMPDIR: workDir,
  SB_DAEMON_SOCK: sockPath,
  HEMIOLA_SAMPLES: samplesDir,
};

function makeToneS16le(frames = 4800, freqHz = 440, amp = 0.5) {
  const buf = Buffer.alloc(frames * 2);
  for (let i = 0; i < frames; i++) {
    const s = Math.max(-1, Math.min(1, amp * Math.sin((2 * Math.PI * freqHz * i) / SR)));
    buf.writeInt16LE(Math.round(s * 32767), i * 2);
  }
  return buf;
}

function makeProjectSource({
  sampler,
  notes = [{ beat: 0, dur: 0.5, note: 'c4', vel: 0.9 }],
  tune = undefined,
  durationSec = 0.25,
} = {}) {
  const chOpts = { preset: 'bell', sampler };
  if (tune !== undefined) chOpts.tune = tune;
  return `// @hemiola 2
const p = daw.project({ title: 'issue-13', tempo: 120, bars: 1, durationSec: ${durationSec} });
p.channel('x', ${JSON.stringify(chOpts)});
p.clip(p.pattern('probe', { bars: 1 }).notes('x', ${JSON.stringify(notes)}), { bar: 0 });
`;
}

function runHem(args) {
  return spawnSync(hemBin, args, {
    cwd: root,
    env: hemEnv,
    encoding: 'utf8',
    timeout: 30_000,
  });
}

function packProject(label, source) {
  const srcPath = path.join(workDir, `${label}.js`);
  const hmpPath = path.join(outDir, `${label}.hmp2`);
  fs.writeFileSync(srcPath, source);
  const res = runHem(['pack', srcPath, '--strict', '-o', hmpPath]);
  return { status: res.status, stdout: res.stdout, stderr: res.stderr, hmpPath };
}

function startMcp() {
  const proc = spawn(hemBin, ['mcp'], {
    cwd: root,
    env: hemEnv,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const rl = readline.createInterface({ input: proc.stdout });
  const pending = new Map();
  let stderr = '';
  proc.stderr.on('data', (chunk) => {
    stderr += chunk.toString();
  });
  rl.on('line', (line) => {
    if (!line.trim()) return;
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      return;
    }
    if (msg.id !== undefined && pending.has(msg.id)) {
      const { resolve, timer } = pending.get(msg.id);
      clearTimeout(timer);
      pending.delete(msg.id);
      resolve(msg);
    }
  });

  let nextId = 1;
  const request = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`MCP timeout for ${method}; stderr=${stderr.slice(-300)}`));
      }, 20_000);
      pending.set(id, { resolve, timer });
      proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });

  const notify = (method, params = {}) => {
    proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method, params })}\n`);
  };

  const callTool = async (name, args = {}) => {
    const resp = await request('tools/call', { name, arguments: args });
    assert.ok(resp.result, `tools/call ${name} missing result: ${JSON.stringify(resp)}`);
    const text = resp.result.content?.[0]?.text ?? '{}';
    return {
      isError: resp.result.isError === true,
      payload: JSON.parse(text),
      raw: resp,
    };
  };

  const close = () => {
    try {
      proc.stdin.end();
    } catch {}
    try {
      rl.close();
    } catch {}
    try {
      proc.kill('SIGTERM');
    } catch {}
  };

  return { request, notify, callTool, close, getStderr: () => stderr };
}

function assertPhasePreservingContract(pp, label) {
  assert.ok(pp && typeof pp === 'object', `${label}: missing phasePreserving`);
  assert.equal(pp.samplerKey, 'spectral', `${label}: samplerKey`);
  assert.equal(pp.extension, '.s16le', `${label}: extension`);
  assert.equal(pp.sampleRate, 48_000, `${label}: sampleRate`);
  assert.equal(pp.channels, 1, `${label}: channels`);
  assert.equal(pp.encoding, 's16le', `${label}: encoding`);
  assert.equal(pp.requiresSourceAudio, true, `${label}: requiresSourceAudio`);
  assert.equal(pp.independentSynthesis, false, `${label}: independentSynthesis`);
  assert.deepEqual(pp.allowedKeys, ['spectral', 'floor', 'cutoffHz'], `${label}: allowedKeys`);
  assert.equal(pp.params.floor.default, 0.2, `${label}: floor.default`);
  assert.deepEqual(pp.params.floor.range, [0.0, 10.0], `${label}: floor.range`);
  assert.equal(pp.params.cutoffHz.default, 11_200.0, `${label}: cutoffHz.default`);
  assert.deepEqual(pp.params.cutoffHz.range, [100.0, 24_000.0], `${label}: cutoffHz.range`);
  assert.deepEqual(pp.gain.range, [0.0, 1.25], `${label}: gain.range`);
  assert.equal(pp.gain.scale, 'linear', `${label}: gain.scale`);
  assert.equal(pp.gain.samplerGainKey, false, `${label}: gain.samplerGainKey`);
  assert.equal(pp.trigger.count, 1, `${label}: trigger.count`);
  assert.equal(pp.trigger.note, 'C4', `${label}: trigger.note`);
  assert.equal(pp.trigger.freqHz, 261.62558, `${label}: trigger.freqHz`);
  assert.equal(pp.trigger.freqToleranceHz, 0.05, `${label}: trigger.freqToleranceHz`);
  assert.equal(pp.trigger.tuneSemitones, 0.0, `${label}: trigger.tuneSemitones`);
  assert.equal(pp.synthMix, 0.0, `${label}: synthMix`);
  assert.equal(pp.stft.fftSize, 2048, `${label}: stft.fftSize`);
  assert.equal(pp.stft.hopSize, 256, `${label}: stft.hopSize`);
  assert.equal(pp.stft.overlapSum, 3.0, `${label}: stft.overlapSum`);
  assert.equal(pp.limits.minBytes, 2, `${label}: limits.minBytes`);
  assert.equal(pp.limits.byteAlignment, 2, `${label}: limits.byteAlignment`);
  assert.equal(pp.limits.maxBytes, 64_000_000, `${label}: limits.maxBytes`);
  assert.equal(pp.limits.maxAssetFrames, 32_000_000, `${label}: limits.maxAssetFrames`);
  assert.equal(pp.limits.maxProjectSpectralFrames, 64_000_000, `${label}: limits.maxProjectSpectralFrames`);
  assert.equal(pp.distinctionFromHsp1.hsp1.extension, '.hsp', `${label}: hsp1.extension`);
  assert.equal(pp.distinctionFromHsp1.hsp1.containsWaveform, false, `${label}: hsp1.containsWaveform`);
  assert.equal(pp.distinctionFromHsp1.hsp1.maxBytes, 25_165_824, `${label}: hsp1.maxBytes`);
  assert.equal(pp.distinctionFromHsp1.hsp1.maxRows, 90_000, `${label}: hsp1.maxRows`);
  assert.deepEqual(
    pp.distinctionFromHsp1.hsp1.allowedKeys,
    ['spectral', 'side', 'noise', 'width', 'tilt'],
    `${label}: hsp1.allowedKeys`,
  );
  assert.ok(String(pp.validationStage).includes('song_validate'), `${label}: validationStage`);
}

// Create synthetic assets under isolated sampleRoot (and one outside for traversal test).
const tonePath = path.join(samplesDir, 'tone.s16le');
fs.writeFileSync(tonePath, makeToneS16le(4800, 440, 0.5));
fs.writeFileSync(path.join(samplesDir, 'empty.s16le'), Buffer.alloc(0));
fs.writeFileSync(path.join(samplesDir, 'odd.s16le'), Buffer.from([0, 1, 2]));
fs.writeFileSync(path.join(samplesDir, '.s16le'), Buffer.from([0, 0, 0, 0]));
fs.mkdirSync(path.join(samplesDir, 'dir.s16le'));
const escapePath = path.join(workDir, 'escape.s16le');
fs.writeFileSync(escapePath, makeToneS16le(480, 440, 0.5));
const symlinkPath = path.join(samplesDir, 'link.s16le');
let symlinkCreated = false;
try {
  fs.symlinkSync(tonePath, symlinkPath);
  symlinkCreated = true;
} catch {
  // Some filesystems may disallow symlinks; handled explicitly in results.
}

const results = {
  discovery: {},
  valid: {},
  malformedPackCases: [],
  mcpMalformedScript: {},
};

const launch = runHem(['daemon','start']);
assert.equal(launch.status, 0, launch.stderr);
const owner = JSON.parse(launch.stdout);
assert.ok(owner.started && owner.sock === sockPath && owner.pid > 0);
const mcp = startMcp();
try {
  const init = await mcp.request('initialize', {
    protocolVersion: '2024-11-05',
    capabilities: {},
    clientInfo: { name: 'issue-13-test', version: '1.0' },
  });
  assert.equal(init.result?.serverInfo?.name, 'hemiola', 'MCP initialize');
  mcp.notify('notifications/initialized');

  const toolList = await mcp.request('tools/list');
  const engineTool = toolList.result.tools.find((t) => t.name === 'engine_info');
  assert.ok(engineTool, 'tools/list contains engine_info');
  assert.ok(engineTool.description.includes('phasePreserving'), 'engine_info desc phasePreserving');
  assert.ok(engineTool.description.includes('.s16le'), 'engine_info desc .s16le');
  assert.ok(engineTool.description.includes('HSP1'), 'engine_info desc HSP1');
  results.discovery.toolsListHasContract = true;

  const info = await mcp.callTool('engine_info');
  assert.equal(info.isError, false, 'engine_info succeeds');
  assert.equal(info.payload.protocol, 1, 'existing protocol field preserved');
  assert.equal(info.payload.backend, 'Blood', 'existing backend field preserved');
  assert.equal(info.payload.sampler, 'PCM16 WAV, HSP1, SF2, SFZ, convolution', 'existing sampler string preserved');
  assert.equal(info.payload.catalogVersion, 2, 'existing catalogVersion preserved');
  assert.equal(info.payload.nativeUpdater, true, 'existing nativeUpdater preserved');
  assert.equal(info.payload.compatible, true, 'daemon compatible with engine_info');
  assertPhasePreservingContract(info.payload.phasePreserving, 'engine_info');
  results.discovery.engineInfoCompatible = true;

  const scriptingGuide = await mcp.callTool('hemiola_guide', { topic: 'scripting' });
  assert.equal(scriptingGuide.isError, false, 'hemiola_guide scripting');
  for (const needle of [
    '.s16le',
    'mono 48 kHz',
    'requires source audio',
    'NOT independent instrumental synthesis',
    'floor: default 0.2, range 0..10',
    'cutoffHz: default 11200, range 100..24000',
    '0..1.25',
    '64,000,000',
    'HSP1 (.hsp)',
    '25,165,824',
  ]) {
    assert.ok(scriptingGuide.payload.guide.includes(needle), `scripting guide missing: ${needle}`);
  }
  const mcpGuide = await mcp.callTool('hemiola_guide', { topic: 'mcp' });
  assert.equal(mcpGuide.isError, false, 'hemiola_guide mcp');
  assert.ok(mcpGuide.payload.guide.includes('engine_info'), 'mcp guide lists engine_info');
  assert.ok(mcpGuide.payload.guide.includes('phasePreserving'), 'mcp guide mentions phasePreserving');
  assert.ok(mcpGuide.payload.guide.includes('.s16le'), 'mcp guide mentions .s16le');
  assert.ok(mcpGuide.payload.guide.includes('HSP1'), 'mcp guide mentions HSP1');
  results.discovery.guideVerified = true;

  // Valid .s16le project through song_validate (strict), hem pack --strict, and MCP song_script + song_render.
  const validSource = makeProjectSource({
    sampler: { spectral: 'tone.s16le', floor: 0.2, cutoffHz: 11200 },
  });
  const valOk = await mcp.callTool('song_validate', { source: validSource, strict: true });
  assert.equal(valOk.isError, false, `song_validate valid failed: ${JSON.stringify(valOk.payload)}`);
  assert.equal(valOk.payload.ok, true);
  assert.equal(valOk.payload.format, 'v2');
  assert.deepEqual(valOk.payload.capabilities.ignored, []);
  assertPhasePreservingContract(valOk.payload.capabilities.phasePreserving, 'song_validate');
  assert.deepEqual(
    valOk.payload.capabilities.phasePreserving,
    info.payload.phasePreserving,
    'capabilities.phasePreserving matches engine_info.phasePreserving',
  );

  const validPack = packProject('valid', validSource);
  assert.equal(validPack.status, 0, `valid pack failed: ${validPack.stderr}`);
  const hmp = fs.readFileSync(validPack.hmpPath);
  assert.equal(hmp.subarray(0, 4).toString('ascii'), 'HMP2');
  assert.ok((hmp[6] & 12) !== 0, 'HMP2 includes sample plane flag');
  results.valid.packBytes = hmp.length;

  const appliedValid = await mcp.callTool('song_script', { source: validSource });
  assert.equal(appliedValid.isError, false, `song_script valid failed: ${JSON.stringify(appliedValid.payload)}`);
  const validWav = path.join(outDir, 'valid.wav');
  const renderedValid = await mcp.callTool('song_render', { out: validWav });
  assert.equal(renderedValid.isError, false, `song_render valid failed: ${JSON.stringify(renderedValid.payload)}`);
  assert.ok(fs.existsSync(validWav), 'valid WAV created');
  assert.ok(renderedValid.payload.peak > 0.05, `valid render peak too low: ${renderedValid.payload.peak}`);
  results.valid.renderPeak = renderedValid.payload.peak;
  const cold = appliedValid.payload.sampleCache.spectral;
  const warm = renderedValid.payload.sampleCache.spectral;
  assert.equal(cold.transforms, 1);
  assert.equal(warm.transforms, 0);
  assert.equal(warm.reused, 1);
  fs.writeFileSync(tonePath, makeToneS16le(4800, 660, 0.5));
  const changed = await mcp.callTool('song_render', { out: path.join(outDir,'changed.wav') });
  assert.equal(changed.isError, false, JSON.stringify(changed.payload));
  assert.equal(changed.payload.sampleCache.spectral.transforms, 1);
  assert.ok(!fs.readFileSync(validWav).equals(fs.readFileSync(path.join(outDir,'changed.wav'))));
  results.cache = {cold, warm, changed: changed.payload.sampleCache.spectral};
  fs.writeFileSync(tonePath, Buffer.alloc(3));
  const invalid = await mcp.callTool('song_render', {out:path.join(outDir,'invalid.wav')});
  assert.equal(invalid.isError, true);
  assert.match(JSON.stringify(invalid.payload), /invalid mono PCM16 length/i);
  fs.writeFileSync(tonePath, makeToneS16le());

  // v2 compilation includes plan packing even without a render.
  const missingSrc = makeProjectSource({ sampler: { spectral: 'missing.s16le' } });
  const valMissing = await mcp.callTool('song_validate', { source: missingSrc, strict: true });
  assert.equal(valMissing.isError, true);
  assert.match(JSON.stringify(valMissing.payload), /not a spectral file/i);
  results.discovery.songValidateChecksAssets = true;

  // Malformed assets & parameters through real hem pack --strict (spectral::load & spectral::render).
  const cases = [
    { name: 'empty', sampler: { spectral: 'empty.s16le' }, expect: /invalid mono PCM16 length/i },
    { name: 'odd_length', sampler: { spectral: 'odd.s16le' }, expect: /invalid mono PCM16 length/i },
    { name: 'bare_ext', sampler: { spectral: '.s16le' }, expect: /expected relative \.hsp or \.s16le path/i },
    { name: 'traversal', sampler: { spectral: '../escape.s16le' }, expect: /invalid spectral path/i },
    { name: 'absolute_path', sampler: { spectral: escapePath }, expect: /invalid spectral path/i },
    { name: 'directory', sampler: { spectral: 'dir.s16le' }, expect: /not a spectral file/i },
    { name: 'missing', sampler: { spectral: 'missing.s16le' }, expect: /not a spectral file/i },
    { name: 'unknown_side', sampler: { spectral: 'tone.s16le', side: 'left' }, expect: /unknown key 'side'/i },
    { name: 'unknown_noise', sampler: { spectral: 'tone.s16le', noise: 0.5 }, expect: /unknown key 'noise'/i },
    { name: 'unknown_width', sampler: { spectral: 'tone.s16le', width: 0.5 }, expect: /unknown key 'width'/i },
    { name: 'unknown_tilt', sampler: { spectral: 'tone.s16le', tilt: 0 }, expect: /unknown key 'tilt'/i },
    { name: 'unknown_gain', sampler: { spectral: 'tone.s16le', gain: 0.5 }, expect: /unknown key 'gain'/i },
    { name: 'floor_neg', sampler: { spectral: 'tone.s16le', floor: -0.1 }, expect: /floor/i },
    { name: 'floor_high', sampler: { spectral: 'tone.s16le', floor: 10.1 }, expect: /floor/i },
    { name: 'cutoff_zero', sampler: { spectral: 'tone.s16le', cutoffHz: 0 }, expect: /cutoffHz/i },
    { name: 'cutoff_low', sampler: { spectral: 'tone.s16le', cutoffHz: 99 }, expect: /cutoffHz/i },
    { name: 'cutoff_high', sampler: { spectral: 'tone.s16le', cutoffHz: 24001 }, expect: /cutoffHz/i },
    { name: 'no_trigger', sampler: { spectral: 'tone.s16le' }, notes: [], expect: /one C4 trigger/i },
    {
      name: 'two_triggers',
      sampler: { spectral: 'tone.s16le' },
      notes: [
        { beat: 0, dur: 0.25, note: 'c4', vel: 0.8 },
        { beat: 0.25, dur: 0.25, note: 'c4', vel: 0.8 },
      ],
      expect: /one untuned C4 trigger/i,
    },
    {
      name: 'wrong_note',
      sampler: { spectral: 'tone.s16le' },
      notes: [{ beat: 0, dur: 0.25, note: 'd4', vel: 0.8 }],
      expect: /one untuned C4 trigger/i,
    },
    {
      name: 'tuned_channel',
      sampler: { spectral: 'tone.s16le' },
      tune: 1,
      expect: /one untuned C4 trigger/i,
    },
  ];
  if (symlinkCreated) {
    cases.push({ name: 'symlink', sampler: { spectral: 'link.s16le' }, expect: /symlink rejected/i });
  }

  for (const c of cases) {
    const src = makeProjectSource({ sampler: c.sampler, notes: c.notes, tune: c.tune });
    const res = packProject(c.name, src);
    assert.notEqual(res.status, 0, `${c.name}: expected pack failure, got status 0`);
    const combined = `${res.stdout}\n${res.stderr}`;
    assert.match(combined, c.expect, `${c.name}: unexpected error output: ${combined.slice(0, 400)}`);
    results.malformedPackCases.push({ name: c.name, rejected: true });
  }

  // Reject malformed sources before mutating the session.
  for (const [label, sampler, expect] of [
    ['odd_s16le', { spectral: 'odd.s16le' }, /invalid mono PCM16 length/i],
    ['traversal', { spectral: '../escape.s16le' }, /invalid spectral path/i],
    ['cutoff_zero', { spectral: 'tone.s16le', cutoffHz: 0 }, /cutoffHz/i],
    ['unknown_side', { spectral: 'tone.s16le', side: 'left' }, /unknown key 'side'/i],
  ]) {
    const src = makeProjectSource({ sampler });
    const scriptRes = await mcp.callTool('song_script', { source: src });
    assert.equal(scriptRes.isError, true, `MCP song_script (${label}) should fail`);
    assert.match(JSON.stringify(scriptRes.payload), expect, `MCP song_script (${label}) error mismatch`);
    results.mcpMalformedScript[label] = true;
  }

  if (process.env.OUT_JSON) {
    fs.writeFileSync(process.env.OUT_JSON, `${JSON.stringify(results, null, 2)}\n`);
  }
  console.log(
    JSON.stringify({
      ok: true,
      symlinkTested: symlinkCreated,
      malformedPackCases: results.malformedPackCases.length,
      mcpMalformedScriptCases: Object.keys(results.mcpMalformedScript).length,
      cache: results.cache,
      validRenderPeak: results.valid.renderPeak,
    }),
  );
} finally {
  mcp.close();
  const status = JSON.parse(runHem(['daemon','status']).stdout);
  assert.equal(status.pid, owner.pid, `Daemon identity changed; retaining ${workDir}`);
  const stop = runHem(['daemon','stop']);
  assert.equal(stop.status, 0, stop.stderr);
  assert.equal(JSON.parse(stop.stdout).stopped, true);
  assert.equal(JSON.parse(runHem(['daemon','status']).stdout).running, false);
  fs.rmSync(workDir, { recursive: true, force: true });
}
