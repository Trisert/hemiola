#!/usr/bin/env bun
// Synchronized, loudness-matched listening variant builder with real pre-roll.
// Uses `hem analyze` (via HEM_BIN, default "hem") to measure LUFS, clipping,
// and estimated true peak. Preserves source files and refuses overwrites.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  closeSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readSync,
  rmdirSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const MIN_SAMPLE_RATE = 4000;
const MAX_SAMPLE_RATE = 384000;
const DEFAULT_PREROLL_SEC = 5;
const DEFAULT_MAX_LUFS_DIFF = 0.3;
const DEFAULT_MAX_TRUE_PEAK_DB = -0.1;
// `hem analyze` rounds integratedLoudnessLufs to 2 decimals; each reading has
// up to ±0.005 LU rounding error, so pairwise spread may exceed reported diff by 0.01 LU.
const LUFS_ROUNDING_HALF_STEP = 0.005;
const LUFS_ROUNDING_MARGIN = 2 * LUFS_ROUNDING_HALF_STEP;
const LABEL_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

export function parseArgs(argv) {
  const opts = {
    variants: [],
    startSec: null,
    endSec: null,
    durationSec: null,
    outDir: null,
    prerollSec: DEFAULT_PREROLL_SEC,
    targetLufs: null,
    maxLufsDiff: DEFAULT_MAX_LUFS_DIFF,
    maxTruePeakDb: DEFAULT_MAX_TRUE_PEAK_DB,
    emitMono: false,
    json: false,
    help: false,
  };

  function needValue(flag, i) {
    if (i + 1 >= argv.length) throw new Error(`Missing value for ${flag}`);
    return argv[i + 1];
  }

  function parseFinite(flag, raw) {
    const val = Number(raw);
    if (!Number.isFinite(val)) throw new Error(`Invalid numeric value for ${flag}: ${raw}`);
    return val;
  }

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      opts.help = true;
    } else if (arg === '--variant' || arg === '-v') {
      const spec = needValue(arg, i);
      i += 1;
      const eq = spec.indexOf('=');
      if (eq <= 0 || eq === spec.length - 1) {
        throw new Error(`Invalid --variant specification "${spec}"; expected <label>=<path.wav>`);
      }
      const label = spec.slice(0, eq);
      const filePath = spec.slice(eq + 1);
      if (!LABEL_RE.test(label)) {
        throw new Error(`Invalid variant label "${label}"; use [A-Za-z0-9][A-Za-z0-9._-]{0,63}`);
      }
      opts.variants.push({ label, path: resolve(filePath) });
    } else if (arg === '--start') {
      opts.startSec = parseFinite(arg, needValue(arg, i));
      i += 1;
    } else if (arg === '--end') {
      opts.endSec = parseFinite(arg, needValue(arg, i));
      i += 1;
    } else if (arg === '--duration') {
      opts.durationSec = parseFinite(arg, needValue(arg, i));
      i += 1;
    } else if (arg === '--out' || arg === '-o') {
      opts.outDir = resolve(needValue(arg, i));
      i += 1;
    } else if (arg === '--preroll') {
      opts.prerollSec = parseFinite(arg, needValue(arg, i));
      i += 1;
    } else if (arg === '--target-lufs') {
      opts.targetLufs = parseFinite(arg, needValue(arg, i));
      i += 1;
    } else if (arg === '--max-lufs-diff') {
      opts.maxLufsDiff = parseFinite(arg, needValue(arg, i));
      i += 1;
    } else if (arg === '--max-true-peak-db') {
      opts.maxTruePeakDb = parseFinite(arg, needValue(arg, i));
      i += 1;
    } else if (arg === '--emit-mono') {
      opts.emitMono = true;
    } else if (arg === '--json') {
      opts.json = true;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  if (opts.help) return opts;

  if (opts.variants.length < 2) {
    throw new Error('At least two --variant <label>=<path.wav> inputs are required');
  }
  const seen = new Set();
  for (const v of opts.variants) {
    if (seen.has(v.label)) throw new Error(`Duplicate variant label: ${v.label}`);
    seen.add(v.label);
  }
  if (!opts.outDir) throw new Error('Missing required --out <dir>');
  if (opts.startSec === null || opts.startSec < 0) {
    throw new Error('Missing or invalid --start <sec> (must be >= 0)');
  }
  if ((opts.endSec === null) === (opts.durationSec === null)) {
    throw new Error('Provide exactly one of --end <sec> or --duration <sec>');
  }
  if (opts.durationSec !== null && opts.durationSec <= 0) {
    throw new Error('--duration <sec> must be > 0');
  }
  if (opts.endSec !== null && opts.endSec <= opts.startSec) {
    throw new Error('--end <sec> must be > --start <sec>');
  }
  if (opts.prerollSec < 0) {
    throw new Error('--preroll <sec> must be >= 0');
  }
  if (opts.maxLufsDiff <= 0) {
    throw new Error('--max-lufs-diff <lu> must be > 0');
  }
  if (opts.targetLufs !== null && opts.targetLufs > 0) {
    throw new Error('--target-lufs <lufs> must be <= 0');
  }

  return opts;
}

