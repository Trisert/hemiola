#!/usr/bin/env bun
// Issue #34: Distinguish a live busy render daemon from a dead socket or stalled peer.
// Reference: tests/daemon-large.mjs
// Covers:
// - Missing socket and dead leftover socket (ECONNREFUSED)
// - Stalled synthetic peer (accepts connection, never replies) with bounded deadlines
// - Uncertainty refusal on start/stop/call without replacing live peers or signalling processes
// - Status and ping measurements before, during, and after a large synthetic v2 render
// - Two concurrent clients (in-flight render + queued snapshot.list + concurrent pings)
// - Unrelated sentinel daemon and snapshot preservation with ownership-checked cleanup
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const testDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(testDir, '..', '..');
const hemiolaRoot = path.resolve(process.env.HEMIOLA_ROOT || repoRoot);
const hemBin = path.resolve(
  process.env.HEM_BIN || path.join(hemiolaRoot, 'rust/target/release/hem'),
);

const ENGINE_SR = 48000;
const CHANNELS = 2;
const LARGE_BARS = Number.parseInt(process.env.LARGE_BARS || '176', 10);
const LARGE_BPM = Number.parseFloat(process.env.LARGE_BPM || '120');
const STOP_TIMEOUT_MS = Number.parseInt(process.env.STOP_TIMEOUT_MS || '5000', 10);
const RENDER_TIMEOUT_MS = Number.parseInt(process.env.RENDER_TIMEOUT_MS || '240000', 10);
const PROBE_TIMEOUT_MS = Number.parseInt(process.env.PROBE_TIMEOUT_MS || '800', 10);
const CLI_DEADLINE_MS = Number.parseInt(process.env.CLI_DEADLINE_MS || '4000', 10);
const OUT_JSON = process.env.OUT_JSON ? path.resolve(process.env.OUT_JSON) : null;
const KEEP_TMP = process.env.KEEP_TMP === '1';

if (!Number.isInteger(LARGE_BARS) || LARGE_BARS < 4 || LARGE_BARS > 450) {
  throw new Error(`LARGE_BARS must be an integer in [4, 450], got ${process.env.LARGE_BARS}`);
}
if (!Number.isFinite(LARGE_BPM) || LARGE_BPM <= 0 || LARGE_BPM > 300) {
  throw new Error(`LARGE_BPM must be finite in (0, 300], got ${process.env.LARGE_BPM}`);
}
if (!fs.existsSync(hemBin)) {
  throw new Error(`hem binary not found at ${hemBin} (set HEM_BIN to override)`);
}

const uid = typeof process.getuid === 'function' ? process.getuid() : 'u';
const HAS_PROC_FS = fs.existsSync('/proc/self');
const defaultSharedSock = path.join(os.tmpdir(), `hemiola-${uid}.sock`);
const baseTmp = process.env.TMPDIR || path.join(os.homedir(), '.cache');
fs.mkdirSync(baseTmp, { recursive: true });
const runDir = fs.mkdtempSync(path.join(baseTmp, 'hem34.'));
const sampleRoot = path.join(runDir, 'samples');
const outDir = path.join(runDir, 'out');
const sentinelSock = path.join(runDir, 'u.sock');
const deadSockPath = path.join(runDir, 'd.sock');
const stalledSockPath = path.join(runDir, 'x.sock');
const trickleSockPath = path.join(runDir, 'k.sock');
const targetSock = path.join(runDir, 't.sock');

try {
  fs.mkdirSync(sampleRoot, { recursive: true });
  fs.mkdirSync(outDir, { recursive: true });
  for (const sock of [sentinelSock, deadSockPath, stalledSockPath, trickleSockPath, targetSock]) {
    const bytes = Buffer.byteLength(sock);
    if (bytes >= 104) {
      throw new Error(`Unix socket path too long (${bytes} bytes >= 104): ${sock}`);
    }
    assert.notEqual(sock, defaultSharedSock, 'isolated socket must not match default shared socket');
    if (process.env.SB_DAEMON_SOCK) {
      assert.notEqual(sock, path.resolve(process.env.SB_DAEMON_SOCK), 'isolated socket must not match caller SB_DAEMON_SOCK');
    }
  }
} catch (err) {
  if (!KEEP_TMP) fs.rmSync(runDir, { recursive: true, force: true });
  throw err;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function envFor(sockPath) {
  return {
    ...process.env,
    HEMIOLA_ROOT: hemiolaRoot,
    HEMIOLA_SAMPLES: sampleRoot,
    SB_DAEMON_SOCK: sockPath,
    TMPDIR: runDir,
  };
}

function runHemSync(args, sockPath, { input, timeoutMs = CLI_DEADLINE_MS } = {}) {
  const t0 = performance.now();
  const r = spawnSync(hemBin, args, {
    cwd: hemiolaRoot,
    env: envFor(sockPath),
    input,
    encoding: 'utf8',
    timeout: timeoutMs,
    maxBuffer: 16 * 1024 * 1024,
  });
  return {
    status: r.status,
    signal: r.signal,
    error: r.error ? String(r.error.message || r.error) : null,
    stdout: r.stdout || '',
    stderr: r.stderr || '',
    elapsedMs: +(performance.now() - t0).toFixed(2),
  };
}

function runHemAsync(args, sockPath, { input, timeoutMs = RENDER_TIMEOUT_MS } = {}) {
  const t0 = performance.now();
  return new Promise((resolve) => {
    const child = spawn(hemBin, args, {
      cwd: hemiolaRoot,
      env: envFor(sockPath),
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let settled = false;
    const finish = (res) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ ...res, elapsedMs: +(performance.now() - t0).toFixed(2) });
    };
    const timer = setTimeout(() => {
      timedOut = true;
      try { child.kill('SIGTERM'); } catch {}
      setTimeout(() => {
        try { child.kill('SIGKILL'); } catch {}
      }, 1500).unref();
    }, timeoutMs);
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('error', (err) => finish({ status: null, signal: null, timedOut, error: String(err.message || err), stdout, stderr }));
    child.on('close', (code, signal) => finish({ status: code, signal, timedOut, error: null, stdout, stderr }));
    if (input !== undefined) child.stdin.write(input);
    child.stdin.end();
  });
}

