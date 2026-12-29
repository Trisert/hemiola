import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {copyFileSync,mkdtempSync,readFileSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
const build = resolve(process.argv[2]);
const cwd = mkdtempSync(join(tmpdir(),'hem-mcp-'));
const exe = join(build,'hem-blood');
for (const name of ['daw.js','strudel.js','converter.js']) copyFileSync(join(build,name),join(cwd,name));
const file = fileURLToPath(new URL('./stereo.js',import.meta.url));
const source = readFileSync(file,'utf8');
const requests = [
  {id:1,method:'initialize',params:{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'test',version:'1'}}},
  {method:'notifications/initialized'},
  {id:2,method:'tools/list',params:{}},
];
let next = 3;
function call(name,args={}) {
  const id = next++;
  requests.push({id,method:'tools/call',params:{name,arguments:{session:'a',...args}}});
  return id;
}
const first = call('song_script',{source,rev:0});
const save = call('song_snapshot_save',{label:'take "A"'});
const list = call('song_snapshot_list');
const sessions = call('session_list');
const stale = call('song_script',{source,rev:0});
const bad = call('song_script',{source:'throw new Error("test")',rev:1});
const wrong = call('song_script',{source,sourceHash:'bad'});
const status = call('song_status');
const other = call('song_status',{session:'b'});
const tempo = {find:'tempo: 123',replace:'tempo: 132'};
const missingRev = call('song_patch',{edits:[tempo]});
const ambiguous = call('song_patch',{rev:1,edits:[{find:'p.',replace:'q.'}]});
const overlap = call('song_patch',{rev:1,edits:[tempo,{find:'123',replace:'140'}]});
const invalid = call('song_patch',{rev:1,edits:[{find:'tempo: 123',replace:'tempo: )'}]});
const change = call('song_patch',{rev:1,edits:[tempo,{find:'Stereo probe',replace:'Prova è'}]});
const edited = call('song_source');
const restore = call('song_snapshot_restore',{id:'1',rev:2});
const check = call('song_source');
const render = call('song_render');
const input = requests.map(r=>JSON.stringify({jsonrpc:'2.0',...r})).join('\n')+'\n';
const replies = execFileSync(exe,['mcp'],{cwd,input,timeout:60000,encoding:'utf8'}).trim().split('\n').map(s=>JSON.parse(s));
const result = id => replies.find(r=>r.id===id).result;
const value = id => result(id).content[0].text;
assert.equal(result(2).tools.length,9);
assert.deepEqual(JSON.parse(value(list)),[{id:'1',label:'take "A"'}]);
assert.deepEqual(JSON.parse(value(sessions)),['a']);
assert.equal(JSON.parse(value(first)).rev,1);
assert.equal(JSON.parse(value(save)).id,'1');
for (const id of [stale,bad,wrong,other,missingRev,ambiguous,overlap,invalid]) assert.equal(result(id).isError,true);
assert.equal(value(edited),source.replace(tempo.find,tempo.replace).replace('Stereo probe','Prova è'));
assert.equal(JSON.parse(value(status)).rev,1);
assert.equal(JSON.parse(value(change)).rev,2);
assert.equal(JSON.parse(value(restore)).rev,3);
assert.equal(JSON.parse(value(restore)).sourceHash,createHash('sha256').update(source).digest('hex').slice(0,12));
assert.equal(value(check),source);
assert.equal(value(render),'render.wav');
const audio = readFileSync(join(cwd,'render.wav'));
assert.equal(audio.toString('ascii',0,4),'RIFF');
assert.equal(audio.readUInt16LE(22),2);
assert.equal(audio.readUInt32LE(24),48000);
assert.equal(audio.length,44+187317*4);
execFileSync(exe,['render',file],{cwd,timeout:30000});
assert.ok(audio.equals(readFileSync(join(cwd,'render.wav'))));
// Verify PCM16 rounding against the raw stereo render, including negative ties.
const program = join(cwd,'program.js');
writeFileSync(program,readFileSync(join(build,'daw.js'),'utf8')+'\n'+source+'\nreturn daw.toIR();');
execFileSync(exe,[program],{cwd,timeout:30000});
const raw = readFileSync(join(cwd,'stereo.f32le'));
assert.equal(raw.length,187317*8);
for(let i=0;i<raw.length/4;i++){
  const x = Math.fround(Math.max(-1,Math.min(1,raw.readFloatLE(i*4)))*32767);
  const expected = Math.sign(x)*Math.floor(Math.abs(x)+0.5);
  assert.ok(audio.readInt16LE(44+2*i)===expected,`PCM16 mismatch at ${i}`);
}
console.log('MCP guard/rollback/restore and CLI WAV match:',cwd);
