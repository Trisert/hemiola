// The daemon owns the source, IR and compiled events. The rack is an editable
// projection of a revision. Only explicit changes become source operations.
import * as P from './project.js';

export function projectView({ ir, song, timbres }) {
  if (!ir) return P.songToProject(song, { patternName: 'Session' });
  const channels = ir.channels.map((c, i) => P.createChannel({
    name: c.id, timbre: timbres[i], gain: 10 ** ((c.gainDb ?? 0) / 20),
    color: P.COLORS[i % P.COLORS.length],
  }));
  const byName = new Map(channels.map(c => [c.name, c]));
  const project = { title: song.title, tempo: song.tempo, bars: ir.meta.bars,
    channels, patterns: [], arrangement: [] };
  for (const [name, pattern] of Object.entries(ir.patterns)) {
    const pat = P.addPattern(project, pattern.bars, name);
    pattern.notes.forEach((n, index) => {
      const ch = byName.get(n.ch);
      if (P.isNoteChannel(ch)) {
        const midi = n.midi ?? (n.freq > 0 ? Math.round(P.freqToMidi(n.freq)) : ch.defaultMidi);
        pat.notes[ch.id].push({ ...n, midi, index, id: P.nextId('nt'), originalMidi: midi });
      } else {
        const step = Math.min(pat.bars * 16 - 1, Math.round(n.beat * 4));
        const cells = pat.steps[ch.id];
        if (!cells[step]) cells[step] = [];
        cells[step].push({ index });
      }
    });
  }
  ir.playlist.forEach((clip, index) => {
    const pat = project.patterns.find(p => p.name === clip.pattern);
    for (let r = 0; r < (clip.repeat ?? 1); r++) {
      const startBar = clip.bar + r * pat.bars;
      if (startBar >= project.bars) break;
      project.arrangement.push({ id: P.nextId('cl'), patternId: pat.id, startBar,
        clipIndex: index, repeatIndex: r, muted: clip.mute });
    }
  });
  return project;
}

export function operations(ir, project) {
  if (!ir) return [];
  const ops = [];
  project.channels.forEach((ch, i) => {
    if (ch.gain !== 10 ** ((ir.channels[i].gainDb ?? 0) / 20)) {
      ops.push({ kind: 'level', ch: ch.name, gainDb: ch.gain ? 20 * Math.log10(ch.gain) : -10000 });
    }
  });
  for (const pl of project.arrangement) {
    const clip = ir.playlist[pl.clipIndex];
    if (!pl.repeatIndex && clip.bar !== pl.startBar) {
      ops.push({ kind: 'move', index: pl.clipIndex, pattern: clip.pattern, from: clip.bar, bar: pl.startBar });
    }
  }
  for (const p of project.patterns) {
    const original = ir.patterns[p.name];
    if (!original) continue;
    const kept = new Set(), added = [];
    for (const ch of project.channels) {
      for (const n of p.notes[ch.id]) {
        const old = original.notes[n.index];
        if (old && old.beat === n.beat && old.dur === n.dur && n.midi === n.originalMidi) {
          kept.add(n.index);
        } else {
          const pitch = old && n.midi === n.originalMidi ? { midi: old.midi, freq: old.freq } : { midi: n.midi, freq: 0 };
          added.push({ ch: ch.name, beat: n.beat, dur: n.dur, ...pitch, vel: n.vel, accent: old?.accent ?? false });
        }
      }
      p.steps[ch.id].forEach((cell, step) => {
        if (Array.isArray(cell)) cell.forEach(hit => kept.add(hit.index));
        else if (cell) added.push({ ch: ch.name, beat: step / 4, dur: 0.25, midi: null, freq: 0, vel: 1, accent: false });
      });
    }
    // Remove backwards so the source indices of earlier notes remain valid.
    for (let index = original.notes.length - 1; index >= 0; index--) {
      if (kept.has(index)) continue;
      const { ch, beat, midi, freq } = original.notes[index];
      ops.push({ kind: 'remove', pattern: p.name, index, ch, beat, midi, freq });
    }
    for (const note of added) ops.push({ kind: 'add', pattern: p.name, note });
  }
  return ops;
}

export function moveClip(project, ir, placement, delta) {
  const clip = ir.playlist[placement.clipIndex];
  const bars = ir.patterns[clip.pattern].bars;
  const start = Math.max(0, Math.min(project.bars - bars * (clip.repeat ?? 1), delta - placement.repeatIndex * bars));
  for (const pl of project.arrangement) {
    if (pl.clipIndex === placement.clipIndex) pl.startBar = start + pl.repeatIndex * bars;
  }
}

export async function request(name, base, action, extra = {}) {
  const response = await fetch('/api/studio', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Hemiola-Studio': '1' },
    body: JSON.stringify({ name, rev: base?.rev, hash: base?.sourceHash, action, ...extra }),
  });
  if (response.status === 405 || response.status === 404) throw Error('Shared sessions require the native hem serve');
  const result = await response.json();
  if (!response.ok) throw Error(result.error?.message || result.error || 'Session unavailable');
  return result;
}
