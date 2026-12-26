// Run from the repo root with ffmpeg and a release hem. Measure noise-on minus
// noise-off before mastering, so the limiter cannot create difference tones.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'h9-'));
const env = {...process.env, HEMIOLA_ROOT: process.cwd(), HEMIOLA_SAMPLES: dir,
  SB_DAEMON_SOCK: join(dir, 'd.sock')};
const hem = env.HEM_BIN || resolve('rust/target/release/hem');
const run = (bin, args) => execFileSync(bin, args, {env, timeout: 30000});
const n = 24000;

function plane(file, noise) {
  const src = join(dir, `${file}-${noise}.js`);
  writeFileSync(src, `// @hemiola 2
const p = daw.project({tempo:120,bars:1,durationSec:1});
p.channel('x',{preset:'bell',sampler:{spectral:'${file}',side:'left',noise:${noise}}});
p.clip(p.pattern('probe',{bars:1}).notes('x',[{beat:0,dur:2,note:'c4',vel:1}]),{bar:0});`);
  run(hem, ['pack',src,'--strict','-o',src+'.hmp2']);
  const b = readFileSync(src+'.hmp2');
  assert.equal(b.readUInt16LE(4), 1);
  assert.equal(b.readUInt32LE(20), 1);
  assert.equal(b.readUInt32LE(24) + b.readUInt32LE(28), 0);
  assert.equal(b[6] & 12, 4);
  const offset = b.readUInt32LE(160);
  assert.equal(offset, 164);
  return Float64Array.from({length:n}, (_,i) => b.readFloatLE(offset+4*(i+12000)));
}

// Half-second interior, periodic Hann, 2 Hz bins, mean square normalized by
// window power. DC is counted once; positive frequencies include their mirrors.
function power(x) {
  const y = x.map((v,i) => v*(0.5-0.5*Math.cos(2*Math.PI*i/n)));
  const bands = [0,0];
  for (let k=0;k<225;k++) {
    const coef = 2*Math.cos(2*Math.PI*k/n);
    let a=0,b=0;
    for (const v of y) [a,b]=[v+coef*a-b,a];
    bands[k<45?0:1] += (k?2:1)*Math.max(0,a*a+b*b-coef*a*b)/(n*n*0.375);
  }
  return bands;
}

try {
  const residual = [];
  for (const hz of [50,180,85]) {
    // Four stronger peaks occupy the four available slots; the probe is residual.
    const expr = [700,1200,2000,3100,hz].map(f =>
      `${f===hz?0.04:0.14}*sin(2*PI*${f}*t)`).join('+');
    const wav = join(dir,`${hz}.wav`), file = `${hz}.hsp`;
    run(env.FFMPEG || 'ffmpeg',['-v','error','-f','lavfi','-i',`aevalsrc=${expr}:s=24000:d=1`,wav]);
    run(process.execPath,[env.ANALYZER || 'scripts/analyze-partials.mjs',wav,join(dir,file),'4']);
    const off = plane(file,0), on = plane(file,0.6);
    const delta = power(on.map((v,i) => v-off[i]));
    residual.push(delta);
    console.log({hz, bandsHz:['0–90','90–450'],off:power(off),on:power(on),delta});
    if (hz<90) {
      run(process.execPath,[env.ANALYZER || 'scripts/analyze-partials.mjs',wav,join(dir,'tracked.hsp'),'8']);
      const tracked = plane('tracked.hsp',0);
      assert(power(tracked)[0]>1e-5,'tracked bass must survive');
      const leak = power(plane('tracked.hsp',0.6).map((v,i)=>v-tracked[i]))[1];
      assert(leak<1e-7,`tracked ${hz} Hz leaked ${leak} into noise`);
      rmSync(join(dir,'tracked.hsp'));
    }
  }
  assert(residual[1][1]>1e-7,'missing in-band residual');
  assert(residual[0][1]<0.01*residual[1][1],'sub-90 Hz energy leaked into band 0');
  // An untracked 85 Hz tone overlaps the cutoff in a 100 ms Hann window.
  assert(residual[2][1]<0.25*residual[1][1],'excessive near-edge leakage');
} finally {
  rmSync(dir,{recursive:true,force:true});
}
