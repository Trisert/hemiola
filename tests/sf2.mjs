import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

test('SoundFont export, patch selection, repeatability and missing program',t=>{
  const dir=mkdtempSync(join(tmpdir(),'hem-sf2-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  execFileSync(process.execPath,['scripts/export-sf2.mjs',join(dir,'test.sf2')]);
  function render(bank,program){
    const src=join(dir,'test.js'), wav=join(dir,'out.wav');
    writeFileSync(src,`// @hemiola 2
const p=daw.project({title:'SF2',tempo:120,bars:1})
p.channel('keys',{sampler:{sf2:'test.sf2',bank:${bank},program:${program}}})
p.pattern('one',{bars:1}).notes('keys',[{beat:0,dur:2,note:'c5',vel:0.8}])
p.clip('one',{bar:0})
p`);
    execFileSync(process.env.HEM_BIN||'rust/target/release/hem',['render',src,'-o',wav],{env:{...process.env,HEMIOLA_SAMPLES:dir},stdio:'pipe'});
    return readFileSync(wav).subarray(44);
  }
  const piano=render(0,0);
  assert(piano.some(x=>x));
  assert(piano.equals(render(0,0)));
  assert(!piano.equals(render(1,0)));
  assert.throws(()=>render(1,127),/unknown SF2 preset/);
});
