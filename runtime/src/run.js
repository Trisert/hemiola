import { Host, Runtime } from 'psychoscript';
import { STRUDEL_LIB_SOURCE } from './strudel-guest-source.js';
import { CONVERTER } from './converter-source.js';

// Appended to every guest program. It runs inside PsychoScript, queries each
// track's Strudel pattern over the requested duration, and returns the Song
// JSON described in docs/ABI.md.

function mapRunError(err, source) {
  const rawMsg = String(err && err.message ? err.message : 'psychoscript execution failed');
  const offset = (STRUDEL_LIB_SOURCE.match(/\n/g) || []).length + 1;
  const lineCount = source.split('\n').length;
  const mapLine = (n) => (Number.isInteger(n) && n > offset && n <= offset + lineCount) ? n - offset : null;
  let location = null;
  let rawLine = null;
  let rawCol = 0;
  if (err && err.location && typeof err.location.line === 'number') {
    rawLine = err.location.line;
    rawCol = typeof err.location.column === 'number' ? err.location.column : 0;
  } else if (err && Array.isArray(err.location) && typeof err.location[0] === 'number') {
    rawLine = err.location[0];
    rawCol = Number(err.location[1] || 0);
  }
  if (rawLine !== null) {
    const ul = mapLine(rawLine);
    if (ul !== null) location = { line: ul, column: rawCol };
  }
  let message = rawMsg.replace(/<program>:(\d+):(\d+)/g, (all, l, c) => {
    const ul = mapLine(Number(l));
    return ul !== null ? `song.js:${ul}:${c}` : all;
  });
  message = message.split('\n').map((line) => {
    const m = line.match(/^(\s*>?\s*)(\d+)( \|.*)$/);
    if (!m) return line;
    const ul = mapLine(Number(m[2]));
    return ul !== null ? `${m[1]}${ul}${m[3]}` : line;
  }).join('\n');
  if (rawMsg.includes('has already been declared')) {
    message += '\nHint: this identifier likely clashes with a Strudel export in the guest scope (e.g. signal); rename the variable.';
  }
  return { message, location };
}

function makeRuntime() {
  return Runtime.make({
    globalObject: { name: 'globalThis' },
    limits: { timeoutMs: 8000, maxOutputBytes: 2_000_000 },
    globals: () => ({
      performance: { now: Host.fn(() => 0) },
      console: {
        log: Host.fn(() => undefined),
        warn: Host.fn(() => undefined),
        error: Host.fn(() => undefined),
      },
    }),
  });
}

export async function run(source, opts = {}) {
  if (typeof source !== 'string' || !source.trim()) {
    throw new Error('empty song script');
  }
  const program = STRUDEL_LIB_SOURCE + '\n' + source + '\n' + CONVERTER;
  const runtime = makeRuntime();
  const out = await runtime.execute(program);
  if (!out || !out.ok) {
    const err = out && out.error ? out.error : { message: 'psychoscript execution failed' };
    const mapped = mapRunError(err, source);
    const e = new Error(mapped.message);
    e.kind = err.kind;
    e.location = mapped.location;
    throw e;
  }
  const song = out.value;
  if (!song || typeof song !== 'object' || !Array.isArray(song.events)) {
    throw new Error('song script did not return a Song object');
  }
  return song;
}
