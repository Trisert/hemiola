#!/usr/bin/env node
// Issue #4: Daemon lifecycle and shutdown test after a large synthetic render.
// Covers:
// - Isolated Unix socket paths (< 104 bytes), sample root, and output dir
// - Stale PID vs dead socket vs live unrelated process (PID reuse) vs live daemon
// - Large synthetic v2 render + immediate shutdown timing, RSS, and file cleanup
// - Live-but-busy observation during an in-flight render
// - Bounded ownership-checked cleanup preserving unrelated daemons
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const testDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(testDir, '..');
const hemiolaRoot = path.resolve(process.env.HEMIOLA_ROOT || repoRoot);
const hemBin = path.resolve(
  process.env.HEM_BIN || path.join(hemiolaRoot, 'rust/target/release/hem'),
);

const MAX_CACHE_BYTES = 128 * 1024 * 1024;
const ENGINE_SR = 48000;
const CHANNELS = 2;

const LARGE_BARS = Number.parseInt(process.env.LARGE_BARS || '176', 10);
const LARGE_BPM = Number.parseFloat(process.env.LARGE_BPM || '120');
const IS_DEFAULT_WORKLOAD = !process.env.LARGE_BARS && !process.env.LARGE_BPM;
const REQUIRE_OVER_CACHE = process.env.REQUIRE_OVER_CACHE === '1' || IS_DEFAULT_WORKLOAD;
const STOP_TIMEOUT_MS = Number.parseInt(process.env.STOP_TIMEOUT_MS || '5000', 10);
const RENDER_TIMEOUT_MS = Number.parseInt(process.env.RENDER_TIMEOUT_MS || '240000', 10);
const RPC_TIMEOUT_MS = Number.parseInt(process.env.RPC_TIMEOUT_MS || '15000', 10);
const OUT_JSON = process.env.OUT_JSON ? path.resolve(process.env.OUT_JSON) : null;
const KEEP_TMP = process.env.KEEP_TMP === '1';

if (!Number.isInteger(LARGE_BARS) || LARGE_BARS < 4 || LARGE_BARS > 450) {
  throw new Error(`LARGE_BARS must be an integer in [4, 450], got ${process.env.LARGE_BARS}`);
}
if (!Number.isFinite(LARGE_BPM) || LARGE_BPM <= 0 || LARGE_BPM > 300) {
  throw new Error(`LARGE_BPM must be finite in (0, 300], got ${process.env.LARGE_BPM}`);
}
const expectedConfigSec = (LARGE_BARS * 4 * 60) / LARGE_BPM;
if (!(expectedConfigSec > 0 && expectedConfigSec <= 900)) {
  throw new Error(`configured duration ${expectedConfigSec}s must be in (0, 900]`);
}
if (!fs.existsSync(hemBin)) {
  throw new Error(`hem binary not found at ${hemBin} (set HEM_BIN to override)`);
}

const uid = typeof process.getuid === 'function' ? process.getuid() : 'u';
const HAS_PROC_FS = fs.existsSync('/proc/self');
const defaultSharedSock = path.join(os.tmpdir(), `hemiola-${uid}.sock`);
const baseTmp = process.env.TMPDIR || path.join(os.homedir(), '.cache');
fs.mkdirSync(baseTmp, { recursive: true });
const runDir = fs.mkdtempSync(path.join(baseTmp, 'hem4.'));
const sampleRoot = path.join(runDir, 'samples');
const outDir = path.join(runDir, 'out');
const sentinelSock = path.join(runDir, 'u.sock');
const staleSock = path.join(runDir, 's.sock');
const targetSock = path.join(runDir, 't.sock');

try {
  fs.mkdirSync(sampleRoot, { recursive: true });
  fs.mkdirSync(outDir, { recursive: true });
  for (const sock of [sentinelSock, staleSock, targetSock]) {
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
  if (!KEEP_TMP) {
    fs.rmSync(runDir, { recursive: true, force: true });
  }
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

function runHemSync(args, sockPath, { input, timeoutMs = RPC_TIMEOUT_MS } = {}) {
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
    if (input !== undefined) {
      child.stdin.write(input);
    }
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

function rawRpc(sockPath, method, params = {}, timeoutMs = 1500) {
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
        if (msg.ok) finish(resolve, msg.result);
        else finish(reject, Object.assign(new Error(msg.error?.message || 'daemon error'), { payload: msg.error }));
      } catch (e) {
        finish(reject, new Error(`invalid JSON from daemon: ${buf.slice(0, 200)} (${e.message})`));
      }
    });
    socket.on('error', (err) => finish(reject, err));
    socket.on('close', () => finish(reject, Object.assign(new Error('daemon closed connection'), { code: 'ECONNRESET' })));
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
    return {
      isSocket: st.isSocket(),
      dev: st.dev,
      ino: st.ino,
      mode: st.mode & 0o777,
    };
  } catch {
    return null;
  }
}

