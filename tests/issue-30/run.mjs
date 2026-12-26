#!/usr/bin/env node
// Issue #30 verification suite:
// - Legacy v1 script compilation, native mono render, analysis, and browser mono preview
// - Both HMP2 layouts (v1 and v2): strict check, plan, events, binary pack/validation,
//   native stereo master + stem render, analysis, native/WASM parity, and browser mono preview
// - Optional live headless Chromium mono preview check against `hem serve`
// - Comparison of metadata, layouts, and audio outputs against versioned expectations.json
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEngine, renderSong as renderHostMono } from '../../engine/host.mjs';
import { encodeWavStereo, renderHmp2, validateHmp2 } from '../../lib/hmp2.mjs';
import {
  SR,
  encodeWav as encodeBrowserMonoWav,
  renderSong as renderBrowserMono,
} from '../../web/engine.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..');
const root = path.resolve(process.env.HEMIOLA_ROOT || repoRoot);
const fixturesDir = path.join(here, 'fixtures');
const expectationsPath = path.join(here, 'expectations.json');

const args = new Set(process.argv.slice(2));
const updateExpectations = args.has('--update-expectations');
const skipBrowser = args.has('--no-browser');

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
const workDir = fs.mkdtempSync(path.join(cacheBase, 'h30.'));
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

function hem(cmdArgs, opts = {}) {
  const r = spawnSync(hemBin, cmdArgs, {
    cwd: root,
    env,
    encoding: 'utf8',
    timeout: 60000,
    ...opts,
  });
  return r;
}

function hemOk(cmdArgs, opts = {}) {
  const r = hem(cmdArgs, opts);
  assert.equal(
    r.status,
    0,
    `hem ${cmdArgs.join(' ')} failed (${r.status}):\nstderr: ${r.stderr}\nstdout: ${r.stdout}`,
  );
  return r.stdout;
}

function hemJson(cmdArgs, opts = {}) {
  return JSON.parse(hemOk(cmdArgs, opts));
}

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function round(x, digits = 4) {
  if (!Number.isFinite(x)) return x;
  const f = 10 ** digits;
  return Math.round(x * f) / f;
}

