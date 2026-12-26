#!/usr/bin/env node
// Issue #7 benchmark: cold and warm serial runs for synth, sampler, and bus workloads.
// Generates synthetic PCM16 WAVs only; isolates TMPDIR, socket, and sample root.
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..', '..');

const SAMPLE_RATE = 48000;
const LOAD_RATIO_THRESHOLD = 0.75;
const MAX_UNIX_SOCK_BYTES = 100;

function parseIntEnv(name, fallback, min, max) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  if (!/^\d+$/.test(raw)) {
    throw new Error(`${name} must be an integer in [${min}, ${max}], got ${JSON.stringify(raw)}`);
  }
  const n = Number.parseInt(raw, 10);
  if (!Number.isSafeInteger(n) || n < min || n > max) {
    throw new Error(`${name} must be in [${min}, ${max}], got ${raw}`);
  }
  return n;
}

function sha256Hex(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function median(values) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function round(val, digits = 3) {
  if (val === null || val === undefined || !Number.isFinite(val)) return null;
  const p = 10 ** digits;
  return Math.round(val * p) / p;
}

function stats(values, digits = 3) {
  return {
    median: round(median(values), digits),
    min: round(Math.min(...values), digits),
    max: round(Math.max(...values), digits),
    samples: values.map((v) => round(v, digits)),
  };
}

function execText(bin, args, opts = {}) {
  const res = spawnSync(bin, args, {
    encoding: 'utf8',
    shell: false,
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: opts.timeout ?? 60_000,
    ...opts,
  });
  if (res.error) throw new Error(`${bin} ${args.join(' ')} failed: ${res.error.message}`);
  if (res.signal) throw new Error(`${bin} ${args.join(' ')} killed by signal ${res.signal}`);
  if (res.status !== 0) {
    const msg = [res.stderr, res.stdout].filter(Boolean).join('\n').trim();
    throw new Error(`${bin} ${args.join(' ')} exited ${res.status}${msg ? `\n${msg}` : ''}`);
  }
  return (res.stdout || '').trim();
}

function getClkTck() {
  try {
    const raw = execText('getconf', ['CLK_TCK'], { timeout: 5000 });
    const n = Number.parseInt(raw, 10);
    if (Number.isSafeInteger(n) && n > 0) return n;
  } catch {}
  return 100;
}

function getGitInfo() {
  const cwd = REPO_ROOT;
  try {
    const commit = execText('git', ['rev-parse', 'HEAD'], { cwd, timeout: 5000 });
    const shortCommit = execText('git', ['rev-parse', '--short', 'HEAD'], { cwd, timeout: 5000 });
    const branch = execText('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd, timeout: 5000 });
    const status = execText('git', ['status', '--porcelain'], { cwd, timeout: 5000 });
    return { commit, shortCommit, branch, dirty: status.length > 0 };
  } catch (err) {
    return { commit: 'unknown', shortCommit: 'unknown', branch: 'unknown', dirty: null, error: err.message };
  }
}

function readHostLoad(cpus) {
  let load1 = os.loadavg()[0];
  let load5 = os.loadavg()[1];
  let load15 = os.loadavg()[2];
  let runningTasks = null;
  let totalTasks = null;
  try {
    const parts = fs.readFileSync('/proc/loadavg', 'utf8').trim().split(/\s+/);
    if (parts.length >= 4) {
      load1 = Number.parseFloat(parts[0]);
      load5 = Number.parseFloat(parts[1]);
      load15 = Number.parseFloat(parts[2]);
      const [r, t] = parts[3].split('/');
      runningTasks = Number.parseInt(r, 10);
      totalTasks = Number.parseInt(t, 10);
    }
  } catch {}
  const loadRatio1 = cpus > 0 ? load1 / cpus : null;
  const loadRatio5 = cpus > 0 ? load5 / cpus : null;
  return {
    timestamp: new Date().toISOString(),
    load1: round(load1, 2),
    load5: round(load5, 2),
    load15: round(load15, 2),
    loadRatio1: round(loadRatio1, 2),
    loadRatio5: round(loadRatio5, 2),
    runningTasks,
    totalTasks,
    freeMemMiB: Math.round(os.freemem() / (1024 * 1024)),
    flagged: loadRatio1 !== null && loadRatio1 > LOAD_RATIO_THRESHOLD,
  };
}

function topCpuProcesses() {
  try {
    const out = execText('ps', ['-eo', 'pid,pcpu,comm', '--sort=-pcpu'], { timeout: 5000 });
    return out
      .split('\n')
      .slice(1, 7)
      .map((line) => line.trim())
      .filter(Boolean);
  } catch {
    return [];
  }
}

function getHardwareInfo(clkTck) {
  let kernel = os.release();
  try {
    kernel = execText('uname', ['-srmo'], { timeout: 5000 });
  } catch {}
  let cpuModel = os.cpus()[0]?.model || 'unknown';
  try {
    const cpuinfo = fs.readFileSync('/proc/cpuinfo', 'utf8');
    const match = cpuinfo.match(/^model name\s*:\s*(.+)$/m);
    if (match) cpuModel = match[1].trim();
  } catch {}
  if (cpuModel === 'unknown' || cpuModel === '') {
    try {
      const lscpu = execText('lscpu', [], { timeout: 5000 });
      const match = lscpu.match(/^Model name:\s*(.+)$/m);
      if (match) cpuModel = match[1].trim();
    } catch {}
  }
  return {
    platform: process.platform,
    arch: process.arch,
    kernel,
    cpuModel,
    cpus: os.cpus().length,
    totalMemMiB: Math.round(os.totalmem() / (1024 * 1024)),
    node: process.version,
    clkTck,
    cpuTickMs: round(1000 / clkTck, 3),
  };
}

// Read daemon CPU ticks and kernel peak RSS (VmHWM in KiB).
function readProcMetrics(pid) {
  const statRaw = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
  const endParen = statRaw.lastIndexOf(')');
  if (endParen === -1) throw new Error(`malformed /proc/${pid}/stat`);
  const fields = statRaw.slice(endParen + 2).trim().split(/\s+/);
  // After comm: index 0 is state (field 3), 11 is utime (field 14), 12 is stime (field 15).
  const utime = Number.parseInt(fields[11], 10);
  const stime = Number.parseInt(fields[12], 10);
  const statusRaw = fs.readFileSync(`/proc/${pid}/status`, 'utf8');
  const hwmMatch = statusRaw.match(/^VmHWM:\s+(\d+)\s+kB$/m);
  const rssMatch = statusRaw.match(/^VmRSS:\s+(\d+)\s+kB$/m);
  const [runtimeNs, waitNs] = fs.readFileSync(`/proc/${pid}/schedstat`, 'utf8')
    .trim().split(/\s+/).map(BigInt);
  return {
    runtimeNs, waitNs,
    utimeTicks: utime,
    stimeTicks: stime,
    peakRssKiB: hwmMatch ? Number.parseInt(hwmMatch[1], 10) : null,
    rssKiB: rssMatch ? Number.parseInt(rssMatch[1], 10) : null,
  };
}

function writeMonoPcm16Wav(filePath, samples, sr = SAMPLE_RATE) {
  const dataBytes = samples.length * 2;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write('WAVEfmt ', 8, 'ascii');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sr, 24);
  buf.writeUInt32LE(sr * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(dataBytes, 40);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    buf.writeInt16LE(Math.round(s * 32767), 44 + i * 2);
  }
  fs.writeFileSync(filePath, buf);
}

// Deterministic synthetic PCM16 WAV fixtures (no external or private recordings).
function generateSyntheticSamples(sampleRoot) {
  fs.mkdirSync(sampleRoot, { recursive: true });
  const nTone = SAMPLE_RATE; // 1.0 s
  const makeTone = (freq, phaseOffset, decayRate) => {
    const out = new Float32Array(nTone);
    for (let i = 0; i < nTone; i++) {
      const t = i / SAMPLE_RATE;
      const attack = Math.min(1, t / 0.008);
      const env = attack * Math.exp(-t * decayRate);
      const w = 2 * Math.PI * freq * t + phaseOffset;
      const sig = 0.55 * Math.sin(w) + 0.25 * Math.sin(2 * w) + 0.12 * Math.sin(3 * w) + 0.06 * Math.sin(4 * w);
      out[i] = sig * env;
    }
    return out;
  };
  writeMonoPcm16Wav(path.join(sampleRoot, 'tone_low.wav'), makeTone(220, 0.0, 2.5));
  writeMonoPcm16Wav(path.join(sampleRoot, 'tone_high.wav'), makeTone(440, 0.0, 3.0));
  writeMonoPcm16Wav(path.join(sampleRoot, 'tone_alt.wav'), makeTone(440, 0.9, 3.4));

  // Synthetic decaying noise impulse response (0.25 s = 12,000 frames @ 48 kHz).
  let seed = 0x13579bdf >>> 0;
  const nextRand = () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return (seed / 0xffffffff) * 2 - 1;
  };
  const nIr = Math.floor(SAMPLE_RATE * 0.25);
  const ir = new Float32Array(nIr);
  let lp = 0;
  for (let i = 0; i < nIr; i++) {
    const t = i / SAMPLE_RATE;
    const env = i === 0 ? 1.0 : Math.exp(-t * 16.0);
    lp = 0.72 * lp + 0.28 * nextRand();
    ir[i] = i === 0 ? 0.65 : lp * env * 0.5;
  }
  writeMonoPcm16Wav(path.join(sampleRoot, 'ir_short.wav'), ir);
}

