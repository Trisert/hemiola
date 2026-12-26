#!/usr/bin/env bun
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
function run(args) {
  const r = spawnSync(process.env.HEM_BIN || path.join(root, 'rust/target/release/hem'), [...args], { cwd: root, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`hem ${args.join(' ')} failed: ${r.stderr}`);
  return r.stdout;
}
const scratch = fs.mkdtempSync(path.join(process.env.TMPDIR || "/tmp", "hem-cli-"));
process.on("exit", () => fs.rmSync(scratch, { recursive: true, force: true }));

const doc = JSON.parse(run(['doctor']));
if (!doc.ok) throw new Error('doctor not ok: ' + JSON.stringify(doc));
console.log('doctor ok');
const guide = run(['guide', 'start']);
if (!guide.includes('Hemiola') || !guide.includes('hem render')) throw new Error('guide start bad');
const desc = run(['describe', 'render']);
if (!desc.includes('hem render')) throw new Error('describe render bad');
console.log('guide/describe ok');

const scaffold = run(['scaffold', path.join(scratch, 'song.js')]).trim();
if (!fs.existsSync(scaffold)) throw new Error('scaffold missing');

const ev = JSON.parse(run(['events', scaffold, '--format', 'summary']));
if (!(ev.events > 0)) throw new Error('no events');
console.log('events', ev.events, ev.tracks);

const wav = path.join(scratch, 'song.wav');
const rep = JSON.parse(run(['render', scaffold, '-o', wav, '--json', path.join(scratch, 'song.json')]));
if (rep.sampleRate !== 48000 || !(rep.peak > 0.05) || !fs.existsSync(wav)) throw new Error('bad render report');
console.log('render', JSON.stringify({ events: rep.events, frames: rep.frames, peak: rep.peak, rms: rep.rms, ms: rep.renderMs }));

const an = JSON.parse(run(['analyze', wav]));
if (an.channels !== 1 || an.sampleRate !== 48000 || !(an.peak > 0.05)) throw new Error('bad analyze');
console.log('analyze', JSON.stringify({ durationSec: an.durationSec, peakDb: an.peakDb, rmsDb: an.rmsDb, silentPct: an.silentPct }));
console.log('CLI PASSED');
