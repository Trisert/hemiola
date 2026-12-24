import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as P from '../web/project.js';
import { encodeWav, SR } from '../web/engine.js';

// Synthetic timing fixtures, independent of the runtime and audio device.
const hit = { track: 'test', timbre: 2, start: 128.997, dur: 0.001, gain: 0.25, freq: 0 };
const input = { tempo: 120, durationSec: 129, events: [hit, { ...hit, start: 128.998 }] };

test('last partial bar and overlapping rack hits survive import in both modes', () => {
  const project = P.songToProject(input);
  assert.equal(project.bars, 65);
  for (const mode of ['song', 'pat']) {
    const song = P.buildSong(project, mode, project.patterns[0]);
    assert.equal(song.durationSec, input.durationSec);
    assert.deepEqual(song.events, input.events);
  }
  project.tempo = 60;
  assert.equal(P.buildArrangementSong(project).durationSec, 258);
});

test('final step of bar 65 can be edited without duplicating placements', () => {
  const project = P.songToProject({ ...input, durationSec: 130, events: [{ ...hit, start: 129.999 }] });
  const [ch] = project.channels;
  const [pat] = project.patterns;
  assert.equal(P.placePattern(project, pat.id, 0), null);
  assert.equal(P.buildArrangementSong(project).events.length, 1);
  P.toggleStep(project, pat, ch, 65 * 16 - 1);
  assert.equal(P.buildArrangementSong(project).events.length, 0);
});

test('short notes retain duration and mixer zero silences them', () => {
  const project = P.songToProject({ ...input, events: [{ ...hit, timbre: 1, freq: 442 }] });
  assert.equal(P.buildArrangementSong(project).events[0].dur, hit.dur);
  assert.equal(P.buildArrangementSong(project).events[0].freq, 442);
  project.channels[0].gain = 0;
  assert.equal(P.buildArrangementSong(project).events.length, 0);
});

test('WAV has the full frame count', async () => {
  const frames = input.durationSec * SR;
  const wav = encodeWav(new Float32Array(frames));
  assert.equal(wav.size, 44 + frames * 2);
  assert.equal(new DataView(await wav.slice(40, 44).arrayBuffer()).getUint32(0, true), frames * 2);
});
