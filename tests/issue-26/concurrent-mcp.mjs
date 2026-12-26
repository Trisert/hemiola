#!/usr/bin/env node
// Issue #26: Two concurrent MCP clients editing the same base revision.
// Verifies optimistic concurrency conflicts, zero partial mutations,
// selective re-inspection before retry, and snapshot integrity.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const testDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(testDir, '../..');
const hemiolaRoot = path.resolve(process.env.HEMIOLA_ROOT || repoRoot);
const hemBin = path.resolve(
  process.env.HEM_BIN || path.join(hemiolaRoot, 'rust/target/release/hem'),
);

if (!fs.existsSync(hemBin)) {
  throw new Error(`hem binary not found at ${hemBin} (set HEM_BIN to override)`);
}

// Always isolate runtime state in a short directory under TMPDIR (or ~/.cache).
const baseTmp = process.env.TMPDIR || path.join(os.homedir(), '.cache');
fs.mkdirSync(baseTmp, { recursive: true });
const runDir = fs.mkdtempSync(path.join(baseTmp, 'hem26.'));
const sockPath = path.join(runDir, 'd.sock');
const sampleRoot = path.join(runDir, 'samples');
fs.mkdirSync(sampleRoot, { recursive: true });

if (Buffer.byteLength(sockPath) >= 104) {
  throw new Error(`Unix socket path too long (${Buffer.byteLength(sockPath)} bytes): ${sockPath}`);
}

const env = {
  ...process.env,
  HEMIOLA_ROOT: hemiolaRoot,
  HEMIOLA_SAMPLES: sampleRoot,
  SB_DAEMON_SOCK: sockPath,
  TMPDIR: runDir,
};

const SESSION = 'issue26-conflict';
const REQUIRED_TOOLS = [
  'engine_info',
  'song_validate',
  'song_status',
  'song_source',
  'song_script',
  'song_inspect',
  'song_patch',
  'song_snapshot_save',
  'song_snapshot_list',
  'song_snapshot_restore',
];

const BASE_SOURCE = `// @hemiola 2
// Synthetic fixture for issue #26 concurrent MCP conflict test
const p = daw.project({ title: 'Issue 26 Base', tempo: 120, bars: 2 })
p.channel('kick', { synth: 'kick', gainDb: -2 })
p.channel('bass', { synth: 'bass', gainDb: -6 })
p.channel('lead', { synth: 'lead', gainDb: -8 })
const kPat = p.pattern('kPat', { bars: 1 }).steps('kick', 'x . . . x . . . x . . . x . . .')
const bPat = p.pattern('bPat', { bars: 1 }).notes('bass', [{ beat: 0, dur: 1, note: 'c2' }, { beat: 2, dur: 1, note: 'g2' }])
const lPat = p.pattern('lPat', { bars: 1 }).notes('lead', [{ beat: 0, dur: 0.5, note: 'e4' }, { beat: 2, dur: 0.5, note: 'g4' }])
p.clip(kPat, { bar: 0, repeat: 2 })
p.clip(bPat, { bar: 0, repeat: 2 })
p.clip(lPat, { bar: 0, repeat: 2 })
`;

