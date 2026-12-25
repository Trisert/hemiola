import fs from 'node:fs';
import {spawnSync,execFileSync} from 'node:child_process';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
const dir=resolve(process.argv[2]||'out/limits');fs.mkdirSync(dir,{recursive:true});
const meter=join(dir,'meter'),hem=process.env.HEM_BIN||'hem';
execFileSync('cc',['-O2',fileURLToPath(new URL('meter.c',import.meta.url)),'-o',meter]);
const rows=[];
function test(id,source,expect){const f=join(dir,id+'.js');fs.writeFileSync(f,source);
 const args=expect?['check',f,'--strict']:['render',f,'--strict','-o',join(dir,id+'.wav')];
 const r=spawnSync(meter,[hem,...args],{encoding:'utf8',timeout:180000,maxBuffer:16000000});
 if(r.error)throw r.error;
 const result=JSON.parse(r.stdout);
 if(expect){const message=result.errors?.[0]?.message;if(!r.status||!message?.includes(expect))throw Error(message||'expected rejection');rows.push({id,message});}
 else {if(r.status||!result.peak)throw Error(r.stderr||'silent');const [wall,cpu,kib]=r.stderr.trim().split('\n').at(-1).split(' ').map(Number);rows.push({id,wall,cpu,peakMiB:kib/1024,events:result.events,frames:result.frames,peak:result.peak});}
 fs.writeFileSync(join(dir,'limits.json'),JSON.stringify(rows,null,2));}
const dense=`// @hemiola 2
const p=daw.project({title:'Density',tempo:120,bars:8})
for(let i=0;i<16;i++){
 const id='ch'+i
 p.channel(id,{preset:'fm_lead',gainDb:-35,attack:0.001,release:0.004})
 const events=[]
 for(let t=0;t<512;t++)events.push({beat:t/128,dur:0.006,midi:45+i+t%4,vel:0.58})
 p.pattern(id,{bars:1}).notes(id,events)
 p.clip(id,{bar:0,repeat:8})
}`;
test('over65536',dense+`\np.pattern('extra',{bars:1}).notes('ch0',[{beat:0,dur:1,midi:60}])\np.clip('extra',{bar:0})`,'65536');
test('dense65536',dense);
const sampled=bars=>`// @hemiola 2
const p=daw.project({title:'Sample capacity',tempo:120,bars:${bars}})
for(let i=0;i<16;i++){
 const id='ch'+i
 p.channel(id,{preset:'concert_harp',gainDb:-26})
 p.pattern(id,{bars:1}).notes(id,[{beat:0,dur:1,midi:50+i}])
 p.clip(id,{bar:0,repeat:${bars}})
}`;
test('sample16x42',sampled(21));
test('sample16x40',sampled(20));
test('sample16x192',sampled(96));console.log(rows);
