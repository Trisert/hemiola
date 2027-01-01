import { spawn, spawnSync } from 'node:child_process';

export function createHemRunner({
  hemBin,
  hemiolaRoot,
  envFor,
  syncTimeoutMs,
  asyncTimeoutMs,
}) {
  function runHemSync(args, sockPath, { input, timeoutMs = syncTimeoutMs } = {}) {
    const t0 = performance.now();
    const r = spawnSync(hemBin, args, {
      cwd: hemiolaRoot,
      env: envFor(sockPath),
      input,
      encoding: 'utf8',
      timeout: timeoutMs,
      maxBuffer: 16 * 1024 * 1024,
    });
    return {
      status: r.status,
      signal: r.signal,
      error: r.error ? String(r.error.message || r.error) : null,
      stdout: r.stdout || '',
      stderr: r.stderr || '',
      elapsedMs: +(performance.now() - t0).toFixed(2),
    };
  }

  function runHemAsync(args, sockPath, { input, timeoutMs = asyncTimeoutMs } = {}) {
    const t0 = performance.now();
    return new Promise((resolve) => {
      const child = spawn(hemBin, args, {
        cwd: hemiolaRoot,
        env: envFor(sockPath),
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      let stdout = '';
      let stderr = '';
      let timedOut = false;
      let settled = false;
      const finish = (res) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve({ ...res, elapsedMs: +(performance.now() - t0).toFixed(2) });
      };
      const timer = setTimeout(() => {
        timedOut = true;
        try { child.kill('SIGTERM'); } catch {}
        setTimeout(() => {
          try { child.kill('SIGKILL'); } catch {}
        }, 1500).unref();
      }, timeoutMs);
      child.stdout.setEncoding('utf8');
      child.stderr.setEncoding('utf8');
      child.stdout.on('data', (d) => { stdout += d; });
      child.stderr.on('data', (d) => { stderr += d; });
      child.on('error', (err) => finish({ status: null, signal: null, timedOut, error: String(err.message || err), stdout, stderr }));
      child.on('close', (code, signal) => finish({ status: code, signal, timedOut, error: null, stdout, stderr }));
      if (input !== undefined) {
        child.stdin.write(input);
      }
      child.stdin.end();
    });
  }

  return { runHemSync, runHemAsync };
}