function parseJson(res, label) {
  try {
    return JSON.parse(res.stdout);
  } catch {
    throw new Error(
      `${label}: expected JSON (status=${res.status}, signal=${res.signal}, error=${res.error})\n` +
      `stdout=${res.stdout.slice(0, 400)}\nstderr=${res.stderr.slice(0, 400)}`,
    );
  }
}

function rawRpc(sockPath, method, params = {}, timeoutMs = PROBE_TIMEOUT_MS) {
  const t0 = performance.now();
  return new Promise((resolve, reject) => {
    const socket = net.createConnection(sockPath);
    let buf = '';
    let done = false;
    const finish = (fn, val) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try { socket.destroy(); } catch {}
      fn(val);
    };
    const timer = setTimeout(() => {
      const err = new Error(`RPC timeout (${method}) after ${timeoutMs}ms`);
      err.code = 'ETIMEDOUT';
      err.elapsedMs = +(performance.now() - t0).toFixed(2);
      finish(reject, err);
    }, timeoutMs);
    socket.setEncoding('utf8');
    socket.on('connect', () => {
      socket.write(`${JSON.stringify({ id: 1, method, params })}\n`);
    });
    socket.on('data', (chunk) => {
      buf += chunk;
      const idx = buf.indexOf('\n');
      if (idx === -1) return;
      try {
        const msg = JSON.parse(buf.slice(0, idx));
        const elapsedMs = +(performance.now() - t0).toFixed(2);
        if (msg.ok) finish(resolve, { result: msg.result, elapsedMs });
        else {
          finish(
            reject,
            Object.assign(new Error(msg.error?.message || 'daemon error'), {
              payload: msg.error,
              elapsedMs,
            }),
          );
        }
      } catch (e) {
        finish(reject, new Error(`invalid JSON from peer: ${buf.slice(0, 200)} (${e.message})`));
      }
    });
    socket.on('error', (err) => {
      err.elapsedMs = +(performance.now() - t0).toFixed(2);
      finish(reject, err);
    });
    socket.on('close', () => {
      finish(
        reject,
        Object.assign(new Error('peer closed connection'), {
          code: 'ECONNRESET',
          elapsedMs: +(performance.now() - t0).toFixed(2),
        }),
      );
    });
  });
}

function readPidFile(sockPath) {
  const pidFile = `${sockPath}.pid`;
  if (!fs.existsSync(pidFile)) return null;
  const raw = fs.readFileSync(pidFile, 'utf8').trim();
  const parsed = /^\d+$/.test(raw) ? Number.parseInt(raw, 10) : null;
  return { pidFile, raw, pid: parsed && parsed > 0 ? parsed : null };
}

function readSocketId(sockPath) {
  try {
    const st = fs.lstatSync(sockPath);
    return { isSocket: st.isSocket(), dev: st.dev, ino: st.ino, mode: st.mode & 0o777 };
  } catch {
    return null;
  }
}

function readProcSnapshot(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return null;
  if (!HAS_PROC_FS) {
    const r = spawnSync('ps', ['-p', String(pid), '-o', 'state=,lstart=,args='], {
      encoding: 'utf8',
      env: { ...process.env, LC_ALL: 'C' },
      timeout: 2000,
    });
    if (r.status !== 0 || !r.stdout) return null;
    const m = /^(\S+)\s+([A-Za-z]{3}\s+[A-Za-z]{3}\s+\d{1,2}\s+\d{2}:\d{2}:\d{2}\s+\d{4})\s+(.+)$/.exec(r.stdout.trim());
    if (!m) return null;
    return { pid, state: m[1], startTimeTicks: m[2].replace(/\s+/g, ' '), cmdline: null, argsString: m[3] };
  }
  const base = `/proc/${pid}`;
  if (!fs.existsSync(base)) return null;
  let state = null;
  let startTimeTicks = null;
  try {
    const stat = fs.readFileSync(`${base}/stat`, 'utf8');
    const closeParen = stat.lastIndexOf(')');
    if (closeParen !== -1) {
      const rest = stat.slice(closeParen + 2).trim().split(/\s+/);
      state = rest[0] || null;
      startTimeTicks = rest[19] || null;
    }
  } catch {
    return null;
  }
  let cmdline = null;
  try {
    const raw = fs.readFileSync(`${base}/cmdline`, 'utf8');
    if (raw.length > 0) cmdline = (raw.endsWith('\0') ? raw.slice(0, -1) : raw).split('\0');
  } catch {}
  return { pid, state, startTimeTicks, cmdline, argsString: null };
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  const snap = readProcSnapshot(pid);
  if (snap) return !/^Z/.test(snap.state || '');
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === 'EPERM';
  }
}

async function waitForExit(pid, timeoutMs) {
  const t0 = performance.now();
  const deadline = t0 + timeoutMs;
  while (performance.now() < deadline) {
    if (!isPidAlive(pid)) return { exited: true, waitMs: +(performance.now() - t0).toFixed(2) };
    await sleep(30);
  }
  return { exited: !isPidAlive(pid), waitMs: +(performance.now() - t0).toFixed(2) };
}

function matchesDaemonArgv(proc, expectedSock) {
  if (Array.isArray(proc.cmdline)) {
    const ok =
      proc.cmdline.length === 5 &&
      proc.cmdline[0].length > 0 &&
      proc.cmdline[1] === 'daemon' &&
      proc.cmdline[2] === 'serve' &&
      proc.cmdline[3] === '--sock' &&
      proc.cmdline[4] === expectedSock;
    return { ok, reason: ok ? 'exact cmdline match' : `cmdline mismatch: ${proc.cmdline.join(' ').slice(0, 160)}` };
  }
  if (!HAS_PROC_FS && typeof proc.argsString === 'string' && proc.argsString.length > 0) {
    const ok = proc.argsString.endsWith(` daemon serve --sock ${expectedSock}`);
    return { ok, reason: ok ? 'ps args exact suffix match' : `ps args mismatch: ${proc.argsString.slice(0, 160)}` };
  }
  return { ok: false, reason: 'missing or unreadable process cmdline' };
}

