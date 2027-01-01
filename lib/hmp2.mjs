// HMP2 v1/v2 reference host helpers. Field names mirror docs/ENGINE_V2.md.
export const HMP2 = Object.freeze({
  HEADER_BYTES: 32, CHANNEL_BYTES: 64, FX_BYTES: 64, EVENT_BYTES: 32, AUTO_BYTES: 16,
  VERSION: 1, SAMPLE_RATE: 48000, MAX_FRAMES: 28_800_000, MAX_EVENTS: 65536, MAX_AUTOMATIONS: 65536,
});

const fail = (code, message) => { const e = new Error(message); e.code = code; throw e; };
const finite = (n, field) => { if (!Number.isFinite(n)) fail(7, `${field} must be finite`); };
const range = (n, lo, hi, field, code = 7) => {
  finite(n, field); if (n < lo - 1e-6 || n > hi + 1e-6) fail(code, `${field} outside [${lo}, ${hi}]`);
};

const DEFAULT_CHANNEL = Object.freeze({
  preset: 0, flags: 0, gain: 1, pan: 0, brightness: 0.5, space: 0.5, punch: 0.5, drive: 0,
  cutoffHz: 0, resonance: -1, sendReverb: 0, sendDelay: 0, sendChorus: 0, tuneSemitones: 0,
});
const DEFAULT_FX = Object.freeze({
  reverbTime: 2, reverbDamp: 0.4, reverbPredelayMs: 0, reverbReturn: 0,
  delayTimeMs: 250, delayFeedback: 0, delayReturn: 0, chorusRate: 0.5, chorusDepth: 0,
  chorusMix: 0, chorusReturn: 0, masterGain: 1, compThresholdDb: -12, compRatio: 2, ceiling: 0.98,
});
const FIELDS = {
  channel: ['preset','flags','gain','pan','brightness','space','punch','drive','cutoffHz','resonance','sendReverb','sendDelay','sendChorus','tuneSemitones'],
  fx: ['reverbTime','reverbDamp','reverbPredelayMs','reverbReturn','delayTimeMs','delayFeedback','delayReturn','chorusRate','chorusDepth','chorusMix','chorusReturn','masterGain','compThresholdDb','compRatio','ceiling'],
};
const FX_OFFSETS = [0,4,8,12,16,20,24,32,36,40,44,48,52,56,60];

function validateChannel(c, i) {
  if (!Number.isInteger(c.preset)) fail(7, `channels[${i}].preset must be an integer`);
  range(c.preset, 0, 15, `channels[${i}].preset`);
  if (!Number.isInteger(c.flags) || c.flags < 0 || c.flags & ~15) fail(7, `channels[${i}].flags invalid`);
  for (const [k, lo, hi] of [['gain',0,2],['pan',-1,1],['brightness',0,1],['space',0,1],['punch',0,1],['drive',0,1],
    ['sendReverb',0,1],['sendDelay',0,1],['sendChorus',0,1],['tuneSemitones',-24,24]]) range(c[k],lo,hi,`channels[${i}].${k}`);
  range(c.cutoffHz,0,20000,`channels[${i}].cutoffHz`);
  if (c.cutoffHz !== 0 && c.cutoffHz < 20) fail(7, `channels[${i}].cutoffHz must be 0 or >=20`);
  if (c.resonance !== -1 && c.resonance < 0) fail(7, `invalid resonance`);
  range(c.resonance,-1,1,`channels[${i}].resonance`);
}
function validateFx(f) {
  for (const [k,lo,hi] of [['reverbTime',.2,8],['reverbDamp',0,1],['reverbPredelayMs',0,150],['reverbReturn',0,1.5],
    ['delayTimeMs',20,1300],['delayFeedback',0,.82],['delayReturn',0,1.5],['chorusRate',.05,8],['chorusDepth',0,2],
    ['chorusMix',0,1],['chorusReturn',0,1.5],['masterGain',0,2],['compThresholdDb',-30,0],['compRatio',1.2,12],['ceiling',.5,.98]]) range(f[k],lo,hi,`fx.${k}`);
}

