// Compare a hard-panned stereo sampler pair before Blood with its PCM16 bounce.
// A residual includes intentional processing (filters, master etc.), not just errors.
import {readFileSync} from 'node:fs';
const [plan,wav,start='0',duration]=process.argv.slice(2);
if(!plan||!wav)throw Error('Usage: node check-stereo-path.mjs plan.hmp2 bounce.wav [startSeconds [durationSeconds]]');
const b=readFileSync(plan),w=readFileSync(wav),u=i=>b.readUInt32LE(i);
const frames=u(12),pages=Math.ceil(frames/4096),table=224;
const payload=table+pages*8;
if(b.toString('ascii',0,4)!=='HMP2'||b.readUInt16LE(4)!==1||(b.readUInt16LE(6)&~3)!==8||u(8)!==b.length||payload>b.length||u(20)!==2||u(24)||u(28)||u(16)!==48000)throw Error('Expected paged v1 HMP2 stereo pair without synth events, buses or automation');
for(let p=table;p<payload;p+=4){
 const ptr=u(p);
 if(ptr&&(ptr<payload||(ptr-payload)%16384||ptr+16384>b.length))throw Error('Invalid HMP2 page offset');
}
let fmt=0,off=0;
if(w.toString('ascii',0,4)!=='RIFF'||w.toString('ascii',8,12)!=='WAVE'||w.readUInt32LE(4)+8!==w.length)throw Error('Invalid RIFF/WAVE');
for(let p=12;p+8<=w.length;){
 const id=w.toString('ascii',p,p+4),size=w.readUInt32LE(p+4);
 if(p+8+size>w.length)throw Error('Truncated WAV chunk');
 if(id==='fmt '&&size>=16)fmt=p+8;
 if(id==='data')off=p+8;
 p+=8+size+(size&1);
}
if(!fmt||!off||w.readUInt16LE(fmt)!==1||w.readUInt16LE(fmt+2)!==2||w.readUInt16LE(fmt+14)!==16||w.readUInt32LE(fmt+4)!==48000||w.readUInt32LE(off-4)!==frames*4)throw Error('Expected matching PCM16 stereo WAV');
const first=Math.round(+start*48000),end=duration?first+Math.round(+duration*48000):frames;
if(!(first>=0&&end>first&&end<=frames))throw Error('Invalid range');
for(let c=0;c<2;c++){
 let xx=0,xy=0,yy=0,peak=0,at=first,energy=0;
 for(let pass=0;pass<2;pass++)for(let i=first;i<end;i++){
  const page=u(table+4*(pages*c+(i>>>12))),x=page?b.readFloatLE(page+4*(i%4096)):0,y=w.readInt16LE(off+i*4+c*2);
  if(!pass){xx+=x*x;xy+=x*y;yy+=y*y;continue}
  if(!xx||!yy)throw Error('Silent channel');
  const e=Math.abs(y-x*xy/xx);energy+=e*e;if(e>peak){peak=e;at=i}
 }
 console.log(JSON.stringify({channel:c,gain:xy/xx/32768,relativeErrorDb:10*Math.log10(energy/yy),peakErrorPCM16:peak,seconds:at/48000}));
}
