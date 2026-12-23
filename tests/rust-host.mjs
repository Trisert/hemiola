#!/usr/bin/env node
// Verify Rust host parity with the Node host: compile/render/doctor, guides, analyze,
// daemon sessions/snapshots/rollback, MCP stdio server, and static HTTP workspace.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { run } from '../runtime/src/run.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const bin = path.join(root, 'rust/target/debug/hem-rs');
if (!fs.existsSync(bin)) {
  console.error('missing ' + bin + ' — run `cargo build` in rust/ first');
  process.exit(1);
}
const sock = `/tmp/opencode/hem-rust-host-${process.pid}.sock`;
const env = { ...process.env, SB_DAEMON_SOCK: sock };
const tmpDir = `/tmp/opencode/hem-rust-host-${process.pid}`;
fs.rmSync(tmpDir, { recursive: true, force: true });
fs.mkdirSync(tmpDir, { recursive: true });
for (const f of [sock, sock + '.pid', sock + '.log']) { try { fs.unlinkSync(f); } catch {} }

function exe(args, opts = {}) {
  const r = spawnSync(bin, args, { cwd: root, env, encoding: 'utf8', timeout: 30000, ...opts });
  return r;
}
function must(args, opts) {
  const r = exe(args, opts);
  if (r.status !== 0) throw new Error(`hem-rs ${args.join(' ')} failed (${r.status}): ${r.stderr}${r.stdout}`);
  return r.stdout;
}
function parse(s) { return JSON.parse(s); }
function assert(cond, msg) { if (!cond) throw new Error('ASSERT: ' + msg); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

try {
  // 1. parity: events/render/doctor with Node runtime
  const demo = path.join(root, 'runtime/examples/demo-song.js');
  const nodeSong = await run(fs.readFileSync(demo, 'utf8'));
  const rustSong = parse(must(['events', demo, '--format', 'json']));
  const canon = (s) => JSON.stringify({ title: s.title, tempo: s.tempo, durationSec: s.durationSec, events: s.events.map((e) => [e.start, e.dur, e.freq, e.gain, e.timbre, e.track]) });
  assert(canon(nodeSong) === canon(rustSong), 'Rust Song JSON differs from Node runtime');
  assert(rustSong.events.length === 124, 'expected 124 events');
  const outWav = path.join(tmpDir, 'demo.wav');
  const report = parse(must(['render', demo, '-o', outWav, '--json', path.join(tmpDir, 'song.json')]));
  assert(report.sampleRate === 48000 && report.frames === 384000 && report.peak > 0.9 && fs.existsSync(outWav), 'bad render report');
  const doc = parse(must(['doctor']));
  assert(doc.ok && doc.engine === 'blood-native' && doc.runtime === 'psychoscript-rust' && doc.demo.events === 124, 'bad doctor');
  console.log('compile/render/doctor parity OK', { events: rustSong.events.length, peak: report.peak, frames: report.frames });

  // 2. guide/describe/analyze/scaffold
  const g = must(['guide', 'start']);
  assert(g.includes('Hemiola') && g.includes('hem-rs render'), 'guide start');
  const desc = must(['describe', 'render']);
  assert(desc.includes('hem-rs render'), 'describe render');
  const an = parse(must(['analyze', outWav]));
  assert(an.channels === 1 && an.sampleRate === 48000 && an.durationSec === 8 && an.peak > 0.9, 'analyze');
  const scaffoldPath = path.join(tmpDir, 'scaffold.js');
  must(['scaffold', scaffoldPath]);
  assert(fs.existsSync(scaffoldPath) && fs.readFileSync(scaffoldPath, 'utf8').includes('Blood on the Grid'), 'scaffold');
  console.log('guide/describe/analyze/scaffold OK');

  // 3. daemon + sessions + snapshots + rollback + cached render
  const st0 = parse(must(['session', 'status']));
  assert(st0.title === 'Blood on the Grid' && st0.events === 124 && st0.rev === 1, 'initial rust session');
  const snap = parse(must(['session', 'snapshot', 'save', '--label', 'base']));
  assert(snap.saved && snap.snapshot.id === 's1', 'snapshot save');
  const demoText = fs.readFileSync(demo, 'utf8');
  const modSrc = demoText.replace('const tempo = 120', 'const tempo = 100');
  const applied = parse(must(['session', 'script', '-'], { input: modSrc }));
  assert(applied.ok === true && applied.tempo === 100 && applied.rev === 2, 'script apply');
  const bad = `const title = 'bad'\nconst tempo = 120\nconst durationSec = 1\nconst tracks = []\nthrow new Error('boom-rs-check')\n`;
  const rBad = exe(['session', 'script', '-'], { input: bad });
  assert(rBad.status === 1, 'bad script exit 1');
  const badJson = parse(rBad.stdout);
  assert(badJson.ok === false && badJson.error.rolledBack === true && badJson.error.message.includes('boom-rs-check'), 'rollback error payload');
  const afterBad = parse(must(['session', 'status']));
  assert(afterBad.tempo === 100 && afterBad.rev === 2, 'failed script mutated session');
  const restored = parse(must(['session', 'snapshot', 'restore', 'base']));
  assert(restored.restored === 's1' && restored.tempo === 120, 'snapshot restore');
  const sessWav = path.join(tmpDir, 'session.wav');
  const rep1 = parse(must(['session', 'render', sessWav]));
  assert(rep1.frames === 384000 && rep1.cached === false && fs.existsSync(sessWav), 'session render');
  const rep2 = parse(must(['session', 'render', sessWav]));
  assert(rep2.cached === true, 'session render cache');
  const list = parse(must(['session', 'list']));
  assert(list.sessions.some((s) => s.name === 'default' && s.events === 124), 'session list');
  console.log('daemon sessions/snapshots/rollback/render OK', { peak: rep1.peak, cached: rep2.cached });

  // 4. MCP stdio server (Rust)
  const mcp = spawn(bin, ['mcp'], { cwd: root, env, stdio: ['pipe', 'pipe', 'pipe'] });
  const rl = readline.createInterface({ input: mcp.stdout });
  const pending = new Map();
  let mcpErr = '';
  mcp.stderr.on('data', (d) => { mcpErr += d.toString(); });
  rl.on('line', (line) => {
    let msg; try { msg = JSON.parse(line); } catch { return; }
    if (msg.id !== undefined && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
  });
  let seq = 1;
  const call = (method, params = {}) => new Promise((resolve, reject) => {
    const id = seq++;
    pending.set(id, resolve);
    mcp.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    setTimeout(() => { if (pending.has(id)) { pending.delete(id); reject(new Error('MCP timeout ' + method)); } }, 15000);
  });
  const init = await call('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
  assert(init.result.serverInfo.name === 'hemiola' && init.result.capabilities.tools, 'mcp initialize');
  mcp.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
  const tl = await call('tools/list');
  const names = tl.result.tools.map((t) => t.name);
  assert(names.length === 11 && names.includes('hemiola_guide') && names.includes('song_script'), 'mcp tools/list');
  const mcpGuide = await call('tools/call', { name: 'hemiola_guide', arguments: { topic: 'start' } });
  assert(!mcpGuide.result.isError && JSON.parse(mcpGuide.result.content[0].text).guide.includes('Hemiola'), 'mcp guide');
  const mcpStatus = JSON.parse((await call('tools/call', { name: 'song_status', arguments: {} })).result.content[0].text);
  assert(mcpStatus.tempo === 120 && mcpStatus.events === 124, 'mcp song_status');
  const mcpBad = await call('tools/call', { name: 'song_script', arguments: { source: bad } });
  assert(mcpBad.result.isError === true, 'mcp bad isError');
  const mcpBadInfo = JSON.parse(mcpBad.result.content[0].text);
  assert(mcpBadInfo.rolledBack === true && String(mcpBadInfo.message).includes('boom-rs-check'), 'mcp bad payload');
  const mcpMod = JSON.parse((await call('tools/call', { name: 'song_script', arguments: { source: modSrc } })).result.content[0].text);
  assert(mcpMod.tempo === 100, 'mcp song_script apply');
  const mcpSnap = JSON.parse((await call('tools/call', { name: 'song_snapshot_save', arguments: { label: 'mcp' } })).result.content[0].text);
  assert(mcpSnap.saved === true, 'mcp snapshot save');
  const mcpRestore = JSON.parse((await call('tools/call', { name: 'song_snapshot_restore', arguments: { id: 'base' } })).result.content[0].text);
  assert(mcpRestore.tempo === 120, 'mcp snapshot restore');
  const mcpWav = path.join(tmpDir, 'mcp.wav');
  const mcpRender = JSON.parse((await call('tools/call', { name: 'song_render', arguments: { out: mcpWav } })).result.content[0].text);
  assert(mcpRender.frames === 384000 && fs.existsSync(mcpWav), 'mcp song_render');
  mcp.stdin.end();
  mcp.kill('SIGTERM');
  if (mcpErr.trim()) console.error('mcp stderr:', mcpErr.slice(0, 300));
  console.log('MCP tools OK', { tools: names.length, renderFrames: mcpRender.frames });

  must(['daemon', 'stop']);
  assert(parse(must(['daemon', 'status'])).running === false, 'daemon stopped');
  console.log('daemon stop OK');

  // 5. Rust static HTTP serve
  const port = 8147;
  const srv = spawn(bin, ['serve', String(port)], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    let up = false;
    for (let i = 0; i < 40; i++) {
      try { const r = await fetch(`http://127.0.0.1:${port}/health`); if (r.ok && (await r.text()) === 'ok') { up = true; break; } } catch {}
      await sleep(100);
    }
    assert(up, 'rust serve did not start');
    const idx = await fetch(`http://127.0.0.1:${port}/`);
    assert(idx.ok && (await idx.text()).includes('hemiola'), 'serve index');
    const wasm = await fetch(`http://127.0.0.1:${port}/engine.wasm`);
    assert(wasm.ok && wasm.headers.get('content-type') === 'application/wasm', 'serve engine wasm');
    const rt = await fetch(`http://127.0.0.1:${port}/runtime/song-runtime.js`);
    assert(rt.ok && (await rt.text()).includes('StrudelSongRuntime'), 'serve runtime');
    const ex = await fetch(`http://127.0.0.1:${port}/runtime/examples/demo-song.js`);
    assert(ex.ok && (await ex.text()).includes('Blood on the Grid'), 'serve example');
    const tr = await fetch(`http://127.0.0.1:${port}/..%2f..%2fREADME.md`);
    assert(tr.status === 403 || tr.status === 404, 'serve traversal blocked');
    const font = await fetch(`http://127.0.0.1:${port}/assets/fonts/InterVariable.ttf`);
    assert(font.ok && (font.headers.get('content-type') || '').includes('font'), 'serve font');
    console.log('static serve OK');
  } finally {
    srv.kill('SIGTERM');
  }

  console.log('RUST HOST PASSED');
} catch (e) {
  console.error('RUST HOST FAILED:', e.message);
  try { exe(['daemon', 'stop']); } catch {}
  process.exitCode = 1;
} finally {
  for (const f of [sock, sock + '.pid']) { try { fs.unlinkSync(f); } catch {} }
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
}
