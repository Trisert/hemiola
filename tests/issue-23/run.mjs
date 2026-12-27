// Bun-only verification harness for Issue #23 (bounded streaming prototype).
// Expects the example binary to already be built (no cargo build inside this test).

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const ROOT = path.resolve(import.meta.dir, "../..");
const BIN =
  process.env.STREAM_23_BIN ??
  path.join(ROOT, "rust/target/release/examples/stream-23");
const SHORT_SEC = Number(process.env.SHORT_SEC ?? "5");
const LONG_SEC = Number(process.env.LONG_SEC ?? "60");
const BLOCK_FRAMES = Number(process.env.BLOCK_FRAMES ?? "1024");

if (!fs.existsSync(BIN)) {
  console.error(
    `Missing example binary: ${BIN}\nBuild it first with:\n  cargo build --manifest-path rust/Cargo.toml --release --locked --example stream-23`
  );
  process.exit(1);
}

function runBin(args, expectOk = true) {
  const proc = Bun.spawnSync([BIN, ...args], {
    stdout: "pipe",
    stderr: "pipe",
    env: process.env,
  });
  const stdout = new TextDecoder().decode(proc.stdout);
  const stderr = new TextDecoder().decode(proc.stderr);
  if (expectOk && proc.exitCode !== 0) {
    throw new Error(`stream-23 ${args.join(" ")} failed (${proc.exitCode}): ${stderr}`);
  }
  if (!expectOk && proc.exitCode === 0) {
    throw new Error(`stream-23 ${args.join(" ")} unexpectedly succeeded: ${stdout}`);
  }
  return { exitCode: proc.exitCode, stdout, stderr };
}

function inspectStereoWav(filePath, expectedFrames) {
  const buf = fs.readFileSync(filePath);
  assert.ok(buf.length >= 44, "WAV shorter than 44 bytes");
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  assert.equal(buf.subarray(0, 4).toString("ascii"), "RIFF");
  assert.equal(buf.subarray(8, 12).toString("ascii"), "WAVE");
  assert.equal(dv.getUint16(20, true), 1, "PCM format");
  assert.equal(dv.getUint16(22, true), 2, "stereo channels");
  assert.equal(dv.getUint32(24, true), 48000, "48 kHz sample rate");
  assert.equal(dv.getUint16(34, true), 16, "PCM16");
  const dataLen = dv.getUint32(40, true);
  assert.equal(dataLen, expectedFrames * 4, "data byte length matches stereo PCM16 frames");
  assert.equal(buf.length, 44 + dataLen, "file size matches header");
  assert.equal(dv.getUint32(4, true), 36 + dataLen, "RIFF chunk size matches");
}

const tmpBase = process.env.TMPDIR || os.tmpdir();
const workDir = fs.mkdtempSync(path.join(tmpBase, "hem-issue-23-"));

