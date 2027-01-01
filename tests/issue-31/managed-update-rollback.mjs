#!/usr/bin/env bun
// Issue #31: Managed update and rollback harness using disposable installation roots
// and strictly two Unix daemon sockets (sockA = active/old, sockB = candidate/new
// exported by the updater-generated launcher).
//
// Uses a PATH-prepended stub at $FAKE_HOME/.cargo/bin/cargo so no real Cargo build,
// network fetch, or modification of the caller's real ~/.local installation occurs.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

function hasUnsafeControlChars(value) {
  return /[\x00-\x1f\x7f]/.test(value);
}

function assertSafePath(value, label) {
  assert.equal(typeof value, 'string', `${label}: path must be a string`);
  assert.ok(value.length > 0, `${label}: path must not be empty`);
  assert.ok(!hasUnsafeControlChars(value), `${label}: path contains control characters`);
  assert.ok(path.isAbsolute(value), `${label}: path must be absolute: ${value}`);
  assert.ok(!value.split(path.sep).includes('..'), `${label}: path must not contain '..': ${value}`);
}

const MAX_SOCK_BYTES = 100;
const SOCK_REL_PREFIX = 'h/.local/share/hemiola/sockets';
// Reserve room for up to a 10-digit PID plus 12-hex SHA prefix in rust/src/update.rs:sock_for.
const WORST_CASE_CAND_SOCK = 'hm-9999999999-0123456789ab.sock';

function fitsSocketBudget(baseDir) {
  const probe = path.join(baseDir, 'h31.XXXXXX', SOCK_REL_PREFIX, WORST_CASE_CAND_SOCK);
  return Buffer.byteLength(probe) <= MAX_SOCK_BYTES;
}

function assertSafeBaseDir(dir, label) {
  assertSafePath(dir, label);
  const st = fs.lstatSync(dir);
  assert.ok(!st.isSymbolicLink(), `${label}: must not be a symlink: ${dir}`);
  assert.ok(st.isDirectory(), `${label}: must be a directory: ${dir}`);
  const uid = process.getuid();
  const groupOrOtherWrite = (st.mode & 0o022) !== 0;
  const sticky = (st.mode & 0o1000) !== 0;
  if (groupOrOtherWrite) {
    assert.ok(sticky, `${label}: writable directory must have sticky bit: ${dir}`);
  } else {
    assert.equal(st.uid, uid, `${label}: non-sticky base directory must be owned by uid ${uid}: ${dir}`);
  }
  return fs.realpathSync(dir);
}

function assertPrivateDir(dir, label) {
  assertSafePath(dir, label);
  const st = fs.lstatSync(dir);
  assert.ok(!st.isSymbolicLink(), `${label}: must not be a symlink: ${dir}`);
  assert.ok(st.isDirectory(), `${label}: must be a directory: ${dir}`);
  assert.equal(st.uid, process.getuid(), `${label}: must be owned by current uid: ${dir}`);
  assert.equal(st.mode & 0o077, 0, `${label}: must be private (mode 0700): ${dir}`);
  return fs.realpathSync(dir);
}