function verifyDaemonIdentity(record) {
  if (!record || !Number.isInteger(record.pid) || record.pid <= 0) return { owned: false, reason: 'missing pid record' };
  if (!record.startTimeTicks) return { owned: false, reason: 'missing recorded startTimeTicks' };
  const proc = readProcSnapshot(record.pid);
  if (!proc) return { owned: false, reason: isPidAlive(record.pid) ? 'cannot inspect process metadata' : 'process exited' };
  if (/^Z/.test(proc.state || '')) return { owned: false, reason: 'process is zombie' };
  if (proc.startTimeTicks !== record.startTimeTicks) return { owned: false, reason: 'startTimeTicks mismatch (PID reused)' };
  const argvMatch = matchesDaemonArgv(proc, record.sock);
  if (!argvMatch.ok) return { owned: false, reason: argvMatch.reason };
  const pidFile = readPidFile(record.sock);
  if (!pidFile || pidFile.pid !== record.pid) return { owned: false, reason: `pid file mismatch (${pidFile?.raw ?? 'missing'})` };
  return { owned: true, reason: 'verified' };
}

async function startFreshDaemon(sockPath, label) {
  const before = parseJson(runHemSync(['daemon', 'status'], sockPath), `${label} initial status`);
  assert.equal(before.running, false, `${label} must not already be running`);
  const startRes = runHemSync(['daemon', 'start'], sockPath, { timeoutMs: 20000 });
  assert.equal(startRes.status, 0, `${label} start exit 0: ${startRes.stderr}`);
  const startJson = parseJson(startRes, `${label} start`);
  assert.equal(startJson.started, true, `${label} expected fresh daemon start`);
  const sockId = readSocketId(sockPath);
  assert.ok(sockId && sockId.isSocket, `${label} socket must exist`);
  assert.equal(sockId.mode, 0o600, `${label} socket mode must be 0600`);
  const statusJson = parseJson(runHemSync(['daemon', 'status'], sockPath), `${label} status`);
  assert.equal(statusJson.running, true, `${label} must report running: true`);
  assert.equal(statusJson.pid, startJson.pid, `${label} pid mismatch`);
  const proc = readProcSnapshot(startJson.pid);
  const record = {
    label,
    sock: sockPath,
    pid: startJson.pid,
    startedAt: statusJson.startedAt,
    startTimeTicks: proc?.startTimeTicks ?? null,
    socketId: sockId,
    stopped: false,
  };
  assert.equal(verifyDaemonIdentity(record).owned, true, `${label} initial ownership check failed`);
  return record;
}

async function stopOwnedDaemon(record, { graceMs = STOP_TIMEOUT_MS, allowForce = true } = {}) {
  const out = { label: record.label, pid: record.pid, exited: false, socketRemoved: false, pidRemoved: false, stopJson: null, ownershipError: null, forcedSignal: null };
  if (record.stopped || !isPidAlive(record.pid)) {
    record.stopped = true;
    out.exited = true;
    out.socketRemoved = !fs.existsSync(record.sock);
    out.pidRemoved = !fs.existsSync(`${record.sock}.pid`);
    return out;
  }
  const check = verifyDaemonIdentity(record);
  if (!check.owned) {
    out.ownershipError = check.reason;
    return out;
  }
  const stopRes = runHemSync(['daemon', 'stop'], record.sock, { timeoutMs: Math.max(10000, graceMs + 2000) });
  out.stopStatus = stopRes.status;
  out.stopRpcMs = stopRes.elapsedMs;
  if (stopRes.status === 0) {
    try { out.stopJson = JSON.parse(stopRes.stdout); } catch {}
  } else {
    out.stopError = (stopRes.stderr || stopRes.stdout || stopRes.error || `exit ${stopRes.status}`).trim();
  }
  const wait = await waitForExit(record.pid, graceMs);
  out.exitWaitMs = wait.waitMs;
  out.exited = wait.exited;
  if (!out.exited && allowForce) {
    const recheck = verifyDaemonIdentity(record);
    if (recheck.owned) {
      out.forcedSignal = 'SIGTERM';
      try { process.kill(record.pid, 'SIGTERM'); } catch {}
      out.exited = (await waitForExit(record.pid, 2000)).exited;
    } else {
      out.ownershipError = `refused SIGTERM: ${recheck.reason}`;
    }
  }
  if (!out.exited && allowForce && !out.ownershipError) {
    const recheck = verifyDaemonIdentity(record);
    if (recheck.owned) {
      out.forcedSignal = 'SIGKILL';
      try { process.kill(record.pid, 'SIGKILL'); } catch {}
      out.exited = (await waitForExit(record.pid, 2000)).exited;
    } else {
      out.ownershipError = `refused SIGKILL: ${recheck.reason}`;
    }
  }
  out.socketRemoved = !fs.existsSync(record.sock);
  out.pidRemoved = !fs.existsSync(`${record.sock}.pid`);
  if (out.exited) record.stopped = true;
  return out;
}

async function leaveDeadSocketFile(sockPath) {
  try { fs.unlinkSync(sockPath); } catch {}
  const child = spawn(
    process.execPath,
    ['-e', "const net=require('net');const s=net.createServer();s.listen(process.argv[1],()=>{process.stdout.write('READY\\n');});setTimeout(()=>{},30000);", sockPath],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  );
  const exitPromise = new Promise((resolve) => child.once('exit', resolve));
  await new Promise((resolve, reject) => {
    let out = '';
    const timer = setTimeout(() => reject(new Error('dead socket helper timeout')), 10000);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (d) => {
      out += d;
      if (out.includes('READY')) { clearTimeout(timer); resolve(); }
    });
    child.once('error', (e) => { clearTimeout(timer); reject(e); });
  });
  const sockId = readSocketId(sockPath);
  assert.ok(sockId && sockId.isSocket, 'dead socket helper must bind Unix socket');
  child.kill('SIGKILL');
  await exitPromise;
  assert.ok(fs.existsSync(sockPath), 'SIGKILLed helper must leave stale socket file');
  return { deadPid: child.pid, sockId };
}

