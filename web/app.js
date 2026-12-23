/* Strudel-Blood browser shell: PS runtime -> Song JSON -> Blood wasm PCM -> AudioContext + Canvas UI */
(() => {
  'use strict';

  const SR = 48000;
  const TIMBRES = ['sine', 'pluck', 'kick', 'hat'];
  const COLORS = ['#a2bcff', '#e7af36', '#f17471', '#6bd586'];
  const COLOR_RGB = ['162,188,255', '231,175,54', '241,116,113', '107,213,134'];

  const FALLBACK_SOURCE = `// Demo song for PsychoScript + Strudel with real mini-notation.
const title = 'Blood on the Grid'
const tempo = 120
const durationSec = 8
const kick = s("bd ~ bd ~ bd ~ bd ~")
const hat = s("hh hh ~ hh hh ~ hh hh")
const bass = note("c2 c2 g2 c2 eb2 c2 f2 d2")
const lead = note("c4 [e4 g4] c5 [g4 e4] c4 [e4 g4] [c5 e5] [d5 c5]").every(2, (x) => x.rev())
const tracks = [
  { name: 'kick', timbre: 2, gain: 0.95, pat: kick },
  { name: 'hat', timbre: 3, gain: 0.35, pat: hat },
  { name: 'bass', timbre: 1, gain: 0.55, pat: bass },
  { name: 'lead', timbre: 0, gain: 0.38, pat: lead },
]`;

  const FALLBACK_SONG = {
    title: 'Fallback Demo',
    tempo: 120,
    durationSec: 8,
    events: (() => {
      const evs = [];
      for (let c = 0; c < 4; c++) {
        for (let i = 0; i < 4; i++) {
          evs.push({ start: c * 2 + i * 0.5, dur: 0.16, freq: 0, gain: 0.95, timbre: 2, track: 'kick' });
          evs.push({ start: c * 2 + i * 0.5 + 0.25, dur: 0.07, freq: 0, gain: 0.35, timbre: 3, track: 'hat' });
        }
        const bassNotes = [36, 36, 43, 36, 39, 36, 41, 38];
        const leadNotes = c % 2 === 0 ? [60, 64, 67, 72, 67, 64, 60, 64] : [64, 60, 64, 67, 72, 67, 64, 60];
        for (let i = 0; i < 8; i++) {
          const f = 440 * Math.pow(2, (bassNotes[i] - 69) / 12);
          evs.push({ start: c * 2 + i * 0.25, dur: 0.22, freq: f, gain: 0.55, timbre: 1, track: 'bass' });
          const lf = 440 * Math.pow(2, (leadNotes[i] - 69) / 12);
          evs.push({ start: c * 2 + i * 0.25, dur: 0.22, freq: lf, gain: 0.38, timbre: 0, track: 'lead' });
        }
      }
      return evs.sort((a, b) => a.start - b.start);
    })(),
  };

  const $ = (id) => document.getElementById(id);
  const el = {
    songTitle: $('songTitle'), tempoVal: $('tempoVal'), durVal: $('durVal'), eventVal: $('eventVal'),
    timeVal: $('timeVal'), engineChip: $('engineChip'), runtimeChip: $('runtimeChip'),
    runBtn: $('runBtn'), playBtn: $('playBtn'), stopBtn: $('stopBtn'), loopBtn: $('loopBtn'), scriptName: $('scriptName'),
    trackList: $('trackList'), trackCount: $('trackCount'), inspector: $('inspector'),
    editor: $('editor'), gutter: $('gutter'), scriptStatus: $('scriptStatus'), stats: $('stats'),
    timeline: $('timelineCanvas'), waveform: $('waveformCanvas'), timelineEmpty: $('timelineEmpty'),
    meterFill: $('meterFill'), toast: $('toast'), srVal: $('srVal'),
  };

  const state = {
    song: null,
    tracks: [],
    pcm: null,
    waveformPeaks: null,
    wasm: null,
    wasmReady: false,
    wasmError: null,
    runtimeReady: false,
    runtimeError: null,
    engineMode: 'none',
    renderMs: 0,
    compileMs: null,
    peak: 0,
    rms: 0,
    selectedTrack: null,
    playing: false,
    offset: 0,
    startedAt: 0,
    sourceNode: null,
    audioCtx: null,
    gainNode: null,
    analyser: null,
    animId: 0,
    lastSong: null,
  };

  let toastTimer = 0;
  function toast(msg, isErr = false) {
    el.toast.textContent = msg;
    el.toast.className = 'toast' + (isErr ? ' err' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.toast.classList.add('hidden'), 3200);
  }

  function fmtTime(t) {
    const s = Math.max(0, t);
    const m = Math.floor(s / 60);
    const sec = Math.floor(s % 60);
    const cs = Math.floor((s % 1) * 100);
    return `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
  }
  function fmtDb(v) {
    if (!(v > 0)) return '-∞ dB';
    return (20 * Math.log10(v)).toFixed(1) + ' dB';
  }
  function freqToNote(f) {
    if (!(f > 0)) return '—';
    const midi = Math.round(69 + 12 * Math.log2(f / 440));
    const names = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
    return names[((midi % 12) + 12) % 12] + (Math.floor(midi / 12) - 1);
  }

  /* ---------------- engine ---------------- */
  async function loadEngine() {
    try {
      const res = await fetch('/engine.wasm');
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const bytes = await res.arrayBuffer();
      const mod = await WebAssembly.compile(bytes);
      const imports = WebAssembly.Module.imports(mod);
      if (imports.length) throw new Error('unexpected imports: ' + imports.map((i) => i.module + '.' + i.name).join(', '));
      const instance = await WebAssembly.instantiate(mod, {});
      instance.exports.__wasm_call_ctors?.();
      state.wasm = instance.exports;
      state.wasmReady = true;
      state.wasmError = null;
    } catch (e) {
      state.wasm = null;
      state.wasmReady = false;
      state.wasmError = String(e && e.message ? e.message : e);
    }
    updateChips();
  }

  function packEvents(events, sr) {
    const REC = 64;
    const buf = new ArrayBuffer(events.length * REC);
    const dv = new DataView(buf);
    const num = (v, d) => (Number.isFinite(v) ? v : d);
    const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
    events.forEach((ev, i) => {
      const o = i * REC;
      const start = Math.max(0, Math.round(ev.start * sr));
      const len = Math.max(1, Math.round(ev.dur * sr));
      dv.setUint32(o + 0, start, true);
      dv.setUint32(o + 4, len, true);
      dv.setFloat32(o + 8, Number.isFinite(ev.freq) ? ev.freq : 0, true);
      dv.setFloat32(o + 12, Number.isFinite(ev.gain) ? ev.gain : 0, true);
      dv.setUint32(o + 16, (ev.timbre | 0) & 3, true);
      dv.setFloat32(o + 20, 0, true);
      dv.setFloat32(o + 24, clamp(num(ev.attack, 0), 0, 5), true);
      dv.setFloat32(o + 28, clamp(num(ev.decay, 0.62), 0.01, 5), true);
      dv.setFloat32(o + 32, clamp(num(ev.sustain, 0.42), 0, 1), true);
      dv.setFloat32(o + 36, clamp(num(ev.release, 0.35), 0.01, 5), true);
      dv.setFloat32(o + 40, clamp(num(ev.cutoff, 0), 0, 20000), true);
      dv.setFloat32(o + 44, clamp(num(ev.delay, 0), 0, 2), true);
      dv.setFloat32(o + 48, clamp(num(ev.delayFeedback, 0.35), 0, 0.9), true);
      dv.setFloat32(o + 52, clamp(num(ev.delayMix, 0.3), 0, 1), true);
      dv.setFloat32(o + 56, 0, true);
      dv.setFloat32(o + 60, 0, true);
    });
    return new Uint8Array(buf);
  }

  function renderWithWasm(song, sr) {
    const e = state.wasm;
    if (!e || !e.memory || !e.render_events) throw new Error('wasm engine unavailable');
    const frames = Math.max(1, Math.round(song.durationSec * sr));
    const packed = packEvents(song.events, sr);
    const alloc = e.blood_alloc || e.alloc;
    const free = e.blood_free || e.dealloc;
    if (!alloc) throw new Error('no allocator export');
    const evPtr = alloc(packed.length, 16);
    const outPtr = alloc(frames * 4, 16);
    if (!evPtr || !outPtr) throw new Error('wasm allocation failed');
    try {
      new Uint8Array(e.memory.buffer, evPtr, packed.length).set(packed);
      const rc = e.render_events(evPtr, packed.length, outPtr, frames, sr);
      if (rc !== 0) throw new Error('render_events rc=' + rc);
      const pcm = new Float32Array(e.memory.buffer, outPtr, frames).slice();
      return pcm;
    } finally {
      if (free) {
        try { free(evPtr, packed.length); } catch {}
        try { free(outPtr, frames * 4); } catch {}
      }
    }
  }

  function renderFallback(song, sr) {
    const frames = Math.max(1, Math.round(song.durationSec * sr));
    const out = new Float32Array(frames);
    const TAU = Math.PI * 2;
    for (let ei = 0; ei < song.events.length; ei++) {
      const ev = song.events[ei];
      const start = Math.max(0, Math.round(ev.start * sr));
      const len = Math.max(1, Math.round(ev.dur * sr));
      if (start >= frames) continue;
      const stop = Math.min(frames, start + len);
      const durS = len / sr;
      const f = ev.freq > 0 ? ev.freq : 440;
      let st = (0x9e3779b9 ^ Math.imul(ei + 1, 2654435761)) >>> 0;
      let prev = 0;
      for (let fr = start; fr < stop; fr++) {
        const t = (fr - start) / sr;
        const rem = durS - t;
        const edge = Math.min(t < 0.004 ? t / 0.004 : 1, rem < 0.012 ? Math.max(0, rem / 0.012) : 1);
        let s = 0;
        if (ev.timbre === 0) s = Math.sin(TAU * f * t) * edge;
        else if (ev.timbre === 1) {
          const ph = TAU * f * t;
          s = (Math.sin(ph) + 0.45 * Math.sin(ph * 2) + 0.2 * Math.sin(ph * 3)) * Math.exp(-t * 5) * edge * 0.65;
        } else if (ev.timbre === 2) {
          const phase = TAU * (44 * t + 125 * (1 - Math.exp(-t * 26)) / 26);
          const click = t < 0.006 ? (1 - t / 0.006) * 0.35 : 0;
          s = (Math.sin(phase) * Math.exp(-t * 9) + click) * edge * 0.95;
        } else {
          st ^= st << 13; st >>>= 0; st ^= st >>> 17; st ^= st << 5; st >>>= 0;
          const n = ((st & 0xffff) / 32768) - 1;
          s = (n - prev) * Math.exp(-t * 34) * edge * 0.28;
          prev = n;
        }
        out[fr] += s * ev.gain;
      }
    }
    for (let i = 0; i < frames; i++) {
      const x = out[i];
      const ax = Math.abs(x);
      out[i] = Math.max(-0.98, Math.min(0.98, ax > 0 ? x / (1 + ax * 0.35) : 0));
    }
    return out;
  }

  function buildPCM(song) {
    const t0 = performance.now();
    let pcm;
    let mode;
    if (state.wasmReady) {
      try {
        pcm = renderWithWasm(song, SR);
        mode = 'wasm';
      } catch (e) {
        console.warn('wasm render failed, using JS fallback:', e);
        pcm = renderFallback(song, SR);
        mode = 'js-fallback';
      }
    } else {
      pcm = renderFallback(song, SR);
      mode = 'js-fallback';
    }
    state.engineMode = mode;
    state.renderMs = performance.now() - t0;
    state.pcm = pcm;
    let peak = 0;
    let sumSq = 0;
    for (let i = 0; i < pcm.length; i++) {
      const a = Math.abs(pcm[i]);
      if (a > peak) peak = a;
      sumSq += pcm[i] * pcm[i];
    }
    state.peak = peak;
    state.rms = Math.sqrt(sumSq / Math.max(1, pcm.length));
    // waveform peaks
    const buckets = 480;
    const peaks = new Float32Array(buckets);
    const per = pcm.length / buckets;
    for (let b = 0; b < buckets; b++) {
      const s = Math.floor(b * per);
      const e = Math.min(pcm.length, Math.floor((b + 1) * per));
      let m = 0;
      for (let i = s; i < e; i += Math.max(1, Math.floor((e - s) / 64))) {
        const a = Math.abs(pcm[i]);
        if (a > m) m = a;
      }
      peaks[b] = m;
    }
    state.waveformPeaks = peaks;
    updateChips();
  }

  function updateChips() {
    if (state.wasmReady) {
      el.engineChip.textContent = 'engine: blood wasm ✓';
      el.engineChip.className = 'chip ok';
    } else if (state.wasmError) {
      el.engineChip.textContent = 'engine: js fallback';
      el.engineChip.className = 'chip warn';
      el.engineChip.title = state.wasmError;
    } else {
      el.engineChip.textContent = 'engine: loading…';
      el.engineChip.className = 'chip';
    }
    if (state.runtimeReady) {
      el.runtimeChip.textContent = 'ps: runtime ✓';
      el.runtimeChip.className = 'chip ok';
    } else if (state.runtimeError) {
      el.runtimeChip.textContent = 'ps: offline';
      el.runtimeChip.className = 'chip err';
      el.runtimeChip.title = state.runtimeError;
    } else {
      el.runtimeChip.textContent = 'ps: loading…';
      el.runtimeChip.className = 'chip';
    }
    el.srVal.textContent = SR + ' Hz';
  }

  /* ---------------- audio ---------------- */
  async function ensureAudio() {
    if (!state.audioCtx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      state.audioCtx = new Ctx();
      state.gainNode = state.audioCtx.createGain();
      state.gainNode.gain.value = 0.9;
      state.analyser = state.audioCtx.createAnalyser();
      state.analyser.fftSize = 256;
      state.gainNode.connect(state.analyser);
      state.analyser.connect(state.audioCtx.destination);
    }
    if (state.audioCtx.state === 'suspended') await state.audioCtx.resume();
    return state.audioCtx;
  }

  function currentTime() {
    if (!state.song) return 0;
    if (state.playing && state.audioCtx) {
      const d = state.song.durationSec;
      const t = state.offset + (state.audioCtx.currentTime - state.startedAt);
      return d > 0 ? ((t % d) + d) % d : 0;
    }
    return state.offset;
  }

  async function play() {
    if (!state.song || state.playing) return;
    if (!state.pcm) return;
    const ctx = await ensureAudio();
    if (ctx.state === 'suspended') { try { await ctx.resume(); } catch {} }
    if (state.offset >= state.song.durationSec - 0.01) state.offset = 0;
    if (!state.audioBuffer || state.audioBuffer.__song !== state.song) {
      const buf = ctx.createBuffer(1, state.pcm.length, SR);
      buf.copyToChannel(state.pcm, 0);
      buf.__song = state.song;
      state.audioBuffer = buf;
    }
    const src = ctx.createBufferSource();
    src.buffer = state.audioBuffer;
    src.loop = true;
    src.connect(state.gainNode);
    const offset = Math.max(0, Math.min(state.song.durationSec - 0.005, state.offset));
    state.sourceNode = src;
    state.startedAt = ctx.currentTime;
    state.playing = true;
    src.start(0, offset);
    el.playBtn.textContent = '❚❚';
    el.playBtn.classList.add('playing');
    startAnim();
  }

  function pause() {
    if (!state.playing) return;
    const t = currentTime();
    stopSource();
    state.offset = t;
    state.playing = false;
    el.playBtn.textContent = '▶';
    el.playBtn.classList.remove('playing');
    drawAll();
  }

  function stop() {
    stopSource();
    state.playing = false;
    state.offset = 0;
    el.playBtn.textContent = '▶';
    el.playBtn.classList.remove('playing');
    drawAll();
    updateTimeDisplay(0);
  }

  function stopSource() {
    if (state.sourceNode) {
      try { state.sourceNode.stop(); } catch {}
      try { state.sourceNode.disconnect(); } catch {}
      state.sourceNode = null;
    }
  }

  function togglePlay() {
    if (state.playing) pause();
    else play();
  }

  function startAnim() {
    if (state.animId) return;
    const tick = () => {
      state.animId = 0;
      if (state.playing) {
        const t = currentTime();
        updateTimeDisplay(t);
        drawTimeline();
        drawWaveform();
        updateMeter();
        state.animId = requestAnimationFrame(tick);
      } else {
        updateMeter(0);
      }
    };
    state.animId = requestAnimationFrame(tick);
  }

  function updateTimeDisplay(t) {
    el.timeVal.textContent = fmtTime(t);
  }

  function updateMeter(force) {
    if (!state.analyser) { el.meterFill.style.width = '0%'; return; }
    if (!state.playing) { el.meterFill.style.width = '0%'; return; }
    const arr = new Uint8Array(state.analyser.fftSize);
    state.analyser.getByteTimeDomainData(arr);
    let sum = 0;
    for (let i = 0; i < arr.length; i++) {
      const v = (arr[i] - 128) / 128;
      sum += v * v;
    }
    const rms = Math.sqrt(sum / arr.length);
    const pct = Math.min(100, Math.max(0, rms * 240));
    el.meterFill.style.width = pct.toFixed(1) + '%';
  }

  /* ---------------- song handling ---------------- */
  function normalizeSong(song) {
    if (!song || typeof song !== 'object') throw new Error('invalid song object');
    if (!Array.isArray(song.events)) throw new Error('song.events must be an array');
    const tempo = Number(song.tempo);
    const durationSec = Number(song.durationSec);
    if (!(tempo > 0)) throw new Error('song.tempo must be > 0');
    if (!(durationSec > 0)) throw new Error('song.durationSec must be > 0');
    const events = song.events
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
    return { title: String(song.title || 'Untitled'), tempo, durationSec, events };
  }

  function setSong(rawSong, meta = {}) {
    const song = normalizeSong(rawSong);
    stop();
    state.song = song;
    state.lastSong = song;
    state.selectedTrack = null;
    state.compileMs = meta.compileMs ?? null;
    // tracks metadata in order of appearance
    const map = new Map();
    for (const ev of song.events) {
      if (!map.has(ev.track)) map.set(ev.track, { name: ev.track, timbre: ev.timbre, count: 0, events: [] });
      const tr = map.get(ev.track);
      tr.count++;
      tr.events.push(ev);
    }
    state.tracks = [...map.values()];
    state.audioBuffer = null;
    buildPCM(song);
    renderTrackList();
    renderStats();
    el.songTitle.textContent = song.title;
    el.tempoVal.textContent = String(song.tempo);
    el.durVal.textContent = String(song.durationSec);
    el.eventVal.textContent = String(song.events.length);
    el.timelineEmpty.style.display = song.events.length ? 'none' : 'grid';
    updateTimeDisplay(0);
    drawAll();
    updateChips();
  }

  function renderTrackList() {
    el.trackList.innerHTML = '';
    el.trackCount.textContent = String(state.tracks.length);
    state.tracks.forEach((tr, idx) => {
      const div = document.createElement('div');
      div.className = 'track-item' + (state.selectedTrack === tr.name ? ' active' : '');
      div.style.color = COLORS[tr.timbre];
      div.innerHTML = `<i class="dot"></i><span class="tname"></span><span class="tcount">${tr.count}</span><span class="ttype">${TIMBRES[tr.timbre]}</span>`;
      div.querySelector('.tname').textContent = tr.name;
      div.title = `${tr.name} · ${TIMBRES[tr.timbre]} · ${tr.count} events`;
      div.addEventListener('click', () => {
        state.selectedTrack = state.selectedTrack === tr.name ? null : tr.name;
        renderTrackList();
        drawTimeline();
      });
      el.trackList.appendChild(div);
    });
  }

  function renderStats() {
    const s = state.song;
    if (!s) { el.stats.innerHTML = ''; return; }
    const pitched = s.events.filter((e) => e.timbre <= 1).length;
    const drums = s.events.length - pitched;
    const stats = [
      ['engine', state.engineMode],
      ['render', state.renderMs.toFixed(1) + ' ms'],
      ['compile', state.compileMs != null ? state.compileMs.toFixed(0) + ' ms' : '—'],
      ['pcm frames', state.pcm ? String(state.pcm.length) : '—'],
      ['peak', fmtDb(state.peak)],
      ['rms', fmtDb(state.rms)],
      ['pitched', String(pitched)],
      ['drums', String(drums)],
    ];
    el.stats.innerHTML = stats.map(([l, v]) => `<div class="stat"><div class="lbl">${l}</div><div class="val">${v}</div></div>`).join('');
    const first = s.events[0];
    const last = s.events[s.events.length - 1];
    el.inspector.innerHTML = `
      <div class="row"><span>track</span><b>${s.title}</b></div>
      <div class="row"><span>cycles</span><b>${((s.durationSec * s.tempo) / 240).toFixed(2)}</b></div>
      <div class="row"><span>first / last</span><b>${first ? fmtTime(first.start) : '—'} / ${last ? fmtTime(last.start + last.dur) : '—'}</b></div>
      <div class="row"><span>tracks</span><b>${state.tracks.length}</b></div>
      <div class="row"><span>wave</span><b>${state.engineMode === 'wasm' ? 'wasm::render_events' : 'js::fallback'}</b></div>
    `;
  }

  async function runScript() {
    const source = el.editor.value;
    el.runBtn.classList.add('busy');
    el.scriptStatus.className = 'script-status';
    el.scriptStatus.textContent = 'compiling…';
    const t0 = performance.now();
    try {
      if (window.StrudelSongRuntime && typeof window.StrudelSongRuntime.run === 'function') {
        const song = await window.StrudelSongRuntime.run(source);
        const ms = performance.now() - t0;
        setSong(song, { compileMs: ms });
        el.scriptStatus.textContent = `ok · ${song.events.length} events · ${ms.toFixed(0)} ms`;
      } else {
        throw new Error('StrudelSongRuntime not loaded');
      }
    } catch (e) {
      const msg = String(e && e.message ? e.message : e);
      el.scriptStatus.className = 'script-status err';
      el.scriptStatus.textContent = 'error: ' + msg.split('\n')[0].slice(0, 120);
      toast('Script error: ' + msg.split('\n')[0], true);
      console.warn(e);
    } finally {
      el.runBtn.classList.remove('busy');
    }
  }

  /* ---------------- drawing ---------------- */
  function fitCanvas(canvas) {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(10, canvas.clientWidth);
    const h = Math.max(10, canvas.clientHeight);
    const nw = Math.round(w * dpr);
    const nh = Math.round(h * dpr);
    if (canvas.width !== nw || canvas.height !== nh) {
      canvas.width = nw;
      canvas.height = nh;
    }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx, w, h };
  }

  function roundRect(ctx, x, y, w, h, r) {
    const rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }

  function drawTimeline() {
    const canvas = el.timeline;
    const { ctx, w, h } = fitCanvas(canvas);
    ctx.clearRect(0, 0, w, h);
    const song = state.song;
    if (!song || !state.tracks.length) return;
    const rulerH = 24;
    const laneCount = state.tracks.length;
    const laneH = Math.max(24, (h - rulerH) / laneCount);
    const dur = song.durationSec;
    const mono = getComputedStyle(document.body).getPropertyValue('--mono');

    ctx.fillStyle = '#121212';
    ctx.fillRect(0, 0, w, h);

    // lanes
    state.tracks.forEach((tr, i) => {
      const y = rulerH + i * laneH;
      const active = state.selectedTrack === null || state.selectedTrack === tr.name;
      ctx.fillStyle = active ? (i % 2 ? '#141414' : '#121212') : '#101010';
      ctx.fillRect(0, y, w, laneH);
      ctx.fillStyle = COLORS[tr.timbre];
      ctx.globalAlpha = active ? 0.55 : 0.16;
      ctx.fillRect(0, y + 1, 2, laneH - 2);
      ctx.globalAlpha = 1;
      ctx.font = '500 9px ' + mono;
      ctx.fillStyle = active ? 'rgba(250,250,250,0.42)' : 'rgba(250,250,250,0.18)';
      ctx.fillText(tr.name.toUpperCase(), 10, y + 14);
      ctx.fillStyle = 'rgba(255,255,255,0.05)';
      ctx.fillRect(0, y + laneH - 1, w, 1);
    });

    // ruler + grid
    const stepSec = dur <= 8 ? 1 : dur <= 20 ? 2 : dur <= 60 ? 4 : 10;
    ctx.font = '9px ' + mono;
    for (let t = 0; t <= dur + 1e-6; t += stepSec) {
      const x = (t / dur) * w;
      ctx.fillStyle = 'rgba(255,255,255,0.045)';
      ctx.fillRect(Math.round(x), rulerH, 1, h - rulerH);
      ctx.fillStyle = 'rgba(250,250,250,0.42)';
      ctx.fillText(t.toFixed(0) + 's', Math.min(w - 22, x + 4), 14);
    }
    const beatStep = 60 / song.tempo;
    if ((beatStep / dur) * w >= 8) {
      for (let t = 0; t <= dur + 1e-6; t += beatStep) {
        const x = (t / dur) * w;
        ctx.fillStyle = 'rgba(255,255,255,0.022)';
        ctx.fillRect(Math.round(x), rulerH, 1, h - rulerH);
      }
    }
    ctx.fillStyle = 'rgba(255,255,255,0.07)';
    ctx.fillRect(0, rulerH - 1, w, 1);

    // events
    state.tracks.forEach((tr, i) => {
      const y = rulerH + i * laneH;
      const active = state.selectedTrack === null || state.selectedTrack === tr.name;
      const pitched = tr.timbre <= 1;
      let minLog = Infinity, maxLog = -Infinity;
      if (pitched) {
        for (const ev of tr.events) {
          if (ev.freq > 0) {
            const l = Math.log2(ev.freq);
            if (l < minLog) minLog = l;
            if (l > maxLog) maxLog = l;
          }
        }
      }
      const color = COLORS[tr.timbre];
      for (const ev of tr.events) {
        const x = (ev.start / dur) * w;
        const bw = Math.max(2.5, (ev.dur / dur) * w - 1.5);
        let by, bh;
        if (pitched && ev.freq > 0) {
          bh = Math.max(5, Math.min(8, laneH * 0.24));
          const l = Math.log2(ev.freq);
          const norm = maxLog > minLog ? (l - minLog) / (maxLog - minLog) : 0.5;
          by = y + 18 + (1 - norm) * Math.max(1, laneH - 18 - bh - 5);
        } else {
          bh = Math.max(8, Math.min(14, laneH * 0.36));
          by = y + (laneH - bh) / 2 + 4;
        }
        ctx.globalAlpha = active ? 0.86 : 0.16;
        ctx.fillStyle = color;
        roundRect(ctx, x, by, bw, bh, 2);
        ctx.fill();
        ctx.globalAlpha = 1;
        if (active && bw > 26 && bh >= 7) {
          ctx.fillStyle = 'rgba(12,12,12,0.78)';
          ctx.font = '500 8px ' + mono;
          const label = pitched && ev.freq > 0 ? freqToNote(ev.freq) : tr.name;
          ctx.save();
          ctx.beginPath();
          ctx.rect(x + 1, by, bw - 2, bh);
          ctx.clip();
          ctx.fillText(label, x + 4, by + bh / 2 + 3);
          ctx.restore();
        }
      }
    });

    // playhead
    const t = currentTime();
    const px = (t / dur) * w;
    ctx.fillStyle = 'rgba(250,250,250,0.92)';
    ctx.fillRect(px - 0.75, 0, 1.5, h);
    ctx.beginPath();
    ctx.moveTo(px - 4, 0);
    ctx.lineTo(px + 4, 0);
    ctx.lineTo(px, 6);
    ctx.closePath();
    ctx.fill();
  }

  function drawWaveform() {
    const canvas = el.waveform;
    const { ctx, w, h } = fitCanvas(canvas);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#121212';
    ctx.fillRect(0, 0, w, h);
    const peaks = state.waveformPeaks;
    if (!peaks || !state.song) return;
    const mid = h / 2;
    const n = peaks.length;
    ctx.fillStyle = 'rgba(255,255,255,0.06)';
    ctx.fillRect(0, mid, w, 1);
    const barW = Math.max(1, w / n);
    const t = currentTime();
    const playX = (t / state.song.durationSec) * w;
    for (let i = 0; i < n; i++) {
      const amp = Math.pow(peaks[i], 0.75) * (h * 0.42);
      const x = (i / n) * w;
      ctx.fillStyle = x > playX ? 'rgba(162,188,255,0.30)' : 'rgba(162,188,255,0.82)';
      ctx.fillRect(x, mid - amp, Math.max(1, barW * 0.62), Math.max(1, amp * 2));
    }
    ctx.fillStyle = 'rgba(250,250,250,0.9)';
    ctx.fillRect(playX - 0.75, 0, 1.5, h);
  }

  function drawAll() {
    drawTimeline();
    drawWaveform();
  }

  /* ---------------- editor ---------------- */
  function updateGutter() {
    const lines = el.editor.value.split('\n').length;
    let out = '';
    for (let i = 1; i <= lines; i++) out += i + (i < lines ? '\n' : '');
    el.gutter.textContent = out;
  }
  function syncGutterScroll() {
    el.gutter.scrollTop = el.editor.scrollTop;
  }

  async function loadDemoSource() {
    try {
      const res = await fetch('/runtime/examples/demo-song.js');
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const text = await res.text();
      if (text.trim()) return text;
    } catch {}
    return FALLBACK_SOURCE;
  }

  async function loadInitialSource() {
    const raw = new URLSearchParams(location.search).get('song');
    if (!raw) return { text: await loadDemoSource(), name: 'demo-song.js' };
    const clean = String(raw).replace(/^\/+/, '').replace(/^songs\//, '');
    if (!clean || clean.includes('/') || clean.includes('\\') || clean === '..') {
      throw new Error('invalid song name: ' + raw);
    }
    const res = await fetch('/songs/' + encodeURIComponent(clean));
    if (!res.ok) throw new Error('song not found: ' + raw + ' (HTTP ' + res.status + ')');
    const text = await res.text();
    return { text, name: clean };
  }

  async function loadRuntime() {
    await new Promise((resolve) => {
      if (window.StrudelSongRuntime && typeof window.StrudelSongRuntime.run === 'function') return resolve();
      const s = document.createElement('script');
      s.src = '/runtime/song-runtime.js';
      s.onload = () => resolve();
      s.onerror = () => { state.runtimeError = 'song-runtime.js failed to load'; resolve(); };
      document.head.appendChild(s);
    });
    if (window.StrudelSongRuntime && typeof window.StrudelSongRuntime.run === 'function') {
      state.runtimeReady = true;
      state.runtimeError = null;
    } else {
      state.runtimeReady = false;
      state.runtimeError = state.runtimeError || 'StrudelSongRuntime missing';
    }
    updateChips();
  }

  function bindEvents() {
    el.playBtn.addEventListener('click', togglePlay);
    el.stopBtn.addEventListener('click', stop);
    el.runBtn.addEventListener('click', runScript);
    el.loopBtn.addEventListener('click', () => el.loopBtn.classList.toggle('active'));
    el.editor.addEventListener('input', updateGutter);
    el.editor.addEventListener('scroll', syncGutterScroll);
    el.editor.addEventListener('keydown', (e) => {
      if (e.key === 'Tab') {
        e.preventDefault();
        const s = el.editor.selectionStart, en = el.editor.selectionEnd;
        el.editor.value = el.editor.value.slice(0, s) + '  ' + el.editor.value.slice(en);
        el.editor.selectionStart = el.editor.selectionEnd = s + 2;
        updateGutter();
      }
    });
    window.addEventListener('keydown', (e) => {
      const tag = (document.activeElement && document.activeElement.tagName) || '';
      const inEditor = tag === 'TEXTAREA' || tag === 'INPUT';
      if (e.key === ' ' && !inEditor) { e.preventDefault(); togglePlay(); }
      if (e.key === 'Home' && !inEditor) { e.preventDefault(); stop(); }
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); runScript(); }
    });
    // click / drag to seek
    let dragging = false;
    const seekFromEvent = (ev) => {
      if (!state.song) return;
      const r = el.timeline.getBoundingClientRect();
      const x = Math.max(0, Math.min(r.width, ev.clientX - r.left));
      const t = (x / r.width) * state.song.durationSec;
      seek(t);
    };
    el.timeline.addEventListener('pointerdown', (ev) => { dragging = true; el.timeline.setPointerCapture?.(ev.pointerId); seekFromEvent(ev); });
    el.timeline.addEventListener('pointermove', (ev) => { if (dragging) seekFromEvent(ev); });
    el.timeline.addEventListener('pointerup', () => { dragging = false; });
    window.addEventListener('resize', drawAll);
    if (window.ResizeObserver) {
      const ro = new ResizeObserver(() => drawAll());
      ro.observe(el.timeline.parentElement);
      ro.observe(el.waveform.parentElement);
    }
  }

  async function seek(t) {
    if (!state.song) return;
    t = Math.max(0, Math.min(state.song.durationSec, t));
    if (state.playing) {
      stopSource();
      state.offset = t;
      const ctx = state.audioCtx;
      if (ctx) {
        const src = ctx.createBufferSource();
        src.buffer = state.audioBuffer;
        src.loop = true;
        src.connect(state.gainNode);
        state.sourceNode = src;
        state.startedAt = ctx.currentTime;
        src.start(0, Math.min(t, state.song.durationSec - 0.005));
      }
    } else {
      state.offset = t;
      updateTimeDisplay(t);
    }
    drawAll();
  }

  /* ---------------- boot ---------------- */
  async function boot() {
    bindEvents();
    state.runtimeError = null;
    // runtime script is included via <script src="/runtime/song-runtime.js">; detect it
    if (window.StrudelSongRuntime && typeof window.StrudelSongRuntime.run === 'function') {
      state.runtimeReady = true;
    } else if (location.protocol !== 'file:') {
      await loadRuntime();
    } else {
      state.runtimeError = 'file:// cannot load song-runtime.js; serve over HTTP';
    }
    updateChips();
    const [loaded] = await Promise.all([
      loadInitialSource().catch((e) => { toast(String(e && e.message ? e.message : e), true); return loadDemoSource().then((text) => ({ text, name: 'demo-song.js' })); }),
      loadEngine(),
    ]);
    const source = loaded.text;
    el.editor.value = source;
    if (el.scriptName) el.scriptName.textContent = loaded.name;
    updateGutter();
    if (state.runtimeReady) {
      try {
        const t0 = performance.now();
        const song = await window.StrudelSongRuntime.run(source);
        setSong(song, { compileMs: performance.now() - t0 });
        el.scriptStatus.textContent = `ok · ${song.events.length} events · ${(performance.now() - t0).toFixed(0)} ms`;
      } catch (e) {
        const msg = String(e && e.message ? e.message : e);
        el.scriptStatus.className = 'script-status err';
        el.scriptStatus.textContent = 'error: ' + msg.split('\n')[0].slice(0, 100);
        toast('Runtime error, using fallback song: ' + msg.split('\n')[0], true);
        setSong(FALLBACK_SONG);
      }
    } else {
      el.scriptStatus.className = 'script-status err';
      el.scriptStatus.textContent = 'runtime offline · fallback preview';
      setSong(FALLBACK_SONG);
    }
    // debug handle for tests / automation
    window.__strudelBlood = {
      state,
      runScript,
      play,
      pause,
      stop,
      seek,
      setSong,
      getSong: () => state.song,
      getPCM: () => state.pcm,
    };
    document.body.dataset.ready = '1';
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
