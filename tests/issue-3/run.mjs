// tests/issue-3/run.mjs — End-to-end verification for master.bypassComp (issue #3).
// Tests default, absent, undefined, false, true, and invalid values through:
//   1. shared/daw.js ProjectIR builder
//   2. PsychoScript compilation -> Rust ir::validate -> HMP2 v1 and v2 packing (header bit 1)
//   3. Native Blood rendering (bypassComp=true vs false/default on a hot synthetic signal)
//
// Usage:
//   HEM_BIN=/path/to/hem node tests/issue-3/run.mjs
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { validateHmp2 } from '../../lib/hmp2.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(process.env.HEMIOLA_ROOT || path.resolve(here, '../..'));
const dawSource = fs.readFileSync(path.join(root, 'shared/daw.js'), 'utf8');
const loadDaw = () => new Function(dawSource + '\nreturn createDaw();')();

function resolveHemBin() {
  if (process.env.HEM_BIN) return path.resolve(process.env.HEM_BIN);
  const rel = path.join(root, 'rust/target/release/hem');
  if (fs.existsSync(rel)) return rel;
  const dbg = path.join(root, 'rust/target/debug/hem');
  if (fs.existsSync(dbg)) return dbg;
  throw new Error('hem binary not found; set HEM_BIN or build rust/target/release/hem');
}

const hemBin = resolveHemBin();

const cacheBase = process.env.TMPDIR && fs.existsSync(process.env.TMPDIR)
  ? process.env.TMPDIR
  : path.join(os.homedir(), '.cache');
fs.mkdirSync(cacheBase, { recursive: true });
const workDir = fs.mkdtempSync(path.join(cacheBase, 'hem3.'));
const samplesDir = path.join(workDir, 'samples');
fs.mkdirSync(samplesDir, { recursive: true });
const hemEnv = {
  ...process.env,
  HEMIOLA_ROOT: root,
  TMPDIR: workDir,
  SB_DAEMON_SOCK: path.join(workDir, 'd.sock'),
  HEMIOLA_SAMPLES: samplesDir,
};

function runHem(args) {
  return spawnSync(hemBin, args, {
    cwd: root,
    env: hemEnv,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  });
}

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function readWavMetrics(buf) {
  assert.equal(buf.toString('ascii', 0, 4), 'RIFF');
  assert.equal(buf.toString('ascii', 8, 12), 'WAVE');
  let offset = 12;
  let fmt = null;
  let data = null;
  while (offset + 8 <= buf.length) {
    const id = buf.toString('ascii', offset, offset + 4);
    const size = buf.readUInt32LE(offset + 4);
    const bodyStart = offset + 8;
    const bodyEnd = bodyStart + size;
    if (id === 'fmt ') {
      fmt = {
        audioFormat: buf.readUInt16LE(bodyStart),
        channels: buf.readUInt16LE(bodyStart + 2),
        sampleRate: buf.readUInt32LE(bodyStart + 4),
        bitsPerSample: buf.readUInt16LE(bodyStart + 14),
      };
    } else if (id === 'data') {
      data = buf.subarray(bodyStart, bodyEnd);
    }
    offset = bodyEnd + (size % 2);
  }
  assert.ok(fmt && data, 'WAV missing fmt or data chunk');
  assert.equal(fmt.audioFormat, 1);
  assert.equal(fmt.bitsPerSample, 16);
  const sampleCount = data.length / 2;
  let peak = 0;
  let sumSq = 0;
  for (let i = 0; i < sampleCount; i += 1) {
    const s = data.readInt16LE(i) / 32768;
    const a = Math.abs(s);
    if (a > peak) peak = a;
    sumSq += s * s;
    assert.ok(Number.isFinite(s), 'non-finite PCM sample');
  }
  return {
    channels: fmt.channels,
    sampleRate: fmt.sampleRate,
    frames: sampleCount / fmt.channels,
    peak,
    rms: Math.sqrt(sumSq / Math.max(1, sampleCount)),
    data,
    dataSha256: sha256(data),
  };
}