function canonicalEvents(song) {
  return song.events.map((e) => ({
    start: round(e.start, 6),
    dur: round(e.dur, 6),
    freq: round(e.freq, 6),
    gain: round(e.gain, 6),
    timbre: e.timbre,
    track: e.track,
    ...(e.attack !== undefined ? { attack: round(e.attack, 6) } : {}),
    ...(e.decay !== undefined ? { decay: round(e.decay, 6) } : {}),
    ...(e.sustain !== undefined ? { sustain: round(e.sustain, 6) } : {}),
    ...(e.release !== undefined ? { release: round(e.release, 6) } : {}),
    ...(e.cutoff !== undefined ? { cutoff: round(e.cutoff, 6) } : {}),
    ...(e.delay !== undefined ? { delay: round(e.delay, 6) } : {}),
    ...(e.delayFeedback !== undefined ? { delayFeedback: round(e.delayFeedback, 6) } : {}),
    ...(e.delayMix !== undefined ? { delayMix: round(e.delayMix, 6) } : {}),
  }));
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
        byteRate: buf.readUInt32LE(body + 8),
        blockAlign: buf.readUInt16LE(body + 12),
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

function wavMetrics(buf) {
  const w = readWavHeader(buf);
  const count = w.data.length / 2;
  let peak = 0;
  let sumSq = 0;
  let maxLrDiff = 0;
  let dotLR = 0;
  let sumL2 = 0;
  let sumR2 = 0;
  for (let i = 0; i < count; i++) {
    const s = w.data.readInt16LE(i * 2) / 32768;
    const a = Math.abs(s);
    if (a > peak) peak = a;
    sumSq += s * s;
  }
  let endAbs = 0;
  if (w.channels === 2) {
    for (let f = 0; f < w.frames; f++) {
      const l = w.data.readInt16LE(f * 4) / 32768;
      const r = w.data.readInt16LE(f * 4 + 2) / 32768;
      const d = Math.abs(l - r);
      if (d > maxLrDiff) maxLrDiff = d;
      dotLR += l * r;
      sumL2 += l * l;
      sumR2 += r * r;
    }
    endAbs = Math.max(
      Math.abs(w.data.readInt16LE((w.frames - 1) * 4)),
      Math.abs(w.data.readInt16LE((w.frames - 1) * 4 + 2)),
    );
  } else {
    endAbs = Math.abs(w.data.readInt16LE((w.frames - 1) * 2));
  }
  const rms = Math.sqrt(sumSq / Math.max(1, count));
  const out = {
    channels: w.channels,
    sampleRate: w.sampleRate,
    frames: w.frames,
    peak: round(peak, 4),
    rms: round(rms, 4),
    endSampleAbs: endAbs,
    dataSha256: sha256(w.data),
  };
  if (w.channels === 2) {
    const denom = Math.sqrt(sumL2 * sumR2);
    out.maxLrDiff = round(maxLrDiff, 4);
    out.correlation = denom > 0 ? round(dotLR / denom, 4) : 1;
  }
  return out;
}

function maxPcm16DeltaLsb(wavA, wavB) {
  const a = readWavHeader(wavA);
  const b = readWavHeader(wavB);
  assert.equal(a.channels, b.channels, 'channel count mismatch');
  assert.equal(a.sampleRate, b.sampleRate, 'sample rate mismatch');
  assert.equal(a.data.length, b.data.length, 'PCM byte length mismatch');
  let maxDelta = 0;
  let diffSamples = 0;
  for (let i = 0; i < a.data.length; i += 2) {
    const d = Math.abs(a.data.readInt16LE(i) - b.data.readInt16LE(i));
    if (d > 0) diffSamples += 1;
    if (d > maxDelta) maxDelta = d;
  }
  return { maxDelta, diffSamples, totalSamples: a.data.length / 2 };
}

function parseHmp2Layout(buf) {
  const magic = buf.toString('ascii', 0, 4);
  const version = buf.readUInt16LE(4);
  const flags = buf.readUInt16LE(6);
  const totalBytes = buf.readUInt32LE(8);
  const frames = buf.readUInt32LE(12);
  const sampleRate = buf.readUInt32LE(16);
  const channels = buf.readUInt16LE(20);
  const reservedOrBuses = buf.readUInt16LE(22);
  const events = buf.readUInt32LE(24);
  const automations = buf.readUInt32LE(28);
  const baseBytes = 32 + 64 * channels + 64 + 32 * events + 16 * automations;
  const expectedBytes = version === 2
    ? baseBytes + 32 * (channels + reservedOrBuses)
    : baseBytes;
  const fxOffset = 32 + 64 * channels;
  const delayCutoffHz = round(buf.readFloatLE(fxOffset + 28), 3);
  const masterGain = round(buf.readFloatLE(fxOffset + 48), 4);
  const compThresholdDb = round(buf.readFloatLE(fxOffset + 52), 3);
  const compRatio = round(buf.readFloatLE(fxOffset + 56), 3);
  const ceiling = round(buf.readFloatLE(fxOffset + 60), 4);

  const summary = {
    magic,
    version,
    flags,
    fadeEnabled: (flags & 1) !== 0,
    bypassComp: (flags & 2) !== 0,
    denseSamplePlanes: (flags & 4) !== 0,
    pagedSamplePlanes: (flags & 8) !== 0,
    totalBytes,
    expectedBytes,
    frames,
    sampleRate,
    channels,
    busCount: version === 2 ? reservedOrBuses : 0,
    reserved: version === 1 ? reservedOrBuses : 0,
    events,
    automations,
    delayCutoffHz,
    masterGain,
    compThresholdDb,
    compRatio,
    ceiling,
    planSha256: sha256(buf),
  };

  if (version === 2) {
    let ext = baseBytes;
    const channelExts = [];
    for (let i = 0; i < channels; i++, ext += 32) {
      const bus = buf.readUInt32LE(ext);
      channelExts.push({
        bus: bus === 0xffffffff ? null : bus,
        attack: round(buf.readFloatLE(ext + 4), 4),
        decay: round(buf.readFloatLE(ext + 8), 4),
        sustain: round(buf.readFloatLE(ext + 12), 4),
        release: round(buf.readFloatLE(ext + 16), 4),
        delay: round(buf.readFloatLE(ext + 20), 4),
        delayFeedback: round(buf.readFloatLE(ext + 24), 4),
        delayMix: round(buf.readFloatLE(ext + 28), 4),
      });
    }
    const buses = [];
    for (let i = 0; i < reservedOrBuses; i++, ext += 32) {
      const parent = buf.readUInt32LE(ext);
      buses.push({
        parent: parent === 0xffffffff ? null : parent,
        compEnabled: (buf.readUInt32LE(ext + 4) & 1) !== 0,
        gain: round(buf.readFloatLE(ext + 8), 4),
        pan: round(buf.readFloatLE(ext + 12), 4),
        compThreshDb: round(buf.readFloatLE(ext + 16), 3),
        compRatio: round(buf.readFloatLE(ext + 20), 3),
        cutoffHz: round(buf.readFloatLE(ext + 24), 3),
        drive: round(buf.readFloatLE(ext + 28), 4),
      });
    }
    summary.channelExts = channelExts;
    summary.buses = buses;
  }

  return summary;
}

function summarizeAnalyze(a) {
  return {
    channels: a.channels,
    sampleRate: a.sampleRate,
    frames: a.frames,
    durationSec: round(a.durationSec, 4),
    peak: round(a.peak, 4),
    rms: round(a.rms, 4),
    clippedSamples: a.clippedSamples,
    dcOffset: round(a.dcOffset, 6),
    crestFactorDb: round(a.crestFactorDb, 2),
    integratedLoudnessLufs: round(a.integratedLoudnessLufs, 2),
    truePeakDb: round(a.truePeakDb, 2),
    ...(a.stereoCorrelation !== undefined ? { stereoCorrelation: round(a.stereoCorrelation, 4) } : {}),
  };
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      srv.close(() => resolve(addr.port));
    });
  });
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitFor(fn, timeoutMs = 15000, label = 'condition') {
  const t0 = Date.now();
  let lastErr;
  while (Date.now() - t0 < timeoutMs) {
    try {
      const val = await fn();
      if (val) return val;
    } catch (err) {
      lastErr = err;
    }
    await sleep(100);
  }
  throw new Error(`Timed out waiting for ${label}: ${lastErr ?? 'falsy result'}`);
}

