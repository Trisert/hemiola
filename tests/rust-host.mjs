#!/usr/bin/env bun
// Verify the native Rust v2 host: project/compile/render/WASM parity, FX and
// groove events, guide/CLI, daemon sessions/snapshots/rollback, MCP stdio server.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { renderHmp2, encodeWavStereo } from '../lib/hmp2.mjs';
import { guideFor } from "../lib/guide.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const debugBin = path.join(root, 'rust/target/debug/hem');
const releaseBin = path.join(root, 'rust/target/release/hem');
const bin = process.env.HEM_BIN || (fs.existsSync(debugBin) ? debugBin : (fs.existsSync(releaseBin) ? releaseBin : ''));
if (!bin) {
  console.error('missing rust/target/{debug,release}/hem — run `cargo build` or `cargo build --release` in rust/ first');
  process.exit(1);
}
const tmpBase = process.env.TMPDIR || "/tmp/opencode";
const sock = `${tmpBase}/hem-rust-host-${process.pid}.sock`;
const tmpDir = `${tmpBase}/hem-rust-host-${process.pid}`;
const env = { ...process.env, SB_DAEMON_SOCK: sock, HEMIOLA_SAMPLES: tmpDir };
fs.rmSync(tmpDir, { recursive: true, force: true });
fs.mkdirSync(tmpDir, { recursive: true });
for (const f of [sock, sock + '.pid', sock + '.log', sock + '.lock']) { try { fs.unlinkSync(f); } catch {} }

let mcp = null;
let raceSock = '';
let raceEnv = null;