export function printUsage() {
  return [
    'Usage:',
    '  bun tests/issue-18/listening-variants.mjs \\',
    '    --variant <label>=<path.wav> --variant <label>=<path.wav> [--variant ...] \\',
    '    --start <sec> (--duration <sec> | --end <sec>) \\',
    '    --out <dir> \\',
    '    [--preroll <sec>]           Default: 5 (real audio before --start)',
    '    [--target-lufs <lufs>]      Default: quietest variant LUFS (no boost)',
    '    [--max-lufs-diff <lu>]      Default: 0.3 (strictly < limit via hem analyze)',
    '    [--max-true-peak-db <dbtp>] Default: -0.1 (reject clipped or over-ceiling)',
    '    [--emit-mono]               Also emit mono fold-down WAVs for stereo inputs',
    '    [--json]                    Print manifest JSON to stdout',
    '',
    'Environment:',
    '  HEM_BIN   Path to hem binary (default: "hem")',
    '  TMPDIR    Base directory for staging files before commit',
  ].join('\n');
}

function sha256File(filePath) {
  const hash = createHash('sha256');
  const fd = openSync(filePath, 'r');
  try {
    const buf = Buffer.allocUnsafe(64 * 1024);
    while (true) {
      const n = readSync(fd, buf, 0, buf.length, null);
      if (n === 0) break;
      hash.update(buf.subarray(0, n));
    }
  } finally {
    closeSync(fd);
  }
  return hash.digest('hex');
}

function readExact(fd, len, position) {
  const buf = Buffer.allocUnsafe(len);
  let off = 0;
  while (off < len) {
    const n = readSync(fd, buf, off, len - off, position + off);
    if (n === 0) throw new Error('Truncated WAV file');
    off += n;
  }
  return buf;
}

