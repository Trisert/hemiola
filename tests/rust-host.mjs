#!/usr/bin/env node
// Verify Rust host parity with the Node runtime for the demo song.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { run } from '../runtime/src/run.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const bin = path.join(root, 'rust/target/debug/hem-rs');
if (!fs.existsSync(bin)) {
  console.error('missing ' + bin + ' — run `cargo build` in rust/ first');
  process.exit(1);
}
function exe(args) {
  const r = spawnSync(bin, args, { cwd: root, encoding: 'utf8', timeout: 30000 });
  if (r.status !== 0) throw new Error(`hem-rs ${args.join(' ')} failed: ${r.stderr}`);
  return r.stdout;
}
const demo = path.join(root, 'runtime/examples/demo-song.js');
const nodeSong = await run(fs.readFileSync(demo, 'utf8'));
const rustSong = JSON.parse(exe(['events', demo, '--format', 'json']));
function canon(song) {
  return JSON.stringify({
    title: song.title, tempo: song.tempo, durationSec: song.durationSec,
    events: song.events.map((e) => [e.start, e.dur, e.freq, e.gain, e.timbre, e.track]),
  });
}
if (canon(nodeSong) !== canon(rustSong)) throw new Error('Rust Song JSON differs from Node runtime');
if (rustSong.events.length !== 124) throw new Error('expected 124 events, got ' + rustSong.events.length);
console.log('events parity OK', rustSong.events.length);

const outWav = '/tmp/opencode/hem-rust-test.wav';
const report = JSON.parse(exe(['render', demo, '-o', outWav]));
if (report.sampleRate !== 48000 || report.frames !== 384000 || !(report.peak > 0.9) || !fs.existsSync(outWav)) {
  throw new Error('bad Rust render report: ' + JSON.stringify(report));
}
if (!report.tracks.includes('lead') || report.events !== 124) throw new Error('bad render tracks/events');
console.log('render OK', JSON.stringify({ events: report.events, frames: report.frames, peak: report.peak, rms: report.rms, renderMs: report.renderMs }));

const doc = JSON.parse(exe(['doctor']));
if (!doc.ok || doc.engine !== 'blood-native' || doc.runtime !== 'psychoscript-rust' || doc.demo.events !== 124) {
  throw new Error('bad doctor report');
}
console.log('doctor OK');
console.log('RUST HOST PASSED');
