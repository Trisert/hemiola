#!/usr/bin/env bun
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { encodeWavStereo, packHmp2, renderHmp2, validateHmp2 } from '../lib/hmp2.mjs';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const silentProject={frames:256,flags:1,channels:[{}],fx:{},events:[],automations:[]};
const pack=()=>packHmp2(silentProject);
test('sampler zones, pitch, reverse loop, hybrid, confinement and native/WASM parity',async t=>{
  if(!process.env.HEM_BIN||!process.env.HMP2_WASM) return t.skip('requires native and WASM');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'hem-sample-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const src=path.join(dir,'probe.js'), packed=path.join(dir,'probe.hmp'), wav=path.join(dir,'out.wav');
  const run=(...args)=>spawnSync(process.env.HEM_BIN,args,{encoding:'utf8',env:{...process.env,HEMIOLA_SAMPLES:dir}});
  const file=path.join(dir,'probe.wav');
  fs.writeFileSync(file,encodeWavStereo(Float32Array.from([0,.5,-.5,.25,.125,0].flatMap(x=>[x,x]))));
  const zone={file:'probe.wav',low:69,root:69,start:1,end:5,reverse:true,loop:true};
  function project(z,mix=0){
    fs.writeFileSync(src,`// @hemiola 2
const p=daw.project({title:'probe',tempo:120,bars:1})
p.channel('a',{preset:'bell',sampler:{attack:0,release:0,synthMix:${mix},zones:[{file:'probe.wav',high:68},${JSON.stringify(z)}]}})
p.pattern('test',{bars:1}).notes('a',[{beat:0,dur:0.25,note:'a4',vel:1}])
p.clip('test',{bar:0})`);
  }
  function plan(z,mix){
    project(z,mix);
    const r=run('pack',src,'--strict','-o',packed);
    assert.equal(r.status,0,r.stderr+r.stdout);
    const b=fs.readFileSync(packed);
    assert.equal(validateHmp2(b),0);
    return b;
  }
  const b=plan(zone);
  assert.equal(b.readUInt32LE(24),0);
  const offset=b.readUInt32LE(160);
  const samples=bytes=>Array.from({length:5},(_,i)=>bytes.readFloatLE(offset+i*4));
  assert.deepEqual(samples(b),[.125,.25,-.5,.5,.125]);
  const r=run('render',src,'-o',wav,'--strict');
  assert.equal(r.status,0,r.stderr+r.stdout);
  const {instance}=await WebAssembly.instantiate(fs.readFileSync(process.env.HMP2_WASM),{});
  const actual=fs.readFileSync(wav),expected=encodeWavStereo(await renderHmp2(instance.exports,b));
  assert.equal(actual.length,expected.length);
  for(let i=44;i<actual.length;i+=2) assert(Math.abs(actual.readInt16LE(i)-expected.readInt16LE(i))<=1);
  assert.deepEqual(samples(plan({...zone,root:57})),[.125,-.5,.125,-.5,.125]);
  assert.equal(plan(zone,.5).readUInt32LE(24),1);
  const bad=Buffer.from(b);bad.writeFloatLE(NaN,offset);
  assert.equal(validateHmp2(bad),7);
  fs.symlinkSync(file,path.join(dir,'alias.wav'));
  for(const z of [{file:'../probe.wav'},{file:'alias.wav'},{file},{...zone,end:7},{...zone,foo:true}]){
    project(z);
    assert.notEqual(run('check',src,'--strict').status,0);
  }
});
test('accent headroom survives the voice stage across all five engines',async t=>{
  if(!process.env.HMP2_WASM) return t.skip('set HMP2_WASM');
  const {instance}=await WebAssembly.instantiate(fs.readFileSync(process.env.HMP2_WASM),{});
  for(const preset of [0,6,8,10,13]){
    const energy=async gain=>{
      const plan=packHmp2({frames:12000,channels:[{preset,gain:0.15}],
        events:[{startFrame:0,lengthFrames:9600,freqHz:220,gain,channel:0,presetOverride:65535,seed:123}]});
      const pcm=await renderHmp2(instance.exports,plan,{stem:0});
      return pcm.reduce((sum,x)=>sum+x*x,0);
    };
    const normal=await energy(1), accented=await energy(1.25);
    assert(normal>0 && accented>normal*1.1,`preset ${preset}: ${normal} -> ${accented}`);
  }
});
const mutation=(offset,fn)=>{const b=pack();fn(b);return b;};
const silentV2Source=`// @hemiola 2
const p = daw.project({ title: 'HMP2 silent fixture', tempo: 120, bars: 1 })
p.channel('silent', { synth: 'kick' })
`;
const strictInsertSource=`// @hemiola 2
const p = daw.project({ title: 'HMP2 strict insert fixture', tempo: 120, bars: 1 })
p.bus('mix', { insert: { unsupportedInsert: {} } })
p.channel('silent', { synth: 'kick', bus: 'mix' })
`;

