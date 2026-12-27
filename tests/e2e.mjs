#!/usr/bin/env bun
// End-to-end browser check: starts dev server + headless Chromium (CDP), loads the
// PoC, runs the PS song script, checks wasm PCM/engine, clicks Play, verifies
// transport advances, and saves a screenshot.
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 8145;
const CDP_PORT = 9225;
const chromeProfile = fs.mkdtempSync(path.join(process.env.TMPDIR || "/tmp", "hem-chrome-"));
const shotPath = process.env.UPDATE_SCREENSHOT === '1' ? path.join(root, 'tests', 'screenshot.png') : `${process.env.TMPDIR || "/tmp"}/hemiola-e2e-${process.pid}.png`;

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
async function waitFor(fn, timeoutMs = 15000, label = 'condition') {
  const t0 = Date.now();
  let last;
  while (Date.now() - t0 < timeoutMs) {
    try { const v = await fn(); if (v) return v; last = v; } catch (e) { last = e; }
    await sleep(120);
  }
  throw new Error(`timeout waiting for ${label}: ${last}`);
}

const native = process.env.HEM_STUDIO_BIN || process.env.HEM_BIN || path.join(root, 'rust/target/release/hem');
const env = { ...process.env, SB_DAEMON_SOCK: `${chromeProfile}/studio.sock` };
const hem = (...args) => execFileSync(native, args, { cwd: root, env, encoding: 'utf8' });
const server = spawn(native, ['serve', String(PORT)], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
const pageUrl = process.env.E2E_SONG ? `http://127.0.0.1:${PORT}/?song=${encodeURIComponent(process.env.E2E_SONG)}` : `http://127.0.0.1:${PORT}/`;
const chrome = spawn('chromium', [
  '--headless=new', '--no-sandbox', '--disable-gpu', '--hide-scrollbars',
  '--autoplay-policy=no-user-gesture-required', '--mute-audio',
  `--remote-debugging-port=${CDP_PORT}`,
  `--user-data-dir=${chromeProfile}`,
  '--window-size=1440,900',
  pageUrl,
], { stdio: ['ignore', 'ignore', 'pipe'] });
let chromeErr = '';
chrome.stderr.on('data', (d) => { chromeErr += d.toString(); });

let ws;
const consoleErrors = [];
try {
  await waitFor(async () => {
    const r = await fetch(`http://127.0.0.1:${PORT}/health`);
    return r.ok;
  }, 8000, 'dev server');
  const page = await waitFor(async () => {
    const list = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json();
    return list.find((p) => p.type === 'page' && p.url.includes(`127.0.0.1:${PORT}`));
  }, 12000, 'chromium page');

  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = () => reject(new Error('ws error')); });
  let seq = 0;
  const pending = new Map();
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message));
      else resolve(msg.result);
    } else if (msg.method === 'Runtime.exceptionThrown') {
      consoleErrors.push(msg.params.exceptionDetails?.exception?.description || msg.params.exceptionDetails?.text || 'exception');
    } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
      consoleErrors.push(msg.params.args.map((a) => a.value ?? a.description).join(' '));
    }
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
  const evalJs = async (expression, awaitPromise = true) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise, returnByValue: true });
    if (r.exceptionDetails) throw new Error('page eval failed: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
    return r.result?.value;
  };

  await send('Runtime.enable');
  await send('Page.enable');

  await waitFor(() => evalJs(`document.body.dataset.ready === '1'`), 15000, 'app ready');

  const info = await evalJs(`(() => {
    const b = window.__strudelBlood;
    const s = b.state.song;
    const pcm = b.state.pcm;
    let peak = 0;
    for (let i = 0; i < pcm.length; i++) { const a = Math.abs(pcm[i]); if (a > peak) peak = a; }
    return {
      title: s.title, tempo: s.tempo, durationSec: s.durationSec, events: s.events.length,
      tracks: b.state.tracks.length, wasmReady: b.state.wasmReady, runtimeReady: b.state.runtimeReady,
      engineMode: b.state.engineMode, pcmLen: pcm.length, peak,
      engineChip: document.getElementById('engineChip').textContent,
      runtimeChip: document.getElementById('runtimeChip').textContent,
      scriptStatus: document.getElementById('scriptStatus').textContent,
      titleText: document.getElementById('songTitle').textContent,
    };
  })()`);
  console.log('INITIAL', JSON.stringify(info));
  if (!info.wasmReady) throw new Error('wasm engine not ready');
  if (!info.runtimeReady) throw new Error('PS runtime not ready');
  if (info.engineMode !== 'wasm') throw new Error('not rendering with wasm: ' + info.engineMode);
  if (!(info.events > 0) || !(info.pcmLen > 100000) || !(info.peak > 0.01)) throw new Error('bad song/pcm');
  if (info.scriptStatus.includes('error')) throw new Error('script error: ' + info.scriptStatus);

  // Re-run the script from the editor
  await evalJs(`window.__strudelBlood.runScript()`);
  const rerunStatus = await evalJs(`document.getElementById('scriptStatus').textContent`);
  console.log('RERUN', rerunStatus);
  if (!rerunStatus.startsWith('ok')) throw new Error('rerun failed: ' + rerunStatus);

  // Play and verify transport advances
  if (!await evalJs(`document.querySelector('#previewBadge')?.innerText.includes('MONO')`)) {
    throw new Error('Missing mono indication before playback');
  }
  await evalJs(`document.getElementById('playBtn').click()`);
  await waitFor(() => evalJs(`window.__strudelBlood.state.playing === true`), 4000, 'playing');
  await sleep(1100);
  const playState = await evalJs(`(() => {
    const b = window.__strudelBlood;
    return {
      playing: b.state.playing,
      audioState: b.state.audioCtx && b.state.audioCtx.state,
      timeText: document.getElementById('timeVal').textContent,
      playBtn: document.getElementById('playBtn').textContent,
      meterWidth: document.getElementById('meterFill').style.width,
    };
  })()`);
  console.log('PLAY', JSON.stringify(playState));
  if (!playState.playing) throw new Error('not playing');
  const [mm, ss] = playState.timeText.split(':');
  const t = Number(mm) * 60 + Number(ss);
  if (!(t > 0.2)) throw new Error('playhead did not advance: ' + playState.timeText);
  if (playState.audioState !== 'running') throw new Error('AudioContext not running: ' + playState.audioState);

  const shot = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(shotPath, Buffer.from(shot.data, 'base64'));

  // Pause/stop sanity
  await evalJs(`document.getElementById('playBtn').click()`);
  const paused = await evalJs(`window.__strudelBlood.state.playing`);
  if (paused) throw new Error('pause failed');
  await evalJs(`document.getElementById('stopBtn').click()`);
  const timeAfterStop = await evalJs(`document.getElementById('timeVal').textContent`);
  console.log('AFTER_STOP', timeAfterStop, 'screenshot', shotPath);

  // Exercise edited script (error path should be reported, not crash)
  const errStatus = await evalJs(`(async () => {
    const ed = document.getElementById('editor');
    const old = ed.value;
    ed.value = old + '\\nthrow new Error("intentional-check")';
    await window.__strudelBlood.runScript();
    const st = document.getElementById('scriptStatus').textContent;
    ed.value = old;
    await window.__strudelBlood.runScript();
    return st;
  })()`);
  console.log('ERROR_PATH_STATUS', errStatus.slice(0, 80));
  if (!errStatus.startsWith('error:')) throw new Error('error path did not report error: ' + errStatus);

  if (!process.env.E2E_SONG) {
    await evalJs(`(async () => {
      const api = window.__strudelBlood;
      const s = api.state;
      const $ = sel => document.querySelector(sel);
      function check(value, message) { if (!value) throw Error(message); }
      const step = i => $('.rack-row .step-btn[data-step="' + i + '"]');
      const first = step(0), next = step(1);
      const before = next.getAttribute('aria-pressed');
      first.dispatchEvent(new PointerEvent('pointerdown', { buttons: 1 }));
      first.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
      next.dispatchEvent(new PointerEvent('pointerenter'));
      check(!s.rackPaint && next.getAttribute('aria-pressed') === before, 'rack painted after release');
      check(api.getSong().events.length === 123, 'pending rack edit');
      $('#barMinus').click();
      check(s.project.arrangement.length === 1 && s.project.bars === 4, 'shortening lost clip');
      $('#barPlus').click();
      const canvas = $('#playlistCanvas');
      const rect = canvas.getBoundingClientRect();
      const drag = (name, x) => canvas.dispatchEvent(new PointerEvent(name, {
        clientX: rect.left + x, clientY: rect.top + 34, buttons: 1,
      }));
      drag('pointerdown', 120);
      drag('pointermove', 120 + rect.width / 5);
      drag('pointerup', 120 + rect.width / 5);
      check(s.project.arrangement[0].startBar === 1, 'playlist drag');
      $('.rack-row:nth-child(3) .rack-name').click();
      $('.tab[data-view="piano"]').click();
      const piano = $('#pianoCanvas');
      const r = piano.getBoundingClientRect();
      piano.dispatchEvent(new PointerEvent('pointerdown', {
        clientX: r.left + 48 + (r.width - 50) / 64, clientY: r.top + 30,
      }));
      check(s.selectedNoteId, 'piano edit');
      $('.tab[data-view="rack"]').click();
      check($('.rack-row:nth-child(3) [data-step="1"]').classList.contains('active'), 'stale rack after piano edit');
      $('.tab[data-view="mixer"]').click();
      $('.strip .vfader').dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true, cancelable: true }));
      check(!api.getSong().events.some(e => e.track === 'kick'), 'mixer zero gain');
      const original = api.getSong().events.find(e => e.track === 'bass');
      api.setSong({ tempo: 120, durationSec: 129, events: [{...original, start: 128.5}] });
      check(s.project.bars === 65 && s.song.events[0].start === 128.5, 'long import');
      check(s.engineMode === 'wasm' && api.getPCM().length === 129 * 48000, 'long render');
      check(api.getPCM().subarray(128 * 48000).some(x => Math.abs(x) > 0.001), 'silent tail');
      const page = $('[aria-label="Visible bars"]');
      page.value = '64';
      page.dispatchEvent(new Event('change'));
      check(step(1028).classList.contains('active'), 'missing bar 65');
    })()`);
    console.log('STUDIO editing and long import passed');
  }

  if (native) {
    hem('session', 'script', 'examples/v2-headless.js');
    const url = `http://127.0.0.1:${PORT}/?session=default`;
    await send('Page.navigate', { url });
    await waitFor(() => evalJs(`location.search === '?session=default' && document.body.dataset.ready === '1'`));
    if (process.env.STUDIO_SCREENSHOT) {
      const capture = await send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(process.env.STUDIO_SCREENSHOT, Buffer.from(capture.data, 'base64'));
    }
    const info = await evalJs(`(() => {
      const s = window.__strudelBlood.state;
      if (!s.session?.ir) throw Error(sessionStatus.textContent);
      if (s.project.patterns.length !== 5 || s.project.arrangement.length !== 14) throw Error('IR projection');
      saveSession.click();
      return { rev: s.session.rev, count: s.song.events.length };
    })()`);
    await waitFor(() => evalJs(`document.querySelector('#history').value === 's1'`));
    const applied = await evalJs(`(async () => {
      const api = window.__strudelBlood, s = api.state;
      const sel = document.querySelector('#patternSelect');
      sel.value = s.project.patterns.find(p => p.name === 'kick').id;
      sel.dispatchEvent(new Event('change'));
      document.querySelector('.rack-row .step-btn.active').click();
      chanVol.value = '0.5'; chanVol.dispatchEvent(new Event('input'));
      if (!await api.runScript()) throw Error(sessionStatus.textContent);
      return {rev:s.session.rev, count:s.song.events.length};
    })()`);
    if (applied.rev !== info.rev + 1 || applied.count !== info.count - 4 || !hem('session','source').includes('daw.edit(')) throw Error('shared edits');
    hem('session', 'snapshot', 'restore', 's1');
    await waitFor(() => evalJs(`window.__strudelBlood.state.session.rev === ${applied.rev + 1} && window.__strudelBlood.state.song.events.length === ${info.count}`), 15000, 'external restore');
    await evalJs(`editor.value += '  '; editor.dispatchEvent(new Event('input'));`);
    hem('session','script','runtime/examples/demo-song.js');
    await waitFor(() => evalJs(`sessionStatus.textContent.includes('Agent updated')`), 10000, 'draft conflict');
    if (await evalJs('window.__strudelBlood.runScript()')) throw Error('stale write accepted');
    const rejected = await fetch(new URL('/api/studio', url), { method:'POST', headers:{'Content-Type':'application/json','Origin':'https://example.com','X-Hemiola-Studio':'1'},body:'{}' });
    if (rejected.status !== 403) throw Error('unexpected origin allowed');
    console.log('SHARED native ProjectIR, edit, snapshot, restore, conflict and origin checks passed');
  }

  if (consoleErrors.length) throw new Error('console errors: ' + consoleErrors.join(' | '));
  console.log('E2E PASSED');
} catch (e) {
  console.error('E2E FAILED:', e.message);
  if (chromeErr) console.error('chromium stderr tail:', chromeErr.split('\n').slice(-8).join('\n'));
  process.exitCode = 1;
} finally {
  try { ws?.close(); } catch {}
  try { chrome.kill('SIGKILL'); } catch {}
  try { server.kill('SIGTERM'); } catch {}
  if (native) { try { hem('daemon','stop'); } catch {} }
  try { fs.rmSync(chromeProfile, { recursive: true, force: true }); } catch {}
  if (process.env.UPDATE_SCREENSHOT !== '1') { try { fs.rmSync(shotPath, { force: true }); } catch {} }
}