function readProcSnapshot(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return null;
  if (!HAS_PROC_FS) {
    // Portable fallback (e.g. macOS/BSD) when /proc is unavailable.
    const r = spawnSync('ps', ['-p', String(pid), '-o', 'state=,lstart=,rss=,args='], {
      encoding: 'utf8',
      env: { ...process.env, LC_ALL: 'C' },
      timeout: 2000,
    });
    if (r.status !== 0 || !r.stdout) return null;
    const line = r.stdout.trim();
    const m = /^(\S+)\s+([A-Za-z]{3}\s+[A-Za-z]{3}\s+\d{1,2}\s+\d{2}:\d{2}:\d{2}\s+\d{4})\s+(\d+)\s+(.+)$/.exec(line);
    if (!m) return null;
    return {
      pid,
      state: m[1],
      startTimeTicks: m[2].replace(/\s+/g, ' '),
      cpuUserTicks: null,
      cpuSysTicks: null,
      cmdline: null,
      argsString: m[4],
      vmRssKiB: Number.parseInt(m[3], 10),
      vmHwmKiB: null,
    };
  }
  const base = `/proc/${pid}`;
  if (!fs.existsSync(base)) return null;
  let state = null;
  let startTimeTicks = null;
  let cpuUserTicks = null;
  let cpuSysTicks = null;
  try {
    const stat = fs.readFileSync(`${base}/stat`, 'utf8');
    const closeParen = stat.lastIndexOf(')');
    if (closeParen !== -1) {
      const rest = stat.slice(closeParen + 2).trim().split(/\s+/);
      state = rest[0] || null;
      cpuUserTicks = rest[11] ? Number.parseInt(rest[11], 10) : null;
      cpuSysTicks = rest[12] ? Number.parseInt(rest[12], 10) : null;
      startTimeTicks = rest[19] ? rest[19] : null;
    }
  } catch {
    return null;
  }
  let cmdline = null;
  try {
    const raw = fs.readFileSync(`${base}/cmdline`, 'utf8');
    if (raw.length > 0) {
      cmdline = (raw.endsWith('\0') ? raw.slice(0, -1) : raw).split('\0');
    }
  } catch {}
  let vmRssKiB = null;
  let vmHwmKiB = null;
  try {
    const status = fs.readFileSync(`${base}/status`, 'utf8');
    const rss = /^VmRSS:\s+(\d+)\s+kB$/m.exec(status);
    const hwm = /^VmHWM:\s+(\d+)\s+kB$/m.exec(status);
    if (rss) vmRssKiB = Number.parseInt(rss[1], 10);
    if (hwm) vmHwmKiB = Number.parseInt(hwm[1], 10);
  } catch {}
  return { pid, state, startTimeTicks, cpuUserTicks, cpuSysTicks, cmdline, argsString: null, vmRssKiB, vmHwmKiB };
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
    if (!isPidAlive(pid)) {
      return { exited: true, waitMs: +(performance.now() - t0).toFixed(2) };
    }
    await sleep(30);
  }
  return { exited: !isPidAlive(pid), waitMs: +(performance.now() - t0).toFixed(2) };
}

function matchesDaemonArgv(proc, expectedSock) {
  // Exact argv spawned by rust/src/daemon.rs ensure_daemon:
  //   <exe> daemon serve --sock <sock>
  if (Array.isArray(proc.cmdline)) {
    if (
      proc.cmdline.length === 5 &&
      proc.cmdline[0].length > 0 &&
      proc.cmdline[1] === 'daemon' &&
      proc.cmdline[2] === 'serve' &&
      proc.cmdline[3] === '--sock' &&
      proc.cmdline[4] === expectedSock
    ) {
      return { ok: true, reason: 'exact cmdline match' };
    }
    return { ok: false, reason: `cmdline mismatch: ${proc.cmdline.join(' ').slice(0, 160)}` };
  }
  if (!HAS_PROC_FS && typeof proc.argsString === 'string' && proc.argsString.length > 0) {
    const suffix = ` daemon serve --sock ${expectedSock}`;
    if (proc.argsString.endsWith(suffix)) {
      return { ok: true, reason: 'ps args exact suffix match' };
    }
    return { ok: false, reason: `ps args mismatch: ${proc.argsString.slice(0, 160)}` };
  }
  return { ok: false, reason: 'missing or unreadable process cmdline' };
}

