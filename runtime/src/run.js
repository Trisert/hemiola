import { Host, Runtime } from 'psychoscript';
import { STRUDEL_LIB_SOURCE } from './strudel-guest-source.js';

// Appended to every guest program. It runs inside PsychoScript, queries each
// track's Strudel pattern over the requested duration, and returns the Song
// JSON described in docs/ABI.md.
const CONVERTER = `
if (typeof title === 'undefined') { throw new Error('song script must define title'); }
if (typeof tempo === 'undefined') { throw new Error('song script must define tempo'); }
if (typeof durationSec === 'undefined') { throw new Error('song script must define durationSec'); }
if (typeof tracks === 'undefined') { throw new Error('song script must define tracks'); }
const __sb_title = String(title);
const __sb_tempo = Number(tempo);
const __sb_duration = Number(durationSec);
if (!(__sb_tempo > 0)) { throw new Error('tempo must be > 0'); }
if (!(__sb_duration > 0)) { throw new Error('durationSec must be > 0'); }
const __sb_sec_per_cycle = (60 / __sb_tempo) * 4;
const __sb_cycles = __sb_duration / __sb_sec_per_cycle;
const __sb_events = [];
const __sb_trackSeed = (text) => {
  let h = 1;
  for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) % 2147483647;
  return h;
};
const __sb_opt = (v, lo, hi) => {
  if (typeof v !== 'number' || !Number.isFinite(v)) return null;
  if (v < lo) return lo;
  if (v > hi) return hi;
  return v;
};
const __sb_notes = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
const __sb_num = (x) => {
  if (typeof x === 'number') return x;
  if (typeof x === 'string') {
    const n = Number(x);
    return Number.isFinite(n) ? n : NaN;
  }
  if (x && typeof x === 'object') {
    if (typeof x.valueOf === 'function') {
      const n = Number(x.valueOf());
      if (Number.isFinite(n)) return n;
    }
  }
  return NaN;
};
const __sb_noteMidi = (v) => {
  if (typeof v === 'number') return v;
  if (typeof v === 'string') {
    const s = v.trim().toLowerCase();
    const direct = Number(s);
    if (s !== '' && Number.isFinite(direct)) return direct;
    const m = s.match(/^([a-g])([#sb]?)(-?\\d+)$/);
    if (!m) return NaN;
    let pc = __sb_notes[m[1]];
    if (m[2] === '#' || m[2] === 's') pc += 1;
    if (m[2] === 'b') pc -= 1;
    return 12 * (Number(m[3]) + 1) + pc;
  }
  return NaN;
};
const __sb_freq = (midi) => 440 * Math.pow(2, (midi - 69) / 12);
const __sb_timbreFor = (name, fallback) => {
  if (typeof name !== 'string') return fallback;
  const s = name.toLowerCase();
  if (s.indexOf('bd') === 0 || s.indexOf('kick') === 0 || s.indexOf('sd') === 0 || s.indexOf('snare') === 0 || s.indexOf('cp') === 0) return 2;
  if (s.indexOf('hh') === 0 || s.indexOf('oh') === 0 || s.indexOf('hat') === 0 || s.indexOf('ch') === 0 || s.indexOf('cy') === 0 || s.indexOf('sh') === 0) return 3;
  return fallback;
};
for (const __sb_tr of tracks) {
  if (!__sb_tr || !__sb_tr.pat) continue;
  const __sb_name = String(__sb_tr.name || 'track');
  let __sb_timbre = typeof __sb_tr.timbre === 'number' ? __sb_tr.timbre : 0;
  const __sb_tgain = typeof __sb_tr.gain === 'number' ? __sb_tr.gain : 1;
  let __sb_swing = typeof __sb_tr.swing === 'number' && Number.isFinite(__sb_tr.swing) ? __sb_tr.swing : 0;
  if (__sb_swing < 0) __sb_swing = 0;
  if (__sb_swing > 0.5) __sb_swing = 0.5;
  let __sb_humanize = typeof __sb_tr.humanize === 'number' && Number.isFinite(__sb_tr.humanize) ? __sb_tr.humanize : 0;
  if (__sb_humanize < 0) __sb_humanize = 0;
  if (__sb_humanize > 0.25) __sb_humanize = 0.25;
  let __sb_humanizeGain = typeof __sb_tr.humanizeGain === 'number' && Number.isFinite(__sb_tr.humanizeGain) ? __sb_tr.humanizeGain : 0;
  if (__sb_humanizeGain < 0) __sb_humanizeGain = 0;
  if (__sb_humanizeGain > 1) __sb_humanizeGain = 1;
  const __sb_attack = __sb_opt(__sb_tr.attack, 0, 5);
  const __sb_decay = __sb_opt(__sb_tr.decay, 0.01, 5);
  const __sb_sustain = __sb_opt(__sb_tr.sustain, 0, 1);
  const __sb_release = __sb_opt(__sb_tr.release, 0.01, 5);
  let __sb_cutoff = __sb_opt(__sb_tr.cutoff, 0, 20000);
  if (__sb_cutoff !== null && __sb_cutoff > 0 && __sb_cutoff < 20) __sb_cutoff = 20;
  const __sb_delay = __sb_opt(__sb_tr.delay, 0, 2);
  const __sb_delayFeedback = __sb_opt(__sb_tr.delayFeedback, 0, 0.9);
  const __sb_delayMix = __sb_opt(__sb_tr.delayMix, 0, 1);
  const __sb_seed = __sb_trackSeed(__sb_name);
  let __sb_idx = 0;
  const __sb_pitched = __sb_timbre === 0 || __sb_timbre === 1;
  const __sb_haps = __sb_tr.pat.queryArc(0, __sb_cycles);
  for (const __sb_h of __sb_haps) {
    const __sb_span = __sb_h.whole || __sb_h.part;
    if (!__sb_span) continue;
    let __sb_b = __sb_num(__sb_span.begin);
    let __sb_e = __sb_num(__sb_span.end);
    if (!Number.isFinite(__sb_b) || !Number.isFinite(__sb_e)) continue;
    if (__sb_b < 0) __sb_b = 0;
    if (__sb_e > __sb_cycles) __sb_e = __sb_cycles;
    if (__sb_e <= __sb_b) continue;
    const __sb_val = __sb_h.value;
    let __sb_gain = __sb_tgain;
    let __sb_timbre_ev = __sb_timbre;
    let __sb_freq_v = 0;
    let __sb_hasV = true;
    let __sb_drumName = undefined;
    let __sb_noteVal = undefined;
    if (typeof __sb_val === 'number' || typeof __sb_val === 'string') {
      if (__sb_pitched) __sb_noteVal = __sb_val;
      else __sb_drumName = __sb_val;
    } else if (__sb_val && typeof __sb_val === 'object') {
      if (typeof __sb_val.note !== 'undefined') __sb_noteVal = __sb_val.note;
      else if (__sb_pitched && typeof __sb_val.n !== 'undefined') __sb_noteVal = __sb_val.n;
      if (typeof __sb_val.s !== 'undefined') __sb_drumName = __sb_val.s;
      if (typeof __sb_val.sound !== 'undefined') __sb_drumName = __sb_val.sound;
      if (typeof __sb_val.gain !== 'undefined') {
        const __sb_g = __sb_num(__sb_val.gain);
        if (Number.isFinite(__sb_g)) __sb_gain = __sb_gain * __sb_g;
      }
    } else {
      __sb_hasV = false;
    }
    if (!__sb_hasV) continue;
    if (typeof __sb_drumName === 'string') {
      const __sb_dn = __sb_drumName.trim().toLowerCase();
      if (__sb_dn === '-' || __sb_dn === '~' || __sb_dn === '' || __sb_dn === 'rest') continue;
      if (!__sb_pitched) __sb_timbre_ev = __sb_timbreFor(__sb_dn, __sb_timbre);
      else if (__sb_noteVal === undefined) { __sb_noteVal = __sb_drumName; }
    }
    if (__sb_pitched) {
      const __sb_midi = __sb_noteMidi(__sb_noteVal);
      if (!Number.isFinite(__sb_midi)) continue;
      __sb_freq_v = __sb_freq(__sb_midi);
    } else {
      __sb_freq_v = 0;
    }
    if (!Number.isFinite(__sb_gain) || __sb_gain <= 0) continue;
    let __sb_start_v = __sb_b * __sb_sec_per_cycle;
    const __sb_dur_v = (__sb_e - __sb_b) * __sb_sec_per_cycle;
    if (__sb_swing > 0) {
      const __sb_pos = ((__sb_start_v / __sb_sec_per_cycle) % 1 + 1) % 1;
      const __sb_eighth = __sb_pos * 8;
      if (Math.floor(__sb_eighth) % 2 === 1) {
        __sb_start_v = __sb_start_v + __sb_swing * (__sb_sec_per_cycle / 8);
      }
    }
    if (__sb_humanize > 0) {
      const __sb_r = ((__sb_seed + (__sb_idx + 1) * 48271) % 2147483647) / 2147483647;
      __sb_start_v = __sb_start_v + (__sb_r * 2 - 1) * __sb_humanize;
    }
    if (__sb_start_v < 0) __sb_start_v = 0;
    let __sb_gain_v = __sb_gain;
    if (__sb_humanizeGain > 0) {
      const __sb_r2 = ((__sb_seed + (__sb_idx + 1) * 69621 + 12345) % 2147483647) / 2147483647;
      __sb_gain_v = __sb_gain_v * (1 + (__sb_r2 * 2 - 1) * __sb_humanizeGain);
      if (__sb_gain_v < 0.001) __sb_gain_v = 0.001;
    }
    __sb_idx = __sb_idx + 1;
    if (__sb_start_v >= __sb_duration) continue;
    const __sb_ev = {
      start: __sb_start_v,
      dur: __sb_dur_v,
      freq: __sb_freq_v,
      gain: __sb_gain_v,
      timbre: __sb_timbre_ev,
      track: __sb_name,
    };
    if (__sb_attack !== null) __sb_ev.attack = __sb_attack;
    if (__sb_decay !== null) __sb_ev.decay = __sb_decay;
    if (__sb_sustain !== null) __sb_ev.sustain = __sb_sustain;
    if (__sb_release !== null) __sb_ev.release = __sb_release;
    if (__sb_cutoff !== null) __sb_ev.cutoff = __sb_cutoff;
    if (__sb_delay !== null) __sb_ev.delay = __sb_delay;
    if (__sb_delayFeedback !== null) __sb_ev.delayFeedback = __sb_delayFeedback;
    if (__sb_delayMix !== null) __sb_ev.delayMix = __sb_delayMix;
    __sb_events.push(__sb_ev);
  }
}
__sb_events.sort((a, b) => a.start - b.start);
return { title: __sb_title, tempo: __sb_tempo, durationSec: __sb_duration, events: __sb_events };
`;

