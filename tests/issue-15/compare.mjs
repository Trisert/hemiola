#!/usr/bin/env bun
// Issue #15 comparator: compares raw little-endian f32 DSP probe outputs from
// two isolated Blood compilers (BLOOD_A vs BLOOD_B) and validates both against
// an independent JS float64 reference oracle.

import { readFileSync, writeFileSync } from "node:fs";

const SR = 48000;
const TWO_PI = 6.283185307179586;
const SEG_LEN = 1024;
const SEGMENTS = ["arith", "sine", "impulse", "recurrence"];
const EXPECTED_SAMPLES = SEG_LEN * SEGMENTS.length;
const EXPECTED_BYTES = EXPECTED_SAMPLES * 4;

const ORACLE_MAX_ABS = 1e-4;
const ORACLE_MAX_RMS = 1e-5;

function parseArgs(argv) {
  const opts = {
    pathA: null,
    pathB: null,
    labelA: "BLOOD_A",
    labelB: "BLOOD_B",
    versionA: "unknown",
    versionB: "unknown",
    maxAbs: Number(process.env.TOL_MAX_ABS ?? "1e-6"),
    maxRms: Number(process.env.TOL_MAX_RMS ?? "1e-7"),
    maxUlp: Number(process.env.TOL_MAX_ULP ?? "16"),
    exact: process.env.TOL_EXACT === "1",
    jsonPath: process.env.REPORT_JSON || null,
  };
  const pos = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--exact") {
      opts.exact = true;
    } else if (arg === "--label-a") {
      opts.labelA = argv[++i];
    } else if (arg === "--label-b") {
      opts.labelB = argv[++i];
    } else if (arg === "--version-a") {
      opts.versionA = argv[++i];
    } else if (arg === "--version-b") {
      opts.versionB = argv[++i];
    } else if (arg === "--max-abs") {
      opts.maxAbs = Number(argv[++i]);
    } else if (arg === "--max-rms") {
      opts.maxRms = Number(argv[++i]);
    } else if (arg === "--max-ulp") {
      opts.maxUlp = Number(argv[++i]);
    } else if (arg === "--json") {
      opts.jsonPath = argv[++i];
      if (!opts.jsonPath || opts.jsonPath.startsWith("--")) throw Error("Missing --json path");
    } else if (arg.startsWith("-")) {
      throw new Error(`Unknown flag: ${arg}`);
    } else {
      pos.push(arg);
    }
  }
  if (pos.length !== 2) {
    throw new Error(
      "Usage: compare.mjs <out-a.f32> <out-b.f32> [--exact] [--max-abs N] [--max-rms N] [--max-ulp N] [--label-a S] [--label-b S] [--version-a S] [--version-b S] [--json PATH]"
    );
  }
  opts.pathA = pos[0];
  opts.pathB = pos[1];
  if (opts.exact) {
    opts.maxAbs = 0;
    opts.maxRms = 0;
    opts.maxUlp = 0;
  }
  if (!Number.isFinite(opts.maxAbs) || opts.maxAbs < 0) {
    throw new Error(`Invalid --max-abs: ${opts.maxAbs}`);
  }
  if (!Number.isFinite(opts.maxRms) || opts.maxRms < 0) {
    throw new Error(`Invalid --max-rms: ${opts.maxRms}`);
  }
  if (!Number.isInteger(opts.maxUlp) || opts.maxUlp < 0) {
    throw new Error(`Invalid --max-ulp: ${opts.maxUlp}`);
  }
  return opts;
}

function readF32Le(path, label) {
  const buf = readFileSync(path);
  if (buf.byteLength !== EXPECTED_BYTES) {
    throw new Error(
      `${label}: expected ${EXPECTED_BYTES} bytes (${EXPECTED_SAMPLES} f32 samples), got ${buf.byteLength}`
    );
  }
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const values = new Float32Array(EXPECTED_SAMPLES);
  const bits = new Uint32Array(EXPECTED_SAMPLES);
  for (let i = 0; i < EXPECTED_SAMPLES; i++) {
    const off = i * 4;
    values[i] = view.getFloat32(off, true);
    bits[i] = view.getUint32(off, true);
  }
  return { values, bits };
}

function floatBitsToOrdered(u32) {
  return (u32 & 0x80000000) !== 0 ? (~u32 >>> 0) : ((u32 ^ 0x80000000) >>> 0);
}