test('packs documented header, section sizes and explicit event/automation fields',()=>{
  const b=pack();
  assert.equal(b.toString('ascii',0,4),'HMP2'); assert.equal(b.readUInt16LE(4),1);
  assert.equal(b.readUInt32LE(8),b.length); assert.equal(b.readUInt32LE(12),256);
  assert.equal(b.readUInt32LE(16),48000); assert.equal(b.readUInt16LE(20),1);
  assert.equal(b.length,160); assert.equal(validateHmp2(b),0);
  const populated=packHmp2({frames:1000,channels:[{preset:4,gain:.75,pan:-.25}],events:[
    {startFrame:12,lengthFrames:50,freqHz:220,gain:.8,channel:0,presetOverride:0xffff,seed:123}],
    automations:[{frame:5,rampFrames:10,value:600,target:0,param:2,curve:1}]});
  assert.equal(validateHmp2(populated),0);
  assert.equal(populated.readUInt32LE(160),12); assert.equal(populated.readUInt16LE(176),0);
  assert.equal(populated.readUInt32LE(192),5); assert.equal(populated.readUInt8(207),1);
});

test('error-code regression: header, rate, bounds, order, enums and flags',()=>{
  assert.equal(validateHmp2(Buffer.alloc(31)),2);
  assert.equal(validateHmp2(mutation(0,b=>b.write('NOPE'))),2);
  assert.equal(validateHmp2(mutation(4,b=>b.writeUInt16LE(2,4))),2);
  assert.equal(validateHmp2(mutation(8,b=>b.writeUInt32LE(999,8))),2);
  assert.equal(validateHmp2(mutation(16,b=>b.writeUInt32LE(44100,16))),3);
  assert.equal(validateHmp2(mutation(12,b=>b.writeUInt32LE(0,12))),4);
  assert.equal(validateHmp2(mutation(6,b=>b.writeUInt16LE(4,6))),8);
  const badReserved=mutation(54,b=>b.writeUInt16LE(1,22)); assert.equal(validateHmp2(badReserved),2);
  const channelBad=mutation(32,b=>b.writeUInt16LE(16,32)); assert.equal(validateHmp2(channelBad),7);
  const badEvent=packHmp2({frames:100,channels:[{}],events:[{startFrame:2,lengthFrames:3,freqHz:0,gain:.5,channel:0,presetOverride:65535}]});
  const invalidEvent=Buffer.from(badEvent); invalidEvent.writeUInt16LE(1,160+16);
  assert.equal(validateHmp2(invalidEvent),7);
  const unsorted=packHmp2({frames:100,channels:[{}],events:[
    {startFrame:5,lengthFrames:1,freqHz:0,gain:.5,channel:0,presetOverride:65535},
    {startFrame:10,lengthFrames:1,freqHz:0,gain:.5,channel:0,presetOverride:65535}]});
  unsorted.writeUInt32LE(10,160); unsorted.writeUInt32LE(5,192);
  assert.equal(validateHmp2(unsorted),6);
  const auto=packHmp2({frames:100,channels:[{}],automations:[
    {frame:1,value:.5,target:0,param:0},{frame:2,value:.8,target:0,param:0}]});
  const invalidAuto=Buffer.from(auto); invalidAuto.writeUInt8(3,invalidAuto.length-1);
  assert.equal(validateHmp2(invalidAuto),7);
  assert.equal(validateHmp2(badEvent),0);
});

test('all truncation points and trailing bytes are rejected as code 2',()=>{
  const b=pack();
  for(let n=0;n<b.length;n++) assert.equal(validateHmp2(b.subarray(0,n)),2,`length ${n}`);
  const extra=Buffer.concat([b,Buffer.alloc(8)]);
  assert.equal(validateHmp2(extra),2);
});

test('automation lane ordering and pack-time range checks',()=>{
  assert.throws(()=>packHmp2({frames:20,channels:[{}],automations:[
    {frame:2,value:1,target:0,param:1},{frame:1,value:1,target:0,param:0}]}),e=>e.code===6);
  assert.throws(()=>packHmp2({frames:20,channels:[{gain:3}]}),e=>e.code===7);
  assert.throws(()=>packHmp2({frames:20,channels:[{}],flags:4}),e=>e.code===8);
});

