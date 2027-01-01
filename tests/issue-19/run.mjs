#!/usr/bin/env bun
// Issue #19: Keyed sidechain (mute/solo/stem/absent), envelope attack/release,
// pre- vs post-insert tap order, and automation boundary click regression runner.
//
// Runs both:
//   1. Direct engine/engine.wasm checks with synthetic HMP2 and automation ramps.
//   2. Real production DSP 2.9 checks via HEM_BIN (shared/daw.js -> ProjectIR -> Rust
//      pack/render -> native Blood -> PCM16 stereo WAV) using synthetic mono WAV fixtures
//      generated in TMPDIR (zero binary fixtures, no builds, no daemon, no network).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ENGINE_SR, loadEngine, readWavPcm16 } from '../../engine/host.mjs';
import { validateHmp2 } from '../../lib/hmp2.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const WASM_PATH = process.env.HMP2_WASM || path.join(ROOT, 'engine/engine.wasm');
const HEM_BIN = process.env.HEM_BIN || path.join(ROOT, "rust/target/release/hem");
fs.accessSync(HEM_BIN, fs.constants.X_OK);
const SR = ENGINE_SR;
const ATTACK_COEFF = 0.005195; // engine/hmp2.blood:375
const LSB = 1 / 32768;

const args = process.argv.slice(2);
const jsonIdx = args.indexOf('--json');
const jsonOut = jsonIdx >= 0 ? args[jsonIdx + 1] : null;

const round = (x, d = 6) => (Number.isFinite(x) ? Number(x.toFixed(d)) : x);
const releaseCoeff = (sec) => Math.fround(1 - Math.exp(-1 / (sec * SR)));
const unlimit = (y) => y / (1 - 0.35 * Math.abs(y));

function mxTanh7(x) {
  if (x >= 3.5) return 1;
  if (x <= -3.5) return -1;
  const x2 = x * x;
  return Math.max(-1, Math.min(1, (x * (945 + x2 * (105 + x2))) / (945 + x2 * (420 + x2 * 15))));
}

function saturateInsert(x, drive, punch = 0.5) {
  const pre = 1 + 3.5 * drive * (0.85 + 0.3 * punch);
  const norm = mxTanh7(pre);
  const wet = norm > 1e-5 ? mxTanh7(x * pre) / norm : x;
  return x + drive * (wet - x);
}

function sidechainModel(keySignal, targetAmp, depth, relCoeff) {
  const n = keySignal.length;
  const out = new Float32Array(n);
  const envArr = new Float32Array(n);
  let env = 0;
  for (let i = 0; i < n; i++) {
    const kPrev = i === 0 ? 0 : keySignal[i - 1];
    const level = Math.min(1, Math.max(0, Math.abs(kPrev) * 4));
    const coeff = level > env ? ATTACK_COEFF : relCoeff;
    env += (level - env) * coeff;
    envArr[i] = env;
    out[i] = targetAmp * (1 - env * depth);
  }
  return { out, env: envArr };
}

function maxDiff(a, b, start = 0, end = Math.min(a.length, b.length)) {
  let max = 0, sumSq = 0, at = -1;
  for (let i = start; i < end; i++) {
    const d = Math.abs(a[i] - b[i]);
    if (d > max) { max = d; at = i; }
    sumSq += d * d;
  }
  return { max, rms: Math.sqrt(sumSq / Math.max(1, end - start)), at };
}

function maxJump(arr, start = 1, end = arr.length) {
  let max = 0, at = -1;
  for (let i = Math.max(1, start); i < end; i++) {
    const d = Math.abs(arr[i] - arr[i - 1]);
    if (d > max) { max = d; at = i; }
  }
  return { max, at };
}

function firstCrossing(arr, start, end, pred) {
  for (let i = start; i < end; i++) if (pred(arr[i], i)) return i;
  return -1;
}

function dcPlane(frames, val, from = 0, to = frames) {
  const p = new Float32Array(frames);
  for (let i = from; i < to; i++) p[i] = val;
  return p;
}

function splitStereo(samples) {
  const frames = samples.length / 2;
  const L = new Float32Array(frames);
  const R = new Float32Array(frames);
  for (let i = 0; i < frames; i++) {
    L[i] = samples[i * 2];
    R[i] = samples[i * 2 + 1];
  }
  return { L, R };
}

