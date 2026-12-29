// shared/daw.js — Hemiola ProjectIR v1 builder (pure JS, no modules/DOM/timers).
// Works both in Node (loaded via vm/new Function) and inside the PsychoScript guest.
// Define the global function createDaw(); calling it returns a fresh `daw` facade.
// Decisions:
// - 1 bar = 4 beats (4/4 only); 1 cycle/bar = 4 beats, 16th grid step = 0.25 beat.
// - proj.pattern(name,{bars}) registers the pattern immediately and returns a builder.
// - note/midi notes keep freq = 0; freq notes keep midi = null (schema requires both).
// - Unknown channel opts (macros) are merged into `params` (opts.params wins).
// - fromStrudel converts haps from queryArc(0, bars): beat = begin*4, dur = (end-begin)*4;
//   vel = (opts.vel ?? 0.9) * gain clamped to 0..1; note/n/note names -> midi;
//   freq -> freq; s/sound or unknown names -> drum (midi null, freq 0); rests/gain<=0 skipped.
function createDaw() {
  const SEND_TYPES = { reverb: true, delay: true, chorus: true };
  const CURVES = { linear: true, exp: true, step: true };
  const NOTE_PC = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
  const HIT_STEPS = { x: true, X: true, o: true, O: true, '1': true };
  const REST_STEPS = { '.': true, '-': true, '~': true, '0': true };
  const REST_NAMES = { '-': true, '~': true, '': true, rest: true };
  let automationOrd = 0;
  let latestProject = null;
  // Source-level overrides are replayed after the generators. Never replace a
  // generated pattern with a flattened copy of its current output.
  const edits = [];
  function applyEdits(ir) {
    for (let i = 0; i < edits.length; i++) {
      const op = edits[i];
      if (op.kind === 'level') {
        let found = false;
        for (let j = 0; j < ir.channels.length; j++) {
          if (ir.channels[j].id === op.ch) {
            ir.channels[j].gainDb = op.gainDb;
            found = true;
          }
        }
        if (!found) fail('Studio: channel changed: ' + op.ch);
      } else if (op.kind === 'move') {
        const clip = ir.playlist[op.index];
        if (!clip || clip.pattern !== op.pattern || clip.bar !== op.from) fail('Studio: clip changed: ' + op.pattern);
        clip.bar = op.bar;
      } else {
        if (!hasOwn(ir.patterns, op.pattern)) fail('Studio: unknown pattern: ' + op.pattern);
        const notes = ir.patterns[op.pattern].notes;
        if (op.kind === 'add') {
          notes.push(op.note);
        } else if (op.kind === 'remove') {
          const n = notes[op.index];
          if (!n || n.ch !== op.ch || Math.abs(n.beat - op.beat) > 0.000001 || n.midi !== op.midi || n.freq !== op.freq) {
            fail('Studio: note changed: ' + op.pattern + ' at ' + op.beat);
          }
          notes.splice(op.index, 1);
        } else fail('Studio: unknown edit');
      }
    }
    return ir;
  }

  const hasOwn = function (obj, key) {
    return Object.prototype.hasOwnProperty.call(obj, key);
  };
  const fail = function (msg) {
    throw new Error(msg);
  };
  const isObj = function (v) {
    return v !== null && typeof v === 'object' && !Array.isArray(v);
  };
  const isNum = function (v) {
    return typeof v === 'number' && Number.isFinite(v);
  };
  const isInt = function (v) {
    return isNum(v) && Math.floor(v) === v;
  };
  const num = function (x) {
    if (typeof x === 'number') return x;
    if (typeof x === 'string') {
      if (x.trim() === '') return NaN;
      return Number(x);
    }
    if (x && typeof x === 'object' && typeof x.valueOf === 'function') {
      return Number(x.valueOf());
    }
    return NaN;
  };
  const cleanId = function (id, where) {
    if (typeof id !== 'string' || id.trim() === '') {
      fail(where + ': id must be a non-empty string');
    }
    return id.trim();
  };
  const cloneValue = function (v) {
    if (v === null || v === undefined) return v;
    const t = typeof v;
    if (t === 'number' || t === 'string' || t === 'boolean') return v;
    if (Array.isArray(v)) {
      const out = [];
      for (let i = 0; i < v.length; i++) out.push(cloneValue(v[i]));
      return out;
    }
    if (t === 'object') {
      const out = {};
      for (const k in v) {
        if (hasOwn(v, k)) out[k] = cloneValue(v[k]);
      }
      return out;
    }
    fail('params contain unsupported value of type ' + t);
  };
  const clonePlain = function (v, where) {
    if (!isObj(v)) fail(where + ' must be a plain object');
    return cloneValue(v);
  };

  const tryNoteToMidi = function (v) {
    if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
    if (typeof v !== 'string') return NaN;
    const s = v.trim().toLowerCase();
    if (s === '') return NaN;
    const direct = Number(s);
    if (Number.isFinite(direct)) return direct;
    const m = s.match(/^([a-g])([#sb]?)(-?\d+)$/);
    if (!m) return NaN;
    let pc = NOTE_PC[m[1]];
    if (m[2] === '#' || m[2] === 's') pc += 1;
    if (m[2] === 'b') pc -= 1;
    return 12 * (Number(m[3]) + 1) + pc;
  };
  const noteToMidi = function (name) {
    if (typeof name === 'number' && Number.isFinite(name)) return name;
    const midi = tryNoteToMidi(name);
    if (!Number.isFinite(midi)) fail('noteToMidi: invalid note "' + String(name) + '"');
    return midi;
  };
  const midiToFreq = function (midi) {
    if (!isNum(midi)) fail('midiToFreq: midi must be a finite number');
    return 440 * Math.pow(2, (midi - 69) / 12);
  };

  const normVel = function (v, def, where) {
    const x = v === undefined ? def : v;
    if (!isNum(x) || x < 0 || x > 1) fail(where + ': vel must be a number in 0..1');
    return x;
  };
  const normAccent = function (v, where) {
    const a = v === undefined ? false : v;
    if (typeof a !== 'boolean') fail(where + ': accent must be a boolean');
    return a;
  };
  // Resolve {note?, midi?, freq?} into canonical midi/freq fields.
  const resolvePitch = function (src, where) {
    let midi = null;
    let freq = 0;
    if (src.note !== undefined && src.note !== null) {
      const m = tryNoteToMidi(src.note);
      if (!Number.isFinite(m)) fail(where + ': invalid note "' + String(src.note) + '"');
      midi = m;
      freq = 0;
    } else if (src.freq !== undefined && src.freq !== null) {
      if (!isNum(src.freq) || src.freq < 0) fail(where + ': freq must be a finite number >= 0');
      midi = null;
      freq = src.freq;
    } else if (src.midi !== undefined && src.midi !== null) {
      if (!isNum(src.midi)) fail(where + ': midi must be a finite number');
      midi = src.midi;
      freq = 0;
    }
    return { midi: midi, freq: freq };
  };

  function makeProject(opts) {
    if (!isObj(opts)) fail('project: options object is required');
    let title = 'Untitled';
    if (opts.title !== undefined) {
      if (typeof opts.title !== 'string' || opts.title.trim() === '') {
        fail('project: title must be a non-empty string');
      }
      title = opts.title;
    }
    const tempo = opts.tempo;
    if (!isNum(tempo) || tempo <= 0) fail('project: tempo must be a number > 0');
    const bars = opts.bars;
    if (!isInt(bars) || bars < 1) fail('project: bars must be an integer >= 1');
    let timeSig = [4, 4];
    if (opts.timeSig !== undefined) {
      if (!Array.isArray(opts.timeSig) || opts.timeSig.length !== 2 || opts.timeSig[0] !== 4 || opts.timeSig[1] !== 4) {
        fail('project: unsupported timeSig (only [4,4] is supported)');
      }
      timeSig = [4, 4];
    }
    let swing = 0;
    if (opts.swing !== undefined) {
      if (!isNum(opts.swing) || opts.swing < 0 || opts.swing > 0.5) {
        fail('project: swing must be a number in 0..0.5');
      }
      swing = opts.swing;
    }
    let durationSec;
    if (opts.durationSec !== undefined) {
      if (!isNum(opts.durationSec) || opts.durationSec <= 0) {
        fail('project: durationSec must be a number > 0');
      }
      durationSec = opts.durationSec;
    } else {
      durationSec = (bars * 4 * 60) / tempo;
    }
    let masterGainDb = 0;
    let masterCeilingDb = -1;
    let bypassComp = false;
    if (opts.master !== undefined) {
      if (!isObj(opts.master)) fail('project: master must be a plain object');
      if (opts.master.bypassComp !== undefined) {
        if (typeof opts.master.bypassComp !== 'boolean') fail('project: master.bypassComp must be boolean');
        bypassComp = opts.master.bypassComp;
      }
      if (opts.master.gainDb !== undefined) {
        if (!isNum(opts.master.gainDb)) fail('project: master.gainDb must be a finite number');
        masterGainDb = opts.master.gainDb;
      }
      if (opts.master.ceilingDb !== undefined) {
        if (!isNum(opts.master.ceilingDb)) fail('project: master.ceilingDb must be a finite number');
        masterCeilingDb = opts.master.ceilingDb;
      }
    }

    const state = {
      meta: { title: title, tempo: tempo, timeSig: timeSig, bars: bars, durationSec: durationSec, swing: swing },
      master: { gainDb: masterGainDb, ceilingDb: masterCeilingDb },
      sends: [],
      buses: [],
      channels: [],
      patterns: {},
      patternOrder: [],
      patternBuilders: {},
      playlist: [],
      automation: []
    };
    let sendIds = {};
    let busIds = {};
    let channelIds = {};
    const CH_KNOWN = {
      id: true, preset: true, synth: true, params: true, bus: true,
      gainDb: true, pan: true, sends: true, groove: true, mute: true, solo: true
    };

    const proj = {};

    proj.send = function (id, options) {
      const sid = cleanId(id, 'send');
      const where = 'send "' + sid + '"';
      if (hasOwn(sendIds, sid)) fail(where + ': duplicate id');
      const o = options === undefined ? {} : options;
      if (!isObj(o)) fail(where + ': options must be a plain object');
      const type = o.type;
      if (typeof type !== 'string' || !hasOwn(SEND_TYPES, type)) {
        fail(where + ': type must be one of reverb, delay, chorus');
      }
      let params;
      if (o.params !== undefined) {
        params = clonePlain(o.params, where + ': params');
      } else {
        params = {};
        for (const k in o) {
          if (hasOwn(o, k) && k !== 'id' && k !== 'type') params[k] = cloneValue(o[k]);
        }
      }
      sendIds[sid] = true;
      state.sends.push({ id: sid, type: type, params: params });
      return proj;
    };

    proj.bus = function (id, options) {
      const bid = cleanId(id, 'bus');
      const where = 'bus "' + bid + '"';
      if (hasOwn(busIds, bid)) fail(where + ': duplicate id');
      const o = options === undefined ? {} : options;
      if (!isObj(o)) fail(where + ': options must be a plain object');
      let gainDb = 0;
      if (o.gainDb !== undefined) {
        if (!isNum(o.gainDb)) fail(where + ': gainDb must be a finite number');
        gainDb = o.gainDb;
      }
      let pan = 0;
      if (o.pan !== undefined) {
        if (!isNum(o.pan)) fail(where + ': pan must be a finite number');
        pan = o.pan;
      }
      let insert = {};
      if (o.insert !== undefined) insert = clonePlain(o.insert, where + ': insert');
      busIds[bid] = true;
      const bus = { id: bid, gainDb: gainDb, pan: pan, insert: insert };
      if (o.bus !== undefined) bus.bus = cleanId(o.bus, 'parent bus');
      state.buses.push(bus);
      return proj;
    };

    proj.channel = function (id, options) {
      const cid = cleanId(id, 'channel');
      const where = 'channel "' + cid + '"';
      if (hasOwn(channelIds, cid)) fail(where + ': duplicate id');
      const o = options === undefined ? {} : options;
      if (!isObj(o)) fail(where + ': options must be a plain object');
      let preset;
      if (o.preset !== undefined) {
        if (typeof o.preset !== 'string' || o.preset.trim() === '') fail(where + ': preset must be a non-empty string');
        preset = o.preset;
      }
      let synth;
      if (o.synth !== undefined) {
        if (typeof o.synth !== 'string' || o.synth.trim() === '') fail(where + ': synth must be a non-empty string');
        synth = o.synth;
      }
      let bus;
      if (o.bus !== undefined) {
        if (typeof o.bus !== 'string' || o.bus.trim() === '') fail(where + ': bus must be a non-empty string');
        bus = o.bus;
      }
      let gainDb = 0;
      if (o.gainDb !== undefined) {
        if (!isNum(o.gainDb)) fail(where + ': gainDb must be a finite number');
        gainDb = o.gainDb;
      }
      let pan = 0;
      if (o.pan !== undefined) {
        if (!isNum(o.pan)) fail(where + ': pan must be a finite number');
        pan = o.pan;
      }
      let sends = {};
      if (o.sends !== undefined) sends = clonePlain(o.sends, where + ': sends');
      let groove;
      if (o.groove !== undefined) {
        if (!isObj(o.groove)) fail(where + ': groove must be a plain object');
        groove = cloneValue(o.groove);
      }
      // Unknown opts are treated as macro params; explicit o.params wins.
      const params = {};
      let hasParams = false;
      for (const k in o) {
        if (hasOwn(o, k) && !hasOwn(CH_KNOWN, k)) {
          params[k] = cloneValue(o[k]);
          hasParams = true;
        }
      }
      if (o.params !== undefined) {
        if (!isObj(o.params)) fail(where + ': params must be a plain object');
        for (const k in o.params) {
          if (hasOwn(o.params, k)) params[k] = cloneValue(o.params[k]);
        }
        hasParams = true;
      }
      const ch = { id: cid };
      if (o.mute !== undefined) {
        if (typeof o.mute !== 'boolean') fail(where + ': mute must be a boolean');
        ch.mute = o.mute;
      }
      if (o.solo !== undefined) {
        if (typeof o.solo !== 'boolean') fail(where + ': solo must be a boolean');
        ch.solo = o.solo;
      }
      if (preset !== undefined) ch.preset = preset;
      if (synth !== undefined) ch.synth = synth;
      if (hasParams) ch.params = params;
      if (bus !== undefined) ch.bus = bus;
      ch.gainDb = gainDb;
      ch.pan = pan;
      ch.sends = sends;
      if (groove !== undefined) ch.groove = groove;
      channelIds[cid] = true;
      state.channels.push(ch);
      return proj;
    };

    const requireChannel = function (channel, where) {
      if (typeof channel !== 'string' || channel.trim() === '' || !hasOwn(channelIds, channel)) {
        fail(where + ': unknown channel "' + String(channel) + '"');
      }
      return channel;
    };

    proj.pattern = function (name, options) {
      const pname = cleanId(name, 'pattern');
      const where = 'pattern "' + pname + '"';
      if (hasOwn(state.patterns, pname)) fail(where + ': duplicate pattern name');
      if (!isObj(options)) fail(where + ': options object with bars is required');
      const bars = options.bars;
      if (!isInt(bars) || bars < 1) fail(where + ': bars must be an integer >= 1');
      const pat = { name: pname, bars: bars, notes: [] };
      state.patterns[pname] = pat;
      state.patternOrder.push(pname);

      const builder = { name: pname, bars: bars };

      builder.steps = function (channel, stepString, opt) {
        const sw = where + ' steps';
        const ch = requireChannel(channel, sw);
        if (typeof stepString !== 'string') fail(sw + ': stepString must be a string');
        const compact = stepString.replace(/\s+/g, '');
        const expected = bars * 16;
        if (compact.length !== expected) {
          fail(sw + ': stepString length must be ' + expected + ' (' + bars + ' bars * 16), got ' + compact.length);
        }
        const o = opt === undefined ? {} : opt;
        if (!isObj(o)) fail(sw + ': options must be a plain object');
        let dur = 0.25;
        if (o.dur !== undefined) {
          if (!isNum(o.dur) || o.dur <= 0) fail(sw + ': dur must be a number > 0');
          dur = o.dur;
        }
        const vel = normVel(o.vel, 0.9, sw);
        const accent = normAccent(o.accent, sw);
        const pitch = resolvePitch(o, sw);
        for (let i = 0; i < compact.length; i++) {
          const c = compact.charAt(i);
          if (hasOwn(HIT_STEPS, c)) {
            pat.notes.push({
              ch: ch,
              beat: i * 0.25,
              dur: dur,
              midi: pitch.midi,
              freq: pitch.freq,
              vel: vel,
              accent: accent
            });
          } else if (!hasOwn(REST_STEPS, c)) {
            fail(sw + ': invalid step character "' + c + '" at index ' + i);
          }
        }
        return builder;
      };

      builder.notes = function (channel, notes) {
        const nw = where + ' notes';
        const ch = requireChannel(channel, nw);
        if (!Array.isArray(notes)) fail(nw + ': notes must be an array');
        for (let i = 0; i < notes.length; i++) {
          const item = notes[i];
          const iw = nw + '[' + i + ']';
          if (!isObj(item)) fail(iw + ': note must be an object');
          if (!isNum(item.beat) || item.beat < 0) fail(iw + ': beat must be a number >= 0');
          if (!isNum(item.dur) || item.dur <= 0) fail(iw + ': dur must be a number > 0');
          const vel = normVel(item.vel, 0.85, iw);
          const accent = normAccent(item.accent, iw);
          const pitch = resolvePitch(item, iw);
          pat.notes.push({
            ch: ch,
            beat: item.beat,
            dur: item.dur,
            midi: pitch.midi,
            freq: pitch.freq,
            vel: vel,
            accent: accent
          });
        }
        return builder;
      };

      builder.fromStrudel = function (channel, patternObject, opt) {
        const fw = where + ' fromStrudel';
        const ch = requireChannel(channel, fw);
        if (!patternObject || typeof patternObject.queryArc !== 'function') {
          fail(fw + ': patternObject must have a queryArc(begin, end) method');
        }
        const o = opt === undefined ? {} : opt;
        if (!isObj(o)) fail(fw + ': options must be a plain object');
        const baseVel = normVel(o.vel, 0.9, fw);
        const accent = normAccent(o.accent, fw);
        const haps = patternObject.queryArc(0, bars);
        if (!haps || typeof haps.length !== 'number') {
          fail(fw + ': queryArc(0, ' + bars + ') must return an array of haps');
        }
        for (let i = 0; i < haps.length; i++) {
          const hap = haps[i];
          if (!hap || typeof hap !== 'object') continue;
          const span = hap.whole || hap.part;
          if (!span) continue;
          let b = num(span.begin);
          let e = num(span.end);
          if (!Number.isFinite(b) || !Number.isFinite(e)) continue;
          if (b < 0) b = 0;
          if (e > bars) e = bars;
          if (e <= b) continue;
          const val = hap.value;
          let gain = 1;
          let noteRaw;
          let hasNote = false;
          let midiRaw;
          let hasMidi = false;
          let freqRaw;
          let hasFreq = false;
          let soundRaw;
          let hasSound = false;
          if (typeof val === 'number' || typeof val === 'string') {
            noteRaw = val;
            hasNote = true;
          } else if (val && typeof val === 'object') {
            if (val.note !== undefined && val.note !== null) {
              noteRaw = val.note;
              hasNote = true;
            } else if (val.n !== undefined && val.n !== null) {
              noteRaw = val.n;
              hasNote = true;
            }
            if (val.midi !== undefined && val.midi !== null) {
              midiRaw = val.midi;
              hasMidi = true;
            }
            if (val.freq !== undefined && val.freq !== null) {
              freqRaw = val.freq;
              hasFreq = true;
            }
            if (val.s !== undefined) {
              soundRaw = val.s;
              hasSound = true;
            }
            if (val.sound !== undefined) {
              soundRaw = val.sound;
              hasSound = true;
            }
            if (val.gain !== undefined) {
              const g = num(val.gain);
              if (Number.isFinite(g)) gain = gain * g;
            }
          } else {
            continue;
          }
          if (hasSound && typeof soundRaw === 'string') {
            const dn = soundRaw.trim().toLowerCase();
            if (hasOwn(REST_NAMES, dn)) continue;
          }
          if (!Number.isFinite(gain) || gain <= 0) continue;
          let vel = baseVel * gain;
          if (vel > 1) vel = 1;
          vel = Math.round(vel * 1000000) / 1000000;
          if (vel <= 0) continue;
          let midi = null;
          let freq = 0;
          let rest = false;
          if (hasFreq && isNum(freqRaw) && freqRaw > 0) {
            midi = null;
            freq = freqRaw;
          } else if (hasMidi && isNum(midiRaw)) {
            midi = midiRaw;
            freq = 0;
          } else if (hasNote) {
            if (typeof noteRaw === 'string') {
              const nn = noteRaw.trim().toLowerCase();
              if (hasOwn(REST_NAMES, nn)) rest = true;
            }
            if (!rest) {
              const m = tryNoteToMidi(noteRaw);
              if (Number.isFinite(m)) {
                midi = m;
                freq = 0;
              } else {
                // Unparseable names (bd, sd, hh, ...) are drum hits.
                midi = null;
                freq = 0;
              }
            }
          }
          if (rest) continue;
          pat.notes.push({
            ch: ch,
            beat: b * 4,
            dur: (e - b) * 4,
            midi: midi,
            freq: freq,
            vel: vel,
            accent: accent
          });
        }
        return builder;
      };

      builder.build = function () {
        return pname;
      };

      builder.native = function (expr) {
        if (!isObj(expr) || typeof expr.kind !== 'string') {
          fail(where + '.native: expr must be a plain object with a string kind');
        }
        if (pat.notes.length > 0) {
          fail(where + '.native: cannot combine native expr with notes/steps/fromStrudel');
        }
        pat.nativePatternVersion = 1;
        pat.expr = cloneValue(expr);
        return builder;
      };

      state.patternBuilders[pname] = builder;
      return builder;
    };

    proj.clip = function (patternOrName, options) {
      let name = null;
      if (typeof patternOrName === 'string') {
        name = patternOrName;
      } else if (isObj(patternOrName) && typeof patternOrName.name === 'string') {
        if (hasOwn(state.patternBuilders, patternOrName.name) &&
            state.patternBuilders[patternOrName.name] === patternOrName) {
          name = patternOrName.name;
        }
      }
      if (name === null || !hasOwn(state.patterns, name)) {
        const label = (isObj(patternOrName) && typeof patternOrName.name === 'string')
          ? patternOrName.name
          : String(patternOrName);
        fail('clip: unknown pattern "' + label + '"');
      }
      const where = 'clip "' + name + '"';
      const o = options === undefined ? {} : options;
      if (!isObj(o)) fail(where + ': options must be a plain object');
      let bar = 0;
      if (o.bar !== undefined) {
        if (!isInt(o.bar) || o.bar < 0) fail(where + ': bar must be an integer >= 0');
        bar = o.bar;
      }
      let repeat = 1;
      if (o.repeat !== undefined) {
        if (!isInt(o.repeat) || o.repeat < 1) fail(where + ': repeat must be an integer >= 1');
        repeat = o.repeat;
      }
      let transpose = 0;
      if (o.transpose !== undefined) {
        if (!isInt(o.transpose)) fail(where + ': transpose must be an integer');
        transpose = o.transpose;
      }
      let gainDb = 0;
      if (o.gainDb !== undefined) {
        if (!isNum(o.gainDb)) fail(where + ': gainDb must be a finite number');
        gainDb = o.gainDb;
      }
      let mute = false;
      if (o.mute !== undefined) {
        if (typeof o.mute !== 'boolean') fail(where + ': mute must be a boolean');
        mute = o.mute;
      }
      state.playlist.push({
        pattern: name,
        bar: bar,
        repeat: repeat,
        transpose: transpose,
        gainDb: gainDb,
        mute: mute
      });
      return proj;
    };

    // Cubic control values in the target unit; time advances uniformly.
    // Lower to ordinary points to preserve the ProjectIR and HMP2 layouts.
    proj.automateCurve = function (target, from, to, controls, steps) {
      if (!isObj(from) || !isObj(to) || !isNum(from.bar) || !isNum(to.bar) ||
          from.bar < 0 || from.bar >= to.bar || !isNum(from.val) || !isNum(to.val))
        fail('automateCurve: expected two increasing {bar,val} points');
      if (!Array.isArray(controls) || controls.length !== 2 ||
          !isNum(controls[0]) || !isNum(controls[1]))
        fail('automateCurve: expected two control values');
      const n = steps === undefined ? 32 : steps;
      if (!isNum(n) || n < 2 || n > 256 || n % 1 !== 0)
        fail('automateCurve: steps must be an integer from 2 to 256');
      const points = [];
      for (let i = 0; i <= n; i++) {
        const t = i / n;
        const u = 1 - t;
        points.push({bar: i === n ? to.bar : from.bar + t * (to.bar - from.bar),
          val: u*u*u*from.val + 3*u*u*t*controls[0] + 3*u*t*t*controls[1] + t*t*t*to.val,
          curve: 'linear'});
      }
      return proj.automate(target, points);
    };

    proj.automate = function (target, points) {
      if (typeof target !== 'string' || target.trim() === '') {
        fail('automate: target must be a non-empty string');
      }
      const t = target.trim();
      const where = 'automate "' + t + '"';
      if (!Array.isArray(points) || points.length === 0) {
        fail(where + ': points must be a non-empty array');
      }
      let entry = null;
      for (let i = 0; i < state.automation.length; i++) {
        if (state.automation[i].target === t) entry = state.automation[i];
      }
      if (entry === null) {
        entry = { target: t, points: [] };
        state.automation.push(entry);
      }
      for (let i = 0; i < points.length; i++) {
        const p = points[i];
        const pw = where + ': points[' + i + ']';
        if (!isObj(p)) fail(pw + ' must be an object');
        if (!isNum(p.bar) || p.bar < 0) fail(pw + '.bar must be a number >= 0');
        if (!isNum(p.val)) fail(pw + '.val must be a finite number');
        let curve = null;
        if (p.curve !== undefined && p.curve !== null) {
          if (typeof p.curve !== 'string' || !hasOwn(CURVES, p.curve)) {
            fail(pw + '.curve must be one of linear, exp, step');
          }
          curve = p.curve;
        }
        entry.points.push({ bar: p.bar, val: p.val, curve: curve, ord: automationOrd });
        automationOrd = automationOrd + 1;
      }
      entry.points.sort(function (a, b) {
        if (a.bar !== b.bar) return a.bar - b.bar;
        return a.ord - b.ord;
      });
      return proj;
    };

    proj.toIR = function () {
      // Cross-reference checks (order-independent declarations).
      for (let i = 0; i < state.channels.length; i++) {
        const ch = state.channels[i];
        if (ch.bus !== undefined && !hasOwn(busIds, ch.bus)) {
          fail('channel "' + ch.id + '": unknown bus "' + ch.bus + '"');
        }
        for (const s in ch.sends) {
          if (hasOwn(ch.sends, s) && !hasOwn(sendIds, s)) {
            fail('channel "' + ch.id + '": unknown send "' + s + '"');
          }
        }
      }
      const meta = {
        title: state.meta.title,
        tempo: state.meta.tempo,
        timeSig: [state.meta.timeSig[0], state.meta.timeSig[1]],
        bars: state.meta.bars,
        durationSec: state.meta.durationSec,
        swing: state.meta.swing
      };
      const master = {
        gainDb: state.master.gainDb,
        ceilingDb: state.master.ceilingDb
      };
      if (bypassComp) master.bypassComp = true;
      const sends = [];
      for (let i = 0; i < state.sends.length; i++) {
        const s = state.sends[i];
        sends.push({ id: s.id, type: s.type, params: cloneValue(s.params) });
      }
      const buses = [];
      for (let i = 0; i < state.buses.length; i++) {
        const b = state.buses[i];
        buses.push(cloneValue(b));
      }
      const channels = [];
      for (let i = 0; i < state.channels.length; i++) {
        const ch = state.channels[i];
        const out = { id: ch.id };
        if (ch.mute !== undefined) out.mute = ch.mute;
        if (ch.solo !== undefined) out.solo = ch.solo;
        if (ch.preset !== undefined) out.preset = ch.preset;
        if (ch.synth !== undefined) out.synth = ch.synth;
        if (ch.params !== undefined) out.params = cloneValue(ch.params);
        if (ch.bus !== undefined) out.bus = ch.bus;
        out.gainDb = ch.gainDb;
        out.pan = ch.pan;
        out.sends = cloneValue(ch.sends);
        if (ch.groove !== undefined) out.groove = cloneValue(ch.groove);
        channels.push(out);
      }
      const patterns = {};
      for (let i = 0; i < state.patternOrder.length; i++) {
        const pname = state.patternOrder[i];
        const pat = state.patterns[pname];
        if (pat.nativePatternVersion === 1) {
          patterns[pname] = {
            bars: pat.bars,
            nativePatternVersion: 1,
            expr: cloneValue(pat.expr)
          };
          continue;
        }
        const notes = [];
        for (let j = 0; j < pat.notes.length; j++) {
          const n = pat.notes[j];
          notes.push({
            ch: n.ch,
            beat: n.beat,
            dur: n.dur,
            midi: n.midi,
            freq: n.freq,
            vel: n.vel,
            accent: n.accent
          });
        }
        patterns[pname] = { bars: pat.bars, notes: notes };
      }
      const playlist = [];
      for (let i = 0; i < state.playlist.length; i++) {
        const c = state.playlist[i];
        playlist.push({
          pattern: c.pattern,
          bar: c.bar,
          repeat: c.repeat,
          transpose: c.transpose,
          gainDb: c.gainDb,
          mute: c.mute
        });
      }
      const automation = [];
      for (let i = 0; i < state.automation.length; i++) {
        const a = state.automation[i];
        const points = [];
        for (let j = 0; j < a.points.length; j++) {
          const p = a.points[j];
          const out = { bar: p.bar, val: p.val };
          if (p.curve !== null) out.curve = p.curve;
          points.push(out);
        }
        automation.push({ target: a.target, points: points });
      }
      const result = {
        irVersion: 1,
        meta: meta,
        mixer: { master: master, sends: sends, buses: buses },
        channels: channels,
        patterns: patterns,
        playlist: playlist,
        automation: automation
      };
      if (opts.instruments !== undefined) result.instruments = cloneValue(opts.instruments);
      return result;
    };
    proj.ir = proj.toIR;
    latestProject = proj;

    return proj;
  }

  return {
    project: function (opts) {
      return makeProject(opts);
    },
    edit: function (ops) {
      if (!latestProject || !Array.isArray(ops)) fail('daw.edit requires a project and an array');
      for (let i = 0; i < ops.length; i++) edits.push(ops[i]);
    },
    hasProject: function () {
      return latestProject !== null;
    },
    toIR: function () {
      if (latestProject === null) fail('daw.project(...) has not been called');
      return applyEdits(latestProject.toIR());
    },
    noteToMidi: noteToMidi,
    midiToFreq: midiToFreq
  };
}