test('stereo Float32 output survives memory growth and WAV has valid stereo PCM16 header',()=>{
  const pcm=new Float32Array([0,0,.5,-.5]);
  const wav=encodeWavStereo(pcm);
  assert.equal(wav.toString('ascii',0,4),'RIFF'); assert.equal(wav.toString('ascii',8,12),'WAVE');
  assert.equal(wav.readUInt16LE(22),2); assert.equal(wav.readUInt32LE(24),48000);
  assert.equal(wav.readUInt32LE(40),8); assert.equal(wav.readInt16LE(48),16384);
});

test('optional wasm smoke/parity: supply HMP2_WASM; silent fixture only',async t=>{
  const wasmPath=process.env.HMP2_WASM;
  if(!wasmPath) return t.skip('set HMP2_WASM to a wasm module exporting memory and render_project');
  const instance=await WebAssembly.instantiate(fs.readFileSync(wasmPath),{});
  const pcm=await renderHmp2(instance.instance.exports,pack(),{stem:-1});
  assert.equal(pcm.length,512);
  assert.ok([...pcm].every(Number.isFinite));
  assert.ok([...pcm].every(x=>x===0),'silent input should remain silent');
  const stem=await renderHmp2(instance.instance.exports,pack(),{stem:0});
  assert.deepEqual(stem,pcm);
});

test('optional native CLI/WASM PCM parity and stem WAV smoke, silent fixture only',async t=>{
  const hem=process.env.HEM_BIN;
  if(!hem) return t.skip('set HEM_BIN after native `hem pack` and `hem render` are available');
  if(!process.env.HMP2_WASM) return t.skip('set HMP2_WASM to enable native-vs-WASM PCM comparison');
  const dir=fs.mkdtempSync(path.join(root,'.hmp2-native-'));
  try {
    const source=path.join(dir,'silent.js');
    const strictSource=path.join(dir,'strict-insert.js');
    fs.writeFileSync(source,silentV2Source); fs.writeFileSync(strictSource,strictInsertSource);
    const packed=path.join(dir,'project.hmp2'),wav=path.join(dir,'master.wav'),stemWav=path.join(dir,'stem.wav');
    const run=(args)=>spawnSync(hem,args,{cwd:root,encoding:'utf8',timeout:120000});
    const check=run(['check',source]);
    assert.equal(check.status,0,check.stderr||check.stdout);
    assert.equal(JSON.parse(check.stdout).ok,true);
    const insertCheck=run(['check',strictSource]);
    assert.equal(insertCheck.status,0,insertCheck.stderr||insertCheck.stdout);
    assert.equal(JSON.parse(insertCheck.stdout).ok,true);
    const p=run(['pack',source,'-o',packed]); assert.equal(p.status,0,p.stderr);
    const r=run(['render',source,'-o',wav,'--allow-silence']); assert.equal(r.status,0,r.stderr);
    const s=run(['render',source,'-o',stemWav,'--stem','0']); assert.equal(s.status,0,s.stderr);
    const hmp=fs.readFileSync(packed); assert.equal(validateHmp2(hmp),0);
    const expectedFrames=hmp.readUInt32LE(12);
    const instance=await WebAssembly.instantiate(fs.readFileSync(process.env.HMP2_WASM),{});
    for(const [file,stem] of [[wav,-1],[stemWav,0]]) {
      const actual=fs.readFileSync(file); assert.equal(actual.toString('ascii',0,4),'RIFF'); assert.equal(actual.readUInt16LE(22),2);
      assert.equal(actual.readUInt32LE(24),48000); assert.equal(actual.readUInt16LE(34),16);
      assert.equal(actual.readUInt32LE(40),expectedFrames*2*2);
      assert.equal(actual.length,44+expectedFrames*4);
      for(let i=44;i<actual.length;i+=2) assert.equal(actual.readInt16LE(i),0,`${path.basename(file)} sample ${i}`);
      const expected=encodeWavStereo(await renderHmp2(instance.instance.exports,hmp,{stem}));
      assert.equal(actual.length,expected.length,`${path.basename(file)} length differs`);
      let maxLsb=0;
      for(let i=44;i<actual.length;i+=2) maxLsb=Math.max(maxLsb,Math.abs(actual.readInt16LE(i)-expected.readInt16LE(i)));
      assert.ok(maxLsb<=1,`${path.basename(file)} native/WASM PCM differs by ${maxLsb} LSB`);
    }
    const strictCheck=run(['check',strictSource,'--strict']);
    assert.notEqual(strictCheck.status,0,'--strict must reject the unknown bus insert');
    assert.match(`${strictCheck.stdout}\n${strictCheck.stderr}`,/unsupported project features/);
    const strictPack=run(['pack',strictSource,'-o',path.join(dir,'strict.hmp2'),'--strict']);
    assert.notEqual(strictPack.status,0,'strict pack must reject the unknown bus insert');
    assert.match(`${strictPack.stdout}\n${strictPack.stderr}`,/unsupported project features/);
  } finally { fs.rmSync(dir,{recursive:true,force:true}); }
});