function createMcpClient(label) {
  const proc = spawn(hemBin, ['mcp'], {
    cwd: hemiolaRoot,
    env,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const rl = readline.createInterface({ input: proc.stdout });
  const pending = new Map();
  let nextId = 1;
  let stderr = '';
  let closed = false;

  proc.stderr.on('data', (chunk) => {
    stderr += chunk.toString();
  });
  rl.on('line', (line) => {
    if (!line.trim()) return;
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      return;
    }
    if (msg.id !== undefined && pending.has(msg.id)) {
      const entry = pending.get(msg.id);
      pending.delete(msg.id);
      clearTimeout(entry.timer);
      entry.resolve(msg);
    }
  });
  proc.on('exit', (code, signal) => {
    closed = true;
    for (const [id, entry] of pending) {
      clearTimeout(entry.timer);
      entry.reject(new Error(`${label} exited early (code=${code}, signal=${signal}): ${stderr.slice(-400)}`));
      pending.delete(id);
    }
  });

  function send(method, params = {}, timeoutMs = 20000) {
    if (closed) {
      return Promise.reject(new Error(`${label} already closed`));
    }
    const id = nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`${label} RPC timeout on ${method} (id=${id})`));
      }, timeoutMs);
      pending.set(id, { resolve, reject, timer });
      proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });
  }

  function notify(method, params = {}) {
    if (!closed) {
      proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n');
    }
  }

  async function callTool(name, args = {}) {
    const resp = await send('tools/call', { name, arguments: args });
    assert.ok(resp.result, `${label} ${name} missing result: ${JSON.stringify(resp)}`);
    const text = resp.result.content?.[0]?.text ?? '';
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      throw new Error(`${label} ${name} returned non-JSON text: ${text.slice(0, 300)}`);
    }
    return { isError: Boolean(resp.result.isError), data, raw: resp };
  }

  async function init() {
    const res = await send('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: label, version: '1.0.0' },
    });
    assert.equal(res.result?.serverInfo?.name, 'hemiola', `${label} unexpected serverInfo`);
    assert.ok(res.result?.capabilities?.tools, `${label} missing tools capability`);
    notify('notifications/initialized');
    const list = await send('tools/list');
    const names = (list.result?.tools || []).map((t) => t.name);
    for (const tool of REQUIRED_TOOLS) {
      assert.ok(names.includes(tool), `${label} missing tool ${tool}`);
    }
    return names.length;
  }

  async function close() {
    if (closed) return;
    rl.close();
    proc.stdin.end();
    await new Promise((resolve) => {
      const t = setTimeout(() => {
        try { proc.kill('SIGKILL'); } catch {}
        resolve();
      }, 2000);
      proc.once('exit', () => {
        clearTimeout(t);
        resolve();
      });
      try { proc.kill('SIGTERM'); } catch {}
    });
  }

  return { label, send, callTool, init, close, stderr: () => stderr };
}

function stopPrivateDaemon() {
  if (!fs.existsSync(sockPath)) return;
  spawnSync(hemBin, ['daemon', 'stop'], {
    cwd: hemiolaRoot,
    env,
    encoding: 'utf8',
    timeout: 10000,
  });
}

function errorMessageOf(res) {
  return String(res.data?.error || res.data?.message || JSON.stringify(res.data));
}

function assertConflict(res, context) {
  assert.equal(res.isError, true, `${context}: expected isError=true, got ${JSON.stringify(res.data)}`);
  const msg = errorMessageOf(res);
  assert.match(msg, /session changed|inspect again|reload the latest revision/i, `${context}: unexpected error: ${msg}`);
  return msg;
}

function expectSingleWinner(results, context) {
  const winners = results.filter((r) => !r.res.isError);
  const losers = results.filter((r) => r.res.isError);
  assert.equal(winners.length, 1, `${context}: expected exactly 1 winner, got ${winners.length}: ${JSON.stringify(results.map((r) => ({ who: r.who, isError: r.res.isError, data: r.res.data })))}`);
  assert.equal(losers.length, 1, `${context}: expected exactly 1 conflict loser, got ${losers.length}`);
  const conflictMsg = assertConflict(losers[0].res, `${context} loser (${losers[0].who})`);
  return { winner: winners[0], loser: losers[0], conflictMsg };
}

let clientA;
let clientB;