export function parseWavHeader(filePath) {
  const st = statSync(filePath);
  if (!st.isFile()) throw new Error(`Not a regular file: ${filePath}`);
  const fileLen = st.size;
  if (fileLen < 12) throw new Error(`Not a WAV file (too short): ${filePath}`);

  const fd = openSync(filePath, 'r');
  try {
    const head = readExact(fd, 12, 0);
    if (head.toString('ascii', 0, 4) !== 'RIFF' || head.toString('ascii', 8, 12) !== 'WAVE') {
      throw new Error(`Not a RIFF/WAVE file: ${filePath}`);
    }
    const riffEnd = 8 + head.readUInt32LE(4);
    if (riffEnd < 12 || riffEnd > fileLen) {
      throw new Error(`Truncated WAV RIFF chunk: ${filePath}`);
    }

    let pos = 12;
    let fmt = null;
    let data = null;

    while (pos < riffEnd) {
      if (riffEnd - pos < 8) {
        throw new Error(`Truncated WAV chunk header: ${filePath}`);
      }
      const ch = readExact(fd, 8, pos);
      const id = ch.toString('ascii', 0, 4);
      const size = ch.readUInt32LE(4);
      const body = pos + 8;
      const end = body + size;
      const padded = end + (size % 2);
      if (padded > riffEnd) {
        throw new Error(`Truncated WAV chunk "${id}": ${filePath}`);
      }
      if (id === 'fmt ') {
        if (size < 16) throw new Error(`Truncated WAV fmt chunk: ${filePath}`);
        const b = readExact(fd, 16, body);
        fmt = {
          audioFormat: b.readUInt16LE(0),
          channels: b.readUInt16LE(2),
          sampleRate: b.readUInt32LE(4),
          byteRate: b.readUInt32LE(8),
          blockAlign: b.readUInt16LE(12),
          bitsPerSample: b.readUInt16LE(14),
        };
      } else if (id === 'data' && data === null) {
        data = { offset: body, size };
      }
      pos = padded;
    }

    if (!fmt || !data) throw new Error(`WAV missing fmt or data chunk: ${filePath}`);
    if (fmt.audioFormat !== 1 || fmt.bitsPerSample !== 16) {
      throw new Error(`Only PCM16 WAV supported: ${filePath}`);
    }
    if (fmt.channels !== 1 && fmt.channels !== 2) {
      throw new Error(`Only mono or stereo WAV supported: ${filePath}`);
    }
    if (fmt.sampleRate < MIN_SAMPLE_RATE || fmt.sampleRate > MAX_SAMPLE_RATE) {
      throw new Error(
        `Unsupported sample rate ${fmt.sampleRate} Hz (${MIN_SAMPLE_RATE}..${MAX_SAMPLE_RATE}): ${filePath}`,
      );
    }
    const expectedAlign = fmt.channels * 2;
    if (fmt.blockAlign !== expectedAlign || fmt.byteRate !== fmt.sampleRate * expectedAlign) {
      throw new Error(`Invalid WAV blockAlign/byteRate: ${filePath}`);
    }
    if (data.size % expectedAlign !== 0) {
      throw new Error(`WAV data not aligned to complete frames: ${filePath}`);
    }
    const frames = data.size / expectedAlign;
    return {
      path: filePath,
      channels: fmt.channels,
      sampleRate: fmt.sampleRate,
      blockAlign: fmt.blockAlign,
      dataOffset: data.offset,
      dataSize: data.size,
      frames,
      durationSec: frames / fmt.sampleRate,
    };
  } finally {
    closeSync(fd);
  }
}