function verifyDaemonIdentity(record) {
  if (!record || !Number.isInteger(record.pid) || record.pid <= 0) {
    return { owned: false, reason: 'missing pid record', proc: null };
  }
  if (!record.startTimeTicks) {
    return { owned: false, reason: 'missing recorded startTimeTicks', proc: null };
  }
  const proc = readProcSnapshot(record.pid);
  if (!proc) {
    if (!isPidAlive(record.pid)) return { owned: false, reason: 'process exited', proc: null };
    return { owned: false, reason: 'cannot inspect process metadata for pid', proc: null };
  }
  if (/^Z/.test(proc.state || '')) return { owned: false, reason: 'process is zombie', proc };
  if (!proc.startTimeTicks) {
    return { owned: false, reason: 'missing current startTimeTicks', proc };
  }
  if (proc.startTimeTicks !== record.startTimeTicks) {
    return { owned: false, reason: 'startTimeTicks mismatch (PID reused)', proc };
  }
  const argvMatch = matchesDaemonArgv(proc, record.sock);
  if (!argvMatch.ok) {
    return { owned: false, reason: argvMatch.reason, proc };
  }
  const pidFile = readPidFile(record.sock);
  if (!pidFile || pidFile.pid !== record.pid) {
    return { owned: false, reason: `pid file mismatch (${pidFile?.raw ?? 'missing'} != ${record.pid})`, proc };
  }
  return { owned: true, reason: 'verified', proc };
}

function readLogTail(sockPath, lines = 20) {
  try {
    return fs.readFileSync(`${sockPath}.log`, 'utf8').split('\n').slice(-lines).join('\n');
  } catch {
    return '';
  }
}

async function startFreshDaemon(sockPath, label) {
  const before = runHemSync(['daemon', 'status'], sockPath);
  assert.equal(before.status, 0, `${label} initial status exit 0`);
  const beforeJson = parseJson(before, `${label} initial status`);
  assert.equal(beforeJson.running, false, `${label} must not already be running`);

  const startRes = runHemSync(['daemon', 'start'], sockPath, { timeoutMs: 20000 });
  assert.equal(startRes.status, 0, `${label} daemon start exit 0: ${startRes.stderr}`);
  const startJson = parseJson(startRes, `${label} daemon start`);
  assert.equal(startJson.started, true, `${label} expected fresh daemon start`);
  assert.ok(Number.isInteger(startJson.pid) && startJson.pid > 0, `${label} invalid start pid`);

  const pidFile = readPidFile(sockPath);
  assert.ok(pidFile && pidFile.pid === startJson.pid, `${label} pid file must match started pid`);
  const sockId = readSocketId(sockPath);
  assert.ok(sockId && sockId.isSocket, `${label} socket must exist as Unix socket`);
  assert.equal(sockId.mode, 0o600, `${label} socket permissions must be 0600`);

  const statusRes = runHemSync(['daemon', 'status'], sockPath);
  assert.equal(statusRes.status, 0, `${label} status exit 0`);
  const statusJson = parseJson(statusRes, `${label} status`);
  assert.equal(statusJson.running, true, `${label} should report running: true`);
  assert.equal(statusJson.pid, startJson.pid, `${label} status pid mismatch`);
  const proc = readProcSnapshot(startJson.pid);
  const record = {
    label,
    sock: sockPath,
    pid: startJson.pid,
    startedAt: statusJson.startedAt,
    startTimeTicks: proc?.startTimeTicks ?? null,
    socketId: sockId,
    initialProc: proc,
    stopped: false,
  };
  const identity = verifyDaemonIdentity(record);
  assert.equal(identity.owned, true, `${label} initial ownership verification failed: ${identity.reason}`);
  return record;
}