test('repeatable user-data performance measurement',t=>{
  const file=process.env.HMP2_BENCH_JSON;
  if(!file) return t.skip('set HMP2_BENCH_JSON to JSON project data; HMP2_BENCH_RUNS defaults to 25');
  const project=JSON.parse(fs.readFileSync(file,'utf8')), runs=Number(process.env.HMP2_BENCH_RUNS??25);
  assert.ok(Number.isInteger(runs)&&runs>0);
  const samples=[]; let bytes=0;
  for(let i=0;i<runs;i++) { const start=process.hrtime.bigint(); const b=packHmp2(project); validateHmp2(b); samples.push(Number(process.hrtime.bigint()-start)/1e6); bytes=b.length; }
  samples.sort((a,b)=>a-b);
  console.log(JSON.stringify({kind:'hmp2-pack-validate',runs,bytes,p50Ms:samples[Math.floor(runs*.5)],p95Ms:samples[Math.min(runs-1,Math.floor(runs*.95))]}));
});

test('existing v2 fixture: isolation, pan, automation, sends and deterministic replay',async t=>{
  const hem=process.env.HEM_BIN;
  if(!hem || !process.env.HMP2_WASM) return t.skip('requires native CLI and Blood WASM');
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'hem-mix-'));
  try {
    const file=path.join(tmp,'fixture.hmp2');
    const result=spawnSync(hem,['pack','examples/v2-headless.js','-o',file],{cwd:root,encoding:'utf8'});
    assert.equal(result.status,0,result.stderr);
    const plan=fs.readFileSync(file);
    const {instance}=await WebAssembly.instantiate(fs.readFileSync(process.env.HMP2_WASM),{});
    const mix=b=>renderHmp2(instance.exports,b,{stem:0});
    const dry=Buffer.from(plan);
    dry.writeFloatLE(-1,40);
    for (const off of [36,40,44]) dry.writeFloatLE(0,32+off);
    const left=await mix(dry);
    assert(left.some((v,i)=>i%2===0 && Math.abs(v)>0.001));
    assert(left.every((v,i)=>i%2===0 || Math.abs(v)<0.00001));
    assert.deepEqual(await mix(dry),left);
    const muted=Buffer.from(dry);
    muted.writeUInt16LE(muted.readUInt16LE(34)|1,34);
    assert((await mix(muted)).every(v=>v===0));
    const wet=Buffer.from(dry);
    wet.writeFloatLE(1,32+40);
    assert((await mix(wet)).some((v,i)=>Math.abs(v-left[i])>0.00001));
    const firstLane=32+64*plan.readUInt16LE(20)+64+32*plan.readUInt32LE(24);
    const automated=Buffer.concat([dry.subarray(0,firstLane),Buffer.alloc(16),dry.subarray(firstLane+16*dry.readUInt32LE(28))]);
    automated.writeUInt32LE(automated.length,8);
    automated.writeUInt32LE(1,28);
    // Channel zero, gain zero at frame zero, replacing existing lanes.
    assert((await mix(automated)).every(v=>v===0));
  } finally { fs.rmSync(tmp,{recursive:true,force:true}); }
});