export function encodePcm16Wav(samples, sampleRate, channels) {
  const dataBytes = samples.length * 2;
  const buf = Buffer.allocUnsafe(44 + dataBytes);
  const blockAlign = channels * 2;
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(channels, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * blockAlign, 28);
  buf.writeUInt16LE(blockAlign, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(dataBytes, 40);
  for (let i = 0; i < samples.length; i += 1) {
    buf.writeInt16LE(samples[i], 44 + i * 2);
  }
  return buf;
}

function readFrameSlice(info, startFrame, frameCount) {
  const byteOffset = info.dataOffset + startFrame * info.blockAlign;
  const byteLength = frameCount * info.blockAlign;
  const fd = openSync(info.path, 'r');
  try {
    const raw = readExact(fd, byteLength, byteOffset);
    const out = new Int16Array(frameCount * info.channels);
    for (let i = 0; i < out.length; i += 1) {
      out[i] = raw.readInt16LE(i * 2);
    }
    return out;
  } finally {
    closeSync(fd);
  }
}

function scalePcm16(src, gainLinear) {
  const out = new Int16Array(src.length);
  let clippedByGain = 0;
  for (let i = 0; i < src.length; i += 1) {
    const scaled = (src[i] / 32768.0) * gainLinear;
    let q = Math.round(scaled * 32768.0);
    if (q >= 32767) {
      q = 32767;
      clippedByGain += 1;
    } else if (q <= -32768) {
      q = -32768;
      clippedByGain += 1;
    }
    out[i] = q;
  }
  return { samples: out, clippedByGain };
}

function foldStereoToMono(src) {
  const frames = src.length / 2;
  const out = new Int16Array(frames);
  for (let i = 0; i < frames; i += 1) {
    const l = src[i * 2] / 32768.0;
    const r = src[i * 2 + 1] / 32768.0;
    let q = Math.round(0.5 * (l + r) * 32768.0);
    if (q > 32767) q = 32767;
    else if (q < -32768) q = -32768;
    out[i] = q;
  }
  return out;
}

export function runHemAnalyze(filePath, hemBin = process.env.HEM_BIN || 'hem') {
  const stdout = execFileSync(hemBin, ['analyze', resolve(filePath)], {
    encoding: 'utf8',
    env: process.env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let parsed;
  try {
    parsed = JSON.parse(stdout);
  } catch (err) {
    throw new Error(`Invalid JSON from hem analyze for ${filePath}: ${err.message}`);
  }
  return parsed;
}

function round(val, digits = 4) {
  const f = 10 ** digits;
  return Math.round(val * f) / f;
}

function pathExistsNoFollow(p) {
  try {
    lstatSync(p);
    return true;
  } catch (err) {
    if (err && err.code === 'ENOENT') return false;
    throw err;
  }
}

function validateOutDir(outDir) {
  let lst;
  try {
    lst = lstatSync(outDir);
  } catch (err) {
    if (err && err.code === 'ENOENT') return;
    throw err;
  }
  if (lst.isSymbolicLink()) {
    let st;
    try {
      st = statSync(outDir);
    } catch {
      throw new Error(`Output path is a dangling symlink: ${outDir}`);
    }
    if (!st.isDirectory()) {
      throw new Error(`Output path exists and is not a directory: ${outDir}`);
    }
    return;
  }
  if (!lst.isDirectory()) {
    throw new Error(`Output path exists and is not a directory: ${outDir}`);
  }
}

function checkNoOverwrite(paths) {
  for (const p of paths) {
    if (pathExistsNoFollow(p)) {
      throw new Error(`Refusing to overwrite existing path: ${p}`);
    }
  }
}

function validateOutputAnalysis(
  analysis,
  context,
  maxTruePeakDb,
  extraClippedCount = 0,
  clipDetail = '',
) {
  if (!analysis || typeof analysis !== 'object') {
    throw new Error(`${context}: missing analysis object from hem analyze`);
  }
  const { clippedSamples, truePeakDb, integratedLoudnessLufs } = analysis;
  if (
    typeof clippedSamples !== 'number' ||
    !Number.isInteger(clippedSamples) ||
    clippedSamples < 0
  ) {
    throw new Error(`${context}: missing or invalid clippedSamples (${String(clippedSamples)})`);
  }
  if (typeof truePeakDb !== 'number' || !Number.isFinite(truePeakDb)) {
    throw new Error(`${context}: missing or invalid truePeakDb (${String(truePeakDb)})`);
  }
  if (
    typeof integratedLoudnessLufs !== 'number' ||
    !Number.isFinite(integratedLoudnessLufs)
  ) {
    throw new Error(
      `${context}: no measurable integrated loudness (${String(integratedLoudnessLufs)})`,
    );
  }
  if (clippedSamples > 0 || extraClippedCount > 0) {
    const suffix = clipDetail ? ` ${clipDetail}` : '';
    throw new Error(
      `${context} clipped${suffix} (clippedSamples=${clippedSamples}, peakDb=${analysis.peakDb}, truePeakDb=${truePeakDb})`,
    );
  }
  if (truePeakDb > maxTruePeakDb) {
    throw new Error(
      `${context} exceeds true-peak ceiling ${maxTruePeakDb} dBTP (truePeakDb=${truePeakDb}, clippedSamples=${clippedSamples})`,
    );
  }
}

export function publishNoClobber(outDir, files, hooks = {}) {
  const resolvedOut = resolve(outDir);
  validateOutDir(resolvedOut);
  for (const {fileName} of files) {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(fileName)) throw new Error('Invalid output name');
  }
  const targetPaths = files.map((f) => join(resolvedOut, f.fileName));
  checkNoOverwrite(targetPaths);

  const createdDirs = [];
  let cur = resolvedOut;
  while (true) {
    try {
      lstatSync(cur);
      break;
    } catch (err) {
      if (err && err.code === 'ENOENT') {
        createdDirs.push(cur);
        const parent = dirname(cur);
        if (parent === cur) break;
        cur = parent;
      } else {
        throw err;
      }
    }
  }

  let publishStageDir = null;
  const publishedPaths = [];
  try {
    if (createdDirs.length > 0) {
      mkdirSync(resolvedOut, { recursive: true });
    }
    checkNoOverwrite(targetPaths);
    publishStageDir = mkdtempSync(join(resolvedOut, '.hem-lv-publish-'));
    const staged = [];
    for (const file of files) {
      const stagedPath = join(publishStageDir, file.fileName);
      writeFileSync(stagedPath, file.buf, { flag: 'wx' });
      staged.push({ stagedPath, targetPath: join(resolvedOut, file.fileName) });
    }
    for (let i = 0; i < staged.length; i += 1) {
      const { stagedPath, targetPath } = staged[i];
      if (hooks.onBeforeLink) hooks.onBeforeLink(targetPath, i);
      // Hard-linking from a same-FS staging dir fails with EEXIST on any
      // pre-existing path, including dangling symlinks.
      linkSync(stagedPath, targetPath);
      publishedPaths.push({ targetPath, stagedPath });
    }
  } catch (err) {
    for (let i = publishedPaths.length - 1; i >= 0; i -= 1) {
      try {
        const { targetPath, stagedPath } = publishedPaths[i];
        const staged = lstatSync(stagedPath);
        const current = lstatSync(targetPath);
        if (staged.dev === current.dev && staged.ino === current.ino) unlinkSync(targetPath);
      } catch {
        // Best-effort rollback of files published by this call.
      }
    }
    if (publishStageDir) {
      rmSync(publishStageDir, { recursive: true, force: true });
      publishStageDir = null;
    }
    for (const dir of createdDirs) {
      try {
        rmdirSync(dir);
      } catch {
        // Best-effort rollback of empty directories created by this call.
      }
    }
    throw err;
  } finally {
    if (publishStageDir) {
      rmSync(publishStageDir, { recursive: true, force: true });
    }
  }
}

export function buildListeningVariants(rawOpts) {
  const opts = typeof rawOpts === 'object' && rawOpts !== null ? rawOpts : {};
  const hemBin = opts.hemBin || process.env.HEM_BIN || 'hem';
  const outDir = resolve(opts.outDir);

  validateOutDir(outDir);

  // Parse and validate every source header before doing any heavy work.
  const headers = opts.variants.map((v) => ({
    label: v.label,
    header: parseWavHeader(v.path),
    sourceShaBefore: sha256File(v.path),
  }));

  const sampleRate = headers[0].header.sampleRate;
  const channels = headers[0].header.channels;
  for (const item of headers) {
    if (item.header.sampleRate !== sampleRate) {
      throw new Error(
        `Sample rate mismatch: "${item.label}" is ${item.header.sampleRate} Hz, expected ${sampleRate} Hz`,
      );
    }
    if (item.header.channels !== channels) {
      throw new Error(
        `Channel count mismatch: "${item.label}" has ${item.header.channels} ch, expected ${channels} ch`,
      );
    }
  }

  const prerollFrames = Math.round(opts.prerollSec * sampleRate);
  const targetStartFrame = Math.round(opts.startSec * sampleRate);
  const targetEndSec = opts.endSec !== null ? opts.endSec : opts.startSec + opts.durationSec;
  const targetEndFrame = Math.round(targetEndSec * sampleRate);
  const sliceStartFrame = targetStartFrame - prerollFrames;
  const sliceEndFrame = targetEndFrame;
  const sliceFrames = sliceEndFrame - sliceStartFrame;
  const targetFrames = targetEndFrame - targetStartFrame;
  // Slices and encoded outputs stay resident together until the manifest is ready.
  const totalBytes = sliceFrames * channels * 2 * headers.length;
  if (!Number.isSafeInteger(totalBytes) || totalBytes > 64 * 1024 * 1024) {
    throw new Error('Combined input slices exceed 64 MiB; shorten the excerpt or use fewer variants');
  }

  if (targetFrames <= 0) {
    throw new Error('Target window must contain at least 1 frame');
  }
  if (sliceStartFrame < 0) {
    throw new Error(
      `Insufficient real pre-roll: start ${opts.startSec}s (${targetStartFrame} frames) < preroll ${opts.prerollSec}s (${prerollFrames} frames)`,
    );
  }
  for (const item of headers) {
    if (sliceEndFrame > item.header.frames) {
      throw new Error(
        `Variant "${item.label}" ends at ${item.header.durationSec.toFixed(3)}s (${item.header.frames} frames), before requested end ${(sliceEndFrame / sampleRate).toFixed(3)}s (${sliceEndFrame} frames)`,
      );
    }
  }

  const emitMono = Boolean(opts.emitMono && channels === 2);
  const manifestPath = join(outDir, 'manifest.json');
  const plannedTargets = [manifestPath];
  for (const item of headers) {
    plannedTargets.push(join(outDir, `${item.label}.wav`));
    if (emitMono) plannedTargets.push(join(outDir, `${item.label}.mono.wav`));
  }
  checkNoOverwrite(plannedTargets);

  const stageBase = process.env.TMPDIR || tmpdir();
  mkdirSync(stageBase, { recursive: true });
  const stageDir = mkdtempSync(join(stageBase, 'hem-lv-'));

  try {
    // Pass 1: extract raw synchronized slices and measure loudness via hem analyze.
    const rawItems = headers.map((item) => {
      const rawSamples = readFrameSlice(item.header, sliceStartFrame, sliceFrames);
      const rawWavPath = join(stageDir, `${item.label}.raw.wav`);
      writeFileSync(rawWavPath, encodePcm16Wav(rawSamples, sampleRate, channels));
      const rawAnalysis = runHemAnalyze(rawWavPath, hemBin);
      if (
        !rawAnalysis ||
        typeof rawAnalysis !== 'object' ||
        typeof rawAnalysis.integratedLoudnessLufs !== 'number' ||
        !Number.isFinite(rawAnalysis.integratedLoudnessLufs)
      ) {
        throw new Error(
          `Variant "${item.label}" has no measurable integrated loudness (below gate or silent)`,
        );
      }
      return {
        ...item,
        rawSamples,
        rawAnalysis,
      };
    });

    const minRawLufs = Math.min(...rawItems.map((x) => x.rawAnalysis.integratedLoudnessLufs));
    const targetLufs = opts.targetLufs !== null ? opts.targetLufs : minRawLufs;

    // Pass 2: apply constant linear gain trim, write staged WAVs, verify with hem analyze.
    const stagedOutputs = [];
    for (const item of rawItems) {
      const gainDb = targetLufs - item.rawAnalysis.integratedLoudnessLufs;
      const gainLinear = 10 ** (gainDb / 20);
      const { samples: outSamples, clippedByGain } = scalePcm16(item.rawSamples, gainLinear);
      const outBuf = encodePcm16Wav(outSamples, sampleRate, channels);
      const stagedWav = join(stageDir, `${item.label}.wav`);
      writeFileSync(stagedWav, outBuf);
      const outputAnalysis = runHemAnalyze(stagedWav, hemBin);

      validateOutputAnalysis(
        outputAnalysis,
        `Variant "${item.label}"`,
        opts.maxTruePeakDb,
        clippedByGain,
        `after gain ${round(gainDb, 2)} dB`,
      );

      let mono = null;
      if (emitMono) {
        const monoSamples = foldStereoToMono(outSamples);
        const monoBuf = encodePcm16Wav(monoSamples, sampleRate, 1);
        const stagedMono = join(stageDir, `${item.label}.mono.wav`);
        writeFileSync(stagedMono, monoBuf);
        const monoAnalysis = runHemAnalyze(stagedMono, hemBin);
        validateOutputAnalysis(
          monoAnalysis,
          `Variant "${item.label}" mono fold-down`,
          opts.maxTruePeakDb,
        );
        mono = {
          fileName: `${item.label}.mono.wav`,
          buf: monoBuf,
          sha256: sha256File(stagedMono),
          analysis: monoAnalysis,
        };
      }

      stagedOutputs.push({
        label: item.label,
        sourcePath: item.header.path,
        sourceShaBefore: item.sourceShaBefore,
        sourceFrames: item.header.frames,
        sourceDurationSec: round(item.header.durationSec, 6),
        rawAnalysis: item.rawAnalysis,
        appliedGainDb: round(gainDb, 4),
        appliedGainLinear: round(gainLinear, 8),
        fileName: `${item.label}.wav`,
        buf: outBuf,
        sha256: sha256File(stagedWav),
        outputAnalysis,
        mono,
      });
    }

    // Verify pairwise integrated loudness spread is strictly < maxLufsDiff
    // even under worst-case ±0.005 LU rounding per 2-decimal reading.
    const lufsValues = stagedOutputs.map((x) => x.outputAnalysis.integratedLoudnessLufs);
    const minOutLufs = Math.min(...lufsValues);
    const maxOutLufs = Math.max(...lufsValues);
    const rawSpreadLu = maxOutLufs - minOutLufs;
    const loudnessSpreadLu = round(rawSpreadLu, 6);
    const conservativeSpreadLu = round(rawSpreadLu + LUFS_ROUNDING_MARGIN, 6);
    if (conservativeSpreadLu >= opts.maxLufsDiff) {
      throw new Error(
        `Output loudness spread ${loudnessSpreadLu} LU (conservative bound ${conservativeSpreadLu} LU with ±${LUFS_ROUNDING_HALF_STEP} LU rounding per reading) is not < ${opts.maxLufsDiff} LU (${minOutLufs}..${maxOutLufs} LUFS)`,
      );
    }

    // Verify mono fold-down loudness spread with the same conservative bound.
    let monoLoudnessSpreadLu = null;
    let monoConservativeSpreadLu = null;
    if (emitMono) {
      const monoLufsValues = stagedOutputs.map((x) => x.mono.analysis.integratedLoudnessLufs);
      const minMonoLufs = Math.min(...monoLufsValues);
      const maxMonoLufs = Math.max(...monoLufsValues);
      const rawMonoSpreadLu = maxMonoLufs - minMonoLufs;
      monoLoudnessSpreadLu = round(rawMonoSpreadLu, 6);
      monoConservativeSpreadLu = round(rawMonoSpreadLu + LUFS_ROUNDING_MARGIN, 6);
      if (monoConservativeSpreadLu >= opts.maxLufsDiff) {
        throw new Error(
          `Mono fold-down loudness spread ${monoLoudnessSpreadLu} LU (conservative bound ${monoConservativeSpreadLu} LU with ±${LUFS_ROUNDING_HALF_STEP} LU rounding per reading) is not < ${opts.maxLufsDiff} LU (${minMonoLufs}..${maxMonoLufs} LUFS)`,
        );
      }
    }

    // Verify sources were not modified.
    for (const item of stagedOutputs) {
      const after = sha256File(item.sourcePath);
      if (after !== item.sourceShaBefore) {
        throw new Error(`Source file changed during processing: ${item.sourcePath}`);
      }
    }

    const manifest = {
      schemaVersion: 1,
      tool: 'listening-variants',
      hemBin,
      sampleRate,
      channels,
      timing: {
        prerollSec: round(prerollFrames / sampleRate, 6),
        prerollFrames,
        targetStartSec: round(targetStartFrame / sampleRate, 6),
        targetStartFrame,
        targetEndSec: round(targetEndFrame / sampleRate, 6),
        targetEndFrame,
        targetDurationSec: round(targetFrames / sampleRate, 6),
        targetDurationFrames: targetFrames,
        sliceStartSec: round(sliceStartFrame / sampleRate, 6),
        sliceStartFrame,
        sliceEndSec: round(sliceEndFrame / sampleRate, 6),
        sliceEndFrame,
        sliceDurationSec: round(sliceFrames / sampleRate, 6),
        sliceDurationFrames: sliceFrames,
        excerptOffsetInOutputSec: round(prerollFrames / sampleRate, 6),
        excerptOffsetInOutputFrames: prerollFrames,
      },
      loudness: {
        targetLufs: round(targetLufs, 2),
        mode: opts.targetLufs !== null ? 'explicit' : 'quietest-variant',
        maxLufsDiffLu: opts.maxLufsDiff,
        roundingMarginLu: LUFS_ROUNDING_MARGIN,
        measuredSpreadLu: loudnessSpreadLu,
        conservativeSpreadLu,
        maxTruePeakDb: opts.maxTruePeakDb,
        monoLoudnessSpreadLu,
        monoConservativeSpreadLu,
      },
      variants: stagedOutputs.map((x) => ({
        label: x.label,
        sourcePath: x.sourcePath,
        sourceSha256: x.sourceShaBefore,
        sourceFrames: x.sourceFrames,
        sourceDurationSec: x.sourceDurationSec,
        appliedGainDb: x.appliedGainDb,
        appliedGainLinear: x.appliedGainLinear,
        rawSliceLufs: x.rawAnalysis.integratedLoudnessLufs,
        outputPath: join(outDir, x.fileName),
        outputSha256: x.sha256,
        outputAnalysis: x.outputAnalysis,
        ...(x.mono
          ? {
              monoPath: join(outDir, x.mono.fileName),
              monoSha256: x.mono.sha256,
              monoAnalysis: x.mono.analysis,
            }
          : {}),
      })),
    };

    // Same-FS staging + exclusive hard links (no-clobber) with rollback on failure.
    const publishFiles = [];
    for (const item of stagedOutputs) {
      publishFiles.push({ fileName: item.fileName, buf: item.buf });
      if (item.mono) {
        publishFiles.push({ fileName: item.mono.fileName, buf: item.mono.buf });
      }
    }
    publishFiles.push({
      fileName: 'manifest.json',
      buf: `${JSON.stringify(manifest, null, 2)}\n`,
    });
    publishNoClobber(outDir, publishFiles);

    return { manifestPath, manifest };
  } finally {
    rmSync(stageDir, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) {
      console.log(printUsage());
      process.exit(0);
    }
    const { manifestPath, manifest } = buildListeningVariants(opts);
    if (opts.json) {
      console.log(JSON.stringify(manifest, null, 2));
    } else {
      console.log(
        `Created ${manifest.variants.length} synchronized variants in ${dirname(manifestPath)} ` +
          `(preroll=${manifest.timing.prerollSec}s, target=${manifest.timing.targetStartSec}..${manifest.timing.targetEndSec}s, ` +
          `spread=${manifest.loudness.measuredSpreadLu} LU < ${manifest.loudness.maxLufsDiffLu} LU)`,
      );
      console.log(`Manifest: ${manifestPath}`);
    }
  } catch (err) {
    console.error(`listening-variants error: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}