// Parse WAV PCM16 header and return checksum of raw PCM payload plus metadata.
function inspectWav(wavPath) {
  const buf = fs.readFileSync(wavPath);
  if (buf.length < 44) throw new Error(`WAV too short: ${wavPath} (${buf.length} bytes)`);
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error(`Invalid WAV header: ${wavPath}`);
  }
  const channels = buf.readUInt16LE(22);
  const sampleRate = buf.readUInt32LE(24);
  const bitsPerSample = buf.readUInt16LE(34);
  const dataId = buf.toString('ascii', 36, 40);
  const dataBytes = buf.readUInt32LE(40);
  if (dataId !== 'data' || 44 + dataBytes !== buf.length) {
    throw new Error(`Unexpected WAV chunk layout in ${wavPath}`);
  }
  const pcm = buf.subarray(44);
  return {
    wavBytes: buf.length,
    channels,
    sampleRate,
    bitsPerSample,
    frames: dataBytes / (channels * (bitsPerSample / 8)),
    pcmSha256: sha256Hex(pcm),
  };
}

function makeWorkloads(bars) {
  const reps2 = Math.max(1, Math.floor(bars / 2));
  const reps4 = Math.max(1, Math.floor(bars / 4));
  const actualBars = reps4 >= 1 && bars % 4 === 0 ? bars : bars;
  const clip4 = bars % 4 === 0 ? `{ bar: 0, repeat: ${reps4} }` : `{ bar: 0, repeat: 1 }`;
  const clip2 = bars % 2 === 0 ? `{ bar: 0, repeat: ${reps2} }` : `{ bar: 0, repeat: 1 }`;

  const synth = (masterGainDb = -0.1) => `// @hemiola 2
const p = daw.project({ title: 'Issue7 Synth', tempo: 120, bars: ${actualBars}, master: { gainDb: ${masterGainDb} } })
p.channel('kick', { synth: 'kick', gainDb: -6, cutoff: 3200 })
p.channel('hat', { synth: 'hat', gainDb: -12 })
p.channel('bass', { preset: 'acid_bass', gainDb: -7, cutoff: 1200, resonance: 0.45, attack: 0.005, release: 0.18 })
p.channel('pad', {
  preset: 'va_pad', gainDb: -12, attack: 0.18, decay: 0.5, sustain: 0.65, release: 0.8,
  filterMode: 'lowpass', resonance: 0.35, autoPan: { rateHz: 0.5, depth: 0.45 },
  unison: { voices: 3, detuneCents: 10, spread: 0.65 }
})
p.channel('lead', { preset: 'fm_lead', gainDb: -10, attack: 0.01, release: 0.35, cutoff: 4200, delay: 0.25, delayFeedback: 0.32, delayMix: 0.22 })
p.pattern('drums', { bars: 2 })
  .steps('kick', 'x...x...x...x...x...x...x...x...', { dur: 0.25 })
  .steps('hat', '..x...x...x..xx...x...x...x..xx.', { dur: 0.08, vel: 0.8 })
p.pattern('bass', { bars: 2 }).notes('bass', [
  { beat: 0, dur: 0.5, note: 'c2', vel: 0.9 }, { beat: 1, dur: 0.5, note: 'c2', vel: 0.75 },
  { beat: 2, dur: 0.5, note: 'eb2', vel: 0.85 }, { beat: 3, dur: 0.5, note: 'g2', vel: 0.8 },
  { beat: 4, dur: 0.5, note: 'ab1', vel: 0.9 }, { beat: 5, dur: 0.5, note: 'ab1', vel: 0.75 },
  { beat: 6, dur: 0.5, note: 'bb1', vel: 0.85 }, { beat: 7, dur: 0.5, note: 'd2', vel: 0.8 }
])
p.pattern('pad', { bars: 4 }).fromStrudel('pad', strudel.note('[c3,g3,bb3] [ab2,eb3,g3] [eb2,bb2,g3] [bb2,f3,d4]'))
p.pattern('lead', { bars: 4 }).fromStrudel('lead', strudel.note('g4 bb4 c5 eb5 d5 c5 bb4 g4').gain('0.85 0.7 0.9 0.75 0.85 0.7 0.8 0.7'))
p.clip('drums', ${clip2})
p.clip('bass', ${clip2})
p.clip('pad', ${clip4})
p.clip('lead', ${clip4})
p.automateCurve('pad.cutoff', { bar: 0, val: 600 }, { bar: ${actualBars}, val: 2800 }, [900, 2600], 16)
`;

  const sampler = (masterGainDb = -0.1) => `// @hemiola 2
const p = daw.project({ title: 'Issue7 Sampler', tempo: 120, bars: ${actualBars}, master: { gainDb: ${masterGainDb} } })
p.channel('keys', {
  preset: 'epiano', gainDb: -8,
  sampler: {
    gain: 0.9, attack: 0.005, release: 0.12,
    zones: [
      { file: 'tone_low.wav', root: 57, high: 63 },
      { file: 'tone_high.wav', root: 69, low: 64, minVelocity: 0.0, maxVelocity: 0.75, loop: true, loopStart: 2400, pingPong: true },
      { file: 'tone_high.wav', root: 69, low: 64, minVelocity: 0.75, maxVelocity: 1.0, roundRobin: 1 },
      { file: 'tone_alt.wav', root: 69, low: 64, minVelocity: 0.75, maxVelocity: 1.0, roundRobin: 1 }
    ]
  },
  expression: { articulation: 'legato', phraseBeats: 8, arc: 0.14, vibratoCents: 10, vibratoHz: 5.1, vibratoDelayMs: 120 }
})
p.channel('pluck', {
  preset: 'epiano', gainDb: -10, pan: 0.25,
  sampler: { gain: 0.85, attack: 0.003, release: 0.18, zones: [{ file: 'tone_high.wav', root: 69 }] },
  convolution: { ir: 'ir_short.wav', mix: 0.22 }
})
p.channel('bass', {
  preset: 'epiano', gainDb: -7, pan: -0.15,
  sampler: { gain: 0.95, attack: 0.004, release: 0.09, zones: [{ file: 'tone_low.wav', root: 57 }] }
})
p.pattern('keys', { bars: 2 }).notes('keys', [
  { beat: 0, dur: 1.2, note: 'a3', vel: 0.7 }, { beat: 1, dur: 1.0, note: 'c4', vel: 0.65 },
  { beat: 2, dur: 0.9, note: 'e4', vel: 0.85 }, { beat: 3, dur: 0.9, note: 'g4', vel: 0.88 },
  { beat: 4, dur: 1.2, note: 'f3', vel: 0.68 }, { beat: 5, dur: 1.0, note: 'a4', vel: 0.9 },
  { beat: 6, dur: 0.9, note: 'c5', vel: 0.82 }, { beat: 7, dur: 0.9, note: 'e4', vel: 0.72 }
])
p.pattern('pluck', { bars: 2 }).notes('pluck', [
  { beat: 0.5, dur: 0.5, note: 'e5', vel: 0.75 }, { beat: 2.5, dur: 0.5, note: 'c5', vel: 0.7 },
  { beat: 4.5, dur: 0.5, note: 'a4', vel: 0.8 }, { beat: 6.5, dur: 0.5, note: 'g4', vel: 0.72 }
])
p.pattern('bass', { bars: 2 }).notes('bass', [
  { beat: 0, dur: 1.5, note: 'a2', vel: 0.9 }, { beat: 2, dur: 1.5, note: 'c3', vel: 0.85 },
  { beat: 4, dur: 1.5, note: 'f2', vel: 0.9 }, { beat: 6, dur: 1.5, note: 'g2', vel: 0.85 }
])
p.clip('keys', ${clip2})
p.clip('pluck', ${clip2})
p.clip('bass', ${clip2})
`;

  const bus = (masterGainDb = -0.1) => `// @hemiola 2
const p = daw.project({ title: 'Issue7 Bus', tempo: 120, bars: ${actualBars}, master: { gainDb: ${masterGainDb} } })
p.send('verb', { type: 'reverb', decay: 2.2, damp: 0.45 })
p.send('echo', { type: 'delay', timeBeats: 0.75, feedback: 0.35, cutoff: 3000 })
p.send('chorus', { type: 'chorus', rate: 0.8, depth: 0.35, mix: 0.4 })
p.bus('mix_sub', { gainDb: -1.0, insert: { comp: { threshDb: -10, ratio: 2.5 } } })
p.bus('drums', { bus: 'mix_sub', gainDb: -1.5, insert: { cutoff: 9500, drive: 0.15, comp: { threshDb: -12, ratio: 3.0 } } })
p.bus('synths', { bus: 'mix_sub', gainDb: -2.0, pan: -0.05, insert: { cutoff: 4800, drive: 0.1, comp: { threshDb: -14, ratio: 2.2 } } })
p.bus('leads', { bus: 'mix_sub', gainDb: -1.5, pan: 0.08, insert: { cutoff: 6200, comp: { threshDb: -12, ratio: 2.0 } } })
p.channel('kick', { synth: 'kick', bus: 'drums', gainDb: -5, cutoff: 3400 })
p.channel('hat', { synth: 'hat', bus: 'drums', gainDb: -12, sends: { echo: 0.15 } })
p.channel('bass', { synth: 'pluck', bus: 'synths', gainDb: -7, cutoff: 1400, sidechain: { source: 'kick', depth: 0.75, release: 0.18 } })
p.channel('pad', { preset: 'fm_warm_pad', bus: 'synths', gainDb: -11, attack: 0.2, release: 0.8, cutoff: 2200, sends: { verb: 0.38, chorus: 0.3 }, sidechain: { source: 'kick', depth: 0.65, release: 0.22 } })
p.channel('lead', { preset: 'fm_lead', bus: 'leads', gainDb: -10, attack: 0.01, release: 0.4, cutoff: 4200, sends: { echo: 0.25, verb: 0.2 } })
p.channel('arp', { synth: 'pluck', bus: 'leads', gainDb: -12, pan: -0.3, cutoff: 3600, sends: { chorus: 0.25, echo: 0.18 } })
p.pattern('drums', { bars: 2 })
  .steps('kick', 'x...x...x...x...x...x...x...x...', { dur: 0.25 })
  .steps('hat', '..x...x...x..xx...x...x...x..xx.', { dur: 0.08, vel: 0.82 })
p.pattern('bass', { bars: 2 }).notes('bass', [
  { beat: 0, dur: 0.75, note: 'c2', vel: 0.9 }, { beat: 1.5, dur: 0.5, note: 'eb2', vel: 0.75 },
  { beat: 2, dur: 0.75, note: 'g2', vel: 0.85 }, { beat: 3.5, dur: 0.5, note: 'bb1', vel: 0.7 },
  { beat: 4, dur: 0.75, note: 'ab1', vel: 0.9 }, { beat: 5.5, dur: 0.5, note: 'c2', vel: 0.75 },
  { beat: 6, dur: 0.75, note: 'eb2', vel: 0.85 }, { beat: 7.5, dur: 0.5, note: 'bb1', vel: 0.7 }
])
p.pattern('pad', { bars: 4 }).fromStrudel('pad', strudel.note('[c3,g3,bb3,d4] [ab2,eb3,g3,c4] [eb2,bb2,d3,g3] [bb2,f3,a3,d4]'))
p.pattern('lead', { bars: 4 }).fromStrudel('lead', strudel.note('g4 bb4 c5 eb5 d5 c5 bb4 g4').gain('0.85 0.7 0.9 0.75 0.85 0.7 0.8 0.7'))
p.pattern('arp', { bars: 2 }).fromStrudel('arp', strudel.note('c4 eb4 g4 bb4 g4 eb4 c4 bb3'))
p.clip('drums', ${clip2})
p.clip('bass', ${clip2})
p.clip('pad', ${clip4})
p.clip('lead', ${clip4})
p.clip('arp', ${clip2})
p.automate('pad.cutoff', [{ bar: 0, val: 900, curve: 'linear' }, { bar: ${actualBars}, val: 2500, curve: 'exp' }])
p.automate('lead.gain', [{ bar: 0, val: -12 }, { bar: ${actualBars}, val: -8 }])
`;

  return [
    { name: 'synth', description: '5 channels (va_pad unison=3 + autoPan + automateCurve, acid_bass, fm_lead delay, kick, hat); no sampler/buses', build: synth },
    { name: 'sampler', description: '3 synthetic-WAV channels (velocity/round-robin/pingPong loop + vibrato expression + 0.25s IR convolution)', build: sampler },
    { name: 'bus', description: '6 synth channels -> 3 child buses -> mix_sub (cutoff/drive/comp inserts), reverb/delay/chorus sends, sidechain, automation', build: bus },
  ];
}