async function startStalledPeer(sockPath) {
  try { fs.unlinkSync(sockPath); } catch {}
  const code = `
const net = require('net');
const held = [];
let seen = 0;
const s = net.createServer((sock) => {
  seen += 1;
  held.push(sock);
  sock.on('error', () => {});
  process.stdout.write('CONN ' + seen + '\\n');
});
s.listen(process.argv[1], () => {
  process.stdout.write('READY\\n');
});
process.stdin.resume();
process.stdin.on('end', () => {
  for (const c of held) { try { c.destroy(); } catch {} }
  s.close(() => process.exit(0));
});
`;
  const child = spawn(process.execPath, ['-e', code, sockPath], { stdio: ['pipe', 'pipe', 'pipe'] });
  let connectionsSeen = 0;
  let exited = false;
  const exitPromise = new Promise((resolve) => {
    child.once('exit', () => { exited = true; resolve(); });
  });
  await new Promise((resolve, reject) => {
    let buf = '';
    let err = '';
    const timer = setTimeout(() => reject(new Error(`stalled peer start timeout: ${err}`)), 10000);
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (d) => {
      buf += d;
      for (const line of buf.split('\n')) {
        if (line.trim() === 'READY') { clearTimeout(timer); resolve(); }
        const m = /^CONN (\d+)$/.exec(line.trim());
        if (m) connectionsSeen = Number.parseInt(m[1], 10);
      }
      buf = buf.slice(buf.lastIndexOf('\n') + 1);
    });
    child.stderr.on('data', (d) => { err += d; });
    child.once('error', (e) => { clearTimeout(timer); reject(e); });
  });
  const sockId = readSocketId(sockPath);
  assert.ok(sockId && sockId.isSocket, 'stalled peer must bind Unix socket');
  const proc = readProcSnapshot(child.pid);
  return {
    pid: child.pid,
    startTimeTicks: proc?.startTimeTicks ?? null,
    sockId,
    getConnectionsSeen: () => connectionsSeen,
    isAlive: () => !exited && isPidAlive(child.pid),
    close: async () => {
      if (exited) return;
      try { child.stdin.end(); } catch {}
      const done = await Promise.race([exitPromise.then(() => true), sleep(2000).then(() => false)]);
      if (!done && !exited) {
        try { child.kill('SIGTERM'); } catch {}
        await Promise.race([exitPromise, sleep(1500)]);
      }
      try { fs.unlinkSync(sockPath); } catch {}
    },
  };
}

async function startTricklePeer(sockPath) {
  try { fs.unlinkSync(sockPath); } catch {}
  const code = `
const net = require('net');
const timers = new Set();
const held = [];
let seen = 0;
const s = net.createServer((sock) => {
  seen += 1;
  held.push(sock);
  sock.on('error', () => {});
  process.stdout.write('CONN ' + seen + '\\n');
  let sent = 0;
  const t = setInterval(() => {
    if (sock.destroyed || sent >= 20) {
      clearInterval(t);
      timers.delete(t);
      return;
    }
    sent += 1;
    try { sock.write('{'); } catch {}
  }, 200);
  timers.add(t);
  sock.on('close', () => { clearInterval(t); timers.delete(t); });
});
s.listen(process.argv[1], () => {
  process.stdout.write('READY\\n');
});
process.stdin.resume();
process.stdin.on('end', () => {
  for (const t of timers) clearInterval(t);
  for (const c of held) { try { c.destroy(); } catch {} }
  s.close(() => process.exit(0));
});
`;
  const child = spawn(process.execPath, ['-e', code, sockPath], { stdio: ['pipe', 'pipe', 'pipe'] });
  let connectionsSeen = 0;
  let exited = false;
  const exitPromise = new Promise((resolve) => {
    child.once('exit', () => { exited = true; resolve(); });
  });
  await new Promise((resolve, reject) => {
    let buf = '';
    let err = '';
    const timer = setTimeout(() => reject(new Error(`trickle peer start timeout: ${err}`)), 10000);
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (d) => {
      buf += d;
      for (const line of buf.split('\n')) {
        if (line.trim() === 'READY') { clearTimeout(timer); resolve(); }
        const m = /^CONN (\d+)$/.exec(line.trim());
        if (m) connectionsSeen = Number.parseInt(m[1], 10);
      }
      buf = buf.slice(buf.lastIndexOf('\n') + 1);
    });
    child.stderr.on('data', (d) => { err += d; });
    child.once('error', (e) => { clearTimeout(timer); reject(e); });
  });
  const sockId = readSocketId(sockPath);
  assert.ok(sockId && sockId.isSocket, 'trickle peer must bind Unix socket');
  return {
    pid: child.pid,
    sockId,
    getConnectionsSeen: () => connectionsSeen,
    isAlive: () => !exited && isPidAlive(child.pid),
    close: async () => {
      if (exited) return;
      try { child.stdin.end(); } catch {}
      const done = await Promise.race([exitPromise.then(() => true), sleep(2000).then(() => false)]);
      if (!done && !exited) {
        try { child.kill('SIGTERM'); } catch {}
        await Promise.race([exitPromise, sleep(1500)]);
      }
      try { fs.unlinkSync(sockPath); } catch {}
    },
  };
}

function buildLargeSyntheticSource(bars, bpm) {
  return `// @hemiola 2
// Synthetic fixture for issue #34 busy daemon vs unresponsive peer test
const p = daw.project({ title: 'Issue 34 Large Synthetic', tempo: ${bpm}, bars: ${bars} })
p.channel('kick', { synth: 'kick', gainDb: -4 })
p.channel('bass', { synth: 'bass', gainDb: -9 })
const kPat = p.pattern('kPat', { bars: 1 }).steps('kick', 'x . . . . . . . . . . . . . . .')
const bPat = p.pattern('bPat', { bars: 1 }).notes('bass', [{ beat: 0, dur: 1.5, note: 'c2', vel: 0.7 }])
p.clip(kPat, { bar: 0, repeat: ${bars} })
p.clip(bPat, { bar: 0, repeat: ${bars} })
`;
}

function summarizeMs(values) {
  if (!values.length) return { count: 0, minMs: null, medianMs: null, maxMs: null };
  const sorted = [...values].sort((a, b) => a - b);
  return {
    count: sorted.length,
    minMs: sorted[0],
    medianMs: sorted[Math.floor(sorted.length / 2)],
    maxMs: sorted[sorted.length - 1],
  };
}

const ownedRecords = [];
let stalledPeer = null;
let tricklePeer = null;
const report = {
  issue: 34,
  hemBin,
  runDir,
  config: { bars: LARGE_BARS, bpm: LARGE_BPM, probeTimeoutMs: PROBE_TIMEOUT_MS, cliDeadlineMs: CLI_DEADLINE_MS },
  scenarios: {},
  cleanup: [],
  passed: false,
};