function validateLane(target,param,value,curve) {
  if ((target===65535)!==(param>=11)) fail(7,'invalid automation target');
  if (curve===1 && ![2,15,16].includes(param)) fail(7,'exponential curve requires cutoff or time');
  const bounds = [[0,2],[-1,1],[0,20000],[0,1],[0,1],[0,1],[0,1],[0,1],[0,1],[0,1],[0,1],[0,2],[0,1.5],[0,1.5],[0,1],[.2,8],[20,1300],[0,.82],[0,2]];
  const [lo,hi]=bounds[param];
  if (param===2 && value!==0 && value<20) fail(7,'invalid cutoff');
  range(value,lo,hi,'automation value');
}

function makeProject(p) {
  if (!p || typeof p !== 'object') throw new TypeError('project must be an object');
  const channels = (p.channels ?? []).map(c => ({...DEFAULT_CHANNEL,...c}));
  const fx = {...DEFAULT_FX,...p.fx};
  const events = (p.events ?? []).map(e => ({...e}));
  const automations = (p.automations ?? []).map(a => ({...a}));
  const frames = p.frames, flags = p.flags ?? 0;
  range(frames,1,HMP2.MAX_FRAMES,'frames',4);
  if (!Number.isInteger(frames)) fail(4,'frames must be an integer');
  if (!Number.isInteger(flags) || flags < 0 || flags & ~3) fail(8,'unknown header flags');
  if (channels.length < 1 || channels.length > 16 || events.length > HMP2.MAX_EVENTS || automations.length > HMP2.MAX_AUTOMATIONS) fail(4,'project count limit exceeded');
  channels.forEach(validateChannel); validateFx(fx);
  let prevStart = -1;
  events.forEach((e,i) => {
    range(e.startFrame,0,frames-1,`events[${i}].startFrame`,7);
    if (!Number.isInteger(e.startFrame) || e.startFrame < prevStart) fail(6,'events must be ordered by startFrame');
    prevStart=e.startFrame;
    if (!Number.isInteger(e.lengthFrames)) fail(7,`events[${i}].lengthFrames must be an integer`);
    range(e.lengthFrames,1,0xffffffff,`events[${i}].lengthFrames`);
    range(e.freqHz,0,24000,`events[${i}].freqHz`); range(e.gain,0,1.25,`events[${i}].gain`);
    if (!Number.isInteger(e.channel) || e.channel<0 || e.channel>=channels.length) fail(7,`events[${i}].channel invalid`);
    if (!Number.isInteger(e.presetOverride) || !(e.presetOverride===0xffff || (e.presetOverride>=0 && e.presetOverride<=15))) fail(7,`events[${i}].presetOverride invalid`);
    range(e.seed ?? 0,0,0xffffffff,`events[${i}].seed`);
  });
  let prev = null;
  automations.forEach((a,i) => {
    if (!Number.isInteger(a.frame)) fail(7,`automations[${i}].frame must be an integer`);
    range(a.frame,0,frames-1,`automations[${i}].frame`);
    range(a.rampFrames ?? 0,0,0xffffffff,`automations[${i}].rampFrames`);
    finite(a.value,`automations[${i}].value`);
    if (!Number.isInteger(a.target) || !(a.target===0xffff || (a.target>=0 && a.target<channels.length))) fail(7,`automations[${i}].target invalid`);
    if (!Number.isInteger(a.param) || a.param<0 || a.param>18) fail(7,`automations[${i}].param invalid`);
    if (!Number.isInteger(a.curve ?? 0) || (a.curve ?? 0)<0 || (a.curve ?? 0)>2) fail(7,`automations[${i}].curve invalid`);
    validateLane(a.target,a.param,a.value,a.curve);
    const key=[a.target,a.param,a.frame];
    if (prev && (key[0]<prev[0] || (key[0]===prev[0] && (key[1]<prev[1] || (key[1]===prev[1] && key[2]<=prev[2]))))) fail(6,'automations must be ordered by (target,param,frame), frame strictly increasing per lane');
    prev=key;
  });
  return {frames,flags,channels,fx,events,automations};
}

