// tests/daw-dsl.mjs — Bun ESM tests for shared/daw.js (ProjectIR v1 builder DSL).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { performance } from 'node:perf_hooks';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const source = fs.readFileSync(path.join(root, 'shared/daw.js'), 'utf8');

// Load the plain script the same way a guest would: no ESM/CJS globals.
const loadDaw = () => new Function(source + '\nreturn createDaw();')();
const daw = loadDaw();

let passed = 0;
const check = (name, fn) => {
  fn();
  passed += 1;
  console.log('ok - ' + name);
};
const failMsg = (fn, re) => assert.throws(fn, (err) => err instanceof Error && re.test(err.message));

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const assertIROK = (ir) => {
  assert.deepEqual(Object.keys(ir), ['irVersion', 'meta', 'mixer', 'channels', 'patterns', 'playlist', 'automation']);
  assert.equal(ir.irVersion, 1);
  assert.deepEqual(Object.keys(ir.meta), ['title', 'tempo', 'timeSig', 'bars', 'durationSec', 'swing']);
  assert.equal(typeof ir.meta.title, 'string');
  assert.ok(isNum(ir.meta.tempo) && ir.meta.tempo > 0);
  assert.deepEqual(ir.meta.timeSig, [4, 4]);
  assert.ok(Number.isInteger(ir.meta.bars) && ir.meta.bars >= 1);
  assert.ok(isNum(ir.meta.durationSec) && ir.meta.durationSec > 0);
  assert.ok(isNum(ir.meta.swing) && ir.meta.swing >= 0 && ir.meta.swing <= 0.5);
  assert.ok(isNum(ir.mixer.master.gainDb) && isNum(ir.mixer.master.ceilingDb));
  for (const s of ir.mixer.sends) {
    assert.deepEqual(Object.keys(s), ['id', 'type', 'params']);
    assert.ok(['reverb', 'delay', 'chorus'].includes(s.type));
    assert.equal(typeof s.id, 'string');
    assert.ok(s.params && typeof s.params === 'object');
  }
  for (const b of ir.mixer.buses) {
    assert.deepEqual(Object.keys(b), ['id', 'gainDb', 'pan', 'insert']);
    assert.ok(isNum(b.gainDb) && isNum(b.pan));
    assert.ok(b.insert && typeof b.insert === 'object');
  }
  for (const ch of ir.channels) {
    assert.equal(typeof ch.id, 'string');
    assert.ok(isNum(ch.gainDb) && isNum(ch.pan));
    assert.ok(ch.sends && typeof ch.sends === 'object' && !Array.isArray(ch.sends));
    if (ch.preset !== undefined) assert.equal(typeof ch.preset, 'string');
    if (ch.synth !== undefined) assert.equal(typeof ch.synth, 'string');
    if (ch.params !== undefined) assert.ok(ch.params && typeof ch.params === 'object');
    if (ch.bus !== undefined) assert.ok(ir.mixer.buses.some((b) => b.id === ch.bus));
  }
  for (const name of Object.keys(ir.patterns)) {
    const p = ir.patterns[name];
    assert.deepEqual(Object.keys(p), ['bars', 'notes']);
    assert.ok(Number.isInteger(p.bars) && p.bars >= 1);
    assert.ok(Array.isArray(p.notes));
    for (const n of p.notes) {
      assert.deepEqual(Object.keys(n), ['ch', 'beat', 'dur', 'midi', 'freq', 'vel', 'accent']);
      assert.equal(typeof n.ch, 'string');
      assert.ok(isNum(n.beat) && n.beat >= 0);
      assert.ok(isNum(n.dur) && n.dur > 0);
      assert.ok(n.midi === null || isNum(n.midi));
      assert.ok(isNum(n.freq) && n.freq >= 0);
      assert.ok(isNum(n.vel) && n.vel >= 0 && n.vel <= 1);
      assert.equal(typeof n.accent, 'boolean');
    }
  }
  for (const c of ir.playlist) {
    assert.deepEqual(Object.keys(c), ['pattern', 'bar', 'repeat', 'transpose', 'gainDb', 'mute']);
    assert.ok(Object.prototype.hasOwnProperty.call(ir.patterns, c.pattern));
    assert.ok(Number.isInteger(c.bar) && c.bar >= 0);
    assert.ok(Number.isInteger(c.repeat) && c.repeat >= 1);
    assert.ok(Number.isInteger(c.transpose));
    assert.ok(isNum(c.gainDb));
    assert.equal(typeof c.mute, 'boolean');
  }
  for (const a of ir.automation) {
    assert.deepEqual(Object.keys(a), ['target', 'points']);
    assert.ok(a.points.length >= 1);
    for (let i = 0; i < a.points.length; i++) {
      const p = a.points[i];
      assert.ok(isNum(p.bar) && p.bar >= 0);
      assert.ok(isNum(p.val));
      if (p.curve !== undefined) assert.ok(['linear', 'exp', 'step'].includes(p.curve));
      if (i > 0) assert.ok(p.bar >= a.points[i - 1].bar);
    }
  }
};

