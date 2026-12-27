// The daemon owns the source, IR and compiled events. The rack is an editable
// projection of a revision. Only explicit changes become source operations.
import * as P from './project.js';

const BRIDGE_PARAMS = new Set([
  'attack', 'decay', 'sustain', 'release', 'cutoff', 'delay', 'delayFeedback', 'delayMix',
]);
const BRIDGE_SYNTHS = new Set(['fm', 'pluck', 'kick', 'hat']);

function isFiniteNum(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

// Compare ProjectIR + native capabilities against what the browser mono v1 preview renders.
// Mirrors rust/src/bridge.rs (no pan, sends, buses, automation, channel mute/solo, extra params,
// custom instruments, or master DSP) and surfaces capabilities.ignored from the native API.
export function previewNotice(ir, capabilities = null) {
  const nativeIgnored = Array.isArray(capabilities?.ignored)
    ? capabilities.ignored.filter((x) => typeof x === 'string' && x.trim())
    : [];
  const previewOnly = [];
  const details = [];

  if (ir && typeof ir === 'object') {
    const channels = Array.isArray(ir.channels) ? ir.channels : [];
    const buses = Array.isArray(ir.mixer?.buses) ? ir.mixer.buses : [];
    const sends = Array.isArray(ir.mixer?.sends) ? ir.mixer.sends : [];
    const automation = Array.isArray(ir.automation) ? ir.automation : [];
    const master = ir.mixer?.master;
    const meter = ir.meta?.timeSig;
    if (Array.isArray(meter) && (meter[0] !== 4 || meter[1] !== 4)) {
      previewOnly.push('meter');
      details.push(`time signature: ${meter.join('/')}`);
    }

    const panned = [
      ...channels.filter((c) => isFiniteNum(c?.pan) && c.pan !== 0).map((c) => c.id),
      ...buses.filter((b) => isFiniteNum(b?.pan) && b.pan !== 0).map((b) => `bus:${b.id}`),
    ];
    if (panned.length) {
      previewOnly.push('pan');
      details.push(`pan: ${panned.join(', ')}`);
    }

    const activeSendChannels = channels.filter((c) =>
      c?.sends && typeof c.sends === 'object' && Object.values(c.sends).some((v) => isFiniteNum(v) && v !== 0),
    );
    if (sends.length || activeSendChannels.length) {
      previewOnly.push('sends');
      const ids = sends.map((s) => s?.id).filter(Boolean);
      details.push(`sends${ids.length ? ': ' + ids.join(', ') : ''}`);
    }

    const busChannels = channels.filter((c) => typeof c?.bus === 'string' && c.bus.trim());
    if (buses.length || busChannels.length) {
      previewOnly.push('buses');
      const ids = buses.map((b) => b?.id).filter(Boolean);
      const hasInsert = buses.some((b) => b?.insert && Object.keys(b.insert).length > 0);
      details.push(`buses${ids.length ? ': ' + ids.join(', ') : ''}${hasInsert ? ' (with insert)' : ''}`);
    }

    if (automation.length) {
      previewOnly.push('automation');
      const targets = automation.map((a) => a?.target).filter(Boolean);
      details.push(`automation: ${targets.length ? targets.join(', ') : automation.length + ' lane(s)'}`);
    }

    const masterReasons = [];
    if (master && typeof master === 'object') {
      if (isFiniteNum(master.gainDb) && master.gainDb !== 0) masterReasons.push(`gainDb ${master.gainDb}`);
      if (master.bypassComp === true) masterReasons.push('bypassComp');
      if (master.comp && typeof master.comp === 'object') masterReasons.push('comp');
      if (master.fade && typeof master.fade === 'object') masterReasons.push('fade');
      if (isFiniteNum(master.ceilingDb) && master.ceilingDb !== -1) masterReasons.push(`ceilingDb ${master.ceilingDb}`);
    }
    if (masterReasons.length) {
      previewOnly.push('master');
      details.push(`master DSP: ${masterReasons.join(', ')}`);
    }

    const muteSolo = channels.filter((c) => c?.mute === true || c?.solo === true).map((c) => c.id);
    if (muteSolo.length) {
      previewOnly.push('mute/solo');
      details.push(`channel mute/solo: ${muteSolo.join(', ')}`);
    }

    const extraParams = new Set();
    const mappedSynths = [];
    for (const c of channels) {
      if (c?.params && typeof c.params === 'object') {
        for (const [k, v] of Object.entries(c.params)) {
          if (v !== null && v !== undefined && !BRIDGE_PARAMS.has(k)) extraParams.add(k);
        }
      }
      for (const key of Object.keys(c?.groove ?? {})) {
        if (!['swing', 'humanize', 'humanizeGain'].includes(key)) extraParams.add(`groove.${key}`);
      }
      const raw = (typeof c?.synth === 'string' && c.synth.trim())
        || (typeof c?.preset === 'string' && c.preset.trim())
        || '';
      if (raw && !BRIDGE_SYNTHS.has(raw.toLowerCase())) {
        mappedSynths.push(`${c.id} (${raw})`);
      }
    }
    if (ir.instruments && typeof ir.instruments === 'object' && Object.keys(ir.instruments).length > 0) {
      previewOnly.push('instruments');
      details.push(`instruments: ${Object.keys(ir.instruments).join(', ')}`);
    }
    if (extraParams.size) {
      previewOnly.push('params');
      details.push(`params: ${[...extraParams].join(', ')}`);
    }
    if (mappedSynths.length) {
      previewOnly.push('synths');
      details.push(`4-timbre approx: ${mappedSynths.join(', ')}`);
    }
  }

  const unsupported = previewOnly.length > 0 || nativeIgnored.length > 0;
  const formatLabel = capabilities?.format
    ? `${capabilities.format}${capabilities.version ? ' v' + capabilities.version : ''}`
    : (ir ? 'HMP2' : null);

  let chipText = 'preview: mono';
  if (previewOnly.length) {
    const shown = previewOnly.slice(0, 2).join(', ');
    const more = previewOnly.length - 2;
    chipText = `preview: mono · ${shown}${more > 0 ? ', +' + more : ''}`;
  } else if (nativeIgnored.length) {
    chipText = `preview: mono · ${nativeIgnored.length} ignored`;
  }

  const lines = [
    formatLabel
      ? `Browser preview is 48 kHz mono (native render: ${formatLabel}).`
      : 'Browser preview is 48 kHz mono (4-timbre synth).',
  ];
  if (details.length) lines.push(`Not in browser preview: ${details.join('; ')}.`);
  if (nativeIgnored.length) lines.push(`Ignored by native engine: ${nativeIgnored.join('; ')}.`);

  return {
    mono: true,
    formatLabel,
    previewOnly,
    nativeIgnored,
    details,
    unsupported,
    badgeText: unsupported ? 'MONO · LIMITED' : 'MONO',
    chipText,
    detailText: lines.join('\n'),
  };
}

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
