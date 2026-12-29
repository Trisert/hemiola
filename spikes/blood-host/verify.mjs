// Test driver only. The standalone executable runs the VM, packing and DSP.
import { mkdtempSync, readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { resolve, join } from 'node:path';
import { tmpdir } from 'node:os';
import { isDeepStrictEqual } from 'node:util';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../../', import.meta.url));
const text = path => readFileSync(join(root, path), 'utf8');
const binary = resolve(process.argv[2]);
// The pinned Blood parser rejects this comma expression in a for initializer.
// Apply only to the bundled parser, never to the user's script.
const guest = text('rust/guest/strudel-guest.js').replace(
  'for (i = 1, j = 1;i < descriptions.length;',
  'i = 1; for (j = 1;i < descriptions.length;');
for (const [source, code] of [
  ['return {durationSec:13,events:[]}', 7],
  ['return {durationSec:1}', 8],
  ['return {durationSec:1,events:Array(1025).fill({})}', 9],
  ['return {durationSec:1,events:[{start:-1,dur:1}]}', 10],
]) {
  const dir = mkdtempSync(join(tmpdir(), 'hem47-reject-'));
  writeFileSync(join(dir, 'song.js'), source);
  const r = spawnSync(binary, ['song.js'], { cwd: dir, timeout: 10000 });
  if (r.status !== code || readdirSync(dir).length !== 1) {
    console.error('expected rejection', code, 'got', r.status, dir);
    process.exitCode = 1;
  }
}
const fixtures = 'tests/issue-40/fixtures';
const cases = readdirSync(join(root, fixtures)).filter(x => x.endsWith('.js')).sort();
if (cases.length !== 9) throw Error('expected nine reference scripts');
for (const name of cases) {
  const dir = mkdtempSync(join(tmpdir(), 'hem47-'));
  const source = [guest, 'const __sb_builtinArc = Pattern.prototype.queryArc;', text(`${fixtures}/${name}`),
    text('rust/src/converter.js')].join('\n');
  writeFileSync(join(dir, 'song.js'), source);
  const result = spawnSync(binary, ['song.js'], {
    cwd: dir, timeout: 30000, maxBuffer: 4000000, encoding: 'utf8',
  });
  if (result.status !== 0) {
    console.error(name, dir, result.status, result.signal, result.error?.message,
      (result.stderr + result.stdout).slice(0, 360));
    process.exitCode = 1;
    continue;
  }
  const ref = JSON.parse(text(`tests/issue-40/${name.replace(/js$/, 'json')}`));
  const song = JSON.parse(result.stdout);
  const hash = file => readFileSync(join(dir, file)).toString('hex');
  const checks = {
    song: isDeepStrictEqual(song, ref.song),
    packed: hash('events.b3') === ref.packed,
    pcm: hash('mono.b3') === ref.pcm,
    frames: readFileSync(join(dir, 'mono.f32le')).length === ref.frames * 4,
  };
  console.log(name, song.events.length, checks, dir);
  if (!Object.values(checks).every(Boolean)) process.exitCode = 1;
}
