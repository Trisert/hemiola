#!/usr/bin/env node
// hem — agent-first CLI for Hemiola (Strudel-style songs on Blood + PsychoScript).
// Usage: sb <render|events|scaffold|serve|doctor|analyze|daemon|session|mcp|help> ...
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { run } from '../runtime/src/run.js';
import { loadEngine, renderSong, writeWav, pcmStats, readWavPcm16, ENGINE_SR } from '../engine/host.mjs';
import { rpc, ensureDaemon, isDaemonRunning, stopDaemon, socketPath } from '../daemon/client.mjs';
import { guideFor } from '../lib/guide.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const cmd = args.shift() || 'help';

function flag(name, def = undefined) {
  const i = args.indexOf(name);
  if (i === -1) return def;
  const v = args[i + 1];
  args.splice(i, 2);
  return v === undefined ? true : v;
}
function out(obj) { process.stdout.write(JSON.stringify(obj, null, 2) + '\n'); }

function readStdin() {
  return new Promise((resolve, reject) => {
    let data = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (c) => { data += c; });
    process.stdin.on('end', () => resolve(data));
    process.stdin.on('error', reject);
  });
}

async function cmdRender() {
  const sourceArg = args.shift();
  if (!sourceArg) throw new Error('usage: sb render <song.js> [-o out.wav] [--json out.json] [--sr 48000]');
  const outWav = flag('-o', path.join(root, 'out', path.basename(sourceArg).replace(/\.[^.]+$/, '') + '.wav'));
  const jsonOut = flag('--json');
  const sr = Number(flag('--sr', ENGINE_SR));
  const quiet = flag('--quiet', false);
  const source = fs.readFileSync(path.resolve(sourceArg), 'utf8');
  const t0 = performance.now();
  const song = await run(source);
  const compileMs = performance.now() - t0;
  const e = loadEngine();
  const t1 = performance.now();
  const pcm = renderSong(song, e, sr);
  const renderMs = performance.now() - t1;
  const outPath = path.resolve(outWav);
  writeWav(outPath, pcm, sr);
  if (jsonOut) { fs.writeFileSync(path.resolve(jsonOut), JSON.stringify(song, null, 2)); }
  const tracks = [...new Set(song.events.map((x) => x.track))];
  const report = {
    title: song.title, tempo: song.tempo, durationSec: song.durationSec, events: song.events.length, tracks,
    sampleRate: sr, frames: pcm.length, compileMs: +compileMs.toFixed(1), renderMs: +renderMs.toFixed(1),
    ...pcmStats(pcm), wav: outPath, wavBytes: fs.statSync(outPath).size,
  };
  if (quiet) console.log(outPath); else out(report);
  if (!(report.peak > 0.01)) throw new Error('rendered audio is silent');
}

async function cmdEvents() {
  const sourceArg = args.shift();
  if (!sourceArg) throw new Error('usage: sb events <song.js> [--format summary|json]');
  const format = flag('--format', 'summary');
  const source = fs.readFileSync(path.resolve(sourceArg), 'utf8');
  const song = await run(source);
  if (format === 'json') return out(song);
  const counts = {};
  for (const ev of song.events) counts[ev.track] = (counts[ev.track] || 0) + 1;
  out({ title: song.title, tempo: song.tempo, durationSec: song.durationSec, events: song.events.length, tracks: counts, first: song.events.slice(0, 5) });
}

async function cmdScaffold() {
  const dest = args.shift();
  if (!dest) throw new Error('usage: sb scaffold <out.js>');
  const demo = fs.readFileSync(path.join(root, 'runtime/examples/demo-song.js'), 'utf8');
  fs.mkdirSync(path.dirname(path.resolve(dest)), { recursive: true });
  fs.writeFileSync(path.resolve(dest), demo);
  console.log(path.resolve(dest));
}

async function cmdServe() {
  const port = args.shift() || '8140';
  const child = spawn(process.execPath, [path.join(root, 'scripts/serve.mjs'), port], { stdio: 'inherit' });
  child.on('exit', (code) => process.exit(code ?? 0));
}

async function cmdDoctor() {
  let engineOk = false;
  let demo = null;
  let renderError = null;
  try {
    const e = loadEngine();
    engineOk = !!e.render_events;
    const source = fs.readFileSync(path.join(root, 'runtime/examples/demo-song.js'), 'utf8');
    const t0 = performance.now();
    const song = await run(source);
    const compileMs = performance.now() - t0;
    const t1 = performance.now();
    const pcm = renderSong(song, e, ENGINE_SR);
    const renderMs = performance.now() - t1;
    const stats = pcmStats(pcm);
    demo = {
      title: song.title, tempo: song.tempo, events: song.events.length,
      frames: pcm.length, sampleRate: ENGINE_SR,
      peak: stats.peak, rms: stats.rms,
      compileMs: +compileMs.toFixed(2), renderMs: +renderMs.toFixed(2),
    };
  } catch (err) { renderError = String(err.message || err); }
  const files = {
    engine: fs.existsSync(path.join(root, 'engine/engine.wasm')),
    browserBundle: fs.existsSync(path.join(root, 'runtime/song-runtime.js')),
    frontend: fs.existsSync(path.join(root, 'web/index.html')),
  };
  const daemon = { running: await isDaemonRunning(), socket: socketPath() };
  const ok = engineOk && !!demo && Object.values(files).every(Boolean);
  const report = {
    ok, host: 'node', engine: 'blood-wasm', runtime: 'psychoscript-node', root,
    files, daemon, demo,
  };
  if (renderError) report.error = renderError;
  out(report);
  if (!ok) process.exitCode = 1;
}

