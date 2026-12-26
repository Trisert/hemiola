// Original synthetic Hemiola v2 test phrases for issue #8.
// Pure ES module with no external dependencies, recordings, or filesystem I/O.

export const SAMPLE_RATE = 48000;
export const TEMPO = 120;
export const SEC_PER_BEAT = 60 / TEMPO;
export const FRAMES_PER_BEAT = SAMPLE_RATE * SEC_PER_BEAT;
export const CHANNEL_GAIN_DB = -3;
export const CHANNEL_GAIN_LIN = 10 ** (CHANNEL_GAIN_DB / 20);

export const MIDI_TO_HZ = (midi) => 440 * 2 ** ((midi - 69) / 12);

const NOTE_SEMITONE = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };

export function noteToMidi(name) {
  const m = String(name).trim().toLowerCase().match(/^([a-g])([#b]?)(-?\d+)$/);
  if (!m) throw new Error(`Invalid note name: ${name}`);
  let pc = NOTE_SEMITONE[m[1]];
  if (m[2] === '#') pc += 1;
  if (m[2] === 'b') pc -= 1;
  return 12 * (Number(m[3]) + 1) + pc;
}

function formatNotes(notes) {
  const rows = notes.map((n) => {
    const parts = [
      `beat: ${n.beat}`,
      `dur: ${n.dur}`,
      `note: '${n.note}'`,
      `vel: ${n.vel}`,
    ];
    if (n.accent) parts.push('accent: true');
    return `  { ${parts.join(', ')} },`;
  });
  return `[\n${rows.join('\n')}\n]`;
}

function buildProject({ title, bars, channelId, preset, channelParams = {}, patternName, patternBars = bars, repeat = 1, notes }) {
  const opts = { preset, gainDb: CHANNEL_GAIN_DB, ...channelParams };
  return [
    '// @hemiola 2',
    `const p = daw.project({ title: ${JSON.stringify(title)}, tempo: ${TEMPO}, bars: ${bars} })`,
    `p.channel(${JSON.stringify(channelId)}, ${JSON.stringify(opts)})`,
    `p.pattern(${JSON.stringify(patternName)}, { bars: ${patternBars} }).notes(${JSON.stringify(channelId)}, ${formatNotes(notes)})`,
    `p.clip(${JSON.stringify(patternName)}, { bar: 0, repeat: ${repeat} })`,
    '',
  ].join('\n');
}

// 1. Velocity phrase: D minor 9 contour bracketing acoustic layer thresholds (0.49, 0.79)
//    and including one accented climax note (0.92 * 1.25 = 1.15 <= 1.25 HMP2 limit).
export const VELOCITY_NOTES = [
  { beat: 0.0, dur: 0.6, note: 'd4', vel: 0.18 },
  { beat: 0.75, dur: 0.6, note: 'f4', vel: 0.35 },
  { beat: 1.5, dur: 0.6, note: 'a4', vel: 0.48 },
  { beat: 2.25, dur: 0.6, note: 'c5', vel: 0.50 },
  { beat: 3.0, dur: 0.6, note: 'd5', vel: 0.68 },
  { beat: 3.75, dur: 0.6, note: 'e5', vel: 0.78 },
  { beat: 4.5, dur: 0.6, note: 'f5', vel: 0.80 },
  { beat: 5.25, dur: 0.6, note: 'g5', vel: 0.92, accent: true },
  { beat: 6.0, dur: 0.6, note: 'a4', vel: 0.56 },
  { beat: 6.75, dur: 1.0, note: 'd4', vel: 0.24 },
];

export const VELOCITY_FLAT_NOTES = VELOCITY_NOTES.map(({ beat, dur, note }) => ({
  beat,
  dur,
  note,
  vel: 0.60,
}));

// 2. Legato phrase: close stepwise gaps (<= 100 ms), 10 ms dyad grouping (< 25 ms),
//    a deliberate 200 ms rest gap (> 100 ms, must not bridge), and a phrase boundary
//    at beat 8 with breathMs = 120.
export const LEGATO_NOTES = [
  { beat: 0.0, dur: 0.9, note: 'e4', vel: 0.65 },
  { beat: 1.0, dur: 0.85, note: 'f4', vel: 0.68 },
  { beat: 2.0, dur: 0.9, note: 'g4', vel: 0.72 },
  { beat: 3.0, dur: 0.92, note: 'a4', vel: 0.76 },
  { beat: 4.0, dur: 0.9, note: 'g4', vel: 0.74 },
  { beat: 4.02, dur: 0.88, note: 'b4', vel: 0.62 },
  { beat: 5.0, dur: 0.6, note: 'c5', vel: 0.78 },
  { beat: 6.0, dur: 0.9, note: 'b4', vel: 0.70 },
  { beat: 7.0, dur: 0.95, note: 'a4', vel: 0.66 },
  { beat: 8.0, dur: 0.9, note: 'g4', vel: 0.64 },
  { beat: 9.0, dur: 0.9, note: 'f4', vel: 0.60 },
  { beat: 10.0, dur: 0.9, note: 'e4', vel: 0.56 },
  { beat: 11.0, dur: 0.8, note: 'd4', vel: 0.52 },
];

// 3. Sustain phrase: overlapping pedal-like harmonic entries across Fmaj9 -> Dm9 -> G,
//    paired with explicit ADSR envelope and phrase arc swell.
export const SUSTAIN_NOTES = [
  { beat: 0.0, dur: 4.0, note: 'f3', vel: 0.65 },
  { beat: 1.0, dur: 3.0, note: 'c4', vel: 0.60 },
  { beat: 2.0, dur: 2.0, note: 'e4', vel: 0.62 },
  { beat: 3.0, dur: 1.5, note: 'a4', vel: 0.70 },
  { beat: 4.0, dur: 4.0, note: 'd3', vel: 0.72 },
  { beat: 5.0, dur: 3.0, note: 'a3', vel: 0.66 },
  { beat: 6.0, dur: 2.0, note: 'c4', vel: 0.68 },
  { beat: 7.0, dur: 1.5, note: 'f4', vel: 0.70 },
  { beat: 8.0, dur: 2.5, note: 'g3', vel: 0.62 },
  { beat: 8.5, dur: 2.0, note: 'd4', vel: 0.58 },
  { beat: 9.0, dur: 1.5, note: 'b3', vel: 0.55 },
];

export const SUSTAIN_DRY_NOTES = SUSTAIN_NOTES.map(({ beat, note, vel }) => ({
  beat,
  dur: 0.4,
  note,
  vel,
}));

// 4. Repeated-note phrase: 1-bar ostinato repeated 2x via playlist repeat, exercising
//    same-pitch 16th/8th IOIs, alternating accents, crescendo, and accent boost.
export const REPEATED_BAR_NOTES = [
  { beat: 0.0, dur: 0.2, note: 'c4', vel: 0.86 },
  { beat: 0.25, dur: 0.2, note: 'c4', vel: 0.36 },
  { beat: 0.5, dur: 0.2, note: 'c4', vel: 0.62 },
  { beat: 0.75, dur: 0.2, note: 'c4', vel: 0.40 },
  { beat: 1.0, dur: 0.38, note: 'c4', vel: 0.42 },
  { beat: 1.5, dur: 0.38, note: 'c4', vel: 0.58 },
  { beat: 2.0, dur: 0.38, note: 'c4', vel: 0.74 },
  { beat: 2.5, dur: 0.38, note: 'c4', vel: 0.90 },
  { beat: 3.0, dur: 0.2, note: 'g3', vel: 0.94, accent: true },
  { beat: 3.25, dur: 0.2, note: 'g3', vel: 0.52 },
  { beat: 3.5, dur: 0.2, note: 'g3', vel: 0.68 },
  { beat: 3.75, dur: 0.2, note: 'g3', vel: 0.44 },
];

export const REPEATED_FLAT_BAR_NOTES = REPEATED_BAR_NOTES.map(({ beat, dur, note }) => ({
  beat,
  dur,
  note,
  vel: 0.65,
}));

export function expandRepeated(barNotes, repeat = 2, barBeats = 4) {
  const out = [];
  for (let r = 0; r < repeat; r++) {
    for (const n of barNotes) {
      out.push({ ...n, beat: n.beat + r * barBeats });
    }
  }
  return out;
}

export const SUSTAIN_ADSR = { attack: 0.04, decay: 0.25, sustain: 0.82, release: 0.9 };
export const SUSTAIN_DRY_ADSR = { attack: 0.005, decay: 0.08, sustain: 0.25, release: 0.06 };
export const LEGATO_EXPRESSION = { articulation: 'legato', phraseBeats: 8, breathMs: 120 };
export const NATURAL_EXPRESSION = { articulation: 'natural' };
export const SUSTAIN_EXPRESSION = { articulation: 'natural', phraseBeats: 8, arc: 0.16 };

export function buildVelocityPhrase({ preset = 'epiano' } = {}) {
  return buildProject({
    title: 'Issue 8 - Velocity Contour',
    bars: 2,
    channelId: 'keys',
    preset,
    patternName: 'vel_contour',
    notes: VELOCITY_NOTES,
  });
}

export function buildVelocityFlatPhrase({ preset = 'epiano' } = {}) {
  return buildProject({
    title: 'Issue 8 - Velocity Flat Control',
    bars: 2,
    channelId: 'keys',
    preset,
    patternName: 'vel_flat',
    notes: VELOCITY_FLAT_NOTES,
  });
}

export function buildLegatoPhrase({ preset = 'fm_lead' } = {}) {
  return buildProject({
    title: 'Issue 8 - Legato Articulation',
    bars: 3,
    channelId: 'lead',
    preset,
    channelParams: { attack: 0.01, release: 0.12, expression: LEGATO_EXPRESSION },
    patternName: 'legato_line',
    notes: LEGATO_NOTES,
  });
}

export function buildLegatoNaturalPhrase({ preset = 'fm_lead' } = {}) {
  return buildProject({
    title: 'Issue 8 - Legato Natural Control',
    bars: 3,
    channelId: 'lead',
    preset,
    channelParams: { attack: 0.01, release: 0.12, expression: NATURAL_EXPRESSION },
    patternName: 'legato_natural',
    notes: LEGATO_NOTES,
  });
}

export function buildSustainPhrase({ preset = 'warm_pad' } = {}) {
  return buildProject({
    title: 'Issue 8 - Sustain Harmony',
    bars: 3,
    channelId: 'pad',
    preset,
    channelParams: { ...SUSTAIN_ADSR, expression: SUSTAIN_EXPRESSION },
    patternName: 'sustain_harmony',
    notes: SUSTAIN_NOTES,
  });
}

export function buildSustainDryPhrase({ preset = 'warm_pad' } = {}) {
  return buildProject({
    title: 'Issue 8 - Sustain Dry Control',
    bars: 3,
    channelId: 'pad',
    preset,
    channelParams: { ...SUSTAIN_DRY_ADSR },
    patternName: 'sustain_dry',
    notes: SUSTAIN_DRY_NOTES,
  });
}

export function buildRepeatedPhrase({ preset = 'epiano' } = {}) {
  return buildProject({
    title: 'Issue 8 - Repeated Notes Dynamic',
    bars: 2,
    channelId: 'keys',
    preset,
    patternName: 'repeat_ostinato',
    patternBars: 1,
    repeat: 2,
    notes: REPEATED_BAR_NOTES,
  });
}

export function buildRepeatedFlatPhrase({ preset = 'epiano' } = {}) {
  return buildProject({
    title: 'Issue 8 - Repeated Notes Flat Control',
    bars: 2,
    channelId: 'keys',
    preset,
    patternName: 'repeat_flat',
    patternBars: 1,
    repeat: 2,
    notes: REPEATED_FLAT_BAR_NOTES,
  });
}