export function packHmp2(project) {
  const p=makeProject(project);
  const buses=project.buses??[];
  if (!Array.isArray(buses)||buses.length>16) fail(4,'invalid bus count');
  const extended=!!(buses.length||project.fx?.delayCutoffHz!==undefined||p.channels.some(c=>['bus','attack','decay','sustain','release','delay','delayFeedback','delayMix'].some(k=>k in c)));
  const bytes=(extended?32*(buses.length+p.channels.length):0)+32+64*p.channels.length+64+32*p.events.length+16*p.automations.length;
  const b=Buffer.alloc(bytes); let o=0;
  b.write('HMP2',o,'ascii'); o+=4; b.writeUInt16LE(1,o); o+=2; b.writeUInt16LE(p.flags,o); o+=2;
  b.writeUInt32LE(bytes,o); o+=4; b.writeUInt32LE(p.frames,o); o+=4; b.writeUInt32LE(48000,o); o+=4;
  b.writeUInt16LE(p.channels.length,o); o+=2; b.writeUInt16LE(0,o); o+=2; b.writeUInt32LE(p.events.length,o); o+=4; b.writeUInt32LE(p.automations.length,o); o+=4;
  for (const c of p.channels) { b.writeUInt16LE(c.preset,o); b.writeUInt16LE(c.flags,o+2); for (let j=2;j<FIELDS.channel.length;j++) b.writeFloatLE(c[FIELDS.channel[j]],o+4+(j-2)*4); o+=64; }
  const f=p.fx; FIELDS.fx.forEach((k,i)=>b.writeFloatLE(f[k],o+FX_OFFSETS[i])); o+=64;
  for (const e of p.events) { b.writeUInt32LE(e.startFrame,o); b.writeUInt32LE(e.lengthFrames,o+4); b.writeFloatLE(e.freqHz,o+8); b.writeFloatLE(e.gain,o+12); b.writeUInt16LE(e.channel,o+16); b.writeUInt16LE(e.presetOverride,o+18); b.writeUInt32LE(e.seed??0,o+20); o+=32; }
  for (const a of p.automations) { b.writeUInt32LE(a.frame,o); b.writeUInt32LE(a.rampFrames??0,o+4); b.writeFloatLE(a.value,o+8); b.writeUInt16LE(a.target,o+12); b.writeUInt8(a.param,o+14); b.writeUInt8(a.curve??0,o+15); o+=16; }
  if (extended) {
    b.writeUInt16LE(2,4); b.writeUInt16LE(buses.length,22);
    b.writeFloatLE(project.fx?.delayCutoffHz??0,32+64*p.channels.length+28);
    const route = id => {
      if (id!=null && (!Number.isInteger(id)||id<0||id>=buses.length)) fail(7,'invalid bus index');
      b.writeUInt32LE(id??0xffffffff,o);
    };
    for (const c of p.channels) {
      route(c.bus);
      [c.attack??-1,c.decay??-1,c.sustain??-1,c.release??-1,c.delay??0,c.delayFeedback??.35,c.delayMix??.3].forEach((v,i)=>b.writeFloatLE(v,o+4+i*4));
      o+=32;
    }
    for (const bus of buses) {
      route(bus.bus); b.writeUInt32LE(bus.comp?1:0,o+4);
      [bus.gain??1,bus.pan??0,bus.comp?.threshDb??-12,bus.comp?.ratio??3,bus.cutoff??0,bus.drive??0].forEach((v,i)=>b.writeFloatLE(v,o+8+i*4));
      o+=32;
    }
    if(validateHmp2(b)) fail(7,'invalid routing extension');
  }
  return b;
}

