// Project model + event expansion (DAW patterns / playlist -> legacy Song JSON).
export const BEATS_PER_BAR = 4;
export const STEPS_PER_BAR = 16;
export const STEPS_PER_BEAT = 4;
export const STEP_DUR_BEATS = 0.5;

export const COLORS = ['#8fb4ff', '#f0b35e', '#f07c70', '#6ed49a', '#c39cf5', '#66cfe0'];
export const INSTRUMENTS = [
  { value: 0, label: 'FM Synth', kind: 'note', hint: 'Sine FM with ADSR, filter and echo' },
  { value: 1, label: 'Pluck', kind: 'note', hint: 'Plucked bass / keys' },
  { value: 2, label: 'Kick', kind: 'step', hint: 'Cinema drum kick' },
  { value: 3, label: 'Hat', kind: 'step', hint: 'Noise chip hat' },
];

let idSeq = 0;
export function nextId(prefix) { return `${prefix}-${++idSeq}`; }

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export function midiToFreq(m) { return 440 * Math.pow(2, (m - 69) / 12); }
export function freqToMidi(f) { return 69 + 12 * Math.log2(f / 440); }
export function midiToNote(m) {
  const n = Math.round(m);
  return NOTE_NAMES[((n % 12) + 12) % 12] + (Math.floor(n / 12) - 1);
}
export function isNoteChannel(ch) { return ch.timbre <= 1; }
export function patternStepsCount(pattern) { return pattern.bars * STEPS_PER_BAR; }
export function patternLengthBeats(pattern) { return pattern.bars * BEATS_PER_BAR; }
export function activeChannel(project, ch) {
  const anySolo = project.channels.some((c) => c.solo);
  return !ch.muted && (!anySolo || ch.solo);
}

export function createChannel(opts = {}) {
  const timbre = opts.timbre ?? 0;
  const ch = {
    id: opts.id || nextId('ch'),
    name: opts.name || 'Channel',
    timbre,
    gain: opts.gain ?? 0.6,
    color: opts.color || COLORS[0],
    muted: !!opts.muted,
    solo: !!opts.solo,
    attack: opts.attack ?? 0,
    decay: opts.decay ?? 0.62,
    sustain: opts.sustain ?? 0.42,
    release: opts.release ?? 0.35,
    cutoff: opts.cutoff ?? 0,
    delay: opts.delay ?? 0,
    delayFeedback: opts.delayFeedback ?? 0.35,
    delayMix: opts.delayMix ?? 0.3,
    defaultMidi: opts.defaultMidi ?? (timbre === 1 ? 36 : 60),
  };
  return ch;
}

export function createPattern(name, bars = 2) {
  return { id: nextId('pat'), name, bars, steps: {}, notes: {} };
}

export function ensureChannelData(project, pattern) {
  const count = patternStepsCount(pattern);
  for (const ch of project.channels) {
    let s = pattern.steps[ch.id];
    if (!Array.isArray(s)) s = new Array(count).fill(0);
    if (s.length < count) s = s.concat(new Array(count - s.length).fill(0));
    if (s.length > count) s = s.slice(0, count);
    pattern.steps[ch.id] = s;
    if (!Array.isArray(pattern.notes[ch.id])) pattern.notes[ch.id] = [];
  }
  // drop data for removed channels
  for (const k of Object.keys(pattern.steps)) {
    if (!project.channels.some((c) => c.id === k)) delete pattern.steps[k];
  }
  for (const k of Object.keys(pattern.notes)) {
    if (!project.channels.some((c) => c.id === k)) delete pattern.notes[k];
  }
}

export function ensureProjectData(project) {
  for (const p of project.patterns) ensureChannelData(project, p);
}

export function resizePattern(project, pattern, bars) {
  bars = Math.max(1, Math.min(8, Math.round(bars)));
  delete pattern.lengthBeats;
  pattern.bars = bars;
  ensureChannelData(project, pattern);
  const endBeat = bars * BEATS_PER_BAR;
  for (const ch of project.channels) {
    const notes = pattern.notes[ch.id] || [];
    pattern.notes[ch.id] = notes
      .filter((n) => n.beat < endBeat - 1e-6)
      .map((n) => ({ ...n, dur: Math.max(0.25, Math.min(n.dur, endBeat - n.beat)) }));
  }
}