function rpcCall(sockPath, method, params, timeoutMs = 120_000) {
  return new Promise((resolve, reject) => {
    const id = 1;
    const sock = net.createConnection(sockPath);
    let buf = '';
    let settled = false;
    const finish = (err, val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      sock.destroy();
      if (err) reject(err);
      else resolve(val);
    };
    const timer = setTimeout(() => finish(new Error(`RPC timeout (${method})`)), timeoutMs);
    sock.on('error', (err) => finish(err));
    sock.on('connect', () => {
      sock.write(JSON.stringify({ id, method, params }) + '\n');
    });
    sock.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      const nl = buf.indexOf('\n');
      if (nl === -1) return;
      const line = buf.slice(0, nl).trim();
      let msg;
      try {
        msg = JSON.parse(line);
      } catch (err) {
        return finish(new Error(`Invalid JSON from daemon: ${line.slice(0, 200)}`));
      }
      if (!msg.ok) {
        return finish(new Error(`RPC ${method} failed: ${JSON.stringify(msg.error)}`));
      }
      finish(null, msg.result);
    });
  });
}

function waitForExit(pid, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      process.kill(pid, 0);
    } catch {
      return true;
    }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
  }
  return false;
}

function makeDaemonController(hemBin, env, sockPath) {
  const pidPath = `${sockPath}.pid`;
  let ownedPid = null;

  return {
    start() {
      const out = JSON.parse(execText(hemBin, ['daemon', 'start'], { cwd: env.HEMIOLA_ROOT, env }));
      if (!out.started && !fs.existsSync(pidPath)) {
        throw new Error(`Expected fresh daemon on ${sockPath}, got ${JSON.stringify(out)}`);
      }
      const pid = out.pid ?? Number.parseInt(fs.readFileSync(pidPath, 'utf8').trim(), 10);
      if (!Number.isSafeInteger(pid) || pid <= 0) throw new Error(`Invalid daemon PID: ${pid}`);
      ownedPid = pid;
      return pid;
    },
    stop() {
      if (ownedPid === null) return;
      const pid = ownedPid;
      ownedPid = null;
      try {
        execText(hemBin, ['daemon', 'stop'], { cwd: env.HEMIOLA_ROOT, env, timeout: 10_000 });
      } catch {}
      waitForExit(pid, 5000);
    },
    getPid() {
      return ownedPid;
    },
  };
}

