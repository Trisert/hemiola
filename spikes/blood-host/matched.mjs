import {execFileSync} from 'node:child_process';
import {copyFileSync,mkdtempSync,readFileSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import assert from 'node:assert/strict';
const [measure,rust,build] = process.argv.slice(2).map(p=>resolve(p));
const out = mkdtempSync(join(tmpdir(),'matched-'));
console.log(out);
const read = p=>readFileSync(new URL(p,import.meta.url),'utf8');
const stereo = read('./stereo.js');
const rows = [];
let stereoWav;
for(const [name,source,frames] of [
  ['direct',stereo.replace('// @hemiola 2','// @hemiola 2 daw-only'),187317],
  ['bundled',stereo,187317],
  ['headless',read('../../examples/v2-headless.js'),837818],
]){
  let baseline;
  for(let i=0;i<6;i++) for(const host of i%2?['Blood','Rust']:['Rust','Blood']){
    const cwd = mkdtempSync(join(out,name+host));
    for(const f of ['daw.js','daw-only.js']) copyFileSync(join(build,f),join(cwd,f));
    writeFileSync(join(cwd,'project.js'),source);
    const exe = host==='Rust'?rust:join(build,'hem-blood');
    const stats = JSON.parse(execFileSync(measure,[exe,'render','project.js'],{cwd}));
    const wav = readFileSync(join(cwd,'render.wav'));
    assert.equal(wav.length,44+frames*4);
    assert.equal(wav.readUInt32LE(24),48000);
    baseline ??= wav;
    assert.ok(wav.equals(baseline),`${name} ${host} ${i}: WAV mismatch`);
    if(name!=='headless'){
      stereoWav ??= wav;
      assert.ok(wav.equals(stereoWav));
    }
    rows.push({name,host,i,...stats});
    writeFileSync(join(out,'runs.json'),JSON.stringify(rows,null,2));
  }
  for(const host of ['Rust','Blood']){
    const median = k=>{
      const a=rows.filter(r=>r.name===name&&r.host===host).map(r=>r[k]).sort((a,b)=>a-b);
      return (a[2]+a[3])/2;
    };
    console.log(name,host,median('ms'),median('cpu_ms'),median('rss_kib')/1024);
  }
}