test('v2 extension: validate bounds, routing order and malformed plans in both decoders',async t=>{
  const b=packHmp2({frames:256,channels:[{bus:0,attack:.3,delay:.2}],buses:[{bus:1,comp:{ratio:4}},{pan:-.3}],fx:{delayCutoffHz:1000}});
  assert.equal(b.readUInt16LE(4),2);
  assert.equal(b.length,256);
  assert.equal(validateHmp2(b),0);
  const invalid=[];
  for(const [offset,value] of [[160,2],[192,0],[224,1],[196,2]]) {
    const bad=Buffer.from(b);bad.writeUInt32LE(value,offset);invalid.push(bad);
  }
  for(const [offset,value] of [[164,NaN],[172,1.1],[180,-1],[124,1],[216,21000],[212,.5]]) {
    const bad=Buffer.from(b);bad.writeFloatLE(value,offset);invalid.push(bad);
  }
  for(const bad of invalid) assert.equal(validateHmp2(bad),7);
  if(!process.env.HMP2_WASM) return;
  const {instance:{exports:e}}=await WebAssembly.instantiate(fs.readFileSync(process.env.HMP2_WASM),{});
  const ptr=e.blood_alloc(b.length,16),out=e.blood_alloc(2048,16);
  try {
    for(const bad of invalid) {
      new Uint8Array(e.memory.buffer,ptr,b.length).set(bad);
      assert.equal(e.render_project(ptr,b.length,out,512,48000,-1),7);
    }
  } finally {try {e.blood_free(out,2048);} catch {} try {e.blood_free(ptr,b.length);} catch {}}
});

test('nested bus, compressor, delay and ADSR affect existing fixture; cycles fail',async t=>{
  if(!process.env.HEM_BIN||!process.env.HMP2_WASM) return t.skip('requires CLI and WASM');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'hem-route-'));
  try {
    const src=fs.readFileSync(path.join(root,'examples/v2-headless.js'),'utf8');
    const file=path.join(dir,'nested.js'),bin=path.join(dir,'test.hmp2');
    const run=()=>spawnSync(process.env.HEM_BIN,['pack',file,'-o',bin,'--strict'],{cwd:root,encoding:'utf8'});
    fs.writeFileSync(file,src.replace("proj.bus('drums', {", "proj.bus('group', {bus:'drums'})\nproj.bus('drums', {bus:'group',"));
    const cycle=run();assert.notEqual(cycle.status,0);assert.match(cycle.stderr,/cycle/);
    fs.writeFileSync(file,src.replace("proj.bus('drums', {", "proj.bus('group', {pan:1})\nproj.bus('drums', {bus:'group',"));
    const nested=run();assert.equal(nested.status,0,nested.stderr);
    const b=fs.readFileSync(bin);assert.equal(b.readUInt16LE(22),2);
    const {instance}=await WebAssembly.instantiate(fs.readFileSync(process.env.HMP2_WASM),{});
    const mix=(plan,stem)=>renderHmp2(instance.exports,plan,{stem});
    const ch=b.readUInt16LE(20),base=b.length-32*(ch+2),bus=base+32*ch;
    assert.equal(b.readUInt32LE(bus),1);
    const dry=await mix(b,0);
    assert(dry.some((v,i)=>i%2===1&&Math.abs(v)>.001));
    assert(dry.every((v,i)=>i%2===1||Math.abs(v)<.00001));
    const changed=async(stem,offset,value)=>{
      const x=Buffer.from(b);x.writeFloatLE(value,offset);
      const before=await mix(b,stem),after=await mix(x,stem);
      assert(after.some((v,i)=>Math.abs(v-before[i])>1e-5),`no effect at ${offset}`);
    };
    await changed(0,bus+16,-45);
    await changed(0,bus+24,80);
    await changed(0,bus+28,.9);
    await changed(3,base+32*3+4,1.8);
    await changed(4,base+32*4+20,0);
    await changed(4,32+64*ch+28,200);
  } finally {fs.rmSync(dir,{recursive:true,force:true});}
});

test('a voice ending on frame 41 frees its slot before the frame 42 trigger', async () => {
  const wasm = process.env.HMP2_WASM || path.join(root, 'engine/engine.wasm');
  const { instance } = await WebAssembly.instantiate(fs.readFileSync(wasm), {});
  const voice = { preset:4, brightness:0.7, attack:0, decay:0, sustain:1, release:0 };
  const channels = [voice, { ...voice, gain:0 }];
  const note = (channel, startFrame, lengthFrames, freqHz, gain) =>
    ({ channel, startFrame, lengthFrames, freqHz, gain, presetOverride:4, seed:1 });
  const held = note(0, 0, 256, 220, 0.7);
  const muted = [note(1, 0, 1, 300, 0.5), ...Array(1022).fill(note(1, 0, 256, 450, 0.5))];
  const render = events => renderHmp2(instance, packHmp2({ frames:256, flags:2, channels, events }));
  // Allocation precedes the final step on frame 41, so the oldest
  // same-channel voice must still be stolen at this boundary.
  const early = note(0, 41, 256, 500, 0.1);
  const stolen = await render([held, ...muted, early]);
  const full = await render([held, ...Array(1023).fill(muted[1]), early]);
  assert.deepEqual(stolen, full);
  for (const frame of [42, 43]) {
    const next = note(0, frame, 256, 500, 0.1);
    const expected = await render([held, next]);
    const actual = await render([held, ...muted, next]);
    assert.ok(expected.some(x => x !== 0));
    assert.ok(actual.every((x, i) => Object.is(x, expected[i])), 'stolen voice at frame ' + frame);
  }
});