async function timedRpc(sockPath, pid, clkTck, method, params) {
  const before = readProcMetrics(pid);
  const t0 = process.hrtime.bigint();
  const result = await rpcCall(sockPath, method, params);
  const wallMs = Number(process.hrtime.bigint() - t0) / 1e6;
  const after = readProcMetrics(pid);
  const tickMs = 1000 / clkTck;
  return {
    result,
    wallMs,
    mainCpuMs: Number(after.runtimeNs - before.runtimeNs) / 1e6,
    runQueueMs: Number(after.waitNs - before.waitNs) / 1e6,
    cpuUserMs: Math.max(0, after.utimeTicks - before.utimeTicks) * tickMs,
    cpuSysMs: Math.max(0, after.stimeTicks - before.stimeTicks) * tickMs,
    cpuTotalMs: Math.max(0, (after.utimeTicks - before.utimeTicks) + (after.stimeTicks - before.stimeTicks)) * tickMs,
    peakRssKiB: after.peakRssKiB,
  };
}

function summarizeTrials(trials, wavMeta) {
  const checksums = [...new Set(trials.map((t) => t.pcmSha256))];
  return {
    runs: trials.length,
    frames: wavMeta.frames,
    durationSec: round(wavMeta.frames / wavMeta.sampleRate, 3),
    channels: wavMeta.channels,
    sampleRate: wavMeta.sampleRate,
    wavBytes: wavMeta.wavBytes,
    events: trials[0]?.events ?? null,
    pcmSha256: checksums.length === 1 ? checksums[0] : checksums,
    deterministic: checksums.length === 1,
    wallMs: stats(trials.map((t) => t.wallMs)),
    mainCpuMs: stats(trials.map(t => t.mainCpuMs)),
    runQueueMs: stats(trials.map(t => t.runQueueMs)),
    compileMs: stats(trials.map((t) => t.compileMs)),
    engineRenderMs: stats(trials.map((t) => t.engineRenderMs)),
    cpuUserMs: stats(trials.map((t) => t.cpuUserMs)),
    cpuSysMs: stats(trials.map((t) => t.cpuSysMs)),
    cpuTotalMs: stats(trials.map((t) => t.cpuTotalMs)),
    peakRssKiB: stats(trials.map((t) => t.peakRssKiB), 0),
    cachedAll: trials.every((t) => t.cached === true),
    cachedAny: trials.some((t) => t.cached === true),
    premasterReusedAll: trials.every((t) => t.premasterReused === true),
    lastSampleCache: trials[trials.length - 1]?.sampleCache ?? null,
  };
}

