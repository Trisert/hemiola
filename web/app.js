import * as Live from './session.js';
// Hemiola Studio — FL-inspired browser workspace (vanilla ES module, no build step).
import { SR, loadEngine, renderSong, encodeWav } from './engine.js';
import * as P from './project.js';
import { createKnob, createFader, clamp, rgba, roundRect } from './widgets.js';

const $ = (id) => document.getElementById(id);
const el = {
  songTitle: $('songTitle'), stopBtn: $('stopBtn'), playBtn: $('playBtn'), loopBtn: $('loopBtn'),
  barClock: $('barClock'), timeVal: $('timeVal'), tempoInput: $('tempoInput'), meterFill: $('meterFill'),
  exportBtn: $('exportBtn'), scriptJumpBtn: $('scriptJumpBtn'), playlistMeta: $('playlistMeta'),
  barMinus: $('barMinus'), barPlus: $('barPlus'), barsVal: $('barsVal'),
  playlistCanvas: $('playlistCanvas'), patternTools: $('patternTools'), patternSelect: $('patternSelect'),
  barsSeg: $('barsSeg'), newPatternBtn: $('newPatternBtn'), dupPatternBtn: $('dupPatternBtn'),
  rackView: $('rackView'), rackHead: $('rackHead'), rackRows: $('rackRows'),
  pianoView: $('pianoView'), pianoCanvas: $('pianoCanvas'), mixerView: $('mixerView'), mixerStrips: $('mixerStrips'),
  scriptView: $('scriptView'), scriptName: $('scriptName'), scriptStatus: $('scriptStatus'), runBtn: $('runBtn'),
  gutter: $('gutter'), editor: $('editor'),
  inspDot: $('inspDot'), inspName: $('inspName'), chanMuteBtn: $('chanMuteBtn'), chanSoloBtn: $('chanSoloBtn'),
  chanNameInput: $('chanNameInput'), chanInstrument: $('chanInstrument'), colorRow: $('colorRow'),
  chanVol: $('chanVol'), volReadout: $('volReadout'), fxTitle: $('fxTitle'), knobs: $('knobs'),
  projectTitleInput: $('projectTitleInput'), statEvents: $('statEvents'), statRender: $('statRender'),
  statPeak: $('statPeak'), statLength: $('statLength'), deleteChannelBtn: $('deleteChannelBtn'),
  engineChip: $('engineChip'), runtimeChip: $('runtimeChip'), previewChip: $('previewChip'),
  previewBadge: $('previewBadge'), previewNotice: $('previewNotice'), srVal: $('srVal'), statusInfo: $('statusInfo'),
  toast: $('toast'),
};

const state = {
  project: null,
  selectedChannelId: null,
  selectedPatternId: null,
  selectedNoteId: null,
  selectedPlacementId: null,
  view: 'rack',
  mode: 'song',
  loop: true,
  playing: false,
  song: null,
  tracks: [],
  pcm: null,
  wasm: null,
  wasmReady: false,
  wasmError: null,
  runtimeReady: false,
  runtimeError: null,
  engineMode: 'none',
  renderMs: 0,
  compileMs: null,
  pcmDirty: false,
  rebuildTimer: 0,
  idleTimer: 0,
  peak: 0,
  rms: 0,
  offset: 0,
  startedAt: 0,
  sourceNode: null,
  audioCtx: null,
  gainNode: null,
  analyser: null,
  audioBuffer: null,
  animId: 0,
  masterVol: 0.9,
  rebScheduled: 0,
  playRequest: 0,
  rackPaint: null,
  rackStart: 0,
  lastRackStep: null,
  pianoDrag: null,
  pianoPitchLock: null,
  playlistDrag: null,
  playlistHover: null,
  mixerFaders: new Map(),
  mixerMaster: null,
  toastTimer: 0,
};

