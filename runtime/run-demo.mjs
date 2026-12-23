#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { run } from './src/run.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const source = fs.readFileSync(path.join(here, 'examples/demo-song.js'), 'utf8');
const song = await run(source);
let errors = [];
if (!song.title || typeof song.title !== 'string') errors.push('missing title');
if (!(song.tempo > 0)) errors.push('bad tempo');
if (!(song.durationSec > 0)) errors.push('bad durationSec');
if (!Array.isArray(song.events) || song.events.length === 0) errors.push('no events');
let lastStart = -1;
const timbres = new Set();
const trackCounts = {};
for (const ev of song.events) {
  if (!(ev.start >= 0 && ev.start < song.durationSec + 1e-6)) errors.push('bad start ' + ev.start);
  if (!(ev.dur > 0 && ev.dur <= song.durationSec + 1e-6)) errors.push('bad dur ' + ev.dur);
  if (!(ev.gain > 0 && ev.gain <= 2)) errors.push('bad gain ' + ev.gain);
  if (!Number.isFinite(ev.freq) || ev.freq < 0) errors.push('bad freq ' + ev.freq);
  if (![0, 1, 2, 3].includes(ev.timbre)) errors.push('bad timbre ' + ev.timbre);
  if (ev.start < lastStart - 1e-9) errors.push('events not sorted');
  lastStart = ev.start;
  timbres.add(ev.timbre);
  trackCounts[ev.track] = (trackCounts[ev.track] || 0) + 1;
}
console.log(JSON.stringify({ title: song.title, tempo: song.tempo, durationSec: song.durationSec, events: song.events.length, trackCounts, timbres: [...timbres] }));
if (errors.length) {
  console.error('INVALID:', errors.slice(0, 10));
  process.exit(1);
}
fs.writeFileSync(path.join(here, 'song.json'), JSON.stringify(song, null, 2));
console.log('runtime demo PASSED; wrote runtime/song.json');