export function addChannel(project, instrumentValue, name) {
  const timbre = Number(instrumentValue) || 0;
  const color = COLORS[project.channels.length % COLORS.length];
  const inst = INSTRUMENTS.find((i) => i.value === timbre) || INSTRUMENTS[0];
  const baseName = name || inst.label;
  let finalName = baseName;
  let n = 2;
  while (project.channels.some((c) => c.name.toLowerCase() === finalName.toLowerCase())) finalName = `${baseName} ${n++}`;
  const ch = createChannel({
    name: finalName,
    timbre,
    color,
    gain: timbre === 2 ? 0.9 : timbre === 3 ? 0.3 : timbre === 1 ? 0.55 : 0.32,
    defaultMidi: timbre === 1 ? 36 : 60,
  });
  if (timbre === 0) {
    ch.attack = 0.01; ch.release = 0.4; ch.cutoff = 4200; ch.delay = 0.375; ch.delayFeedback = 0.32; ch.delayMix = 0.2;
  } else if (timbre === 1) {
    ch.release = 0.3; ch.cutoff = 1600;
  }
  project.channels.push(ch);
  ensureProjectData(project);
  return ch;
}

export function addPattern(project, bars = 2, name) {
  const n = project.patterns.length + 1;
  const pat = createPattern(name || `Pattern ${n}`, bars);
  project.patterns.push(pat);
  ensureChannelData(project, pat);
  return pat;
}

export function duplicatePattern(project, src) {
  const pat = createPattern(`${src.name} copy`, src.bars);
  pat.lengthBeats = src.lengthBeats;
  pat.steps = {};
  pat.notes = {};
  for (const k of Object.keys(src.steps)) pat.steps[k] = src.steps[k].slice();
  for (const k of Object.keys(src.notes)) pat.notes[k] = src.notes[k].map((n) => ({ ...n, id: nextId('nt') }));
  project.patterns.push(pat);
  ensureChannelData(project, pat);
  return pat;
}

/* ---------------- demo project ---------------- */
export function emptyProject() {
  const project = { title: 'Untitled', tempo: 120, bars: 4, channels: [], patterns: [], arrangement: [] };
  addChannel(project, 2);
  const pattern = addPattern(project, 4);
  placePattern(project, pattern.id, 0);
  return project;
}

export function findPattern(project, id) { return project.patterns.find((p) => p.id === id) || project.patterns[0]; }
export function findChannel(project, id) { return project.channels.find((c) => c.id === id) || project.channels[0]; }
export function findPlacementAtBar(project, bar) {
  for (const pl of project.arrangement) {
    const p = project.patterns.find((x) => x.id === pl.patternId);
    if (!p) continue;
    if (bar >= pl.startBar && bar < pl.startBar + p.bars) return { placement: pl, pattern: p };
  }
  return null;
}
export function placementBars(project, placement) {
  const p = project.patterns.find((x) => x.id === placement.patternId);
  return p ? p.bars : 1;
}
export function canPlacePattern(project, patternId, startBar) {
  const p = project.patterns.find((x) => x.id === patternId);
  if (!p) return false;
  if (startBar < 0 || startBar + p.bars > project.bars) return false;
  for (const pl of project.arrangement) {
    if (pl.startBar < startBar + p.bars && pl.startBar + placementBars(project, pl) > startBar) return false;
  }
  return true;
}
export function placePattern(project, patternId, startBar) {
  if (!canPlacePattern(project, patternId, startBar)) return null;
  const pl = { id: nextId('cl'), patternId, startBar };
  project.arrangement.push(pl);
  project.arrangement.sort((a, b) => a.startBar - b.startBar);
  return pl;
}
export function movePlacement(project, placementId, newStartBar) {
  const pl = project.arrangement.find((x) => x.id === placementId);
  if (!pl) return false;
  const p = project.patterns.find((x) => x.id === pl.patternId);
  if (!p) return false;
  newStartBar = Math.max(0, Math.min(project.bars - p.bars, Math.round(newStartBar)));
  if (newStartBar === pl.startBar) return true;
  for (const other of project.arrangement) {
    if (other.id === pl.id) continue;
    const op = project.patterns.find((x) => x.id === other.patternId);
    if (!op) continue;
    if (other.startBar < newStartBar + p.bars && other.startBar + op.bars > newStartBar) return false;
  }
  pl.startBar = newStartBar;
  project.arrangement.sort((a, b) => a.startBar - b.startBar);
  return true;
}
export function removePlacement(project, placementId) {
  const before = project.arrangement.length;
  project.arrangement = project.arrangement.filter((x) => x.id !== placementId);
  return project.arrangement.length !== before;
}
export function removeChannel(project, channelId) {
  if (project.channels.length <= 1) return false;
  project.channels = project.channels.filter((c) => c.id !== channelId);
  for (const p of project.patterns) {
    delete p.steps[channelId];
    delete p.notes[channelId];
  }
  return true;
}

export function stepActive(pattern, ch, step) {
  if (isNoteChannel(ch)) {
    return (pattern.notes[ch.id] || []).some((n) => Math.round(n.beat * STEPS_PER_BEAT) === step);
  }
  return !!(pattern.steps[ch.id] && pattern.steps[ch.id][step]);
}