// Host-side strict structural/semantic validator; mirrors the documented return codes.
export function validateHmp2(input) {
  const b=Buffer.from(input.buffer ?? input,input.byteOffset ?? 0,input.byteLength ?? input.length);
  if (b.length<32) return 2;
  if (b.toString('ascii',0,4)!=='HMP2' || ![1,2].includes(b.readUInt16LE(4)) || b.readUInt32LE(8)!==b.length || b.length%8) return 2;
  const flags=b.readUInt16LE(6), frames=b.readUInt32LE(12), sr=b.readUInt32LE(16), C=b.readUInt16LE(20), reserved=b.readUInt16LE(22), E=b.readUInt32LE(24), A=b.readUInt32LE(28);
  if (flags>11) return 8; // Dense and paged planes are mutually exclusive.
  if (sr!==48000) return 3;
  if (frames<1||frames>HMP2.MAX_FRAMES||C<1||C>16||E>HMP2.MAX_EVENTS||A>HMP2.MAX_AUTOMATIONS) return 4;
  const extended=b.readUInt16LE(4)===2;
  if(extended && reserved>16) return 4;
  if (!extended && reserved!==0) return 2;
  const table=32+64*C+64+32*E+16*A+(extended?32*(C+reserved):0);
  if (flags&4) {
    let end=table+4*C;
    if(end>b.length) return 8;
    for(let i=0;i<C;i++){
      const offset=b.readUInt32LE(table+4*i);
      if(!offset) continue;
      if(offset!==end) return 2;
      end+=frames*4;
    }
    const count=(end-table-4*C)/4;
    if(!count||count>32000000) return 4;
    if(end>b.length) return 2;
    for(let i=table+4*C;i<end;i+=4) if(!(Math.abs(b.readFloatLE(i))<=128)) return 7;
    if(Math.ceil(end/8)*8!==b.length || b.subarray(end).some(Boolean)) return 2;
  } else if (flags&8) {
    const payload = table + 4*C*Math.ceil(frames/4096);
    if (payload>b.length) return 8;
    let end = payload;
    for (let i=table; i<payload; i+=4) {
      const offset=b.readUInt32LE(i);
      if (!offset) continue;
      if (offset<payload || offset>end || (offset-payload)%16384) return 2;
      if (offset===end) end+=16384;
      if (end>b.length || end-payload>256000000) return 4;
    }
    for (let i=payload; i<end; i+=4) if (!(Math.abs(b.readFloatLE(i))<=128)) return 7;
    if (Math.ceil(end/8)*8!==b.length || b.subarray(end).some(Boolean)) return 2;
  } else if(b.length!==table) return 2;
  try {
    let o=32;
    for(let i=0;i<C;i++,o+=64) {
      const c={preset:b.readUInt16LE(o),flags:b.readUInt16LE(o+2)};
      if(c.flags>255 || (c.flags&48)===48) return 7;
      FIELDS.channel.slice(2).forEach((k,j)=>c[k]=b.readFloatLE(o+4+j*4));
      // The reference packer only authors base flags; validate packed extensions here.
      validateChannel({...DEFAULT_CHANNEL,...c,flags:c.flags&15},i);
      if (c.flags&64) {
        const key=b.readUInt16LE(o+52), release=b.readFloatLE(o+56);
        if (!key || key>C || key===i+1 || !(release>=Math.fround(1e-6) && release<=Math.fround(.005))) return 7;
      } else if (b.readUInt32LE(o+52) || b.readUInt32LE(o+56)) return 7;
      if (c.flags&128) {
        const rate=b.readUInt16LE(o+60);
        if (rate<10 || rate>20000) return 7;
      } else if (b.readUInt32LE(o+60)) return 7;
    }
    const f={}; FIELDS.fx.forEach((k,i)=>f[k]=b.readFloatLE(o+FX_OFFSETS[i])); validateFx(f); o+=64;
    const cutoff=b.readFloatLE(o-36);
    if(cutoff!==0 && (!extended||!(cutoff>=20&&cutoff<=20000))) return 7;
    let last=-1;
    for(let i=0;i<E;i++,o+=32) {
      const start=b.readUInt32LE(o),len=b.readUInt32LE(o+4),freq=b.readFloatLE(o+8),gain=b.readFloatLE(o+12),ch=b.readUInt16LE(o+16),preset=b.readUInt16LE(o+18);
      if(start>=frames||len<1||!Number.isFinite(freq)||freq<0||freq>24000||!Number.isFinite(gain)||gain<0||gain>1.25||ch>=C||!(preset===65535||preset<=15)) return 7;
      if(start<last) return 6; last=start;
      if(b.readUInt32LE(o+24)||b.readUInt32LE(o+28)) return 7;
    }
    let prior=null;
    for(let i=0;i<A;i++,o+=16) {
      const frame=b.readUInt32LE(o),ramp=b.readUInt32LE(o+4),value=b.readFloatLE(o+8),target=b.readUInt16LE(o+12),param=b.readUInt8(o+14),curve=b.readUInt8(o+15),key=[target,param,frame];
      if(frame>=frames||!Number.isFinite(value)||!(target===65535||target<C)||param>18||curve>2) return 7;
      validateLane(target,param,value,curve);
      if(prior&&(key[0]<prior[0]||(key[0]===prior[0]&&(key[1]<prior[1]||(key[1]===prior[1]&&key[2]<=prior[2]))))) return 6;
      prior=key; void ramp;
    }
    if(extended) {
      const valid=(offset,lo,hi,def)=>{const v=b.readFloatLE(o+offset);return v===def||(v>=lo&&v<=hi)};
      for(let i=0;i<C+reserved;i++,o+=32) {
        const route=b.readUInt32LE(o);
        if(route!==0xffffffff && (route>=reserved||route<=i-C)) return 7;
        if(i<C) {
          if(!valid(4,0,5,-1)||!valid(8,0,5,-1)||!valid(12,0,1,-1)||!valid(16,0,5,-1)||!valid(20,0,2)||!valid(24,0,.9)||!valid(28,0,1)) return 7;
        } else if(b.readUInt32LE(o+4)>1||!valid(8,0,4)||!valid(12,-1,1)||!valid(16,-60,0)||!valid(20,1,20)||!valid(24,20,20000,0)||!valid(28,0,1)) return 7;
      }
    }
  } catch { return 7; }
  return 0;
}

