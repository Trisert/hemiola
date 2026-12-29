// Linux: node isolate.mjs /path/to/measure /path/to/build
import {execFileSync} from 'node:child_process';
import {copyFileSync,mkdtempSync,readFileSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import assert from 'node:assert/strict';
const [measure,build] = process.argv.slice(2).map(p=>resolve(p));
const cwd = mkdtempSync(join(tmpdir(),'hem-rss-'));
const full = readFileSync(join(build,'daw.js'),'utf8');
const read = p => readFileSync(new URL(p,import.meta.url),'utf8');
const lean = read('../../shared/daw.js')+'\nconst daw = createDaw();\n';
const project = read('./stereo.js')+'\nreturn daw.toIR();';
const silent = '\nreturn {durationSec:0.01,events:[]};';
const cases = {
  minimal:silent, padded:' '.repeat(full.length)+silent,
  daw:lean+silent, bundled:full+silent,
  stereo:full+project, direct:lean+project,
};
const rows = [];
const hashes = new Map();
for(let pass=0;pass<3;pass++) {
  const keys = Object.keys(cases);
  for(const name of pass%2?keys.reverse():keys) {
    const stereo = ['direct','stereo'].includes(name);
    writeFileSync(join(cwd,'input.js'),cases[name]);
    const stats = JSON.parse(execFileSync(measure,[join(build,'hem-blood'),'input.js','1'],{cwd}));
    const digest = (stereo?['plan','stereo']:['events','mono']).map(k=>readFileSync(join(cwd,k+'.b3'),'hex'));
    if(hashes.has(stereo)) assert.deepEqual(digest,hashes.get(stereo));
    hashes.set(stereo,digest);
    rows.push({name,pass,...stats,digest});
    writeFileSync(join(cwd,'rss.json'),JSON.stringify(rows,null,2));
  }
}
console.log(cwd);
for(const name of Object.keys(cases)){
  const median = k=>rows.filter(r=>r.name===name).map(r=>r[k]).sort((a,b)=>a-b)[1];
  console.log(name,median('ms'),median('cpu_ms'),median('rss_kib'));
}
const render = source=>{
  writeFileSync(join(cwd,'project.js'),source);
  execFileSync(join(build,'hem-blood'),['render','project.js'],{cwd,timeout:30000});
  return readFileSync(join(cwd,'render.wav'));
};
for(const name of ['daw.js','daw-only.js']) copyFileSync(join(build,name),join(cwd,name));
const source = read('./stereo.js');
const direct = source.replace('// @hemiola 2','// @hemiola 2 daw-only');
const reference = render(source);
assert.ok(reference.equals(render(direct+'\nif (typeof strudel !== "undefined") throw Error("unexpected Strudel");')));
console.log('DAW-only CLI WAV matches bundled CLI');