export function toggleStep(project, pattern, ch, step) {
  if (step < 0 || step >= patternStepsCount(pattern)) return;
  ensureChannelData(project, pattern);
  if (isNoteChannel(ch)) {
    const notes = pattern.notes[ch.id];
    const hits = notes.filter((n) => Math.round(n.beat * STEPS_PER_BEAT) === step);
    if (hits.length) {
      pattern.notes[ch.id] = notes.filter((n) => Math.round(n.beat * STEPS_PER_BEAT) !== step);
    } else {
      const beat = step / STEPS_PER_BEAT;
      const dur = Math.min(0.5, patternLengthBeats(pattern) - beat);
      pattern.notes[ch.id] = notes.concat([{ id: nextId('nt'), beat, dur, midi: ch.defaultMidi, vel: 0.85 }]);
      pattern.notes[ch.id].sort((a, b) => a.beat - b.beat);
    }
  } else {
    pattern.steps[ch.id][step] = pattern.steps[ch.id][step] ? 0 : 1;
  }
}

export function normalizeSong(raw) {
  if (!raw || typeof raw !== 'object') throw new Error('invalid song object');
  if (!Array.isArray(raw.events)) throw new Error('song.events must be an array');
  const tempo = Number(raw.tempo);
  const durationSec = Number(raw.durationSec);
  if (!Number.isFinite(tempo) || !(tempo > 0)) throw new Error('song.tempo must be > 0');
  if (!Number.isFinite(durationSec) || !(durationSec > 0)) throw new Error('song.durationSec must be > 0');
  const events = raw.events
    .filter((e) => e && Number.isFinite(e.start) && Number.isFinite(e.dur) && e.dur > 0 && Number.isFinite(e.freq) && e.freq >= 0 && Number.isFinite(e.gain) && e.gain > 0)
    .map((e) => {
      const ev = {
        start: Math.max(0, Math.min(durationSec, e.start)),
        dur: Math.min(e.dur, durationSec),
        freq: e.freq,
        gain: e.gain,
        timbre: ((e.timbre | 0) % 4 + 4) % 4,
        track: String(e.track || ('track-' + e.timbre)),
      };
      for (const k of ['attack', 'decay', 'sustain', 'release', 'cutoff', 'delay', 'delayFeedback', 'delayMix']) {
        if (Number.isFinite(e[k])) ev[k] = e[k];
      }
      return ev;
    })
    .filter((e) => e.start < durationSec)
    .sort((a, b) => a.start - b.start);
  return { title: String(raw.title || 'Untitled'), tempo, durationSec, events };
}

/* ---------------- project -> Song ---------------- */
function withChannelFx(ch, ev, pitched) {
  if (ch.cutoff > 0) ev.cutoff = ch.cutoff;
  if (ch.delay > 0) {
    ev.delay = ch.delay;
    ev.delayFeedback = ch.delayFeedback;
    ev.delayMix = ch.delayMix;
  }
  if (pitched) {
    ev.attack = ch.attack;
    ev.decay = ch.decay;
    ev.sustain = ch.sustain;
    ev.release = ch.release;
  }
  return ev;
}

function appendPatternEvents(project, pattern, startBeat, beatSec, endSec, out) {
  for (const ch of project.channels) {
    if (!activeChannel(project, ch) || ch.gain === 0) continue;
    const pitched = isNoteChannel(ch);
    if (pitched) {
      for (const n of (pattern.notes[ch.id] || [])) {
        const absBeat = startBeat + n.beat;
        const start = absBeat * beatSec;
        if (start >= endSec) continue;
        const dur = n.dur * beatSec;
        if (dur <= 0) continue;
        const ev = {
          start, dur, freq: n.sourceMidi === n.midi ? n.sourceFreq : midiToFreq(n.midi), gain: ch.gain * n.vel,
          timbre: ch.timbre, track: ch.name,
        };
        withChannelFx(ch, ev, true);
        out.push(ev);
      }
    } else {
      const steps = pattern.steps[ch.id] || [];
      for (let i = 0; i < steps.length; i++) {
        if (!steps[i]) continue;
        const hits = Array.isArray(steps[i]) ? steps[i] : [
          { beat: i / STEPS_PER_BEAT, dur: STEP_DUR_BEATS, freq: 0, vel: 1 },
        ];
        for (const hit of hits) {
          const start = (startBeat + hit.beat) * beatSec;
          if (start >= endSec) continue;
          const dur = Math.min(hit.dur * beatSec, endSec - start);
          const ev = { start, dur, freq: hit.freq, gain: ch.gain * hit.vel, timbre: ch.timbre, track: ch.name };
          out.push(withChannelFx(ch, ev, false));
        }
      }
    }
  }
}