async function cmdAnalyze() {
  const file = args.shift();
  if (!file) throw new Error('usage: sb analyze <file.wav>');
  const w = readWavPcm16(path.resolve(file));
  const st = pcmStats(w.samples);
  out({
    file: path.resolve(file), channels: w.channels, sampleRate: w.rate, frames: w.frames,
    durationSec: +(w.frames / w.rate).toFixed(3), peak: st.peak, peakDb: st.peakDb, rms: st.rms, rmsDb: st.rmsDb, silentPct: st.silentPct,
  });
}

async function cmdDaemon() {
  const sub = args.shift() || 'status';
  if (sub === 'start') return out(await ensureDaemon());
  if (sub === 'stop') return out(await stopDaemon());
  if (sub === 'status') {
    if (!(await isDaemonRunning())) return out({ running: false, socket: socketPath() });
    return out({ running: true, socket: socketPath(), ...(await rpc('ping')) });
  }
  throw new Error('usage: sb daemon start|stop|status');
}

async function cmdSession() {
  const sub = args.shift() || 'status';
  const name = flag('--name', 'default');
  if (sub === 'list') return out(await rpc('session.list', {}));
  if (sub === 'status') return out(await rpc('session.status', { name }));
  if (sub === 'reset') return out(await rpc('session.reset', { name }));
  if (sub === 'source') return out(await rpc('session.source', { name }));
  if (sub === 'events') {
    const format = flag('--format', 'summary');
    return out(await rpc('session.events', { name, format }));
  }
  if (sub === 'script') {
    const fileArg = args.shift();
    if (!fileArg) throw new Error('usage: sb session script <file|-> [--name default]');
    const source = fileArg === '-' ? await readStdin() : fs.readFileSync(path.resolve(fileArg), 'utf8');
    try {
      const res = await rpc('session.script', { name, source });
      out({ ok: true, ...res });
    } catch (err) {
      out({ ok: false, error: { kind: err.kind || 'ScriptError', message: err.message, location: err.location || null, rolledBack: err.rolledBack ?? true, stateUnchanged: err.stateUnchanged ?? true } });
      process.exitCode = 1;
    }
    return;
  }
  if (sub === 'render') {
    const outArg = flag('-o') ?? args.shift();
    if (!outArg) throw new Error('usage: hem session render <out.wav> [--name default]');
    return out(await rpc('session.render', { name, out: path.resolve(String(outArg)) }));
  }
  if (sub === 'snapshot' || sub === 'snapshots') {
    const action = args.shift() || 'list';
    if (action === 'save') return out(await rpc('session.snapshot.save', { name, label: flag('--label', '') }));
    if (action === 'list') return out(await rpc('session.snapshot.list', { name }));
    if (action === 'restore') {
      const id = args.shift();
      if (!id) throw new Error('usage: sb session snapshot restore <id|label> [--name default]');
      return out(await rpc('session.snapshot.restore', { name, id }));
    }
    throw new Error('usage: sb session snapshot save|list|restore');
  }
  throw new Error('usage: sb session <list|status|script|events|render|source|reset|snapshot>');
}

async function cmdGuide() {
  const topic = args.shift();
  console.log(guideFor(topic));
}

async function cmdDescribe() {
  const topic = args.shift();
  if (!topic) throw new Error('usage: hem describe <command|topic> (e.g. render, session, song_script, scripting)');
  console.log(guideFor(topic));
}

async function cmdMcp() {
  const child = spawn(process.execPath, [path.join(root, 'daemon/mcp.mjs')], { stdio: 'inherit', env: process.env });
  await new Promise((resolve) => child.on('exit', resolve));
}

function help() {
  console.log(`hem — Hemiola agent CLI (alias: sb)

  hem render <song.js> [-o out.wav] [--json song.json]
  hem events <song.js> [--format summary|json]
  hem scaffold <out.js>
  hem analyze <file.wav>
  hem doctor
  hem serve [port]
  hem guide [topic]          # in-tool guide: start|scripting|mini|patterns|cli|daemon|mcp|troubleshooting|examples
  hem describe <command|topic>

Warm daemon (Baku-style sessions, snapshots, rollback):
  hem daemon start|stop|status
  hem session list
  hem session status [--name default]
  hem session script <file|-> [--name default]
  hem session events [--format summary|json] [--name default]
  hem session render <out.wav> [--name default]
  hem session snapshot save [--label name] [--name default]
  hem session snapshot list [--name default]
  hem session snapshot restore <id|label> [--name default]
  hem session source|reset [--name default]
  hem mcp                      # stdio MCP server (tools: song_script, song_render, ...)

Engine: PsychoScript + Strudel pattern runtime -> Blood pkg/audio wasm (48 kHz) -> WAV`);
}

try {
  if (cmd === 'render') await cmdRender();
  else if (cmd === 'events') await cmdEvents();
  else if (cmd === 'scaffold') await cmdScaffold();
  else if (cmd === 'analyze') await cmdAnalyze();
  else if (cmd === 'doctor') await cmdDoctor();
  else if (cmd === 'serve') await cmdServe();
  else if (cmd === 'daemon') await cmdDaemon();
  else if (cmd === 'session') await cmdSession();
  else if (cmd === 'guide') await cmdGuide();
  else if (cmd === 'describe') await cmdDescribe();
  else if (cmd === 'mcp') await cmdMcp();
  else if (cmd === 'help' || cmd === '--help' || cmd === '-h') help();
  else { help(); throw new Error('unknown command: ' + cmd); }
} catch (err) {
  console.error('hem error: ' + (err && err.message ? err.message : err));
  process.exit(1);
}