async function runWorkload(wl, ctx) {
  const { hemBin, env, sockPath, outDir, scriptDir, runs, clkTck, cpus, daemon } = ctx;
  const loadBefore = readHostLoad(cpus);
  const sessionName = `bench_${wl.name}`;
  const wavPath = path.join(outDir, `${wl.name}.wav`);
  const scriptPath = path.join(scriptDir, `${wl.name}.js`);
  const srcA = wl.build(-0.1);
  const srcB = wl.build(-0.2);
  fs.writeFileSync(scriptPath, srcA);

  // Strict pre-validation (separate from render timing).
  const check = JSON.parse(execText(hemBin, ['check', scriptPath, '--strict'], { cwd: env.HEMIOLA_ROOT, env }));
  if (!check.ok) throw new Error(`${wl.name} failed strict check: ${JSON.stringify(check)}`);

  const coldTrials = [];
  const warmPcmTrials = [];
  const warmPremasterTrials = [];
  const premasterChecksums = new Map();
  let lastWavMeta = null;

  try {
    // Cold runs: fresh daemon per trial so sample, decoded, premaster, and PCM caches start empty.
    for (let i = 0; i < runs; i++) {
      const pid = daemon.start();
      const scriptCall = await timedRpc(sockPath, pid, clkTck, 'session.script', { name: sessionName, source: srcA });
      const renderCall = await timedRpc(sockPath, pid, clkTck, 'session.render', { name: sessionName, out: wavPath });
      const r = renderCall.result;
      if (r.cached !== false) throw new Error(`${wl.name} cold run ${i} unexpectedly hit PCM cache`);
      if (r.premasterReused !== false) throw new Error(`${wl.name} cold run ${i} unexpectedly reused premaster`);
      if (!(r.peak > 0)) throw new Error(`${wl.name} cold run ${i} produced silent audio`);
      lastWavMeta = inspectWav(wavPath);
      coldTrials.push({
        mainCpuMs: renderCall.mainCpuMs,
        runQueueMs: renderCall.runQueueMs,
        wallMs: renderCall.wallMs,
        compileMs: scriptCall.wallMs,
        engineRenderMs: r.renderMs,
        cpuUserMs: renderCall.cpuUserMs,
        cpuSysMs: renderCall.cpuSysMs,
        cpuTotalMs: renderCall.cpuTotalMs,
        peakRssKiB: renderCall.peakRssKiB,
        cached: r.cached,
        premasterReused: r.premasterReused,
        events: r.events,
        sampleCache: r.sampleCache ?? null,
        pcmSha256: lastWavMeta.pcmSha256,
      });

      // Keep the final cold daemon alive to measure warm runs on the populated cache.
      if (i < runs - 1) {
        daemon.stop();
      }
    }

    const warmPid = daemon.getPid();

    // Warm PCM-cache runs: identical render on the same live daemon.
    for (let i = 0; i < runs; i++) {
      const renderCall = await timedRpc(sockPath, warmPid, clkTck, 'session.render', { name: sessionName, out: wavPath });
      const r = renderCall.result;
      if (r.cached !== true) throw new Error(`${wl.name} warm_pcm run ${i} did not hit PCM cache`);
      const wavMeta = inspectWav(wavPath);
      warmPcmTrials.push({
        mainCpuMs: renderCall.mainCpuMs,
        runQueueMs: renderCall.runQueueMs,
        wallMs: renderCall.wallMs,
        compileMs: 0,
        engineRenderMs: r.renderMs,
        cpuUserMs: renderCall.cpuUserMs,
        cpuSysMs: renderCall.cpuSysMs,
        cpuTotalMs: renderCall.cpuTotalMs,
        peakRssKiB: renderCall.peakRssKiB,
        cached: r.cached,
        premasterReused: r.premasterReused,
        events: r.events,
        sampleCache: r.sampleCache ?? null,
        pcmSha256: wavMeta.pcmSha256,
      });
    }

    // Warm premaster runs: alternate static master.gainDb (-0.2 / -0.1) so final PCM cache misses
    // and Blood reuses the stereo pre-master buffer.
    for (let i = 0; i < runs; i++) {
      const variant = i % 2 === 0 ? '-0.2' : '-0.1';
      const src = variant === '-0.2' ? srcB : srcA;
      const scriptCall = await timedRpc(sockPath, warmPid, clkTck, 'session.script', { name: sessionName, source: src });
      const renderCall = await timedRpc(sockPath, warmPid, clkTck, 'session.render', { name: sessionName, out: wavPath });
      const r = renderCall.result;
      if (r.cached !== false) throw new Error(`${wl.name} warm_premaster run ${i} unexpectedly hit PCM cache`);
      if (r.premasterReused !== true) throw new Error(`${wl.name} warm_premaster run ${i} did not reuse premaster`);
      const wavMeta = inspectWav(wavPath);
      if (!premasterChecksums.has(variant)) premasterChecksums.set(variant, new Set());
      premasterChecksums.get(variant).add(wavMeta.pcmSha256);
      warmPremasterTrials.push({
        mainCpuMs: renderCall.mainCpuMs,
        runQueueMs: renderCall.runQueueMs,
        wallMs: renderCall.wallMs,
        compileMs: scriptCall.wallMs,
        engineRenderMs: r.renderMs,
        cpuUserMs: renderCall.cpuUserMs,
        cpuSysMs: renderCall.cpuSysMs,
        cpuTotalMs: renderCall.cpuTotalMs,
        peakRssKiB: renderCall.peakRssKiB,
        cached: r.cached,
        premasterReused: r.premasterReused,
        events: r.events,
        sampleCache: r.sampleCache ?? null,
        pcmSha256: wavMeta.pcmSha256,
      });
    }
  } finally {
    daemon.stop();
  }

  const loadAfter = readHostLoad(cpus);
  const cold = summarizeTrials(coldTrials, lastWavMeta);
  const warmPcm = summarizeTrials(warmPcmTrials, lastWavMeta);
  const warmPremaster = summarizeTrials(warmPremasterTrials, lastWavMeta);
  const premasterDeterministic = [...premasterChecksums.values()].every((s) => s.size === 1);
  warmPremaster.deterministic = premasterDeterministic;
  warmPremaster.pcmSha256ByGain = Object.fromEntries(
    [...premasterChecksums.entries()].map(([k, set]) => [k, [...set]]),
  );

  // Verify warm PCM cache output matches cold render byte-for-byte on PCM payload.
  const pcmMatchesCold = cold.deterministic && warmPcm.deterministic && cold.pcmSha256 === warmPcm.pcmSha256;
  if (!pcmMatchesCold) {
    throw new Error(`${wl.name} PCM checksum mismatch between cold and warm_pcm`);
  }
  if (!premasterDeterministic) {
    throw new Error(`${wl.name} warm_premaster PCM checksum was non-deterministic`);
  }

  return {
    name: wl.name,
    description: wl.description,
    capabilities: check.capabilities,
    pcmMatchesCold,
    hostLoad: {
      before: loadBefore,
      after: loadAfter,
      concurrentLoadFlagged: loadBefore.flagged || loadAfter.flagged,
    },
    cold,
    warmPcm,
    warmPremaster,
  };
}

