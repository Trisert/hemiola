#!/usr/bin/env bun
// Daemon + session + snapshot + MCP stdio test (isolated socket).
import { spawnSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = fs.mkdtempSync(path.join(process.env.TMPDIR || '/tmp', 'hem-mcp-'));
const sock = path.join(outDir, 'd.sock');
const env = { ...process.env, SB_DAEMON_SOCK: sock, HEMIOLA_SAMPLES: outDir };
const bin = process.env.HEM_BIN || path.join(root, 'rust/target/release/hem');
let mcp;
const demo = fs.readFileSync(path.join(root, 'examples/v2-headless.js'), 'utf8');
const expectedFrames = Math.round(8 * 4 * 60 / 110 * 48000);

function cli(args, input) {
  const r = spawnSync(bin, args, {
    cwd: root, env, input, encoding: 'utf8', timeout: 30000,
  });
  return { status: r.status, out: r.stdout, err: r.stderr };
}
function j(r) {
  try { return JSON.parse(r.out); } catch { throw new Error(`expected JSON, got stdout=${r.out.slice(0, 300)} stderr=${r.err.slice(0, 200)}`); }
}
function assert(cond, msg) { if (!cond) throw new Error('ASSERT: ' + msg); }

try {
  assert(j(cli(['daemon', 'status'])).running === false, 'daemon should not be running before start');

  // First session call auto-starts the daemon and warms default session with demo.
  const st0 = j(cli(['session', 'status']));
  assert(st0.title === 'Neon Headless' && st0.events === 296 && st0.tempo === 110, 'initial session status');
  const expectHash = crypto.createHash('sha256').update(demo).digest('hex').slice(0, 12);
  assert(st0.sourceHash === expectHash, 'sourceHash should be sha256[:12]');
  assert(j(cli(['daemon', 'status'])).running === true, 'daemon should be running');
  console.log('daemon auto-start + warm default session OK', { events: st0.events, rev: st0.rev });

  // Snapshot base
  const snap = j(cli(['session', 'snapshot', 'save', '--label', 'base']));
  assert(snap.saved === true && snap.snapshot.id === 's1', 'snapshot save');
  console.log('snapshot save OK', snap.snapshot.id);

  // Apply modified script via stdin
  const mod = demo.replace('tempo: 110', 'tempo: 100');
  const r1 = cli(['session', 'script', '-'], mod);
  assert(r1.status === 0, 'modified script should pass: ' + r1.out + r1.err);
  const st1 = j(r1);
  assert(st1.ok === true && st1.tempo === 100 && st1.rev === st0.rev + 1, 'modified tempo applied');
  console.log('script apply OK', { tempo: st1.tempo, rev: st1.rev });

  // Failed script must rollback (session unchanged)
  const bad = `const title = 'bad'\nconst tempo = 120\nconst durationSec = 1\nconst tracks = []\nthrow new Error('boom-rollback-check')\n`;
  const rBad = cli(['session', 'script', '-'], bad);
  assert(rBad.status === 1, 'bad script should exit 1');
  const badJson = j(rBad);
  assert(badJson.ok === false && badJson.error.rolledBack === true && badJson.error.message.includes('boom-rollback-check'), 'bad script error payload');
  assert(badJson.error.kind === 'ExecutionFailure' && badJson.error.location && badJson.error.location.line === 5, 'error location should be user line 5');
  assert(badJson.error.message.includes('song.js:5:') && !badJson.error.message.includes('<program>'), 'error message should map to user line');
  const syn = `const title = 'bad'\nconst tempo = 120\nconst durationSec = 1\nconst tracks = []\nthis is not valid\n`;
  const rSyn = cli(['session', 'script', '-'], syn);
  assert(rSyn.status === 1, 'syntax error should exit 1');
  const synJson = j(rSyn);
  assert(synJson.error.kind === 'ParseError' && synJson.error.location && synJson.error.location.line === 5 && typeof synJson.error.location.column === 'number', 'syntax error contract');
  const stAfterBad = j(cli(['session', 'status']));
  assert(stAfterBad.tempo === 100 && stAfterBad.rev === st1.rev, 'failed script must not mutate session');
  console.log('rollback-on-failure OK', { rev: stAfterBad.rev, kind: badJson.error.kind });

  // Restore base snapshot -> tempo back to 110
  const restored = j(cli(['session', 'snapshot', 'restore', 'base']));
  assert(restored.restored === 's1' && restored.tempo === 110, 'snapshot restore');
  console.log('snapshot restore OK', { tempo: restored.tempo, rev: restored.rev });

  // Render session + cache hit on second render
  const wav = path.join(outDir, 'session.wav');
  const rep1 = j(cli(['session', 'render', '-o', wav]));
  assert(rep1.sampleRate === 48000 && rep1.frames === expectedFrames && rep1.peak > 0.05 && fs.existsSync(wav), 'session render report');
  const rep2 = j(cli(['session', 'render', wav]));
  assert(rep2.cached === true, 'second render should hit daemon PCM cache');
  const an = j(cli(['analyze', wav]));
  assert(an.sampleRate === 48000 && Math.abs(an.durationSec - expectedFrames / 48000) < 0.001 && an.peak > 0.05, 'analyze rendered wav');
  console.log('session render + cache OK', { peak: rep1.peak, rms: rep1.rms, cachedSecond: rep2.cached });

  // Source and list
  const src = j(cli(['session', 'source']));
  assert(src.source.includes('Neon Headless'), 'session source');
  const list = j(cli(['session', 'list']));
  assert(list.sessions.some((s) => s.name === 'default' && s.events === 296), 'session list');
  console.log('session source/list OK');

  // ---- MCP stdio server ----
  mcp = spawn(bin, ['mcp'], { cwd: root, env, stdio: ['pipe', 'pipe', 'pipe'] });
  const rl = readline.createInterface({ input: mcp.stdout });
  const pending = new Map();
  let mcpErr = '';
  mcp.stderr.on('data', (d) => { mcpErr += d.toString(); });
  rl.on('line', (line) => {
    if (!line.trim()) return;
    let msg;
    try { msg = JSON.parse(line); } catch { return; }
    if (msg.id !== undefined && pending.has(msg.id)) {
      pending.get(msg.id)(msg);
      pending.delete(msg.id);
    }
  });
  let nextId = 1;
  const call = (method, params = {}) => new Promise((resolve, reject) => {
    const id = nextId++;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error('MCP timeout ' + method)); }, 15000);
    pending.set(id, msg => { clearTimeout(timer); resolve(msg); });
    mcp.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });
  const init = await call('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
  assert(init.result.serverInfo.name === 'hemiola' && init.result.capabilities.tools, 'mcp initialize');
  mcp.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
  const tl = await call('tools/list');
  const names = tl.result.tools.map((t) => t.name);
  for (const need of ['hemiola_guide', 'song_status', 'song_script', 'song_render', 'song_snapshot_save', 'song_snapshot_restore']) {
    assert(names.includes(need), 'missing MCP tool ' + need);
  }
  console.log('MCP initialize/tools/list OK', { tools: names.length });

  const mcpGuide = await call('tools/call', { name: 'hemiola_guide', arguments: { topic: 'start' } });
const mcpGuideInfo = JSON.parse(mcpGuide.result.content[0].text);
assert(!mcpGuide.result.isError && mcpGuideInfo.guide.includes('Hemiola'), 'mcp hemiola_guide');

const mcpStatus = await call('tools/call', { name: 'song_status', arguments: {} });
  const mcpSong = JSON.parse(mcpStatus.result.content[0].text);
  assert(mcpSong.tempo === 110 && mcpSong.events === 296, 'mcp song_status');

  const mcpBad = await call('tools/call', { name: 'song_script', arguments: { source: bad } });
  assert(mcpBad.result.isError === true, 'mcp error isError');
  const mcpBadInfo = JSON.parse(mcpBad.result.content[0].text);
  assert(mcpBadInfo.kind === 'ExecutionFailure' && mcpBadInfo.rolledBack === true &&
    mcpBadInfo.message.includes('boom-rollback-check'), 'mcp rollback error payload');
  const still = JSON.parse((await call('tools/call', { name: 'song_status', arguments: {} })).result.content[0].text);
  assert(still.tempo === 110 && still.rev === restored.rev, 'mcp failed script must not mutate session');

  const mcpMod = await call('tools/call', { name: 'song_script', arguments: { source: mod } });
  const mcpModInfo = JSON.parse(mcpMod.result.content[0].text);
  assert(!mcpMod.result.isError && mcpModInfo.tempo === 100, 'mcp song_script apply');

  const mcpSnap = JSON.parse((await call('tools/call', { name: 'song_snapshot_save', arguments: { label: 'mcp-test' } })).result.content[0].text);
  assert(mcpSnap.saved === true, 'mcp snapshot save');
  const mcpRestore = JSON.parse((await call('tools/call', { name: 'song_snapshot_restore', arguments: { id: 'base' } })).result.content[0].text);
  assert(mcpRestore.tempo === 110, 'mcp snapshot restore');

  const mcpWav = path.join(outDir, 'mcp.wav');
  const mcpRender = JSON.parse((await call('tools/call', { name: 'song_render', arguments: { out: mcpWav } })).result.content[0].text);
  assert(mcpRender.frames === expectedFrames && fs.existsSync(mcpWav) && mcpRender.peak > 0.05, 'mcp render');
  console.log('MCP tools/call OK', { renderPeak: mcpRender.peak, restoredTempo: mcpRestore.tempo });

  mcp.stdin.end();
  mcp.kill('SIGTERM');
  if (mcpErr.trim()) console.error('mcp stderr:', mcpErr.slice(0, 300));

  const stop = j(cli(['daemon', 'stop']));
  assert(stop.stopped === true, 'daemon stop');
  await new Promise((r) => setTimeout(r, 200));
  assert(j(cli(['daemon', 'status'])).running === false, 'daemon stopped');
  console.log('daemon stop OK');
  console.log('DAEMON + MCP PASSED');
} catch (e) {
  console.error('DAEMON/MCP FAILED:', e.message);
  try { console.error('stderr log tail:', fs.readFileSync(sock + '.log', 'utf8').split('\n').slice(-15).join('\n')); } catch {}
  try { cli(['daemon', 'stop']); } catch {}
  process.exitCode = 1;
} finally {
  if (mcp && !mcp.killed) mcp.kill('SIGTERM');
  if (j(cli(['daemon', 'status'])).running === false && !fs.existsSync(sock)) {
    fs.rmSync(outDir, { recursive: true, force: true });
  }
}