try {
  // 1. In-process parity, FX tail, partial blocks, cancellation, and Blood output-only checks.
  const verifyRes = runBin(["verify"]);
  const verify = JSON.parse(verifyRes.stdout);
  assert.equal(verify.ok, true);
  assert.equal(verify.bloodOutputOnlyCheck.synthesisStreaming, false);
  assert.equal(verify.bloodOutputOnlyCheck.outputStreaming, true);
  assert.equal(verify.bloodOutputOnlyCheck.wavExactMatchToOffline, true);
  assert.equal(verify.cancellationCheck.sentinelPreserved, true);
  assert.equal(verify.cancellationCheck.absentTargetNotCreated, true);
  assert.equal(verify.cancellationCheck.tempLeftovers, 0);
  assert.equal(verify.fxTailCheck.mismatchedSamples, 0);
  assert.equal(verify.fxTailCheck.prefixMismatchedSamples, 0);
  assert.equal(verify.samplePlaneRejected, true);
  for (const row of verify.blockParityChecks) {
    assert.equal(row.mismatchedSamples, 0, `block ${row.blockFrames} parity`);
    assert.equal(row.maxAbsDiff, 0, `block ${row.blockFrames} maxAbsDiff`);
  }

  // 2. Separate-process memory scaling measurements (isolated VmHWM per process).
  const runBench = (mode, sec, name) => {
    const out = path.join(workDir, `${name}.wav`);
    const res = runBin([
      "bench-mem",
      "--mode",
      mode,
      "--duration-sec",
      String(sec),
      "--block-frames",
      String(BLOCK_FRAMES),
      "--out",
      out,
    ]);
    const data = JSON.parse(res.stdout);
    inspectStereoWav(out, Math.round(sec * 48000));
    fs.rmSync(out, { force: true });
    return data;
  };

  const stShort = runBench("stateful-stream", SHORT_SEC, "st-short");
  const stLong = runBench("stateful-stream", LONG_SEC, "st-long");
  const offLong = runBench("stateful-offline", LONG_SEC, "off-long");
  const bloodLong = runBench("blood-output-only", LONG_SEC, "blood-long");

  assert.equal(stLong.synthesisStreaming, true);
  assert.equal(stLong.memory.offlinePcmBytes, 0);
  assert.equal(offLong.synthesisStreaming, false);
  assert.equal(bloodLong.synthesisStreaming, false);
  if (process.platform === "linux" && LONG_SEC >= 60 && SHORT_SEC <= 5 && BLOCK_FRAMES === 1024) {
    const peaks = [stShort, stLong, offLong].map(r => r.memory.vmHwmKiB);
    assert.ok(peaks.every(n => Number.isFinite(n) && n > 0), "missing Linux peak RSS");
    const pcmKiB = offLong.memory.offlinePcmBytes / 1024;
    assert.ok(peaks[1] - peaks[0] < pcmKiB / 2, `stream RSS growth: ${peaks}`);
    assert.ok(peaks[2] - peaks[1] > pcmKiB / 2, `offline RSS gap: ${peaks}`);
  }
  assert.ok(
    stLong.memory.dspStateBytes === stShort.memory.dspStateBytes,
    "stateful DSP state memory must stay constant with duration"
  );
  assert.ok(
    stLong.memory.peakTrackedBytes < offLong.memory.peakTrackedBytes,
    "streaming tracked peak memory must be smaller than offline PCM"
  );

  // 3. CLI-level atomic cancellation test.
  const sentinelPath = path.join(workDir, "sentinel.wav");
  const sentinelContent = "DO-NOT-CLOBBER-ISSUE-23";
  fs.writeFileSync(sentinelPath, sentinelContent);
  runBin(
    [
      "bench-mem",
      "--mode",
      "stateful-stream",
      "--duration-sec",
      "10",
      "--block-frames",
      "1024",
      "--cancel-after-blocks",
      "3",
      "--out",
      sentinelPath,
    ],
    false
  );
  assert.equal(fs.readFileSync(sentinelPath, "utf8"), sentinelContent);
  const leftovers = fs
    .readdirSync(workDir)
    .filter((name) => name.startsWith(".hem-stream-"));
  assert.equal(leftovers.length, 0, "no temp files after CLI cancellation");

  // 4. Blood comparison report (explicitly documents synthesis vs output-only).
  const cmpDir = path.join(workDir, "cmp");
  const cmpRes = runBin([
    "blood-compare",
    "--duration-sec",
    "1.5",
    "--block-frames",
    "257",
    "--out-dir",
    cmpDir,
  ]);
  const cmp = JSON.parse(cmpRes.stdout);
  assert.equal(cmp.statefulRustStream.synthesisStreaming, true);
  assert.equal(cmp.bloodOutputOnly.synthesisStreaming, false);
  inspectStereoWav(path.join(cmpDir, "stateful-rust-stream.wav"), Math.round(1.5 * 48000));
  inspectStereoWav(path.join(cmpDir, "blood-output-only.wav"), Math.round(1.5 * 48000));

  console.log(
    JSON.stringify(
      {
        ok: true,
        shortSec: SHORT_SEC,
        longSec: LONG_SEC,
        blockFrames: BLOCK_FRAMES,
        verifySummary: {
          blockSizesTested: verify.blockParityChecks.map((r) => r.blockFrames),
          fxTailRms: verify.fxTailCheck.rmsAfterNote,
          partialBlocksTested: verify.partialBlockChecks.length,
        },
        memoryComparison: {
          statefulStreamShort: stShort.memory,
          statefulStreamLong: stLong.memory,
          statefulOfflineLong: offLong.memory,
          bloodOutputOnlyLong: bloodLong.memory,
        },
      },
      null,
      2
    )
  );
} finally {
  fs.rmSync(workDir, { recursive: true, force: true });
}