function diffPcm16(a, b) {
  assert.equal(a.data.length, b.data.length, 'PCM byte length mismatch');
  let maxDeltaLsb = 0;
  let diffSamples = 0;
  for (let i = 0; i < a.data.length; i += 2) {
    const d = Math.abs(a.data.readInt16LE(i) - b.data.readInt16LE(i));
    if (d > 0) diffSamples += 1;
    if (d > maxDeltaLsb) maxDeltaLsb = d;
  }
  return { maxDeltaLsb, diffSamples, totalSamples: a.data.length / 2 };
}

function diffBytes(bufA, bufB) {
  assert.equal(bufA.length, bufB.length, 'binary length mismatch');
  const diffs = [];
  for (let i = 0; i < bufA.length; i += 1) {
    if (bufA[i] !== bufB[i]) {
      diffs.push({ offset: i, a: bufA[i], b: bufB[i] });
    }
  }
  return diffs;
}

function projectScript(variant, masterExpr) {
  const masterOpt = masterExpr === null ? '' : `, master: ${masterExpr}`;
  if (variant === 'hmp2-v1') {
    return `// @hemiola 2
const proj = daw.project({ title: 'BypassV1', tempo: 120, bars: 1${masterOpt} });
proj.channel('bass', { synth: 'pluck', gainDb: 0, pan: -0.2 });
proj.channel('lead', { synth: 'fm_lead', gainDb: 0, pan: 0.25 });
const pat = proj.pattern('hot', { bars: 1 })
  .notes('bass', [
    { beat: 0, dur: 1.5, note: 'c2', vel: 1.0 },
    { beat: 1, dur: 1.5, note: 'g2', vel: 1.0 },
    { beat: 2, dur: 1.5, note: 'c2', vel: 1.0 },
    { beat: 3, dur: 1.0, note: 'g2', vel: 1.0 },
  ])
  .notes('lead', [
    { beat: 0, dur: 2.0, note: 'c4', vel: 1.0 },
    { beat: 0, dur: 2.0, note: 'g4', vel: 1.0 },
    { beat: 2, dur: 2.0, note: 'e4', vel: 1.0 },
    { beat: 2, dur: 2.0, note: 'b4', vel: 1.0 },
  ]);
proj.clip(pat, { bar: 0, repeat: 1 });
`;
  }
  return `// @hemiola 2
const proj = daw.project({ title: 'BypassV2', tempo: 120, bars: 1${masterOpt} });
proj.send('echo', { type: 'delay', timeBeats: 0.5, feedback: 0.25, cutoff: 3200 });
proj.bus('main', { gainDb: 0, pan: 0 });
proj.channel('bass', { synth: 'pluck', bus: 'main', gainDb: 0, pan: -0.2, attack: 0.005 });
proj.channel('lead', { synth: 'fm_lead', bus: 'main', gainDb: 0, pan: 0.25, sends: { echo: 0.2 } });
const pat = proj.pattern('hot', { bars: 1 })
  .notes('bass', [
    { beat: 0, dur: 1.5, note: 'c2', vel: 1.0 },
    { beat: 1, dur: 1.5, note: 'g2', vel: 1.0 },
    { beat: 2, dur: 1.5, note: 'c2', vel: 1.0 },
    { beat: 3, dur: 1.0, note: 'g2', vel: 1.0 },
  ])
  .notes('lead', [
    { beat: 0, dur: 2.0, note: 'c4', vel: 1.0 },
    { beat: 0, dur: 2.0, note: 'g4', vel: 1.0 },
    { beat: 2, dur: 2.0, note: 'e4', vel: 1.0 },
    { beat: 2, dur: 2.0, note: 'b4', vel: 1.0 },
  ]);
proj.clip(pat, { bar: 0, repeat: 1 });
`;
}

let passed = 0;
function check(name, fn) {
  fn();
  passed += 1;
  console.log(`ok - ${name}`);
}

const report = { hemBin, layouts: {} };

