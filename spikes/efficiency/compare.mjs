// Compare two Linux CLI builds, alternating order. No daemon or existing output files.
import {spawnSync, execFileSync} from 'node:child_process';
import {mkdtempSync, rmSync, readFileSync, unlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';

const [base, candidate, ...songs] = process.argv.slice(2);
const runs = Number(process.env.RUNS ?? 4);
if (!songs.length || !Number.isInteger(runs) || runs < 1 || runs > 100) {
  throw Error('Usage: RUNS=4 node compare.mjs baseline-hem candidate-hem project.js ...');
}
const dir = mkdtempSync(join(tmpdir(), 'hem-measure-'));
const meter = join(dir, 'meter'), out = join(dir, 'take.wav');
const hashes = new Map();
try {
  execFileSync('cc', ['-O2', fileURLToPath(new URL('meter.c', import.meta.url)), '-o', meter]);
  for (let pass = 0; pass < runs; ++pass) {
    for (const song of songs) {
      for (const variant of pass % 2 ? ['candidate', 'base'] : ['base', 'candidate']) {
        const hem = variant === 'base' ? base : candidate;
        const r = spawnSync(meter, [hem, 'render', song, '-o', out], {encoding:'utf8',maxBuffer:16777216});
        if (r.error || r.status) throw r.error ?? Error(r.stderr || 'render failed');
        const [wall, cpu, kib] = r.stderr.trim().split('\n').at(-1).split(' ').map(Number);
        const {durationSec, events, compileMs, renderMs} = JSON.parse(r.stdout);
        const hash = createHash('sha256').update(readFileSync(out)).digest('hex');
        unlinkSync(out);
        const equal = !hashes.has(song) || hashes.get(song) === hash;
        hashes.set(song, hashes.get(song) ?? hash);
        console.log(JSON.stringify({pass, song, variant, wall, cpu, rssMiB:kib/1024, durationSec, events, compileMs, renderMs, hash, equal}));
        if (!equal) process.exitCode = 1;
      }
    }
  }
} finally { rmSync(dir, {recursive:true, force:true}); }
