#!/usr/bin/env node
// Hemiola warm daemon: Baku-style sessions, script execution, snapshots,
// rollback-on-failure, and offline rendering over a local Unix socket (NDJSON RPC).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { run } from '../runtime/src/run.js';
import { loadEngine, renderSong, writeWav, pcmStats, ENGINE_SR } from '../engine/host.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const uid = typeof process.getuid === 'function' ? process.getuid() : 'u';
export const DEFAULT_SOCK = process.env.SB_DAEMON_SOCK || path.join(os.tmpdir(), `hemiola-${uid}.sock`);
const sockPath = process.argv[2] || DEFAULT_SOCK;
const pidPath = sockPath + '.pid';
const logPath = sockPath + '.log';
const DEMO_PATH = path.join(root, 'runtime/examples/demo-song.js');

fs.mkdirSync(path.dirname(sockPath), { recursive: true });
try { fs.unlinkSync(sockPath); } catch {}
fs.writeFileSync(pidPath, String(process.pid));

const startedAt = Date.now();
const engine = loadEngine();
const sessions = new Map();

function demoSource() {
  return fs.readFileSync(DEMO_PATH, 'utf8');
}

function songSummary(song) {
  const trackCounts = {};
  for (const ev of song.events) trackCounts[ev.track] = (trackCounts[ev.track] || 0) + 1;
  return {
    title: song.title,
    tempo: song.tempo,
    durationSec: song.durationSec,
    events: song.events.length,
    tracks: trackCounts,
  };
}

function hashSource(source) {
  return crypto.createHash('sha256').update(source).digest('hex').slice(0, 12);
}

async function compileSource(source) {
  const t0 = performance.now();
  const song = await run(source);
  return { song, compileMs: +(performance.now() - t0).toFixed(1) };
}

function newSession(name, source, compiled) {
  return {
    name,
    source,
    song: compiled.song,
    compileMs: compiled.compileMs,
    rev: 1,
    updatedAt: new Date().toISOString(),
    snapshots: [],
    nextSnap: 1,
    pcmCache: null,
    pcmStats: null,
  };
}

async function ensureSession(name = 'default') {
  if (sessions.has(name)) return sessions.get(name);
  const source = demoSource();
  const compiled = await compileSource(source);
  const s = newSession(name, source, compiled);
  sessions.set(name, s);
  return s;
}

function sessionStatus(s) {
  return {
    name: s.name,
    title: s.song.title,
    tempo: s.song.tempo,
    durationSec: s.song.durationSec,
    events: s.song.events.length,
    tracks: songSummary(s.song).tracks,
    rev: s.rev,
    sourceHash: hashSource(s.source),
    sourceBytes: s.source.length,
    compileMs: s.compileMs,
    updatedAt: s.updatedAt,
    snapshots: s.snapshots.map((x) => ({ id: x.id, label: x.label, createdAt: x.createdAt, rev: x.rev, events: x.song.events.length })),
  };
}

function makeError(err, extra = {}) {
  return {
    kind: err.kind || 'ExecutionFailure',
    message: String(err && err.message ? err.message : err),
    location: err.location || null,
    rolledBack: true,
    ...extra,
  };
}