function findChromium() {
  const candidates = ['/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome'];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  const which = spawnSync('which', ['chromium', 'chromium-browser', 'google-chrome'], { encoding: 'utf8' });
  if (which.status === 0) {
    const line = which.stdout.split('\n').map((s) => s.trim()).find(Boolean);
    if (line) return line;
  }
  return null;
}

async function runBrowserPreviewCheck(fixturePath, expectedSong, expectedBrowserWav) {
  const chromeBin = findChromium();
  if (!chromeBin) {
    return { ran: false, reason: 'chromium not installed' };
  }
  const port = await getFreePort();
  const cdpPort = await getFreePort();
  const profileDir = path.join(workDir, 'chrome-profile');
  fs.mkdirSync(profileDir, { recursive: true });

  // Push the HMP2 v2 project into an isolated session on our private daemon socket.
  const sessName = 'issue30';
  hemOk(['session', 'script', fixturePath, '--name', sessName]);

  const srv = spawn(hemBin, ['serve', String(port)], {
    cwd: root,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const url = `http://127.0.0.1:${port}/?session=${encodeURIComponent(sessName)}`;
  const chrome = spawn(
    chromeBin,
    [
      '--headless=new',
      '--no-sandbox',
      '--disable-gpu',
      '--hide-scrollbars',
      '--autoplay-policy=no-user-gesture-required',
      '--mute-audio',
      `--remote-debugging-port=${cdpPort}`,
      `--user-data-dir=${profileDir}`,
      '--window-size=1280,800',
      url,
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  );

  let ws;
  let daemonStarted = true;
  const consoleErrors = [];
  try {
    await waitFor(async () => (await fetch(`http://127.0.0.1:${port}/health`)).ok, 10000, 'hem serve');
    const page = await waitFor(async () => {
      const list = await (await fetch(`http://127.0.0.1:${cdpPort}/json/list`)).json();
      return list.find((p) => p.type === 'page' && p.url.includes(`127.0.0.1:${port}`));
    }, 12000, 'chromium page');

    ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.onopen = resolve;
      ws.onerror = () => reject(new Error('CDP WebSocket error'));
    });
    let seq = 0;
    const pending = new Map();
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && pending.has(msg.id)) {
        const { resolve, reject } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      } else if (msg.method === 'Runtime.exceptionThrown') {
        consoleErrors.push(msg.params.exceptionDetails?.exception?.description || msg.params.exceptionDetails?.text || 'exception');
      } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
        consoleErrors.push(msg.params.args.map((a) => a.value ?? a.description).join(' '));
      }
    };
    const send = (method, params = {}) => new Promise((resolve, reject) => {
      const id = ++seq;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
    const evalJs = async (expression, awaitPromise = true) => {
      const r = await send('Runtime.evaluate', { expression, awaitPromise, returnByValue: true });
      if (r.exceptionDetails) {
        throw new Error('page eval failed: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
      }
      return r.result?.value;
    };

    await send('Runtime.enable');
    await send('Page.enable');
    await waitFor(() => evalJs(`document.body.dataset.ready === '1'`), 15000, 'studio ready');

    const snapshot = await evalJs(`(() => {
      const s = window.__strudelBlood.state;
      const pcm = s.pcm;
      let peak = 0;
      let sumSq = 0;
      for (let i = 0; i < pcm.length; i++) {
        const x = pcm[i];
        if (!Number.isFinite(x)) throw new Error('non-finite browser PCM at ' + i);
        const a = Math.abs(x);
        if (a > peak) peak = a;
        sumSq += x * x;
      }
      const endInt16 = Math.round(Math.max(-1, Math.min(1, pcm[pcm.length - 1])) * 32767);
      // Sample a compact PCM16 digest inside the browser using the same clamping as encodeWav.
      const i16 = new Int16Array(pcm.length);
      for (let i = 0; i < pcm.length; i++) {
        const x = Math.max(-1, Math.min(1, pcm[i]));
        i16[i] = Math.round(x < 0 ? x * 32768 : x * 32767);
      }
      // Encode WAV bytes digest asynchronously via subtle crypto.
      return crypto.subtle.digest('SHA-256', i16.buffer).then((hashBuf) => {
        const hex = [...new Uint8Array(hashBuf)].map((b) => b.toString(16).padStart(2, '0')).join('');
        return {
          title: s.song.title,
          tempo: s.song.tempo,
          durationSec: s.song.durationSec,
          events: s.song.events.length,
          wasmReady: s.wasmReady,
          engineMode: s.engineMode,
          irBars: s.session?.ir?.meta?.bars ?? null,
          irChannels: s.session?.ir?.channels?.length ?? null,
          irBuses: s.session?.ir?.mixer?.buses?.length ?? null,
          pcmFrames: pcm.length,
          peak: Math.round(peak * 10000) / 10000,
          rms: Math.round(Math.sqrt(sumSq / Math.max(1, pcm.length)) * 10000) / 10000,
          endSampleAbs: Math.abs(endInt16),
          pcm16Sha256: hex,
        };
      });
    })()`);

    assert.equal(consoleErrors.length, 0, `Chromium console errors: ${consoleErrors.join(' | ')}`);
    assert.equal(snapshot.wasmReady, true, 'Chromium wasmReady');
    assert.equal(snapshot.engineMode, 'wasm', 'Chromium engineMode must be wasm');
    assert.equal(snapshot.title, expectedSong.title, 'Chromium title');
    assert.equal(snapshot.events, expectedSong.events.length, 'Chromium event count');
    assert.equal(snapshot.irBars, 2, 'Chromium IR bars');
    assert.equal(snapshot.irChannels, 4, 'Chromium IR channels');
    assert.equal(snapshot.irBuses, 2, 'Chromium IR buses');
    assert.equal(snapshot.endSampleAbs, 0, 'Chromium preview end sample must fade to zero');

    const nodePreview = readWavHeader(expectedBrowserWav);
    const nodePreviewSha = sha256(nodePreview.data);
    assert.equal(snapshot.pcmFrames, nodePreview.frames, 'Chromium vs Node browser bridge frame count');
    assert.equal(snapshot.pcm16Sha256, nodePreviewSha, 'Chromium vs Node browser bridge PCM16 SHA-256');

    return { ran: true, browser: path.basename(chromeBin), ...snapshot };
  } finally {
    try { ws?.close(); } catch {}
    try { chrome.kill('SIGKILL'); } catch {}
    try { srv.kill('SIGTERM'); } catch {}
    await Promise.all([
      chrome.exitCode !== null ? null : new Promise((r) => { chrome.once('exit', r); setTimeout(r, 2000); }),
      srv.exitCode !== null ? null : new Promise((r) => { srv.once('exit', r); setTimeout(r, 2000); }),
    ]);
    if (daemonStarted) {
      try { hem(['daemon', 'stop']); } catch {}
    }
  }
}

async function main() {
  const actual = {
    schemaVersion: 1,
    engine: null,
    v1Legacy: null,
    hmp2V1: null,
    hmp2V2: null,
    browserLivePreview: null,
  };

  try {
    // 1. Engine version & doctor check.
    const version = hemJson(['version']);
    const doctor = hemJson(['doctor']);
    assert.equal(doctor.ok, true, 'hem doctor ok');
    assert.equal(doctor.host, 'native', 'hem doctor host');
    assert.equal(doctor.engine, 'blood-native', 'hem doctor engine');
    assert.equal(doctor.runtime, 'psychoscript-rust', 'hem doctor runtime');
    assert.equal(doctor.files.engine, true, 'hem doctor engine.wasm present');
    assert.equal(doctor.files.browserBundle, true, 'hem doctor browser bundle present');
    assert.equal(doctor.files.frontend, true, 'hem doctor frontend present');
    assert.deepEqual(version.hmp2, [1, 2], 'hem version must support HMP2 layouts 1 and 2');
    assert.equal(version.legacyChannels, 1, 'legacy channels');
    assert.equal(version.projectChannels, 2, 'project channels');

    actual.engine = {
      backend: version.backend,
      bloodVersion: version.bloodVersion,
      catalogVersion: version.catalogVersion,
      dspVersion: version.dspVersion,
      hmp2: version.hmp2,
      hostVersion: version.hostVersion,
      legacyChannels: version.legacyChannels,
      projectChannels: version.projectChannels,
      protocol: version.protocol,
      sampleRate: SR,
    };

    const wasmExports = loadEngine(path.join(root, 'engine/engine.wasm'));
    const wasmModule = { exports: wasmExports };

    // 2. Legacy v1 script + native mono + browser mono preview.
    {
      const src = path.join(fixturesDir, 'v1-legacy.js');
      const check = hemJson(['check', src]);
      const plan = hemJson(['plan', src]);
      const song = hemJson(['events', src, '--format', 'json']);
      assert.equal(check.ok, true, 'v1 check ok');
      assert.equal(check.format, 'v1', 'v1 check format');
      assert.equal(plan.format, 'v1', 'v1 plan fallback format');

      const nativeWavPath = path.join(workDir, 'v1-native.wav');
      const renderRep = hemJson(['render', src, '-o', nativeWavPath]);
      const nativeWav = fs.readFileSync(nativeWavPath);
      const analysis = hemJson(['analyze', nativeWavPath]);

      const browserRes = renderBrowserMono(song, wasmExports);
      assert.equal(browserRes.mode, 'wasm', 'v1 browser mono preview mode must be wasm');
      const browserWav = Buffer.from(await encodeBrowserMonoWav(browserRes.pcm, SR).arrayBuffer());

      const hostMono = renderHostMono(song, wasmExports, SR);
      assert.deepEqual(browserRes.pcm, hostMono, 'web/engine.js must match engine/host.mjs mono PCM');

      const delta = maxPcm16DeltaLsb(nativeWav, browserWav);
      assert.ok(delta.maxDelta <= 1, `v1 native vs browser mono PCM16 delta ${delta.maxDelta} > 1 LSB`);

      const canon = canonicalEvents(song);
      actual.v1Legacy = {
        metadata: {
          title: check.title,
          tempo: check.tempo,
          durationSec: check.durationSec,
          format: check.format,
          events: check.events,
          tracks: check.tracks,
          eventsSha256: sha256(JSON.stringify(canon)),
        },
        nativeMono: {
          reportChannels: renderRep.channels,
          reportFrames: renderRep.frames,
          reportSampleRate: renderRep.sampleRate,
          wav: wavMetrics(nativeWav),
          analyze: summarizeAnalyze(analysis),
        },
        browserMonoPreview: {
          mode: browserRes.mode,
          wav: wavMetrics(browserWav),
          maxDeltaVsNativeLsb: delta.maxDelta,
        },
      };
      console.log(`ok - v1 legacy (events=${check.events}, mono delta=${delta.maxDelta} LSB, diffSamples=${delta.diffSamples})`);
    }

    // 3. HMP2 v1 and v2 layouts + native stereo master/stem + WASM parity + browser mono preview.
    for (const [key, fileName, expectedVersion, expectedBusCount] of [
      ['hmp2V1', 'v2-hmp2-v1.js', 1, 0],
      ['hmp2V2', 'v2-hmp2-v2.js', 2, 2],
    ]) {
      const src = path.join(fixturesDir, fileName);
      const check = hemJson(['check', src, '--strict']);
      const plan = hemJson(['plan', src, '--strict']);
      const song = hemJson(['events', src, '--format', 'json']);

      assert.equal(check.ok, true, `${key} strict check ok`);
      assert.equal(check.format, 'v2', `${key} check format`);
      assert.equal(check.capabilities.format, 'HMP2', `${key} capability format`);
      assert.equal(check.capabilities.version, expectedVersion, `${key} capability HMP2 version`);
      assert.deepEqual(check.capabilities.ignored, [], `${key} strict ignored list empty`);
      assert.equal(plan.capabilities.version, expectedVersion, `${key} plan HMP2 version`);

      const packedPathA = path.join(workDir, `${key}-a.hmp2`);
      const packedPathB = path.join(workDir, `${key}-b.hmp2`);
      const packRep = hemJson(['pack', src, '--strict', '-o', packedPathA]);
      hemJson(['pack', src, '--strict', '-o', packedPathB]);
      const packed = fs.readFileSync(packedPathA);
      const packedRepeat = fs.readFileSync(packedPathB);
      assert.equal(packed.equals(packedRepeat), true, `${key} HMP2 pack must be deterministic`);
      assert.equal(packRep.bytes, packed.length, `${key} pack report byte count`);
      assert.equal(validateHmp2(packed), 0, `${key} validateHmp2 must return 0`);

      const layout = parseHmp2Layout(packed);
      assert.equal(layout.magic, 'HMP2', `${key} magic`);
      assert.equal(layout.version, expectedVersion, `${key} binary version`);
      assert.equal(layout.totalBytes, layout.expectedBytes, `${key} exact HMP2 byte length`);
      assert.equal(layout.sampleRate, SR, `${key} sampleRate`);
      assert.equal(layout.busCount, expectedBusCount, `${key} bus count`);
      assert.equal(layout.fadeEnabled, true, `${key} fade flag bit 0`);
      if (key === 'hmp2V1') {
        // Real-path probe: v2-hmp2-v1.js sets master.bypassComp=true and master.comp={threshDb:-10,ratio:4}.
        // The prebuilt release binary embeds uncommitted shared/daw.js support for master.bypassComp
        // (bit 1 -> flags=3), while base SHA 61b7b0d drops bypassComp, comp, and fade.
        assert.equal(layout.bypassComp, true, 'hmp2V1 master.bypassComp bit 1 expected in prebuilt binary');
      } else {
        assert.equal(layout.bypassComp, false, 'hmp2V2 master comp enabled (bit 1 = 0)');
        assert.equal(layout.delayCutoffHz, 3200, 'hmp2V2 shared delay cutoff');
        assert.equal(layout.buses.length, 2, 'hmp2V2 two buses');
        assert.equal(layout.buses[0].parent, 1, 'hmp2V2 child bus precedes parent bus');
        assert.equal(layout.buses[1].parent, null, 'hmp2V2 root bus routes to master');
      }

      const masterWavPath = path.join(workDir, `${key}-master.wav`);
      const stem0WavPath = path.join(workDir, `${key}-stem0.wav`);
      const masterRep = hemJson(['render', src, '--strict', '-o', masterWavPath]);
      const stem0Rep = hemJson(['render', src, '--strict', '--stem', '0', '-o', stem0WavPath]);
      const masterWav = fs.readFileSync(masterWavPath);
      const stem0Wav = fs.readFileSync(stem0WavPath);
      const masterAnalyze = hemJson(['analyze', masterWavPath]);

      assert.equal(masterRep.backend, 'blood-hmp2', `${key} native backend`);
      assert.equal(masterRep.channels, 2, `${key} native master stereo`);
      assert.equal(stem0Rep.channels, 2, `${key} native stem 0 stereo`);

      const wasmMasterPcm = await renderHmp2(wasmModule, packed, { stem: -1, sampleRate: SR });
      const wasmStem0Pcm = await renderHmp2(wasmModule, packed, { stem: 0, sampleRate: SR });
      const wasmMasterWav = encodeWavStereo(wasmMasterPcm, SR);
      const wasmStem0Wav = encodeWavStereo(wasmStem0Pcm, SR);
      const masterDelta = maxPcm16DeltaLsb(masterWav, wasmMasterWav);
      const stem0Delta = maxPcm16DeltaLsb(stem0Wav, wasmStem0Wav);
      assert.ok(masterDelta.maxDelta <= 1, `${key} master native vs WASM delta ${masterDelta.maxDelta} > 1 LSB`);
      assert.ok(stem0Delta.maxDelta <= 1, `${key} stem0 native vs WASM delta ${stem0Delta.maxDelta} > 1 LSB`);

      const masterMetrics = wavMetrics(masterWav);
      assert.equal(masterMetrics.endSampleAbs, 0, `${key} master end fade to zero`);
      assert.ok(masterMetrics.maxLrDiff > 0.05, `${key} master must carry stereo separation (maxLrDiff=${masterMetrics.maxLrDiff})`);

      const stem0Metrics = wavMetrics(stem0Wav);
      assert.equal(stem0Metrics.endSampleAbs, 0, `${key} stem0 end fade to zero`);

      // Browser mono preview bridge over the compiled events JSON.
      const browserRes = renderBrowserMono(song, wasmExports);
      assert.equal(browserRes.mode, 'wasm', `${key} browser mono preview mode`);
      const browserWav = Buffer.from(await encodeBrowserMonoWav(browserRes.pcm, SR).arrayBuffer());
      const browserMetrics = wavMetrics(browserWav);
      assert.equal(browserMetrics.channels, 1, `${key} browser preview is mono`);
      assert.equal(browserMetrics.endSampleAbs, 0, `${key} browser preview end fade to zero`);
      assert.ok(browserMetrics.peak > 0.01, `${key} browser preview non-silent`);

      const canon = canonicalEvents(song);
      actual[key] = {
        metadata: {
          title: check.title,
          tempo: check.tempo,
          bars: check.bars,
          durationSec: round(check.durationSec, 6),
          format: check.format,
          irVersion: check.irVersion,
          channels: check.channels,
          buses: check.buses,
          sends: check.sends,
          patterns: check.patterns,
          playlist: check.playlist,
          automation: check.automation,
          totals: check.totals,
          events: song.events.length,
          eventsSha256: sha256(JSON.stringify(canon)),
          ignored: check.capabilities.ignored,
        },
        hmp2Layout: layout,
        nativeStereoMaster: {
          backend: masterRep.backend,
          wav: masterMetrics,
          analyze: summarizeAnalyze(masterAnalyze),
          maxDeltaVsWasmLsb: masterDelta.maxDelta,
        },
        nativeStereoStem0: {
          backend: stem0Rep.backend,
          wav: stem0Metrics,
          maxDeltaVsWasmLsb: stem0Delta.maxDelta,
        },
        browserMonoPreview: {
          mode: browserRes.mode,
          wav: browserMetrics,
        },
      };
      console.log(
        `ok - ${key} (HMP2 v${layout.version}, ${layout.totalBytes}B, flags=${layout.flags}, ` +
        `master maxLrDiff=${masterMetrics.maxLrDiff}, wasmDelta=${masterDelta.maxDelta}/${stem0Delta.maxDelta} LSB)`,
      );

      // Keep v2 browser WAV around for optional live Chromium comparison.
      if (key === 'hmp2V2' && !skipBrowser) {
        const live = await runBrowserPreviewCheck(src, song, browserWav);
        if (live.ran) {
          actual.browserLivePreview = {
            browser: live.browser,
            title: live.title,
            tempo: live.tempo,
            durationSec: live.durationSec,
            events: live.events,
            irBars: live.irBars,
            irChannels: live.irChannels,
            irBuses: live.irBuses,
            pcmFrames: live.pcmFrames,
            peak: live.peak,
            rms: live.rms,
            endSampleAbs: live.endSampleAbs,
            pcm16Sha256: live.pcm16Sha256,
          };
          console.log(`ok - live Chromium mono preview (${live.browser}, frames=${live.pcmFrames}, exact match with Node bridge)`);
        } else {
          console.log(`skip - live Chromium mono preview (${live.reason})`);
        }
      }
    }

    if (updateExpectations) {
      fs.writeFileSync(expectationsPath, JSON.stringify(actual, null, 2) + '\n');
      console.log(`Updated ${path.relative(repoRoot, expectationsPath)}`);
      return;
    }

    assert.ok(fs.existsSync(expectationsPath), `Missing ${expectationsPath}; run with --update-expectations first`);
    const expected = JSON.parse(fs.readFileSync(expectationsPath, 'utf8'));
    assert.deepEqual(actual.schemaVersion, expected.schemaVersion, 'schemaVersion mismatch');
    assert.deepEqual(actual.engine, expected.engine, 'engine version metadata mismatch');
    assert.deepEqual(actual.v1Legacy, expected.v1Legacy, 'v1Legacy mismatch');
    assert.deepEqual(actual.hmp2V1, expected.hmp2V1, 'hmp2V1 mismatch');
    assert.deepEqual(actual.hmp2V2, expected.hmp2V2, 'hmp2V2 mismatch');
    if (actual.browserLivePreview !== null) {
      assert.deepEqual(actual.browserLivePreview, expected.browserLivePreview, 'browserLivePreview mismatch');
    } else if (!skipBrowser) {
      console.log('note - skipped live Chromium expectation comparison (chromium unavailable)');
    }
    console.log('\nISSUE 30 PASSED (all metadata, HMP2 v1/v2 layouts, native stereo and browser mono preview matched expectations)');
  } finally {
    try { hem(['daemon', 'stop']); } catch {}
    fs.rmSync(workDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 });
  }
}

await main();
