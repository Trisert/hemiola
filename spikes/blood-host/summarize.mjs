// Convert the raw wait4 results to a compact Markdown table.
import {readFileSync} from 'node:fs';
import {basename} from 'node:path';
import assert from 'node:assert/strict';
const rows = JSON.parse(readFileSync(process.argv[2],'utf8'));
const median = data => {
  const a = [...data].sort((a,b)=>a-b);
  return (a[Math.floor((a.length-1)/2)]+a[Math.floor(a.length/2)])/2;
};
const ms = n => n===null?'—':n.toFixed(1);
const mib = n => n===null?'—':(n/1024).toFixed(2);
const ratio = (a,b) => a===null||b===null?'—':(a/b).toFixed(2)+'×';
const files = [...new Set(rows.map(r=>r.file))];
assert.equal(files.length,4);
console.log('| Input | Host | Cold ms | CPU ms | Peak RSS MiB | Warm ms | Batch peak MiB |');
console.log('|---|---|---:|---:|---:|---:|---:|');
const ratios = [];
for (const file of files) {
  const data = rows.filter(r=>r.file===file);
  const values = [];
  for (const host of ['Rust','Blood']) {
    const cold = data.filter(r=>r.host===host && r.runs===1);
    const batches = data.filter(r=>r.host===host && r.runs===6);
    assert.equal(cold.length,6);
    assert.equal(batches.length,2);
    for (const r of [...cold,...batches]) {
      if (r.error!==undefined) {
        console.error(file,host,r.runs,r.pair,r.error);
        process.exitCode = 1;
        continue;
      }
      assert.deepEqual(r.hashes,data.find(x=>x.hashes).hashes);
      assert.ok(r.ms>0 && r.cpu_ms>0 && r.rss_kib>0);
      assert.equal(r.warm.length,r.runs-1);
    }
    const complete = rows => rows.every(r=>r.error===undefined);
    const elapsed = complete(cold)?median(cold.map(r=>r.ms)):null;
    const cpu = complete(cold)?median(cold.map(r=>r.cpu_ms)):null;
    const rss = complete(cold)?median(cold.map(r=>r.rss_kib)):null;
    const warm = complete(batches)?median(batches.flatMap(r=>r.warm)):null;
    const peak = complete(batches)?median(batches.map(r=>r.rss_kib)):null;
    values.push([elapsed,cpu,rss,warm]);
    console.log(`| ${basename(file)} | ${host} | ${ms(elapsed)} | ${ms(cpu)} | ${mib(rss)} | ${ms(warm)} | ${mib(peak)} |`);
  }
  ratios.push([basename(file),...values[1].map((x,i)=>ratio(x,values[0][i]))]);
}
console.log('\nBlood / Rust (below 1 means lower cost):\n');
console.log('| Input | Cold time | CPU | Cold peak RSS | Warm time |\n|---|---:|---:|---:|---:|');
for (const row of ratios) console.log('| '+row.join(' | ')+' |');