async function main() {
  const hemBin = path.resolve(process.env.HEM_BIN || path.join(REPO_ROOT, 'rust/target/release/hem'));
  const hemRoot = path.resolve(process.env.HEMIOLA_ROOT || REPO_ROOT);
  const runs = parseIntEnv('RUNS', 5, 1, 50);
  const bars = parseIntEnv('BARS', 8, 1, 32);
  const outJson = process.env.OUT_JSON ? path.resolve(process.env.OUT_JSON) : null;

  if (!fs.existsSync(hemBin)) throw new Error(`HEM_BIN not found: ${hemBin}`);
  fs.accessSync(hemBin, fs.constants.X_OK);

  const tmpBase = process.env.TMPDIR
    ? path.resolve(process.env.TMPDIR)
    : path.join(os.homedir(), '.cache');
  fs.mkdirSync(tmpBase, { recursive: true });
  const workTmp = fs.mkdtempSync(path.join(tmpBase, 'hem7-'));
  const sockPath = path.join(workTmp, 'd.sock');
  if (Buffer.byteLength(sockPath) >= MAX_UNIX_SOCK_BYTES) {
    fs.rmSync(workTmp, { recursive: true, force: true });
    throw new Error(`Socket path too long (${Buffer.byteLength(sockPath)} bytes): ${sockPath}`);
  }
  const sampleRoot = path.join(workTmp, 'samples');
  const outDir = path.join(workTmp, 'out');
  const scriptDir = path.join(workTmp, 'scripts');
  fs.mkdirSync(outDir, { recursive: true });
  fs.mkdirSync(scriptDir, { recursive: true });

  const env = {
    ...process.env,
    HEMIOLA_ROOT: hemRoot,
    TMPDIR: workTmp,
    SB_DAEMON_SOCK: sockPath,
    HEMIOLA_SAMPLES: sampleRoot,
  };

  const clkTck = getClkTck();
  const hardware = getHardwareInfo(clkTck);
  const git = getGitInfo();
  const daemon = makeDaemonController(hemBin, env, sockPath);

  const cleanup = () => {
    daemon.stop();
    fs.rmSync(workTmp, { recursive: true, force: true });
  };
  const onSignal = (sig) => {
    cleanup();
    process.exit(sig === 'SIGINT' ? 130 : 143);
  };
  process.once('SIGINT', onSignal);
  process.once('SIGTERM', onSignal);

  try {
    const engineInfo = JSON.parse(execText(hemBin, ['version'], { cwd: hemRoot, env }));
    const hemBinSha256 = sha256Hex(fs.readFileSync(hemBin));
    generateSyntheticSamples(sampleRoot);

    const loadStart = readHostLoad(hardware.cpus);
    const busyProcessesAtStart = topCpuProcesses();
    const workloads = makeWorkloads(bars);
    const results = [];
    // Run strictly serially: one workload and one daemon at a time.
    for (const wl of workloads) {
      results.push(await runWorkload(wl, { hemBin, env, sockPath, outDir, scriptDir, runs, clkTck, cpus: hardware.cpus, daemon }));
    }
    const loadEnd = readHostLoad(hardware.cpus);

    const concurrentLoadFlagged =
      loadStart.flagged || loadEnd.flagged || results.some((r) => r.hostLoad.concurrentLoadFlagged);

    const report = {
      schema: 'hemiola-issue7-bench-v1',
      timestamp: new Date().toISOString(),
      serial: true,
      config: { runs, bars, sampleRate: SAMPLE_RATE, loadRatioThreshold: LOAD_RATIO_THRESHOLD },
      git,
      binary: { path: path.basename(hemBin), sha256: hemBinSha256, engineInfo: { ...engineInfo, sampleRoot: '<temporary>/samples' } },
      hardware,
      hostLoad: {
        start: loadStart,
        end: loadEnd,
        concurrentLoadFlagged,
        warning: concurrentLoadFlagged
          ? `Concurrent host load detected (load1/cpus exceeded ${LOAD_RATIO_THRESHOLD}: start=${loadStart.load1}/${hardware.cpus}, end=${loadEnd.load1}/${hardware.cpus}). Wall times may be inflated.`
          : null,
        busyProcessesAtStart,
      },
      limitations: [
        `CPU time is derived from /proc/<pid>/stat utime+stime ticks (CLK_TCK=${clkTck}, ${round(1000 / clkTck, 2)} ms resolution); sub-tick warm runs may quantize to 0 ms.`,
        'Peak RSS is daemon kernel VmHWM (KiB) across the process lifetime; warm modes share the cold daemon process so VmHWM reflects the high-water mark reached through that phase.',
        'warm_pcm includes NDJSON Unix-socket RPC plus full WAV write (not just cache lookup).',
        'warm_premaster alternates static master.gainDb (-0.2/-0.1) to bypass the final PCM cache while reusing the stereo pre-master buffer; compileMs is reported separately.',
        'Standalone CLI (hem render) process spawn overhead is excluded; this benchmark isolates the warm-daemon RPC path.',
      ],
      workloads: results,
    };

    const jsonText = JSON.stringify(report, null, 2);
    if (outJson) {
      fs.mkdirSync(path.dirname(outJson), { recursive: true });
      fs.writeFileSync(outJson, jsonText + '\n');
    }
    console.log(jsonText);
  } finally {
    process.removeListener('SIGINT', onSignal);
    process.removeListener('SIGTERM', onSignal);
    cleanup();
  }
}

main().catch((err) => {
  console.error(`issue-7 bench failed: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
});