function writeMonoWav16(file, samples) {
  const buf = Buffer.alloc(44 + samples.length * 2);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + samples.length * 2, 4);
  buf.write('WAVEfmt ', 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(SR, 24);
  buf.writeUInt32LE(SR * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(samples.length * 2, 40);
  for (let i = 0; i < samples.length; i++) {
    const v = Math.max(-1, Math.min(1, samples[i]));
    buf.writeInt16LE(Math.round(v * 32767), 44 + i * 2);
  }
  fs.writeFileSync(file, buf);
}

// --- Minimal HMP2 v1/v2 builder (supports cf & 64/128/16/32 and dense planes flags & 4) ---
function packHmp2Raw({ version = 1, frames, flags = 2, channels, events = [], automations = [], planes = null }) {
  const C = channels.length, E = events.length, A = automations.length;
  const extBytes = version === 2 ? C * 32 : 0;
  const hasPlanes = planes && planes.some(Boolean);
  const hdrFlags = hasPlanes ? flags | 4 : flags & ~4;
  const base = 32 + 64 * C + 64 + 32 * E + 16 * A;
  const tableOff = base + extBytes;
  const planeCount = hasPlanes ? planes.filter(Boolean).length : 0;
  const rawLen = hasPlanes ? tableOff + 4 * C + planeCount * frames * 4 : base + extBytes;
  const total = Math.ceil(rawLen / 8) * 8;
  const b = Buffer.alloc(total);

  b.write('HMP2', 0, 'ascii');
  b.writeUInt16LE(version, 4);
  b.writeUInt16LE(hdrFlags, 6);
  b.writeUInt32LE(total, 8);
  b.writeUInt32LE(frames, 12);
  b.writeUInt32LE(SR, 16);
  b.writeUInt16LE(C, 20);
  b.writeUInt16LE(0, 22);
  b.writeUInt32LE(E, 24);
  b.writeUInt32LE(A, 28);

  let o = 32;
  for (const ch of channels) {
    b.writeUInt16LE(ch.preset ?? 0, o);
    b.writeUInt16LE(ch.flags ?? 0, o + 2);
    b.writeFloatLE(ch.gain ?? 1, o + 4);
    b.writeFloatLE(ch.pan ?? 0, o + 8);
    b.writeFloatLE(ch.brightness ?? 0.5, o + 12);
    b.writeFloatLE(ch.space ?? 0.5, o + 16);
    b.writeFloatLE(ch.punch ?? 0.5, o + 20);
    b.writeFloatLE(ch.drive ?? 0, o + 24);
    b.writeFloatLE(ch.cutoffHz ?? 0, o + 28);
    b.writeFloatLE(ch.resonance ?? -1, o + 32);
    b.writeFloatLE(ch.sendReverb ?? 0, o + 36);
    b.writeFloatLE(ch.sendDelay ?? 0, o + 40);
    b.writeFloatLE(ch.sendChorus ?? 0, o + 44);
    b.writeFloatLE(ch.tune ?? 0, o + 48);
    if (ch.sc) {
      b.writeUInt16LE(ch.sc.key, o + 52);
      b.writeUInt16LE(ch.sc.depthQ16 ?? Math.round((ch.sc.depth ?? 0.9) * 65535), o + 54);
      b.writeFloatLE(ch.sc.relCoeff ?? releaseCoeff(ch.sc.release ?? 0.02), o + 56);
    }
    if (ch.ap) {
      b.writeUInt16LE(ch.ap.mhz ?? 1000, o + 60);
      b.writeUInt16LE(ch.ap.depthQ16 ?? 32768, o + 62);
    }
    o += 64;
  }

  // Neutral FxConfig (sends off, master gain 1, ceiling 0.98)
  b.writeFloatLE(2.0, o + 0); b.writeFloatLE(0.4, o + 4);
  b.writeFloatLE(250.0, o + 16); b.writeFloatLE(0.5, o + 32);
  b.writeFloatLE(1.0, o + 48); b.writeFloatLE(-12.0, o + 52);
  b.writeFloatLE(3.0, o + 56); b.writeFloatLE(0.98, o + 60);
  o += 64;

  for (const e of events) {
    b.writeUInt32LE(e.startFrame, o);
    b.writeUInt32LE(e.lengthFrames, o + 4);
    b.writeFloatLE(e.freqHz ?? 0, o + 8);
    b.writeFloatLE(e.gain ?? 1, o + 12);
    b.writeUInt16LE(e.channel, o + 16);
    b.writeUInt16LE(e.presetOverride ?? 0xffff, o + 18);
    b.writeUInt32LE(e.seed ?? 0, o + 20);
    o += 32;
  }
  for (const a of automations) {
    b.writeUInt32LE(a.frame, o);
    b.writeUInt32LE(a.rampFrames ?? 0, o + 4);
    b.writeFloatLE(a.value, o + 8);
    b.writeUInt16LE(a.target, o + 12);
    b.writeUInt8(a.param, o + 14);
    b.writeUInt8(a.curve ?? 0, o + 15);
    o += 16;
  }
  if (version === 2) {
    for (let i = 0; i < C; i++) {
      b.writeUInt32LE(0xffffffff, o);
      b.writeFloatLE(-1, o + 4); b.writeFloatLE(-1, o + 8);
      b.writeFloatLE(-1, o + 12); b.writeFloatLE(-1, o + 16);
      b.writeFloatLE(0, o + 20); b.writeFloatLE(0.35, o + 24); b.writeFloatLE(0.3, o + 28);
      o += 32;
    }
  }
  if (hasPlanes) {
    let payloadOff = tableOff + 4 * C;
    for (let i = 0; i < C; i++) {
      const p = planes[i];
      if (!p) continue;
      b.writeUInt32LE(payloadOff, tableOff + 4 * i);
      for (let f = 0; f < frames; f++) b.writeFloatLE(p[f], payloadOff + f * 4);
      payloadOff += frames * 4;
    }
  }
  return b;
}

function renderWasm(wasm, buf, stem = -1) {
  const frames = buf.readUInt32LE(12);
  const bp = wasm.blood_alloc(buf.length, 16);
  const op = wasm.blood_alloc(frames * 8, 16);
  if (!bp || !op) throw new Error('wasm alloc failed');
  try {
    new Uint8Array(wasm.memory.buffer, bp, buf.length).set(buf);
    const rc = wasm.render_project(bp, buf.length, op, frames * 2, SR, stem);
    const pcm = rc === 0 ? new Float32Array(wasm.memory.buffer, op, frames * 2).slice() : null;
    if (pcm) {
      for (let i = 0; i < pcm.length; i++) {
        if (!Number.isFinite(pcm[i])) throw new Error(`non-finite WASM output at float ${i}`);
      }
    }
    return { rc, pcm, frames };
  } finally {
    try { wasm.blood_free(bp, buf.length); } catch {}
    try { wasm.blood_free(op, frames * 8); } catch {}
  }
}

function main() {
  const wasm = loadEngine(WASM_PATH);
  const report = {
    issue: 19,
    wasmPath: WASM_PATH,
    hemBin: HEM_BIN || null,
    sampleRate: SR,
    checks: {},
  };
  const failures = [];
  const check = (name, ok, detail) => {
    report.checks[name] = { ok, ...detail };
    if (!ok) failures.push({ name, detail });
    console.log(`${ok ? '[PASS]' : '[FAIL]'} ${name}: ${JSON.stringify(detail)}`);
  };

  // =========================================================================
  // PART A: Direct engine/engine.wasm verification (synthetic HMP2, float32)
  // =========================================================================
  {
    const frames = 256;
    const chTest = (cf, extra = {}) =>
      renderWasm(wasm, packHmp2Raw({
        frames,
        channels: [{ flags: cf, gain: 1, pan: -1, ...extra }, { flags: 0, gain: 0, pan: 1 }],
        planes: [dcPlane(frames, 0.25), dcPlane(frames, 0.25, 64, 128)],
      })).rc;

    const validScBuf = packHmp2Raw({
      frames,
      channels: [
        { flags: 64, gain: 1, pan: -1, sc: { key: 2, depth: 0.9, release: 0.02 } },
        { flags: 0, gain: 0, pan: 1 },
      ],
      planes: [dcPlane(frames, 0.25), dcPlane(frames, 0.25, 64, 128)],
    });
    const flagsSupport = {
      cf0_plain: chTest(0),
      cf4_lowpass: chTest(4),
      cf16_highpass: chTest(16),
      cf32_bandpass: chTest(32),
      cf64_sidechain: chTest(64, { sc: { key: 2, depth: 0.9, release: 0.02 } }),
      cf128_autopan: chTest(128, { ap: { mhz: 1000, depthQ16: 32768 } }),
      libHmp2ValidateValidSc: validateHmp2(validScBuf),
    };
    const r1 = renderWasm(wasm, packHmp2Raw({
      frames: 1024,
      channels: [{ flags: 0, gain: 0.8, pan: -1 }],
      planes: [dcPlane(1024, 0.25)],
    }));
    const r2 = renderWasm(wasm, packHmp2Raw({
      frames: 1024,
      channels: [{ flags: 0, gain: 0.8, pan: -1 }],
      planes: [dcPlane(1024, 0.25)],
    }));
    const detOk = r1.rc === 0 && Buffer.from(r1.pcm.buffer).equals(Buffer.from(r2.pcm.buffer));
    check("wasm_determinism_and_dsp_version_probe", detOk && Object.values(flagsSupport).every(rc => rc === 0), flagsSupport);
    const sc = renderWasm(wasm, validScBuf);
    assert.equal(sc.rc, 0);
    const target = splitStereo(sc.pcm).L.map(unlimit);
    const expected = sidechainModel(dcPlane(frames, .25, 64, 128), .25, Math.round(.9*65535)/65535, releaseCoeff(.02));
    const err = maxDiff(target, expected.out).max;
    check("wasm_sidechain_audio", err < 1e-5 && target[128] < .21, {error:err});
    for (const [offset, value] of [[52,0], [52,1], [52,3], [56,0], [2,48], [2,128]]) {
      const invalid = Buffer.from(validScBuf);
      if (offset === 56) invalid.writeFloatLE(value, 32+offset);
      else invalid.writeUInt16LE(value, 32+offset);
      assert.equal(validateHmp2(invalid), 7);
      assert.equal(renderWasm(wasm, invalid).rc, 7);
    }
  }

  // Automation boundary clicks & HMP2 v1/v2 ramp check on engine.wasm (float32)
  {
    const frames = 9000;
    const targetAmp = 0.5;
    const targetPlane = dcPlane(frames, targetAmp);

    const stepGain = splitStereo(renderWasm(wasm, packHmp2Raw({
      frames,
      channels: [{ flags: 0, gain: 0.5, pan: -1 }],
      automations: [
        { frame: 4096, rampFrames: 0, value: 1.0, target: 0, param: 0, curve: 2 },
        { frame: 6000, rampFrames: 0, value: 0.25, target: 0, param: 0, curve: 2 },
      ],
      planes: [targetPlane],
    })).pcm).L.map(unlimit);
    const rampGain = splitStereo(renderWasm(wasm, packHmp2Raw({
      frames,
      channels: [{ flags: 0, gain: 0.5, pan: -1 }],
      automations: [
        { frame: 4096, rampFrames: 480, value: 1.0, target: 0, param: 0, curve: 0 },
        { frame: 6000, rampFrames: 480, value: 0.25, target: 0, param: 0, curve: 0 },
      ],
      planes: [targetPlane],
    })).pcm).L.map(unlimit);
    const panStep = splitStereo(renderWasm(wasm, packHmp2Raw({
      frames,
      channels: [{ flags: 0, gain: 1, pan: -1 }],
      automations: [{ frame: 4096, rampFrames: 0, value: 1.0, target: 0, param: 1, curve: 2 }],
      planes: [targetPlane],
    })).pcm);
    const panRamp = splitStereo(renderWasm(wasm, packHmp2Raw({
      frames,
      channels: [{ flags: 0, gain: 1, pan: -1 }],
      automations: [{ frame: 4096, rampFrames: 480, value: 1.0, target: 0, param: 1, curve: 0 }],
      planes: [targetPlane],
    })).pcm);
    const v1Ramp = splitStereo(renderWasm(wasm, packHmp2Raw({
      version: 1, frames: 1024,
      channels: [{ flags: 0, gain: 0.5, pan: -1 }],
      automations: [{ frame: 100, rampFrames: 400, value: 1.0, target: 0, param: 0, curve: 0 }],
      planes: [dcPlane(1024, 0.5)],
    })).pcm).L;
    const v2Ramp = splitStereo(renderWasm(wasm, packHmp2Raw({
      version: 2, frames: 1024,
      channels: [{ flags: 0, gain: 0.5, pan: -1 }],
      automations: [{ frame: 100, rampFrames: 400, value: 1.0, target: 0, param: 0, curve: 0 }],
      planes: [dcPlane(1024, 0.5)],
    })).pcm).L;

    const stepJump4096 = Math.abs(stepGain[4096] - stepGain[4095]);
    const stepJump6000 = Math.abs(stepGain[6000] - stepGain[5999]);
    const rampMaxJump = maxJump(rampGain, 1, frames);
    const panStepJumpL = Math.abs(unlimit(panStep.L[4096]) - unlimit(panStep.L[4095]));
    const panStepJumpR = Math.abs(unlimit(panStep.R[4096]) - unlimit(panStep.R[4095]));
    const panRampMaxJumpL = maxJump(panRamp.L.map(unlimit), 1, frames);
    const v1v2Diff = maxDiff(v1Ramp, v2Ramp);

    const ok =
      Math.abs(stepJump4096 - 0.25) < 1e-4 &&
      Math.abs(stepJump6000 - 0.375) < 1e-4 &&
      rampMaxJump.max <= (0.5 * 0.75) / 480 + 1e-5 &&
      Math.abs(panStepJumpL - 0.5) < 1e-4 &&
      Math.abs(panStepJumpR - 0.5) < 1e-4 &&
      panRampMaxJumpL.max < 0.002 &&
      v1v2Diff.max < 1e-6;

    check('wasm_automation_boundaries_and_clicks', ok, {
      stepGainJump4096: round(stepJump4096),
      stepGainJump6000: round(stepJump6000),
      rampGainMaxJump: round(rampMaxJump.max),
      rampGainMaxJumpAt: rampMaxJump.at,
      panStepJumpL: round(panStepJumpL),
      panStepJumpR: round(panStepJumpR),
      panRampMaxJumpL: round(panRampMaxJumpL.max),
      hmp2V1VsV2RampMaxDiff: round(v1v2Diff.max),
    });
  }

  // =========================================================================
  // PART B: Native Blood DSP 2.9 end-to-end checks via HEM_BIN
  // =========================================================================
  {
    const tmpBase = process.env.TMPDIR || os.tmpdir();
    const tmp = fs.mkdtempSync(path.join(tmpBase, 'sc19-'));
    const sampleRoot = path.join(tmp, 'samples');
    fs.mkdirSync(sampleRoot, { recursive: true });
    const env = {
      ...process.env,
      HEMIOLA_ROOT: ROOT,
      TMPDIR: tmp,
      HEMIOLA_SAMPLES: sampleRoot,
      SB_DAEMON_SOCK: path.join(tmp, 'd.sock'),
    };

    try {
      const FRAMES = 48000; // 1 bar @ 240 BPM = 1.0 s @ 48 kHz
      const KEY_START = 1000;
      const KEY_END = 6000;
      const TARGET_AMP = 0.25;
      const KEY_AMP = 0.25;
      const DEPTH = 0.9;
      const DEPTH_Q16 = Math.round(DEPTH * 65535);
      const DEPTH_EFF = DEPTH_Q16 / 65535;

      const dcTargetBuf = dcPlane(FRAMES, TARGET_AMP);
      const dcTargetDriveBuf = dcPlane(FRAMES, 0.5);
      const dcKeyBuf = dcPlane(FRAMES, KEY_AMP, KEY_START, KEY_END);
      const zeroBuf = new Float32Array(FRAMES);
      const sineKeyBuf = new Float32Array(FRAMES);
      for (let i = KEY_START; i < KEY_END + 14400; i++) {
        sineKeyBuf[i] = KEY_AMP * Math.sin((2 * Math.PI * 100 * (i - KEY_START)) / SR);
      }

      // Quantize synthetic WAV inputs to exact PCM16 values so software model matches input 1:1
      const q16 = (arr) => {
        const out = new Float32Array(arr.length);
        for (let i = 0; i < arr.length; i++) out[i] = Math.round(Math.max(-1, Math.min(1, arr[i])) * 32767) / 32768;
        return out;
      };
      const dcTargetQ = q16(dcTargetBuf);
      const dcTargetDriveQ = q16(dcTargetDriveBuf);
      const dcKeyQ = q16(dcKeyBuf);
      const sineKeyQ = q16(sineKeyBuf);

      writeMonoWav16(path.join(sampleRoot, 'dc_target.wav'), dcTargetBuf);
      writeMonoWav16(path.join(sampleRoot, 'dc_target_drive.wav'), dcTargetDriveBuf);
      writeMonoWav16(path.join(sampleRoot, 'dc_key.wav'), dcKeyBuf);
      writeMonoWav16(path.join(sampleRoot, 'sine_key.wav'), sineKeyBuf);
      writeMonoWav16(path.join(sampleRoot, 'zero.wav'), zeroBuf);

      const runHem = (cmd, name, src, extraArgs = [], expectFail = false) => {
        const jsPath = path.join(tmp, `${name}.js`);
        const outPath = path.join(tmp, `${name}.${cmd === 'pack' ? 'hmp2' : 'wav'}`);
        fs.writeFileSync(jsPath, src);
        const cli = cmd === 'pack'
          ? ['pack', jsPath, '-o', outPath, ...extraArgs]
          : cmd === 'check'
            ? ['check', jsPath, ...extraArgs]
            : ['render', jsPath, '-o', outPath, '--allow-silence', '--quiet', ...extraArgs];
        try {
          execFileSync(HEM_BIN, cli, { env, stdio: ['ignore', 'pipe', 'pipe'] });
          if (expectFail) return { ok: false, error: 'expected failure but succeeded' };
          if (cmd === 'pack') return { ok: true, buf: fs.readFileSync(outPath) };
          if (cmd === 'render') return { ok: true, wav: readWavPcm16(outPath), bytes: fs.readFileSync(outPath) };
          return { ok: true };
        } catch (err) {
          if (expectFail) return { ok: true, stderr: String(err.stderr || err.message).trim().slice(0, 160) };
          return { ok: false, error: String(err.stderr || err.message).trim().slice(0, 200) };
        }
      };

      const samplerChan = (id, file, opts = {}) => {
        const pOpts = {
          mute: opts.mute, solo: opts.solo,
          gainDb: opts.gainDb ?? 0,
          pan: opts.pan ?? 0,
          ...(opts.drive !== undefined ? { drive: opts.drive } : {}),
          ...(opts.sc ? { sidechain: opts.sc } : {}),
          sampler: { attack: 0, release: 0, zones: [{ file, root: 69, low: 69, high: 69 }] },
        };
        return `p.channel(${JSON.stringify(id)}, ${JSON.stringify(pOpts)});`;
      };

      // Disable the master fade for sample-level comparisons.
      const buildScript = ({ channelsJs, notesJs, autoJs = '', masterFade = false, bars = 1 }) => `// @hemiola 2
const p = daw.project({ title: 'SC19', tempo: 240, bars: ${bars}, master: { gainDb: 0, ceilingDb: -0.18, bypassComp: true } });
${channelsJs}
p.pattern('pat', { bars: ${bars} })${notesJs};
p.clip('pat', { bar: 0 });
${autoJs}
const _origToIR = p.toIR;
p.toIR = function () {
  const ir = _origToIR();
  ir.mixer.master.fade = ${masterFade ? 'true' : 'false'};
  return ir;
};`;

      // B1. Packing, strict checks, absent/self keys, unison key & target
      {
        const scUnisonKey = `// @hemiola 2
const p = daw.project({title:'SC19uk',tempo:240,bars:1})
p.channel('key',{preset:'va_pad',gainDb:-80,unison:{voices:2,detuneCents:10,spread:0.5}})
p.channel('tone',{preset:'va_pad',gainDb:-6,sidechain:{source:'key',depth:0.9,release:0.2}})
p.pattern('p',{bars:1}).notes('tone',[{beat:0,dur:2,midi:57}]).notes('key',[{beat:1,dur:0.5,midi:36}])
p.clip('p',{bar:0})`;
        const scMissing = scUnisonKey.replace("source:'key'", "source:'missing'");
        const scSelf = scUnisonKey.replace("source:'key'", "source:'tone'");
        const scBadDepth = scUnisonKey.replace('depth:0.9', 'depth:1.5');
        const scBadRel = scUnisonKey.replace('release:0.2', 'release:0.001');
        const scUnisonTarget = `// @hemiola 2
const p = daw.project({title:'SC19ut',tempo:240,bars:1})
p.channel('key',{synth:'kick',gainDb:-80})
p.channel('tone',{preset:'va_pad',gainDb:-6,unison:{voices:2,detuneCents:10,spread:0.5},sidechain:{source:'key',depth:0.9,release:0.2}})
p.pattern('p',{bars:1}).notes('tone',[{beat:0,dur:2,midi:57}]).notes('key',[{beat:1,dur:0.5,midi:36}])
p.clip('p',{bar:0})`;
        const dawMuteSolo = `// @hemiola 2
const p = daw.project({title:'SC19ms',tempo:240,bars:1})
p.channel('key',{synth:'kick',mute:true,gainDb:0})
p.channel('tone',{preset:'va_pad',solo:true,gainDb:-6,sidechain:{source:'key',depth:0.9,release:0.2}})
p.pattern('p',{bars:1}).notes('tone',[{beat:0,dur:2,midi:57}]).notes('key',[{beat:1,dur:0.5,midi:36}])
p.clip('p',{bar:0})`;

        const pv = runHem('pack', 'uk', scUnisonKey, ['--strict']);
        const pm = runHem('check', 'missing', scMissing, ['--strict'], true);
        const ps = runHem('check', 'self', scSelf, ['--strict'], true);
        const pd = runHem('check', 'depth', scBadDepth, ['--strict'], true);
        const pr = runHem('check', 'rel', scBadRel, ['--strict'], true);
        const put = runHem('pack', 'ut', scUnisonTarget, ['--strict']);
        const pmsStrict = runHem('check', 'ms_strict', dawMuteSolo, ['--strict']);
        const pmsLoose = runHem('pack', 'ms_loose', dawMuteSolo, []);

        const readCh = (b, c) => {
          const o = 32 + 64 * c;
          return {
            cf: b.readUInt16LE(o + 2),
            scKey: b.readUInt16LE(o + 52),
            scDepthQ16: b.readUInt16LE(o + 54),
            scRelCoeff: round(b.readFloatLE(o + 56), 9),
          };
        };

        const ukTone = pv.ok ? readCh(pv.buf, 1) : null;
        const utCh0 = put.ok ? readCh(put.buf, 0) : null; // key
        const utCh1 = put.ok ? readCh(put.buf, 1) : null; // tone voice 0
        const utCh2 = put.ok ? readCh(put.buf, 2) : null; // tone clone 1
        const msKey = pmsLoose.ok ? readCh(pmsLoose.buf, 0) : null;
        const msTone = pmsLoose.ok ? readCh(pmsLoose.buf, 1) : null;

        // Determinism check on native hem render
        const detSrc = buildScript({
          channelsJs:
            samplerChan('target', 'dc_target.wav', { pan: -1, sc: { source: 'key', depth: DEPTH, release: 0.02 } }) +
            '\n' +
            samplerChan('key', 'dc_key.wav', { pan: 1, gainDb: -80 }),
          notesJs: `.notes('target',[{beat:0,dur:4,midi:69,vel:1}]).notes('key',[{beat:0,dur:4,midi:69,vel:1}])`,
        });
        const dr1 = runHem('render', 'det1', detSrc, ['--strict']);
        const dr2 = runHem('render', 'det2', detSrc, ['--strict']);
        const nativeDetOk = dr1.ok && dr2.ok && dr1.bytes.equals(dr2.bytes);

        const ok =
          pv.ok && pm.ok && ps.ok && pd.ok && pr.ok && put.ok && pmsStrict.ok && msKey?.cf === 1 && msTone?.cf === 66 && pmsLoose.ok &&
          ukTone.cf === 64 && ukTone.scKey === 1 && ukTone.scDepthQ16 === DEPTH_Q16 &&
          utCh0.cf === 0 && utCh1.cf === 64 && utCh1.scKey === 1 && utCh2.cf === 64 && utCh2.scKey === 1 &&
          [ukTone, utCh1, utCh2].every(ch => ch.scDepthQ16 === DEPTH_Q16 && Math.abs(ch.scRelCoeff - releaseCoeff(.2)) < 1e-8) && nativeDetOk;

        check('native_pack_validation_and_determinism', ok, {
          unisonKeyTone: ukTone,
          missingRejected: pm.ok,
          selfRejected: ps.ok,
          badDepthRejected: pd.ok,
          badReleaseRejected: pr.ok,
          unisonTargetKeyCh0: utCh0,
          unisonTargetVoice0Ch1: utCh1,
          unisonTargetClone1Ch2: utCh2,
          dawMuteSoloStrictAccepted: pmsStrict.ok,
          dawMuteLooseCf: msKey?.cf ?? null,
          dawSoloLooseCf: msTone?.cf ?? null,
          nativeDetBitExact: nativeDetOk,
        });
      }

      // B2. Mute, solo, stem exclusion, and absent key signal matrix (native Blood DSP 2.9)
      {
        const rel = 0.02;
        const relC = releaseCoeff(rel);
        const expected = sidechainModel(dcKeyQ, dcTargetQ[0], DEPTH_EFF, relC);

        const renderCase = (name, { tSc = true, tGainDb = 0, kGainDb = -6, kFile = 'dc_key.wav', patch = {}, stem = null }) => {
          const src = buildScript({
            channelsJs:
              samplerChan('target', 'dc_target.wav', {
                pan: -1, ...patch.target,
                gainDb: tGainDb,
                sc: tSc ? { source: 'key', depth: DEPTH, release: rel } : undefined,
              }) +
              '\n' +
              samplerChan('key', kFile, { pan: 1, gainDb: kGainDb, ...patch.key }) +
              '\n' +
              samplerChan('third', 'zero.wav', { pan: 0, gainDb: 0, ...patch.third }),
            notesJs: `.notes('target',[{beat:0,dur:4,midi:69,vel:1}]).notes('key',[{beat:0,dur:4,midi:69,vel:1}]).notes('third',[{beat:0,dur:4,midi:69,vel:1}])`,
          });
          const res = runHem('render', name, src, stem !== null ? ['--strict', '--stem', String(stem)] : ['--strict']);
          assert.ok(res.ok, `${name} failed: ${res.error}`);
          return splitStereo(res.wav.samples);
        };

        const dry = renderCase('dry', { tSc: false, kGainDb: -120, patch: { key: { gainDb: -120 } } });
        const keyAmpAudible = dcKeyQ[KEY_START] * Math.pow(10, -6 / 20);
        const cases = [
          { id: 'absent_key_signal', kFile: 'zero.wav', kGainDb: -6, expectDuck: false, expectTarget: true, expectKey: false },
          { id: 'baseline_silent_fader', kGainDb: -80, expectDuck: true, expectTarget: true, expectKey: false },
          { id: 'baseline_audible_key', kGainDb: -6, expectDuck: true, expectTarget: true, expectKey: true },
          { id: 'key_muted', kGainDb: -6, patch: { key: { mute: true } }, expectDuck: false, expectTarget: true, expectKey: false },
          { id: 'target_muted', kGainDb: -6, patch: { target: { mute: true } }, expectDuck: false, expectTarget: false, expectKey: true },
          { id: 'target_solo_key_unsolo', kGainDb: -6, patch: { target: { solo: true } }, expectDuck: false, expectTarget: true, expectKey: false },
          { id: 'target_solo_key_solo', kGainDb: -6, patch: { target: { solo: true }, key: { solo: true } }, expectDuck: true, expectTarget: true, expectKey: true },
          { id: 'key_solo_target_unsolo', kGainDb: -6, patch: { key: { solo: true } }, expectDuck: false, expectTarget: false, expectKey: true },
          { id: 'target_solo_mute_overrides', kGainDb: -6, patch: { target: { solo: true, mute: true }, key: { solo: true } }, expectDuck: false, expectTarget: false, expectKey: true },
          { id: 'key_solo_mute_overrides', kGainDb: -6, patch: { key: { solo: true, mute: true } }, expectDuck: false, expectTarget: false, expectKey: false },
          { id: 'third_channel_solo', kGainDb: -6, patch: { third: { solo: true } }, expectDuck: false, expectTarget: false, expectKey: false },
          { id: 'stem_target_excludes_key', kGainDb: -6, stem: 0, expectDuck: false, expectTarget: true, expectKey: false },
          { id: 'stem_target_both_solo_excludes_key', kGainDb: -6, patch: { target: { solo: true }, key: { solo: true } }, stem: 0, expectDuck: false, expectTarget: true, expectKey: false },
          { id: 'stem_key_only', kGainDb: -6, stem: 1, expectDuck: false, expectTarget: false, expectKey: true },
        ];

        const summary = {};
        let allOk = true;
        for (const tc of cases) {
          const { L, R } = renderCase(`m_${tc.id}`, tc);
          const Lu = L.map(unlimit);
          const Ru = R.map(unlimit);
          const minL = Math.min(...Lu.subarray(KEY_START, KEY_END));
          const maxL = Math.max(...Lu.map(Math.abs));
          const maxR = Math.max(...Ru.map(Math.abs));
          const diffDry = maxDiff(L, dry.L).max;
          const diffExp = maxDiff(Lu, expected.out).max;

          let ok = true;
          if (!tc.expectTarget) ok &&= maxL < 2 * LSB;
          else if (tc.expectDuck) ok &&= diffExp <= 2 * LSB && minL < 0.03;
          else ok &&= diffDry === 0;
          if (!tc.expectKey) ok &&= maxR < 2 * LSB;
          else ok &&= Math.abs(maxR - keyAmpAudible) < 2e-4;

          summary[tc.id] = {
            ok,
            minTargetPreLim: round(minL),
            maxKeyPreLim: round(maxR),
            diffDryLsb: Math.round(diffDry * 32768),
            diffModelLsb: Math.round(diffExp * 32768),
          };
          allOk &&= ok;
        }
        check('native_mute_solo_stem_absent_matrix', allOk, { caseCount: cases.length, cases: summary });

      }

      // B3. Envelope timing: 1-frame delay, attack (~4 ms), release (0.005/0.02/0.2 s), AC sine detector, kick event
      {
        const relResults = {};
        let timingOk = true;
        for (const relSec of [0.005, 0.02, 0.2]) {
          const relC = releaseCoeff(relSec);
          const src = buildScript({
            channelsJs:
              samplerChan('target', 'dc_target.wav', { pan: -1, sc: { source: 'key', depth: DEPTH, release: relSec } }) +
              '\n' +
              samplerChan('key', 'dc_key.wav', { pan: 1, gainDb: -80 }),
            notesJs: `.notes('target',[{beat:0,dur:4,midi:69,vel:1}]).notes('key',[{beat:0,dur:4,midi:69,vel:1}])`,
          });
          const res = runHem('render', `env_${relSec}`, src, ['--strict']);
          assert.ok(res.ok, res.error);
          const Lu = splitStereo(res.wav.samples).L.map(unlimit);
          const exp = sidechainModel(dcKeyQ, dcTargetQ[0], DEPTH_EFF, relC);
          const err = maxDiff(Lu, exp.out);

          const lag0Unducked = Math.abs(Lu[KEY_START] - dcTargetQ[0]) <= 2 * LSB;
          const lag1Ducked = Lu[KEY_START + 1] < dcTargetQ[0] - 5 * LSB;

          const envMeas = new Float32Array(FRAMES);
          for (let i = 0; i < FRAMES; i++) envMeas[i] = (1 - Lu[i] / dcTargetQ[0]) / DEPTH_EFF;
          const atk63 = firstCrossing(envMeas, KEY_START + 1, KEY_END, (v) => v >= 1 - Math.exp(-1)) - KEY_START;
          const atk10 = firstCrossing(envMeas, KEY_START + 1, KEY_END, (v) => v >= 0.1) - KEY_START;
          const atk90 = firstCrossing(envMeas, KEY_START + 1, KEY_END, (v) => v >= 0.9) - KEY_START;
          const peakEnv = envMeas[KEY_END];
          const rel63 = firstCrossing(envMeas, KEY_END + 1, FRAMES, (v) => v <= peakEnv * Math.exp(-1)) - KEY_END;
          const rel90 = firstCrossing(envMeas, KEY_END + 1, FRAMES, (v) => v <= peakEnv * 0.1) - KEY_END;

          const expectedAtkMs = -1000 / (SR * Math.log(1 - ATTACK_COEFF));
          const expectedRelMs = -1000 / (SR * Math.log(1 - relC));
          const atkMs = (atk63 * 1000) / SR;
          const relMs = (rel63 * 1000) / SR;
          const ok =
            lag0Unducked &&
            lag1Ducked &&
            err.max <= 2 * LSB &&
            Math.abs(atkMs - expectedAtkMs) < 0.1 &&
            Math.abs(relMs - expectedRelMs) < 0.25;
          timingOk &&= ok;
          relResults[`rel_${relSec}s`] = {
            ok,
            lag0Unducked,
            lag1Ducked,
            attackTauMs: round(atkMs, 3),
            attackExpectedMs: round(expectedAtkMs, 3),
            attack10to90Ms: round(((atk90 - atk10) * 1000) / SR, 3),
            releaseTauMs: round(relMs, 3),
            releaseExpectedMs: round(expectedRelMs, 3),
            release90Ms: round((rel90 * 1000) / SR, 3),
            modelMaxErrLsb: Math.round(err.max * 32768),
          };
        }
        check('native_envelope_attack_release_and_lag', timingOk, relResults);

        // Rectified instantaneous detector on 100 Hz sine key vs DC key (same peak 0.25)
        const relC = releaseCoeff(0.02);
        const sineSrc = buildScript({
          channelsJs:
            samplerChan('target', 'dc_target.wav', { pan: -1, sc: { source: 'key', depth: DEPTH, release: 0.02 } }) +
            '\n' +
            samplerChan('key', 'sine_key.wav', { pan: 1, gainDb: -80 }),
          notesJs: `.notes('target',[{beat:0,dur:4,midi:69,vel:1}]).notes('key',[{beat:0,dur:4,midi:69,vel:1}])`,
        });
        const sineRes = runHem('render', 'sine_det', sineSrc, ['--strict']);
        assert.ok(sineRes.ok, sineRes.error);
        const sineL = splitStereo(sineRes.wav.samples).L.map(unlimit);
        const sineExp = sidechainModel(sineKeyQ, dcTargetQ[0], DEPTH_EFF, relC);
        const sineErr = maxDiff(sineL, sineExp.out).max;
        let sum = 0, mn = Infinity, mx = -Infinity;
        for (let i = KEY_START + 4800; i < KEY_START + 14400; i++) {
          const e = (1 - sineL[i] / dcTargetQ[0]) / DEPTH_EFF;
          sum += e;
          if (e < mn) mn = e;
          if (e > mx) mx = e;
        }
        check('native_detector_rectified_sine_parity', sineErr <= 2 * LSB, {
          keyPeak: KEY_AMP,
          keyFreqHz: 100,
          steadyEnvMean: round(sum / 9600, 4),
          steadyEnvMin: round(mn, 4),
          steadyEnvMax: round(mx, 4),
          ripplePP: round(mx - mn, 4),
          modelMaxErrLsb: Math.round(sineErr * 32768),
        });

        // Event-based synth kick key with silent fader (-80 dB) vs muted key
        const kickSrc = (kMute, kGainDb, tSc) => buildScript({
          channelsJs:
            samplerChan('target', 'dc_target.wav', {
              pan: -1,
              sc: tSc ? { source: 'key', depth: DEPTH, release: 0.02 } : undefined,
            }) +
            `\np.channel('key', { synth: 'kick', mute: ${kMute}, gainDb: ${kGainDb}, pan: 1 });`,
          notesJs: `.notes('target',[{beat:0,dur:4,midi:69,vel:1}]).notes('key',[{beat:0.5,dur:0.5,midi:36,vel:1}])`,
        });
        const kRef = runHem('render', 'kick_ref', kickSrc(false, 0, false), ['--strict']);
        const kLow = runHem('render', 'kick_low', kickSrc(false, -80, true), ['--strict']);
        const kMuted = runHem('render', 'kick_muted', kickSrc(true, -80, true), ['--strict']);
        assert.ok(kRef.ok && kLow.ok && kMuted.ok);
        const kRefLR = splitStereo(kRef.wav.samples);
        const kLowLR = splitStereo(kLow.wav.samples);
        const kMutedLR = splitStereo(kMuted.wav.samples);
        const kLowL = kLowLR.L.map(unlimit);
        const kickModel = sidechainModel(kRefLR.R.map(unlimit), dcTargetQ[0], DEPTH_EFF, relC);
        const kickErr = maxDiff(kLowL, kickModel.out).max;
        const kickMinL = Math.min(...kLowL);
        const kickMutedDiff = maxDiff(kMutedLR.L, kRefLR.L).max;
        check('native_synth_kick_silent_fader_trigger', kickErr <= 2 * LSB && kickMinL < 0.06 && kickMutedDiff === 0 && Math.max(...kLowLR.R.map(Math.abs)) <= 4 * LSB, {
          minTargetPreLim: round(kickMinL),
          maxKeyLeakOut: round(Math.max(...kLowLR.R.map(Math.abs)), 7),
          modelMaxErrLsb: Math.round(kickErr * 32768),
          mutedKeyDiffLsb: Math.round(kickMutedDiff * 32768),
        });
      }

      // B4. Pre-insert vs post-insert (fader) ducking tap order check
      {
        const relC = releaseCoeff(0.02);
        const keyCleanSrc = buildScript({
          channelsJs:
            samplerChan('target', 'dc_target.wav', { pan: -1, sc: { source: 'key', depth: DEPTH, release: 0.02 } }) +
            '\n' +
            samplerChan('key', 'dc_key.wav', { pan: 1, gainDb: 0, drive: 0 }),
          notesJs: `.notes('target',[{beat:0,dur:4,midi:69,vel:1}]).notes('key',[{beat:0,dur:4,midi:69,vel:1}])`,
        });
        const keyDrivenSrc = buildScript({
          channelsJs:
            samplerChan('target', 'dc_target.wav', { pan: -1, sc: { source: 'key', depth: DEPTH, release: 0.02 } }) +
            '\n' +
            samplerChan('key', 'dc_key.wav', { pan: 1, gainDb: -80, drive: 1.0 }),
          notesJs: `.notes('target',[{beat:0,dur:4,midi:69,vel:1}]).notes('key',[{beat:0,dur:4,midi:69,vel:1}])`,
        });
        const targetDrivenSrc = buildScript({
          channelsJs:
            samplerChan('target', 'dc_target_drive.wav', { pan: -1, drive: 1.0, sc: { source: 'key', depth: DEPTH, release: 0.02 } }) +
            '\n' +
            samplerChan('key', 'dc_key.wav', { pan: 1, gainDb: -80 }),
          notesJs: `.notes('target',[{beat:0,dur:4,midi:69,vel:1}]).notes('key',[{beat:0,dur:4,midi:69,vel:1}])`,
        });

        const kc = runHem('render', 'tap_kc', keyCleanSrc, ['--strict']);
        const kd = runHem('render', 'tap_kd', keyDrivenSrc, ['--strict']);
        const td = runHem('render', 'tap_td', targetDrivenSrc, ['--strict']);
        assert.ok(kc.ok && kd.ok && td.ok);

        const keyTapDiff = maxDiff(splitStereo(kc.wav.samples).L, splitStereo(kd.wav.samples).L).max;
        const tdRawL = splitStereo(td.wav.samples).L;
        const tdL = tdRawL.map(unlimit);
        const softLimit = (x) => Math.max(-0.98, Math.min(0.98, x / (1 + 0.35 * Math.abs(x))));
        const scUnit = sidechainModel(dcKeyQ, 1.0, DEPTH_EFF, relC).out;
        const postInsert = new Float32Array(FRAMES);
        const postInsertLim = new Float32Array(FRAMES);
        const preInsert = new Float32Array(FRAMES);
        const satConst = saturateInsert(dcTargetDriveQ[0], 1.0, 0.5);
        for (let i = 0; i < FRAMES; i++) {
          postInsert[i] = satConst * scUnit[i];
          postInsertLim[i] = softLimit(postInsert[i]);
          preInsert[i] = saturateInsert(dcTargetDriveQ[0] * scUnit[i], 1.0, 0.5);
        }
        const diffPostLim = maxDiff(tdRawL, postInsertLim);
        const diffPre = maxDiff(tdL, preInsert);

        check('native_tap_order_key_pre_insert_target_fader', keyTapDiff === 0 && diffPostLim.max <= 2 * LSB && diffPre.max > 0.05, {
          keyPreInsertDiffLsb: Math.round(keyTapDiff * 32768),
          targetDiffVsPostInsertLimLsb: Math.round(diffPostLim.max * 32768),
          targetDiffVsPreInsert: round(diffPre.max),
          targetRmsDiffVsPreInsert: round(diffPre.rms),
        });

      }

      // B5. Native sidechain + automation boundary click & block/page continuity check
      {
        const relC = releaseCoeff(0.02);
        const stepFrame = 12000; // bar 0.25 @ 240 BPM
        const rampStart = 18000; // bar 0.375
        const rampEnd = 24000;   // bar 0.5 (6000 frames, crosses 128-frame & 4096-frame boundaries)
        const comboSrc = buildScript({
          channelsJs:
            samplerChan('target', 'dc_target.wav', { pan: -1, gainDb: -6, sc: { source: 'key', depth: DEPTH, release: 0.02 } }) +
            '\n' +
            samplerChan('key', 'dc_key.wav', { pan: 1, gainDb: -80 }),
          notesJs: `.notes('target',[{beat:0,dur:4,midi:69,vel:1}]).notes('key',[{beat:0,dur:4,midi:69,vel:1}])`,
          autoJs: `p.automate('target.gainDb', [{ bar: 0, val: -6 }, { bar: 0.25, val: 0, curve: 'step' }, { bar: 0.375, val: 0, curve: 'step' }, { bar: 0.5, val: -6, curve: 'linear' }]);`,
        });
        const comboRes = runHem('render', 'combo_auto', comboSrc, ['--strict']);
        assert.ok(comboRes.ok, comboRes.error);
        const comboL = splitStereo(comboRes.wav.samples).L.map(unlimit);
        const scUnit = sidechainModel(dcKeyQ, 1.0, DEPTH_EFF, relC).out;
        const gLow = Math.pow(10, -6 / 20);
        const comboModel = new Float32Array(FRAMES);
        for (let i = 0; i < FRAMES; i++) {
          let g = gLow;
          if (i >= stepFrame && i < rampStart) g = 1.0;
          else if (i >= rampStart && i < rampEnd) g = 1.0 + ((gLow - 1.0) * (i - rampStart)) / (rampEnd - rampStart);
          else if (i >= rampEnd) g = gLow;
          comboModel[i] = dcTargetQ[0] * g * scUnit[i];
        }
        const comboErr = maxDiff(comboL, comboModel);
        const stepJump = Math.abs(comboL[stepFrame] - comboL[stepFrame - 1]);
        const rampMaxJ = maxJump(comboL, rampStart, rampEnd + 1);
        let maxPageJump = 0;
        for (let pg = 4096; pg < FRAMES; pg += 4096) {
          const j = Math.abs(comboL[pg] - comboL[pg - 1]);
          if (j > maxPageJump) maxPageJump = j;
        }
        check('native_sidechain_automation_boundaries', comboErr.max <= 2 * LSB && stepJump > 0.1 && rampMaxJ.max < 0.001 && maxPageJump < 0.002, {
          comboModelMaxErrLsb: Math.round(comboErr.max * 32768),
          stepJumpAt12000: round(stepJump),
          rampMaxJump: round(rampMaxJ.max),
          maxPageBoundaryJump: round(maxPageJump),
        });
      }
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }

  report.failedCount = failures.length;
  if (jsonOut) {
    fs.mkdirSync(path.dirname(path.resolve(jsonOut)), { recursive: true });
    fs.writeFileSync(jsonOut, JSON.stringify(report, null, 2) + '\n');
  }

  const total = Object.keys(report.checks).length;
  console.log(`\nSummary: ${total - failures.length}/${total} checks passed.`);
  if (failures.length > 0) {
    console.error('Failed checks:', failures.map((f) => f.name).join(', '));
    process.exit(1);
  }
}

main();