function ulpDistance(u32A, u32B) {
  const oa = floatBitsToOrdered(u32A);
  const ob = floatBitsToOrdered(u32B);
  return oa >= ob ? oa - ob : ob - oa;
}

function hex32(u32) {
  return "0x" + u32.toString(16).padStart(8, "0");
}

function buildOracle() {
  const out = new Float64Array(EXPECTED_SAMPLES);

  // 0: arith
  for (let i = 0; i < SEG_LEN; i++) {
    const u = (i - 511.5) / 512.0;
    const p = (i + 1.0) / 1024.0;
    const x = u * 1.75 + (p - 0.5) * 0.625;
    const num = x * x * 0.5 - x * 0.25 + 0.125;
    const den = 1.0 + Math.abs(x) * 0.75 + Math.sqrt(p * 0.5);
    const env = Math.exp(-p * 2.5);
    const sat = x / (1.0 + x * x * 0.35);
    const resid = (x * 1.3 + 0.1) - 0.1 - x * 1.3;
    const raw = (num / den) * env + sat * 0.5 + resid * 0.25;
    out[i] = Math.max(-2.0, Math.min(2.0, raw));
  }

  // 1: sine
  let phase = 0.0;
  let phase2 = 0.0;
  for (let i = 0; i < SEG_LEN; i++) {
    const freq = i < 512 ? 440.0 : 660.0;
    const inc = freq / SR;
    const s1 = Math.sin(phase * TWO_PI);
    const s2 = Math.sin(phase2 * TWO_PI);
    let y;
    if (i < 512) {
      y = 0.5 * s1;
    } else {
      const local = (i - 512) / 512.0;
      const env = Math.exp(-local * 1.5);
      y = env * (0.5 * s1 + 0.25 * s2);
    }
    out[SEG_LEN + i] = y;
    phase += inc;
    if (phase >= 1.0) phase -= 1.0;
    phase2 += inc * 2.0;
    if (phase2 >= 1.0) phase2 -= 1.0;
  }

  // 2: impulse
  const impMap = new Map([
    [0, 1.0],
    [127, -0.75],
    [128, 0.5],
    [511, -0.25],
    [512, 0.125],
    [768, -0.0625],
  ]);
  let x1 = 0.0;
  let x2 = 0.0;
  let x3 = 0.0;
  for (let i = 0; i < SEG_LEN; i++) {
    const x0 = impMap.get(i) ?? 0.0;
    const fir = 0.5 * x0 - 0.25 * x1 + 0.125 * x2 + 0.0625 * x3;
    out[2 * SEG_LEN + i] = fir === 0.0 ? 0.0 : fir / (1.0 + 0.5 * Math.abs(fir));
    x3 = x2;
    x2 = x1;
    x1 = x0;
  }

  // 3: recurrence
  const recMap = new Map([
    [0, 1.0],
    [256, -0.8],
    [512, 0.5],
    [768, -0.25],
  ]);
  let lp = 0.0;
  let bp = 0.0;
  let lp2 = 0.0;
  let env = 0.0;
  const fCoeff = 0.35;
  const qDamp = 0.25;
  for (let i = 0; i < SEG_LEN; i++) {
    const x = recMap.get(i) ?? 0.0;
    env = x !== 0.0 ? 1.0 : env * 0.992;
    lp = lp + 0.125 * (x - lp);
    const hp = x - lp2 - qDamp * bp;
    bp = bp + fCoeff * hp;
    lp2 = lp2 + fCoeff * bp;
    out[3 * SEG_LEN + i] = (0.5 * bp + 0.35 * lp2 + 0.15 * lp) * env;
  }

  return out;
}

function isImpulseSilentFrame(i) {
  return (
    (i >= 4 && i <= 126) ||
    (i >= 132 && i <= 510) ||
    (i >= 516 && i <= 767) ||
    (i >= 772 && i < SEG_LEN)
  );
}