export async function renderHmp2(wasm, packed, {outFrames, stem=-1, sampleRate=48000}={}) {
  const b=Buffer.from(packed);
  if (validateHmp2(b)!==0) throw new Error(`invalid HMP2 (code ${validateHmp2(b)})`);
  const frames=outFrames ?? b.readUInt32LE(12);
  if(frames!==b.readUInt32LE(12)||!Number.isInteger(frames)) throw new Error('outFrames must equal HMP2 frames');
  const channels=b.readUInt16LE(20);
  if(!Number.isInteger(stem)||stem < -1||stem>=channels) throw new Error('stem out of range');
  const memory=wasm.memory ?? wasm.exports?.memory;
  const render=wasm.render_project ?? wasm.exports?.render_project;
  if(!memory||!render) throw new Error('wasm must expose memory and render_project');
  const api = wasm.exports ?? wasm;
  const allocated = [];
  let cursor = api.__heap_base?.value ?? 1024;
  function alloc(size) {
    if (api.blood_alloc) {
      const ptr = api.blood_alloc(size, 16);
      if (!ptr) throw new Error('WASM allocation failed');
      allocated.push([ptr, size]);
      return ptr;
    }
    const ptr = Math.ceil(cursor / 16) * 16;
    cursor = ptr + size;
    if (cursor > memory.buffer.byteLength) memory.grow(Math.ceil((cursor-memory.buffer.byteLength)/65536));
    return ptr;
  }
  try {
    const bp = alloc(b.length), op = alloc(frames * 8);
    new Uint8Array(memory.buffer,bp,b.length).set(b);
    const code=render(bp,b.length,op,frames*2,sampleRate,stem);
    if(code!==0) throw Object.assign(new Error(`render_project returned ${code}`),{code});
    const pcm = new Float32Array(memory.buffer,op,frames*2).slice();
    if (!pcm.every(Number.isFinite)) throw new Error('non-finite DSP output');
    return pcm;
  } finally {
    // Blood >= 0.0.27 rejects frees after a trap; never mask the original error.
    for (const [ptr,size] of allocated.reverse()) {
      try { api.blood_free?.(ptr,size); } catch {}
    }
  }
}

export function encodeWavStereo(pcm, sampleRate=48000) {
  if(!(pcm instanceof Float32Array)||pcm.length%2) throw new TypeError('pcm must be interleaved stereo Float32Array');
  const b=Buffer.alloc(44+pcm.length*2); b.write('RIFF',0); b.writeUInt32LE(b.length-8,4); b.write('WAVEfmt ',8);
  b.writeUInt32LE(16,16); b.writeUInt16LE(1,20); b.writeUInt16LE(2,22); b.writeUInt32LE(sampleRate,24);
  b.writeUInt32LE(sampleRate*4,28); b.writeUInt16LE(4,32); b.writeUInt16LE(16,34); b.write('data',36); b.writeUInt32LE(pcm.length*2,40);
  for(let i=0;i<pcm.length;i++) { const x=Number.isFinite(pcm[i])?Math.max(-1,Math.min(1,pcm[i])):0; b.writeInt16LE(Math.sign(x)*Math.round(Math.abs(x)*32767),44+i*2); }
  return b;
}
