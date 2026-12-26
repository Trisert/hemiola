// HSP1: sinusoidal analysis of a supplied local audio file. No PCM or absolute phase saved.
// node scripts/analyze-partials.mjs input.wav output.hsp [maxPeaks]
import {spawnSync} from 'node:child_process';
import {writeFileSync,statSync} from 'node:fs';
const [file,dest,limit='40']=process.argv.slice(2),K=Number(limit);
if(!dest||!statSync(file).isFile()||!Number.isInteger(K)||K<4||K>48)throw Error('expected local file, output.hsp, [4..48]');
const sr=24000,hop=240,TAU=2*Math.PI;
const r=spawnSync(process.env.FFMPEG||'ffmpeg',['-v','error','-protocol_whitelist','file,pipe','-i',file,'-vn','-t','900.01','-ac','2','-ar',String(sr),'-f','f32le','pipe:1'],{maxBuffer:180000000});
if(r.error||r.status)throw Error(String(r.error||r.stderr));
const x=new Float32Array(r.stdout.buffer,r.stdout.byteOffset,r.stdout.length/4),frames=Math.ceil(x.length/2/hop);
if(!frames||frames>90000)throw Error('duration must be in (0,900] seconds');
function spectrum(n,width){
 const re=new Float64Array(n),im=re.slice(),co=re.map((_,i)=>Math.cos(i*TAU/n)),si=re.map((_,i)=>-Math.sin(i*TAU/n)),win=re.map((_,i)=>i<width?.5-.5*Math.cos(i*TAU/width):0),rev=new Uint32Array(n);
 for(let i=1;i<n;i++)rev[i]=(rev[i>>1]>>1)|((i&1)*n/2);
 const left=re.slice(),right=re.slice(),energy=re.slice(),phase=re.slice(),prev=re.slice();
 return (center,min,max,peaks,noise)=>{
  const start=center-width/2;
  for(let i=0;i<n;i++){let j=2*(start+i);re[rev[i]]=win[i]*(x[j]||0);im[rev[i]]=win[i]*(x[j+1]||0)}
  for(let h=1;h<n;h*=2)for(let j=0;j<n;j+=2*h)for(let k=0;k<h;k++){let l=j+k,r=l+h,w=k*n/(h*2),a=re[r]*co[w]-im[r]*si[w],b=re[r]*si[w]+im[r]*co[w];re[r]=re[l]-a;re[l]+=a;im[r]=im[l]-b;im[l]+=b}
  const begin=Math.max(2,Math.round(min*n/sr)),end=Math.round(max*n/sr),scale=2/width;
  for(let k=begin-1;k<=end;k++){
   const a=(re[k]+re[n-k])*scale,b=(im[k]-im[n-k])*scale,c=(im[k]+im[n-k])*scale,d=(re[n-k]-re[k])*scale;
   left[k]=a*a+b*b;right[k]=c*c+d*d;energy[k]=(left[k]+right[k])*.5;
   prev[k]=phase[k];phase[k]=Math.atan2(b+d,a+c);
  }
  for(let k=begin;k<end;k++){
   const hz=k*sr/n;
   if(noise){const band=bandOf(hz);if(band>=0)noise[band]+=energy[k]*width/(1.5*n)}
   if(energy[k]<1e-8||energy[k]<energy[k-1]||energy[k]<=energy[k+1])continue;
   const l=Math.log(energy[k-1]+1e-20),m=Math.log(energy[k]),u=Math.log(energy[k+1]+1e-20);
   const delta=.5*(l-u)/(l+u-2*m),freq=(k+delta)*sr/n;
   let err=(phase[k]-prev[k])/TAU-freq*hop/sr;err-=Math.round(err);
   const hzInst=freq+err*sr/hop;
   const amp=Math.exp(-.125*(l-u)*delta);
   if(freq<24||freq>11200)continue;
   peaks.push({freq,inst:hzInst,l:Math.sqrt(left[k])*amp,r:Math.sqrt(right[k])*amp,power:energy[k]*amp*amp});
  }
 };
}
const low=spectrum(4096,2400),mid=spectrum(2048,1200),high=spectrum(1024,600);
// Match rust/src/render_plan/sampler/spectral.rs BANDS so sub-90 Hz energy is excluded from band 0.
const edges=[90,450,850,1500,2400,3700,5500,8000,11200];
const bandOf=hz=>{if(hz<edges[0]||hz>=edges[8])return -1;let j=0;while(j<7&&hz>=edges[j+1])j++;return j};
// Near 90 Hz only part of a tracked sinusoid's Hann lobe was counted.
// Integrate that fraction on the same zero-padded grid before subtraction.
function lowFraction(freq){
 const n=4096,width=2400;
 const sinc=x=>Math.abs(x)<1e-9?1:Math.sin(Math.PI*x)/(Math.PI*x);
 let fraction=0;
 for(let k=Math.ceil(edges[0]*n/sr);k<Math.round(225*n/sr);k++){
  const u=(k-freq*n/sr)*width/n;
  const response=sinc(u)+.5*(sinc(u-1)+sinc(u+1));
  fraction+=response*response*width/(1.5*n);
 }
 return Math.min(1,fraction);
}
const db=v=>Math.max(0,Math.min(255,Math.round(240+50*Math.log10(v+1e-10))));
const out=Buffer.alloc(12+frames*(9+5*K));out.write('HSP1');out.writeUInt32LE(frames,4);out.writeUInt32LE(x.length/2,8);
let pos=12,previous=[],num=0;
for(let f=0;f<frames;f++){
 const peaks=[],noise=new Float64Array(8),t=f*hop;
 low(t,20,225,peaks,noise);mid(t,225,1450,peaks,noise);high(t,1450,11200,peaks,noise);
 peaks.sort((a,b)=>b.power-a.power);
 const chosen=[];
 for(const a of peaks){if(chosen.length===K||a.power<peaks[0].power*.000045)break;
  if(chosen.some(p=>Math.abs(p.freq-a.freq)<(a.freq<220?11:a.freq<1450?21:44)))continue;
  let dist=1,id=255;
  for(let i=0;i<previous.length;i++){const p=previous[i];if(p.used)continue;
   const d=Math.abs(p.freq-a.freq)/Math.max(12,a.freq*.032)+.055*Math.abs(Math.log(p.power/a.power));if(d<dist){dist=d;id=i}}
  if(id!==255)previous[id].used=true;
  let hz=a.freq;
  if(id!==255&&Math.abs(a.inst-a.freq)<Math.max(4,a.freq*.012))hz=.25*a.freq+.75*a.inst;
  a.id=id;a.pitch=Math.max(1,Math.min(65535,Math.round(6000*Math.log2(hz/16))));
  chosen.push(a);
  if(Math.abs(a.freq-edges[0])<30)noise[0]-=a.power*lowFraction(a.freq);
  else {const j=bandOf(a.freq);if(j>=0)noise[j]-=a.power}
 }
 out[pos++]=chosen.length;num+=chosen.length;
 for(let j=0;j<8;j++)out[pos++]=db(Math.sqrt(Math.max(0,noise[j])*.5));
 for(const p of chosen){out[pos++]=p.id;out.writeUInt16LE(p.pitch,pos);pos+=2;out[pos++]=db(p.l);out[pos++]=db(p.r)}
 previous=chosen;
}
writeFileSync(dest,out.subarray(0,pos),{flag:'wx'});console.log({frames,partials:num,bytes:pos});