function analyze(dataA, dataB, oracle, opts) {
  const failures = [];
  const segments = [];

  let totalBitExact = 0;
  let totalMaxAbs = 0;
  let totalSqSum = 0;
  let totalMaxUlp = 0;
  let totalOracleMaxAbsA = 0;
  let totalOracleMaxAbsB = 0;

  for (let s = 0; s < SEGMENTS.length; s++) {
    const name = SEGMENTS[s];
    const start = s * SEG_LEN;
    let bitExact = 0;
    let maxAbs = 0;
    let maxAbsIdx = -1;
    let sqSum = 0;
    let maxUlp = 0;
    let maxUlpIdx = -1;
    let peakA = 0;
    let peakB = 0;
    let sumSqA = 0;
    let sumSqB = 0;
    let oracleMaxAbsA = 0;
    let oracleMaxAbsB = 0;
    let oracleSqA = 0;
    let oracleSqB = 0;
    let nonZeroSilence = 0;
    const segFailures = [];

    for (let i = 0; i < SEG_LEN; i++) {
      const idx = start + i;
      const a = dataA.values[idx];
      const b = dataB.values[idx];
      const ua = dataA.bits[idx];
      const ub = dataB.bits[idx];
      const ref = oracle[idx];

      if (!Number.isFinite(a)) {
        segFailures.push(`${opts.labelA} non-finite at [${i}]: ${a} (${hex32(ua)})`);
        continue;
      }
      if (!Number.isFinite(b)) {
        segFailures.push(`${opts.labelB} non-finite at [${i}]: ${b} (${hex32(ub)})`);
        continue;
      }

      if (ua === ub) bitExact++;
      const absDiff = Math.abs(a - b);
      const ulp = ulpDistance(ua, ub);
      sqSum += absDiff * absDiff;
      if (absDiff > maxAbs) {
        maxAbs = absDiff;
        maxAbsIdx = i;
      }
      if (ulp > maxUlp) {
        maxUlp = ulp;
        maxUlpIdx = i;
      }

      const absA = Math.abs(a);
      const absB = Math.abs(b);
      if (absA > peakA) peakA = absA;
      if (absB > peakB) peakB = absB;
      sumSqA += a * a;
      sumSqB += b * b;

      const errA = Math.abs(a - ref);
      const errB = Math.abs(b - ref);
      oracleSqA += errA * errA;
      oracleSqB += errB * errB;
      if (errA > oracleMaxAbsA) oracleMaxAbsA = errA;
      if (errB > oracleMaxAbsB) oracleMaxAbsB = errB;

      if (name === "impulse" && isImpulseSilentFrame(i)) {
        if (a !== 0 || b !== 0) {
          nonZeroSilence++;
        }
      }
    }

    const rms = Math.sqrt(sqSum / SEG_LEN);
    const rmsA = Math.sqrt(sumSqA / SEG_LEN);
    const rmsB = Math.sqrt(sumSqB / SEG_LEN);
    const oracleRmsA = Math.sqrt(oracleSqA / SEG_LEN);
    const oracleRmsB = Math.sqrt(oracleSqB / SEG_LEN);

    if (opts.exact && bitExact !== SEG_LEN) {
      segFailures.push(`bitExact ${bitExact}/${SEG_LEN}`);
    }
    if (maxAbs > opts.maxAbs) {
      segFailures.push(`maxAbs ${maxAbs.toExponential(3)} > ${opts.maxAbs.toExponential(3)} at [${maxAbsIdx}]`);
    }
    if (rms > opts.maxRms) {
      segFailures.push(`rms ${rms.toExponential(3)} > ${opts.maxRms.toExponential(3)}`);
    }
    if (maxUlp > opts.maxUlp) {
      segFailures.push(`maxUlp ${maxUlp} > ${opts.maxUlp} at [${maxUlpIdx}]`);
    }
    if (oracleMaxAbsA > ORACLE_MAX_ABS || oracleRmsA > ORACLE_MAX_RMS) {
      segFailures.push(`${opts.labelA} oracle err max=${oracleMaxAbsA.toExponential(3)} rms=${oracleRmsA.toExponential(3)}`);
    }
    if (oracleMaxAbsB > ORACLE_MAX_ABS || oracleRmsB > ORACLE_MAX_RMS) {
      segFailures.push(`${opts.labelB} oracle err max=${oracleMaxAbsB.toExponential(3)} rms=${oracleRmsB.toExponential(3)}`);
    }
    if (rmsA === 0 || rmsB === 0) {
      segFailures.push(`silent output detected (rmsA=${rmsA}, rmsB=${rmsB})`);
    }
    if (name === "impulse" && nonZeroSilence > 0) {
      segFailures.push(`expected exact silence on impulse gaps, saw ${nonZeroSilence} nonzero frames`);
    }

    for (const f of segFailures) failures.push(`${name}: ${f}`);

    totalBitExact += bitExact;
    totalSqSum += sqSum;
    if (maxAbs > totalMaxAbs) totalMaxAbs = maxAbs;
    if (maxUlp > totalMaxUlp) totalMaxUlp = maxUlp;
    if (oracleMaxAbsA > totalOracleMaxAbsA) totalOracleMaxAbsA = oracleMaxAbsA;
    if (oracleMaxAbsB > totalOracleMaxAbsB) totalOracleMaxAbsB = oracleMaxAbsB;

    segments.push({
      name,
      samples: SEG_LEN,
      bitExact,
      mismatches: SEG_LEN - bitExact,
      maxAbsErr: maxAbs,
      maxAbsIdx,
      rmsErr: rms,
      maxUlp,
      maxUlpIdx,
      peakA,
      peakB,
      rmsA,
      rmsB,
      oracleMaxAbsA,
      oracleMaxAbsB,
      oracleRmsA,
      oracleRmsB,
      pass: segFailures.length === 0,
      failures: segFailures,
    });
  }

  return {
    ok: failures.length === 0,
    mode: opts.exact ? "exact" : "tolerance",
    sampleRate: SR,
    totalSamples: EXPECTED_SAMPLES,
    compilers: {
      a: { label: opts.labelA, version: opts.versionA },
      b: { label: opts.labelB, version: opts.versionB },
    },
    tolerances: {
      maxAbs: opts.maxAbs,
      maxRms: opts.maxRms,
      maxUlp: opts.maxUlp,
      oracleMaxAbs: ORACLE_MAX_ABS,
      oracleMaxRms: ORACLE_MAX_RMS,
    },
    overall: {
      bitExact: totalBitExact,
      mismatches: EXPECTED_SAMPLES - totalBitExact,
      maxAbsErr: totalMaxAbs,
      rmsErr: Math.sqrt(totalSqSum / EXPECTED_SAMPLES),
      maxUlp: totalMaxUlp,
      oracleMaxAbsA: totalOracleMaxAbsA,
      oracleMaxAbsB: totalOracleMaxAbsB,
    },
    segments,
    failures,
  };
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const dataA = readF32Le(opts.pathA, opts.labelA);
  const dataB = readF32Le(opts.pathB, opts.labelB);
  const oracle = buildOracle();
  const report = analyze(dataA, dataB, oracle, opts);

  if (opts.jsonPath) {
    writeFileSync(opts.jsonPath, JSON.stringify(report, null, 2) + "\n", {flag:"wx"});
  }

  console.log(`Issue #15 Blood DSP probe comparison (${report.mode})`);
  console.log(`  A: ${opts.labelA} — ${opts.versionA}`);
  console.log(`  B: ${opts.labelB} — ${opts.versionB}`);
  console.log(
    `  tolerances: maxAbs<=${opts.maxAbs.toExponential(3)} rms<=${opts.maxRms.toExponential(3)} maxUlp<=${opts.maxUlp} | oracle: maxAbs<=${ORACLE_MAX_ABS.toExponential(3)} rms<=${ORACLE_MAX_RMS.toExponential(3)}`
  );
  console.log("");
  console.log(
    "segment     | bitExact   | maxAbs     | rms        | maxUlp | oracleA    | oracleB    | status"
  );
  console.log(
    "------------+------------+------------+------------+--------+------------+------------+-------"
  );
  for (const s of report.segments) {
    const line = [
      s.name.padEnd(11),
      `${s.bitExact}/${s.samples}`.padEnd(10),
      s.maxAbsErr.toExponential(2).padEnd(10),
      s.rmsErr.toExponential(2).padEnd(10),
      String(s.maxUlp).padEnd(6),
      s.oracleMaxAbsA.toExponential(2).padEnd(10),
      s.oracleMaxAbsB.toExponential(2).padEnd(10),
      s.pass ? "PASS" : "FAIL",
    ].join(" | ");
    console.log(line);
  }
  console.log("");
  console.log(
    `overall: bitExact=${report.overall.bitExact}/${report.totalSamples} maxAbs=${report.overall.maxAbsErr.toExponential(3)} rms=${report.overall.rmsErr.toExponential(3)} maxUlp=${report.overall.maxUlp}`
  );

  if (!report.ok) {
    console.error("FAIL:");
    for (const f of report.failures) console.error(`  - ${f}`);
    process.exit(1);
  }
  console.log("PASS");
}

main();