function exe(args, opts = {}) {
  const r = spawnSync(bin, args, { cwd: root, env, encoding: 'utf8', timeout: 30000, ...opts });
  return r;
}
function must(args, opts) {
  const r = exe(args, opts);
  if (r.status !== 0) throw new Error(`hem ${args.join(' ')} failed (${r.status}): ${r.stderr}${r.stdout}`);
  return r.stdout;
}
function parse(s) { return JSON.parse(s); }
function assert(cond, msg) { if (!cond) throw new Error('ASSERT: ' + msg); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function exeAsync(args, opts = {}) {
  return new Promise((resolve) => {
    const child = spawn(bin, args, { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'], ...opts });
    let stdout = '', stderr = '';
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('close', (status) => resolve({ status, stdout, stderr }));
  });
}

try {
  const v2Path = path.join(root, 'examples/v2-headless.js');
  const demoText = fs.readFileSync(v2Path, 'utf8');
  const expectedFrames = Math.round(8 * 4 * 60 / 110 * 48000);

  // 1. native v2 events: determinism, groove/humanize, FX, render and diagnostics
  const v2Events = parse(must(['events', v2Path, '--format', 'json']));
  const v2Events2 = parse(must(['events', v2Path, '--format', 'json']));
  assert(v2Events.title === 'Neon Headless' && v2Events.tempo === 110 && Math.abs(v2Events.durationSec - 8 * 4 * 60 / 110) < 1e-9, 'v2 song header');
  assert(v2Events.events.length === 296, 'expected 296 v2 events, got ' + v2Events.events.length);
  assert(JSON.stringify(v2Events) === JSON.stringify(v2Events2), 'v2 humanization must be deterministic');
  const hats = v2Events.events.filter((e) => e.track === 'hat');
  const step = (60 / 110) * 4 / 8;
  assert(hats.length > 0 && hats.some((e) => Math.abs(e.start / step - Math.round(e.start / step)) > 0.02), 'swing/humanize should shift hat timings off-grid');
  assert(new Set(hats.map((e) => e.gain.toFixed(6))).size > 5, 'humanizeGain should vary hat gains');
  const padEv = v2Events.events.find((e) => e.track === 'pad');
  assert(padEv && padEv.attack === 0.35 && padEv.decay === 0.7 && padEv.sustain === 0.5 && padEv.release === 1.2 && padEv.cutoff === 2200 && padEv.delay === 0.4 && padEv.delayFeedback === 0.3 && padEv.delayMix === 0.2, 'v2 channel FX fields missing from events');
  console.log('v2 groove swing/humanize + FX events OK', { events: v2Events.events.length, hatGains: new Set(hats.map((e) => e.gain.toFixed(6))).size });

  const blood = await WebAssembly.instantiate(fs.readFileSync(path.join(root, 'engine/engine.wasm')), {});
  const fxFile = path.join(tmpDir, 'fx.js');
  fs.writeFileSync(fxFile, `// @hemiola 2
const proj = daw.project({ title: 'FX', tempo: 120, bars: 1 })
proj.channel('dry', { synth: 'fm_lead', gainDb: -12 })
proj.channel('fx', { synth: 'fm_lead', gainDb: -12, attack: 0.1, release: 0.4, cutoff: 800, delay: 0.25, delayFeedback: 0.4, delayMix: 0.35 })
proj.pattern('p', { bars: 1 }).notes('dry', [{ beat: 0, dur: 1, note: 'c4' }]).notes('fx', [{ beat: 0, dur: 1, note: 'c4' }])
proj.clip('p', { bar: 0 })
`);
  const fxCheck = parse(must(['check', fxFile, '--strict']));
  assert(fxCheck.ok && fxCheck.format === 'v2' && fxCheck.capabilities.ignored.length === 0, 'v2 FX project strict check');
  const fxEvents = parse(must(['events', fxFile, '--format', 'json']));
  const fxEv = fxEvents.events.find((e) => e.track === 'fx');
  assert(fxEv && fxEv.attack === 0.1 && fxEv.release === 0.4 && fxEv.cutoff === 800 && fxEv.delay === 0.25 && fxEv.delayFeedback === 0.4 && fxEv.delayMix === 0.35, 'v2 FX fields missing from fx event');
  const fxPlan = path.join(tmpDir, 'fx.hmp2');
  must(['pack', fxFile, '-o', fxPlan]);
  const fxWasmWav = encodeWavStereo(await renderHmp2(blood.instance.exports, fs.readFileSync(fxPlan)));
  const fxRustWav = path.join(tmpDir, 'fx-rust.wav');
  must(['render', fxFile, '-o', fxRustWav]);
  const fbWasm = fxWasmWav, fbRust = fs.readFileSync(fxRustWav);
  assert(fbWasm.length === fbRust.length, 'fx wav lengths differ');
  let maxLsb = 0;
  for (let i = 44; i < fbWasm.length; i += 2) maxLsb = Math.max(maxLsb, Math.abs(fbWasm.readInt16LE(i) - fbRust.readInt16LE(i)));
  assert(maxLsb <= 1, 'fx native vs wasm PCM differs by ' + maxLsb + ' LSB');
  assert(fbRust.readInt16LE(fbRust.length - 2) === 0, 'fx wav should end at zero');
  console.log('v2 FX native/WASM PCM parity OK', { maxLsb });

  const outWav = path.join(tmpDir, 'demo.wav');
  const report = parse(must(['render', v2Path, '-o', outWav, '--json', path.join(tmpDir, 'song.json')]));
  assert(report.sampleRate === 48000 && report.channels === 2 && report.backend === 'blood-hmp2' && report.events === 296 && report.frames === expectedFrames && report.peak > 0.1 && fs.existsSync(outWav), 'bad render report');
  const songJson = JSON.parse(fs.readFileSync(path.join(tmpDir, 'song.json'), 'utf8'));
  assert(songJson.title === 'Neon Headless' && songJson.events.length === 296, 'render --json song');
  const wavBytes = fs.readFileSync(outWav);
  assert(wavBytes.readInt16LE(wavBytes.length - 2) === 0, 'rendered WAV should end at zero (10ms fade-out)');
  const collideFile = path.join(tmpDir, 'collide.js');
  fs.writeFileSync(collideFile, "// @hemiola 2\nconst title = 'T'\nconst title = 'U'\nconst proj = daw.project({ title, tempo: 120, bars: 1 })\n");
  const collided = exe(['events', collideFile]);
  assert(collided.status !== 0 && collided.stderr.includes('already declared') && collided.stderr.includes('Hint:'), 'collision error should explain duplicate declaration');
  const doc = parse(must(['doctor']));
  assert(doc.ok && doc.host === 'native' && doc.engine === 'blood-native' && doc.runtime === 'psychoscript-rust' && doc.demo.title === 'Neon Headless' && doc.demo.events === 296 && doc.demo.frames === expectedFrames, 'bad doctor');
  assert(doc.files && doc.files.engine && doc.files.dawLib && doc.files.dawGuest && doc.files.demo, 'doctor files');
  const silentFile = path.join(tmpDir, 'silent.js');
  fs.writeFileSync(silentFile, "// @hemiola 2\nconst proj = daw.project({ title: 'Silent', tempo: 120, bars: 1 })\nproj.channel('c', { synth: 'bell' })\n");
  const silent = exe(['render', silentFile, '-o', path.join(tmpDir, 'silent.wav')]);
  assert(silent.status !== 0 && silent.stderr.includes('rendered audio is silent'), 'silent render should fail');
  console.log('native v2 events/render/doctor/FX/CLI OK', { events: v2Events.events.length, peak: report.peak, frames: report.frames });

  // 2. guide/describe/analyze/scaffold
  const g = must(['guide', 'start']);
  assert(g.includes('Hemiola') && g.includes('hem render'), 'guide start');
  const desc = must(['describe', 'render']);
  assert(desc.includes('hem render'), 'describe render');
  for (const t of ['start', 'scripting', 'mini', 'patterns', 'cli', 'daemon', 'mcp', 'troubleshooting', 'examples']) {
    const rustGuide = must(['guide', t]);
    const referenceGuide = guideFor(t);
    assert(rustGuide.trimEnd() === referenceGuide.trimEnd(), 'guide differs from source for topic ' + t);
  }
  assert(must(["guide"]).trimEnd() === guideFor().trimEnd(), "guide overview differs from source");
  const an = parse(must(['analyze', outWav]));
  assert(an.channels === 2 && an.sampleRate === 48000 && an.frames === expectedFrames && Math.abs(an.durationSec - expectedFrames / 48000) < 0.001 && an.peak > 0.1, 'analyze');
  const scaffoldPath = path.join(tmpDir, 'scaffold.js');
  must(['scaffold', scaffoldPath]);
  assert(fs.existsSync(scaffoldPath) && fs.readFileSync(scaffoldPath, 'utf8') === demoText && demoText.includes('Neon Headless'), 'scaffold');
  console.log('guide/describe/analyze/scaffold OK');

  // 2b. v2 headless ProjectIR DSL: plan/check/events/render
  const v2Plan = parse(must(['plan', v2Path]));
  assert(v2Plan.irVersion === 1 && v2Plan.title === 'Neon Headless' && v2Plan.bars === 8 && v2Plan.channels.length === 5, 'v2 plan');
  assert(v2Plan.patterns.bass.notes === 16 && v2Plan.automation.length === 2, 'v2 plan patterns/automation');
  const v2Check = parse(must(['check', v2Path]));
  assert(v2Check.ok === true && v2Check.format === 'v2' && v2Check.totals.clips === 5, 'v2 check');
  assert(v2Events.title === 'Neon Headless' && v2Events.events.length === 296, 'v2 events count ' + v2Events.events.length);
  assert(v2Events.events.some((e) => e.track === 'pad' && e.cutoff === 2200 && e.attack === 0.35), 'v2 channel params in events');
  const v2Wav = path.join(tmpDir, 'v2.wav');
  const v2Rep = parse(must(['render', v2Path, '-o', v2Wav]));
  assert(v2Rep.channels === 2 && v2Rep.backend === "blood-hmp2" && v2Rep.events === 296 && v2Rep.frames === expectedFrames && v2Rep.peak > 0.1, 'v2 render ' + JSON.stringify(v2Rep));
  assert(fs.readFileSync(v2Wav).readInt16LE(fs.statSync(v2Wav).size - 2) === 0, 'v2 render ends at zero');
  const planPath = path.join(tmpDir, 'v2.hmp2');
  must(['pack', v2Path, '-o', planPath]);
  const packed = fs.readFileSync(planPath);
  const wasmWav = encodeWavStereo(await renderHmp2(blood.instance.exports, packed));
  const nativeWav = fs.readFileSync(v2Wav);
  assert(nativeWav.length === wasmWav.length, 'v2 WAV size mismatch');
  let maxDelta = 0;
  for (let i=44; i<nativeWav.length; i+=2) {
    maxDelta = Math.max(maxDelta, Math.abs(wasmWav.readInt16LE(i)-nativeWav.readInt16LE(i)));
  }
  assert(maxDelta <= 1, 'v2 native/WASM PCM mismatch: '+maxDelta+' LSB');
  console.log('v2 native/WASM max PCM delta', maxDelta);
  const v2BadFile = path.join(tmpDir, 'v2-bad.js');
  fs.writeFileSync(v2BadFile, "// @hemiola 2\nconst proj = daw.project({ title: 'Bad', tempo: 120, bars: 1 })\nproj.channel('a', { bus: 'nope' })\n");
  const v2Bad = exe(['check', v2BadFile]);
  assert(v2Bad.status === 1, 'v2 invalid check exit 1');
  const v2BadJson = parse(v2Bad.stdout);
  assert(v2BadJson.ok === false && v2BadJson.errors[0].message.includes('channels[0].bus') && v2BadJson.errors[0].message.includes('inesistente'), 'v2 check error payload');
  const v2Syntax = path.join(tmpDir, 'v2-syntax.js');
  fs.writeFileSync(v2Syntax, "// @hemiola 2\nconst proj = daw.project({ title: 'T', tempo: 120, bars: 1 })\nthis is broken\n");
  const v2Syn = exe(['check', v2Syntax]);
  assert(v2Syn.status === 1 && parse(v2Syn.stdout).errors[0].location.line === 3, 'v2 syntax location');
  console.log('v2 ProjectIR DSL plan/check/render OK', { events: v2Events.events.length, peak: v2Rep.peak });

  // 3. daemon + sessions + snapshots + rollback + cached render
  const st0 = parse(must(['session', 'status']));
  assert(st0.title === 'Neon Headless' && st0.events === 296 && st0.tempo === 110 && st0.rev === 1, 'initial rust session');
  const expectHash = crypto.createHash('sha256').update(demoText).digest('hex').slice(0, 12);
  assert(st0.sourceHash === expectHash, 'rust sourceHash should match sha256[:12]');
  const snap = parse(must(['session', 'snapshot', 'save', '--label', 'base']));
  assert(snap.saved && snap.snapshot.id === 's1', 'snapshot save');
  const modSrc = demoText.replace('tempo: 110', 'tempo: 100');
  const applied = parse(must(['session', 'script', '-'], { input: modSrc }));
  assert(applied.ok === true && applied.tempo === 100 && applied.rev === 2, 'script apply');
  const bad = `// @hemiola 2
const proj = daw.project({ title: 'bad', tempo: 120, bars: 1 })
proj.channel('kick', { synth: 'kick' })
proj.pattern('beat', { bars: 1 }).steps('kick', 'x...x...x...x...')
throw new Error('boom-rs-check')
`;
  const rBad = exe(['session', 'script', '-'], { input: bad });
  assert(rBad.status === 1, 'bad script exit 1');
  const badJson = parse(rBad.stdout);
  assert(badJson.ok === false && badJson.error.rolledBack === true && badJson.error.message.includes('boom-rs-check'), 'rollback error payload');
  assert(badJson.error.kind === 'ExecutionFailure' && badJson.error.location && badJson.error.location.line === 5, 'runtime error user location');
  assert(badJson.error.message.includes('song.js:5:') && !badJson.error.message.includes('<program>'), 'runtime error message mapping');
  const synSrc = `// @hemiola 2
const proj = daw.project({ title: 'bad', tempo: 120, bars: 1 })
proj.channel('kick', { synth: 'kick' })
proj.pattern('beat', { bars: 1 }).steps('kick', 'x...x...x...x...')
this is not valid
`;
  const rSyn = exe(['session', 'script', '-'], { input: synSrc });
  assert(rSyn.status === 1, 'syntax error exit 1');
  const synJson = parse(rSyn.stdout);
  assert(synJson.error.kind === 'ParseError' && synJson.error.location && synJson.error.location.line === 5 && typeof synJson.error.location.column === 'number', 'syntax error contract');
  const afterBad = parse(must(['session', 'status']));
  assert(afterBad.tempo === 100 && afterBad.rev === 2, 'failed script mutated session');
  const restored = parse(must(['session', 'snapshot', 'restore', 'base']));
  assert(restored.restored === 's1' && restored.tempo === 110, 'snapshot restore');
  const sessWav = path.join(tmpDir, 'session.wav');
  const rep1 = parse(must(['session', 'render', sessWav]));
  assert(rep1.frames === expectedFrames && rep1.cached === false && fs.existsSync(sessWav), 'session render');
  const rep2 = parse(must(['session', 'render', sessWav]));
  assert(rep2.cached === true, 'session render cache');
  const list = parse(must(['session', 'list']));
  assert(list.sessions.some((s) => s.name === 'default' && s.events === 296), 'session list');
  console.log('daemon sessions/snapshots/rollback/render OK', { peak: rep1.peak, cached: rep2.cached });

  // 4. MCP stdio server (Rust)
  mcp = spawn(bin, ['mcp'], { cwd: root, env, stdio: ['pipe', 'pipe', 'pipe'] });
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
  assert(names.length === 21 && names.includes("song_patch") && names.includes("song_inspect") && names.includes("soundfont_list") && names.includes('engine_update') && names.includes('engine_update_check'), 'mcp tools/list');
  const denied = await call('tools/call', {name:'engine_update',arguments:{action:'apply'}});
  assert(denied.result.isError && denied.result.content[0].text.includes('confirm:true'), 'update requires confirmation');
  const mcpGuide = await call('tools/call', { name: 'hemiola_guide', arguments: { topic: 'start' } });
  assert(!mcpGuide.result.isError && JSON.parse(mcpGuide.result.content[0].text).guide.includes('Hemiola'), 'mcp guide');
  const mcpStatus = JSON.parse((await call('tools/call', { name: 'song_status', arguments: {} })).result.content[0].text);
  assert(mcpStatus.tempo === 110 && mcpStatus.events === 296, 'mcp song_status');
  const mcpBad = await call('tools/call', { name: 'song_script', arguments: { source: bad } });
  assert(mcpBad.result.isError === true, 'mcp bad isError');
  const mcpBadInfo = JSON.parse(mcpBad.result.content[0].text);
  assert(mcpBadInfo.kind === 'ExecutionFailure' && mcpBadInfo.rolledBack === true && String(mcpBadInfo.message).includes('boom-rs-check'), 'mcp bad payload');
  const mcpMod = JSON.parse((await call('tools/call', { name: 'song_script', arguments: { source: modSrc } })).result.content[0].text);
  assert(mcpMod.tempo === 100, 'mcp song_script apply');
  const mcpSnap = JSON.parse((await call('tools/call', { name: 'song_snapshot_save', arguments: { label: 'mcp' } })).result.content[0].text);
  assert(mcpSnap.saved === true, 'mcp snapshot save');
  const mcpRestore = JSON.parse((await call('tools/call', { name: 'song_snapshot_restore', arguments: { id: 'base' } })).result.content[0].text);
  assert(mcpRestore.tempo === 110, 'mcp snapshot restore');
  const mcpWav = path.join(tmpDir, 'mcp.wav');
  const invoke = async (name, args = {}) => JSON.parse((await call('tools/call', {name, arguments: args})).result.content[0].text);
  assert((await invoke('engine_info')).compatible, 'daemon engine handshake');
  assert((await invoke('instrument_list')).count === 119, 'catalog');
  assert((await invoke('instrument_describe',{name:'va_pad'})).baseId === 7, 'VA alias');
  const project = fs.readFileSync(v2Path, 'utf8')
    .replace('daw.project({', `daw.project({ instruments: [{name:'probe',base:'frosted_glass_chime',params:{attack:0.03}}],`)
    .replace("'fm_lead'", "'probe'");
  const validated = await invoke('song_validate', {source:project, strict:true});
  assert(validated.ok && validated.format === 'v2', JSON.stringify(validated));
  const invalid = await invoke('song_validate', {source:project.replace('attack:0.03','attack:6')});
  assert(invalid.error?.includes('attack'), 'reject invalid instrument');
  const mcpRender = JSON.parse((await call('tools/call', { name: 'song_render', arguments: { out: mcpWav } })).result.content[0].text);
  assert((await invoke('song_analyze',{path:mcpWav})).frames === expectedFrames, 'MCP analysis');
  assert(mcpRender.frames === expectedFrames && fs.existsSync(mcpWav), 'mcp song_render');
  const name = 'incremental';
  const sample = path.join(tmpDir, 'hit.wav');
  const wave = Buffer.alloc(44+9600);
  wave.write('RIFF'); wave.writeUInt32LE(wave.length-8,4); wave.write('WAVEfmt ',8);
  wave.writeUInt32LE(16,16); wave.writeUInt16LE(1,20); wave.writeUInt16LE(1,22);
  wave.writeUInt32LE(48000,24); wave.writeUInt32LE(96000,28); wave.writeUInt16LE(2,32);
  wave.writeUInt16LE(16,34); wave.write('data',36); wave.writeUInt32LE(9600,40);
  for(let i=0;i<4800;i++) wave.writeInt16LE(Math.round(6000*Math.sin(i/15)),44+i*2);
  fs.writeFileSync(sample,wave);
  const src27 = `// @hemiola 2
const p=daw.project({title:'Incremental',tempo:120,bars:1})
p.channel('hit',{sampler:{zones:[{file:'hit.wav',root:60}]}})
p.channel('harp',{preset:'concert_harp',gainDb:-4})
p.pattern('a',{bars:1}).notes('hit',[{beat:0,dur:1,note:60}]).notes('harp',[{beat:2,dur:1,note:64}])
p.clip('a',{bar:0})`;
  const first27 = await invoke('song_script',{name,source:src27});
  assert(first27.sampleCache?.built===2,JSON.stringify(first27));
  const inspect = args=>invoke('song_inspect',{name,...args});
  const rev = first27.rev;
  assert((await inspect({view:'channels',channel:'harp'})).items[0].id==='harp','channel lookup');
  assert((await inspect({view:'events',bar:0,limit:1})).next===1,'pagination');
  assert((await inspect({view:'source',find:'gainDb',limit:1})).items[0].line===4,'source line');
  const patch = (rev,find,replace)=>invoke('song_patch',{name,rev,edits:[{find,replace}]});
  for (const [v,a,b] of [[rev-1,'note:60','note:62'],[rev,'note:','pitch:'],[rev,'note:60','note:('],[rev,'gainDb','notAParam']]) {
    const failed = await patch(v,a,b);
    assert(!failed.applied && (await inspect({})).rev===rev,'failed patch rollback');
  }
  const change = await patch(rev,'note:60','note:62');
  assert(change.applied && change.sampleCache.reused===1 && change.sampleCache.built===1,JSON.stringify(change));
  const mix = await patch(change.rev,'gainDb:-4','gainDb:-6');
  assert(mix.applied && mix.sampleCache.reused===2,JSON.stringify(mix));
  const bounce = ()=>invoke('song_render',{name,out:path.join(tmpDir,'inc.wav')});
  assert((await bounce()).sampleCache.reused===2,'warm render');
  assert((await bounce()).cached,'identical sampled mix');
  const master = await patch(mix.rev,'tempo:120','master:{gainDb:-5},tempo:120');
  assert(master.applied && (await bounce()).premasterReused,'reuse pre-master after gain edit');
  const coldSource = path.join(tmpDir,'remaster.js');
  fs.writeFileSync(coldSource,(await invoke('song_source',{name})).source);
  const coldOut = path.join(tmpDir,'remaster.wav');
  must(['render',coldSource,'-o',coldOut]);
  const before = fs.readFileSync(path.join(tmpDir,'inc.wav'));
  assert(before.equals(fs.readFileSync(coldOut)),'incremental mastering must equal cold WAV');
  wave.fill(0,44); fs.writeFileSync(sample,wave);
  const changed = await bounce();
  assert(!changed.cached && !changed.premasterReused && changed.sampleCache.reused===1 && changed.sampleCache.built===1,'same-size WAV invalidation');
  assert(!before.equals(fs.readFileSync(path.join(tmpDir,'inc.wav'))),'stale audio');
  fs.unlinkSync(sample);
  assert(!(await bounce()).frames,'deleted sample must fail');
  mcp.stdin.end();
  mcp.kill('SIGTERM');
  if (mcpErr.trim()) console.error('mcp stderr:', mcpErr.slice(0, 300));
  console.log('MCP tools OK', { tools: names.length, renderFrames: mcpRender.frames });

  const stopOut = parse(must(['daemon', 'stop']));
  assert(stopOut.stopped === true, 'daemon stop shape');
  assert(parse(must(['daemon', 'status'])).running === false, 'daemon stopped');
  assert(parse(must(['daemon', 'stop'])).wasRunning === false, 'daemon stop when idle shape');
  const startOut = parse(must(['daemon', 'start']));
  assert(startOut.started === true && startOut.sock && Number.isInteger(startOut.pid), 'daemon start shape');
  must(['daemon', 'stop']);
  console.log('daemon start/stop shapes OK');

  // concurrent first calls on a fresh socket must start exactly one daemon
  raceSock = `${tmpBase}/hem-race-${process.pid}.sock`;
  for (const f of [raceSock, raceSock + '.pid', raceSock + '.log', raceSock + '.lock']) { try { fs.unlinkSync(f); } catch {} }
  raceEnv = { ...env, SB_DAEMON_SOCK: raceSock };
  const results = await Promise.all(Array.from({ length: 6 }, () => exeAsync(['session', 'status'], { env: raceEnv })));
  assert(results.every((r) => r.status === 0), 'parallel status calls failed: ' + results.map((r) => r.stderr).join(' | ').slice(0, 300));
  const psOut = spawnSync('ps', ['-eo', 'args'], { encoding: 'utf8' }).stdout;
  const countDaemons = (sockPath) => psOut.split('\n').filter((l) => l.includes('daemon serve --sock') && l.includes(sockPath)).length;
  assert(countDaemons(raceSock) === 1, 'expected exactly 1 daemon after parallel autostart, got ' + countDaemons(raceSock));
  spawnSync(bin, ['daemon', 'stop'], { cwd: root, env: raceEnv, encoding: 'utf8', timeout: 15000 });
  await sleep(300);
  const psAfter = spawnSync('ps', ['-eo', 'args'], { encoding: 'utf8' }).stdout;
  assert(psAfter.split('\n').filter((l) => l.includes('daemon serve --sock') && l.includes(raceSock)).length === 0, 'orphan daemons after stop');
  for (const f of [raceSock, raceSock + '.pid', raceSock + '.log', raceSock + '.lock']) { try { fs.unlinkSync(f); } catch {} }
  console.log('daemon autostart race OK');

  console.log('RUST HOST PASSED');
} catch (e) {
  console.error('RUST HOST FAILED:', e.message);
  try { if (mcp && !mcp.killed) mcp.kill('SIGTERM'); } catch {}
  try { exe(['daemon', 'stop']); } catch {}
  if (raceEnv) {
    try { spawnSync(bin, ['daemon', 'stop'], { cwd: root, env: raceEnv, encoding: 'utf8', timeout: 15000 }); } catch {}
  }
  process.exitCode = 1;
} finally {
  try { if (mcp && !mcp.killed) mcp.kill('SIGTERM'); } catch {}
  for (const f of [sock, sock + '.pid', sock + '.lock', raceSock ? raceSock : '', raceSock ? raceSock + '.pid' : '', raceSock ? raceSock + '.lock' : '']) {
    if (!f) continue;
    try { fs.unlinkSync(f); } catch {}
  }
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
}
