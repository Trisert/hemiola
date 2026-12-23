// Client helpers for the Strudel-Blood warm daemon.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const uid = typeof process.getuid === 'function' ? process.getuid() : 'u';

export function socketPath() {
  return process.env.SB_DAEMON_SOCK || path.join(os.tmpdir(), `hemiola-${uid}.sock`);
}

function rawRpc(method, params = {}, timeoutMs = 30000) {
  return new Promise((resolve, reject) => {
    const sock = path.join(socketPath());
    const socket = net.createConnection(sock);
    let buf = '';
    let done = false;
    const finish = (fn, val) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try { socket.destroy(); } catch {}
      fn(val);
    };
    const timer = setTimeout(() => finish(reject, new Error(`daemon RPC timeout (${method})`)), timeoutMs);
    socket.setEncoding('utf8');
    socket.on('connect', () => {
      socket.write(JSON.stringify({ id: 1, method, params }) + '\n');
    });
    socket.on('data', (chunk) => {
      buf += chunk;
      const idx = buf.indexOf('\n');
      if (idx === -1) return;
      const line = buf.slice(0, idx);
      try {
        const msg = JSON.parse(line);
        if (msg.ok) finish(resolve, msg.result);
        else {
          const err = new Error(msg.error?.message || 'daemon error');
          if (msg.error) Object.assign(err, msg.error);
          if (msg.error && msg.error.kind) err.kind = msg.error.kind;
          finish(reject, err);
        }
      } catch (e) {
        finish(reject, new Error('bad daemon response: ' + line.slice(0, 120)));
      }
    });
    socket.on('error', (err) => finish(reject, new Error('daemon connection failed: ' + err.message)));
    socket.on('close', () => finish(reject, new Error('daemon closed connection')));
  });
}

export async function isDaemonRunning() {
  try {
    const r = await rawRpc('ping', {}, 1000);
    return !!r.pong;
  } catch {
    return false;
  }
}

export async function ensureDaemon() {
  if (await isDaemonRunning()) return { started: false, sock: socketPath() };
  const sock = socketPath();
  fs.mkdirSync(path.dirname(sock), { recursive: true });
  const logPath = sock + '.log';
  const lockPath = sock + '.lock';
  let lockAcquired = false;
  const t0 = Date.now();
  while (Date.now() - t0 < 6000) {
    try {
      const fd = fs.openSync(lockPath, 'wx');
      fs.writeSync(fd, String(process.pid));
      fs.closeSync(fd);
      lockAcquired = true;
      break;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      try {
        const st = fs.statSync(lockPath);
        if (Date.now() - st.mtimeMs > 8000) { try { fs.unlinkSync(lockPath); } catch {} continue; }
      } catch {}
      if (await isDaemonRunning()) return { started: false, sock };
      await new Promise((r) => setTimeout(r, 60));
    }
  }
  if (!lockAcquired) throw new Error('daemon failed to start (lock timeout); see ' + logPath);
  try {
    if (await isDaemonRunning()) return { started: false, sock };
    const out = fs.openSync(logPath, 'a');
    const child = spawn(process.execPath, [path.join(here, 'server.mjs')], {
      cwd: root,
      detached: true,
      stdio: ['ignore', out, out],
      env: { ...process.env, SB_DAEMON_SOCK: sock },
    });
    child.unref();
    const start = Date.now();
    while (Date.now() - start < 6000) {
      if (await isDaemonRunning()) return { started: true, sock, pid: child.pid };
      await new Promise((r) => setTimeout(r, 80));
    }
    throw new Error('daemon failed to start; see ' + logPath);
  } finally {
    try { fs.unlinkSync(lockPath); } catch {}
  }
}

export async function rpc(method, params = {}, opts = {}) {
  if (!(await isDaemonRunning())) await ensureDaemon();
  return rawRpc(method, params, opts.timeoutMs || 60000);
}

export async function stopDaemon() {
  if (!(await isDaemonRunning())) return { wasRunning: false };
  try { await rawRpc('daemon.stop', {}, 2000); } catch {}
  // wait until socket gone
  const t0 = Date.now();
  while (Date.now() - t0 < 2000) {
    if (!(await isDaemonRunning())) break;
    await new Promise((r) => setTimeout(r, 60));
  }
  return { stopped: true };
}