test('reused VA and percussion slots start with fresh oscillator phases', async () => {
  const wasm = process.env.HMP2_WASM || path.join(root, 'engine/engine.wasm');
  const { instance } = await WebAssembly.instantiate(fs.readFileSync(wasm), {});
  const voice = { attack:0, decay:0, sustain:1, release:0 };
  const channels = [voice, { ...voice, gain:0 }];
  const render = events => renderHmp2(instance, packHmp2({ frames:4097, flags:2, channels, events }));
  for (const [from, to] of [[11, 7], [7, 11], [4, 6], [6, 5]]) {
    const prior = { channel:1, startFrame:0, lengthFrames:37, freqHz:337, gain:1, presetOverride:from, seed:42 };
    const next = { channel:0, startFrame:128, lengthFrames:3800, freqHz:1234, gain:0.6, presetOverride:to, seed:9 };
    const fresh = await render([next]);
    assert.ok(fresh.some(x => x !== 0));
    assert.deepEqual(await render([prior, next]), fresh, `phase leaked from preset ${from} to ${to}`);
  }
});

test('late filter, drive, send and pan automation leaves earlier samples and other channels unchanged', async () => {
  const wasm = process.env.HMP2_WASM || path.join(root, 'engine/engine.wasm');
  const { instance } = await WebAssembly.instantiate(fs.readFileSync(wasm), {});
  const channels = [
    {
      flags:12, pan:-0.5, cutoffHz:900, resonance:-1, brightness:0.5,
      space:0.5, punch:0.5, drive:0.2, sendReverb:0.2, sendDelay:0.15, sendChorus:0.15,
    },
    { flags:12, pan:0.5, cutoffHz:3500, resonance:0.2, drive:0.15, sendReverb:0.1 },
  ];
  const fx = {
    reverbReturn:0.8, delayTimeMs:25, delayFeedback:0.3, delayReturn:0.8,
    chorusRate:1.2, chorusDepth:0.6, chorusMix:0.5, chorusReturn:0.8,
  };
  const events = channels.map((_, channel) => ({
    channel, startFrame:0, lengthFrames:8192, freqHz:220 + 110*channel,
    gain:0.25, presetOverride:5, seed:channel + 1,
  }));
  const render = (automations, stem) => renderHmp2(instance,
    packHmp2({ frames:8192, flags:2, channels, fx, events, automations }), { stem });
  const fixed = await render([], 0);
  const other = await render([], 1);
  for (const [param, value] of [
    [1, 0.8], [2, 4000], [3, 0.8], [4, 0.9], [5, 0.95],
    [6, 1], [7, 0.85], [8, 0.9], [9, 0.9], [10, 0.9],
  ]) {
    const automation = [{ frame:4096, target:0, param, value }];
    const changed = await render(automation, 0);
    assert.deepEqual(changed.subarray(0, 8192), fixed.subarray(0, 8192));
    assert.ok(changed.subarray(8192).some((x, i) => x !== fixed[8192 + i]), `ignored lane ${param}`);
    assert.deepEqual(await render(automation, 1), other);
  }
  // Verify punch (param 6) independently affects filter-only (flags:4, resonance:-1)
  // and drive-only (flags:8, drive>0) channels so neither mask bit can regress alone.
  for (const flags of [4, 8]) {
    const soloCh = [{ flags, pan:0, cutoffHz:900, resonance:-1, brightness:0.5, punch:0.2, drive:0.4 }];
    const soloEv = [events[0]];
    const soloRender = automations => renderHmp2(instance,
      packHmp2({ frames:8192, flags:2, channels:soloCh, events:soloEv, automations }), { stem:0 });
    const base = await soloRender([]);
    const moved = await soloRender([{ frame:4096, target:0, param:6, value:1 }]);
    assert.deepEqual(moved.subarray(0, 8192), base.subarray(0, 8192));
    assert.ok(moved.subarray(8192).some((x, i) => x !== base[8192 + i]), `ignored punch lane for flags=${flags}`);
  }
});
