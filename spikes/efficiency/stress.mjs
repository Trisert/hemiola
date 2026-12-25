// Linux. Original synthetic fixtures, no third-party project files or plug-ins.
import fs from 'node:fs';
import {spawnSync,execFileSync} from 'node:child_process';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
const dir=resolve(process.argv[2]||'out/stress');
fs.mkdirSync(dir,{recursive:true});
const hem=process.env.HEM_BIN||'hem',meter=join(dir,'meter'),sr=48000,frames=sr*16;
execFileSync('cc',['-O2',fileURLToPath(new URL('meter.c',import.meta.url)),'-o',meter]);
const env={...process.env,HEMIOLA_SAMPLES:dir};
const rows=[];
function record(row){rows.push(row);fs.writeFileSync(join(dir,'results.json'),JSON.stringify(rows,null,2));}
function run(id,source,expectReject=false){
  const file=join(dir,id+'.js'),out=join(dir,id+'.wav');fs.writeFileSync(file,source);
  const args=expectReject?['check',file,'--strict']:['render',file,'--strict','-o',out];
  const r=spawnSync(meter,[hem,...args],{env,encoding:'utf8',timeout:600000,maxBuffer:16000000});
  if(expectReject){const reason=JSON.parse(r.stdout).errors?.[0]?.message;if(!r.status||!reason?.includes('1..256 channels'))throw Error(id+': '+reason);record({id,rejected:reason});return;}
  if(r.status!==0)throw Error(id+': '+(r.error||r.stderr.slice(-500)));
  const [wall,cpu,kib]=r.stderr.trim().split('\n').at(-1).split(' ').map(Number);
  const {events,peak,rms,compileMs,renderMs}=JSON.parse(r.stdout);
  const wav=fs.readFileSync(out),hash=createHash('sha256').update(wav).digest('hex');
  if(wav.length!==44+frames*4||!(peak>0&&rms>0))throw Error('Invalid WAV '+id);
  let rail=0;for(let i=44;i<wav.length;i+=2)if(Math.abs(wav.readInt16LE(i))>=32767)rail++;
  record({id,wall,cpu,peakMiB:kib/1024,events,peak,rms,rail,compileMs,renderMs,hash});return wav;
}
function mono(name,fn){const b=Buffer.alloc(44+frames*2);b.write('RIFF');b.writeUInt32LE(b.length-8,4);b.write('WAVEfmt ',8);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(sr,24);b.writeUInt32LE(sr*2,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(b.length-44,40);for(let i=0;i<frames;i++)b.writeInt16LE(Math.round(fn(i)*32767),44+2*i);fs.writeFileSync(join(dir,name),b);}
const header=`// @hemiola 2
const p=daw.project({title:'Original stress fixture',tempo:120,bars:8})
`;
function live(start,n,voices){return header+`for(let i=${start};i<${start+n};i++){
 const id='s'+i
 p.channel(id,{preset:i%2===0?'fm_warm_pad':'fm_lead',gainDb:-32,pan:(i%11-5)/6,cutoff:3700,drive:0.11,attack:0.01,release:0.02})
 const notes=[]
 for(let t=0;t<32;t++)for(let v=0;v<${voices};v++)notes.push({beat:t,dur:0.90,midi:39+(i*5)%24+((t+i)%4)+v*3,vel:0.55})
 p.pattern(id,{bars:8}).notes(id,notes)
 p.clip(id,{bar:0})
 p.automate(id+'.cutoff',[{bar:0,val:1200+i},{bar:4,val:4600},{bar:8,val:1800}])
}`}
function fl(start,n,fx,master=false){let s=header;for(let i=start;i<start+n;i++){
 const chain=master?'master':'ch'+i;
 if(fx&&(!master||i===0))for(let b=2;b>=0;b--)s+=`p.bus('${chain}b${b}',{${b<2?`bus:'${chain}b${b+1}',`:''}insert:{cutoff:${9200-b*1900},drive:0.12,comp:{threshDb:-32,ratio:1.6}}})\n`;
 s+=`p.channel('a${i}',{${fx?`bus:'${chain}b0',delay:0.125,delayMix:0.18,delayFeedback:0.28,`:''}gainDb:-7,pan:${master?i*2-1:(i%9-4)/5},sampler:{attack:0,release:0,zones:[{file:'${master?'sum':'in'}${i}.wav',root:60}]}})
p.pattern('a${i}',{bars:8}).notes('a${i}',[{beat:0,dur:32,midi:60,vel:1}])
p.clip('a${i}',{bar:0})\n`;
}return s;}
function batch(label,count,width,generate,masterFx){const sum=new Float64Array(frames*2);let high=0;const start=performance.now();
 for(let i=0;i<count;i+=width){const w=run(`${label}-${i}`,generate(i,Math.min(width,count-i)));for(let j=0;j<sum.length;j++)sum[j]+=w.readInt16LE(44+2*j)/32768;}
 for(const a of sum)high=Math.max(high,Math.abs(a));
 for(let c=0;c<2;c++)mono(`sum${c}.wav`,i=>sum[i*2+c]*0.55/high);
 run(label+'-master',fl(0,2,masterFx,true));
 const a=rows.filter(x=>x.id.startsWith(label+'-'));
 record({id:label,tracks:count,passes:a.length,wall:(performance.now()-start)/1000,cpu:a.reduce((s,x)=>s+x.cpu,0),peakMiB:Math.max(...a.map(x=>x.peakMiB)),events:a.slice(0,-1).reduce((s,x)=>s+x.events,0),rail:a.reduce((s,x)=>s+x.rail,0)});
}
if(process.argv.includes('--native')){
 run('limit257',live(0,257,1),true);
 run('live134native',live(0,134,4));
}else for(const n of [257])run('limit'+n,live(0,n,1),true);
for(const [n,v] of [[4,4],[8,4],[16,4],[16,8]])run(`native${n}x${v}`,live(0,n,v));
for(let i=0;i<36;i++)mono(`in${i}.wav`,t=>0.14*Math.sin(2*Math.PI*(75+17*i)*t/sr)*Math.exp(-((t+137*i)%12000)/5100));
run('channels16wav',fl(0,16,false));
if(process.argv.includes('--native')){
  run('flDryNative',fl(0,36,false));
  run('flFxNative',fl(0,36,true));
  console.log(rows.map(({id,wall,cpu,peakMiB,rail,events})=>[id,wall,cpu,peakMiB,rail,events]));
  process.exit(0);
}
batch('flDry',36,4,(i,n)=>fl(i,n,false),false);
batch('flFx',36,4,(i,n)=>fl(i,n,true),true);
batch('live134',134,16,(i,n)=>live(i,n,4),false);
console.log(rows.filter(x=>x.passes||x.rejected||x.id.startsWith('native')).map(({id,wall,cpu,peakMiB,rail,rejected})=>[id,wall,cpu,peakMiB,rail,rejected]));
