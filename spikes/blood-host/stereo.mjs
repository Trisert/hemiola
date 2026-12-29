// Test-only differential runner. The Blood binary never loads the oracle.
import assert from 'node:assert/strict';
import {execFileSync, spawnSync} from 'node:child_process';
import {mkdtempSync, readFileSync, readdirSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {resolve, join} from 'node:path';
import {fileURLToPath} from 'node:url';
const here = fileURLToPath(new URL('.', import.meta.url));
const text = path => readFileSync(join(here, path), 'utf8');
const binary = resolve(process.argv[2]);
const oracle = resolve(process.argv[3]);
const guest = text('../../rust/guest/daw-guest.js').replace(
  'for (i = 1, j = 1;i < descriptions.length;',
  'i = 1; for (j = 1;i < descriptions.length;');
const prefix = `${guest}\n${text('../../shared/daw.js')}\nconst daw = createDaw();\n`;
const script = text('stereo.js');
const run = (source, status) => {
  const cwd = mkdtempSync(join(tmpdir(), 'hem48-'));
  writeFileSync(join(cwd, 'program.js'), source);
  const result = spawnSync(binary, ['program.js'], {cwd, encoding:'utf8', timeout:30000});
  assert.equal(result.status, status, `${cwd}: ${result.stderr} ${result.stdout.slice(0,300)}`);
  if (status) assert.deepEqual(readdirSync(cwd), ['program.js']);
  return {cwd, ir:JSON.parse(result.stdout)};
};
let baseline;
for (const bypass of [false,true]) {
  const src = script.replace('bypassComp: false', `bypassComp: ${bypass}`);
  const {cwd,ir} = run(`${prefix}${src}\nreturn daw.toIR();`,0);
  writeFileSync(join(cwd,'project.js'),src);
  const ref = JSON.parse(execFileSync(oracle,[join(cwd,'project.js')],{encoding:'utf8'}));
  assert.deepEqual(ir,ref.ir);
  const read = name => readFileSync(join(cwd,name));
  const plan = read('plan.hmp2');
  assert.equal(plan.toString('ascii',0,4),'HMP2');
  assert.equal(plan.readUInt16LE(4),1);
  assert.equal(plan.readUInt16LE(6),bypass ? 3 : 1);
  assert.equal(plan.readUInt32LE(24),10);
  assert.equal(read('plan.b3').toString('hex'),ref.packed);
  const raw = read('stereo.f32le');
  assert.equal(raw.length,ref.frames*8);
  assert.equal(read('stereo.b3').toString('hex'),ref.pcm);
  console.log({cwd,bypass,frames:ref.frames,pcm:ref.pcm});
  if (!bypass) baseline = {ir,pcm:ref.pcm};
  else assert.notEqual(ref.pcm,baseline.pcm);
}
for (const [status, mutate] of [
  [20, ir => ir.automation.push({})],
  [21, ir => ir.meta.timeSig = [3,4]],
  [22, ir => ir.mixer.master.bypassComp = 'true'],
  [22, ir => ir.mixer.sends.push({})],
  [23, ir => ir.channels[0].preset = 'unknown'],
  [23, ir => ir.channels[1].id = ir.channels[0].id],
  [24, ir => ir.playlist[0].repeat = 65536],
  [24, ir => ir.playlist[0].pattern = 'missing'],
  [25, ir => ir.patterns.phrase.notes[0].ch = 'missing'],
  [25, ir => ir.patterns.phrase.notes[0].dur = 0],
]) {
  const ir = structuredClone(baseline.ir);
  mutate(ir);
  run(`return ${JSON.stringify(ir)};`,status);
}
console.log('Stereo comparison and rejection checks passed');