async function stopOwnedDaemon(record, { graceMs = STOP_TIMEOUT_MS, allowForce = true } = {}) {
  const outcome = {
    label: record.label,
    pid: record.pid,
    alreadyExited: false,
    stopStatus: null,
    stopJson: null,
    stopError: null,
    stopRpcMs: null,
    exitWaitMs: null,
    exited: false,
    forcedSignal: null,
    socketRemoved: false,
    pidRemoved: false,
    ownershipError: null,
  };
  if (record.stopped) {
    outcome.alreadyExited = true;
    outcome.exited = !isPidAlive(record.pid);
    outcome.socketRemoved = !fs.existsSync(record.sock);
    outcome.pidRemoved = !fs.existsSync(`${record.sock}.pid`);
    return outcome;
  }
  if (!isPidAlive(record.pid)) {
    outcome.alreadyExited = true;
    outcome.exited = true;
    outcome.socketRemoved = !fs.existsSync(record.sock);
    outcome.pidRemoved = !fs.existsSync(`${record.sock}.pid`);
    record.stopped = true;
    return outcome;
  }

  const check = verifyDaemonIdentity(record);
  if (!check.owned) {
    outcome.ownershipError = check.reason;
    return outcome;
  }

  const stopRes = runHemSync(['daemon', 'stop'], record.sock, { timeoutMs: Math.max(10000, graceMs + 2000) });
  outcome.stopStatus = stopRes.status;
  outcome.stopRpcMs = stopRes.elapsedMs;
  if (stopRes.status === 0) {
    try {
      outcome.stopJson = JSON.parse(stopRes.stdout);
    } catch {
      outcome.stopError = `invalid stop JSON: ${stopRes.stdout.slice(0, 200)}`;
    }
  } else {
    outcome.stopError = (stopRes.stderr || stopRes.stdout || stopRes.error || `exit ${stopRes.status}`).trim();
  }

  const wait = await waitForExit(record.pid, graceMs);
  outcome.exitWaitMs = wait.waitMs;
  outcome.exited = wait.exited;

  if (!outcome.exited && allowForce) {
    const recheckTerm = verifyDaemonIdentity(record);
    if (recheckTerm.owned) {
      outcome.forcedSignal = 'SIGTERM';
      try { process.kill(record.pid, 'SIGTERM'); } catch {}
      const termWait = await waitForExit(record.pid, 2000);
      outcome.exited = termWait.exited;
      outcome.exitWaitMs = +(outcome.exitWaitMs + termWait.waitMs).toFixed(2);
    } else {
      outcome.ownershipError = `refused SIGTERM: ${recheckTerm.reason}`;
    }
  }
  if (!outcome.exited && allowForce && !outcome.ownershipError) {
    const recheckKill = verifyDaemonIdentity(record);
    if (recheckKill.owned) {
      outcome.forcedSignal = 'SIGKILL';
      try { process.kill(record.pid, 'SIGKILL'); } catch {}
      const killWait = await waitForExit(record.pid, 2000);
      outcome.exited = killWait.exited;
      outcome.exitWaitMs = +(outcome.exitWaitMs + killWait.waitMs).toFixed(2);
    } else {
      outcome.ownershipError = `refused SIGKILL: ${recheckKill.reason}`;
    }
  }

  outcome.socketRemoved = !fs.existsSync(record.sock);
  outcome.pidRemoved = !fs.existsSync(`${record.sock}.pid`);
  if (outcome.exited) record.stopped = true;
  return outcome;
}

async function spawnShortLivedDeadPid() {
  const child = spawn(process.execPath, ['-e', 'process.exit(0)'], { stdio: 'ignore' });
  await new Promise((resolve) => child.once('exit', resolve));
  assert.ok(Number.isInteger(child.pid) && child.pid > 0, 'expected dead child pid');
  assert.equal(isPidAlive(child.pid), false, `dead child pid ${child.pid} must not be alive`);
  return child.pid;
}

async function leaveDeadSocketFile(sockPath) {
  try { fs.unlinkSync(sockPath); } catch {}
  const child = spawn(
    process.execPath,
    ['-e', "const net=require('net');const s=net.createServer();s.listen(process.argv[1],()=>{process.stdout.write('READY\\n');});setTimeout(()=>{},30000);", sockPath],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  );
  let exited = false;
  const exitPromise = new Promise((resolve) => {
    child.once('exit', () => {
      exited = true;
      resolve();
    });
  });
  try {
    await new Promise((resolve, reject) => {
      let out = '';
      let err = '';
      let settled = false;
      const finish = (fn, val) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        fn(val);
      };
      const timer = setTimeout(() => finish(reject, new Error(`dead socket helper timeout: ${err}`)), 15000);
      child.stdout.setEncoding('utf8');
      child.stderr.setEncoding('utf8');
      child.stdout.on('data', (d) => {
        out += d;
        if (out.includes('READY')) finish(resolve);
      });
      child.stderr.on('data', (d) => { err += d; });
      child.once('error', (e) => finish(reject, e));
      child.once('exit', (code) => finish(reject, new Error(`dead socket helper exited early (${code}): ${err}`)));
    });
    const sockId = readSocketId(sockPath);
    assert.ok(sockId && sockId.isSocket, 'dead socket helper must bind Unix socket');
    child.kill('SIGKILL');
    await exitPromise;
    assert.ok(fs.existsSync(sockPath), 'SIGKILLed socket helper should leave stale socket file');
    return { deadPid: child.pid, sockId };
  } finally {
    if (!exited && child.pid) {
      try { child.kill('SIGKILL'); } catch {}
      await Promise.race([exitPromise, sleep(2000)]);
    }
  }
}

