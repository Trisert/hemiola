#!/usr/bin/env bun
// Issue #27: Compact additive render diagnostics on session.render / MCP song_render.
// Verifies separate prepare, render, dsp, write, and cache metrics across cold/warm,
// premaster reuse, sample invalidation, legacy MCP callers, daemon opt-out, and privacy.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const testDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(testDir, '../..');
const hemiolaRoot = path.resolve(process.env.HEMIOLA_ROOT || repoRoot);
const hemBin = path.resolve(
  process.env.HEM_BIN || path.join(hemiolaRoot, 'rust/target/release/hem'),
);

if (!fs.existsSync(hemBin)) {
  throw new Error(`hem binary not found at ${hemBin} (set HEM_BIN to override)`);
}

const baseTmp = process.env.TMPDIR || path.join(os.homedir(), '.cache');
fs.mkdirSync(baseTmp, { recursive: true });
const runDir = fs.mkdtempSync(path.join(baseTmp, 'hem27.'));
const sockPath = path.join(runDir, 'd.sock');
const sampleRoot = path.join(runDir, 'samples');
fs.mkdirSync(sampleRoot, { recursive: true });

if (Buffer.byteLength(sockPath) >= 104) {
  throw new Error(`Unix socket path too long (${Buffer.byteLength(sockPath)} bytes): ${sockPath}`);
}

const env = {
  ...process.env,
  HEMIOLA_ROOT: hemiolaRoot,
  HEMIOLA_SAMPLES: sampleRoot,
  SB_DAEMON_SOCK: sockPath,
  TMPDIR: runDir,
};

const EXPECTED_DIAG_KEYS = [
  'cache',
  'dspMs',
  'format',
  'packedBytes',
  'prepareMs',
  'renderMs',
  'totalMs',
  'writeMs',
];

const LEGACY_FIELDS = [
  'name',
  'rev',
  'title',
  'tempo',
  'durationSec',
  'events',
  'sampleRate',
  'channels',
  'stem',
  'renderMs',
  'wav',
  'wavBytes',
  'cached',
  'premasterReused',
  'frames',
  'peak',
  'rms',
  'peakDb',
  'rmsDb',
  'silentPct',
];

function makeTestWav(filePath, freqScale = 15) {
  const frames = 4800;
  const buf = Buffer.alloc(44 + frames * 2);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(buf.length - 8, 4);
  buf.write('WAVEfmt ', 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(48000, 24);
  buf.writeUInt32LE(96000, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(frames * 2, 40);
  for (let i = 0; i < frames; i++) {
    buf.writeInt16LE(Math.round(6000 * Math.sin(i / freqScale)), 44 + i * 2);
  }
  fs.writeFileSync(filePath, buf);
  return buf;
}

function daemonRpc(method, params = {}, timeoutMs = 30000) {
  return new Promise((resolve, reject) => {
    const client = net.createConnection(sockPath);
    let buf = '';
    const timer = setTimeout(() => {
      client.destroy();
      reject(new Error(`daemon RPC timeout on ${method}`));
    }, timeoutMs);
    client.on('connect', () => {
      client.write(JSON.stringify({ id: 1, method, params }) + '\n');
    });
    client.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      const nl = buf.indexOf('\n');
      if (nl !== -1) {
        clearTimeout(timer);
        const line = buf.slice(0, nl).trim();
        client.end();
        try {
          resolve(JSON.parse(line));
        } catch (err) {
          reject(new Error(`invalid daemon JSON for ${method}: ${err.message}`));
        }
      }
    });
    client.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

function createMcpClient() {
  const proc = spawn(hemBin, ['mcp'], {
    cwd: hemiolaRoot,
    env,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const rl = readline.createInterface({ input: proc.stdout });
  const pending = new Map();
  let nextId = 1;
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
      const entry = pending.get(msg.id);
      pending.delete(msg.id);
      clearTimeout(entry.timer);
      entry.resolve(msg);
    }
  });

  function send(method, params = {}, timeoutMs = 30000) {
    const id = nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`MCP timeout on ${method}: ${stderr.slice(-300)}`));
      }, timeoutMs);
      pending.set(id, { resolve, reject, timer });
      proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });
  }

  async function callTool(name, args = {}) {
    const resp = await send('tools/call', { name, arguments: args });
    assert.ok(resp.result, `${name} missing result`);
    const text = resp.result.content?.[0]?.text ?? '';
    return {
      isError: Boolean(resp.result.isError),
      data: JSON.parse(text),
    };
  }

  async function init() {
    const res = await send('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'issue27-test', version: '1.0.0' },
    });
    assert.equal(res.result?.serverInfo?.name, 'hemiola');
    proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
  }

  function close() {
    proc.stdin.end();
    if (!proc.killed) proc.kill('SIGTERM');
  }

  return { init, callTool, close };
}

function assertLegacyFields(payload, label) {
  for (const field of LEGACY_FIELDS) {
    assert.ok(Object.prototype.hasOwnProperty.call(payload, field), `${label} missing legacy field ${field}`);
  }
  assert.ok(payload.sampleCache && typeof payload.sampleCache === 'object', `${label} missing sampleCache`);
}