function assertSafeSockPath(sockPath, expectedParent, label) {
  assertSafePath(sockPath, label);
  assert.ok(sockPath.endsWith('.sock'), `${label}: socket path must end with .sock: ${sockPath}`);
  assert.ok(
    Buffer.byteLength(sockPath) <= MAX_SOCK_BYTES,
    `${label}: Unix socket path too long (${Buffer.byteLength(sockPath)} bytes): ${sockPath}`,
  );
  const parent = path.dirname(sockPath);
  assert.equal(parent, expectedParent, `${label}: socket escaped expected dir (${expectedParent}): ${sockPath}`);
  try {
    assert.ok(!fs.lstatSync(sockPath).isSymbolicLink(), `${label}: socket must not be a symlink: ${sockPath}`);
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
}

function parseShWord(raw, label) {
  if (!raw) throw new Error(`${label}: empty shell word`);
  if (/^[A-Za-z0-9_@%+=:,./-]+$/.test(raw)) return raw;
  if (raw.startsWith("'") && raw.endsWith("'") && raw.length >= 2) {
    const inner = raw.slice(1, -1);
    if (inner.replace(/'\\''/g, '').includes("'")) {
      throw new Error(`${label}: malformed single-quoted shell word: ${raw}`);
    }
    return inner.replace(/'\\''/g, "'");
  }
  throw new Error(`${label}: unsupported or unsafe shell word: ${raw}`);
}

function parseLauncher(launcherPath) {
  assertSafePath(launcherPath, 'newLauncher');
  const text = fs.readFileSync(launcherPath, 'utf8');
  const lines = text.split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  assert.equal(lines[0], '#!/bin/sh', 'newLauncher must start with #!/bin/sh');
  const found = { sock: null, root: null, exec: null };
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith('export SB_DAEMON_SOCK=')) {
      assert.equal(found.sock, null, 'newLauncher must export SB_DAEMON_SOCK exactly once');
      found.sock = parseShWord(line.slice('export SB_DAEMON_SOCK='.length), 'SB_DAEMON_SOCK');
    } else if (line.startsWith('export HEMIOLA_ROOT=')) {
      assert.equal(found.root, null, 'newLauncher must export HEMIOLA_ROOT exactly once');
      found.root = parseShWord(line.slice('export HEMIOLA_ROOT='.length), 'HEMIOLA_ROOT');
    } else if (line.startsWith('exec ') && line.endsWith(' "$@"')) {
      assert.equal(found.exec, null, 'newLauncher must have exactly one exec line');
      found.exec = parseShWord(line.slice('exec '.length, -' "$@"'.length), 'exec target');
    } else {
      throw new Error(`newLauncher contains unexpected line ${i + 1}: ${line}`);
    }
  }
  assert.ok(found.sock !== null, 'newLauncher missing export SB_DAEMON_SOCK');
  assert.ok(found.root !== null, 'newLauncher missing export HEMIOLA_ROOT');
  assert.ok(found.exec !== null, 'newLauncher missing exec "$@" line');
  return found;
}

if (typeof process.getuid !== 'function') {
  throw new Error('POSIX process.getuid() is required for isolation checks');
}
const uid = process.getuid();

const testDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(testDir, '../..');
const rawRoot = process.env.HEMIOLA_ROOT || repoRoot;
if (hasUnsafeControlChars(rawRoot)) throw new Error('HEMIOLA_ROOT contains control characters');
const hemiolaRoot = path.resolve(rawRoot);
const rawHemBin = process.env.HEM_BIN || path.join(hemiolaRoot, 'rust/target/release/hem');
if (hasUnsafeControlChars(rawHemBin)) throw new Error('HEM_BIN contains control characters');
const hemBin = path.resolve(rawHemBin);

if (!fs.existsSync(hemBin)) {
  throw new Error(`hem binary not found at ${hemBin} (set HEM_BIN to override)`);
}
if (!fs.statSync(hemBin).isFile()) {
  throw new Error(`hem binary path is not a regular file: ${hemBin}`);
}
fs.accessSync(hemBin, fs.constants.X_OK);

// Validate TMPDIR if provided, and always choose a short fresh root so
// rust/src/update.rs:sock_for stays inside runDir instead of falling back to /tmp/hm-<uid>.
let baseTmp = null;
const envTmp = process.env.TMPDIR;
if (envTmp !== undefined && envTmp !== '') {
  assertSafePath(envTmp, 'TMPDIR');
  let exists = false;
  try {
    fs.lstatSync(envTmp);
    exists = true;
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  if (exists) {
    const realEnvTmp = assertSafeBaseDir(envTmp, 'TMPDIR');
    if (fitsSocketBudget(realEnvTmp)) {
      baseTmp = realEnvTmp;
    }
  }
}
if (!baseTmp) {
  const shortFallback = assertSafeBaseDir('/tmp', '/tmp');
  if (!fitsSocketBudget(shortFallback)) {
    throw new Error(`no base temp directory fits the ${MAX_SOCK_BYTES}-byte socket budget`);
  }
  baseTmp = shortFallback;
}

const fallbackTmpDir = path.join('/tmp', `hm-${uid}`);
function snapshotDir(dir) {
  try {
    const st = fs.lstatSync(dir);
    if (st.isDirectory()) {
      return { exists: true, isDir: true, entries: new Set(fs.readdirSync(dir)) };
    }
    return { exists: true, isDir: false, entries: new Set() };
  } catch (err) {
    if (err.code === 'ENOENT') return { exists: false, isDir: false, entries: new Set() };
    throw err;
  }
}
const fallbackBaseline = snapshotDir(fallbackTmpDir);

const rawRunDir = fs.mkdtempSync(path.join(baseTmp, 'h31.'));
let runDir;
try {
  runDir = assertPrivateDir(rawRunDir, 'runDir');
  if (Buffer.byteLength(path.join(runDir, SOCK_REL_PREFIX, WORST_CASE_CAND_SOCK)) > MAX_SOCK_BYTES) {
    throw new Error(`runDir is too long to keep candidate sockets <= ${MAX_SOCK_BYTES} bytes: ${runDir}`);
  }
} catch (err) {
  fs.rmSync(rawRunDir, { recursive: true, force: true });
  throw err;
}

const fakeHome = path.join(runDir, 'h');
const fakeBin = path.join(fakeHome, '.local/bin');
const fakeData = path.join(fakeHome, '.local/share/hemiola');
const fakeSockDir = path.join(fakeData, 'sockets');
const fakeBuilds = path.join(fakeData, 'builds');
const fakeState = path.join(fakeData, 'updater-state.json');
const fakeLog = path.join(fakeData, 'updater.log');
const fakeCargoDir = path.join(fakeHome, '.cargo/bin');
const fakeRepo = path.join(runDir, 'repo');
const sampleRoot = path.join(runDir, 'samples');
const modeFile = path.join(runDir, 'cargo-mode');
const cargoLog = path.join(runDir, 'cargo.log');
const linkPath = path.join(fakeBin, 'hem');

// Strictly two daemon sockets for the entire test run:
// sockA is created for the active/old launcher; sockB is discovered from newLauncher.
const sockA = path.join(runDir, 'a.sock');
let sockB = null;
assertSafeSockPath(sockA, runDir, 'sockA');

for (const dir of [fakeBin, fakeBuilds, fakeCargoDir, fakeRepo, sampleRoot]) {
  fs.mkdirSync(dir, { recursive: true });
}

const OFFICIAL_ORIGIN = 'https://github.com/Trisert/hemiola.git';

function shQuote(value) {
  if (/^[A-Za-z0-9_@%+=:,./-]+$/.test(value)) return value;
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

function baseEnv(extra = {}) {
  return {
    ...process.env,
    HOME: fakeHome,
    HEMIOLA_ROOT: hemiolaRoot,
    HEMIOLA_SAMPLES: sampleRoot,
    SB_DAEMON_SOCK: sockA,
    TMPDIR: runDir,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'Test',
    GIT_AUTHOR_EMAIL: 'test@example.invalid',
    GIT_COMMITTER_NAME: 'Test',
    GIT_COMMITTER_EMAIL: 'test@example.invalid',
    ...extra,
  };
}

function run(cmd, args, { cwd = runDir, env = baseEnv(), allowFail = false, input } = {}) {
  const res = spawnSync(cmd, args, {
    cwd,
    env,
    input,
    encoding: 'utf8',
    timeout: 30000,
  });
  if (res.error) throw res.error;
  if (!allowFail && res.status !== 0) {
    throw new Error(
      `command failed (${res.status}): ${cmd} ${args.join(' ')}\nstdout: ${res.stdout}\nstderr: ${res.stderr}`,
    );
  }
  return res;
}

function runJson(cmd, args, opts = {}) {
  const res = run(cmd, args, opts);
  const text = res.stdout.trim();
  if (!text) throw new Error(`expected JSON output from ${cmd} ${args.join(' ')}`);
  return JSON.parse(text);
}

function git(args, opts = {}) {
  return run('git', ['-C', fakeRepo, ...args], opts);
}

function findSockets(dir) {
  const found = [];
  if (!fs.existsSync(dir)) return found;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) found.push(...findSockets(full));
    else if (entry.isSocket() || entry.name.endsWith('.sock')) found.push(full);
  }
  return found;
}

function assertNoFallbackLeak(label) {
  const cur = snapshotDir(fallbackTmpDir);
  if (!fallbackBaseline.exists) {
    assert.equal(
      cur.exists,
      false,
      `${label}: unexpected updater fallback directory created at ${fallbackTmpDir}`,
    );
    return;
  }
  if (!fallbackBaseline.isDir) {
    assert.equal(cur.isDir, false, `${label}: ${fallbackTmpDir} changed unexpectedly`);
    return;
  }
  const added = [...cur.entries].filter((name) => !fallbackBaseline.entries.has(name));
  assert.deepEqual(
    added,
    [],
    `${label}: unexpected fallback entries created in ${fallbackTmpDir}: ${added.join(', ')}`,
  );
}

function assertOnlyAllowedSockets(label) {
  const allowed = new Set([sockA]);
  if (sockB) allowed.add(sockB);
  const actual = findSockets(runDir);
  for (const s of actual) {
    assert.ok(allowed.has(s), `${label}: unexpected extra daemon socket created: ${s}`);
  }
  assertNoFallbackLeak(label);
}

function setCargoMode(mode) {
  fs.writeFileSync(modeFile, `${mode}\n`, 'utf8');
}

function writeExecutable(filePath, content) {
  fs.writeFileSync(filePath, content, { mode: 0o755 });
}

function writeCargoStub() {
  const qModeFile = shQuote(modeFile);
  const qCargoLog = shQuote(cargoLog);
  const qHemBin = shQuote(hemBin);

  const script = `#!/bin/sh
set -eu
mode="$(cat ${qModeFile})"
printf '%s %s\\n' "$mode" "$*" >> ${qCargoLog}

if [ "\${1:-}" = "build" ]; then
  if [ "$mode" = "fail-build" ]; then
    printf 'simulated cargo build failure\\n' >&2
    exit 1
  fi
  target_dir="\${CARGO_TARGET_DIR:?CARGO_TARGET_DIR missing}/release"
  mkdir -p "$target_dir"
  cand="$target_dir/hem"
  cat > "$cand" <<CAND_EOF
#!/bin/sh
set -eu
sub="\\\${1:-}"
mode="\\$(cat ${qModeFile})"

case "\\$sub" in
  doctor)
    if [ "\\$mode" = "fail-doctor" ]; then
      printf 'simulated doctor failure\\n' >&2
      exit 1
    fi
    printf '{"ok":true,"host":"stub-candidate"}\\n'
    exit 0
    ;;
  check)
    if [ "\\$mode" = "fail-check" ]; then
      printf 'simulated check failure\\n' >&2
      exit 1
    fi
    printf '{"ok":true,"format":"v2","stub":true}\\n'
    exit 0
    ;;
  mcp)
    # Respond without spawning a daemon socket so only sockA and sockB exist.
    while IFS= read -r line || [ -n "\\$line" ]; do
      case "\\$line" in
        *'"notifications/initialized"'*)
          continue
          ;;
        *'"initialize"'*)
          printf '{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":"2024-11-05","capabilities":{},"serverInfo":{"name":"hemiola","version":"0.1.0-cand"}}}\\n'
          ;;
        *'"engine_info"'*)
          if [ "\\$mode" = "fail-mcp-compat" ]; then
            printf '{"jsonrpc":"2.0","id":2,"result":{"content":[{"type":"text","text":"{\\\\"compatible\\\\":false,\\\\"dspVersion\\\\":\\\\"0.0.0-bad\\\\"}"}]}}\\n'
          else
            printf '{"jsonrpc":"2.0","id":2,"result":{"structuredContent":{"compatible":true,"dspVersion":"2.10.0-cand","daemon":{"pid":%d}}}}\\n' "\\$\\$"
          fi
          ;;
      esac
    done
    exit 0
    ;;
  *)
    # Preserve SB_DAEMON_SOCK, HEMIOLA_ROOT, and HEMIOLA_SAMPLES from write_launcher/caller.
    exec ${qHemBin} "\\$@"
    ;;
esac
CAND_EOF
  chmod 755 "$cand"
  exit 0
fi

if [ "\${1:-}" = "test" ]; then
  if [ "$mode" = "fail-test" ]; then
    printf 'simulated cargo test failure\\n' >&2
    exit 1
  fi
  exit 0
fi

printf 'unexpected cargo invocation: %s\\n' "$*" >&2
exit 2
`;
  writeExecutable(path.join(fakeCargoDir, 'cargo'), script);
}

function writeManagedLauncher(targetPath, sockPath) {
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  writeExecutable(
    targetPath,
    `#!/bin/sh
export SB_DAEMON_SOCK=${shQuote(sockPath)}
export HEMIOLA_ROOT=${shQuote(hemiolaRoot)}
export HEMIOLA_SAMPLES=${shQuote(sampleRoot)}
exec ${shQuote(hemBin)} "$@"
`,
  );
}

function replaceSymlink(link, target) {
  try {
    fs.unlinkSync(link);
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  fs.symlinkSync(target, link);
}

function assertLinkTarget(expected, label) {
  assert.ok(fs.lstatSync(linkPath).isSymbolicLink(), `${label}: launcher link must stay a symlink`);
  assert.equal(fs.realpathSync(linkPath), fs.realpathSync(expected), `${label}: unexpected symlink target`);
}

function mcpCallExpectError(toolName, args) {
  return new Promise((resolve, reject) => {
    const proc = spawn(hemBin, ['mcp'], {
      cwd: runDir,
      env: baseEnv({ SB_DAEMON_SOCK: sockA }),
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const rl = readline.createInterface({ input: proc.stdout });
    const timer = setTimeout(() => {
      proc.kill('SIGTERM');
      reject(new Error(`MCP timeout waiting for ${toolName}`));
    }, 15000);
    let initOk = false;
    rl.on('line', (line) => {
      if (!line.trim()) return;
      const msg = JSON.parse(line);
      if (msg.id === 1) {
        initOk = Boolean(msg.result && !msg.error);
        proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
        proc.stdin.write(
          JSON.stringify({
            jsonrpc: '2.0',
            id: 2,
            method: 'tools/call',
            params: { name: toolName, arguments: args },
          }) + '\n',
        );
      } else if (msg.id === 2) {
        clearTimeout(timer);
        proc.stdin.end();
        rl.close();
        resolve({ initOk, msg });
      }
    });
    proc.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    proc.stdin.write(
      JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2024-11-05',
          capabilities: {},
          clientInfo: { name: 'issue-31-test', version: '1.0.0' },
        },
      }) + '\n',
    );
  });
}

function songV2(title, notePat) {
  const notes = notePat.trim().split(/\s+/).map(
    (note, i) => `  { beat: ${i}, dur: 0.75, note: ${JSON.stringify(note)}, vel: 0.8 },`,
  );
  return `// @hemiola 2
const p = daw.project({ title: ${JSON.stringify(title)}, tempo: 120, bars: 4 })
p.channel('lead', { preset: 'bell', gainDb: -6 })
p.pattern('lead', { bars: 4 })
  .notes('lead', [
${notes.join('\n')}
  ])
p.clip('lead', { bar: 0, repeat: 1 })
`;
}

let startedA = false;
let startedB = false;
let mainFailed = false;

try {
  // 1. Initialize disposable local git repo with two commits (oldSha -> newSha).
  git(['init', '-b', 'main']);
  git(['remote', 'add', 'origin', OFFICIAL_ORIGIN]);
  fs.mkdirSync(path.join(fakeRepo, 'examples'), { recursive: true });
  fs.mkdirSync(path.join(fakeRepo, 'rust'));
  fs.mkdirSync(path.join(fakeRepo, 'engine'));
  fs.writeFileSync(path.join(fakeRepo, 'rust/Cargo.toml'), '# disposable cargo stub fixture\n');
  fs.writeFileSync(
    path.join(fakeRepo, 'engine/package.lock'),
    'Lock {\n  deps: [\n    LockedDep {\n      name: "audio"\n      ref: "refs/tags/v0.0.30"\n    }\n  ]\n}\n',
  );
  fs.writeFileSync(path.join(fakeRepo, 'examples/v2-headless.js'), '// disposable fixture v1\n');
  git(['add', 'examples/v2-headless.js', 'rust/Cargo.toml', 'engine/package.lock']);
  git(['commit', '-m', 'Initial disposable install']);
  const oldSha = git(['rev-parse', 'HEAD']).stdout.trim();

  fs.writeFileSync(path.join(fakeRepo, 'examples/v2-headless.js'), '// disposable fixture v2\n');
  git(['add', 'examples/v2-headless.js']);
  git(['commit', '-m', 'Candidate disposable update']);
  const newSha = git(['rev-parse', 'HEAD']).stdout.trim();
  assert.notEqual(oldSha, newSha, 'fixture commits must differ so --local stages a candidate');

  // 2. Initialize disposable managed install root pointing to oldSha -> sockA.
  const oldLauncher = path.join(fakeBuilds, oldSha, 'hem');
  writeManagedLauncher(oldLauncher, sockA);
  replaceSymlink(linkPath, oldLauncher);
  const initialState = JSON.stringify(
    {
      repo: fs.realpathSync(fakeRepo),
      previous: oldLauncher,
      current: oldLauncher,
      old_sha: oldSha,
      new_sha: oldSha,
      local: true,
      timestamp: '2026-01-01T00:00:00Z',
    },
    null,
    2,
  ) + '\n';
  fs.writeFileSync(fakeState, initialState, { mode: 0o600 });
  writeCargoStub();
  setCargoMode('fail-build');

  // 3. Start daemon A via the managed launcher and seed session + snapshot.
  // Mark started before spawn so finally always attempts cleanup on post-spawn failure.
  startedA = true;
  const startA = runJson(linkPath, ['daemon', 'start']);
  assert.equal(startA.sock, sockA);
  const statusA0 = runJson(linkPath, ['daemon', 'status']);
  assert.equal(statusA0.running, true);
  assert.equal(typeof statusA0.pid, 'number');
  const pidA = statusA0.pid;
  const oldVersion = runJson(linkPath, ['version']);

  const scriptA1 = path.join(runDir, 'a1.js');
  const scriptA2 = path.join(runDir, 'a2.js');
  const sourceA1 = songV2('Alpha v1', 'c4 e4 g4 c5');
  const sourceA2 = songV2('Alpha v2', 'd4 f4 a4 d5');
  fs.writeFileSync(scriptA1, sourceA1);
  fs.writeFileSync(scriptA2, sourceA2);

  const appliedA1 = runJson(linkPath, ['session', 'script', scriptA1, '--name', 'song-a']);
  assert.equal(appliedA1.ok, true);
  const savedA1 = runJson(linkPath, ['session', 'snapshot', 'save', '--name', 'song-a', '--label', 'snap-a-1']);
  assert.equal(savedA1.saved, true);
  const snapIdA = savedA1.snapshot.id;

  const appliedA2 = runJson(linkPath, ['session', 'script', scriptA2, '--name', 'song-a']);
  assert.equal(appliedA2.ok, true);
  const revA = appliedA2.rev;
  const hashA = appliedA2.sourceHash;

  function assertOldInstallIntact(label) {
    assertLinkTarget(oldLauncher, label);
    assert.equal(fs.readFileSync(fakeState, 'utf8'), initialState, `${label}: updater state changed`);
    const daemonStatus = runJson(linkPath, ['daemon', 'status']);
    assert.equal(daemonStatus.running, true, `${label}: daemon A stopped`);
    assert.equal(daemonStatus.pid, pidA, `${label}: daemon A restarted`);
    assert.deepEqual(runJson(linkPath, ['version']), oldVersion, `${label}: old executable output changed`);
    const sess = runJson(linkPath, ['session', 'status', '--name', 'song-a']);
    assert.equal(sess.rev, revA, `${label}: session rev changed`);
    assert.equal(sess.sourceHash, hashA, `${label}: session hash changed`);
    const src = runJson(linkPath, ['session', 'source', '--name', 'song-a']);
    assert.equal(src.source, sourceA2, `${label}: session source changed`);
    const snaps = runJson(linkPath, ['session', 'snapshot', 'list', '--name', 'song-a']);
    assert.ok(
      snaps.snapshots.some((s) => s.id === snapIdA && s.label === 'snap-a-1'),
      `${label}: snapshot missing from daemon A`,
    );
    assertOnlyAllowedSockets(label);
  }

  // 4. Pre-switch safety guards (zero network calls).
  const unmanaged = path.join(runDir, 'unmanaged-hem');
  writeExecutable(unmanaged, '#!/bin/sh\nexit 0\n');
  replaceSymlink(linkPath, unmanaged);
  const unmanagedRes = run(hemBin, ['update', '--local'], { allowFail: true });
  assert.notEqual(unmanagedRes.status, 0, 'unmanaged symlink must be rejected');
  assert.match(unmanagedRes.stderr, /unmanaged symlink/i);
  replaceSymlink(linkPath, oldLauncher);

  git(['checkout', '-b', 'topic']);
  const branchRes = run(hemBin, ['update', '--local'], { allowFail: true });
  assert.notEqual(branchRes.status, 0, 'non-main branch must be rejected');
  assert.match(branchRes.stderr, /branch must be main/i);
  git(['checkout', 'main']);

  const dirtyFile = path.join(fakeRepo, 'untracked.txt');
  fs.writeFileSync(dirtyFile, 'dirty\n');
  const dirtyRes = run(hemBin, ['update', '--local'], { allowFail: true });
  assert.notEqual(dirtyRes.status, 0, 'dirty tree must be rejected');
  assert.match(dirtyRes.stderr, /not clean/i);
  fs.unlinkSync(dirtyFile);

  git(['remote', 'set-url', 'origin', 'https://example.invalid/other/hemiola.git']);
  const originRes = run(hemBin, ['update', '--local'], { allowFail: true });
  assert.notEqual(originRes.status, 0, 'non-official origin must be rejected');
  assert.match(originRes.stderr, /origin/i);
  git(['remote', 'set-url', 'origin', OFFICIAL_ORIGIN]);

  const mcpGuard = await mcpCallExpectError('engine_update', { action: 'apply' });
  assert.equal(mcpGuard.initOk, true, 'MCP initialize should succeed');
  assert.equal(mcpGuard.msg.result?.isError, true, 'engine_update without confirm:true must fail');
  assertOldInstallIntact('after-safety-guards');

  // 5. Simulate failed verification at every updater gate.
  const failureCases = [
    ['fail-build', /cargo build failed/i],
    ['fail-test', /cargo test failed/i],
    ['fail-doctor', /hem doctor failed/i],
    ['fail-check', /hem check failed/i],
    ['fail-mcp-compat', /incompatible engine_info/i],
  ];
  for (const [mode, errPattern] of failureCases) {
    setCargoMode(mode);
    const res = run(hemBin, ['update', '--local'], { allowFail: true });
    assert.notEqual(res.status, 0, `${mode} must exit non-zero`);
    assert.match(res.stderr, errPattern, `${mode} unexpected stderr: ${res.stderr}`);
    assertOldInstallIntact(mode);
  }

  // 6. Run a passing staged update and verify isolation with second daemon socket (sockB)
  // exported by the updater-generated launcher (write_launcher).
  setCargoMode('pass');
  const applied = runJson(hemBin, ['update', '--local']);
  assert.equal(applied.action, 'local');
  assert.equal(applied.switched, true);
  // On --local, rust/src/update.rs sets both cur_sha and target_sha to repo HEAD (newSha);
  // the pre-switch oldSha launcher is recorded via `previous`.
  assert.equal(applied.oldSha, newSha);
  assert.equal(applied.newSha, newSha);
  assert.equal(applied.version, newSha);
  assert.equal(applied.dspVersion, '2.10.0-cand');
  assert.equal(fs.realpathSync(applied.previous), fs.realpathSync(oldLauncher));
  assert.equal(path.basename(path.dirname(applied.previous)), oldSha);
  const newLauncher = applied.launcher;
  assert.equal(path.basename(newLauncher), 'hem');
  assert.ok(path.basename(path.dirname(newLauncher)).startsWith(newSha));
  assertLinkTarget(newLauncher, 'after-pass-update');

  const realBuilds = fs.realpathSync(fakeBuilds);
  const realSockDir = assertPrivateDir(fakeSockDir, 'fakeSockDir');
  const realNewStage = assertPrivateDir(path.dirname(newLauncher), 'newStage');
  assert.ok(
    realNewStage.startsWith(realBuilds + path.sep),
    `newLauncher stage escaped fakeBuilds: ${realNewStage}`,
  );
  const parsedLauncher = parseLauncher(newLauncher);
  assertSafeSockPath(parsedLauncher.sock, realSockDir, 'newLauncher SB_DAEMON_SOCK');
  assert.notEqual(
    path.resolve(parsedLauncher.sock),
    path.resolve(sockA),
    'newLauncher must export its own socket, not sockA',
  );
  assert.equal(parsedLauncher.root, realNewStage, 'newLauncher HEMIOLA_ROOT must match its stage');
  assert.equal(
    parsedLauncher.exec,
    fs.realpathSync(path.join(realNewStage, 'rust/target/release/hem')),
    'newLauncher exec target must match staged release binary',
  );
  sockB = parsedLauncher.sock;

  const updatedState = JSON.parse(fs.readFileSync(fakeState, 'utf8'));
  assert.equal(fs.realpathSync(updatedState.previous), fs.realpathSync(oldLauncher));
  assert.equal(fs.realpathSync(updatedState.current), fs.realpathSync(newLauncher));
  assert.equal(updatedState.old_sha, newSha);
  assert.equal(updatedState.new_sha, newSha);
  assert.match(fs.readFileSync(fakeLog, 'utf8'), /old daemon retained/);
  assertOnlyAllowedSockets('after-pass-update');

  // Calling --local again while already at newSha must be a no-op.
  const buildsBefore = fs.readdirSync(fakeBuilds).sort();
  const noop = runJson(hemBin, ['update', '--local']);
  assert.equal(noop.switched, false);
  assert.equal(noop.upToDate, true);
  assert.equal(noop.version, newSha);
  assert.deepEqual(fs.readdirSync(fakeBuilds).sort(), buildsBefore, 'up-to-date check must not restage');

  // Start second daemon on sockB via the switched launcher, explicitly passing sockA in the
  // caller environment to prove newLauncher overrides SB_DAEMON_SOCK with its own socket.
  startedB = true;
  const startB = runJson(linkPath, ['daemon', 'start'], { env: baseEnv({ SB_DAEMON_SOCK: sockA }) });
  assert.equal(startB.sock, sockB);
  const statusB = runJson(linkPath, ['daemon', 'status']);
  assert.equal(statusB.running, true);
  const pidB = statusB.pid;
  assert.notEqual(pidB, pidA, 'candidate daemon must run as a separate process on sockB');
  assertOnlyAllowedSockets('after-daemon-b-start');

  // Verify sessions remain isolated between sockA and sockB.
  const listB0 = runJson(linkPath, ['session', 'list']);
  assert.ok(!listB0.sessions.some((s) => s.name === 'song-a'), 'sockB must not inherit sockA session');
  const scriptB = path.join(runDir, 'b1.js');
  const sourceB = songV2('Beta v1', 'g4 bb4 d5 g5');
  fs.writeFileSync(scriptB, sourceB);
  assert.equal(runJson(linkPath, ['session', 'script', scriptB, '--name', 'song-b']).ok, true);
  assert.equal(
    runJson(linkPath, ['session', 'snapshot', 'save', '--name', 'song-b', '--label', 'snap-b-1']).saved,
    true,
  );

  // Old daemon A must still be untouched.
  const listA = runJson(oldLauncher, ['session', 'list']);
  assert.ok(listA.sessions.some((s) => s.name === 'song-a'));
  assert.ok(!listA.sessions.some((s) => s.name === 'song-b'));
  assert.equal(runJson(oldLauncher, ['daemon', 'status']).pid, pidA);

  // 7. Roll back via hem update --rollback and verify old executable, session, and snapshot remain usable.
  const rolled = runJson(hemBin, ['update', '--rollback']);
  assert.equal(rolled.action, 'rollback');
  assert.equal(rolled.switched, true);
  assert.equal(fs.realpathSync(rolled.launcher), fs.realpathSync(oldLauncher));
  assert.equal(fs.realpathSync(rolled.previous), fs.realpathSync(newLauncher));
  assert.equal(rolled.version, oldSha);
  assertLinkTarget(oldLauncher, 'after-rollback');

  const rolledState = JSON.parse(fs.readFileSync(fakeState, 'utf8'));
  assert.equal(fs.realpathSync(rolledState.previous), fs.realpathSync(newLauncher));
  assert.equal(fs.realpathSync(rolledState.current), fs.realpathSync(oldLauncher));
  assert.match(fs.readFileSync(fakeLog, 'utf8'), /rolled back .*old daemon retained/);

  // Both daemons remain alive; restored symlink points back to sockA and restores snapshot cleanly.
  assert.equal(runJson(linkPath, ['daemon', 'status']).pid, pidA);
  assert.equal(runJson(newLauncher, ['daemon', 'status']).pid, pidB);
  assert.deepEqual(runJson(linkPath, ['version']), oldVersion);
  assert.equal(runJson(linkPath, ['session', 'status', '--name', 'song-a']).sourceHash, hashA);
  const restoredA = runJson(linkPath, ['session', 'snapshot', 'restore', 'snap-a-1', '--name', 'song-a']);
  assert.equal(restoredA.restored, snapIdA);
  assert.equal(restoredA.rev, revA + 1);
  assert.equal(runJson(linkPath, ['session', 'source', '--name', 'song-a']).source, sourceA1);
  assert.equal(runJson(newLauncher, ['session', 'source', '--name', 'song-b']).source, sourceB);
  assertOnlyAllowedSockets('after-rollback');

  // 8. Missing rollback target must fail safely without moving the active symlink.
  fs.unlinkSync(newLauncher);
  const brokenRollback = run(hemBin, ['update', '--rollback'], { allowFail: true });
  assert.notEqual(brokenRollback.status, 0, 'rollback to missing target must fail');
  assertLinkTarget(oldLauncher, 'after-missing-rollback-target');
  assert.equal(runJson(linkPath, ['daemon', 'status']).pid, pidA);
  assert.equal(runJson(linkPath, ['session', 'source', '--name', 'song-a']).source, sourceA1);
  assertOnlyAllowedSockets('after-missing-rollback-target');

  console.log(
    JSON.stringify(
      {
        ok: true,
        runDir,
        oldSha: oldSha.slice(0, 12),
        newSha: newSha.slice(0, 12),
        failureModes: failureCases.map(([m]) => m),
        socketsUsed: [sockA, sockB],
      },
      null,
      2,
    ),
  );
} catch (err) {
  mainFailed = true;
  throw err;
} finally {
  if (startedA || fs.existsSync(sockA)) {
    run(hemBin, ['daemon', 'stop'], {
      env: baseEnv({ SB_DAEMON_SOCK: sockA }),
      allowFail: true,
    });
  }
  if (sockB && (startedB || fs.existsSync(sockB))) {
    run(hemBin, ['daemon', 'stop'], {
      env: baseEnv({ SB_DAEMON_SOCK: sockB }),
      allowFail: true,
    });
  }
  let fallbackErr = null;
  try {
    assertNoFallbackLeak('finally');
  } catch (err) {
    fallbackErr = err;
  }
  fs.rmSync(runDir, { recursive: true, force: true });
  if (fallbackErr) {
    if (mainFailed) {
      console.error(fallbackErr.message);
    } else {
      throw fallbackErr;
    }
  }
}