try {
  // 1. Direct shared/daw.js builder matrix.
  check('shared/daw.js master.bypassComp default/absent/undefined/false/true/isolation/invalid', () => {
    const daw = loadDaw();

    const pDefault = daw.project({ tempo: 120, bars: 1 });
    assert.deepEqual(pDefault.toIR().mixer.master, { gainDb: 0, ceilingDb: -1 });
    assert.equal(Object.hasOwn(pDefault.toIR().mixer.master, 'bypassComp'), false);

    const pAbsent = daw.project({ tempo: 120, bars: 1, master: { gainDb: -2, ceilingDb: -0.5 } });
    assert.deepEqual(pAbsent.toIR().mixer.master, { gainDb: -2, ceilingDb: -0.5 });
    assert.equal(Object.hasOwn(pAbsent.toIR().mixer.master, 'bypassComp'), false);

    const pUndef = daw.project({ tempo: 120, bars: 1, master: { bypassComp: undefined } });
    assert.deepEqual(pUndef.toIR().mixer.master, { gainDb: 0, ceilingDb: -1 });
    assert.equal(Object.hasOwn(pUndef.toIR().mixer.master, 'bypassComp'), false);

    const pFalse = daw.project({ tempo: 120, bars: 1, master: { bypassComp: false } });
    assert.deepEqual(pFalse.toIR().mixer.master, { gainDb: 0, ceilingDb: -1 });
    assert.equal(Object.hasOwn(pFalse.toIR().mixer.master, 'bypassComp'), false);

    const inputMaster = { gainDb: -1.5, ceilingDb: -0.8, bypassComp: true };
    const pTrue = daw.project({ tempo: 120, bars: 1, master: inputMaster });
    inputMaster.bypassComp = false;
    const irTrue = pTrue.toIR();
    assert.deepEqual(irTrue.mixer.master, { gainDb: -1.5, ceilingDb: -0.8, bypassComp: true });
    irTrue.mixer.master.bypassComp = false;
    assert.equal(pTrue.toIR().mixer.master.bypassComp, true);

    for (const bad of [1, 0, 'true', 'false', null, {}, [], NaN]) {
      assert.throws(
        () => daw.project({ tempo: 120, bars: 1, master: { bypassComp: bad } }),
        (err) => err instanceof Error && /project: master\.bypassComp must be boolean/.test(err.message),
      );
    }
  });

  // 2. PsychoScript -> Rust ir::validate -> HMP2 v1 and v2 packing + native render.
  const validCases = [
    { name: 'default', masterExpr: null, expectFlags: 1 },
    { name: 'absent', masterExpr: '{ gainDb: 0, ceilingDb: -1 }', expectFlags: 1 },
    { name: 'undefined', masterExpr: '{ bypassComp: undefined }', expectFlags: 1 },
    { name: 'false', masterExpr: '{ bypassComp: false }', expectFlags: 1 },
    { name: 'true', masterExpr: '{ bypassComp: true }', expectFlags: 3 },
  ];

  for (const [variant, expectVersion] of [['hmp2-v1', 1], ['hmp2-v2', 2]]) {
    const packedByName = {};
    const wavByName = {};
    const metricsByName = {};

    for (const tc of validCases) {
      check(`${variant} PsychoScript + HMP2 bit 1 (${tc.name})`, () => {
        const srcPath = path.join(workDir, `${variant}-${tc.name}.js`);
        const hmp2Path = path.join(workDir, `${variant}-${tc.name}.hmp2`);
        fs.writeFileSync(srcPath, projectScript(variant, tc.masterExpr));

        const chk = runHem(['check', srcPath, '--strict']);
        assert.equal(chk.status, 0, `hem check failed: ${chk.stdout}\n${chk.stderr}`);
        const chkJson = JSON.parse(chk.stdout);
        assert.equal(chkJson.ok, true);
        assert.equal(chkJson.format, 'v2');
        assert.deepEqual(chkJson.capabilities.ignored, []);

        const pln = runHem(['plan', srcPath, '--strict']);
        assert.equal(pln.status, 0, `hem plan failed: ${pln.stdout}\n${pln.stderr}`);
        const plnJson = JSON.parse(pln.stdout);
        assert.deepEqual(plnJson.capabilities.ignored, []);

        const pck = runHem(['pack', srcPath, '-o', hmp2Path, '--strict']);
        assert.equal(pck.status, 0, `hem pack failed: ${pck.stdout}\n${pck.stderr}`);
        const pckJson = JSON.parse(pck.stdout);
        assert.equal(pckJson.format, 'HMP2');
        assert.deepEqual(pckJson.capabilities.ignored, []);

        const buf = fs.readFileSync(hmp2Path);
        assert.equal(validateHmp2(buf), 0, `${variant}-${tc.name} validateHmp2 failed`);
        assert.equal(buf.toString('ascii', 0, 4), 'HMP2');
        assert.equal(buf.readUInt16LE(4), expectVersion);
        const flags = buf.readUInt16LE(6);
        assert.equal(flags, tc.expectFlags, `${variant}-${tc.name} flags expected ${tc.expectFlags}, got ${flags}`);
        assert.equal((flags & 2) !== 0, tc.name === 'true');
        packedByName[tc.name] = buf;

        if (tc.name === 'default' || tc.name === 'false' || tc.name === 'true') {
          const wavPath = path.join(workDir, `${variant}-${tc.name}.wav`);
          const rnd = runHem(['render', srcPath, '--strict', '-o', wavPath]);
          assert.equal(rnd.status, 0, `hem render failed: ${rnd.stdout}\n${rnd.stderr}`);
          const rndJson = JSON.parse(rnd.stdout);
          assert.equal(rndJson.backend, 'blood-hmp2');
          assert.equal(rndJson.channels, 2);
          const m = readWavMetrics(fs.readFileSync(wavPath));
          wavByName[tc.name] = m;
          metricsByName[tc.name] = {
            flags,
            hmp2Version: expectVersion,
            hmp2Bytes: buf.length,
            hmp2Sha256: sha256(buf),
            peak: Number(m.peak.toFixed(6)),
            rms: Number(m.rms.toFixed(6)),
            pcmSha256: m.dataSha256,
          };
        }
      });
    }

    check(`${variant} binary flag isolation and render delta`, () => {
      assert.deepEqual(diffBytes(packedByName.default, packedByName.absent), []);
      assert.deepEqual(diffBytes(packedByName.default, packedByName.undefined), []);
      assert.deepEqual(diffBytes(packedByName.default, packedByName.false), []);

      // Flipping bypassComp false -> true must alter ONLY header flags low byte (offset 6: 1 -> 3).
      const flagDiff = diffBytes(packedByName.false, packedByName.true);
      assert.deepEqual(flagDiff, [{ offset: 6, a: 1, b: 3 }]);

      assert.equal(wavByName.default.dataSha256, wavByName.false.dataSha256);
      const delta = diffPcm16(wavByName.false, wavByName.true);
      assert.ok(delta.diffSamples > 0, `${variant}: bypassComp=true WAV must differ from bypassComp=false`);
      assert.ok(delta.maxDeltaLsb > 0, `${variant}: maxDeltaLsb must be > 0`);

      report.layouts[variant] = {
        cases: metricsByName,
        hmp2FlagDiff: flagDiff,
        pcmDeltaFalseVsTrue: delta,
      };
    });
  }

  // 3. Invalid bypassComp values rejected through PsychoScript (hem check & hem pack).
  const invalidExprs = ['1', '0', "'true'", "'false'", 'null', '{}', '[]', 'NaN'];
  for (const expr of invalidExprs) {
    check(`PsychoScript rejects invalid master.bypassComp=${expr}`, () => {
      const srcPath = path.join(workDir, `invalid-${invalidExprs.indexOf(expr)}.js`);
      const hmp2Path = path.join(workDir, `invalid-${invalidExprs.indexOf(expr)}.hmp2`);
      fs.writeFileSync(srcPath, projectScript('hmp2-v1', `{ bypassComp: ${expr} }`));

      const chk = runHem(['check', srcPath, '--strict']);
      assert.notEqual(chk.status, 0, `expected failure for bypassComp=${expr}`);
      const chkJson = JSON.parse(chk.stdout);
      assert.equal(chkJson.ok, false);
      const msg = chkJson.errors.map((e) => e.message).join('\n');
      assert.match(msg, /master\.bypassComp must be boolean/);

      const pck = runHem(['pack', srcPath, '-o', hmp2Path, '--strict']);
      assert.notEqual(pck.status, 0, `expected pack failure for bypassComp=${expr}`);
      assert.match(`${pck.stdout}\n${pck.stderr}`, /master\.bypassComp must be boolean/);
      assert.equal(fs.existsSync(hmp2Path), false);
    });
  }

  console.log('\n' + JSON.stringify(report, null, 2));
  console.log(`\n${passed} checks passed`);
} finally {
  fs.rmSync(workDir, { recursive: true, force: true });
}
