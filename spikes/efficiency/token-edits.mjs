#!/usr/bin/env node
// Benchmarks selective inspection + guarded song_patch vs full-source replacement
// across three synthetic v2 PsychoScript sizes using an actual tokenizer
// (optional js-tiktoken@1.0.21) and verifies final IR / HMP2 equivalence.
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, '../..');

function parseArgs(argv) {
  const opts = {
    hemBin: process.env.HEM_BIN || path.join(REPO_ROOT, 'rust/target/release/hem'),
    encoding: process.env.TOKEN_ENCODING || 'o200k_base',
    tiktokenDir: process.env.JS_TIKTOKEN_DIR || '',
    out: '',
    keepTmp: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--hem' && argv[i + 1]) opts.hemBin = argv[++i];
    else if (a === '--encoding' && argv[i + 1]) opts.encoding = argv[++i];
    else if (a === '--tiktoken-dir' && argv[i + 1]) opts.tiktokenDir = argv[++i];
    else if (a === '--out' && argv[i + 1]) opts.out = argv[++i];
    else if (a === '--keep-tmp') opts.keepTmp = true;
    else if (a === '--help' || a === '-h') {
      console.log(`Usage: node spikes/efficiency/token-edits.mjs [options]
  --hem <path>           Path to hem binary (default: HEM_BIN or rust/target/release/hem)
  --encoding <name>      js-tiktoken rank encoding (default: TOKEN_ENCODING or o200k_base)
  --tiktoken-dir <dir>   Optional node_modules directory containing js-tiktoken
  --out <file.json>      Optional path to write JSON report atomically
  --keep-tmp             Keep temporary socket/sample/work directory on exit`);
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${a}`);
    }
  }
  return opts;
}

async function loadTokenizer(encoding, explicitDir) {
  const safeEnc = encoding.trim();
  if (!/^[a-z0-9_]+$/i.test(safeEnc)) {
    throw new Error(`Invalid encoding name: ${encoding}`);
  }
  const nodePathDirs = (process.env.NODE_PATH || '').split(path.delimiter).filter(Boolean);

  let liteMod;
  let ranksMod;
  let version = 'unknown';

  const tryImport = async (liteSpec, ranksSpec, pkgSpec) => {
    const [l, r] = await Promise.all([import(liteSpec), import(ranksSpec)]);
    let v = 'unknown';
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgSpec, 'utf8'));
      if (typeof pkg.version === 'string') v = pkg.version;
    } catch {}
    return { l, r, v };
  };

  const tryImportFromDir = async (dir) => {
    const pkgRoot = path.join(dir, 'js-tiktoken');
    const pkgPath = path.join(pkgRoot, 'package.json');
    const litePath = path.join(pkgRoot, 'dist/lite.js');
    const ranksPath = path.join(pkgRoot, `dist/ranks/${safeEnc}.js`);
    if (fs.existsSync(pkgPath) && fs.existsSync(litePath) && fs.existsSync(ranksPath)) {
      return tryImport(pathToFileURL(litePath).href, pathToFileURL(ranksPath).href, pkgPath);
    }
    return null;
  };

  let loaded = null;
  if (explicitDir) {
    loaded = await tryImportFromDir(explicitDir);
    if (!loaded) {
      throw new Error(`js-tiktoken (encoding ${safeEnc}) not found in explicit directory: ${explicitDir}`);
    }
  } else {
    let primaryErr = null;
    try {
      const req = createRequire(import.meta.url);
      const pkgPath = path.resolve(path.dirname(req.resolve('js-tiktoken/lite')), '../package.json');
      loaded = await tryImport('js-tiktoken/lite', `js-tiktoken/ranks/${safeEnc}`, pkgPath);
    } catch (err) {
      if (err?.code !== 'MODULE_NOT_FOUND' && err?.code !== 'ERR_MODULE_NOT_FOUND') {
        throw err;
      }
      primaryErr = err;
    }
    if (!loaded) {
      for (const dir of nodePathDirs) {
        loaded = await tryImportFromDir(dir);
        if (loaded) break;
      }
    }
    if (!loaded) {
      const detail = primaryErr?.message ? ` (${primaryErr.message})` : '';
      throw new Error(
        `js-tiktoken (encoding ${safeEnc}) not found. Provide it via node_modules, NODE_PATH, JS_TIKTOKEN_DIR, or --tiktoken-dir.${detail}`,
      );
    }
  }
  liteMod = loaded.l;
  ranksMod = loaded.r;
  version = loaded.v;

  const encoder = new liteMod.Tiktoken(ranksMod.default ?? ranksMod);
  return {
    package: 'js-tiktoken',
    version,
    encoding: safeEnc,
    count(text) {
      return encoder.encode(text, [], []).length;
    },
  };
}

function byteLen(s) {
  return Buffer.byteLength(s, 'utf8');
}

function sha256File(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function sha256Text(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

function writeAtomic(filePath, content) {
  const dir = path.dirname(path.resolve(filePath));
  fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(dir, `.${path.basename(filePath)}.${process.pid}.tmp`);
  fs.writeFileSync(tmp, content);
  fs.renameSync(tmp, filePath);
}

function gitShortSha() {
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return 'unknown';
  }
}

const SIZE_SPECS = [
  { name: 'small', bars: 4, extraChannels: 0, patterns: 2, targetBar: 2, targetPattern: 'pat_01' },
  { name: 'medium', bars: 16, extraChannels: 8, patterns: 6, targetBar: 8, targetPattern: 'pat_03' },
  { name: 'large', bars: 32, extraChannels: 20, patterns: 12, targetBar: 16, targetPattern: 'pat_06' },
];

const EXTRA_PRESETS = [
  'snare', 'hat_closed', 'hat_open', 'epiano', 'pluck', 'bell', 'rim', 'metallic',
  'clap', 'sub_bass', 'acid_bass', 'warm_pad', 'va_pad', 'pluck_bass', 'lead', 'epiano',
  'bell', 'pluck', 'rim', 'hat_closed',
];

const SCALE = [57, 60, 62, 64, 67, 69, 72, 74];

function buildSyntheticProject(spec) {
  const tempo = 122;
  const lines = [
    '// @hemiola 2',
    `const p = daw.project({ title: 'TokenBench ${spec.name}', tempo: ${tempo}, bars: ${spec.bars}, master: { gainDb: -1.5 } })`,
    `p.send('room', { type: 'reverb', decay: 1.4, damp: 0.45, gainDb: -6 })`,
    `p.send('echo', { type: 'delay', timeBeats: 0.75, feedback: 0.28, gainDb: -6 })`,
    `p.channel('kick', { preset: 'kick', gainDb: -2, pan: 0 })`,
    `p.channel('bass', { preset: 'sub_bass', gainDb: -6, pan: -0.05 })`,
    `p.channel('pad', { preset: 'warm_pad', gainDb: -9, pan: 0.12, sends: { room: 0.25 } })`,
    `p.channel('lead', { preset: 'lead', gainDb: -5, pan: 0.08, sends: { echo: 0.2 } })`,
  ];

  const extraIds = [];
  for (let i = 0; i < spec.extraChannels; i++) {
    const id = `ch_${String(i + 1).padStart(2, '0')}`;
    const preset = EXTRA_PRESETS[i % EXTRA_PRESETS.length];
    const gainDb = -14 + (i % 7);
    const pan = Math.round(((i % 9) - 4) * 0.12 * 100) / 100;
    const sendKey = i % 2 === 0 ? 'room' : 'echo';
    extraIds.push({ id, preset });
    lines.push(
      `p.channel('${id}', { preset: '${preset}', gainDb: ${gainDb}, pan: ${pan}, sends: { ${sendKey}: 0.15 } })`,
    );
  }

  let targetNoteFind = '';
  let targetNoteReplace = '';

  const patLenBars = spec.name === 'small' ? 2 : spec.name === 'medium' ? 2 : 2;
  const patCount = spec.patterns;

  for (let pi = 0; pi < patCount; pi++) {
    const patName = `pat_${String(pi).padStart(2, '0')}`;
    lines.push(`p.pattern('${patName}', { bars: ${patLenBars} })`);

    const kickNotes = [];
    const bassNotes = [];
    const padNotes = [];
    const leadNotes = [];
    for (let b = 0; b < patLenBars; b++) {
      const off = b * 4;
      kickNotes.push(`{ beat: ${off}, dur: 0.5, note: 36, vel: 0.92 }`);
      kickNotes.push(`{ beat: ${off + 2}, dur: 0.5, note: 36, vel: 0.88 }`);
      const root = 33 + ((pi * 2 + b * 3) % 7);
      bassNotes.push(`{ beat: ${off}, dur: 1.5, note: ${root}, vel: 0.82 }`);
      bassNotes.push(`{ beat: ${off + 2.5}, dur: 1.0, note: ${root + 7}, vel: 0.76 }`);
      padNotes.push(`{ beat: ${off}, dur: 3.5, note: ${45 + ((pi + b) % 7)}, vel: 0.58 }`);
      padNotes.push(`{ beat: ${off}, dur: 3.5, note: ${52 + ((pi + b) % 7)}, vel: 0.54 }`);

      for (let s = 0; s < 4; s++) {
        const beat = off + s;
        const note = SCALE[(pi + b * 3 + s) % SCALE.length];
        const vel = Math.round((0.72 + ((pi + b + s) % 4) * 0.04) * 100) / 100;
        const entry = `{ beat: ${beat}, dur: 0.5, note: ${note}, vel: ${vel} }`;
        if (patName === spec.targetPattern && b === 0 && s === 1) {
          targetNoteFind = `  .notes('lead', [${leadNotes[0]}, ${entry}`;
          const newEntry = `{ beat: ${beat}, dur: 0.5, note: ${note + 2}, vel: ${Math.min(0.95, Math.round((vel + 0.06) * 100) / 100)} }`;
          targetNoteReplace = `  .notes('lead', [${leadNotes[0]}, ${newEntry}`;
        }
        leadNotes.push(entry);
      }
    }

    lines.push(`  .notes('kick', [${kickNotes.join(', ')}])`);
    lines.push(`  .notes('bass', [${bassNotes.join(', ')}])`);
    lines.push(`  .notes('pad', [${padNotes.join(', ')}])`);
    lines.push(`  .notes('lead', [${leadNotes.join(', ')}])`);

    for (let ei = 0; ei < extraIds.length; ei++) {
      const ch = extraIds[ei];
      const chNotes = [];
      const isPerc = ch.preset === 'snare' || ch.preset === 'hat_closed' || ch.preset === 'hat_open' || ch.preset === 'rim' || ch.preset === 'clap';
      for (let b = 0; b < patLenBars; b++) {
        const off = b * 4;
        const count = isPerc ? 4 : 2;
        for (let s = 0; s < count; s++) {
          const beat = off + s * (4 / count);
          const note = isPerc ? 60 : SCALE[(ei + pi + b + s) % SCALE.length];
          const dur = isPerc ? 0.25 : 1.0;
          const vel = Math.round((0.45 + ((ei + pi + s) % 5) * 0.08) * 100) / 100;
          chNotes.push(`{ beat: ${beat}, dur: ${dur}, note: ${note}, vel: ${vel} }`);
        }
      }
      lines.push(`  .notes('${ch.id}', [${chNotes.join(', ')}])`);
    }
  }

  for (let bar = 0; bar < spec.bars; bar += patLenBars) {
    const pi = Math.floor(bar / patLenBars) % patCount;
    const patName = `pat_${String(pi).padStart(2, '0')}`;
    lines.push(`p.clip('${patName}', { bar: ${bar} })`);
  }

  const baseSource = lines.join('\n') + '\n';
  const edits = [
    { find: `tempo: ${tempo},`, replace: `tempo: ${tempo + 2},` },
    { find: `p.channel('lead', { preset: 'lead', gainDb: -5, pan: 0.08`, replace: `p.channel('lead', { preset: 'lead', gainDb: -3.5, pan: -0.12` },
    { find: targetNoteFind, replace: targetNoteReplace },
  ];

  // Ensure every literal target occurs exactly once and edits do not overlap.
  const ranges = [];
  for (const e of edits) {
    const first = baseSource.indexOf(e.find);
    assert(first !== -1, `${spec.name}: edit target missing: ${e.find}`);
    const second = baseSource.indexOf(e.find, first + 1);
    assert(second === -1, `${spec.name}: edit target not unique: ${e.find}`);
    assert.notEqual(e.find, e.replace, `${spec.name}: no-op edit`);
    ranges.push([first, first + e.find.length]);
  }
  ranges.sort((a, b) => a[0] - b[0]);
  for (let i = 1; i < ranges.length; i++) {
    assert(ranges[i][0] >= ranges[i - 1][1], `${spec.name}: overlapping edit targets`);
  }

  let nextSource = baseSource;
  for (const e of edits) {
    nextSource = nextSource.replace(e.find, e.replace);
  }
  assert.notEqual(baseSource, nextSource, `${spec.name}: expected modified source`);

  return {
    spec,
    baseSource,
    nextSource,
    edits,
    target: {
      channel: 'lead',
      bar: spec.targetBar,
      findTempo: `tempo: ${tempo},`,
      findChannel: `p.channel('lead'`,
      findNote: `p.pattern('${spec.targetPattern}'`,
    },
    channelCount: 4 + spec.extraChannels,
  };
}

class McpClient {
  constructor(hemBin, env) {
    this.proc = spawn(hemBin, ['mcp'], {
      cwd: REPO_ROOT,
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.stderr = '';
    this.exitError = null;
    this.closed = false;
    this.proc.stderr.on('data', (d) => { this.stderr += d.toString(); });
    this.proc.stdin.on('error', () => {});
    this.proc.on('error', (err) => {
      this._failPending(new Error(`hem mcp error: ${err.message}`));
    });
    this.proc.on('exit', (code, signal) => {
      if (!this.closed) {
        this._failPending(new Error(`hem mcp exited unexpectedly (code=${code}, signal=${signal}): ${this.stderr.slice(0, 400)}`));
      }
    });
    this.rl = readline.createInterface({ input: this.proc.stdout });
    this.pending = new Map();
    this.nextId = 1;
    this.rl.on('line', (line) => {
      if (!line.trim()) return;
      let msg;
      try { msg = JSON.parse(line); } catch { return; }
      if (msg.id !== undefined && this.pending.has(msg.id)) {
        const { resolve, timer } = this.pending.get(msg.id);
        clearTimeout(timer);
        this.pending.delete(msg.id);
        resolve(msg);
      }
    });
  }

  _failPending(err) {
    this.exitError ??= err;
    for (const [id, { reject, timer }] of this.pending) {
      clearTimeout(timer);
      this.pending.delete(id);
      reject(err);
    }
  }

  async rpc(method, params = {}, timeoutMs = 30000) {
    if (this.exitError) throw this.exitError;
    if (this.proc.exitCode !== null || this.proc.signalCode !== null) {
      throw new Error(`hem mcp is not running (code=${this.proc.exitCode}, signal=${this.proc.signalCode})`);
    }
    const id = this.nextId++;
    const line = JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n';
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`MCP timeout (${timeoutMs}ms): ${method}`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.proc.stdin.write(line);
    });
  }

  async init() {
    const r = await this.rpc('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'token-edits', version: '1' },
    });
    assert(!r.error, `initialize error: ${JSON.stringify(r.error)}`);
    this.proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
  }

  async callTool(name, args, { allowError = false } = {}) {
    const reqJson = JSON.stringify({ name, arguments: args });
    const t0 = performance.now();
    const reply = await this.rpc('tools/call', { name, arguments: args });
    const elapsedMs = Math.round((performance.now() - t0) * 100) / 100;
    assert(!reply.error, `JSON-RPC error calling ${name}: ${JSON.stringify(reply.error)}`);
    const res = reply.result;
    const resText = res.content?.[0]?.text ?? '';
    const isError = res.isError === true;
    if (!allowError && isError) {
      throw new Error(`MCP tool ${name} failed: ${resText.slice(0, 400)}`);
    }
    const parsed = JSON.parse(resText);
    return {
      tool: name,
      args,
      reqJson,
      resText,
      resCompact: JSON.stringify(parsed),
      parsed,
      isError,
      elapsedMs,
    };
  }

  async close() {
    this.closed = true;
    this.rl.close();
    if (this.proc.exitCode !== null || this.proc.signalCode !== null) return;
    const waitExit = (ms) => new Promise((resolve) => {
      if (this.proc.exitCode !== null || this.proc.signalCode !== null) {
        resolve(true);
        return;
      }
      const timer = setTimeout(() => {
        this.proc.removeListener('exit', onExit);
        resolve(false);
      }, ms);
      const onExit = () => {
        clearTimeout(timer);
        resolve(true);
      };
      this.proc.once('exit', onExit);
    });
    this.proc.stdin.end();
    if (await waitExit(3000)) return;
    try { this.proc.kill('SIGTERM'); } catch {}
    if (await waitExit(2000)) return;
    try { this.proc.kill('SIGKILL'); } catch {}
    await waitExit(1000);
  }
}

function measureCall(call, tok) {
  return {
    tool: call.tool,
    requestBytes: byteLen(call.reqJson),
    requestTokens: tok.count(call.reqJson),
    responseWireBytes: byteLen(call.resText),
    responseWireTokens: tok.count(call.resText),
    responseCompactBytes: byteLen(call.resCompact),
    responseCompactTokens: tok.count(call.resCompact),
    elapsedMs: call.elapsedMs,
  };
}

function sumSteps(steps) {
  const t = {
    calls: steps.length,
    requestBytes: 0,
    requestTokens: 0,
    responseWireBytes: 0,
    responseWireTokens: 0,
    responseCompactBytes: 0,
    responseCompactTokens: 0,
    wireBytes: 0,
    wireTokens: 0,
    compactBytes: 0,
    compactTokens: 0,
    elapsedMs: 0,
  };
  for (const s of steps) {
    t.requestBytes += s.requestBytes;
    t.requestTokens += s.requestTokens;
    t.responseWireBytes += s.responseWireBytes;
    t.responseWireTokens += s.responseWireTokens;
    t.responseCompactBytes += s.responseCompactBytes;
    t.responseCompactTokens += s.responseCompactTokens;
    t.elapsedMs += s.elapsedMs;
  }
  t.wireBytes = t.requestBytes + t.responseWireBytes;
  t.wireTokens = t.requestTokens + t.responseWireTokens;
  t.compactBytes = t.requestBytes + t.responseCompactBytes;
  t.compactTokens = t.requestTokens + t.responseCompactTokens;
  t.elapsedMs = Math.round(t.elapsedMs * 100) / 100;
  return t;
}

function pctReduction(candidate, baseline) {
  if (baseline === 0) return 0;
  return Math.round(((baseline - candidate) / baseline) * 10000) / 100;
}

function runHem(hemBin, args, env) {
  const r = spawnSync(hemBin, args, { cwd: REPO_ROOT, env, encoding: 'utf8', timeout: 30000 });
  if (r.status !== 0) {
    throw new Error(`hem ${args.join(' ')} exited ${r.status}: ${r.stderr || r.stdout}`);
  }
  return r.stdout;
}

async function fetchAllChannels(mcp, name) {
  const items = [];
  let offset = 0;
  for (;;) {
    const r = await mcp.callTool('song_inspect', { name, view: 'channels', offset, limit: 64 });
    items.push(...r.parsed.items);
    if (r.parsed.next === undefined) break;
    offset = r.parsed.next;
  }
  return items;
}

async function snapshotSessionState(mcp, hemBin, env, workDir, sessionName, tag) {
  const [srcRes, sumRes, evRes, channels] = await Promise.all([
    mcp.callTool('song_source', { name: sessionName }),
    mcp.callTool('song_inspect', { name: sessionName, view: 'summary' }),
    mcp.callTool('song_events', { name: sessionName, format: 'json' }),
    fetchAllChannels(mcp, sessionName),
  ]);
  const srcPath = path.join(workDir, `${tag}.js`);
  const hmp2Path = path.join(workDir, `${tag}.hmp2`);
  fs.writeFileSync(srcPath, srcRes.parsed.source, 'utf8');
  const planOut = JSON.parse(runHem(hemBin, ['plan', srcPath, '--strict'], env));
  runHem(hemBin, ['pack', srcPath, '-o', hmp2Path, '--strict'], env);
  return {
    source: srcRes.parsed.source,
    sourceHash: sumRes.parsed.sourceHash,
    summary: {
      events: sumRes.parsed.events,
      tracks: sumRes.parsed.tracks,
      tempo: sumRes.parsed.tempo,
      durationSec: sumRes.parsed.durationSec,
    },
    channels,
    song: evRes.parsed.song,
    plan: planOut,
    hmp2Sha256: sha256File(hmp2Path),
    hmp2Bytes: fs.statSync(hmp2Path).size,
  };
}

function assertEditsObserved(specName, wfName, sourceCalls, edits) {
  const snippets = sourceCalls.map((c) => {
    assert(Array.isArray(c.parsed?.items), `${specName}/${wfName}: view='source' missing items`);
    return c.parsed.items.map((item) => item.text).join('\n');
  });
  for (const e of edits) {
    assert(
      snippets.some((s) => s.includes(e.find)),
      `${specName}/${wfName}: edit target was not retrieved by view='source': ${e.find}`,
    );
  }
}

function makeShortTmpDir() {
  const maxBaseBytes = 60; // leaves room for /hem-tok-XXXXXX/d.sock.launch.lock (< 108 sun_path)
  const seen = new Set();
  const candidates = [process.env.TMPDIR, os.tmpdir(), '/tmp'].filter((d) => {
    if (!d || seen.has(d)) return false;
    seen.add(d);
    return Buffer.byteLength(d, 'utf8') <= maxBaseBytes;
  });
  let lastErr;
  for (const base of candidates) {
    try {
      if (base !== '/tmp') fs.mkdirSync(base, { recursive: true });
      return fs.mkdtempSync(path.join(base, 'hem-tok-'));
    } catch (err) {
      lastErr = err;
    }
  }
  throw new Error(`Unable to create short temp directory: ${lastErr?.message ?? 'no usable candidate'}`);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  assert(fs.existsSync(opts.hemBin), `hem binary not found: ${opts.hemBin}`);
  const tok = await loadTokenizer(opts.encoding, opts.tiktokenDir);

  const tmpDir = makeShortTmpDir();
  const sock = path.join(tmpDir, 'd.sock');
  const samplesDir = path.join(tmpDir, 'samples');
  const workDir = path.join(tmpDir, 'work');
  fs.mkdirSync(samplesDir, { recursive: true });
  fs.mkdirSync(workDir, { recursive: true });
  const env = { ...process.env, SB_DAEMON_SOCK: sock, HEMIOLA_SAMPLES: samplesDir };

  let daemonMayBeRunning = false;
  let daemonStarted = false;
  let mcp;
  try {
    daemonMayBeRunning = true;
    const startOut = JSON.parse(runHem(opts.hemBin, ['daemon', 'start'], env));
    assert(startOut.started === true && startOut.sock === sock, `expected fresh daemon on ${sock}`);
    daemonStarted = true;

    mcp = new McpClient(opts.hemBin, env);
    await mcp.init();
    const info = (await mcp.callTool('engine_info', {})).parsed;
    assert(info.compatible === true, `daemon incompatible: ${JSON.stringify(info)}`);

    const sizes = [];
    let guardChecks = null;

    for (const spec of SIZE_SPECS) {
      const proj = buildSyntheticProject(spec);
      const baseSrcPath = path.join(workDir, `${spec.name}-base.js`);
      const baseHmp2Path = path.join(workDir, `${spec.name}-base.hmp2`);
      fs.writeFileSync(baseSrcPath, proj.baseSource, 'utf8');

      // Validate base fixture strictly and pack baseline HMP2 (excluded from workflow totals).
      const baseVal = (await mcp.callTool('song_validate', { source: proj.baseSource, strict: true })).parsed;
      assert(baseVal.ok === true && baseVal.format === 'v2', `${spec.name}: base validation failed`);
      runHem(opts.hemBin, ['pack', baseSrcPath, '-o', baseHmp2Path, '--strict'], env);
      const baseHmp2Sha256 = sha256File(baseHmp2Path);

      const workflowDefs = [
        'inspect_patch',
        'inspect_source_patch',
        'full_validate_replace',
        'full_replace_no_validate',
      ];

      // Seed one fresh session per workflow so caches/revisions start identically.
      const sessionNames = {};
      let baseEvents = 0;
      for (const wf of workflowDefs) {
        const sName = `${spec.name}_${wf}`;
        sessionNames[wf] = sName;
        const seeded = (await mcp.callTool('song_script', { name: sName, source: proj.baseSource })).parsed;
        assert(seeded.applied === true, `seed failed for ${sName}`);
        baseEvents = seeded.events;
      }

      // 1) Selective inspection (summary + channel + events + source finds) + guarded song_patch
      const wfInspectPatch = [];
      {
        const name = sessionNames.inspect_patch;
        const cSum = await mcp.callTool('song_inspect', { name, view: 'summary' });
        wfInspectPatch.push(measureCall(cSum, tok));
        const { rev, sourceHash } = cSum.parsed;
        wfInspectPatch.push(measureCall(await mcp.callTool('song_inspect', { name, view: 'channels', channel: proj.target.channel, limit: 4 }), tok));
        wfInspectPatch.push(measureCall(await mcp.callTool('song_inspect', { name, view: 'events', channel: proj.target.channel, bar: proj.target.bar, bars: 1, limit: 12 }), tok));
        const sTempo = await mcp.callTool('song_inspect', { name, view: 'source', find: proj.target.findTempo, limit: 2 });
        const sChan = await mcp.callTool('song_inspect', { name, view: 'source', find: proj.target.findChannel, limit: 2 });
        const sNote = await mcp.callTool('song_inspect', { name, view: 'source', find: proj.target.findNote, limit: 5 });
        assertEditsObserved(spec.name, 'inspect_patch', [sTempo, sChan, sNote], proj.edits);
        wfInspectPatch.push(measureCall(sTempo, tok), measureCall(sChan, tok), measureCall(sNote, tok));
        const cPatch = await mcp.callTool('song_patch', { name, rev, sourceHash, edits: proj.edits });
        assert(cPatch.parsed.applied === true, `${spec.name}: inspect_patch failed`);
        wfInspectPatch.push(measureCall(cPatch, tok));
      }

      // 2) Minimal targeted inspection (summary + source finds) + guarded song_patch
      const wfInspectSourcePatch = [];
      {
        const name = sessionNames.inspect_source_patch;
        const cSum = await mcp.callTool('song_inspect', { name, view: 'summary' });
        wfInspectSourcePatch.push(measureCall(cSum, tok));
        const { rev, sourceHash } = cSum.parsed;
        const sTempo = await mcp.callTool('song_inspect', { name, view: 'source', find: proj.target.findTempo, limit: 2 });
        const sChan = await mcp.callTool('song_inspect', { name, view: 'source', find: proj.target.findChannel, limit: 2 });
        const sNote = await mcp.callTool('song_inspect', { name, view: 'source', find: proj.target.findNote, limit: 5 });
        assertEditsObserved(spec.name, 'inspect_source_patch', [sTempo, sChan, sNote], proj.edits);
        wfInspectSourcePatch.push(measureCall(sTempo, tok), measureCall(sChan, tok), measureCall(sNote, tok));
        const cPatch = await mcp.callTool('song_patch', { name, rev, sourceHash, edits: proj.edits });
        assert(cPatch.parsed.applied === true, `${spec.name}: inspect_source_patch failed`);
        wfInspectSourcePatch.push(measureCall(cPatch, tok));
      }

      // 3) Full replacement with strict validate + guarded song_script (apples-to-apples)
      const wfFullValidate = [];
      {
        const name = sessionNames.full_validate_replace;
        const cStat = await mcp.callTool('song_status', { name });
        wfFullValidate.push(measureCall(cStat, tok));
        const { rev, sourceHash } = cStat.parsed;
        const cSrc = await mcp.callTool('song_source', { name });
        wfFullValidate.push(measureCall(cSrc, tok));
        let edited = cSrc.parsed.source;
        for (const e of proj.edits) edited = edited.replace(e.find, e.replace);
        const cVal = await mcp.callTool('song_validate', { source: edited, strict: true });
        assert(cVal.parsed.ok === true, `${spec.name}: full_validate_replace validate failed`);
        wfFullValidate.push(measureCall(cVal, tok));
        const cScr = await mcp.callTool('song_script', { name, source: edited, rev, sourceHash });
        assert(cScr.parsed.applied === true, `${spec.name}: full_validate_replace script failed`);
        wfFullValidate.push(measureCall(cScr, tok));
      }

      // 4) Guarded full replacement without separate song_validate (omits strict validation)
      const wfFullNoValidate = [];
      {
        const name = sessionNames.full_replace_no_validate;
        const cStat = await mcp.callTool('song_status', { name });
        wfFullNoValidate.push(measureCall(cStat, tok));
        const { rev, sourceHash } = cStat.parsed;
        const cSrc = await mcp.callTool('song_source', { name });
        wfFullNoValidate.push(measureCall(cSrc, tok));
        let edited = cSrc.parsed.source;
        for (const e of proj.edits) edited = edited.replace(e.find, e.replace);
        const cScr = await mcp.callTool('song_script', { name, source: edited, rev, sourceHash });
        assert(cScr.parsed.applied === true, `${spec.name}: full_replace_no_validate script failed`);
        wfFullNoValidate.push(measureCall(cScr, tok));
      }

      // Guard rejection checks on small (outside workflow totals).
      if (spec.name === 'small') {
        const name = sessionNames.inspect_patch;
        const before = (await mcp.callTool('song_inspect', { name, view: 'summary' })).parsed;
        const staleRev = await mcp.callTool(
          'song_patch',
          { name, rev: before.rev - 1, sourceHash: before.sourceHash, edits: [{ find: 'tempo: 124,', replace: 'tempo: 126,' }] },
          { allowError: true },
        );
        const badHash = await mcp.callTool(
          'song_patch',
          { name, rev: before.rev, sourceHash: '000000000000', edits: [{ find: 'tempo: 124,', replace: 'tempo: 126,' }] },
          { allowError: true },
        );
        const after = (await mcp.callTool('song_inspect', { name, view: 'summary' })).parsed;
        assert(
          staleRev.isError && staleRev.resText.includes('Session changed'),
          `expected stale rev guard rejection, got: ${staleRev.resText.slice(0, 200)}`,
        );
        assert(
          badHash.isError && badHash.resText.includes('Session changed'),
          `expected bad sourceHash guard rejection, got: ${badHash.resText.slice(0, 200)}`,
        );
        assert.equal(after.rev, before.rev, 'rev must not change after rejected patches');
        assert.equal(after.sourceHash, before.sourceHash, 'sourceHash must not change after rejected patches');
        guardChecks = {
          staleRevRejected: staleRev.isError && staleRev.resText.includes('Session changed'),
          badHashRejected: badHash.isError && badHash.resText.includes('Session changed'),
          unchangedAfterRejected: after.rev === before.rev && after.sourceHash === before.sourceHash,
        };
      }

      // Verify exact final IR + HMP2 equivalence across all workflows for this size.
      const states = {};
      for (const wf of workflowDefs) {
        states[wf] = await snapshotSessionState(mcp, opts.hemBin, env, workDir, sessionNames[wf], `${spec.name}-${wf}`);
      }
      const ref = states.inspect_patch;
      let sourceEqual = true;
      let summaryEqual = true;
      let channelsEqual = true;
      let eventsEqual = true;
      let planEqual = true;
      let hmp2Equal = true;
      for (const wf of workflowDefs.slice(1)) {
        const cur = states[wf];
        assert.equal(cur.source, ref.source, `${spec.name}/${wf}: source mismatch`);
        assert.equal(cur.sourceHash, ref.sourceHash, `${spec.name}/${wf}: sourceHash mismatch`);
        assert.deepStrictEqual(cur.summary, ref.summary, `${spec.name}/${wf}: summary mismatch`);
        assert.deepStrictEqual(cur.channels, ref.channels, `${spec.name}/${wf}: channels IR mismatch`);
        assert.deepStrictEqual(cur.song, ref.song, `${spec.name}/${wf}: compiled song events mismatch`);
        assert.deepStrictEqual(cur.plan, ref.plan, `${spec.name}/${wf}: plan summary mismatch`);
        assert.equal(cur.hmp2Sha256, ref.hmp2Sha256, `${spec.name}/${wf}: packed HMP2 mismatch`);
        sourceEqual &&= cur.source === ref.source;
        summaryEqual &&= JSON.stringify(cur.summary) === JSON.stringify(ref.summary);
        channelsEqual &&= JSON.stringify(cur.channels) === JSON.stringify(ref.channels);
        eventsEqual &&= JSON.stringify(cur.song) === JSON.stringify(ref.song);
        planEqual &&= JSON.stringify(cur.plan) === JSON.stringify(ref.plan);
        hmp2Equal &&= cur.hmp2Sha256 === ref.hmp2Sha256;
      }
      const hmp2Changed = ref.hmp2Sha256 !== baseHmp2Sha256;
      assert(hmp2Changed, `${spec.name}: expected packed HMP2 to change after edits`);

      const workflows = {
        inspect_patch: { strictValidated: true, steps: wfInspectPatch, totals: sumSteps(wfInspectPatch) },
        inspect_source_patch: { strictValidated: true, steps: wfInspectSourcePatch, totals: sumSteps(wfInspectSourcePatch) },
        full_validate_replace: { strictValidated: true, steps: wfFullValidate, totals: sumSteps(wfFullValidate) },
        full_replace_no_validate: { strictValidated: false, steps: wfFullNoValidate, totals: sumSteps(wfFullNoValidate) },
      };

      const cmp = (candWf, baseWf) => {
        const c = workflows[candWf].totals;
        const b = workflows[baseWf].totals;
        return {
          wireBytesPct: pctReduction(c.wireBytes, b.wireBytes),
          wireTokensPct: pctReduction(c.wireTokens, b.wireTokens),
          compactBytesPct: pctReduction(c.compactBytes, b.compactBytes),
          compactTokensPct: pctReduction(c.compactTokens, b.compactTokens),
        };
      };

      sizes.push({
        size: spec.name,
        bars: spec.bars,
        channels: proj.channelCount,
        patterns: spec.patterns,
        eventsBefore: baseEvents,
        eventsAfter: ref.summary.events,
        editsCount: proj.edits.length,
        baseSourceBytes: byteLen(proj.baseSource),
        baseSourceTokens: tok.count(proj.baseSource),
        baseSourceSha256: sha256Text(proj.baseSource),
        nextSourceBytes: byteLen(proj.nextSource),
        nextSourceTokens: tok.count(proj.nextSource),
        workflows,
        savings: {
          inspect_patch_vs_full_validate: cmp('inspect_patch', 'full_validate_replace'),
          inspect_source_patch_vs_full_validate: cmp('inspect_source_patch', 'full_validate_replace'),
          inspect_patch_vs_full_no_validate: cmp('inspect_patch', 'full_replace_no_validate'),
          inspect_source_patch_vs_full_no_validate: cmp('inspect_source_patch', 'full_replace_no_validate'),
        },
        equivalence: {
          sourceEqual,
          sourceHash: ref.sourceHash,
          summaryEqual,
          channelsEqual,
          eventsEqual,
          planEqual,
          hmp2Equal,
          hmp2Changed,
          baseHmp2Sha256,
          finalHmp2Sha256: ref.hmp2Sha256,
          hmp2Bytes: ref.hmp2Bytes,
        },
      });
    }

    const report = {
      benchmark: 'token-edits',
      gitSha: gitShortSha(),
      tokenizer: { package: tok.package, version: tok.version, encoding: tok.encoding },
      engine: {
        hostVersion: info.hostVersion,
        bloodVersion: info.bloodVersion,
        dspVersion: info.dspVersion,
        compatible: info.compatible,
      },
      platform: { node: process.version, arch: process.arch, os: `${os.platform()} ${os.release()}` },
      notes: [
        `${tok.encoding} token counts from ${tok.package}@${tok.version} are offline estimates, not provider billing.`,
        'Request sizes measure compact JSON {name,arguments} passed to MCP tools/call.',
        'Response wire sizes measure verbatim content[0].text returned by hem mcp (pretty-printed JSON); compact sizes measure JSON.stringify(parsed).',
        'Session seeding, guard rejection checks, and final IR/HMP2 verification calls are excluded from workflow totals.',
        'full_replace_no_validate omits strict validation, whereas inspect_patch, inspect_source_patch, and full_validate_replace all enforce strict validation and revision/sourceHash guards.',
      ],
      guardChecks,
      sizes,
    };

    const encoded = JSON.stringify(report, null, 2) + '\n';
    if (opts.out) writeAtomic(opts.out, encoded);
    process.stdout.write(encoded);
  } finally {
    let cleanupOk = true;
    if (mcp) await mcp.close();
    if (daemonStarted) {
      const stopRes = spawnSync(opts.hemBin, ['daemon', 'stop'], { cwd: REPO_ROOT, env, encoding: 'utf8', timeout: 10000 });
      if (stopRes.status !== 0) {
        console.error(`warning: daemon stop failed: ${stopRes.error?.message || stopRes.stderr || stopRes.stdout}`);
        process.exitCode = 1;
        cleanupOk = false;
      }
      const statRes = spawnSync(opts.hemBin, ['daemon', 'status'], { cwd: REPO_ROOT, env, encoding: 'utf8', timeout: 5000 });
      if (statRes.status !== 0) {
        console.error(`warning: daemon status failed: ${statRes.error?.message || statRes.stderr || statRes.stdout}`);
        process.exitCode = 1;
        cleanupOk = false;
      } else {
        try {
          if (JSON.parse(statRes.stdout).running !== false) {
            console.error(`warning: daemon still running on ${sock}`);
            process.exitCode = 1;
            cleanupOk = false;
          }
        } catch (err) {
          console.error(`warning: daemon status returned invalid JSON: ${err.message}`);
          process.exitCode = 1;
          cleanupOk = false;
        }
      }
    } else if (daemonMayBeRunning && (fs.existsSync(sock) || fs.existsSync(`${sock}.pid`))) {
      console.error(`warning: daemon start did not complete cleanly; socket/pid present on ${sock}`);
      process.exitCode = 1;
      cleanupOk = false;
    }
    if (!opts.keepTmp) {
      if (cleanupOk) {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      } else {
        console.error(`warning: preserving ${tmpDir} for daemon inspection/cleanup`);
      }
    }
  }
}

main().catch((err) => {
  console.error(JSON.stringify({ ok: false, error: err.message }));
  process.exitCode = 1;
});