function mapRunError(err, source) {
  const rawMsg = String(err && err.message ? err.message : 'psychoscript execution failed');
  const offset = (STRUDEL_LIB_SOURCE.match(/\n/g) || []).length + 1;
  const lineCount = source.split('\n').length;
  const mapLine = (n) => (Number.isInteger(n) && n > offset && n <= offset + lineCount) ? n - offset : null;
  let location = null;
  let rawLine = null;
  let rawCol = 0;
  if (err && err.location && typeof err.location.line === 'number') {
    rawLine = err.location.line;
    rawCol = typeof err.location.column === 'number' ? err.location.column : 0;
  } else if (err && Array.isArray(err.location) && typeof err.location[0] === 'number') {
    rawLine = err.location[0];
    rawCol = Number(err.location[1] || 0);
  }
  if (rawLine !== null) {
    const ul = mapLine(rawLine);
    if (ul !== null) location = { line: ul, column: rawCol };
  }
  let message = rawMsg.replace(/<program>:(\d+):(\d+)/g, (all, l, c) => {
    const ul = mapLine(Number(l));
    return ul !== null ? `song.js:${ul}:${c}` : all;
  });
  message = message.split('\n').map((line) => {
    const m = line.match(/^(\s*>?\s*)(\d+)( \|.*)$/);
    if (!m) return line;
    const ul = mapLine(Number(m[2]));
    return ul !== null ? `${m[1]}${ul}${m[3]}` : line;
  }).join('\n');
  if (rawMsg.includes('has already been declared')) {
    message += '\nHint: this identifier likely clashes with a Strudel export in the guest scope (e.g. signal); rename the variable.';
  }
  return { message, location };
}

function makeRuntime() {
  return Runtime.make({
    globalObject: { name: 'globalThis' },
    limits: { timeoutMs: 8000, maxOutputBytes: 2_000_000 },
    globals: () => ({
      performance: { now: Host.fn(() => 0) },
      console: {
        log: Host.fn(() => undefined),
        warn: Host.fn(() => undefined),
        error: Host.fn(() => undefined),
      },
    }),
  });
}

export async function run(source, opts = {}) {
  if (typeof source !== 'string' || !source.trim()) {
    throw new Error('empty song script');
  }
  const program = STRUDEL_LIB_SOURCE + '\n' + source + '\n' + CONVERTER;
  const runtime = makeRuntime();
  const out = await runtime.execute(program);
  if (!out || !out.ok) {
    const err = out && out.error ? out.error : { message: 'psychoscript execution failed' };
    const mapped = mapRunError(err, source);
    const e = new Error(mapped.message);
    e.kind = err.kind;
    e.location = mapped.location;
    throw e;
  }
  const song = out.value;
  if (!song || typeof song !== 'object' || !Array.isArray(song.events)) {
    throw new Error('song script did not return a Song object');
  }
  return song;
}
