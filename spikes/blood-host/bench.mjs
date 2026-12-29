import {spawnSync} from 'node:child_process';
import {mkdtempSync,readFileSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
const [measure,rust,blood] = process.argv.slice(2).map(p=>resolve(p));
const root = fileURLToPath(new URL('../..',import.meta.url));
const text = name => readFileSync(join(root,name),'utf8');
const out = mkdtempSync(join(tmpdir(),'compare-'));
console.error('Results:',out);
const median = a => {
  const sorted = a.slice().sort((x,y)=>x-y);
  return (sorted[Math.floor((a.length-1)/2)]+sorted[Math.floor(a.length/2)])/2;
};
const results = [];
const save = () => writeFileSync(join(out,'runs.json'),JSON.stringify(results,null,2));
for (const [file,v2] of [['spikes/blood-host/stereo.js',true],['examples/v2-headless.js',true],
    ['tests/issue-40/fixtures/08-demo-120.js',false],['tests/issue-40/fixtures/09-demo-100.js',false]]) {
  const guest = text(`rust/guest/${v2?'daw':'strudel'}-guest.js`).replace(
    'for (i = 1, j = 1;i < descriptions.length;', 'i = 1; for (j = 1;i < descriptions.length;');
  const program = [guest, ...(v2?[text('shared/daw.js'),'const daw = createDaw();']:['const __sb_builtinArc = Pattern.prototype.queryArc;']),
    text(file), v2?'return daw.toIR();':text('rust/src/converter.js')].join('\n');
  const source = join(out,'program.js');
  writeFileSync(source,program);
  const rows = [];
  let baseline;
  for (const runs of [1,6]) {
    for (let pair=0;pair<(runs===1?6:2);pair++) {
      for (const host of (pair%2?['Blood','Rust']:['Rust','Blood'])) {
        const cwd = mkdtempSync(join(out,host+'-'));
        const args = host==='Rust' ? [rust,join(root,file)] : [blood,source];
        const child = spawnSync(measure,[...args,String(runs)],{
          cwd,encoding:'utf8',stdio:['ignore','pipe','pipe'],
        });
        if (child.status !== 0) {
          console.error(`${file}: ${host} failed in ${cwd}: ${child.stderr.slice(-400)}`);
          results.push({file,host,runs,pair,error:child.stderr.slice(-400)});
          save();
          process.exitCode = 1;
          continue;
        }
        const stats = JSON.parse(child.stdout);
        const times = [...child.stderr.matchAll(/^run \d+ (\d+)$/gm)].map(m=>Number(m[1])/1e6);
        if (runs>1) assert.equal(times.length,runs);
        stats.warm = times.slice(1);
        const hashes = (v2?['plan','stereo']:['events','mono']).map(n=>readFileSync(join(cwd,n+'.b3')).toString('hex'));
        baseline ??= hashes;
        assert.deepEqual(hashes,baseline,`${file}: ${host} outputs differ in ${cwd}`);
        const row = {file,host,runs,pair,...stats,hashes};
        rows.push(row);
        results.push(row);
        save();
      }
    }
    for (const host of ['Rust','Blood']) {
      const subset = rows.filter(r=>r.host===host && r.runs===runs);
      if (subset.length !== (runs===1?6:2)) {
        console.error(file,host,runs,'incomplete; no median');
        continue;
      }
      console.log(file,host,runs, ...['ms','cpu_ms','rss_kib'].map(k=>median(subset.map(r=>r[k]))),
        runs>1?median(subset.flatMap(r=>r.warm)):'');
    }
  }
}
