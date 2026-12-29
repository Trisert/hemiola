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
for (const [source,version,flags] of [[readFileSync(fixture,'utf8'),2,1],[sampler,1,5]]) {
  const actual = run(source);
  assert.equal(actual.status,0,actual.stderr);
  const ref = JSON.parse(execFileSync(oracle,[src],{cwd,env,encoding:'utf8'}));
  assert.deepEqual(JSON.parse(actual.stdout),ref.ir);
  const plan = readFileSync(join(cwd,'plan.hmp2'));
  assert.equal(plan.readUInt16LE(4),version);
  assert.equal(plan.readUInt16LE(6),flags);
  assert.equal(readFileSync(join(cwd,'plan.b3')).toString('hex'),ref.packed);
  assert.equal(readFileSync(join(cwd,'stereo.b3')).toString('hex'),ref.pcm);
  console.log({version,flags,frames:ref.frames,pcm:ref.pcm});
}
assert.equal(run(sampler.replace('probe.wav','../probe.wav')).status,29);
unlinkSync(sample);
symlinkSync(src,sample);
assert.equal(run(sampler).status,29);
console.log('Sample path rejection passed');