try {
  clientA = createMcpClient('mcp-client-a');
  clientB = createMcpClient('mcp-client-b');

  // Initialize A first to bring up the private daemon cleanly, then attach B to the same socket.
  const toolCountA = await clientA.init();
  const toolCountB = await clientB.init();
  assert.equal(toolCountA, toolCountB, 'both clients should see the same tool count');

  const infoA = await clientA.callTool('engine_info');
  const infoB = await clientB.callTool('engine_info');
  assert.equal(infoA.isError, false, 'client A engine_info');
  assert.equal(infoB.isError, false, 'client B engine_info');
  assert.equal(infoA.data.compatible, true, 'client A daemon must be compatible');
  assert.equal(infoB.data.compatible, true, 'client B daemon must be compatible');
  assert.equal(infoA.data.daemon?.pid, infoB.data.daemon?.pid, 'both clients must share the same private daemon PID');
  const daemonPid = infoA.data.daemon.pid;
  console.log('init OK', { daemonPid, tools: toolCountA, socket: sockPath });

  // Strict validation of the synthetic base v2 script before loading.
  const val = await clientA.callTool('song_validate', { source: BASE_SOURCE, strict: true });
  assert.equal(val.isError, false, `base song_validate failed: ${JSON.stringify(val.data)}`);

  // Seed session and save baseline snapshot.
  const seeded = await clientA.callTool('song_script', { name: SESSION, source: BASE_SOURCE });
  assert.equal(seeded.isError, false, `seed song_script failed: ${JSON.stringify(seeded.data)}`);
  const baseSnap = await clientA.callTool('song_snapshot_save', { name: SESSION, label: 'base' });
  assert.equal(baseSnap.isError, false, `base snapshot save failed: ${JSON.stringify(baseSnap.data)}`);
  assert.equal(baseSnap.data.saved, true);
  assert.equal(baseSnap.data.snapshot.id, 's1');
  assert.equal(baseSnap.data.snapshot.label, 'base');

  // Both clients read the shared base revision via selective summary inspection.
  const sumA0 = await clientA.callTool('song_inspect', { name: SESSION, view: 'summary' });
  const sumB0 = await clientB.callTool('song_inspect', { name: SESSION, view: 'summary' });
  assert.equal(sumA0.isError, false);
  assert.equal(sumB0.isError, false);
  assert.equal(sumA0.data.rev, sumB0.data.rev, 'clients must start on same rev');
  assert.equal(sumA0.data.sourceHash, sumB0.data.sourceHash, 'clients must start on same sourceHash');
  assert.equal(sumA0.data.events, 16, 'expected 8 kick + 4 bass + 4 lead events over 2 bars');

  const baseRev = sumA0.data.rev;
  const baseHash = sumA0.data.sourceHash;
  console.log('base seeded OK', { session: SESSION, rev: baseRev, hash: baseHash, events: sumA0.data.events });

  // ---------------------------------------------------------------------------
  // 1. Concurrent song_patch race on the same base revision (multi-edit loser check).
  // ---------------------------------------------------------------------------
  const editsA = [
    { find: "p.channel('bass', { synth: 'bass', gainDb: -6 })", replace: "p.channel('bass', { synth: 'bass', gainDb: -4 })" },
    { find: "{ beat: 2, dur: 1, note: 'g2' }", replace: "{ beat: 2, dur: 1, note: 'f2' }" },
  ];
  const editsB = [
    { find: "p.channel('lead', { synth: 'lead', gainDb: -8 })", replace: "p.channel('lead', { synth: 'lead', gainDb: -5 })" },
    { find: "{ beat: 2, dur: 0.5, note: 'g4' }", replace: "{ beat: 2, dur: 0.5, note: 'a4' }" },
  ];

  const patchRace = await Promise.all([
    clientA.callTool('song_patch', { name: SESSION, rev: baseRev, sourceHash: baseHash, edits: editsA }).then((res) => ({ who: 'A', edits: editsA, channel: 'bass', findHint: "p.channel('bass'", res })),
    clientB.callTool('song_patch', { name: SESSION, rev: baseRev, sourceHash: baseHash, edits: editsB }).then((res) => ({ who: 'B', edits: editsB, channel: 'lead', findHint: "p.channel('lead'", res })),
  ]);

  const patchOutcome = expectSingleWinner(patchRace, 'song_patch race');
  const patchWinner = patchOutcome.winner;
  const patchLoser = patchOutcome.loser;
  assert.equal(patchWinner.res.data.applied, true);
  assert.equal(patchWinner.res.data.rev, baseRev + 1);
  assert.notEqual(patchWinner.res.data.sourceHash, baseHash);

  // Verify no partial mutation: winner edits present, BOTH loser edits absent.
  const afterPatchSourceRes = await clientA.callTool('song_source', { name: SESSION });
  assert.equal(afterPatchSourceRes.isError, false);
  const afterPatchSource = afterPatchSourceRes.data.source;
  for (const e of patchWinner.edits) {
    assert.ok(afterPatchSource.includes(e.replace), `winner edit missing: ${e.replace}`);
    assert.ok(!afterPatchSource.includes(e.find), `winner old text still present: ${e.find}`);
  }
  for (const e of patchLoser.edits) {
    assert.ok(afterPatchSource.includes(e.find), `loser original text unexpectedly mutated: ${e.find}`);
    assert.ok(!afterPatchSource.includes(e.replace), `loser edit leaked (partial mutation): ${e.replace}`);
  }

  const afterPatchStatus = await clientB.callTool('song_inspect', { name: SESSION, view: 'summary' });
  assert.equal(afterPatchStatus.data.rev, baseRev + 1);
  assert.equal(afterPatchStatus.data.sourceHash, patchWinner.res.data.sourceHash);
  console.log('song_patch race OK', { winner: patchWinner.who, loser: patchLoser.who, conflict: patchOutcome.conflictMsg, rev: afterPatchStatus.data.rev });

  // Selective inspection by the losing client before retrying its patch.
  const loserClient = patchLoser.who === 'A' ? clientA : clientB;
  const reSum = await loserClient.callTool('song_inspect', { name: SESSION, view: 'summary' });
  const reChan = await loserClient.callTool('song_inspect', { name: SESSION, view: 'channels', channel: patchLoser.channel, limit: 4 });
  const reEvents = await loserClient.callTool('song_inspect', { name: SESSION, view: 'events', channel: patchLoser.channel, bar: 0, bars: 1, limit: 8 });
  const reSrc = await loserClient.callTool('song_inspect', { name: SESSION, view: 'source', find: patchLoser.findHint, limit: 4 });
  assert.equal(reSum.isError, false);
  assert.equal(reChan.isError, false);
  assert.equal(reEvents.isError, false);
  assert.equal(reSrc.isError, false);
  assert.equal(reChan.data.total, 1, 'selective channel inspect should return 1 channel');
  assert.equal(reEvents.data.total, 2, 'selective bar-0 event inspect should return 2 events');
  assert.ok(reSrc.data.items?.[0]?.text.includes(patchLoser.findHint), 'selective source inspect should locate target line');
  assert.equal(reSrc.data.rev, reSum.data.rev);
  assert.equal(reSrc.data.sourceHash, reSum.data.sourceHash);

  // Retry loser patch with fresh rev + sourceHash from selective inspection.
  const retryPatch = await loserClient.callTool('song_patch', {
    name: SESSION,
    rev: reSrc.data.rev,
    sourceHash: reSrc.data.sourceHash,
    edits: patchLoser.edits,
  });
  assert.equal(retryPatch.isError, false, `loser retry song_patch failed: ${JSON.stringify(retryPatch.data)}`);
  assert.equal(retryPatch.data.applied, true);
  assert.equal(retryPatch.data.rev, baseRev + 2);

  // Confirm both clients' edits coexist cleanly and save snapshot s2.
  const mergedSrc = (await clientA.callTool('song_source', { name: SESSION })).data.source;
  for (const e of [...editsA, ...editsB]) {
    assert.ok(mergedSrc.includes(e.replace), `merged source missing edit: ${e.replace}`);
    assert.ok(!mergedSrc.includes(e.find), `merged source retains stale text: ${e.find}`);
  }
  const snapBoth = await clientA.callTool('song_snapshot_save', { name: SESSION, label: 'after-both' });
  assert.equal(snapBoth.isError, false);
  assert.equal(snapBoth.data.snapshot.id, 's2');
  const bothRev = retryPatch.data.rev;
  const bothHash = retryPatch.data.sourceHash;
  console.log('selective inspect + retry OK', { rev: bothRev, hash: bothHash, snapshot: snapBoth.data.snapshot.id });

  // ---------------------------------------------------------------------------
  // 2. Concurrent song_script race on the same base revision.
  // ---------------------------------------------------------------------------
  const scriptA = mergedSrc
    .replace("title: 'Issue 26 Base'", "title: 'Issue 26 Script A'")
    .replace('tempo: 120', 'tempo: 132');
  const scriptB = mergedSrc
    .replace("title: 'Issue 26 Base'", "title: 'Issue 26 Script B'")
    .replace('tempo: 120', 'tempo: 140');

  const scriptRace = await Promise.all([
    clientA.callTool('song_script', { name: SESSION, source: scriptA, rev: bothRev, sourceHash: bothHash }).then((res) => ({ who: 'A', title: 'Issue 26 Script A', tempo: 132, res })),
    clientB.callTool('song_script', { name: SESSION, source: scriptB, rev: bothRev, sourceHash: bothHash }).then((res) => ({ who: 'B', title: 'Issue 26 Script B', tempo: 140, res })),
  ]);

  const scriptOutcome = expectSingleWinner(scriptRace, 'song_script race');
  assert.equal(scriptOutcome.winner.res.data.rev, bothRev + 1);
  assert.equal(scriptOutcome.winner.res.data.title, scriptOutcome.winner.title);
  assert.equal(scriptOutcome.winner.res.data.tempo, scriptOutcome.winner.tempo);

  const scriptLoserClient = scriptOutcome.loser.who === 'A' ? clientA : clientB;
  const postScriptInspect = await scriptLoserClient.callTool('song_inspect', { name: SESSION, view: 'summary' });
  assert.equal(postScriptInspect.data.rev, bothRev + 1);
  assert.equal(postScriptInspect.data.tempo, scriptOutcome.winner.tempo, 'loser tempo must not leak');
  const postScriptSrcLine = await scriptLoserClient.callTool('song_inspect', { name: SESSION, view: 'source', find: 'const p = daw.project', limit: 2 });
  assert.ok(postScriptSrcLine.data.items?.[0]?.text.includes(scriptOutcome.winner.title));

  // Retry losing client's change cleanly on top of winner via song_script.
  const mergedScriptSource = (await scriptLoserClient.callTool('song_source', { name: SESSION })).data.source
    .replace(`tempo: ${scriptOutcome.winner.tempo}`, 'tempo: 128')
    .replace(scriptOutcome.winner.title, 'Issue 26 Script Merged');
  const retryScript = await scriptLoserClient.callTool('song_script', {
    name: SESSION,
    source: mergedScriptSource,
    rev: postScriptInspect.data.rev,
    sourceHash: postScriptInspect.data.sourceHash,
  });
  assert.equal(retryScript.isError, false, `retry song_script failed: ${JSON.stringify(retryScript.data)}`);
  assert.equal(retryScript.data.rev, bothRev + 2);
  assert.equal(retryScript.data.tempo, 128);
  assert.equal(retryScript.data.title, 'Issue 26 Script Merged');

  const snapMerged = await clientB.callTool('song_snapshot_save', { name: SESSION, label: 'after-script-merge' });
  assert.equal(snapMerged.isError, false);
  assert.equal(snapMerged.data.snapshot.id, 's3');
  const mergedRev = retryScript.data.rev;
  const mergedHash = retryScript.data.sourceHash;
  console.log('song_script race + retry OK', { winner: scriptOutcome.winner.who, rev: mergedRev, snapshot: snapMerged.data.snapshot.id });

  // ---------------------------------------------------------------------------
  // 3. Snapshot restore guards, concurrent restore race, and snapshot integrity.
  // ---------------------------------------------------------------------------
  const staleRestore = await clientA.callTool('song_snapshot_restore', {
    name: SESSION,
    id: 'base',
    rev: baseRev,
    sourceHash: baseHash,
  });
  assertConflict(staleRestore, 'stale song_snapshot_restore');
  const unchanged = await clientB.callTool('song_inspect', { name: SESSION, view: 'summary' });
  assert.equal(unchanged.data.rev, mergedRev, 'stale restore must not bump rev');
  assert.equal(unchanged.data.sourceHash, mergedHash, 'stale restore must not change sourceHash');

  const restoreRace = await Promise.all([
    clientA.callTool('song_snapshot_restore', { name: SESSION, id: 'base', rev: mergedRev, sourceHash: mergedHash }).then((res) => ({ who: 'A', expectedId: 's1', expectedHash: baseHash, expectedTempo: 120, res })),
    clientB.callTool('song_snapshot_restore', { name: SESSION, id: 'after-both', rev: mergedRev, sourceHash: mergedHash }).then((res) => ({ who: 'B', expectedId: 's2', expectedHash: bothHash, expectedTempo: 120, res })),
  ]);
  const restoreOutcome = expectSingleWinner(restoreRace, 'song_snapshot_restore race');
  assert.equal(restoreOutcome.winner.res.data.restored, restoreOutcome.winner.expectedId);
  assert.equal(restoreOutcome.winner.res.data.sourceHash, restoreOutcome.winner.expectedHash);
  assert.equal(restoreOutcome.winner.res.data.rev, mergedRev + 1);

  // Verify snapshot list from both clients retains all 3 immutable snapshots.
  const listA = await clientA.callTool('song_snapshot_list', { name: SESSION });
  const listB = await clientB.callTool('song_snapshot_list', { name: SESSION });
  assert.deepEqual(listA.data.snapshots, listB.data.snapshots, 'both clients must see identical snapshot history');
  assert.deepEqual(
    listA.data.snapshots.map((s) => ({ id: s.id, label: s.label, rev: s.rev, events: s.events })),
    [
      { id: 's1', label: 'base', rev: baseRev, events: 16 },
      { id: 's2', label: 'after-both', rev: bothRev, events: 16 },
      { id: 's3', label: 'after-script-merge', rev: mergedRev, events: 16 },
    ],
  );

  // Explicitly restore s1 (base) and s2 (after-both) using fresh rev guards and confirm exact hashes.
  const cur1 = await clientA.callTool('song_inspect', { name: SESSION, view: 'summary' });
  const backToBase = await clientA.callTool('song_snapshot_restore', {
    name: SESSION,
    id: 's1',
    rev: cur1.data.rev,
    sourceHash: cur1.data.sourceHash,
  });
  assert.equal(backToBase.isError, false);
  assert.equal(backToBase.data.restored, 's1');
  assert.equal(backToBase.data.sourceHash, baseHash);
  assert.equal(backToBase.data.tempo, 120);
  assert.equal(backToBase.data.events, 16);

  const cur2 = await clientB.callTool('song_inspect', { name: SESSION, view: 'summary' });
  const backToBoth = await clientB.callTool('song_snapshot_restore', {
    name: SESSION,
    id: 's2',
    rev: cur2.data.rev,
    sourceHash: cur2.data.sourceHash,
  });
  assert.equal(backToBoth.isError, false);
  assert.equal(backToBoth.data.restored, 's2');
  assert.equal(backToBoth.data.sourceHash, bothHash);
  const finalSrc = (await clientB.callTool('song_source', { name: SESSION })).data.source;
  for (const e of [...editsA, ...editsB]) {
    assert.ok(finalSrc.includes(e.replace), `restored s2 missing edit: ${e.replace}`);
  }
  console.log('snapshot guards + race + verification OK', {
    raceWinner: restoreOutcome.winner.who,
    snapshots: listA.data.snapshots.map((s) => `${s.id}:${s.label}@r${s.rev}`),
    finalRev: backToBoth.data.rev,
  });

  console.log('ISSUE-26 CONCURRENT MCP PASSED');
} finally {
  await clientA?.close();
  await clientB?.close();
  stopPrivateDaemon();
  fs.rmSync(runDir, { recursive: true, force: true });
}
