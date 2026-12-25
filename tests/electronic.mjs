import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const bin=process.env.HEM_BIN||'rust/target/release/hem';
const probe=`// @hemiola 2
const p=daw.project({title:'Modulation test',tempo:120,bars:1})
p.channel('tone',{preset:'va_pad',gainDb:-18,attack:0.01,filterMode:'lowpass',resonance:0.5,autoPan:{rateHz:1,depth:0.6},sidechain:{source:'key',depth:0.9,release:0.2},unison:{voices:5,detuneCents:12,spread:0.7}})
p.channel('key',{synth:'kick',gainDb:-80})
p.pattern('test',{bars:1}).notes('tone',[{beat:0,dur:3,midi:57}]).notes('key',[{beat:1,dur:0.2,midi:36}])
p.clip('test',{bar:0})
p.automateCurve('tone.cutoff',{bar:0,val:300},{bar:1,val:3000},[300,2900],16)`;
test('native electronic controls and duration limits',t=>{
 const dir=mkdtempSync(join(tmpdir(),'electronic-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const file=join(dir,'probe.js'),out=join(dir,'probe.wav');
 function run(source,check=false){writeFileSync(file,source);const r=JSON.parse(execFileSync(bin,check?['check',file,'--strict']:['render',file,'--strict','-o',out],{encoding:'utf8',stdio:['ignore','pipe','pipe']}));if(check)return r;assert(r.peak>0);return readFileSync(out)}
 const ref=run(probe);assert.deepEqual(ref,run(probe));
 for(const [a,b] of [['lowpass','highpass'],['lowpass','bandpass'],['depth:0.9','depth:0'],['depth:0.6','depth:0'],['voices:5','voices:2'],['300,2900','300,600']])assert(!ref.equals(run(probe.replace(a,b))),a);
 for(const [a,b] of [['lowpass','invalid'],['depth:0.9','depth:2'],["source:'key'","source:'missing'"],['voices:5','voices:10'],['2900],16','2900],999']])assert.throws(()=>run(probe.replace(a,b),true));
 assert(run(probe.replace('bars:1','bars:319'),true).ok);
 assert.throws(()=>run(probe.replace('bars:1','bars:451'),true));
});