function assertDiagnostics(payload, label, { format, pcm, premaster, forbidden }) {
  const diag = payload.renderDiagnostics;
  assert.ok(diag && typeof diag === 'object', `${label} missing renderDiagnostics`);
  assert.deepEqual(Object.keys(diag).sort(), EXPECTED_DIAG_KEYS, `${label} unexpected renderDiagnostics keys`);
  assert.equal(diag.format, format, `${label} format mismatch`);

  for (const key of ['prepareMs', 'renderMs', 'dspMs', 'writeMs', 'totalMs']) {
    assert.equal(typeof diag[key], 'number', `${label} ${key} must be number`);
    assert.ok(Number.isFinite(diag[key]) && diag[key] >= 0, `${label} ${key} invalid: ${diag[key]}`);
  }
  assert.ok(diag.renderMs + 0.002 >= diag.dspMs, `${label} renderMs should cover dspMs`);
  assert.ok(
    diag.totalMs + 0.01 >= diag.prepareMs + diag.renderMs + diag.writeMs,
    `${label} totalMs should cover phase sum`,
  );

  const cache = diag.cache;
  assert.ok(cache && typeof cache === 'object', `${label} missing cache metrics`);
  assert.equal(cache.pcm, pcm, `${label} pcm cache status mismatch`);
  assert.equal(cache.premaster, premaster, `${label} premaster status mismatch`);
  assert.equal(typeof cache.pcmStored, 'boolean', `${label} pcmStored must be boolean`);
  assert.ok(Number.isInteger(cache.pcmBytes) && cache.pcmBytes > 0, `${label} invalid pcmBytes`);
  assert.ok(Number.isInteger(cache.pcmStoreBytes) && cache.pcmStoreBytes >= 0, `${label} invalid pcmStoreBytes`);
  assert.ok(Number.isInteger(cache.pcmEvicted) && cache.pcmEvicted >= 0, `${label} invalid pcmEvicted`);
  assert.ok(Number.isInteger(cache.planesReused), `${label} missing planesReused`);
  assert.ok(Number.isInteger(cache.planesBuilt), `${label} missing planesBuilt`);
  assert.ok(Number.isInteger(cache.decodedHits), `${label} missing decodedHits`);
  assert.ok(Number.isInteger(cache.sampleResidentBytes), `${label} missing sampleResidentBytes`);

  const encoded = JSON.stringify(diag);
  assert.ok(encoded.length < 1024, `${label} renderDiagnostics too large: ${encoded.length} bytes`);
  for (const needle of forbidden) {
    assert.ok(!encoded.includes(needle), `${label} renderDiagnostics leaked forbidden text: ${needle}`);
  }
}