let testError = null;
try {
  // ---- 1. Unrelated sentinel daemon with a saved snapshot ----
  const sentinel = await startFreshDaemon(sentinelSock, 'sentinel');
  ownedRecords.push(sentinel);
  const sentSnapRes = runHemSync(['session', 'snapshot', 'save', '--label', 'sent-snap', '--name', 'sentinel'], sentinelSock);
  assert.equal(sentSnapRes.status, 0, `sentinel snapshot save failed: ${sentSnapRes.stderr}`);
  const sentSnapJson = parseJson(sentSnapRes, 'sentinel snapshot save');
  assert.equal(sentSnapJson.snapshot?.label, 'sent-snap', 'sentinel snapshot label must match --label');
  const badPosSnap = runHemSync(['session', 'snapshot', 'save', 'x', '--name', 'sentinel'], sentinelSock);
  assert.notEqual(badPosSnap.status, 0, 'positional snapshot label must be rejected instead of saving empty label');
  report.scenarios.sentinel = { pid: sentinel.pid, startedAt: sentinel.startedAt, socketIno: sentinel.socketId.ino, snapshotId: sentSnapJson.snapshot?.id };

  // ---- 2. Missing socket vs dead leftover socket ----
  const missStatus = runHemSync(['daemon', 'status'], deadSockPath);
  assert.equal(missStatus.status, 0, 'missing socket status exit 0');
  assert.equal(parseJson(missStatus, 'missing status').running, false, 'missing socket must report running: false');
  assert.ok(missStatus.elapsedMs < CLI_DEADLINE_MS, `missing status exceeded deadline (${missStatus.elapsedMs}ms)`);
  let missPingErr = null;
  try { await rawRpc(deadSockPath, 'ping', {}, PROBE_TIMEOUT_MS); } catch (e) { missPingErr = e; }
  assert.equal(missPingErr?.code, 'ENOENT', `expected ENOENT on missing socket, got ${missPingErr?.code}`);

  const deadSock = await leaveDeadSocketFile(deadSockPath);
  const deadStatus = runHemSync(['daemon', 'status'], deadSockPath);
  assert.equal(deadStatus.status, 0, 'dead socket status exit 0');
  assert.equal(parseJson(deadStatus, 'dead status').running, false, 'dead socket must report running: false');
  assert.ok(deadStatus.elapsedMs < CLI_DEADLINE_MS, `dead status exceeded deadline (${deadStatus.elapsedMs}ms)`);
  let deadPingErr = null;
  try { await rawRpc(deadSockPath, 'ping', {}, PROBE_TIMEOUT_MS); } catch (e) { deadPingErr = e; }
  assert.equal(deadPingErr?.code, 'ECONNREFUSED', `expected ECONNREFUSED on dead socket, got ${deadPingErr?.code}`);
  const deadStop = runHemSync(['daemon', 'stop'], deadSockPath);
  assert.equal(deadStop.status, 0, 'dead socket stop exit 0');
  assert.equal(parseJson(deadStop, 'dead stop').wasRunning, false, 'dead socket stop must report wasRunning: false');
  try { fs.unlinkSync(deadSockPath); } catch {}
  report.scenarios.deadSocket = {
    missingStatusMs: missStatus.elapsedMs,
    missingPingCode: missPingErr.code,
    deadPid: deadSock.deadPid,
    deadStatusMs: deadStatus.elapsedMs,
    deadPingCode: deadPingErr.code,
    deadStopWasRunning: false,
  };
  console.log('dead/missing socket OK', report.scenarios.deadSocket);

  // ---- 3. Stalled synthetic peer (accepts socket, never replies) ----
  stalledPeer = await startStalledPeer(stalledSockPath);
  let stalledPingErr = null;
  try { await rawRpc(stalledSockPath, 'ping', {}, PROBE_TIMEOUT_MS); } catch (e) { stalledPingErr = e; }
  assert.equal(stalledPingErr?.code, 'ETIMEDOUT', `expected ETIMEDOUT on stalled peer, got ${stalledPingErr?.code}`);
  assert.ok(stalledPingErr.elapsedMs < PROBE_TIMEOUT_MS + 1000, 'stalled ping exceeded bounded deadline');

  const stalledStatus = runHemSync(['daemon', 'status'], stalledSockPath);
  assert.notEqual(stalledStatus.status, 0, 'stalled status must exit non-zero for uncertain peer');
  const stalledStatusJson = parseJson(stalledStatus, 'stalled status');
  assert.equal(stalledStatusJson.status, 'uncertain', 'stalled status must report status: uncertain');
  assert.notEqual(stalledStatusJson.running, false, 'stalled status must not mask uncertain peer as running: false');
  assert.equal(stalledStatusJson.error?.kind, 'DaemonUncertain', 'stalled status must report DaemonUncertain');
  assert.match(stalledStatusJson.error?.message || '', /timed out|uncertain/i, 'stalled status must explain uncertainty');
  assert.ok(stalledStatus.elapsedMs < CLI_DEADLINE_MS, `stalled status exceeded deadline (${stalledStatus.elapsedMs}ms)`);

  const stalledStart = runHemSync(['daemon', 'start'], stalledSockPath);
  assert.notEqual(stalledStart.status, 0, 'daemon start must refuse to replace stalled peer');
  assert.match(stalledStart.stderr + stalledStart.stdout, /uncertain|refusing/i, 'start must explain uncertainty');
  assert.ok(stalledStart.elapsedMs < CLI_DEADLINE_MS, `stalled start exceeded deadline (${stalledStart.elapsedMs}ms)`);

  const stalledStop = runHemSync(['daemon', 'stop'], stalledSockPath);
  assert.notEqual(stalledStop.status, 0, 'daemon stop must refuse to signal stalled peer');
  assert.match(stalledStop.stderr + stalledStop.stdout, /uncertain|refusing/i, 'stop must explain uncertainty');
  assert.ok(stalledStop.elapsedMs < CLI_DEADLINE_MS, `stalled stop exceeded deadline (${stalledStop.elapsedMs}ms)`);

  const stalledCall = runHemSync(['session', 'status', '--name', 's34'], stalledSockPath);
  assert.notEqual(stalledCall.status, 0, 'session status must fail fast on stalled peer');
  assert.match(stalledCall.stderr + stalledCall.stdout, /uncertain|refusing/i, 'session status must explain uncertainty');
  assert.ok(stalledCall.elapsedMs < CLI_DEADLINE_MS, `stalled session status exceeded deadline (${stalledCall.elapsedMs}ms)`);

  const stalledSockAfter = readSocketId(stalledSockPath);
  assert.equal(stalledPeer.isAlive(), true, 'stalled synthetic peer must remain alive (never signalled)');
  assert.equal(stalledSockAfter?.ino, stalledPeer.sockId.ino, 'stalled socket inode must be unchanged');
  assert.ok(stalledPeer.getConnectionsSeen() >= 4, `expected stalled peer to see probe connections, got ${stalledPeer.getConnectionsSeen()}`);
  report.scenarios.stalledPeer = {
    pid: stalledPeer.pid,
    connectionsSeen: stalledPeer.getConnectionsSeen(),
    pingErrorCode: stalledPingErr.code,
    pingMs: stalledPingErr.elapsedMs,
    statusMs: stalledStatus.elapsedMs,
    statusExit: stalledStatus.status,
    statusState: stalledStatusJson.status,
    statusRunning: stalledStatusJson.running,
    startStatus: stalledStart.status,
    startMs: stalledStart.elapsedMs,
    stopStatus: stalledStop.status,
    stopMs: stalledStop.elapsedMs,
    callStatus: stalledCall.status,
    callMs: stalledCall.elapsedMs,
    peerPreserved: true,
    socketInoUnchanged: true,
  };
  await stalledPeer.close();
  stalledPeer = null;
  console.log('stalled synthetic peer OK', report.scenarios.stalledPeer);

  // ---- 3b. Trickle synthetic peer (1 byte every 200ms; tests absolute deadline) ----
  tricklePeer = await startTricklePeer(trickleSockPath);
  const trickleStatus = runHemSync(['daemon', 'status'], trickleSockPath, { timeoutMs: CLI_DEADLINE_MS });
  assert.notEqual(trickleStatus.status, 0, 'trickle status must exit non-zero');
  const trickleStatusJson = parseJson(trickleStatus, 'trickle status');
  assert.equal(trickleStatusJson.status, 'uncertain', 'trickle status must report uncertain');
  assert.notEqual(trickleStatusJson.running, false, 'trickle status must not report running: false');
  assert.match(trickleStatusJson.error?.message || '', /timed out/i, 'trickle status must time out at absolute deadline');
  assert.ok(trickleStatus.elapsedMs < PROBE_TIMEOUT_MS + 1800, `trickle status exceeded absolute deadline (${trickleStatus.elapsedMs}ms)`);
  const trickleStart = runHemSync(['daemon', 'start'], trickleSockPath, { timeoutMs: CLI_DEADLINE_MS });
  assert.notEqual(trickleStart.status, 0, 'daemon start must refuse trickle peer');
  assert.match(trickleStart.stderr + trickleStart.stdout, /uncertain|refusing/i);
  const trickleStop = runHemSync(['daemon', 'stop'], trickleSockPath, { timeoutMs: CLI_DEADLINE_MS });
  assert.notEqual(trickleStop.status, 0, 'daemon stop must refuse trickle peer');
  assert.match(trickleStop.stderr + trickleStop.stdout, /uncertain|refusing/i);
  assert.equal(tricklePeer.isAlive(), true, 'trickle peer must remain alive');
  assert.equal(readSocketId(trickleSockPath)?.ino, tricklePeer.sockId.ino, 'trickle socket inode must be unchanged');
  report.scenarios.tricklePeer = {
    pid: tricklePeer.pid,
    connectionsSeen: tricklePeer.getConnectionsSeen(),
    statusExit: trickleStatus.status,
    statusMs: trickleStatus.elapsedMs,
    statusState: trickleStatusJson.status,
    startStatus: trickleStart.status,
    stopStatus: trickleStop.status,
  };
  await tricklePeer.close();
  tricklePeer = null;
  console.log('trickle synthetic peer OK', report.scenarios.tricklePeer);

  // ---- 4. Busy render daemon: status & ping before, during, after with two clients ----
  const target = await startFreshDaemon(targetSock, 'busy-target');
  ownedRecords.push(target);
  const scriptRes = runHemSync(['session', 'script', '-', '--name', 'large'], targetSock, {
    input: buildLargeSyntheticSource(LARGE_BARS, LARGE_BPM),
    timeoutMs: 60000,
  });
  assert.equal(scriptRes.status, 0, `large script failed: ${scriptRes.stderr}`);
  const scriptJson = parseJson(scriptRes, 'large script');
  const snapSaveRes = runHemSync(['session', 'snapshot', 'save', '--label', 'before-render', '--name', 'large'], targetSock);
  assert.equal(snapSaveRes.status, 0, `snapshot save failed: ${snapSaveRes.stderr}`);
  const snapSaveJson = parseJson(snapSaveRes, 'snapshot save');
  assert.equal(snapSaveJson.snapshot?.label, 'before-render', 'snapshot label must match --label');
  const baseRev = snapSaveJson.snapshot?.rev ?? scriptJson.rev;
  const baseHash = scriptJson.sourceHash;
  const baseSnapId = snapSaveJson.snapshot?.id;
  assert.ok(baseSnapId, 'expected snapshot id');

  // Before render
  const beforePing = await rawRpc(targetSock, 'ping', {}, PROBE_TIMEOUT_MS);
  const beforeStatusRes = runHemSync(['daemon', 'status'], targetSock);
  assert.equal(beforeStatusRes.status, 0, 'before render status exit 0');
  const beforeStatus = parseJson(beforeStatusRes, 'before status');
  assert.equal(beforePing.result.pong, true);
  assert.equal(beforePing.result.busy, false);
  assert.equal(beforePing.result.queuedRequests, 0);
  assert.equal(beforePing.result.activeMethod, undefined);
  assert.equal(beforeStatus.running, true);
  assert.equal(beforeStatus.busy, false);
  assert.equal(beforeStatus.pid, target.pid);

  // Launch Client A render
  const expectedFrames = Math.round(((LARGE_BARS * 4 * 60) / LARGE_BPM) * ENGINE_SR);
  const expectedWavBytes = 44 + expectedFrames * CHANNELS * 2;
  const outWav = path.join(outDir, 'large.wav');
  let renderSettled = false;
  const renderPromise = runHemAsync(['session', 'render', outWav, '--name', 'large'], targetSock, {
    timeoutMs: RENDER_TIMEOUT_MS,
  }).then((res) => { renderSettled = true; return res; });

  // Client B observes ping & status while Client A renders, queues snapshot.list, and tests start/stop safety
  const pingDuring = [];
  const statusDuring = [];
  let queuedSnapPromise = null;
  let queuedPing = null;
  let inFlightStart = null;
  let inFlightStop = null;
  let stopCheckedWhileBusy = false;

  await sleep(20);
  let round = 0;
  while (!renderSettled && round < 200) {
    round += 1;
    const p = await rawRpc(targetSock, 'ping', {}, PROBE_TIMEOUT_MS);
    if (!renderSettled) {
      pingDuring.push({
        ms: p.elapsedMs,
        busy: p.result.busy,
        activeMethod: p.result.activeMethod ?? null,
        activeSession: p.result.activeSession ?? null,
        activeElapsedMs: p.result.activeElapsedMs ?? null,
        queuedRequests: p.result.queuedRequests,
      });
    }
    const sRes = runHemSync(['daemon', 'status'], targetSock, { timeoutMs: CLI_DEADLINE_MS });
    if (!renderSettled) {
      const sJson = parseJson(sRes, 'in-flight status');
      statusDuring.push({
        ms: sRes.elapsedMs,
        running: sJson.running,
        busy: sJson.busy,
        activeMethod: sJson.activeMethod ?? null,
        queuedRequests: sJson.queuedRequests,
      });
    }
    if (!queuedSnapPromise && p.result.busy === true && !renderSettled) {
      // Second client queues a Store operation behind the active render
      queuedSnapPromise = rawRpc(targetSock, 'session.snapshot.list', { name: 'large' }, RENDER_TIMEOUT_MS);
      queuedSnapPromise.catch(() => {});
      await sleep(40);
      const qp = await rawRpc(targetSock, 'ping', {}, PROBE_TIMEOUT_MS);
      assert.equal(qp.result.pong, true, 'ping must stay responsive while second client is queued');
      queuedPing = {
        ms: qp.elapsedMs,
        pong: qp.result.pong,
        busy: qp.result.busy,
        queuedRequests: qp.result.queuedRequests,
        activeMethod: qp.result.activeMethod ?? null,
        stillInFlight: !renderSettled,
      };
      if (!renderSettled) {
        const startRes = runHemSync(['daemon', 'start'], targetSock, { timeoutMs: CLI_DEADLINE_MS });
        const startJson = parseJson(startRes, 'in-flight daemon start');
        assert.equal(startRes.status, 0, 'in-flight daemon start must exit 0');
        assert.equal(startJson.started, false, 'in-flight daemon start must NOT replace busy daemon');
        inFlightStart = { status: startRes.status, started: startJson.started, ms: startRes.elapsedMs };
      }
      if (!renderSettled) {
        const stopRes = runHemSync(['daemon', 'stop'], targetSock, { timeoutMs: CLI_DEADLINE_MS });
        const stillBusyAfterStop = !renderSettled;
        inFlightStop = {
          status: stopRes.status,
          ms: stopRes.elapsedMs,
          stillBusyAfterStop,
          output: (stopRes.stderr || stopRes.stdout).trim().slice(0, 200),
        };
        if (stillBusyAfterStop) {
          stopCheckedWhileBusy = true;
          assert.notEqual(stopRes.status, 0, 'daemon stop must refuse to interrupt busy render');
          assert.match(stopRes.stderr + stopRes.stdout, /busy|refusing/i, 'stop must explain busy state');
        }
      }
    }
    await sleep(40);
  }

  const renderRes = await renderPromise;
  assert.equal(renderRes.timedOut, false, `render timed out after ${RENDER_TIMEOUT_MS}ms`);
  assert.equal(renderRes.status, 0, `render failed: ${renderRes.stderr}`);
  const renderJson = parseJson(renderRes, 'large render');
  assert.equal(renderJson.cached, false, 'expected cold render');
  assert.equal(renderJson.sampleRate, ENGINE_SR);
  assert.equal(renderJson.channels, CHANNELS);
  assert.equal(renderJson.frames, expectedFrames);
  assert.ok(renderJson.peak > 0.01, `expected non-silent render, peak=${renderJson.peak}`);
  assert.equal(fs.statSync(outWav).size, expectedWavBytes, 'WAV byte size mismatch');

  const busyPings = pingDuring.filter((x) => x.busy === true && x.activeMethod === 'session.render');
  const busyStatuses = statusDuring.filter((x) => x.running === true && x.busy === true && x.activeMethod === 'session.render');
  assert.ok(busyPings.length >= 1, `expected at least one busy ping during render (saw ${pingDuring.length} probes); increase LARGE_BARS if render finished too quickly`);
  assert.ok(busyStatuses.length >= 1, `expected at least one busy daemon status during render (saw ${statusDuring.length} probes); increase LARGE_BARS if render finished too quickly`);
  assert.equal(busyPings[0].activeSession, 'large', 'activeSession must report large');
  for (const p of pingDuring) {
    assert.ok(p.ms < PROBE_TIMEOUT_MS, `ping latency ${p.ms}ms exceeded probe deadline`);
  }
  assert.ok(queuedSnapPromise, 'expected second client snapshot.list to be queued during render');
  const queuedSnap = await queuedSnapPromise;
  assert.ok(queuedSnap.result.snapshots.some((s) => s.id === baseSnapId && s.label === 'before-render'), 'queued snapshot.list must preserve baseline snapshot');

  // After render
  const afterPing = await rawRpc(targetSock, 'ping', {}, PROBE_TIMEOUT_MS);
  const afterStatusRes = runHemSync(['daemon', 'status'], targetSock);
  assert.equal(afterStatusRes.status, 0, 'after render status exit 0');
  const afterStatus = parseJson(afterStatusRes, 'after status');
  assert.equal(afterPing.result.pong, true);
  assert.equal(afterPing.result.busy, false);
  assert.equal(afterPing.result.queuedRequests, 0);
  assert.equal(afterPing.result.activeMethod, undefined);
  assert.equal(afterStatus.running, true);
  assert.equal(afterStatus.busy, false);
  assert.equal(afterStatus.pid, target.pid);
  assert.equal(readSocketId(targetSock)?.ino, target.socketId.ino, 'target socket inode must be unchanged');

  const postStatus = parseJson(runHemSync(['session', 'status', '--name', 'large'], targetSock), 'post-render session status');
  assert.equal(postStatus.rev, baseRev, 'session rev must be unchanged');
  assert.equal(postStatus.sourceHash, baseHash, 'session sourceHash must be unchanged');

  // Oversized method/name must not break probe/status
  const hugeMethod = 'x'.repeat(70 * 1024);
  let hugeMethodErr = null;
  try { await rawRpc(targetSock, hugeMethod, {}, CLI_DEADLINE_MS); } catch (e) { hugeMethodErr = e; }
  assert.equal(hugeMethodErr?.payload?.kind, 'Error', 'oversized unknown method must return Error');
  const hugeName = 'n'.repeat(70 * 1024);
  let hugeNameErr = null;
  try { await rawRpc(targetSock, 'session.status', { name: hugeName }, CLI_DEADLINE_MS); } catch (e) { hugeNameErr = e; }
  assert.ok(hugeNameErr && /session name/i.test(hugeNameErr.message), `oversized session name must be rejected, got ${hugeNameErr?.message}`);
  const afterHugePing = await rawRpc(targetSock, 'ping', {}, PROBE_TIMEOUT_MS);
  assert.equal(afterHugePing.result.pong, true, 'ping must stay healthy after oversized method/name');
  const afterHugeStatus = runHemSync(['daemon', 'status'], targetSock, { timeoutMs: CLI_DEADLINE_MS });
  assert.equal(afterHugeStatus.status, 0, 'daemon status must stay healthy after oversized method/name');
  assert.equal(parseJson(afterHugeStatus, 'after huge status').running, true);

  const targetStop = await stopOwnedDaemon(target, { graceMs: STOP_TIMEOUT_MS, allowForce: false });
  assert.equal(targetStop.stopStatus, 0, `target stop failed: ${targetStop.stopError}`);
  assert.equal(targetStop.stopJson?.stopped, true);
  assert.equal(targetStop.exited, true);
  assert.equal(targetStop.socketRemoved, true);
  assert.equal(targetStop.pidRemoved, true);
  assert.equal(parseJson(runHemSync(['daemon', 'status'], targetSock), 'post-stop status').running, false);

  report.scenarios.busyRender = {
    pid: target.pid,
    renderWallMs: renderRes.elapsedMs,
    before: { pingMs: beforePing.elapsedMs, statusMs: beforeStatusRes.elapsedMs, busy: false },
    during: {
      pingSummary: summarizeMs(pingDuring.map((x) => x.ms)),
      statusSummary: summarizeMs(statusDuring.map((x) => x.ms)),
      busyPingCount: busyPings.length,
      busyStatusCount: busyStatuses.length,
      sampleBusyPing: busyPings[0],
      sampleBusyStatus: busyStatuses[0],
      queuedPing,
      inFlightStart,
      inFlightStop,
      stopCheckedWhileBusy,
      queuedSnapshotListMs: queuedSnap.elapsedMs,
    },
    after: { pingMs: afterPing.elapsedMs, statusMs: afterStatusRes.elapsedMs, busy: false },
    snapshotPreserved: true,
    stopOutcome: targetStop,
  };
  console.log('busy render vs unresponsive OK', {
    renderWallMs: renderRes.elapsedMs,
    busyPingCount: busyPings.length,
    busyStatusCount: busyStatuses.length,
    pingDuringMaxMs: report.scenarios.busyRender.during.pingSummary.maxMs,
    queuedPing,
    stopCheckedWhileBusy,
  });

  // ---- 5. Verify sentinel daemon and its snapshot stayed untouched ----
  const sentinelAfter = parseJson(runHemSync(['daemon', 'status'], sentinelSock), 'sentinel final status');
  assert.equal(sentinelAfter.running, true);
  assert.equal(sentinelAfter.pid, sentinel.pid);
  assert.equal(sentinelAfter.startedAt, sentinel.startedAt);
  assert.equal(readSocketId(sentinelSock)?.ino, sentinel.socketId.ino);
  assert.equal(verifyDaemonIdentity(sentinel).owned, true);
  const sentSnapsAfter = parseJson(runHemSync(['session', 'snapshot', 'list', '--name', 'sentinel'], sentinelSock), 'sentinel snapshot list');
  assert.ok(sentSnapsAfter.snapshots.some((s) => s.label === 'sent-snap'), 'sentinel snapshot must be preserved');
  report.scenarios.sentinelPreserved = { pid: sentinelAfter.pid, socketIno: sentinel.socketId.ino, snapshotPreserved: true };
  report.passed = true;
} catch (err) {
  testError = err;
  report.error = String(err && err.stack ? err.stack : err);
  console.error('ISSUE-34 FAILED:', err.message);
} finally {
  if (stalledPeer) await stalledPeer.close();
  if (tricklePeer) await tricklePeer.close();
  for (const record of [...ownedRecords].reverse()) {
    const res = await stopOwnedDaemon(record, { graceMs: STOP_TIMEOUT_MS, allowForce: true });
    report.cleanup.push(res);
    if (!res.exited) {
      console.error(`cleanup warning: ${record.label} (pid=${record.pid}) still alive (${res.ownershipError || 'exit failed'})`);
      if (!testError) testError = new Error(`cleanup failed for ${record.label}`);
    }
  }
  if (OUT_JSON) {
    fs.mkdirSync(path.dirname(OUT_JSON), { recursive: true });
    fs.writeFileSync(OUT_JSON, `${JSON.stringify(report, null, 2)}\n`);
  }
  const allExited = report.cleanup.every((c) => c.exited);
  if (!KEEP_TMP && allExited) fs.rmSync(runDir, { recursive: true, force: true });
}

if (testError) process.exit(1);
console.log('ISSUE-34 PASSED');