/* ---------------- helpers ---------------- */
function toast(msg, isErr = false) {
  el.toast.textContent = msg;
  el.toast.className = 'toast' + (isErr ? ' err' : '');
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => el.toast.classList.add('hidden'), 3000);
}
function fmtTime(t) {
  const s = Math.max(0, Number(t) || 0);
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  const cs = Math.floor((s % 1) * 100);
  return `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}
function fmtDb(v) {
  if (!(v > 0)) return '-∞ dB';
  const db = 20 * Math.log10(v);
  return `${db >= 0 ? '+' : ''}${db.toFixed(1)} dB`;
}
function slug(s) {
  return String(s).toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'hemiola';
}

/* ---------------- knob mappings ---------------- */
function cutoffToNorm(hz) {
  return hz > 0 ? clamp(0.015 + 0.985 * Math.log(hz / 40) / Math.log(20000 / 40), 0, 1) : 0;
}
function normToCutoff(n) {
  return n <= 0.015 ? 0 : 40 * Math.pow(20000 / 40, (n - 0.015) / 0.985);
}
const fmtMs = (s) => s < 1 ? `${Math.round(s * 1000)} ms` : `${s.toFixed(2)} s`;
const fmtHz = (hz) => hz <= 0 ? 'Off' : hz >= 1000 ? `${(hz / 1000).toFixed(1)}k` : `${Math.round(hz)} Hz`;

const KNOBS = {
  attack: {
    label: 'Attack', def: 0,
    get: (ch) => clamp(ch.attack / 1.2, 0, 1), set: (ch, n) => { ch.attack = n * 1.2; },
    fmt: (n) => n <= 0 ? '0 ms' : fmtMs(n * 1.2),
  },
  release: {
    label: 'Release', def: (0.35 - 0.02) / 1.98,
    get: (ch) => clamp((ch.release - 0.02) / 1.98, 0, 1), set: (ch, n) => { ch.release = 0.02 + n * 1.98; },
    fmt: (n) => fmtMs(0.02 + n * 1.98),
  },
  cutoff: {
    label: 'Cutoff', def: 0,
    get: (ch) => cutoffToNorm(ch.cutoff), set: (ch, n) => { ch.cutoff = normToCutoff(n); },
    fmt: (n) => fmtHz(normToCutoff(n)),
  },
  delay: {
    label: 'Echo', def: 0,
    get: (ch) => clamp(ch.delay / 1.2, 0, 1), set: (ch, n) => { ch.delay = n * 1.2; },
    fmt: (n) => n <= 0 ? 'Off' : fmtMs(n * 1.2),
  },
  delayMix: {
    label: 'Mix', def: 0.3,
    get: (ch) => clamp(ch.delayMix, 0, 1), set: (ch, n) => { ch.delayMix = n; },
    fmt: (n) => `${Math.round(n * 100)}%`,
  },
  delayFeedback: {
    label: 'Fdbk', def: 0.35 / 0.9,
    get: (ch) => clamp(ch.delayFeedback / 0.9, 0, 1), set: (ch, n) => { ch.delayFeedback = n * 0.9; },
    fmt: (n) => `${Math.round(n * 90)}%`,
  },
};
const NOTE_KNOBS = ['attack', 'release', 'cutoff', 'delay', 'delayMix', 'delayFeedback'];
const STEP_KNOBS = ['cutoff', 'delay', 'delayMix', 'delayFeedback'];

/* ---------------- selection helpers ---------------- */
function channel() { return state.project ? P.findChannel(state.project, state.selectedChannelId) : null; }
function pattern() { return state.project ? P.findPattern(state.project, state.selectedPatternId) : null; }
/* ---------------- audio ---------------- */
async function ensureAudio() {
  if (!state.audioCtx) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    state.audioCtx = new Ctx();
    state.gainNode = state.audioCtx.createGain();
    state.gainNode.gain.value = state.masterVol;
    state.analyser = state.audioCtx.createAnalyser();
    state.analyser.fftSize = 256;
    state.gainNode.connect(state.analyser);
    state.analyser.connect(state.audioCtx.destination);
  }
  if (state.audioCtx.state === 'suspended') await state.audioCtx.resume();
  return state.audioCtx;
}

function currentTime() {
  const song = state.song;
  if (!song) return 0;
  const d = song.durationSec || 1;
  if (state.playing && state.audioCtx) {
    let t = state.offset + (state.audioCtx.currentTime - state.startedAt);
    if (state.loop) t = ((t % d) + d) % d;
    else t = Math.min(t, d);
    return Math.max(0, t);
  }
  return Math.max(0, Math.min(state.offset, d));
}

function makeAudioBuffer() {
  if (!state.audioCtx || !state.pcm) return;
  const buf = state.audioCtx.createBuffer(1, state.pcm.length, SR);
  buf.copyToChannel(state.pcm, 0);
  state.audioBuffer = buf;
}

function stopSource() {
  const src = state.sourceNode;
  state.sourceNode = null;
  if (src) {
    src.onended = null;
    try { src.stop(); } catch {}
    try { src.disconnect(); } catch {}
  }
}

function startSourceAt(t) {
  const ctx = state.audioCtx;
  const song = state.song;
  if (!ctx || !song || !state.audioBuffer) return;
  stopSource();
  const src = ctx.createBufferSource();
  src.buffer = state.audioBuffer;
  src.loop = state.loop;
  src.connect(state.gainNode);
  const dur = song.durationSec || 1;
  const off = Math.max(0, Math.min(dur - 0.005, t));
  state.sourceNode = src;
  state.startedAt = ctx.currentTime;
  src.onended = () => {
    if (state.sourceNode !== src) return;
    if (state.playing) {
      state.sourceNode = null;
      state.playing = false;
      state.offset = 0;
      updatePlayUI();
      updateTimeDisplay(0);
      drawAll();
      updateMeter(0);
    }
  };
  try { src.start(0, off); } catch {}
}

async function play() {
  if (state.playing || !state.song) return;
  clearTimeout(state.rebuildTimer);
  state.rebuildTimer = 0;
  clearTimeout(state.idleTimer);
  state.idleTimer = 0;
  const request = ++state.playRequest;
  const ctx = await ensureAudio();
  if (ctx.state === 'suspended') { try { await ctx.resume(); } catch {} }
  if (request !== state.playRequest) return;
  flushEdits();
  if (state.pcmDirty || !state.pcm) {
    renderAudioNow();
    if (!state.song) return;
  }
  const dur = state.song.durationSec || 1;
  if (state.offset >= dur - 0.01) state.offset = 0;
  if (!state.audioBuffer) makeAudioBuffer();
  state.playing = true;
  startSourceAt(state.offset);
  updatePlayUI();
  updateStats();
  startAnim();
}

function pause() {
  if (!state.playing) return;
  clearTimeout(state.rebuildTimer);
  state.rebuildTimer = 0;
  clearTimeout(state.idleTimer);
  state.idleTimer = 0;
  const t = currentTime();
  stopSource();
  state.offset = t;
  state.playing = false;
  updatePlayUI();
  updateTimeDisplay(t);
  drawAll();
  updateMeter(0);
  if (state.pcmDirty) scheduleIdleRender(350);
}

function stop() {
  state.playRequest++;
  clearTimeout(state.rebuildTimer);
  state.rebuildTimer = 0;
  clearTimeout(state.idleTimer);
  state.idleTimer = 0;
  stopSource();
  state.playing = false;
  state.offset = 0;
  updatePlayUI();
  updateTimeDisplay(0);
  drawAll();
  updateMeter(0);
  if (state.pcmDirty) scheduleIdleRender(350);
}

function togglePlay() {
  if (state.playing) {
    pause();
  } else {
    play().catch((e) => toast('Audio unavailable: ' + (e && e.message ? e.message : e), true));
  }
}

function seek(t) {
  const song = state.song;
  if (!song) return;
  const dur = song.durationSec || 1;
  t = clamp(t, 0, Math.max(0, dur - 0.001));
  if (state.playing) {
    state.offset = t;
    if (state.pcmDirty) {
      if (state.audioCtx) state.startedAt = state.audioCtx.currentTime;
    } else {
      startSourceAt(t);
    }
  } else {
    state.offset = t;
  }
  updateTimeDisplay(currentTime());
  drawAll();
}

function updatePlayUI() {
  el.playBtn.classList.toggle('playing', state.playing);
  el.playBtn.setAttribute('aria-label', state.playing ? 'Pause' : 'Play');
}

function updateTimeDisplay(t) {
  const song = state.song;
  el.timeVal.textContent = fmtTime(t);
  if (!song) { el.barClock.textContent = '001.1.0'; return; }
  const beatSec = 60 / (song.tempo || 120);
  const totalBeats = Math.max(0, t / beatSec);
  const bar = Math.floor(totalBeats / 4) + 1;
  const beat = Math.floor(totalBeats % 4) + 1;
  const sixteenth = Math.floor((totalBeats % 1) * 4);
  el.barClock.textContent = `${String(bar).padStart(3, '0')}.${beat}.${sixteenth}`;
}

function updateMeter() {
  if (!state.analyser || !state.playing) {
    el.meterFill.style.width = '0%';
    return;
  }
  const arr = new Uint8Array(state.analyser.fftSize);
  state.analyser.getByteTimeDomainData(arr);
  let sum = 0;
  for (let i = 0; i < arr.length; i++) {
    const v = (arr[i] - 128) / 128;
    sum += v * v;
  }
  const rms = Math.sqrt(sum / arr.length);
  el.meterFill.style.width = Math.min(100, Math.max(0, rms * 260)).toFixed(1) + '%';
}

function startAnim() {
  if (state.animId) return;
  const tick = () => {
    state.animId = 0;
    if (state.playing) {
      const t = currentTime();
      updateTimeDisplay(t);
      drawAll();
      updateMeter();
      state.animId = requestAnimationFrame(tick);
    } else {
      updateMeter();
    }
  };
  state.animId = requestAnimationFrame(tick);
}

/* ---------------- song rebuild ---------------- */
function updateTracks() {
  const map = new Map();
  for (const ev of state.song.events) {
    if (!map.has(ev.track)) map.set(ev.track, { name: ev.track, timbre: ev.timbre, count: 0, events: [] });
    const tr = map.get(ev.track);
    tr.count++;
    tr.events.push(ev);
  }
  state.tracks = [...map.values()];
}

function renderAudioNow() {
  if (!state.song) return false;
  const r = renderSong(state.song, state.wasm);
  state.pcm = r.pcm;
  state.engineMode = r.mode;
  updateChips();
  state.renderMs = r.renderMs;
  state.peak = r.peak;
  state.rms = r.rms;
  state.audioBuffer = null;
  state.pcmDirty = false;
  if (state.audioCtx) makeAudioBuffer();
  return true;
}

// While playing, edits rebuild the song immediately but defer the (blocking)
// audio render until the gesture pauses; playback resumes at the current beat.
function scheduleAudioRefresh(delay = 160) {
  clearTimeout(state.rebuildTimer);
  if (!state.playing) return;
  state.rebuildTimer = setTimeout(() => {
    state.rebuildTimer = 0;
    if (!state.playing || !state.project || !state.song) return;
    renderAudioNow();
    const t = currentTime();
    const song = state.song;
    const dur = (song && song.durationSec) || 1;
    const nt = state.loop ? ((t % dur) + dur) % dur : Math.min(t, Math.max(0, dur - 0.01));
    state.offset = nt;
    if (state.audioCtx) state.startedAt = state.audioCtx.currentTime;
    if (state.audioBuffer) startSourceAt(nt);
    updateStats();
    drawAll();
  }, delay);
}

function scheduleIdleRender(delay = 500) {
  clearTimeout(state.idleTimer);
  state.idleTimer = 0;
  if (state.playing || !state.project || !state.song) return;
  state.idleTimer = setTimeout(() => {
    state.idleTimer = 0;
    if (state.playing || !state.project || !state.song || !state.pcmDirty) return;
    renderAudioNow();
    updateStats();
    updateTimeDisplay(currentTime());
    drawAll();
  }, delay);
}

function rebuildPlayback(opts = {}) {
  if (!state.project) return;
  clearTimeout(state.idleTimer);
  state.idleTimer = 0;
  const wasPlaying = state.playing;
  const pat = pattern();
  if (!pat) { state.song = null; return; }
  if (sessionName && revision && !opts.renderAudio) {
    pendingOps = Live.operations(revision.ir, state.project);
    draftChanged();
    updateStats();
    drawAll();
    return;
  }
  const song = sessionName && revision ? revision.song : P.buildSong(state.project, state.mode, pat);
  state.song = song;
  updateTracks();
  const renderNow = opts.renderAudio === true;

  if (renderNow) {
    renderAudioNow();
  } else {
    state.audioBuffer = null;
    state.pcmDirty = true;
    if (!wasPlaying) scheduleIdleRender(500);
  }

  if (wasPlaying && state.audioCtx && renderNow) {
    const t = currentTime();
    const dur = song.durationSec || 1;
    const nt = state.loop ? ((t % dur) + dur) % dur : Math.min(t, Math.max(0, dur - 0.01));
    state.offset = nt;
    state.playing = true;
    startSourceAt(nt);
  } else if (wasPlaying && state.audioCtx) {
    scheduleAudioRefresh();
  } else if (state.offset > song.durationSec) {
    state.offset = Math.max(0, song.durationSec - 0.001);
  }
  updatePlayUI();
  updateTimeDisplay(currentTime());
  updateStats();
  drawAll();
}

function scheduleRebuild() {
  if (state.rebScheduled) return;
  state.rebScheduled = requestAnimationFrame(flushEdits);
}

function flushEdits() {
  if (!state.rebScheduled) return;
  cancelAnimationFrame(state.rebScheduled);
  state.rebScheduled = 0;
  rebuildPlayback();
}

function updateStats() {
  const proj = state.project;
  const pat = pattern();
  const song = state.song;
  if (!proj) return;
  el.songTitle.textContent = proj.title;
  document.title = `${proj.title} · hemiola`;
  el.playlistMeta.textContent = `${proj.bars} bars · ${state.mode === 'song' ? 'song' : 'pattern · ' + (pat ? pat.name : '—')}`;
  el.barsVal.textContent = String(proj.bars);
  if (document.activeElement !== el.tempoInput) el.tempoInput.value = String(proj.tempo);
  if (document.activeElement !== el.projectTitleInput) el.projectTitleInput.value = proj.title;
  if (!song) return;
  el.statEvents.textContent = String(song.events.length);
  el.statRender.textContent = state.pcmDirty ? 'pending' : `${state.renderMs.toFixed(1)} ms`;
  el.statPeak.textContent = state.pcmDirty ? '—' : fmtDb(state.peak);
  el.statLength.textContent = `${song.durationSec.toFixed(1)} s`;
  el.statusInfo.textContent = `${song.events.length} events · ${state.tracks.length} tracks · ${proj.patterns.length} patterns · ${state.engineMode}`;
}

function updateChips() {
  if (state.wasmReady && state.engineMode !== 'js-fallback') {
    el.engineChip.textContent = 'engine: blood wasm ✓';
    el.engineChip.className = 'chip ok';
    el.engineChip.title = '';
  } else if (state.wasmError || state.engineMode === 'js-fallback') {
    el.engineChip.textContent = 'engine: js fallback';
    el.engineChip.className = 'chip warn';
    el.engineChip.title = state.wasmError || 'WASM render failed';
  } else {
    el.engineChip.textContent = 'engine: loading…';
    el.engineChip.className = 'chip';
  }
  if (sessionName) {
    el.runtimeChip.textContent = revision ? 'ps: native ✓' : 'ps: disconnected';
    el.runtimeChip.className = revision ? 'chip ok' : 'chip warn';
  } else if (state.runtimeReady) {
    el.runtimeChip.textContent = 'ps: runtime ✓';
    el.runtimeChip.className = 'chip ok';
    el.runtimeChip.title = '';
  } else if (state.runtimeError) {
    el.runtimeChip.textContent = 'ps: offline';
    el.runtimeChip.className = 'chip err';
    el.runtimeChip.title = state.runtimeError;
  } else {
    el.runtimeChip.textContent = 'ps: loading…';
    el.runtimeChip.className = 'chip';
  }
  el.srVal.textContent = `${SR} Hz`;
  updatePreviewUI();
}

function updatePreviewUI() {
  const ir = sessionName ? revision?.ir || null : null;
  const caps = sessionName ? revision?.capabilities || null : null;
  const info = Live.previewNotice(ir, caps);
  const fallback = state.wasmError || state.engineMode === 'js-fallback';
  const warn = info.unsupported || !!fallback;
  const detail = fallback
    ? `${info.detailText}\nEngine fallback active: JS synth instead of Blood WASM.`
    : info.detailText;
  if (el.previewBadge) {
    el.previewBadge.textContent = info.unsupported ? info.badgeText : (fallback ? 'MONO · JS' : info.badgeText);
    el.previewBadge.className = 'chip preview-badge' + (warn ? ' warn' : '');
    el.previewBadge.title = detail;
  }
  if (el.previewChip) {
    el.previewChip.textContent = !info.unsupported && fallback ? 'preview: mono · js' : info.chipText;
    el.previewChip.className = 'chip' + (warn ? ' warn' : '');
    el.previewChip.title = detail;
  }
  if (el.previewNotice) {
    el.previewNotice.hidden = !sessionName;
    if (sessionName) {
      el.previewNotice.textContent = detail;
      el.previewNotice.className = 'preview-notice' + (warn ? ' warn' : '');
      el.previewNotice.title = detail;
    }
  }
}

function exportWav() {
  flushEdits();
  if (!state.song) return;
  if (state.pcmDirty || !state.pcm) {
    renderAudioNow();
    updateStats();
  }
  if (!state.pcm || !state.song) return;
  const pat = pattern();
  const base = slug(state.song.title || 'hemiola');
  const suffix = state.mode === 'pat' && pat ? '-' + slug(pat.name) : '-song';
  const name = `${base}${suffix}.wav`;
  const blob = encodeWav(state.pcm, SR);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
  toast(`Exported ${name} · ${(blob.size / 1024).toFixed(0)} KB · ${state.song.events.length} events`);
}

/* ---------------- views / transport UI ---------------- */
function updateModeUI() {
  document.querySelectorAll('.mode-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.mode === state.mode);
  });
  updateStats();
}

function setMode(mode) {
  if (mode !== 'song' && mode !== 'pat') return;
  if (sessionName || state.mode === mode || !state.project) return;
  const wasPlaying = state.playing;
  if (state.playing) { stopSource(); state.playing = false; }
  state.mode = mode;
  state.offset = 0;
  updateModeUI();
  rebuildPlayback();
  if (wasPlaying) {
    state.offset = 0;
    play().catch((e) => toast('Audio unavailable: ' + (e && e.message ? e.message : e), true));
  }
}

function setView(view) {
  state.view = view;
  state.pianoDrag = null;
  state.pianoPitchLock = null;
  const map = { rack: el.rackView, piano: el.pianoView, mixer: el.mixerView, script: el.scriptView };
  for (const k of Object.keys(map)) map[k].classList.toggle('active', k === view);
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.view === view));
  el.patternTools.classList.toggle('hidden', !(view === 'rack' || view === 'piano'));
  if (view === 'mixer') syncMixer();
  if (view === 'piano') requestAnimationFrame(() => drawPiano());
  if (view === 'rack') { syncRackSteps(); updateRackPlayhead(); }
}

function refreshPatternSelect() {
  const proj = state.project;
  const pat = pattern();
  el.patternSelect.innerHTML = '';
  for (const p of proj.patterns) {
    const opt = document.createElement('option');
    opt.value = p.id;
    opt.textContent = `${p.name} · ${p.bars} bar${p.bars === 1 ? '' : 's'}`;
    el.patternSelect.appendChild(opt);
  }
  if (pat) el.patternSelect.value = pat.id;
  el.barsSeg.querySelectorAll('button').forEach((b) => {
    b.classList.toggle('active', pat && Number(b.dataset.bars) === pat.bars);
  });
}

/* ---------------- channel rack ---------------- */
function renderRackHead() {
  const proj = state.project;
  const pat = pattern();
  el.rackHead.innerHTML = '';
  const tools = document.createElement('div');
  tools.className = 'rack-tools';
  const meta = document.createElement('div');
  meta.className = 'rack-meta';
  meta.textContent = `${proj.channels.length} channels · ${pat.name} · ${pat.bars} bars`;
  const addSel = document.createElement('select');
  addSel.title = 'Add a channel';
  addSel.setAttribute('aria-label', 'Add a channel');
  const ph = document.createElement('option');
  ph.value = '';
  ph.textContent = '+ Add channel';
  addSel.appendChild(ph);
  for (const inst of P.INSTRUMENTS) {
    const opt = document.createElement('option');
    opt.value = String(inst.value);
    opt.textContent = inst.label;
    addSel.appendChild(opt);
  }
  addSel.addEventListener('change', () => {
    if (addSel.value === '') return;
    const ch = P.addChannel(proj, Number(addSel.value));
    addSel.value = '';
    state.selectedChannelId = ch.id;
    refreshAllUI();
    rebuildPlayback();
    toast(`Added ${ch.name}`);
  });
  tools.append(meta);
  if (pat.bars > 4) {
    const page = document.createElement('select');
    page.setAttribute('aria-label', 'Visible bars');
    for (let b = 0; b < pat.bars; b += 4) {
      page.add(new Option(`Bars ${b + 1}–${Math.min(b + 4, pat.bars)}`, String(b)));
    }
    page.value = String(state.rackStart);
    page.onchange = () => { state.rackStart = Number(page.value); renderRack(); };
    tools.append(page);
  }
  tools.append(addSel);
  const labelsWrap = document.createElement('div');
  labelsWrap.className = 'rack-barlabels';
  const spacer = document.createElement('div');
  const labels = document.createElement('div');
  labels.className = 'bar-labels';
  if (pat) {
    for (let b = state.rackStart; b < Math.min(pat.bars, state.rackStart + 4); b++) {
      const lab = document.createElement('div');
      lab.className = 'bar-label';
      const a = document.createElement('span');
      a.textContent = `Bar ${b + 1}`;
      const c = document.createElement('span');
      c.textContent = `${b * 16 + 1}–${(b + 1) * 16}`;
      lab.append(a, c);
      labels.appendChild(lab);
    }
  }
  labelsWrap.append(spacer, labels);
  el.rackHead.append(tools, labelsWrap);
}

function stepButtonClass(btn, ch, active) {
  btn.classList.toggle('active', active);
  btn.setAttribute('aria-pressed', String(active));
  btn.style.setProperty('--ch', ch.color);
}

function renderRack() {
  const proj = state.project;
  const pat = pattern();
  if (!proj || !pat) return;
  P.ensureChannelData(proj, pat);
  state.lastRackStep = null;
  state.rackPaint = null;
  if (state.rackStart >= pat.bars) state.rackStart = 0;
  renderRackHead();
  el.rackRows.innerHTML = '';
  for (const ch of proj.channels) {
    const row = document.createElement('div');
    row.className = 'rack-row' + (ch.id === state.selectedChannelId ? ' selected' : '') + (!P.activeChannel(proj, ch) ? ' muted' : '');
    row.dataset.ch = ch.id;
    row.style.setProperty('--ch', ch.color);

    const controls = document.createElement('div');
    controls.className = 'rack-controls';
    const dot = document.createElement('span');
    dot.className = 'rack-dot';

    const nameBtn = document.createElement('button');
    nameBtn.type = 'button';
    nameBtn.className = 'rack-name';
    nameBtn.textContent = ch.name;
    nameBtn.title = `${ch.name} · ${(P.INSTRUMENTS.find((i) => i.value === ch.timbre) || {}).label || ''}`;
    nameBtn.addEventListener('click', () => selectChannel(ch.id));
    nameBtn.addEventListener('dblclick', () => { selectChannel(ch.id); setView('piano'); });

    const muteBtn = document.createElement('button');
    muteBtn.type = 'button';
    muteBtn.className = 'ms-btn m' + (ch.muted ? ' on' : '');
    muteBtn.textContent = 'M';
    muteBtn.title = `Mute ${ch.name}`;
    muteBtn.addEventListener('click', () => toggleMute(ch));

    const soloBtn = document.createElement('button');
    soloBtn.type = 'button';
    soloBtn.className = 'ms-btn s' + (ch.solo ? ' on' : '');
    soloBtn.textContent = 'S';
    soloBtn.title = `Solo ${ch.name}`;
    soloBtn.addEventListener('click', () => toggleSolo(ch));

    const gain = document.createElement('input');
    gain.type = 'range';
    gain.className = 'h-slider rack-gain';
    gain.min = '0';
    gain.max = '1.25';
    gain.step = '0.01';
    gain.disabled = !!sessionName && !revision?.ir;
    gain.value = String(ch.gain);
    gain.title = `Volume · ${fmtDb(ch.gain)}`;
    gain.setAttribute('aria-label', `${ch.name} volume`);
    gain.addEventListener('input', () => {
      ch.gain = Number(gain.value);
      gain.title = `Volume · ${fmtDb(ch.gain)}`;
      syncChannelGainUI(ch, 'rack');
      scheduleRebuild();
    });

    controls.append(dot, nameBtn, muteBtn, soloBtn, gain);

    const steps = document.createElement('div');
    steps.className = 'rack-steps';
    for (let b = state.rackStart; b < Math.min(pat.bars, state.rackStart + 4); b++) {
      const bar = document.createElement('div');
      bar.className = 'step-bar';
      for (let i = 0; i < 16; i++) {
        const idx = b * 16 + i;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'step-btn' + (i % 4 === 0 ? ' beat' : '');
        btn.disabled = !!sessionName && !revision?.ir;
        btn.dataset.step = String(idx);
        btn.title = `${ch.name} · step ${idx + 1}`;
        stepButtonClass(btn, ch, P.stepActive(pat, ch, idx));
        btn.addEventListener('pointerdown', (e) => {
          if (btn.disabled || e.button !== 0) return;
          e.preventDefault();
          const was = P.stepActive(pat, ch, idx);
          state.rackPaint = { pointerId: e.pointerId, channelId: ch.id, desired: !was, visited: new Set([idx]) };
          P.toggleStep(proj, pat, ch, idx);
          stepButtonClass(btn, ch, P.stepActive(pat, ch, idx));
          scheduleRebuild();
        });
        btn.addEventListener('click', (e) => {
          if (e.detail !== 0) return; // Pointer gestures already toggle on pointerdown.
          P.toggleStep(proj, pat, ch, idx);
          stepButtonClass(btn, ch, P.stepActive(pat, ch, idx));
          scheduleRebuild();
        });
        btn.addEventListener('pointerenter', (e) => {
          const paint = state.rackPaint;
          if (!paint || !(e.buttons & 1) || paint.pointerId !== e.pointerId || paint.channelId !== ch.id || paint.visited.has(idx)) return;
          paint.visited.add(idx);
          const cur = P.stepActive(pat, ch, idx);
          if (cur !== paint.desired) {
            P.toggleStep(proj, pat, ch, idx);
            stepButtonClass(btn, ch, P.stepActive(pat, ch, idx));
            scheduleRebuild();
          }
        });
        bar.appendChild(btn);
      }
      steps.appendChild(bar);
    }
    row.append(controls, steps);
    el.rackRows.appendChild(row);
  }
  updateRackPlayhead();
}

function syncRackSteps() {
  const proj = state.project;
  const pat = pattern();
  if (!proj || !pat) return;
  const byId = new Map(proj.channels.map((c) => [c.id, c]));
  el.rackRows.querySelectorAll('.rack-row').forEach((row) => {
    const ch = byId.get(row.dataset.ch);
    if (!ch) return;
    row.style.setProperty('--ch', ch.color);
    row.classList.toggle('selected', ch.id === state.selectedChannelId);
    row.classList.toggle('muted', !P.activeChannel(proj, ch));
    row.querySelectorAll('.step-btn').forEach((btn) => {
      stepButtonClass(btn, ch, P.stepActive(pat, ch, Number(btn.dataset.step)));
    });
  });
}

function updateRackPlayhead() {
  const proj = state.project;
  const pat = pattern();
  if (!proj || !pat) return;
  const localBeat = currentPatternBeat();
  let step = null;
  if (localBeat !== null && state.playing) step = Math.floor(localBeat * 4) % (pat.bars * 16);
  if (step === state.lastRackStep) return;
  if (state.lastRackStep !== null) {
    el.rackRows.querySelectorAll(`.step-btn[data-step="${state.lastRackStep}"]`).forEach((b) => b.classList.remove('playing'));
  }
  state.lastRackStep = step;
  if (step !== null) {
    el.rackRows.querySelectorAll(`.step-btn[data-step="${step}"]`).forEach((b) => b.classList.add('playing'));
  }
}

// Beat position inside the selected pattern, or null when it is not sounding.
function currentPatternBeat() {
  const proj = state.project;
  const pat = pattern();
  const song = state.song;
  if (!proj || !pat || !song) return null;
  const t = currentTime();
  const beatSec = 60 / proj.tempo;
  const patBeats = P.patternLengthBeats(pat);
  if (state.mode === 'pat') return (t / beatSec) % patBeats;
  if (state.mode !== 'song') return null;
  const bar = Math.floor((t / beatSec) / P.BEATS_PER_BAR);
  for (const pl of proj.arrangement) {
    const p = proj.patterns.find((x) => x.id === pl.patternId);
    if (!p) continue;
    if (bar >= pl.startBar && bar < pl.startBar + p.bars) {
      if (p.id !== pat.id || pl.muted) continue;
      const local = (t - pl.startBar * P.BEATS_PER_BAR * beatSec) / beatSec;
      return ((local % patBeats) + patBeats) % patBeats;
    }
  }
  return null;
}

function selectChannel(id) {
  if (!state.project || !state.project.channels.some((c) => c.id === id)) return;
  state.selectedChannelId = id;
  state.selectedNoteId = null;
  state.pianoPitchLock = null;
  renderRack();
  renderInspector();
  syncMixer();
  drawPlaylist();
  if (state.view === 'piano') requestAnimationFrame(() => drawPiano());
}

function toggleMute(ch) {
  if (sessionName) return;
  ch.muted = !ch.muted;
  renderRack();
  renderInspector();
  syncMixer();
  rebuildPlayback();
}

function toggleSolo(ch) {
  if (sessionName) return;
  ch.solo = !ch.solo;
  renderRack();
  renderInspector();
  syncMixer();
  rebuildPlayback();
}

/* ---------------- inspector ---------------- */
function renderInspector() {
  const proj = state.project;
  const ch = channel();
  if (!proj || !ch) return;
  const inspector = document.querySelector('.inspector');
  inspector.style.setProperty('--ch', ch.color);
  el.inspDot.style.background = ch.color;
  el.inspName.textContent = ch.name;
  el.chanMuteBtn.className = 'ms-btn m' + (ch.muted ? ' on' : '');
  el.chanSoloBtn.className = 'ms-btn s' + (ch.solo ? ' on' : '');
  if (document.activeElement !== el.chanNameInput) el.chanNameInput.value = ch.name;

  el.chanInstrument.innerHTML = '';
  for (const inst of P.INSTRUMENTS) {
    const opt = document.createElement('option');
    opt.value = String(inst.value);
    opt.textContent = inst.label;
    el.chanInstrument.appendChild(opt);
  }
  el.chanInstrument.value = String(ch.timbre);

  el.colorRow.innerHTML = '';
  for (const color of P.COLORS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'swatch' + (color === ch.color ? ' active' : '');
    b.style.setProperty('--sw', color);
    b.title = color;
    b.setAttribute('aria-label', `Color ${color}`);
    b.addEventListener('click', () => {
      ch.color = color;
      renderInspector();
      renderRack();
      renderMixer();
      drawAll();
    });
    el.colorRow.appendChild(b);
  }

  el.chanVol.disabled = !!sessionName && !revision?.ir;
  el.chanVol.value = String(ch.gain);
  el.volReadout.textContent = `${Math.round(ch.gain * 100)}% · ${fmtDb(ch.gain)}`;

  const note = P.isNoteChannel(ch);
  el.fxTitle.textContent = 'Tone & Space';
  el.knobs.className = 'knobs' + (note ? '' : ' two-col');
  el.knobs.innerHTML = '';
  for (const key of note ? NOTE_KNOBS : STEP_KNOBS) {
    const spec = KNOBS[key];
    const knob = createKnob({
      label: spec.label,
      value: spec.get(ch),
      defaultValue: spec.def,
      format: spec.fmt,
      onInput: (n) => { spec.set(ch, n); scheduleRebuild(); },
    });
    el.knobs.appendChild(knob);
  }

  if (document.activeElement !== el.projectTitleInput) el.projectTitleInput.value = proj.title;
  el.deleteChannelBtn.style.display = sessionName || proj.channels.length <= 1 ? 'none' : 'block';
}

function syncChannelGainUI(ch, source) {
  if (source !== 'inspector' && ch.id === state.selectedChannelId) {
    el.chanVol.value = String(ch.gain);
  }
  if (ch.id === state.selectedChannelId) {
    el.volReadout.textContent = `${Math.round(ch.gain * 100)}% · ${fmtDb(ch.gain)}`;
  }
  const row = el.rackRows.querySelector(`.rack-row[data-ch="${ch.id}"]`);
  if (row) {
    const input = row.querySelector('.rack-gain');
    if (input && source !== 'rack') input.value = String(ch.gain);
    if (input) input.title = `Volume · ${fmtDb(ch.gain)}`;
  }
  syncMixer();
}

/* ---------------- mixer ---------------- */
function stripInstrument(ch) {
  const inst = P.INSTRUMENTS.find((i) => i.value === ch.timbre);
  return inst ? inst.label : 'Synth';
}

function renderMixer() {
  const proj = state.project;
  if (!proj) return;
  el.mixerStrips.innerHTML = '';
  state.mixerFaders = new Map();
  for (const ch of proj.channels) {
    const strip = document.createElement('div');
    strip.className = 'strip' + (ch.id === state.selectedChannelId ? ' selected' : '');
    strip.dataset.ch = ch.id;
    strip.style.setProperty('--ch', ch.color);

    const name = document.createElement('div');
    name.className = 'strip-name';
    name.textContent = ch.name;
    const sub = document.createElement('div');
    sub.className = 'strip-sub';
    sub.textContent = stripInstrument(ch);
    const db = document.createElement('div');
    db.className = 'strip-db';
    db.textContent = fmtDb(ch.gain);

    const faderWrap = document.createElement('div');
    faderWrap.className = 'strip-fader';
    const fader = createFader({
      value: ch.gain, min: 0, max: 1.25, label: `${ch.name} volume`,
      onChange: (v) => {
        ch.gain = v;
        db.textContent = fmtDb(v);
        syncChannelGainUI(ch, 'mixer');
        scheduleRebuild();
      },
    });
    fader.el.inert = !!sessionName && !revision?.ir;
    faderWrap.appendChild(fader.el);

    const ms = document.createElement('div');
    ms.className = 'strip-ms';
    const m = document.createElement('button');
    m.type = 'button';
    m.className = 'ms-btn m' + (ch.muted ? ' on' : '');
    m.textContent = 'M';
    m.title = `Mute ${ch.name}`;
    m.addEventListener('click', (e) => { e.stopPropagation(); toggleMute(ch); });
    const s = document.createElement('button');
    s.type = 'button';
    s.className = 'ms-btn s' + (ch.solo ? ' on' : '');
    s.textContent = 'S';
    s.title = `Solo ${ch.name}`;
    s.addEventListener('click', (e) => { e.stopPropagation(); toggleSolo(ch); });
    ms.append(m, s);

    const foot = document.createElement('div');
    foot.className = 'strip-foot';
    foot.textContent = ch.muted ? 'muted' : ch.solo ? 'solo' : 'mono';

    strip.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button, .vfader')) return;
      selectChannel(ch.id);
    });
    strip.append(name, sub, db, faderWrap, ms, foot);
    el.mixerStrips.appendChild(strip);
    state.mixerFaders.set(ch.id, { strip, fader, db, name, sub, m, s, foot });
  }

  const master = document.createElement('div');
  master.className = 'strip master';
  master.style.setProperty('--ch', 'var(--accent)');
  const mName = document.createElement('div');
  mName.className = 'strip-name';
  mName.textContent = 'Master';
  const mSub = document.createElement('div');
  mSub.className = 'strip-sub';
  mSub.textContent = 'mono output';
  const mDb = document.createElement('div');
  mDb.className = 'strip-db';
  mDb.textContent = fmtDb(state.masterVol);
  const mWrap = document.createElement('div');
  mWrap.className = 'strip-fader';
  state.mixerMaster = createFader({
    value: state.masterVol, min: 0, max: 1.25, label: 'Master volume',
    onChange: (v) => {
      state.masterVol = v;
      if (state.gainNode) state.gainNode.gain.value = v;
      mDb.textContent = fmtDb(v);
    },
  });
  mWrap.appendChild(state.mixerMaster.el);
  const mFoot = document.createElement('div');
  mFoot.className = 'strip-foot';
  mFoot.textContent = `${SR / 1000} kHz · ${state.engineMode === 'js-fallback' ? 'js' : 'wasm'}`;
  master.append(mName, mSub, mDb, mWrap, mFoot);
  el.mixerStrips.appendChild(master);
}

function syncMixer() {
  const proj = state.project;
  if (!proj) return;
  if (!el.mixerStrips.childElementCount) { renderMixer(); return; }
  for (const ch of proj.channels) {
    const entry = state.mixerFaders.get(ch.id);
    if (!entry) { renderMixer(); return; }
    entry.strip.classList.toggle('selected', ch.id === state.selectedChannelId);
    entry.strip.style.setProperty('--ch', ch.color);
    entry.name.textContent = ch.name;
    entry.sub.textContent = stripInstrument(ch);
    entry.db.textContent = fmtDb(ch.gain);
    entry.fader.set(ch.gain);
    entry.m.className = 'ms-btn m' + (ch.muted ? ' on' : '');
    entry.s.className = 'ms-btn s' + (ch.solo ? ' on' : '');
    entry.foot.textContent = ch.muted ? 'muted' : ch.solo ? 'solo' : 'mono';
  }
  if (state.mixerMaster) state.mixerMaster.set(state.masterVol);
}

/* ---------------- script editor ---------------- */
function updateGutter() {
  const lines = el.editor.value.split('\n').length;
  let out = '';
  for (let i = 1; i <= lines; i++) out += i + (i < lines ? '\n' : '');
  el.gutter.textContent = out;
}
function syncGutterScroll() {
  el.gutter.scrollTop = el.editor.scrollTop;
}

/* ---------------- canvas: playlist ---------------- */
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

function playlistLayout(w, h, proj) {
  const left = 78;
  const top = 24;
  const padR = 8;
  const padB = 4;
  const barW = (w - left - padR) / Math.max(1, proj.bars);
  const laneH = (h - top - padB) / Math.max(1, proj.channels.length);
  return { left, top, padR, padB, barW, laneH };
}

function patternHasChannelContent(pat, ch) {
  if (P.isNoteChannel(ch)) return (pat.notes[ch.id] || []).length > 0;
  const steps = pat.steps[ch.id] || [];
  for (let i = 0; i < steps.length; i++) if (steps[i]) return true;
  return false;
}

function truncateName(ctx, text, maxW) {
  if (ctx.measureText(text).width <= maxW) return text;
  let s = text;
  while (s.length > 1 && ctx.measureText(s + '…').width > maxW) s = s.slice(0, -1);
  return s + '…';
}

function drawClipPreview(ctx, pat, ch, x, y, w, h, sans) {
  if (w < 10 || h < 12) return;
  const note = P.isNoteChannel(ch);
  const showLabel = w > 46 && h >= 22;
  if (showLabel) {
    ctx.font = '500 8px ' + sans;
    ctx.fillStyle = 'rgba(255,255,255,0.5)';
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    ctx.fillText(truncateName(ctx, pat.name, Math.min(w - 4, 70)), x + 2, y + 10);
  }
  const py = y + (showLabel ? 13 : 4);
  const ph = h - (showLabel ? 16 : 8);
  if (ph < 3 || w < 4) return;
  if (note) {
    const notes = pat.notes[ch.id] || [];
    if (!notes.length) return;
    let min = Infinity, max = -Infinity;
    for (const n of notes) { if (n.midi < min) min = n.midi; if (n.midi > max) max = n.midi; }
    const totalBeats = pat.bars * P.BEATS_PER_BAR;
    const range = Math.max(1, max - min);
    ctx.fillStyle = rgba(ch.color, 0.62);
    for (const n of notes) {
      const nx = x + (n.beat / totalBeats) * w;
      const nw = Math.max(1.5, (n.dur / totalBeats) * w - 0.5);
      const ny = py + ((max - n.midi) / range) * Math.max(0, ph - 2);
      ctx.fillRect(nx, ny, Math.min(nw, x + w - nx), 2);
    }
  } else {
    const steps = pat.steps[ch.id] || [];
    const count = steps.length || 1;
    const per = w / count;
    ctx.fillStyle = rgba(ch.color, 0.68);
    for (let i = 0; i < steps.length; i++) {
      if (!steps[i]) continue;
      const rx = x + i * per;
      const rw = Math.max(1.2, per * 0.56);
      const rh = Math.max(2, Math.min(ph - 2, i % 4 === 0 ? ph * 0.62 : ph * 0.34));
      ctx.fillRect(rx, y + h - 4 - rh, Math.min(rw, x + w - rx), rh);
    }
  }
}

function drawPlaylist() {
  const canvas = el.playlistCanvas;
  const proj = state.project;
  if (!proj || canvas.clientWidth < 5 || canvas.clientHeight < 5) return;
  const { ctx, w, h } = fitCanvas(canvas);
  const L = playlistLayout(w, h, proj);
  const body = getComputedStyle(document.body);
  const sans = body.getPropertyValue('--sans');
  const mono = body.getPropertyValue('--mono');

  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = '#0a0a0c';
  ctx.fillRect(0, 0, w, h);

  // lanes + labels
  proj.channels.forEach((ch, idx) => {
    const y = L.top + idx * L.laneH;
    ctx.fillStyle = idx % 2 ? '#0b0b0e' : '#0a0a0c';
    ctx.fillRect(L.left, y, w - L.left, L.laneH);
    ctx.fillStyle = '#0f0f12';
    ctx.fillRect(0, y, L.left, L.laneH);
    ctx.fillStyle = 'rgba(255,255,255,0.04)';
    ctx.fillRect(0, Math.round(y + L.laneH) - 1, w, 1);
    ctx.fillStyle = 'rgba(255,255,255,0.07)';
    ctx.fillRect(L.left - 1, y, 1, L.laneH);
    const active = P.activeChannel(proj, ch);
    const cy = y + L.laneH / 2;
    ctx.globalAlpha = active ? 1 : 0.32;
    ctx.fillStyle = ch.color;
    ctx.beginPath();
    ctx.arc(12, cy, 2.8, 0, Math.PI * 2);
    ctx.fill();
    ctx.font = '500 10.5px ' + sans;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillStyle = ch.id === state.selectedChannelId ? '#f1f1f4' : '#9c9ca6';
    ctx.fillText(truncateName(ctx, ch.name, L.left - 28), 21, cy + 0.5);
    ctx.globalAlpha = 1;
    if (ch.id === state.selectedChannelId) {
      ctx.fillStyle = rgba(ch.color, 0.55);
      ctx.fillRect(0, y + 1, 2, L.laneH - 2);
    }
  });
  // empty space right of lanes bg
  if (w > L.left) {
    ctx.fillStyle = 'rgba(0,0,0,0.18)';
    ctx.fillRect(L.left + proj.bars * L.barW, L.top, Math.max(0, w - (L.left + proj.bars * L.barW)), h - L.top);
  }

  // bar & beat grid
  for (let b = 0; b <= proj.bars; b++) {
    const x = Math.round(L.left + b * L.barW);
    ctx.fillStyle = b % 4 === 0 ? 'rgba(255,255,255,0.085)' : 'rgba(255,255,255,0.05)';
    ctx.fillRect(x, L.top, 1, h - L.top - L.padB);
    if (b < proj.bars) {
      for (let k = 1; k < 4; k++) {
        const bx = Math.round(L.left + (b + k / 4) * L.barW);
        ctx.fillStyle = 'rgba(255,255,255,0.02)';
        ctx.fillRect(bx, L.top, 1, h - L.top - L.padB);
      }
    }
  }

  // ruler
  ctx.fillStyle = '#111114';
  ctx.fillRect(0, 0, w, L.top);
  ctx.fillStyle = 'rgba(255,255,255,0.07)';
  ctx.fillRect(0, L.top - 1, w, 1);
  ctx.font = '600 8px ' + sans;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillStyle = '#404049';
  ctx.fillText('BARS', 12, L.top / 2 + 1);
  ctx.font = '500 9px ' + mono;
  for (let b = 0; b < proj.bars; b++) {
    const x = L.left + b * L.barW;
    ctx.fillStyle = 'rgba(255,255,255,0.28)';
    ctx.fillRect(Math.round(x), L.top - 6, 1, 6);
    ctx.fillStyle = '#777782';
    ctx.fillText(String(b + 1), Math.round(x) + 6, L.top / 2 + 1);
  }
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';

  // clips
  for (const pl of proj.arrangement) {
    const pat = proj.patterns.find((p) => p.id === pl.patternId);
    if (!pat) continue;
    const selected = state.selectedPlacementId === pl.id;
    const hovered = state.playlistHover && state.playlistHover.placementId === pl.id;
    proj.channels.forEach((ch, idx) => {
      if (!patternHasChannelContent(pat, ch)) return;
      ctx.globalAlpha = pl.muted ? 0.35 : 1;
      const y = L.top + idx * L.laneH + 3;
      const chH = L.laneH - 6;
      const x = L.left + pl.startBar * L.barW + 2;
      const cw = pat.bars * L.barW - 4;
      if (chH < 4 || cw < 2) return;
      ctx.fillStyle = rgba(ch.color, selected ? 0.25 : hovered ? 0.2 : 0.135);
      roundRect(ctx, x, y, cw, chH, 5);
      ctx.fill();
      ctx.lineWidth = selected ? 1.25 : 1;
      ctx.strokeStyle = rgba(ch.color, selected ? 0.9 : hovered ? 0.7 : 0.4);
      roundRect(ctx, x, y, cw, chH, 5);
      ctx.stroke();
      ctx.fillStyle = rgba(ch.color, selected ? 1 : 0.8);
      ctx.fillRect(x + 1.5, y + 4, 2, Math.max(0, chH - 8));
      drawClipPreview(ctx, pat, ch, x + 7, y, cw - 13, chH, sans);
    });
  }

  ctx.globalAlpha = 1;
  // ghost preview for the active pattern on an empty hovered slot
  const hover = state.playlistHover;
  const curPat = pattern();
  if (!sessionName && hover && hover.lane !== undefined && curPat) {
    const ch = proj.channels[hover.lane];
    const bar = hover.bar;
    const occupied = proj.arrangement.some((pl) => {
      const p = proj.patterns.find((x) => x.id === pl.patternId);
      return p && bar >= pl.startBar && bar < pl.startBar + p.bars;
    });
    if (ch && !occupied && P.canPlacePattern(proj, curPat.id, bar) && patternHasChannelContent(curPat, ch)) {
      const y = L.top + hover.lane * L.laneH + 3;
      const chH = L.laneH - 6;
      const x = L.left + bar * L.barW + 2;
      const cw = curPat.bars * L.barW - 4;
      ctx.save();
      ctx.setLineDash([4, 3]);
      ctx.lineWidth = 1;
      ctx.strokeStyle = rgba(ch.color, 0.4);
      ctx.fillStyle = rgba(ch.color, 0.055);
      roundRect(ctx, x, y, cw, chH, 5);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
  }

  // playhead
  if (state.song) {
    const t = currentTime();
    const beatSec = 60 / proj.tempo;
    let barPos;
    if (state.mode === 'pat' && curPat) {
      const pb = P.patternLengthBeats(curPat);
      barPos = ((((t / beatSec) % pb) + pb) % pb) / P.BEATS_PER_BAR;
    } else {
      barPos = (t / beatSec) / P.BEATS_PER_BAR;
    }
    const px = L.left + barPos * L.barW;
    if (px >= L.left - 0.5 && px <= L.left + proj.bars * L.barW + 0.5) {
      ctx.fillStyle = 'rgba(250,250,252,0.9)';
      ctx.fillRect(px - 0.75, 0, 1.5, h);
      ctx.beginPath();
      ctx.moveTo(px - 4, 0);
      ctx.lineTo(px + 4, 0);
      ctx.lineTo(px, 6);
      ctx.closePath();
      ctx.fill();
    }
  }
}

function playlistHit(x, y) {
  const proj = state.project;
  const r = el.playlistCanvas.getBoundingClientRect();
  const L = playlistLayout(r.width, r.height, proj);
  if (x >= L.left && x <= L.left + proj.bars * L.barW) {
    const barF = (x - L.left) / L.barW;
    if (y < L.top) return { kind: 'ruler', barF };
    if (y >= L.top) {
      const lane = Math.floor((y - L.top) / L.laneH);
      if (lane >= 0 && lane < proj.channels.length) {
        const bar = Math.floor(barF);
        const ch = proj.channels[lane];
        for (const pl of proj.arrangement) {
          const pat = proj.patterns.find((p) => p.id === pl.patternId);
          if (!pat) continue;
          if (bar >= pl.startBar && bar < pl.startBar + pat.bars && patternHasChannelContent(pat, ch)) {
            return { kind: 'clip', placement: pl, pattern: pat, lane, bar, barF };
          }
        }
        return { kind: 'lane', lane, bar, barF, ch };
      }
    }
  }
  return { kind: 'none' };
}

function seekBarF(barF) {
  const proj = state.project;
  if (!proj) return;
  const beatSec = 60 / proj.tempo;
  const barSec = P.BEATS_PER_BAR * beatSec;
  let t = barF * barSec;
  const pat = pattern();
  if (state.mode === 'pat' && pat) t = t % (pat.bars * barSec);
  seek(t);
}

/* ---------------- canvas: piano roll ---------------- */
function pianoRangeFor(proj, pat, ch) {
  if (state.pianoPitchLock) return state.pianoPitchLock;
  const notes = pat.notes[ch.id] || [];
  let lo = Infinity, hi = -Infinity;
  for (const n of notes) {
    if (n.midi < lo) lo = n.midi;
    if (n.midi > hi) hi = n.midi;
  }
  if (!Number.isFinite(lo)) {
    const base = ch.defaultMidi ?? 60;
    return { lo: base - 12, hi: base + 12 };
  }
  const span = Math.max(24, Math.ceil((hi - lo) + 5));
  const low = Math.floor((lo + hi) / 2 - span / 2);
  return { lo: low, hi: low + span };
}

function pianoMetrics(w, h) {
  const proj = state.project;
  const pat = pattern();
  const ch = channel();
  if (!proj || !pat || !ch || !P.isNoteChannel(ch)) return null;
  const keysW = 48;
  const rulerH = 20;
  const gridX = keysW;
  const gridY = rulerH;
  const gridW = Math.max(10, w - keysW - 2);
  const gridH = Math.max(10, h - rulerH - 3);
  const range = pianoRangeFor(proj, pat, ch);
  const rows = range.hi - range.lo + 1;
  const rowH = gridH / rows;
  const totalBeats = P.patternLengthBeats(pat);
  const totalSteps = totalBeats * P.STEPS_PER_BEAT;
  const stepW = gridW / totalSteps;
  const beatW = gridW / totalBeats;
  return { keysW, rulerH, gridX, gridY, gridW, gridH, range, rows, rowH, totalBeats, totalSteps, stepW, beatW, proj, pat, ch };
}

function drawPiano() {
  if (!el.pianoView.classList.contains('active')) return;
  const canvas = el.pianoCanvas;
  if (canvas.clientWidth < 5 || canvas.clientHeight < 5) return;
  const { ctx, w, h } = fitCanvas(canvas);
  const body = getComputedStyle(document.body);
  const sans = body.getPropertyValue('--sans');
  const mono = body.getPropertyValue('--mono');
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = '#0a0a0c';
  ctx.fillRect(0, 0, w, h);
  if (!state.pianoPitchLock) {
    const proj = state.project;
    const pat = pattern();
    const chSel = channel();
    if (proj && pat && chSel && P.isNoteChannel(chSel)) {
      state.pianoPitchLock = pianoRangeFor(proj, pat, chSel);
    }
  }
  const m = pianoMetrics(w, h);
  if (!m) {
    const ch = channel();
    ctx.fillStyle = '#5d5d67';
    ctx.font = '500 11px ' + sans;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(ch ? `${ch.name} is a step channel — pick FM Synth or Pluck to edit notes` : 'Select a channel to edit notes', w / 2, h / 2);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    return;
  }
  const { gridX, gridY, gridW, gridH, range, rowH, totalBeats, totalSteps, stepW, beatW, ch, pat } = m;

  // pitch rows
  for (let r = 0; r < m.rows; r++) {
    const midi = range.hi - r;
    const pc = ((midi % 12) + 12) % 12;
    const black = pc === 1 || pc === 3 || pc === 6 || pc === 8 || pc === 10;
    const y = gridY + r * rowH;
    ctx.fillStyle = black ? '#09090b' : '#0d0d10';
    ctx.fillRect(gridX, y, gridW, rowH + 0.25);
    if (rowH > 7) {
      ctx.fillStyle = 'rgba(255,255,255,0.028)';
      ctx.fillRect(gridX, Math.round(y + rowH) - 1, gridW, 1);
    }
  }

  // vertical grid (16th / beat / bar)
  for (let s = 0; s <= totalSteps; s++) {
    const x = Math.round(gridX + s * stepW);
    if (s % 16 === 0) {
      ctx.fillStyle = 'rgba(255,255,255,0.12)';
      ctx.fillRect(x, gridY, 1, gridH);
    } else if (s % 4 === 0) {
      ctx.fillStyle = 'rgba(255,255,255,0.055)';
      ctx.fillRect(x, gridY, 1, gridH);
    } else if (stepW > 5.5) {
      ctx.fillStyle = 'rgba(255,255,255,0.017)';
      ctx.fillRect(x, gridY, 1, gridH);
    }
  }
  // horizontal boundary bar lines every octave maybe subtle
  for (let r = 0; r < m.rows; r++) {
    const midi = range.hi - r;
    if (((midi % 12) + 12) % 12 === 0) {
      ctx.fillStyle = 'rgba(255,255,255,0.05)';
      ctx.fillRect(gridX, Math.round(gridY + r * rowH), gridW, 1);
    }
  }

  // ruler
  ctx.fillStyle = '#111114';
  ctx.fillRect(0, 0, w, gridY);
  ctx.fillStyle = 'rgba(255,255,255,0.07)';
  ctx.fillRect(0, gridY - 1, w, 1);
  ctx.font = '500 9px ' + mono;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  for (let b = 0; b < pat.bars; b++) {
    const x = gridX + b * 4 * beatW;
    ctx.fillStyle = 'rgba(255,255,255,0.28)';
    ctx.fillRect(Math.round(x), gridY - 6, 1, 6);
    ctx.fillStyle = '#777782';
    ctx.fillText(String(b + 1), Math.round(x) + 6, gridY / 2 + 1);
  }
  ctx.fillStyle = '#3f3f47';
  ctx.font = '600 8px ' + sans;
  ctx.fillText('NOTES', 8, gridY / 2 + 1);

  // keyboard column
  ctx.fillStyle = '#0f0f12';
  ctx.fillRect(0, gridY, gridX, gridH);
  for (let r = 0; r < m.rows; r++) {
    const midi = range.hi - r;
    const pc = ((midi % 12) + 12) % 12;
    const black = pc === 1 || pc === 3 || pc === 6 || pc === 8 || pc === 10;
    const y = gridY + r * rowH;
    ctx.fillStyle = black ? '#0a0a0c' : '#17171c';
    ctx.fillRect(0, y, gridX - 1, rowH + 0.25);
    if (black) {
      ctx.fillStyle = '#0d0d10';
      ctx.fillRect(gridX - 15, y + 0.5, 14, Math.max(1, rowH - 0.5));
    }
    if (rowH > 8) {
      ctx.fillStyle = 'rgba(255,255,255,0.035)';
      ctx.fillRect(0, Math.round(y + rowH) - 1, gridX - 1, 1);
    }
    if (pc === 0) {
      ctx.font = '500 8.5px ' + mono;
      ctx.fillStyle = '#777782';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(P.midiToNote(midi), 6, y + rowH / 2 + 0.5);
    }
  }
  ctx.fillStyle = 'rgba(255,255,255,0.07)';
  ctx.fillRect(gridX - 1, gridY, 1, gridH);

  // notes
  const notes = pat.notes[ch.id] || [];
  for (const n of notes) {
    const nx = gridX + (n.beat / totalBeats) * gridW;
    const nw = Math.max(3, (n.dur / totalBeats) * gridW - 1);
    const ny = gridY + (range.hi - n.midi) * rowH + 0.75;
    const nh = Math.max(3, rowH - 1.5);
    const selected = n.id === state.selectedNoteId;
    ctx.fillStyle = rgba(ch.color, selected ? 0.95 : 0.82);
    roundRect(ctx, nx, ny, nw, nh, Math.min(3, nh / 3));
    ctx.fill();
    if (selected) {
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = 'rgba(255,255,255,0.95)';
      roundRect(ctx, nx + 0.5, ny + 0.5, Math.max(1, nw - 1), Math.max(1, nh - 1), Math.min(3, nh / 3));
      ctx.stroke();
    }
    if (nw > 28 && nh >= 8) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(nx + 2, ny, nw - 4, nh);
      ctx.clip();
      ctx.font = '600 8.5px ' + sans;
      ctx.fillStyle = 'rgba(12,12,14,0.78)';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(P.midiToNote(n.midi), nx + 4, ny + nh / 2 + 0.5);
      ctx.restore();
    }
    if (selected && nw > 10 && nh > 4) {
      ctx.fillStyle = 'rgba(255,255,255,0.65)';
      ctx.fillRect(nx + nw - 3, ny + 2, 1.5, nh - 4);
    }
  }

  // playhead
  if (state.playing) {
    const localBeat = currentPatternBeat();
    if (localBeat !== null) {
      const px = gridX + (localBeat / totalBeats) * gridW;
      ctx.fillStyle = 'rgba(250,250,252,0.9)';
      ctx.fillRect(px - 0.75, gridY, 1.5, gridH);
    }
  }
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
}

function pianoEventPos(e) {
  const r = el.pianoCanvas.getBoundingClientRect();
  return { x: e.clientX - r.left, y: e.clientY - r.top, w: r.width, h: r.height };
}

function pianoBeatAt(m, x) {
  return clamp(((x - m.gridX) / m.gridW) * m.totalBeats, 0, m.totalBeats);
}
function pianoMidiAt(m, y) {
  const row = clamp(Math.floor((y - m.gridY) / m.rowH), 0, m.rows - 1);
  return m.range.hi - row;
}

function findNoteAt(m, x, y) {
  const notes = m.pat.notes[m.ch.id] || [];
  for (let i = notes.length - 1; i >= 0; i--) {
    const n = notes[i];
    const nx = m.gridX + (n.beat / m.totalBeats) * m.gridW;
    const nw = Math.max(3, (n.dur / m.totalBeats) * m.gridW - 1);
    const ny = m.gridY + (m.range.hi - n.midi) * m.rowH;
    const nh = Math.max(3, m.rowH - 1.5);
    if (x >= nx - 2 && x <= nx + nw + 3 && y >= ny - 1 && y <= ny + nh + 2) {
      return { note: n, nearRight: nw > 10 && x >= nx + nw - 5 };
    }
  }
  return null;
}

function refreshAllUI() {
  const proj = state.project;
  if (!proj) return;
  P.ensureProjectData(proj);
  if (!proj.patterns.length) P.addPattern(proj, 2);
  if (!proj.patterns.some((p) => p.id === state.selectedPatternId)) state.selectedPatternId = proj.patterns[0].id;
  if (!proj.channels.some((c) => c.id === state.selectedChannelId)) state.selectedChannelId = proj.channels[0]?.id || null;
  state.selectedNoteId = null;
  state.selectedPlacementId = null;
  updateModeUI();
  refreshPatternSelect();
  renderRack();
  renderInspector();
  renderMixer();
  updateStats();
  drawAll();
}

function drawAll() {
  drawPlaylist();
  drawPiano();
  updateRackPlayhead();
}

/* ---------------- playlist interactions ---------------- */
function playlistPointer(e) {
  const r = el.playlistCanvas.getBoundingClientRect();
  return { x: e.clientX - r.left, y: e.clientY - r.top, w: r.width, h: r.height };
}

function playlistHoverFor(x, y) {
  const proj = state.project;
  if (!proj) return null;
  const hit = playlistHit(x, y);
  if (hit.kind === 'clip') {
    return { hoverKey: 'clip:' + hit.placement.id, placementId: hit.placement.id, lane: hit.lane, bar: hit.bar };
  }
  if (hit.kind === 'lane') {
    return { hoverKey: `lane:${hit.lane}:${hit.bar}`, placementId: null, lane: hit.lane, bar: hit.bar };
  }
  return { hoverKey: 'none', placementId: null };
}

function selectPlacementAt(hit) {
  const proj = state.project;
  if (!proj) return;
  if (hit.pattern && state.selectedPatternId !== hit.pattern.id) selectPattern(hit.pattern.id);
  const ch = proj.channels[hit.lane];
  if (ch && state.selectedChannelId !== ch.id) selectChannel(ch.id);
  state.selectedPlacementId = hit.placement.id;
  drawPlaylist();
}

function onPlaylistDown(e) {
  if (e.button !== 0 || !state.project) return;
  e.preventDefault();
  const proj = state.project;
  const pos = playlistPointer(e);
  const hit = playlistHit(pos.x, pos.y);
  try { el.playlistCanvas.setPointerCapture(e.pointerId); } catch {}

  if (hit.kind === 'ruler') {
    state.playlistDrag = { type: 'scrub', pointerId: e.pointerId };
    seekBarF(clamp(hit.barF, 0, proj.bars));
    return;
  }
  if (hit.kind === 'clip') {
    selectPlacementAt(hit);
    if (sessionName && !revision?.ir) return;
    const L = playlistLayout(pos.w, pos.h, proj);
    state.playlistDrag = {
      type: 'clip', pointerId: e.pointerId,
      placementId: hit.placement.id, startX: pos.x, startBar: hit.placement.startBar,
      patBars: hit.pattern.bars, barW: L.barW,
    };
    return;
  }
  if (hit.kind === 'lane') {
    if (sessionName) return;
    const cur = pattern();
    const placed = cur ? P.placePattern(proj, cur.id, hit.bar) : null;
    if (placed) {
      const ch = proj.channels[hit.lane];
      if (ch && state.selectedChannelId !== ch.id) selectChannel(ch.id);
      state.selectedPlacementId = placed.id;
      scheduleRebuild();
      drawPlaylist();
      return;
    }
    for (const pl of proj.arrangement) {
      const p = proj.patterns.find((x) => x.id === pl.patternId);
      if (!p) continue;
      if (hit.bar >= pl.startBar && hit.bar < pl.startBar + p.bars) {
        selectPlacementAt({ placement: pl, pattern: p, lane: hit.lane });
        return;
      }
    }
    toast(`No room for ${cur ? cur.name : 'pattern'} at bar ${hit.bar + 1}`);
  }
}

function onPlaylistMove(e) {
  const proj = state.project;
  if (!proj) return;
  const pos = playlistPointer(e);
  const drag = state.playlistDrag;
  if (drag) {
    if (drag.type === 'scrub') {
      const L = playlistLayout(pos.w, pos.h, proj);
      const barF = clamp((pos.x - L.left) / L.barW, 0, proj.bars);
      seekBarF(barF);
      return;
    }
    if (drag.type === 'clip') {
      const pl = proj.arrangement.find((x) => x.id === drag.placementId);
      if (!pl) return;
      const L = playlistLayout(pos.w, pos.h, proj);
      const barW = L.barW || drag.barW;
      const delta = Math.round((pos.x - drag.startX) / barW);
      const target = clamp(drag.startBar + delta, 0, Math.max(0, proj.bars - drag.patBars));
      if (sessionName && revision?.ir && target !== pl.startBar) {
        Live.moveClip(proj, revision.ir, pl, target);
        scheduleRebuild();
        drawPlaylist();
        return;
      }
      if (target !== pl.startBar && P.movePlacement(proj, pl.id, target)) {
        scheduleRebuild();
        drawPlaylist();
      }
      return;
    }
  }
  const hover = playlistHoverFor(pos.x, pos.y);
  if (!hover) return;
  const prevKey = state.playlistHover ? state.playlistHover.hoverKey : null;
  if (hover.hoverKey !== prevKey) {
    state.playlistHover = hover;
    el.playlistCanvas.style.cursor = hover.placementId ? 'grab' : (hover.lane !== undefined ? 'pointer' : 'default');
    drawPlaylist();
  }
}

function onPlaylistUp(e) {
  const drag = state.playlistDrag;
  if (!drag) return;
  state.playlistDrag = null;
  try { el.playlistCanvas.releasePointerCapture(e.pointerId); } catch {}
  if (drag.type === 'clip') scheduleRebuild();
  drawPlaylist();
}

function removePlacementById(id) {
  const proj = state.project;
  if (!proj) return;
  const pl = proj.arrangement.find((x) => x.id === id);
  if (!pl) return;
  const pat = proj.patterns.find((p) => p.id === pl.patternId);
  if (!P.removePlacement(proj, id)) return;
  if (state.selectedPlacementId === id) state.selectedPlacementId = null;
  scheduleRebuild();
  drawPlaylist();
  toast(`Removed ${pat ? pat.name : 'clip'} from bar ${pl.startBar + 1}`);
}

function onPlaylistContext(e) {
  e.preventDefault();
  if (sessionName || state.playlistDrag || !state.project) return;
  const pos = playlistPointer(e);
  const hit = playlistHit(pos.x, pos.y);
  if (hit.kind === 'clip') removePlacementById(hit.placement.id);
}

/* ---------------- piano roll interactions ---------------- */
function onPianoDown(e) {
  if (sessionName && !revision?.ir) return;
  if (e.button !== 0 || state.view !== 'piano') return;
  const proj = state.project;
  const ch = channel();
  const pat = pattern();
  if (!proj || !ch || !pat || !P.isNoteChannel(ch)) return;
  const pos = pianoEventPos(e);
  const m = pianoMetrics(pos.w, pos.h);
  if (!m) return;
  const inGrid = pos.x >= m.gridX && pos.x <= m.gridX + m.gridW && pos.y >= m.gridY && pos.y <= m.gridY + m.gridH;
  e.preventDefault();
  if (!inGrid) return;

  const hit = findNoteAt(m, pos.x, pos.y);
  try { el.pianoCanvas.setPointerCapture(e.pointerId); } catch {}
  if (hit) {
    state.selectedNoteId = hit.note.id;
    state.pianoPitchLock = m.range;
    if (hit.nearRight) {
      state.pianoDrag = { type: 'resize', pointerId: e.pointerId, noteId: hit.note.id };
    } else {
      state.pianoDrag = {
        type: 'move', pointerId: e.pointerId, noteId: hit.note.id,
        offsetBeat: pianoBeatAt(m, pos.x) - hit.note.beat,
        offsetMidi: pianoMidiAt(m, pos.y) - hit.note.midi,
      };
    }
    drawPiano();
    return;
  }

  const total = m.totalBeats;
  const beat = clamp(Math.round(pianoBeatAt(m, pos.x) / 0.25) * 0.25, 0, Math.max(0, total - 0.25));
  const midi = pianoMidiAt(m, pos.y);
  const dur = clamp(0.5, 0.25, total - beat);
  const note = { id: P.nextId('nt'), beat, dur, midi, vel: 0.85 };
  const notes = pat.notes[ch.id] || (pat.notes[ch.id] = []);
  notes.push(note);
  notes.sort((a, b) => a.beat - b.beat);
  state.selectedNoteId = note.id;
  scheduleRebuild();
  drawPiano();
}

function onPianoMove(e) {
  if (state.view !== 'piano') return;
  const drag = state.pianoDrag;
  const pos = pianoEventPos(e);
  if (!drag) {
    const ch = channel();
    const pat = pattern();
    if (!ch || !pat || !P.isNoteChannel(ch)) { el.pianoCanvas.style.cursor = 'default'; return; }
    const m = pianoMetrics(pos.w, pos.h);
    if (!m) return;
    const hit = findNoteAt(m, pos.x, pos.y);
    el.pianoCanvas.style.cursor = hit ? (hit.nearRight ? 'ew-resize' : 'grab') : 'crosshair';
    return;
  }
  const ch = channel();
  const pat = pattern();
  if (!ch || !pat) return;
  const m = pianoMetrics(pos.w, pos.h);
  if (!m) return;
  const notes = pat.notes[ch.id] || [];
  const note = notes.find((n) => n.id === drag.noteId);
  if (!note) return;
  const total = m.totalBeats;

  if (drag.type === 'resize') {
    let endBeat = pianoBeatAt(m, pos.x);
    endBeat = Math.round(endBeat / 0.25) * 0.25;
    const newDur = clamp(endBeat - note.beat, 0.25, total - note.beat);
    if (Math.abs(newDur - note.dur) > 1e-6) {
      note.dur = newDur;
      scheduleRebuild();
      drawPiano();
    }
    return;
  }

  let newBeat = pianoBeatAt(m, pos.x) - drag.offsetBeat;
  newBeat = Math.round(newBeat / 0.25) * 0.25;
  newBeat = clamp(newBeat, 0, Math.max(0, total - note.dur));
  const newMidi = clamp(Math.round(pianoMidiAt(m, pos.y) - drag.offsetMidi), m.range.lo, m.range.hi);
  if (newBeat !== note.beat || newMidi !== note.midi) {
    note.beat = newBeat;
    note.midi = newMidi;
    notes.sort((a, b) => a.beat - b.beat);
    scheduleRebuild();
    drawPiano();
  }
}

function onPianoUp(e) {
  if (!state.pianoDrag) return;
  state.pianoDrag = null;
  try { el.pianoCanvas.releasePointerCapture(e.pointerId); } catch {}
  scheduleRebuild();
  drawPiano();
}

function onPianoContext(e) {
  if (state.view !== 'piano') return;
  e.preventDefault();
  if (sessionName && !revision?.ir) return;
  const ch = channel();
  const pat = pattern();
  if (!ch || !pat || !P.isNoteChannel(ch)) return;
  const pos = pianoEventPos(e);
  const m = pianoMetrics(pos.w, pos.h);
  if (!m) return;
  const hit = findNoteAt(m, pos.x, pos.y);
  if (!hit) return;
  pat.notes[ch.id] = (pat.notes[ch.id] || []).filter((n) => n.id !== hit.note.id);
  if (state.selectedNoteId === hit.note.id) state.selectedNoteId = null;
  scheduleRebuild();
  drawPiano();
}

function deleteSelectedNote() {
  if (sessionName && !revision?.ir) return;
  const proj = state.project;
  const pat = pattern();
  const ch = channel();
  if (!proj || !pat || !ch || !state.selectedNoteId) return;
  const notes = pat.notes[ch.id] || [];
  const next = notes.filter((n) => n.id !== state.selectedNoteId);
  if (next.length === notes.length) return;
  pat.notes[ch.id] = next;
  state.selectedNoteId = null;
  scheduleRebuild();
  drawPiano();
}

/* ---------------- pattern / project edit actions ---------------- */
function selectPattern(id) {
  const proj = state.project;
  if (!proj || !proj.patterns.some((p) => p.id === id)) return;
  if (state.selectedPatternId === id) return;
  state.rackStart = 0;
  state.selectedPatternId = id;
  if (revision?.ir) {
    const active = proj.channels.find(ch => patternHasChannelContent(pattern(), ch));
    if (active) state.selectedChannelId = active.id;
    syncMixer();
  }
  state.selectedNoteId = null;
  state.selectedPlacementId = null;
  state.pianoPitchLock = null;
  state.lastRackStep = null;
  refreshPatternSelect();
  renderRack();
  renderInspector();
  updateStats();
  rebuildPlayback();
}

function createNewPattern() {
  const proj = state.project;
  if (!proj) return;
  const pat = P.addPattern(proj, 2);
  selectPattern(pat.id);
  toast(`Created ${pat.name}`);
}

function duplicateCurrentPattern() {
  const proj = state.project;
  const cur = pattern();
  if (!proj || !cur) return;
  const copy = P.duplicatePattern(proj, cur);
  selectPattern(copy.id);
  toast(`Duplicated ${cur.name}`);
}

function changePatternBars(bars) {
  const proj = state.project;
  const pat = pattern();
  if (!proj || !pat) return;
  bars = Math.max(1, Math.min(8, Math.round(bars)));
  if (bars === pat.bars) return;
  const clips = proj.arrangement;
  for (let i = 0; i < clips.length; i++) {
    if (clips[i].patternId !== pat.id) continue;
    if (clips[i].startBar + bars > (clips[i + 1]?.startBar ?? proj.bars)) {
      toast('Make space in the playlist before extending this pattern', true);
      return;
    }
  }
  P.resizePattern(proj, pat, bars);
  state.selectedNoteId = null;
  state.pianoPitchLock = null;
  state.selectedPlacementId = null;
  refreshPatternSelect();
  renderRack();
  updateStats();
  rebuildPlayback();
}

function setProjectBars(next) {
  const proj = state.project;
  if (!proj) return;
  next = Math.max(1, Math.round(next));
  if (next === proj.bars) return;
  if (proj.arrangement.some(pl => pl.startBar + P.placementBars(proj, pl) > next)) {
    toast('Move or shorten the last clip before removing this bar', true);
    return;
  }
  delete proj.lengthBeats;
  proj.bars = next;
  updateStats();
  rebuildPlayback();
  drawPlaylist();
}

function toggleLoop() {
  if (state.playing) {
    state.offset = currentTime();
    state.startedAt = state.audioCtx.currentTime;
  }
  state.loop = !state.loop;
  el.loopBtn.classList.toggle('active', state.loop);
  el.loopBtn.setAttribute('aria-pressed', String(state.loop));
  if (state.sourceNode) {
    try { state.sourceNode.loop = state.loop; } catch {}
  }
  updateTimeDisplay(currentTime());
  drawAll();
}

function syncChannelNameUI(ch) {
  if (state.selectedChannelId === ch.id) el.inspName.textContent = ch.name;
  const row = el.rackRows.querySelector(`.rack-row[data-ch="${ch.id}"]`);
  if (row) {
    const nb = row.querySelector('.rack-name');
    if (nb) nb.textContent = ch.name;
  }
  const entry = state.mixerFaders.get(ch.id);
  if (entry) entry.name.textContent = ch.name;
  drawPlaylist();
}

function changeChannelName(value) {
  const ch = channel();
  if (!ch) return;
  ch.name = String(value).trim() || 'Channel';
  syncChannelNameUI(ch);
  scheduleRebuild();
}

function changeInstrument(value) {
  const ch = channel();
  if (!ch) return;
  const timbre = Number(value);
  if (!P.INSTRUMENTS.some((i) => i.value === timbre)) return;
  if (ch.timbre === timbre) return;
  ch.timbre = timbre;
  state.pianoPitchLock = null;
  state.selectedNoteId = null;
  renderRack();
  renderInspector();
  syncMixer();
  scheduleRebuild();
  drawAll();
}

function setTempo(value) {
  const proj = state.project;
  if (!proj) return;
  const n = Number(value);
  const v = clamp(Number.isFinite(n) && n > 0 ? n : proj.tempo, 40, 240);
  proj.tempo = v;
  el.tempoInput.value = String(v);
  rebuildPlayback();
}

function setProjectTitle(value) {
  const proj = state.project;
  if (!proj) return;
  const title = String(value).trim() || 'Untitled';
  proj.title = title;
  if (state.song) state.song.title = title;
  el.songTitle.textContent = title;
  document.title = `${title} · hemiola`;
}

function removeSelectedChannel() {
  if (sessionName) return;
  const proj = state.project;
  const ch = channel();
  if (!proj || !ch) return;
  if (!P.removeChannel(proj, ch.id)) {
    toast('Keep at least one channel', true);
    return;
  }
  state.selectedChannelId = proj.channels[0]?.id || null;
  state.selectedNoteId = null;
  state.selectedPlacementId = null;
  state.pianoPitchLock = null;
  refreshAllUI();
  rebuildPlayback();
  toast(`Removed ${ch.name}`);
}

/* ---------------- shared native session ---------------- */
const sessionName = new URLSearchParams(location.search).get('session');
let revision = null, pendingOps = [], writing = false, reading = false, conflict = false;
const dirty = () => revision && (pendingOps.length || el.editor.value !== revision.source);
function sessionStatus(message, warn = false) {
  $('sessionStatus').textContent = message;
  $('sessionStatus').classList.toggle('warn', warn);
}
function draftChanged() {
  if (!sessionName || !revision) return;
  if (conflict) sessionStatus('Agent updated this session. Save .js before reloading.', true);
  else if (dirty()) sessionStatus('Draft · Apply to update audio and the agent session', true);
  else sessionStatus('In sync · ' + (revision.ir ? 'ProjectIR' : 'v1 · edit in Script'));
  $('applySession').disabled = writing || conflict || !dirty();
  $('saveSession').disabled = writing || !!dirty();
  $('restoreSession').disabled = writing || !!dirty() || !$('history').value;
}
function updateHistory(data) {
  const select = $('history');
  const previous = select.value;
  select.replaceChildren(...data.snapshots.map(s => new Option(s.label || s.id, s.id)));
  if (!data.snapshots.length) select.add(new Option('No snapshots', ''));
  if (data.snapshots.some(s => s.id === previous)) select.value = previous;
  $('restoreSession').disabled = writing || !!dirty() || !select.value;
}
function installRevision(data) {
  const projection = Live.projectView(data);
  const selected = channel()?.name, current = pattern()?.name;
  const old = revision;
  revision = data;
  state.session = data;
  conflict = false;
  pendingOps = [];
  document.body.classList.toggle('legacy', !data.ir);
  el.editor.value = data.source;
  el.editor.readOnly = false;
  updateGutter();
  el.scriptName.textContent = `${sessionName} · ${data.ir ? 'v2' : 'v1'}`;
  $('revision').textContent = `rev ${data.rev}`;
  $('sessionDetails').textContent = data.ir ? JSON.stringify({
    mixer: data.ir.mixer, automation: data.ir.automation, playlist: data.ir.playlist,
    ...(data.capabilities?.ignored?.length ? { ignored: data.capabilities.ignored } : {}),
  }, null, 2) : 'Legacy session · compiled events are shown as a read-only grid.';
  document.querySelector('.panel-actions .hint').textContent = data.ir ? 'select a clip · drag to move its repeats' : 'select a clip · click ruler to seek';
  document.querySelector('#rackView .view-foot').textContent = data.ir ? 'Edit steps and levels · Apply writes daw.edit operations to the shared script' : 'Read-only preview · edit the shared source in Script';
  document.querySelector('#pianoView .view-foot').textContent = data.ir ? 'Add, drag, resize or right-click to delete · Apply to share' : 'Read-only preview · edit the shared source in Script';
  setSong(data.song, { projection, compileMs: data.compileMs });
  if (old) {
    const pat = projection.patterns.find(p => p.name === current);
    const ch = projection.channels.find(c => c.name === selected);
    if (pat) selectPattern(pat.id);
    if (ch) selectChannel(ch.id);
  }
  setScriptStatus(`ok · rev ${data.rev} · ${data.song.events.length} events`);
  updateHistory(data);
  draftChanged();
}
async function readSession(force = false) {
  if (writing || (reading && !force)) return;
  if (force) document.querySelector('.workspace').inert = true;
  const base = revision;
  reading = true;
  try {
    const data = await Live.request(sessionName, force ? null : base, 'read');
    if (writing || base !== revision) return;
    if (!data.song) { updateHistory(data); if (!dirty()) draftChanged(); return; }
    flushEdits();
    if (!force && dirty()) { conflict = true; draftChanged(); return; }
    installRevision(data);
  } catch (e) { sessionStatus(e.message, true); }
  finally { reading = false; if (force) document.querySelector('.workspace').inert = false; }
}
function draftSource() {
  return el.editor.value + (pendingOps.length ? '\n// Studio edits\ndaw.edit(' + JSON.stringify(pendingOps) + ');\n' : '');
}
async function writeSession(action) {
  if (writing || !revision) return false;
  flushEdits();
  if (conflict || (action !== 'apply' && dirty())) return false;
  const extra = {};
  if (action === 'apply') {
    extra.source = draftSource();
  } else if (action === 'save') {
    extra.label = `Studio r${revision.rev} · ${revision.snapshots.length + 1}`;
  } else {
    extra.id = $('history').value;
    if (!extra.id || !confirm('Restore the selected snapshot for everyone in this session?')) return false;
  }
  writing = true;
  document.querySelector('.workspace').inert = true;
  sessionStatus('Updating session…');
  try {
    const data = await Live.request(sessionName, revision, action, extra);
    if (action === 'save') { updateHistory(data); revision.snapshots = data.snapshots; }
    else installRevision(data);
    return true;
  } catch (e) {
    setScriptStatus('error: ' + e.message, true);
    sessionStatus(e.message, true);
    return false;
  } finally {
    writing = false;
    document.querySelector('.workspace').inert = false;
    $('applySession').disabled = conflict || !dirty();
    $('saveSession').disabled = !!dirty();
    $('restoreSession').disabled = !!dirty() || !$('history').value;
    if (action === 'save' && $('sessionStatus').textContent === 'Updating session…') draftChanged();
  }
}
async function connectSession() {
  document.body.classList.add('shared');
  $('sessionPanel').hidden = false;
  $('sessionName').textContent = sessionName;
  $('sessionLink').textContent = 'Local studio';
  $('sessionLink').href = '/';
  el.tempoInput.disabled = el.projectTitleInput.disabled = true;
  el.editor.readOnly = true;
  el.runBtn.textContent = 'Apply to session';
  $('downloadDraft').onclick = () => {
    if (!revision) return;
    flushEdits();
    const link = document.createElement('a');
    link.download = `${slug(sessionName)}-r${revision.rev}.js`;
    link.href = URL.createObjectURL(new Blob([draftSource()], { type: 'text/plain' }));
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1500);
  };
  $('applySession').onclick = () => writeSession('apply');
  $('saveSession').onclick = () => writeSession('save');
  $('restoreSession').onclick = () => writeSession('restore');
  $('reloadSession').onclick = () => {
    if (!dirty() || confirm('Discard your draft and load the current session?')) readSession(true);
  };
  el.editor.addEventListener('input', draftChanged);
  window.addEventListener('beforeunload', e => { if (dirty()) { e.preventDefault(); e.returnValue = ''; } });
  await readSession();
  setInterval(() => { if (!document.hidden) readSession(); }, 1500);
}

/* ---------------- script ---------------- */
function setScriptStatus(text, isErr) {
  el.scriptStatus.textContent = text;
  el.scriptStatus.className = 'script-status' + (isErr ? ' err' : '');
}

async function runScript() {
  if (sessionName) return writeSession('apply');
  const runtime = window.StrudelSongRuntime;
  if (!runtime || typeof runtime.run !== 'function') {
    setScriptStatus('error: runtime offline', true);
    return false;
  }
  const source = el.editor.value;
  setScriptStatus('compiling…', false);
  el.runBtn.classList.add('busy');
  try {
    const t0 = performance.now();
    const song = await runtime.run(source);
    const compileMs = performance.now() - t0;
    setSong(song, { compileMs });
    const count = state.song && state.song.events ? state.song.events.length : 0;
    setScriptStatus(`ok · ${count} events · ${compileMs.toFixed(0)} ms`, false);
    return true;
  } catch (e) {
    const msg = String(e && e.message ? e.message : e);
    setScriptStatus('error: ' + msg.split('\n')[0].slice(0, 100), true);
    toast('Script error: ' + msg.split('\n')[0].slice(0, 120), true);
    return false;
  } finally {
    el.runBtn.classList.remove('busy');
  }
}

/* ---------------- song import ---------------- */
function setSong(rawSong, meta = {}) {
  if (sessionName && !meta.projection) throw Error('Use the session editor to apply source');
  const song = P.normalizeSong(rawSong);
  const proj = meta.projection || P.songToProject(song, { patternName: meta.patternName });
  stop();
  cancelAnimationFrame(state.rebScheduled);
  state.rebScheduled = 0;
  state.compileMs = meta.compileMs ?? null;
  state.rackStart = 0;
  state.project = proj;
  state.selectedChannelId = proj.channels[0]?.id || null;
  state.selectedPatternId = proj.arrangement[0]?.patternId ?? proj.patterns[0]?.id ?? null;
  if (revision?.ir && pattern()) {
    const active = proj.channels.find(ch => patternHasChannelContent(pattern(), ch));
    if (active) state.selectedChannelId = active.id;
  }
  state.selectedNoteId = null;
  state.selectedPlacementId = null;
  state.pianoPitchLock = null;
  state.pianoDrag = null;
  state.playlistDrag = null;
  state.playlistHover = null;
  state.lastRackStep = null;
  state.rackPaint = null;
  refreshAllUI();
  rebuildPlayback({ renderAudio: true });
  updateChips();
}

/* ---------------- loading / boot ---------------- */
async function loadDemoSource() {
  try {
    const res = await fetch('/runtime/examples/demo-song.js');
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const text = await res.text();
    if (text.trim()) return text;
  } catch {}
  return '';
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

/* ---------------- events ---------------- */
function isTypingTarget(t) {
  if (!t) return false;
  const tag = t.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || t.isContentEditable;
}

function onGlobalKey(e) {
  if (e.defaultPrevented) return;
  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
    e.preventDefault();
    runScript();
    return;
  }
  const t = e.target;
  if (e.ctrlKey || e.metaKey || e.altKey || isTypingTarget(t)) return;
  const tag = t && t.tagName;
  if (e.key === ' ' || e.code === 'Space') {
    if (tag === 'BUTTON' || tag === 'A') return;
    e.preventDefault();
    togglePlay();
    return;
  }
  if (e.key === 'Home') {
    e.preventDefault();
    stop();
    return;
  }
  if (e.key === 'm' || e.key === 'M') {
    if (tag === 'BUTTON') return;
    const ch = channel();
    if (ch) { e.preventDefault(); toggleMute(ch); }
    return;
  }
  if (e.key === 's' || e.key === 'S') {
    if (tag === 'BUTTON') return;
    const ch = channel();
    if (ch) { e.preventDefault(); toggleSolo(ch); }
    return;
  }
  if (e.key === 'Delete' || e.key === 'Backspace') {
    if (tag === 'BUTTON') return;
    if (state.selectedNoteId && state.view === 'piano') {
      e.preventDefault();
      deleteSelectedNote();
    }
    return;
  }
  if (e.key === 'Escape') {
    state.pianoDrag = null;
    state.playlistDrag = null;
    drawAll();
  }
}

function bindEvents() {
  el.playBtn.addEventListener('click', togglePlay);
  el.stopBtn.addEventListener('click', stop);
  el.loopBtn.addEventListener('click', toggleLoop);
  el.exportBtn.addEventListener('click', exportWav);
  el.scriptJumpBtn.addEventListener('click', () => { setView('script'); el.editor.focus(); });

  document.querySelectorAll('.mode-btn').forEach((b) => {
    b.addEventListener('click', () => setMode(b.dataset.mode));
  });
  document.querySelectorAll('.tab').forEach((t) => {
    t.addEventListener('click', () => setView(t.dataset.view));
  });

  el.barMinus.addEventListener('click', () => setProjectBars((state.project?.bars || 8) - 1));
  el.barPlus.addEventListener('click', () => setProjectBars((state.project?.bars || 8) + 1));

  el.patternSelect.addEventListener('change', () => selectPattern(el.patternSelect.value));
  el.barsSeg.querySelectorAll('button').forEach((b) => {
    b.addEventListener('click', () => changePatternBars(Number(b.dataset.bars)));
  });
  el.newPatternBtn.addEventListener('click', createNewPattern);
  el.dupPatternBtn.addEventListener('click', duplicateCurrentPattern);

  el.tempoInput.addEventListener('change', () => setTempo(el.tempoInput.value));
  el.tempoInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); el.tempoInput.blur(); }
  });
  el.projectTitleInput.addEventListener('input', () => setProjectTitle(el.projectTitleInput.value));

  el.chanMuteBtn.addEventListener('click', () => { const ch = channel(); if (ch) toggleMute(ch); });
  el.chanSoloBtn.addEventListener('click', () => { const ch = channel(); if (ch) toggleSolo(ch); });
  el.chanNameInput.addEventListener('input', () => changeChannelName(el.chanNameInput.value));
  el.chanInstrument.addEventListener('change', () => changeInstrument(el.chanInstrument.value));
  el.chanVol.addEventListener('input', () => {
    const ch = channel();
    if (!ch) return;
    ch.gain = clamp(Number(el.chanVol.value) || 0, 0, 1.25);
    el.volReadout.textContent = `${Math.round(ch.gain * 100)}% · ${fmtDb(ch.gain)}`;
    syncChannelGainUI(ch, 'inspector');
    scheduleRebuild();
  });
  el.deleteChannelBtn.addEventListener('click', removeSelectedChannel);

  el.runBtn.addEventListener('click', () => { runScript(); });
  el.editor.addEventListener('input', updateGutter);
  el.editor.addEventListener('scroll', syncGutterScroll);
  el.editor.addEventListener('keydown', (e) => {
    if (e.key === 'Tab') {
      e.preventDefault();
      const s = el.editor.selectionStart;
      const en = el.editor.selectionEnd;
      el.editor.value = el.editor.value.slice(0, s) + '  ' + el.editor.value.slice(en);
      el.editor.selectionStart = el.editor.selectionEnd = s + 2;
      updateGutter();
      draftChanged();
    }
  });

  el.playlistCanvas.addEventListener('pointerdown', onPlaylistDown);
  el.playlistCanvas.addEventListener('pointermove', onPlaylistMove);
  el.playlistCanvas.addEventListener('pointerup', onPlaylistUp);
  el.playlistCanvas.addEventListener('pointercancel', onPlaylistUp);
  el.playlistCanvas.addEventListener('pointerleave', () => {
    if (!state.playlistDrag && state.playlistHover) {
      state.playlistHover = null;
      drawPlaylist();
    }
  });
  el.playlistCanvas.addEventListener('contextmenu', onPlaylistContext);

  el.pianoCanvas.addEventListener('pointerdown', onPianoDown);
  el.pianoCanvas.addEventListener('pointermove', onPianoMove);
  el.pianoCanvas.addEventListener('pointerup', onPianoUp);
  el.pianoCanvas.addEventListener('pointercancel', onPianoUp);
  el.pianoCanvas.addEventListener('contextmenu', onPianoContext);

  for (const event of ['pointerup', 'pointercancel', 'blur']) {
    window.addEventListener(event, () => { state.rackPaint = null; }, true);
  }
  window.addEventListener('keydown', onGlobalKey);
  window.addEventListener('resize', drawAll);
  if (window.ResizeObserver) {
    const ro = new ResizeObserver(() => drawAll());
    ro.observe(el.playlistCanvas.parentElement);
    ro.observe(el.pianoCanvas.parentElement);
  }
}

/* ---------------- boot ---------------- */
async function loadLocalProject() {
  let loaded;
  try {
    loaded = await loadInitialSource();
  } catch (e) {
    toast(String(e && e.message ? e.message : e), true);
    loaded = { text: await loadDemoSource(), name: 'demo-song.js' };
  }
  el.editor.value = loaded.text;
  el.scriptName.textContent = loaded.name;
  updateGutter();

  let compiled = false;
  if (state.runtimeReady) compiled = await runScript();
  if (!compiled) {
    if (!state.project) {
      state.project = P.emptyProject();
      state.selectedChannelId = state.project.channels[0]?.id || null;
      state.selectedPatternId = state.project.patterns[0]?.id || null;
      refreshAllUI();
      rebuildPlayback({ renderAudio: true });
    }
    if (!state.runtimeReady) setScriptStatus('runtime offline · empty project loaded', true);
  }
}

async function boot() {
  bindEvents();
  el.loopBtn.classList.toggle('active', state.loop);
  el.loopBtn.setAttribute('aria-pressed', String(state.loop));

  if (window.StrudelSongRuntime && typeof window.StrudelSongRuntime.run === 'function') {
    state.runtimeReady = true;
  } else if (location.protocol !== 'file:') {
    await loadRuntime();
  } else {
    state.runtimeError = 'file:// cannot load song-runtime.js; serve over HTTP';
  }
  updateChips();

  const eng = await loadEngine();
  state.wasm = eng.wasm;
  state.wasmReady = !!eng.wasm;
  state.wasmError = eng.error;
  if (eng.error) console.warn('wasm engine unavailable:', eng.error);
  updateChips();

  if (sessionName) await connectSession();
  else await loadLocalProject();
  updateChips();
  updateStats();

  window.__strudelBlood = {
    state,
    runScript,
    play,
    pause,
    stop,
    seek,
    setSong,
    getSong: () => { flushEdits(); return state.song; },
    getPCM: () => {
      flushEdits();
      if (state.pcmDirty) { renderAudioNow(); updateStats(); }
      return state.pcm;
    },
  };
  document.body.dataset.ready = '1';
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => { boot(); });
else boot();