export function buildPatternSong(project, pattern) {
  const beatSec = 60 / project.tempo;
  const durationSec = (pattern.lengthBeats ?? pattern.bars * BEATS_PER_BAR) * beatSec;
  const events = [];
  appendPatternEvents(project, pattern, 0, beatSec, durationSec, events);
  events.sort((a, b) => a.start - b.start);
  return { title: project.title, tempo: project.tempo, durationSec, events };
}

export function buildArrangementSong(project) {
  const beatSec = 60 / project.tempo;
  const durationSec = (project.lengthBeats ?? project.bars * BEATS_PER_BAR) * beatSec;
  const events = [];
  for (const pl of project.arrangement) {
    const pattern = project.patterns.find((p) => p.id === pl.patternId);
    if (!pattern) continue;
    appendPatternEvents(project, pattern, pl.startBar * BEATS_PER_BAR, beatSec, durationSec, events);
  }
  events.sort((a, b) => a.start - b.start);
  return { title: project.title, tempo: project.tempo, durationSec, events };
}

export function buildSong(project, mode, pattern) {
  return mode === 'pat' ? buildPatternSong(project, pattern) : buildArrangementSong(project);
}

/* ---------------- script-compiled Song -> project ---------------- */
export function songToProject(rawSong, opts = {}) {
  const song = normalizeSong(rawSong);
  const beatSec = 60 / song.tempo;
  const barSec = BEATS_PER_BAR * beatSec;
  const bars = Math.max(1, Math.ceil(song.durationSec / barSec));
  // Reject impossible allocations before building the grid or changing the workspace.
  if (bars * STEPS_PER_BAR > 0xffffffff || song.durationSec * 48000 * 4 > 0xffffffff) {
    throw new RangeError('Song exceeds the browser engine’s 32-bit buffer capacity');
  }
  // The grid needs whole bars, but the sound can end partway through the last one.
  const lengthBeats = song.durationSec / beatSec;
  const project = {
    title: song.title,
    tempo: song.tempo,
    bars, lengthBeats,
    channels: [],
    patterns: [],
    arrangement: [],
  };
  const byTrack = new Map();
  for (const ev of song.events) {
    if (!byTrack.has(ev.track)) byTrack.set(ev.track, []);
    byTrack.get(ev.track).push(ev);
  }
  let ci = 0;
  for (const [name, evs] of byTrack) {
    const first = evs[0];
    let maxGain = 0;
    for (const e of evs) if (e.gain > maxGain) maxGain = e.gain;
    if (!(maxGain > 0)) maxGain = 0.5;
    const fx = {};
    for (const k of ['attack', 'decay', 'sustain', 'release', 'cutoff', 'delay', 'delayFeedback', 'delayMix']) {
      if (Number.isFinite(first[k])) fx[k] = first[k];
    }
    const pitched = first.timbre <= 1;
    const ch = createChannel({
      name,
      timbre: first.timbre,
      gain: Math.min(1.25, maxGain),
      color: COLORS[ci % COLORS.length],
      ...fx,
      defaultMidi: pitched ? 60 : (first.timbre === 2 ? 36 : 60),
    });
    project.channels.push(ch);
    ci++;
  }
  const pat = createPattern(opts.patternName || 'Imported', bars);
  pat.lengthBeats = lengthBeats;
  project.patterns.push(pat);
  ensureChannelData(project, pat);
  for (const [name, evs] of byTrack) {
    const ch = project.channels.find((c) => c.name === name);
    if (!ch) continue;
    if (isNoteChannel(ch)) {
      let firstMidi = null;
      for (const ev of evs) {
        if (!(ev.freq > 0)) continue;
        const midi = Math.round(freqToMidi(ev.freq));
        if (firstMidi === null) firstMidi = midi;
        const beat = Math.max(0, ev.start / beatSec);
        const dur = ev.dur / beatSec;
        if (beat >= bars * BEATS_PER_BAR) continue;
        pat.notes[ch.id].push({
          id: nextId('nt'), beat, dur: Math.min(dur, bars * BEATS_PER_BAR - beat),
          midi, sourceMidi: midi, sourceFreq: ev.freq, vel: ev.gain / ch.gain,
        });
      }
      pat.notes[ch.id].sort((a, b) => a.beat - b.beat);
      if (firstMidi !== null) ch.defaultMidi = firstMidi;
    } else {
      for (const ev of evs) {
        // Several off-grid hits can share a single editable rack cell.
        const beat = ev.start / beatSec;
        const step = Math.min(bars * STEPS_PER_BAR - 1, Math.round(beat * STEPS_PER_BEAT));
        const cells = pat.steps[ch.id];
        if (!cells[step]) cells[step] = [];
        cells[step].push({ beat, dur: ev.dur / beatSec, freq: ev.freq, vel: ev.gain / ch.gain });
      }
    }
  }
  project.arrangement.push({ id: nextId('cl'), patternId: pat.id, startBar: 0 });
  return project;
}