let mcp;
let daemonStarted = false;
try {
  mcp = createMcpClient();
  await mcp.init();
  daemonStarted = true;

  const info = await mcp.callTool('engine_info', {});
  assert.equal(info.isError, false);
  assert.equal(info.data.compatible, true, 'daemon must be compatible with hem binary');

  // 1. Legacy v1 session cold and warm through MCP song_render (no new arguments).
  const v1Wav = path.join(runDir, 'legacy.wav');
  const forbiddenBase = [runDir, sampleRoot, v1Wav, 'hit.wav', 'daw.project', 'const title'];

  const v1Cold = await mcp.callTool('song_render', { name: 'legacy-v1', out: v1Wav });
  assert.equal(v1Cold.isError, false);
  assertLegacyFields(v1Cold.data, 'v1-cold');
  assert.equal(v1Cold.data.cached, false);
  assert.equal(v1Cold.data.stem, null);
  assert.equal(v1Cold.data.renderDiagnostics.packedBytes, 0);
  assertDiagnostics(v1Cold.data, 'v1-cold', {
    format: 'v1',
    pcm: 'miss',
    premaster: 'skipped',
    forbidden: forbiddenBase,
  });

  const v1Warm = await mcp.callTool('song_render', { name: 'legacy-v1', out: v1Wav });
  assert.equal(v1Warm.isError, false);
  assertLegacyFields(v1Warm.data, 'v1-warm');
  assert.equal(v1Warm.data.cached, true);
  assert.equal(v1Warm.data.renderDiagnostics.renderMs, 0);
  assert.equal(v1Warm.data.renderDiagnostics.dspMs, 0);
  assertDiagnostics(v1Warm.data, 'v1-warm', {
    format: 'v1',
    pcm: 'hit',
    premaster: 'skipped',
    forbidden: forbiddenBase,
  });

  // 2. V2 sampler project cold -> warm -> premaster reuse -> same-size WAV invalidation.
  const sampleFile = path.join(sampleRoot, 'hit.wav');
  const wave = makeTestWav(sampleFile, 15);
  const v2Source = `// @hemiola 2
const p = daw.project({ title: 'Diag27', tempo: 120, bars: 1 })
p.channel('hit', { sampler: { zones: [{ file: 'hit.wav', root: 60 }] } })
p.channel('harp', { preset: 'concert_harp', gainDb: -4 })
p.pattern('a', { bars: 1 }).notes('hit', [{ beat: 0, dur: 1, note: 60 }]).notes('harp', [{ beat: 2, dur: 1, note: 64 }])
p.clip('a', { bar: 0 })`;

  const applied = await mcp.callTool('song_script', { name: 'diag-v2', source: v2Source });
  assert.equal(applied.isError, false);
  const v2Wav = path.join(runDir, 'v2.wav');
  const forbiddenV2 = [...forbiddenBase, v2Wav, sampleFile];

  const v2Cold = await mcp.callTool('song_render', { name: 'diag-v2', out: v2Wav });
  assert.equal(v2Cold.isError, false);
  assertLegacyFields(v2Cold.data, 'v2-cold');
  assert.equal(v2Cold.data.cached, false);
  assert.equal(v2Cold.data.premasterReused, false);
  assert.ok(v2Cold.data.renderDiagnostics.packedBytes > 0);
  assertDiagnostics(v2Cold.data, 'v2-cold', {
    format: 'v2',
    pcm: 'miss',
    premaster: 'miss',
    forbidden: forbiddenV2,
  });

  const v2Warm = await mcp.callTool('song_render', { name: 'diag-v2', out: v2Wav });
  assert.equal(v2Warm.isError, false);
  assertLegacyFields(v2Warm.data, 'v2-warm');
  assert.equal(v2Warm.data.cached, true);
  assert.equal(v2Warm.data.renderDiagnostics.renderMs, 0);
  assert.equal(v2Warm.data.renderDiagnostics.dspMs, 0);
  assertDiagnostics(v2Warm.data, 'v2-warm', {
    format: 'v2',
    pcm: 'hit',
    premaster: 'skipped',
    forbidden: forbiddenV2,
  });

  const patched = await mcp.callTool('song_patch', {
    name: 'diag-v2',
    rev: applied.data.rev,
    edits: [{ find: 'tempo: 120', replace: 'master: { gainDb: -3 }, tempo: 120' }],
  });
  assert.equal(patched.isError, false);

  const v2Premaster = await mcp.callTool('song_render', { name: 'diag-v2', out: v2Wav });
  assert.equal(v2Premaster.isError, false);
  assertLegacyFields(v2Premaster.data, 'v2-premaster');
  assert.equal(v2Premaster.data.cached, false);
  assert.equal(v2Premaster.data.premasterReused, true);
  assertDiagnostics(v2Premaster.data, 'v2-premaster', {
    format: 'v2',
    pcm: 'miss',
    premaster: 'hit',
    forbidden: forbiddenV2,
  });

  // Same-size sample content change invalidates PCM, premaster, and plane caches.
  wave.fill(0, 44);
  fs.writeFileSync(sampleFile, wave);
  const v2Invalidated = await mcp.callTool('song_render', { name: 'diag-v2', out: v2Wav });
  assert.equal(v2Invalidated.isError, false);
  assertLegacyFields(v2Invalidated.data, 'v2-invalidated');
  assert.equal(v2Invalidated.data.cached, false);
  assert.equal(v2Invalidated.data.premasterReused, false);
  assert.ok(v2Invalidated.data.renderDiagnostics.cache.planesBuilt >= 1);
  assertDiagnostics(v2Invalidated.data, 'v2-invalidated', {
    format: 'v2',
    pcm: 'miss',
    premaster: 'miss',
    forbidden: forbiddenV2,
  });

  // 3. Direct daemon session.render opt-out, opt-in, and strict validation.
  const optOut = await daemonRpc('session.render', {
    name: 'legacy-v1',
    out: v1Wav,
    diagnostics: false,
  });
  assert.equal(optOut.ok, true);
  assert.equal(Object.prototype.hasOwnProperty.call(optOut.result, 'renderDiagnostics'), false);
  assertLegacyFields(optOut.result, 'rpc-opt-out');

  const optIn = await daemonRpc('session.render', {
    name: 'legacy-v1',
    out: v1Wav,
    diagnostics: true,
  });
  assert.equal(optIn.ok, true);
  assertDiagnostics(optIn.result, 'rpc-opt-in', {
    format: 'v1',
    pcm: 'hit',
    premaster: 'skipped',
    forbidden: forbiddenBase,
  });

  const invalid = await daemonRpc('session.render', {
    name: 'legacy-v1',
    out: v1Wav,
    diagnostics: 'invalid',
  });
  assert.equal(invalid.ok, false);
  assert.ok(JSON.stringify(invalid.error).includes('diagnostics must be a boolean'));

  console.log('ISSUE-27 RENDER DIAGNOSTICS PASSED');
} finally {
  if (mcp) mcp.close();
  if (daemonStarted && fs.existsSync(sockPath)) {
    try {
      spawnSync(hemBin, ['daemon', 'stop'], { cwd: hemiolaRoot, env, timeout: 10000 });
    } catch {}
  }
  fs.rmSync(runDir, { recursive: true, force: true });
}