async function handle(method, params = {}) {
  const name = params.name || 'default';
  if (method === 'ping') return { pong: true, pid: process.pid, startedAt, uptimeMs: Date.now() - startedAt, sessions: [...sessions.keys()] };
  if (method === 'session.list') {
    return {
      sessions: [...sessions.values()].map((s) => ({ name: s.name, title: s.song.title, events: s.song.events.length, rev: s.rev })),
    };
  }
  if (method === 'session.status') return sessionStatus(await ensureSession(name));
  if (method === 'session.source') return { name, source: (await ensureSession(name)).source };
  if (method === 'session.reset') {
    const source = demoSource();
    const compiled = await compileSource(source);
    const old = sessions.get(name);
    const s = newSession(name, source, compiled);
    if (old) { s.snapshots = old.snapshots; s.nextSnap = old.nextSnap; }
    sessions.set(name, s);
    return { ...sessionStatus(s), reset: true };
  }
  if (method === 'session.script') {
    if (typeof params.source !== 'string' || !params.source.trim()) {
      throw Object.assign(new Error('source is required'), {
        kind: 'ExecutionFailure',
        location: null,
        details: { rolledBack: true, stateUnchanged: true },
      });
    }
    const existing = sessions.get(name);
    const t0 = performance.now();
    let compiled;
    try {
      compiled = await compileSource(params.source);
    } catch (err) {
      // Staged execution: failed compile never mutates the session (rollback-on-failure).
      throw Object.assign(new Error(String(err.message || err)), {
        kind: err.kind || 'ScriptError',
        location: err.location || null,
        details: { rolledBack: true, stateUnchanged: true, sessionExists: !!existing, durationMs: +(performance.now() - t0).toFixed(1) },
      });
    }
    const s = existing || newSession(name, params.source, compiled);
    s.source = params.source;
    s.song = compiled.song;
    s.compileMs = compiled.compileMs;
    s.rev += 1;
    s.updatedAt = new Date().toISOString();
    s.pcmCache = null;
    s.pcmStats = null;
    if (!existing) sessions.set(name, s);
    return { ...sessionStatus(s), applied: true };
  }
  if (method === 'session.events') {
    const s = await ensureSession(name);
    if (params.format === 'json') return { name, song: s.song };
    const summary = songSummary(s.song);
    return { name, ...summary, first: s.song.events.slice(0, 8) };
  }
  if (method === 'session.render') {
    const s = await ensureSession(name);
    if (!params.out || typeof params.out !== 'string') throw new Error('out path is required');
    const t0 = performance.now();
    const cacheHit = !!s.pcmCache;
    if (!s.pcmCache) {
      s.pcmCache = renderSong(s.song, engine, ENGINE_SR);
      s.pcmStats = pcmStats(s.pcmCache);
    }
    const outPath = path.resolve(params.out);
    writeWav(outPath, s.pcmCache, ENGINE_SR);
    return {
      name: s.name,
      rev: s.rev,
      title: s.song.title,
      tempo: s.song.tempo,
      durationSec: s.song.durationSec,
      events: s.song.events.length,
      sampleRate: ENGINE_SR,
      ...s.pcmStats,
      renderMs: +(performance.now() - t0).toFixed(1),
      wav: outPath,
      wavBytes: fs.statSync(outPath).size,
      cached: cacheHit,
    };
  }
  if (method === 'session.snapshot.save') {
    const s = await ensureSession(name);
    const id = 's' + s.nextSnap++;
    const snap = {
      id,
      label: params.label ? String(params.label) : '',
      createdAt: new Date().toISOString(),
      rev: s.rev,
      source: s.source,
      song: s.song,
      compileMs: s.compileMs,
    };
    s.snapshots.push(snap);
    return { saved: true, snapshot: { id: snap.id, label: snap.label, createdAt: snap.createdAt, rev: snap.rev, title: snap.song.title, events: snap.song.events.length }, snapshots: sessionStatus(s).snapshots };
  }
  if (method === 'session.snapshot.list') {
    const s = await ensureSession(name);
    return { name, snapshots: sessionStatus(s).snapshots };
  }
  if (method === 'session.snapshot.restore') {
    const s = await ensureSession(name);
    const id = params.id;
    const snap = s.snapshots.find((x) => x.id === id || (x.label && x.label === id));
    if (!snap) throw new Error('snapshot not found: ' + id);
    s.source = snap.source;
    s.song = snap.song;
    s.compileMs = snap.compileMs;
    s.rev += 1;
    s.updatedAt = new Date().toISOString();
    s.pcmCache = null;
    s.pcmStats = null;
    return { ...sessionStatus(s), restored: snap.id, restoredRev: snap.rev };
  }
  if (method === 'daemon.stop') {
    setTimeout(() => shutdown(0), 20);
    return { stopping: true };
  }
  const e = new Error('unknown method: ' + method);
  e.code = 'UNKNOWN_METHOD';
  throw e;
}

function send(socket, obj) {
  try { socket.write(JSON.stringify(obj) + '\n'); } catch {}
}

const server = net.createServer((socket) => {
  socket.setEncoding('utf8');
  let buf = '';
  socket.on('data', (chunk) => {
    buf += chunk;
    let idx;
    while ((idx = buf.indexOf('\n')) !== -1) {
      const line = buf.slice(0, idx);
      buf = buf.slice(idx + 1);
      if (!line.trim()) continue;
      let req;
      try { req = JSON.parse(line); } catch { send(socket, { ok: false, error: { kind: 'BadRequest', message: 'invalid JSON' } }); continue; }
      Promise.resolve()
        .then(() => handle(req.method, req.params || {}))
        .then((result) => send(socket, { id: req.id ?? null, ok: true, result }))
        .catch((err) => send(socket, {
          id: req.id ?? null,
          ok: false,
          error: err && err.details ? { kind: err.kind, message: err.message, location: err.location, ...err.details } : { kind: err.kind || 'Error', message: String(err && err.message ? err.message : err), location: err.location || null },
        }));
    }
  });
  socket.on('error', () => {});
});

let closing = false;
function shutdown(code = 0) {
  if (closing) return;
  closing = true;
  server.close(() => {
    try { fs.unlinkSync(sockPath); } catch {}
    try { fs.unlinkSync(pidPath); } catch {}
    process.exit(code);
  });
  setTimeout(() => {
    try { fs.unlinkSync(sockPath); } catch {}
    process.exit(code);
  }, 300).unref();
}

process.on('SIGTERM', () => shutdown(0));
process.on('SIGINT', () => shutdown(0));

server.listen(sockPath, () => {
  try { fs.chmodSync(sockPath, 0o600); } catch {}
  // Ensure default session is warm like Baku's warm Blender process.
  ensureSession('default').catch(() => {});
  fs.appendFileSync(logPath, `[${new Date().toISOString()}] daemon listening ${sockPath} pid=${process.pid}\n`);
});