function buildLargeSyntheticSource(bars, bpm) {
  // Purely synthetic Hemiola v2 project with zero external/private samples.
  // Sparse percussive hits + periodic bass keep CPU reasonable while generating
  // large stereo PCM buffers (48 kHz * 2 ch * 4 bytes/sample).
  return `// @hemiola 2
// Synthetic fixture for issue #4 large daemon render and shutdown test
const p = daw.project({ title: 'Issue 4 Large Synthetic', tempo: ${bpm}, bars: ${bars} })
p.channel('kick', { synth: 'kick', gainDb: -4 })
p.channel('bass', { synth: 'bass', gainDb: -9 })
const kPat = p.pattern('kPat', { bars: 1 }).steps('kick', 'x . . . . . . . . . . . . . . .')
const bPat = p.pattern('bPat', { bars: 1 }).notes('bass', [{ beat: 0, dur: 1.5, note: 'c2', vel: 0.7 }])
p.clip(kPat, { bar: 0, repeat: ${bars} })
p.clip(bPat, { bar: 0, repeat: ${bars} })
`;
}

function sha256PcmPayload(wavPath) {
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(wavPath, 'r');
  try {
    const buf = Buffer.allocUnsafe(64 * 1024);
    let offset = 44; // standard PCM16 RIFF header
    while (true) {
      const n = fs.readSync(fd, buf, 0, buf.length, offset);
      if (n <= 0) break;
      hash.update(buf.subarray(0, n));
      offset += n;
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex');
}

const ownedRecords = [];
let unrelatedSleeper = null;
const report = {
  issue: 4,
  hemBin,
  runDir,
  config: {
    bars: LARGE_BARS,
    bpm: LARGE_BPM,
    stopTimeoutMs: STOP_TIMEOUT_MS,
    renderTimeoutMs: RENDER_TIMEOUT_MS,
    maxCacheBytes: MAX_CACHE_BYTES,
  },
  scenarios: {},
  cleanup: [],
  passed: false,
};

let testError = null;
try {
  // ---- 1. Start unrelated sentinel daemon ----
  const sentinel = await startFreshDaemon(sentinelSock, 'sentinel');
  ownedRecords.push(sentinel);
  report.scenarios.sentinelStart = {
    pid: sentinel.pid,
    startedAt: sentinel.startedAt,
    socketMode: `0${sentinel.socketId.mode.toString(8)}`,
    socketIno: sentinel.socketId.ino,
  };
  console.log('sentinel daemon started OK', report.scenarios.sentinelStart);

  // ---- 2a. Stale PID file (dead PID, no socket) ----
  const deadPid = await spawnShortLivedDeadPid();
  fs.writeFileSync(`${staleSock}.pid`, `${deadPid}\n`);
  const s2aStatus = parseJson(runHemSync(['daemon', 'status'], staleSock), 'stale-pid status');
  assert.equal(s2aStatus.running, false, 'dead stale PID must report running: false');
  const s2aStop = parseJson(runHemSync(['daemon', 'stop'], staleSock), 'stale-pid stop');
  assert.equal(s2aStop.wasRunning, false, 'dead stale PID stop must report wasRunning: false');
  const staleLiveA = await startFreshDaemon(staleSock, 'stale-replaced-a');
  ownedRecords.push(staleLiveA);
  assert.notEqual(staleLiveA.pid, deadPid, 'new daemon pid must replace dead stale PID');
  const staleStopA = await stopOwnedDaemon(staleLiveA, { allowForce: false });
  assert.equal(staleStopA.exited, true, 'stale-replaced-a daemon must exit cleanly');
  assert.equal(staleStopA.socketRemoved, true, 'stale-replaced-a socket must be removed');
  assert.equal(staleStopA.pidRemoved, true, 'stale-replaced-a pid file must be removed');
  report.scenarios.staleDeadPid = {
    deadPid,
    statusRunning: s2aStatus.running,
    stopWasRunning: s2aStop.wasRunning,
    replacementPid: staleLiveA.pid,
    stopOutcome: staleStopA,
  };
  console.log('stale dead PID vs live OK', { deadPid, replacementPid: staleLiveA.pid, stopMs: staleStopA.stopRpcMs });

  // ---- 2b. Stale PID + leftover dead socket file (ConnectionRefused) ----
  const deadSock = await leaveDeadSocketFile(staleSock);
  fs.writeFileSync(`${staleSock}.pid`, `${deadSock.deadPid}\n`);
  const s2bStatus = parseJson(runHemSync(['daemon', 'status'], staleSock), 'stale-socket status');
  assert.equal(s2bStatus.running, false, 'dead socket must report running: false');
  const s2bStop = parseJson(runHemSync(['daemon', 'stop'], staleSock), 'stale-socket stop');
  assert.equal(s2bStop.wasRunning, false, 'dead socket stop must report wasRunning: false');
  const staleLiveB = await startFreshDaemon(staleSock, 'stale-replaced-b');
  ownedRecords.push(staleLiveB);
  // Filesystems can immediately reuse the unlinked inode. startFreshDaemon
  // checks that the new socket answers with the newly launched daemon's PID.
  assert.equal(verifyDaemonIdentity(staleLiveB).owned, true, 'replacement must be the owned daemon');
  const staleStopB = await stopOwnedDaemon(staleLiveB, { allowForce: false });
  assert.equal(staleStopB.exited, true, 'stale-replaced-b daemon must exit cleanly');
  assert.equal(staleStopB.socketRemoved, true, 'stale-replaced-b socket must be removed');
  assert.equal(staleStopB.pidRemoved, true, 'stale-replaced-b pid file must be removed');
  report.scenarios.staleDeadSocket = {
    deadPid: deadSock.deadPid,
    staleSocketIno: deadSock.sockId.ino,
    replacementSocketIno: staleLiveB.socketId.ino,
    replacementPid: staleLiveB.pid,
    stopOutcome: staleStopB,
  };
  console.log('stale dead socket vs live OK', { staleIno: deadSock.sockId.ino, replacementIno: staleLiveB.socketId.ino });

  // ---- 2c. Stale PID pointing to a LIVE unrelated process (PID reuse) ----
  unrelatedSleeper = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 120000)'], { stdio: 'ignore' });
  const sleeperPid = unrelatedSleeper.pid;
  assert.ok(isPidAlive(sleeperPid), 'unrelated sleeper must be alive');
  fs.writeFileSync(`${staleSock}.pid`, `${sleeperPid}\n`);
  const s2cStatus = parseJson(runHemSync(['daemon', 'status'], staleSock), 'reused-pid status');
  assert.equal(s2cStatus.running, false, 'reused PID with no socket must report running: false');
  const s2cStop = parseJson(runHemSync(['daemon', 'stop'], staleSock), 'reused-pid stop');
  assert.equal(s2cStop.wasRunning, false, 'reused PID stop must report wasRunning: false');
  assert.equal(isPidAlive(sleeperPid), true, 'daemon stop must NOT kill unrelated process from stale PID file');
  const sleeperProc = readProcSnapshot(sleeperPid);
  const fakeOwnership = verifyDaemonIdentity({
    sock: staleSock,
    pid: sleeperPid,
    startTimeTicks: sleeperProc?.startTimeTicks ?? null,
  });
  assert.equal(fakeOwnership.owned, false, 'ownership check must reject unrelated process');
  if (sleeperProc?.startTimeTicks) {
    assert.match(fakeOwnership.reason, /cmdline|ps args/, `expected argv rejection, got: ${fakeOwnership.reason}`);
  }
  const staleLiveC = await startFreshDaemon(staleSock, 'stale-replaced-c');
  ownedRecords.push(staleLiveC);
  assert.notEqual(staleLiveC.pid, sleeperPid, 'new daemon pid must not equal sleeper pid');
  const staleStopC = await stopOwnedDaemon(staleLiveC, { allowForce: false });
  assert.equal(staleStopC.exited, true, 'stale-replaced-c daemon must exit cleanly');
  assert.equal(isPidAlive(sleeperPid), true, 'unrelated sleeper must remain alive after daemon stop');
  unrelatedSleeper.kill('SIGTERM');
  await waitForExit(sleeperPid, 2000);
  unrelatedSleeper = null;
  report.scenarios.staleReusedPid = {
    sleeperPid,
    statusRunning: s2cStatus.running,
    stopWasRunning: s2cStop.wasRunning,
    ownershipRejectedReason: fakeOwnership.reason,
    sleeperPreserved: true,
    stopOutcome: staleStopC,
  };
  console.log('stale reused PID preservation OK', { sleeperPid, reason: fakeOwnership.reason });

  // ---- 3. Large synthetic render + shutdown ----
  const target = await startFreshDaemon(targetSock, 'large-target');
  ownedRecords.push(target);
  const procBeforeRender = readProcSnapshot(target.pid);
  const largeSource = buildLargeSyntheticSource(LARGE_BARS, LARGE_BPM);
  const scriptRes = runHemSync(['session', 'script', '-', '--name', 'large'], targetSock, {
    input: largeSource,
    timeoutMs: 60000,
  });
  assert.equal(scriptRes.status, 0, `large session script failed: ${scriptRes.stdout} ${scriptRes.stderr}`);
  const scriptJson = parseJson(scriptRes, 'large session script');
  assert.equal(scriptJson.ok, true, 'large session script ok');

  const expectedDurationSec = (LARGE_BARS * 4 * 60) / LARGE_BPM;
  const expectedFrames = Math.round(expectedDurationSec * ENGINE_SR);
  const expectedPcmBytesF32 = expectedFrames * CHANNELS * 4;
  const exceedsCacheLimit = expectedPcmBytesF32 > MAX_CACHE_BYTES;
  if (REQUIRE_OVER_CACHE) {
    assert.equal(
      exceedsCacheLimit,
      true,
      `large workload PCM (${expectedPcmBytesF32} B) must exceed MAX_CACHE_BYTES (${MAX_CACHE_BYTES} B)`,
    );
  }
  const expectedWavBytes = 44 + expectedFrames * CHANNELS * 2;
  const outWav = path.join(outDir, 'large.wav');

  // Launch render asynchronously so we can observe a live-but-busy daemon probe.
  let renderSettled = false;
  const renderPromise = runHemAsync(['session', 'render', outWav, '--name', 'large'], targetSock, {
    timeoutMs: RENDER_TIMEOUT_MS,
  }).then((res) => {
    renderSettled = true;
    return res;
  });
  let inFlightProbe = null;
  await sleep(600);
  const settledBeforeProbe = renderSettled;
  if (isPidAlive(target.pid)) {
    const tProbe = performance.now();
    try {
      const pong = await rawRpc(targetSock, 'ping', {}, 800);
      inFlightProbe = {
        settledBeforeProbe,
        pingOk: !!pong.pong,
        pingMs: +(performance.now() - tProbe).toFixed(2),
        pidAlive: isPidAlive(target.pid),
        socketExists: fs.existsSync(targetSock),
      };
    } catch (err) {
      inFlightProbe = {
        settledBeforeProbe,
        pingOk: false,
        errorCode: err.code || null,
        error: err.message,
        pingMs: +(performance.now() - tProbe).toFixed(2),
        pidAlive: isPidAlive(target.pid),
        socketExists: fs.existsSync(targetSock),
      };
    }
  }

  const renderRes = await renderPromise;
  assert.equal(renderRes.timedOut, false, `large render timed out after ${RENDER_TIMEOUT_MS}ms`);
  assert.equal(renderRes.status, 0, `large render failed (exit ${renderRes.status}): ${renderRes.stderr}\nlog:\n${readLogTail(targetSock)}`);
  const renderJson = parseJson(renderRes, 'large render');
  assert.equal(renderJson.cached, false, 'first large render must be cold (cached: false)');
  assert.equal(renderJson.sampleRate, ENGINE_SR, 'sampleRate must be 48000');
  assert.equal(renderJson.channels, CHANNELS, 'v2 render must be stereo');
  assert.equal(renderJson.frames, expectedFrames, 'frame count mismatch');
  assert.ok(renderJson.peak > 0.01, `large render should not be silent (peak=${renderJson.peak})`);
  assert.ok(fs.existsSync(outWav), 'large WAV must exist');
  const wavStat = fs.statSync(outWav);
  assert.equal(wavStat.size, expectedWavBytes, 'WAV byte size mismatch');
  const pcmSha256 = sha256PcmPayload(outWav);
  const procAfterRender = readProcSnapshot(target.pid);

  // Immediately stop daemon after the large synthetic render completes.
  const stopOutcome = await stopOwnedDaemon(target, { graceMs: STOP_TIMEOUT_MS, allowForce: false });
  const postStopStatus = parseJson(runHemSync(['daemon', 'status'], targetSock), 'post-stop status');
  const logTail = readLogTail(targetSock);

  report.scenarios.largeRenderShutdown = {
    expectedDurationSec,
    expectedFrames,
    expectedPcmBytesF32,
    exceedsCacheLimit,
    expectedWavBytes,
    compileWallMs: scriptRes.elapsedMs,
    compileMs: scriptJson.compileMs,
    events: scriptJson.events,
    renderWallMs: renderRes.elapsedMs,
    engineRenderMs: renderJson.renderMs,
    peak: renderJson.peak,
    rms: renderJson.rms,
    premasterReused: renderJson.premasterReused,
    pcmSha256,
    inFlightProbe,
    rssBeforeKiB: procBeforeRender?.vmRssKiB ?? null,
    hwmBeforeKiB: procBeforeRender?.vmHwmKiB ?? null,
    rssAfterKiB: procAfterRender?.vmRssKiB ?? null,
    hwmAfterKiB: procAfterRender?.vmHwmKiB ?? null,
    stopOutcome,
    postStopRunning: postStopStatus.running,
    logTail: logTail || null,
  };
  console.log('large render + shutdown result', {
    durationSec: expectedDurationSec,
    frames: expectedFrames,
    wavBytes: wavStat.size,
    pcmMiB: +(expectedPcmBytesF32 / (1024 * 1024)).toFixed(2),
    exceedsCacheLimit,
    renderWallMs: renderRes.elapsedMs,
    hwmAfterKiB: procAfterRender?.vmHwmKiB ?? null,
    stopRpcMs: stopOutcome.stopRpcMs,
    exitWaitMs: stopOutcome.exitWaitMs,
    exited: stopOutcome.exited,
    inFlightProbe,
  });

  assert.equal(stopOutcome.ownershipError, null, `target ownership error on stop: ${stopOutcome.ownershipError}`);
  assert.equal(stopOutcome.stopStatus, 0, `daemon stop failed after large render: ${stopOutcome.stopError}\nlog:\n${logTail}`);
  assert.equal(stopOutcome.stopJson?.stopped, true, `expected stopped: true, got ${JSON.stringify(stopOutcome.stopJson)}`);
  assert.equal(stopOutcome.exited, true, `target daemon ${target.pid} still alive after ${STOP_TIMEOUT_MS}ms\nlog:\n${logTail}`);
  assert.equal(stopOutcome.socketRemoved, true, 'target socket must be removed on clean shutdown');
  assert.equal(stopOutcome.pidRemoved, true, 'target pid file must be removed on clean shutdown');
  assert.equal(postStopStatus.running, false, 'target daemon must report running: false after shutdown');

  // ---- 4. Verify unrelated sentinel daemon remained completely untouched ----
  const sentinelStatusAfter = parseJson(runHemSync(['daemon', 'status'], sentinelSock), 'sentinel final status');
  const sentinelSockAfter = readSocketId(sentinelSock);
  const sentinelIdentity = verifyDaemonIdentity(sentinel);
  assert.equal(sentinelStatusAfter.running, true, 'sentinel daemon must still be running');
  assert.equal(sentinelStatusAfter.pid, sentinel.pid, 'sentinel pid must be unchanged');
  assert.equal(sentinelStatusAfter.startedAt, sentinel.startedAt, 'sentinel startedAt must be unchanged');
  assert.ok(sentinelSockAfter && sentinelSockAfter.ino === sentinel.socketId.ino, 'sentinel socket inode must be unchanged');
  assert.equal(sentinelIdentity.owned, true, `sentinel identity check failed: ${sentinelIdentity.reason}`);
  report.scenarios.sentinelPreserved = {
    pid: sentinelStatusAfter.pid,
    startedAt: sentinelStatusAfter.startedAt,
    socketIno: sentinelSockAfter.ino,
    uptimeMs: sentinelStatusAfter.uptimeMs,
  };
  console.log('sentinel daemon preserved OK', report.scenarios.sentinelPreserved);

  report.passed = true;
} catch (err) {
  testError = err;
  report.error = String(err && err.stack ? err.stack : err);
  console.error('DAEMON-LARGE FAILED:', err.message);
} finally {
  if (unrelatedSleeper && unrelatedSleeper.pid && isPidAlive(unrelatedSleeper.pid)) {
    try { unrelatedSleeper.kill('SIGTERM'); } catch {}
    await waitForExit(unrelatedSleeper.pid, 2000);
  }
  for (const record of [...ownedRecords].reverse()) {
    const res = await stopOwnedDaemon(record, { graceMs: STOP_TIMEOUT_MS, allowForce: true });
    report.cleanup.push(res);
    if (!res.exited) {
      console.error(`cleanup warning: ${record.label} (pid=${record.pid}) still alive (${res.ownershipError || 'exit failed'})`);
      if (!testError) testError = new Error(`cleanup failed for ${record.label} (pid=${record.pid})`);
    }
  }
  if (OUT_JSON) {
    fs.mkdirSync(path.dirname(OUT_JSON), { recursive: true });
    fs.writeFileSync(OUT_JSON, `${JSON.stringify(report, null, 2)}\n`);
  }
  const allOwnedExited = report.cleanup.every((c) => c.exited);
  if (!KEEP_TMP && allOwnedExited) {
    fs.rmSync(runDir, { recursive: true, force: true });
  } else if (!allOwnedExited) {
    console.error(`preserving ${runDir} for inspection because owned daemon cleanup was incomplete`);
  }
}

if (testError) {
  process.exit(1);
}
console.log('DAEMON-LARGE PASSED');
