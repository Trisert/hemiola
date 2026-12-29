import {execFileSync,spawnSync} from 'node:child_process';
import {readFileSync,writeFileSync,mkdtempSync,symlinkSync,unlinkSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
const cwd = mkdtempSync(join(tmpdir(),'extended-'));
const build = resolve(process.argv[2]);
const oracle = resolve(process.argv[3]);
const exe = join(build,'hem-blood');
const env = {...process.env,HEMIOLA_SAMPLES:cwd};
const fixture = fileURLToPath(new URL('../../examples/v2-headless.js',import.meta.url));
const wav = Buffer.alloc(44+4096);
wav.write('RIFF'); wav.writeUInt32LE(wav.length-8,4);
wav.write('WAVEfmt ',8); wav.writeUInt32LE(16,16);
wav.writeUInt16LE(1,20); wav.writeUInt16LE(1,22);
wav.writeUInt32LE(24000,24); wav.writeUInt32LE(48000,28);
wav.writeUInt16LE(2,32); wav.writeUInt16LE(16,34);
wav.write('data',36); wav.writeUInt32LE(4096,40);
for(let i=0;i<2048;i++) wav.writeInt16LE((i*1777)%23000-11500,44+i*2);
const sample = join(cwd,'probe.wav');
writeFileSync(sample,wav);
const sampler = `// @hemiola 2
const p = daw.project({tempo:120,bars:1})
p.channel('tone',{preset:'bell',pan:-0.4,sampler:{zones:[{file:'probe.wav',root:69,loop:true,reverse:true}]}})
p.channel('beat',{synth:'kick',pan:0.6})
p.pattern('bar',{bars:1}).notes('tone',[{beat:0,note:'a4',dur:0.5},{beat:1,note:'c5',dur:0.75}]).steps('beat','x.......x.......')
p.clip('bar',{bar:0})`;
const program = join(cwd,'program.js');
const src = join(cwd,'project.js');
const run = source => {
  writeFileSync(src,source);
  writeFileSync(program,readFileSync(join(build,'daw.js'),'utf8')+'\n'+source+'\nreturn daw.toIR();');
  return spawnSync(exe,[program],{cwd,env,encoding:'utf8',timeout:30000});
};
const layers = sampler.replace(/zones:\[.*?\]/,`zones:[
 {file:'probe.wav',low:0,high:69,minVelocity:0.6,roundRobin:7,volumeDb:-6},
 {file:'probe.wav',low:0,high:69,minVelocity:0.6,roundRobin:7,reverse:true},
 {file:'probe.wav',low:70,high:127,start:32,end:512,loop:true,loopStart:50,pingPong:true},
 {file:'probe.wav',high:69,maxVelocity:0.59,root:66}
]`).replace("beat:1,note:'c5'", "beat:0.25,note:'a4',dur:0.25},{beat:0.5,note:'a4',vel:0.3,dur:0.25},{beat:1,note:'c5'");
writeFileSync(join(cwd,'kit.sfz'),`<group> seq_length=2
<region> key=69 seq_position=2 volume=-7 sample=probe.wav
<region> key=69 seq_position=1 volume=-3 sample=probe.wav
<group> seq_length=1
<region> key=72 lovel=100 sample=probe.wav
`);
const sfz = layers.replace(/zones:\[[\s\S]*?\]/,"sfz:'kit.sfz'");
const impulse = Buffer.from(wav);
impulse.writeUInt32LE(48000,24);
impulse.writeUInt32LE(96000,28);
impulse.fill(0,44);
impulse.writeInt16LE(16000,44);
impulse.writeInt16LE(-8192,644);
writeFileSync(join(cwd,'impulse.wav'),impulse);
const conv = sampler.replace("sampler:{","convolution:{ir:'impulse.wav',mix:0.4},sampler:{");
const unique = new Set();
for (const [source,version,flags] of [[readFileSync(fixture,'utf8'),2,1],[sampler,1,5],[layers,1,5],[sfz,1,5],[conv,1,5]]) {
  const actual = run(source);
  assert.equal(actual.status,0,actual.stderr);
  const ref = JSON.parse(execFileSync(oracle,[src],{cwd,env,encoding:'utf8'}));
  assert.deepEqual(JSON.parse(actual.stdout),ref.ir);
  const plan = readFileSync(join(cwd,'plan.hmp2'));
  assert.equal(plan.readUInt16LE(4),version);
  assert.equal(plan.readUInt16LE(6),flags);
  assert.equal(readFileSync(join(cwd,'plan.b3')).toString('hex'),ref.packed);
  assert.equal(readFileSync(join(cwd,'stereo.b3')).toString('hex'),ref.pcm);
  assert.ok(!unique.has(ref.pcm));
  unique.add(ref.pcm);
  console.log({version,flags,frames:ref.frames,pcm:ref.pcm});
}
assert.equal(run(sfz.replace('kit.sfz','../kit.sfz')).status,29);
assert.equal(run(conv.replace('impulse.wav','probe.wav')).status,30);
assert.equal(run(layers.replace('loopStart:50','loopStart:900')).status,29);
assert.equal(run(layers.replace('high:69','high:69.5')).status,29);
assert.equal(run(layers.replace('minVelocity:0.6',"minVelocity:'bad'")).status,29);
assert.equal(run(sampler.replace('probe.wav','../probe.wav')).status,29);
unlinkSync(sample);
symlinkSync(src,sample);
assert.equal(run(sampler).status,29);
console.log('Sample path rejection passed');