check('source is a plain global script (no modules/DOM/timers/eval)', () => {
  assert.ok(!/\bimport\b/.test(source));
  assert.ok(!/\bexport\b/.test(source));
  assert.ok(!/\brequire\s*\(/.test(source));
  assert.ok(!/module\.exports/.test(source));
  assert.ok(!/\beval\s*\(/.test(source));
  assert.ok(!/setTimeout|setInterval|requestAnimationFrame/.test(source));
  assert.ok(!/\bdocument\b|\bwindow\b|\bnavigator\b/.test(source));
  assert.match(source, /function createDaw\(\)/);
});

check('utilities: noteToMidi, midiToFreq', () => {
  assert.equal(daw.noteToMidi('c4'), 60);
  assert.equal(daw.noteToMidi('C4'), 60);
  assert.equal(daw.noteToMidi('eb2'), 39);
  assert.equal(daw.noteToMidi('f#3'), 54);
  assert.equal(daw.noteToMidi('fs3'), 54);
  assert.equal(daw.noteToMidi('bb3'), 58);
  assert.equal(daw.noteToMidi('a4'), 69);
  assert.equal(daw.noteToMidi('c-1'), 0);
  assert.equal(daw.noteToMidi('60'), 60);
  assert.throws(() => daw.noteToMidi('h2'), /invalid note/);
  assert.throws(() => daw.noteToMidi(''), /invalid note/);
  assert.equal(daw.midiToFreq(69), 440);
  assert.ok(Math.abs(daw.midiToFreq(60) - 261.6255653) < 1e-6);
  assert.ok(Math.abs(daw.midiToFreq(81) - 880) < 1e-9);
  assert.throws(() => daw.midiToFreq(NaN), /finite number/);
  assert.throws(() => daw.midiToFreq('60'), /finite number/);
  // Two calls are independent.
  assert.notEqual(loadDaw(), daw);
});

check('channel mute and solo are optional boolean routing flags', () => {
  const p = daw.project({ title: 'Routing', tempo: 120, bars: 1 });
  p.channel('key', { synth: 'kick', mute: false, solo: true });
  const key = p.toIR().channels[0];
  assert.equal(key.mute, false);
  assert.equal(key.solo, true);
  assert.equal(key.params, undefined);
  assert.throws(() => p.channel('a', { mute: 0 }), /mute must be a boolean/);
  assert.throws(() => p.channel('b', { solo: 'yes' }), /solo must be a boolean/);
});

check('project meta defaults and validation', () => {
  const p = daw.project({ title: 'Base', tempo: 120, bars: 4 });
  const ir = p.toIR();
  assertIROK(ir);
  assert.equal(ir.meta.title, 'Base');
  assert.equal(ir.meta.tempo, 120);
  assert.deepEqual(ir.meta.timeSig, [4, 4]);
  assert.equal(ir.meta.bars, 4);
  assert.equal(ir.meta.durationSec, 8); // 4 bars * 4 beats * 60 / 120
  assert.equal(ir.meta.swing, 0);
  assert.deepEqual(ir.mixer, { master: { gainDb: 0, ceilingDb: -1 }, sends: [], buses: [] });
  assert.deepEqual(ir.channels, []);
  assert.deepEqual(ir.patterns, {});
  assert.deepEqual(ir.playlist, []);
  assert.deepEqual(ir.automation, []);
  assert.deepEqual(p.ir(), ir);

  const p2 = daw.project({ tempo: 90, bars: 8, durationSec: 42, swing: 0.25, timeSig: [4, 4], master: { gainDb: -2, ceilingDb: -0.5 } });
  const ir2 = p2.toIR();
  assert.equal(ir2.meta.title, 'Untitled');
  assert.ok(Math.abs(ir2.meta.durationSec - 42) < 1e-12);
  assert.equal(ir2.meta.swing, 0.25);
  assert.deepEqual(ir2.mixer.master, { gainDb: -2, ceilingDb: -0.5 });
  const bypassTrue = daw.project({ tempo: 120, bars: 1, master: { bypassComp: true } });
  const bypassTrueIr = bypassTrue.toIR();
  assert.equal(bypassTrueIr.mixer.master.bypassComp, true);
  assert.deepEqual(bypassTrueIr.mixer.master, { gainDb: 0, ceilingDb: -1, bypassComp: true });
  const bypassFalse = daw.project({ tempo: 120, bars: 1, master: { bypassComp: false } });
  assert.deepEqual(bypassFalse.toIR().mixer.master, { gainDb: 0, ceilingDb: -1 });
  assert.equal(Object.hasOwn(bypassFalse.toIR().mixer.master, 'bypassComp'), false);
  const bypassUndef = daw.project({ tempo: 120, bars: 1, master: { bypassComp: undefined } });
  assert.deepEqual(bypassUndef.toIR().mixer.master, { gainDb: 0, ceilingDb: -1 });
  assert.equal(Object.hasOwn(bypassUndef.toIR().mixer.master, 'bypassComp'), false);
  assert.equal(Object.hasOwn(ir.mixer.master, 'bypassComp'), false);
  const mutableMaster = { bypassComp: true };
  const isolated = daw.project({ tempo: 120, bars: 1, master: mutableMaster });
  mutableMaster.bypassComp = false;
  const isoIr = isolated.toIR();
  assert.equal(isoIr.mixer.master.bypassComp, true);
  isoIr.mixer.master.bypassComp = false;
  assert.equal(isolated.toIR().mixer.master.bypassComp, true);
  for (const bad of [1, 0, 'true', 'false', null, {}, [], NaN]) {
    failMsg(() => daw.project({ tempo: 120, bars: 1, master: { bypassComp: bad } }), /master\.bypassComp must be boolean/);
  }

  failMsg(() => daw.project({ tempo: 0, bars: 1 }), /tempo/);
  failMsg(() => daw.project({ tempo: 120, bars: 0 }), /bars/);
  failMsg(() => daw.project({ tempo: 120, bars: 1.5 }), /bars/);
  failMsg(() => daw.project({ tempo: 120, bars: 1, timeSig: [3, 4] }), /timeSig/);
  failMsg(() => daw.project({ tempo: 120, bars: 1, swing: 0.6 }), /swing/);
  failMsg(() => daw.project({ tempo: 120, bars: 1, swing: -0.1 }), /swing/);
  failMsg(() => daw.project({ tempo: 120, bars: 1, durationSec: -2 }), /durationSec/);
  failMsg(() => daw.project({ tempo: 120, bars: 1, master: { gainDb: 'x' } }), /gainDb/);
});

check('full project: sends, buses, channels, steps+notes, clips, automation', () => {
  const p = daw.project({ title: 'Full', tempo: 128, bars: 4, swing: 0.12 });
  p.send('hall', { type: 'reverb', params: { decay: 2.5, mix: 0.3 } });
  p.send('echo', { type: 'delay', time: 0.375, feedback: 0.4 }); // shorthand: rest becomes params
  p.bus('drums', { gainDb: -1.5, pan: 0, insert: { comp: { ratio: 4 } } });
  p.bus('synths', { gainDb: -3, pan: 0.2 });
  p.channel('kick', { preset: '808kick', bus: 'drums', gainDb: -2, pan: 0, sends: { hall: 0.1 } });
  p.channel('bass', { synth: 'fm', bus: 'synths', params: { cutoff: 900 }, gainDb: -4, pan: -0.1, sends: { echo: 0.2 }, groove: { swing: 0.1 } });
  p.channel('lead', { synth: 'subtractive', bus: 'synths', cutoff: 2200, attack: 0.01, pan: 0.25 });

  const drumsA = p.pattern('drums_a', { bars: 2 });
  drumsA.steps('kick', 'x...x...x...x... x...x...x.x.x...');
  drumsA.steps('kick', 'x...............................', { vel: 0.4 });
  const lead = p.pattern('lead_a', { bars: 1 })
    .steps('lead', 'x.x.x.x.x.x.x.x.', { note: 'c4', dur: 0.2, vel: 0.8 })
    .notes('bass', [
      { beat: 0, dur: 1.5, note: 'eb2' },
      { beat: 2, dur: 0.5, freq: 55, vel: 0.7, accent: true }
    ]);
  assert.equal(drumsA.name, 'drums_a');
  assert.equal(drumsA.build(), 'drums_a');
  assert.equal(lead.build(), 'lead_a');

  p.clip(drumsA, { bar: 0, repeat: 2 })
    .clip('lead_a', { bar: 0, repeat: 1, transpose: 3, gainDb: -1.5 })
    .clip(drumsA, { bar: 2, repeat: 2, mute: true })
    .clip(lead, { bar: 1, repeat: 2, transpose: -2, gainDb: -3 });

  p.automate('lead.gainDb', [
    { bar: 2, val: -6, curve: 'exp' },
    { bar: 0, val: -1, curve: 'linear' },
    { bar: 2, val: -4 },
    { bar: 1, val: -2, curve: 'step' }
  ]);
  p.automate('bass.gainDb', [{ bar: 0, val: -9 }]);

  const ir = p.toIR();
  assertIROK(ir);
  assert.deepEqual(ir.mixer.sends, [
    { id: 'hall', type: 'reverb', params: { decay: 2.5, mix: 0.3 } },
    { id: 'echo', type: 'delay', params: { time: 0.375, feedback: 0.4 } }
  ]);
  assert.deepEqual(ir.mixer.buses, [
    { id: 'drums', gainDb: -1.5, pan: 0, insert: { comp: { ratio: 4 } } },
    { id: 'synths', gainDb: -3, pan: 0.2, insert: {} }
  ]);
  assert.equal(ir.channels.length, 3);
  assert.deepEqual(ir.channels[0], { id: 'kick', preset: '808kick', bus: 'drums', gainDb: -2, pan: 0, sends: { hall: 0.1 } });
  assert.deepEqual(ir.channels[1], {
    id: 'bass', synth: 'fm', params: { cutoff: 900 }, bus: 'synths',
    gainDb: -4, pan: -0.1, sends: { echo: 0.2 }, groove: { swing: 0.1 }
  });
  // Macro opts merged into params, gainDb/pan/sends defaults filled.
  assert.deepEqual(ir.channels[2], {
    id: 'lead', synth: 'subtractive', params: { cutoff: 2200, attack: 0.01 }, bus: 'synths',
    gainDb: 0, pan: 0.25, sends: {}
  });
  assert.deepEqual(Object.keys(ir.patterns), ['drums_a', 'lead_a']);
  assert.equal(ir.patterns.drums_a.bars, 2);
  assert.equal(ir.patterns.drums_a.notes.length, 9 + 1);
  assert.equal(ir.patterns.lead_a.bars, 1);
  assert.equal(ir.patterns.lead_a.notes.length, 8 + 2);
  assert.deepEqual(ir.playlist, [
    { pattern: 'drums_a', bar: 0, repeat: 2, transpose: 0, gainDb: 0, mute: false },
    { pattern: 'lead_a', bar: 0, repeat: 1, transpose: 3, gainDb: -1.5, mute: false },
    { pattern: 'drums_a', bar: 2, repeat: 2, transpose: 0, gainDb: 0, mute: true },
    { pattern: 'lead_a', bar: 1, repeat: 2, transpose: -2, gainDb: -3, mute: false }
  ]);
  // Automate sorts by bar, stable on equal bar, omits absent curve.
  assert.deepEqual(ir.automation, [
    { target: 'lead.gainDb', points: [
      { bar: 0, val: -1, curve: 'linear' },
      { bar: 1, val: -2, curve: 'step' },
      { bar: 2, val: -6, curve: 'exp' },
      { bar: 2, val: -4 }
    ] },
    { target: 'bass.gainDb', points: [{ bar: 0, val: -9 }] }
  ]);
  // toIR returns independent copies.
  ir.patterns.drums_a.notes.length = 0;
  ir.mixer.master.gainDb = 99;
  const again = p.toIR();
  assert.equal(again.patterns.drums_a.notes.length, 10);
  assert.equal(again.mixer.master.gainDb, 0);
  JSON.stringify(again);
});

check('steps: 16th grid, hits/rests, durations, pitches, accents', () => {
  const p = daw.project({ tempo: 120, bars: 1 });
  p.channel('dr').channel('lead');
  const b = p.pattern('grid', { bars: 1 });
  b.steps('dr', 'x . x . - . x . ~ . 0 . - . 0 .'); // spaces stripped
  let notes = p.toIR().patterns.grid.notes;
  assert.deepEqual(notes.map((n) => n.beat), [0, 0.5, 1.5]);
  for (const n of notes) {
    assert.equal(n.ch, 'dr');
    assert.equal(n.dur, 0.25);
    assert.equal(n.vel, 0.9);
    assert.equal(n.accent, false);
    assert.equal(n.midi, null);
    assert.equal(n.freq, 0);
  }
  const b2 = p.pattern('hits', { bars: 1 }).steps('dr', 'xXoO1...........');
  notes = p.toIR().patterns.hits.notes;
  assert.deepEqual(notes.map((n) => n.beat), [0, 0.25, 0.5, 0.75, 1]);

  p.pattern('noted', { bars: 1 }).steps('lead', 'x...X...o...O...', { note: 'eb2', dur: 0.5, vel: 0.75, accent: true });
  notes = p.toIR().patterns.noted.notes;
  assert.equal(notes.length, 4);
  for (const n of notes) {
    assert.equal(n.midi, 39);
    assert.equal(n.freq, 0);
    assert.equal(n.dur, 0.5);
    assert.equal(n.vel, 0.75);
    assert.equal(n.accent, true);
  }
  assert.deepEqual(notes.map((n) => n.beat), [0, 1, 2, 3]);

  p.pattern('freqs', { bars: 1 }).steps('lead', 'x...x...x...x...', { freq: 220 });
  notes = p.toIR().patterns.freqs.notes;
  assert.ok(notes.every((n) => n.midi === null && n.freq === 220));
  p.pattern('midis', { bars: 1 }).steps('lead', 'x...x...x...x...', { midi: 64 });
  notes = p.toIR().patterns.midis.notes;
  assert.ok(notes.every((n) => n.midi === 64 && n.freq === 0));

  // Multi-bar pattern: exact bars*16 chars (newlines allowed inside string).
  p.pattern('two', { bars: 2 }).steps('dr', 'x...x...x...x...\n................');
  const two = p.toIR().patterns.two;
  assert.equal(two.notes.length, 4);
  assert.equal(two.notes[3].beat, 3);

  // Errors.
  failMsg(() => p.pattern('bad', { bars: 1 }).steps('dr', 'x...'), /stepString length must be 16/);
  failMsg(() => p.pattern('bad2', { bars: 1 }).steps('dr', 'x...x...x...x...x'), /stepString length must be 16/);
  failMsg(() => p.pattern('bad3', { bars: 1 }).steps('dr', 'x...z...........'), /invalid step character "z" at index 4/);
  failMsg(() => p.pattern('bad4', { bars: 1 }).steps('ghost', 'x...'), /unknown channel "ghost"/);
  failMsg(() => p.pattern('bad5', { bars: 1 }).steps('dr', '................', { note: 'zz' }), /invalid note/);
  failMsg(() => p.pattern('bad6', { bars: 1 }).steps('dr', '................', { freq: -1 }), /freq/);
  failMsg(() => p.pattern('bad7', { bars: 1 }).steps('dr', '................', { vel: 1.2 }), /vel/);
  failMsg(() => p.pattern('bad8', { bars: 1 }).steps('dr', '................', { dur: 0 }), /dur/);
  failMsg(() => p.pattern('bad9', { bars: 0 }), /bars/);
  failMsg(() => p.pattern('grid', { bars: 1 }), /duplicate pattern/);
});

check('notes: normalization and validation', () => {
  const p = daw.project({ tempo: 120, bars: 2 });
  p.channel('lead').channel('bass');
  p.pattern('mel', { bars: 2 }).notes('lead', [
    { beat: 0, dur: 1, note: 'c4' },
    { beat: 1.5, dur: 0.5, midi: 64, vel: 0.6, accent: true },
    { beat: 2, dur: 0.25, freq: 440, vel: 1 },
    { beat: 4.25, dur: 2 }
  ]);
  const notes = p.toIR().patterns.mel.notes;
  assert.equal(notes.length, 4);
  assert.deepEqual(notes[0], { ch: 'lead', beat: 0, dur: 1, midi: 60, freq: 0, vel: 0.85, accent: false });
  assert.deepEqual(notes[1], { ch: 'lead', beat: 1.5, dur: 0.5, midi: 64, freq: 0, vel: 0.6, accent: true });
  assert.deepEqual(notes[2], { ch: 'lead', beat: 2, dur: 0.25, midi: null, freq: 440, vel: 1, accent: false });
  assert.deepEqual(notes[3], { ch: 'lead', beat: 4.25, dur: 2, midi: null, freq: 0, vel: 0.85, accent: false });

  failMsg(() => p.pattern('e1', { bars: 1 }).notes('bass', [{ beat: -0.1, dur: 1 }]), /beat must be a number >= 0/);
  failMsg(() => p.pattern('e2', { bars: 1 }).notes('bass', [{ beat: 0, dur: 0 }]), /dur must be a number > 0/);
  failMsg(() => p.pattern('e3', { bars: 1 }).notes('bass', [{ beat: 0, dur: -1 }]), /dur must be a number > 0/);
  failMsg(() => p.pattern('e4', { bars: 1 }).notes('bass', [{ beat: 0, dur: 1, note: 'q9' }]), /invalid note/);
  failMsg(() => p.pattern('e5', { bars: 1 }).notes('bass', [{ beat: 0, dur: 1, vel: -0.1 }]), /vel/);
  failMsg(() => p.pattern('e6', { bars: 1 }).notes('bass', 'nope'), /notes must be an array/);
  failMsg(() => p.pattern('e7', { bars: 1 }).notes('ghost', []), /unknown channel/);
});

check('fromStrudel: hap conversion with Fraction-like spans, gain, note/n, drums', () => {
  const p = daw.project({ tempo: 120, bars: 2 });
  p.channel('dr').channel('lead');
  let queried = null;
  const frac = (x) => ({ valueOf: () => x });
  const fakePattern = {
    queryArc(begin, end) {
      queried = [begin, end];
      return [
        { whole: { begin: frac(0), end: frac(0.25) }, value: { note: 'c4', gain: 0.5 } },
        { whole: { begin: frac(0.25), end: frac(0.5) }, value: 'e4' },
        { whole: { begin: frac(0.5), end: frac(0.75) }, value: 'bd' },
        { whole: { begin: frac(0.75), end: frac(1) }, value: { s: 'hh' } },
        { whole: { begin: frac(1), end: frac(1.25) }, value: { freq: 220 } },
        { whole: { begin: frac(1.25), end: frac(1.5) }, value: '~' },
        { whole: { begin: frac(1.5), end: frac(1.75) }, value: { note: 'g4', gain: 0 } },
        { whole: { begin: frac(1.75), end: frac(2) }, value: { n: 'a3', gain: 0.8 } },
        { whole: { begin: frac(1.875), end: frac(2.5) }, value: 'b3' }, // end clamped to bars=2
        { part: { begin: frac(0.5), end: frac(0.75) }, value: { midi: 72, s: 'cp' } }
      ];
    }
  };
  p.pattern('strudel', { bars: 2 }).fromStrudel('lead', fakePattern);
  assert.deepEqual(queried, [0, 2]);
  const notes = p.toIR().patterns.strudel.notes;
  assert.equal(notes.length, 8);
  assert.deepEqual(notes[0], { ch: 'lead', beat: 0, dur: 1, midi: 60, freq: 0, vel: 0.45, accent: false });
  assert.deepEqual(notes[1], { ch: 'lead', beat: 1, dur: 1, midi: 64, freq: 0, vel: 0.9, accent: false });
  assert.deepEqual(notes[2], { ch: 'lead', beat: 2, dur: 1, midi: null, freq: 0, vel: 0.9, accent: false });
  assert.deepEqual(notes[3], { ch: 'lead', beat: 3, dur: 1, midi: null, freq: 0, vel: 0.9, accent: false });
  assert.deepEqual(notes[4], { ch: 'lead', beat: 4, dur: 1, midi: null, freq: 220, vel: 0.9, accent: false });
  assert.deepEqual(notes[5], { ch: 'lead', beat: 7, dur: 1, midi: 57, freq: 0, vel: 0.72, accent: false });
  assert.deepEqual(notes[6], { ch: 'lead', beat: 7.5, dur: 0.5, midi: 59, freq: 0, vel: 0.9, accent: false });
  assert.deepEqual(notes[7], { ch: 'lead', beat: 2, dur: 1, midi: 72, freq: 0, vel: 0.9, accent: false });

  // vel option scales gain and clamps to 1.
  p.pattern('loud', { bars: 1 }).fromStrudel('dr', {
    queryArc(a, b) { return [{ whole: { begin: 0, end: 0.25 }, value: { s: 'bd', gain: 4 } }]; }
  }, { vel: 0.5, accent: true });
  const loud = p.toIR().patterns.loud.notes;
  assert.equal(loud.length, 1);
  assert.equal(loud[0].vel, 1);
  assert.equal(loud[0].accent, true);

  failMsg(() => p.pattern('noq', { bars: 1 }).fromStrudel('dr', {}), /queryArc/);
  failMsg(() => p.pattern('noq2', { bars: 1 }).fromStrudel('dr', null), /queryArc/);
  failMsg(() => p.pattern('noq3', { bars: 1 }).fromStrudel('ghost', fakePattern), /unknown channel/);
});

check('fromStrudel: pitch, rest and alias precedence', () => {
  const p = daw.project({ tempo: 120, bars: 2 });
  p.channel('lead').channel('dr');
  const span = (begin, end, value) => ({ whole: { begin: begin, end: end }, value: value });
  const build = (name, haps, channel) => {
    p.pattern(name, { bars: 2 }).fromStrudel(channel || 'lead', { queryArc: () => haps });
    return p.toIR().patterns[name].notes;
  };
  const pitched = build('pitch', [
    span(0, 0.25, { note: 'c4', n: 'e4' }),
    span(0, 0.25, { n: 'a3' }),
    span(0, 0.25, { note: 'c4', midi: 72, freq: 220 }),
    span(0, 0.25, { midi: 64, n: 'c4' }),
    span(0, 0.25, { freq: 0, midi: 65, note: 'c4' }),
    span(0, 0.25, { freq: NaN, midi: 66 }),
    span(0, 0.25, { freq: -1, midi: 67 }),
    span(0, 0.25, { freq: '220', midi: 70 }),
    span(0, 0.25, { midi: null, note: 'b3' }),
    span(0, 0.25, 'd4'),
    span(0, 0.25, 67),
    span(0, 0.25, { note: 'bd' }),
    span(0, 0.25, { note: 'bd', n: 'c4' }),
    span(0, 0.25, { n: 'c4' }),
    span(0, 0.25, { note: 'q9' })
  ]);
  assert.deepEqual(pitched.map((n) => [n.midi, n.freq]), [
    [60, 0], [57, 0], [null, 220], [64, 0], [65, 0], [66, 0], [67, 0],
    [70, 0], [59, 0], [62, 0], [67, 0], [null, 0], [null, 0], [60, 0], [null, 0]
  ]);

  const rests = build('rests', [
    span(0, 0.25, { note: '~' }),
    span(0, 0.25, { n: ' rest ' }),
    span(0, 0.25, { n: '-' }),
    span(0, 0.25, '~'),
    span(0, 0.25, ''),
    span(0, 0.25, 'REST'),
    span(0, 0.25, { s: 'bd', sound: '~' }),
    span(0, 0.25, { s: '~', sound: 'hh' }),
    span(0, 0.25, { note: '~', n: 'c4' }),
    span(0, 0.25, { n: 'c4', note: 'bd' })
  ], 'dr');
  assert.equal(rests.length, 2);
  assert.deepEqual(rests.map((n) => [n.midi, n.freq, n.vel, n.accent]), [
    [null, 0, 0.9, false], [null, 0, 0.9, false]
  ]);

  const spans = build('spans', [
    { whole: { begin: 0, end: 0.25 }, part: { begin: 0.5, end: 0.75 }, value: 'c4' },
    { part: { begin: 0.5, end: 0.75 }, value: 'd4' },
    { whole: { begin: -1, end: 0.25 }, value: 'e4' },
    { whole: { begin: 1.75, end: 3 }, value: 'f4' },
    { whole: { begin: 1, end: 1 }, value: 'g4' },
    { whole: { begin: 2, end: 1 }, value: 'g4' },
    { whole: { begin: NaN, end: 1 }, part: { begin: 0, end: 0.25 }, value: 'g4' },
    { whole: null, part: { begin: 0, end: 0.25 }, value: 'a4' },
    { whole: { begin: '0.25', end: '0.5' }, value: 'b4' },
    span(0.5, 0.75, { note: 'c4', gain: 0 }),
    span(0.5, 0.75, { note: 'c4', gain: -1 }),
    span(0.5, 0.75, { note: 'c4', gain: NaN }),
    span(0.5, 0.75, { note: 'c4', gain: Infinity })
  ]);
  assert.deepEqual(spans.map((n) => [n.beat, n.dur, n.midi, n.vel]), [
    [0, 1, 60, 0.9],
    [2, 1, 62, 0.9],
    [0, 1, 64, 0.9],
    [7, 1, 65, 0.9],
    [0, 1, 69, 0.9],
    [1, 1, 71, 0.9],
    [2, 1, 60, 0.9],
    [2, 1, 60, 0.9]
  ]);
});

check('validation order and atomic errors: clip, steps, fromStrudel', () => {
  const p = daw.project({ tempo: 120, bars: 1 });
  p.channel('dr');
  const b = p.pattern('ord', { bars: 1 });

  // fromStrudel: channel -> queryArc -> options -> vel -> accent -> queryArc result.
  let queried = 0;
  const counter = { queryArc() { queried += 1; return []; } };
  failMsg(() => b.fromStrudel('ghost', null, 42), /unknown channel "ghost"/);
  failMsg(() => b.fromStrudel('dr', null, 42), /queryArc/);
  failMsg(() => b.fromStrudel('dr', {}, 42), /queryArc/);
  failMsg(() => b.fromStrudel('dr', counter, 42), /options must be a plain object/);
  failMsg(() => b.fromStrudel('dr', counter, null), /options must be a plain object/);
  failMsg(() => b.fromStrudel('dr', counter, { vel: 2 }), /vel must be a number in 0\.\.1/);
  failMsg(() => b.fromStrudel('dr', counter, { vel: NaN }), /vel must be a number in 0\.\.1/);
  failMsg(() => b.fromStrudel('dr', counter, { accent: 'yes' }), /accent must be a boolean/);
  assert.equal(queried, 0);
  failMsg(() => b.fromStrudel('dr', { queryArc() { return null; } }), /must return an array of haps/);
  failMsg(() => b.fromStrudel('dr', { queryArc() { return {}; } }), /must return an array of haps/);
  failMsg(() => b.fromStrudel('dr', { queryArc() { return 7; } }), /must return an array of haps/);
  p.pattern('skip', { bars: 1 }).fromStrudel('dr', {
    queryArc() {
      return [null, undefined, 'x', {}, { whole: null, value: 'c4' },
        { whole: { begin: NaN, end: 1 }, value: 'c4' },
        { whole: { begin: 1, end: 1 }, value: 'c4' },
        { whole: { begin: 2, end: 1 }, value: 'c4' },
        { whole: { begin: 0, end: 1 }, value: null },
        { whole: { begin: 0, end: 1 }, value: false },
        { whole: { begin: 0, end: 1 }, value: { note: 'c4', gain: 0 } },
        { whole: { begin: 0, end: 1 }, value: { note: 'c4', gain: -2 } }];
    }
  });
  assert.equal(p.toIR().patterns.skip.notes.length, 0);

  // steps: channel -> stepString type -> length -> options -> dur/vel/accent/pitch -> characters.
  failMsg(() => b.steps('ghost', 123), /unknown channel "ghost"/);
  failMsg(() => b.steps('dr', 123), /stepString must be a string/);
  failMsg(() => b.steps('dr', 'x', { vel: 2 }), /stepString length must be 16/);
  failMsg(() => b.steps('dr', 'x', 42), /stepString length must be 16/);
  const bad = 'z' + '.'.repeat(15);
  failMsg(() => b.steps('dr', bad, 42), /options must be a plain object/);
  failMsg(() => b.steps('dr', bad, { dur: 0, vel: 2, accent: 'x', note: 'zz' }), /dur must be a number > 0/);
  failMsg(() => b.steps('dr', bad, { vel: 2, accent: 'x', note: 'zz' }), /vel must be a number in 0\.\.1/);
  failMsg(() => b.steps('dr', bad, { accent: 'x', note: 'zz' }), /accent must be a boolean/);
  failMsg(() => b.steps('dr', bad, { note: 'zz' }), /invalid note/);
  failMsg(() => b.steps('dr', bad), /invalid step character "z" at index 0/);
  failMsg(() => b.steps('dr', '................', { freq: Infinity }), /freq must be a finite number >= 0/);
  failMsg(() => b.steps('dr', '................', { midi: '60' }), /midi must be a finite number/);
  failMsg(() => b.steps('dr', '................', { note: null, freq: 'x' }), /freq must be a finite number >= 0/);
  assert.equal(p.toIR().patterns.ord.notes.length, 0);

  // clip: pattern identity -> options -> bar -> repeat -> transpose -> gainDb -> mute.
  failMsg(() => p.clip('missing', 42), /unknown pattern "missing"/);
  failMsg(() => p.clip({ name: 'ord' }, 42), /unknown pattern "ord"/);
  failMsg(() => p.clip(b, 42), /options must be a plain object/);
  failMsg(() => p.clip('ord', null), /options must be a plain object/);
  failMsg(() => p.clip('ord', { bar: -1, repeat: 0 }), /bar must be an integer >= 0/);
  failMsg(() => p.clip('ord', { bar: 0.5 }), /bar must be an integer >= 0/);
  failMsg(() => p.clip('ord', { repeat: 0, transpose: 0.5 }), /repeat must be an integer >= 1/);
  failMsg(() => p.clip('ord', { repeat: 1.5 }), /repeat must be an integer >= 1/);
  failMsg(() => p.clip('ord', { transpose: 0.5, gainDb: 'x' }), /transpose must be an integer/);
  failMsg(() => p.clip('ord', { gainDb: Infinity, mute: 'yes' }), /gainDb must be a finite number/);
  failMsg(() => p.clip('ord', { gainDb: NaN }), /gainDb must be a finite number/);
  failMsg(() => p.clip('ord', { mute: 'yes' }), /mute must be a boolean/);
  failMsg(() => p.clip('ord', { mute: 0 }), /mute must be a boolean/);
  assert.equal(p.toIR().playlist.length, 0);
});

check('false and default fields: clip, steps, fromStrudel, channel', () => {
  const p = daw.project({ tempo: 120, bars: 1 });
  p.channel('dr', { mute: false, solo: false });
  const ch = p.toIR().channels[0];
  assert.equal(ch.mute, false);
  assert.equal(ch.solo, false);

  const b = p.pattern('pat', { bars: 1 }).steps('dr', 'x...x...x...x...');
  p.clip('pat', {}).clip('pat', undefined).clip(b, { bar: 0, repeat: 1, transpose: 0, gainDb: 0, mute: false });
  const list = p.toIR().playlist;
  assert.equal(list.length, 3);
  for (const c of list) assert.deepEqual(c, { pattern: 'pat', bar: 0, repeat: 1, transpose: 0, gainDb: 0, mute: false });

  const def = p.toIR().patterns.pat.notes;
  p.pattern('same', { bars: 1 }).steps('dr', 'x...x...x...x...', {
    dur: 0.25, vel: 0.9, accent: false, note: null, freq: null, midi: null
  });
  assert.deepEqual(p.toIR().patterns.same.notes, def);

  // steps pitch precedence note > freq > midi; vel 0 is valid on steps.
  p.pattern('pn', { bars: 1 }).steps('dr', 'x...............', { note: 'c4', freq: 220, midi: 70 });
  p.pattern('pf', { bars: 1 }).steps('dr', 'x...............', { freq: 220, midi: 70 });
  p.pattern('pm', { bars: 1 }).steps('dr', 'x...............', { midi: 70 });
  p.pattern('zero', { bars: 1 }).steps('dr', 'x...............', { vel: 0, accent: false });
  const irPatterns = p.toIR().patterns;
  assert.deepEqual(irPatterns.pn.notes.map((n) => [n.midi, n.freq]), [[60, 0]]);
  assert.deepEqual(irPatterns.pf.notes.map((n) => [n.midi, n.freq]), [[null, 220]]);
  assert.deepEqual(irPatterns.pm.notes.map((n) => [n.midi, n.freq]), [[70, 0]]);
  assert.deepEqual(irPatterns.zero.notes.map((n) => [n.vel, n.accent]), [[0, false]]);

  // fromStrudel defaults match explicit false/default vel; vel 0 drops hits.
  const q = (name, opt) => {
    p.pattern(name, { bars: 1 }).fromStrudel('dr', {
      queryArc() { return [{ whole: { begin: 0, end: 0.25 }, value: { note: 'c4' } }]; }
    }, opt);
    return p.toIR().patterns[name].notes;
  };
  const sd = q('sd');
  assert.deepEqual(q('se', { vel: 0.9, accent: false }), sd);
  assert.deepEqual(sd.map((n) => [n.vel, n.accent]), [[0.9, false]]);
  assert.deepEqual(q('sz', { vel: 0 }), []);
});

check('clip / automate / cross-reference validation', () => {
  const p = daw.project({ tempo: 120, bars: 2 });
  p.channel('a').channel('b');
  const pb = p.pattern('pat', { bars: 1 }).steps('a', 'x...x...x...x...');
  p.clip('pat', { bar: 1, repeat: 3, transpose: 12, gainDb: -2, mute: true });
  p.clip(pb, {}); // defaults bar 0, repeat 1, transpose 0, gainDb 0, mute false
  assert.deepEqual(p.toIR().playlist, [
    { pattern: 'pat', bar: 1, repeat: 3, transpose: 12, gainDb: -2, mute: true },
    { pattern: 'pat', bar: 0, repeat: 1, transpose: 0, gainDb: 0, mute: false }
  ]);
  failMsg(() => p.clip('missing', { bar: 0 }), /unknown pattern "missing"/);
  failMsg(() => p.clip({ name: 'pat' }, { bar: 0 }), /unknown pattern "pat"/);
  failMsg(() => p.clip('pat', { bar: -1 }), /bar must be an integer >= 0/);
  failMsg(() => p.clip('pat', { bar: 0.5 }), /bar must be an integer >= 0/);
  failMsg(() => p.clip('pat', { bar: 0, repeat: 0 }), /repeat must be an integer >= 1/);
  failMsg(() => p.clip('pat', { bar: 0, transpose: 0.5 }), /transpose must be an integer/);
  failMsg(() => p.clip('pat', { bar: 0, mute: 'yes' }), /mute must be a boolean/);

  failMsg(() => p.automate('', [{ bar: 0, val: 1 }]), /target must be a non-empty string/);
  failMsg(() => p.automate('x', []), /points must be a non-empty array/);
  failMsg(() => p.automate('x', [{ bar: -1, val: 1 }]), /bar must be a number >= 0/);
  failMsg(() => p.automate('x', [{ bar: 0, val: 'loud' }]), /val must be a finite number/);
  failMsg(() => p.automate('x', [{ bar: 0, val: 1, curve: 'smooth' }]), /curve must be one of linear, exp, step/);
  // Same target called twice merges and stays sorted.
  p.automate('x', [{ bar: 2, val: 3 }]).automate('x', [{ bar: 1, val: 2, curve: 'step' }]);
  assert.deepEqual(p.toIR().automation, [
    { target: 'x', points: [{ bar: 1, val: 2, curve: 'step' }, { bar: 2, val: 3 }] }
  ]);

  // Unknown send / bus references fail at toIR.
  const p2 = daw.project({ tempo: 120, bars: 1 });
  p2.channel('c', { bus: 'nope' });
  failMsg(() => p2.toIR(), /unknown bus "nope"/);
  const p3 = daw.project({ tempo: 120, bars: 1 });
  p3.channel('c', { sends: { ghost: 0.5 } });
  failMsg(() => p3.toIR(), /unknown send "ghost"/);
  failMsg(() => p3.bus('b', { gainDb: 'x' }), /gainDb/);
  failMsg(() => p3.channel('c'), /duplicate id/);
  failMsg(() => p3.send('s', { type: 'flanger' }), /type must be one of/);
});

check('long program: 64 patterns / 64 bars with variations builds fast and coherent', () => {
  const t0 = performance.now();
  const p = daw.project({ title: 'Long', tempo: 124, bars: 64, swing: 0.08 });
  p.send('hall', { type: 'reverb', deck: 3 });
  p.send('echo', { type: 'delay', time: 0.4 });
  p.bus('drums').bus('music', { gainDb: -3 });
  for (let i = 0; i < 8; i++) {
    p.channel('ch' + i, { synth: 'fm', bus: i < 3 ? 'drums' : 'music', gainDb: -4 - i, pan: (i - 4) / 8, sends: { hall: 0.2, echo: i % 2 ? 0.1 : 0.2 } });
  }
  const beats64 = 'x...x...x...x...x...x...x...x...x...x...x...x...x...x...x...x...';
  const sixteenths64 = 'x.x.x.x.x.x.x.x.x.x.x.x.x.x.x.x.x.x.x.x.x.x.x.x.x.x.x.x.x.x.x.x.';
  for (let i = 0; i < 64; i++) {
    const name = 'sec_' + i;
    const ch = 'ch' + (i % 8);
    // Variation: 4-bar step grid generated with classic loops.
    let steps = '';
    for (let bar = 0; bar < 4; bar++) {
      for (let step = 0; step < 16; step++) {
        const on = (step + i + bar) % (bar === 3 ? 3 : 2) === 0;
        steps += on ? (step % 8 === 0 ? 'X' : 'x') : '.';
      }
    }
    assert.equal(steps.length, 64);
    p.pattern(name, { bars: 4 }).steps(ch, steps);
    p.pattern('var_' + i, { bars: 4 }).steps('ch' + ((i + 1) % 8), beats64, { vel: 0.7 });
    p.pattern('mel_' + i, { bars: 4 }).steps(ch, sixteenths64, { note: i % 2 ? 'c4' : 'eb2', dur: 0.25 });
    p.clip('var_' + i, { bar: i * 4, repeat: 1, transpose: (i % 5) - 2, gainDb: -1, mute: i % 16 === 15 });
    p.automate('ch' + (i % 8) + '.gainDb', [
      { bar: i * 4 + 3, val: -8, curve: 'exp' },
      { bar: i * 4, val: -4 }
    ]);
  }
  const ir = p.toIR();
  const elapsed = performance.now() - t0;
  assertIROK(ir);
  assert.equal(ir.meta.bars, 64);
  assert.equal(Object.keys(ir.patterns).length, 64 * 3);
  assert.equal(ir.playlist.length, 64);
  assert.equal(ir.automation.length, 8);
  for (const name of Object.keys(ir.patterns)) {
    const pat = ir.patterns[name];
    assert.equal(pat.bars, 4);
    if (name.startsWith('var_')) assert.equal(pat.notes.length, 16);
    if (name.startsWith('mel_')) assert.equal(pat.notes.length, 32);
    if (name.startsWith('sec_')) assert.ok(pat.notes.length > 0 && pat.notes.length <= 64);
    for (const n of pat.notes) assert.ok(n.beat >= 0 && n.beat < 16);
  }
  const json = JSON.stringify(ir);
  assert.ok(json.length > 100000);
  assert.ok(elapsed < 2000, 'long build took ' + elapsed.toFixed(1) + 'ms');
  console.log('  long program: ' + Object.keys(ir.patterns).length + ' patterns, ' + json.length + ' bytes, ' + elapsed.toFixed(1) + 'ms');
});

// Optional: run the library inside the PsychoScript guest runtime.
const psPath = path.join(root, 'runtime/node_modules/psychoscript/dist/index.js');
if (fs.existsSync(psPath)) {
  const { Runtime } = await import(pathToFileURL(psPath).href);
  const runtime = Runtime.make({
    globalObject: { name: 'globalThis' },
    limits: { timeoutMs: 8000, maxOutputBytes: 2_000_000 },
    globals: () => ({})
  });
  const program = source + `
const daw = createDaw();
const p = daw.project({ title: 'Guest', tempo: 120, bars: 2 });
p.send('rev', { type: 'reverb', mix: 0.3 });
p.bus('main', { gainDb: -2 });
p.channel('dr', { bus: 'main', sends: { rev: 0.2 } });
p.channel('lead', { synth: 'fm', attack: 0.01 });
const dr = p.pattern('beat', { bars: 1 }).steps('dr', 'x . x . x . x . x . x . x . x .');
p.pattern('mel', { bars: 1 }).notes('lead', [{ beat: 0, dur: 1, note: 'c4' }, { beat: 2, dur: 0.5, freq: 220 }]);
p.pattern('str', { bars: 1 }).fromStrudel('lead', { queryArc: (a, b) => [{ whole: { begin: { valueOf: () => 0 }, end: { valueOf: () => 0.5 } }, value: { note: 'e4', gain: 0.5 } }] });
p.clip(dr, { bar: 0, repeat: 2, transpose: 0 });
p.clip('mel', { bar: 0, repeat: 1, transpose: 12 });
p.automate('lead.gainDb', [{ bar: 1, val: -6 }, { bar: 0, val: 0 }]);
const ir = p.toIR();
if (ir.signature !== undefined) { throw new Error('unexpected signature'); }
return { ir: ir, midi: daw.noteToMidi('eb2'), freq: daw.midiToFreq(69) };`;
  const out = await runtime.execute(program);
  assert.equal(out.ok, true, out.ok ? '' : JSON.stringify(out.error));
  assert.equal(out.value.midi, 39);
  assert.equal(out.value.freq, 440);
  assertIROK(out.value.ir);
  assert.equal(out.value.ir.patterns.beat.notes.length, 8);
  assert.equal(out.value.ir.patterns.mel.notes[0].midi, 60);
  assert.equal(out.value.ir.patterns.str.notes[0].midi, 64);
  assert.equal(out.value.ir.automation[0].points[0].bar, 0);
  passed += 1;
  console.log('ok - PsychoScript guest executes shared/daw.js and produces valid IR');
} else {
  console.log('skip - psychoscript runtime not found at runtime/node_modules/psychoscript');
}

console.log('\n' + passed + ' checks passed');
