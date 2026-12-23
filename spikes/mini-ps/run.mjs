#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Host, Runtime } from 'psychoscript';
const here = path.dirname(fileURLToPath(import.meta.url));
const lib = fs.readFileSync(path.join(here, 'mini-ps.bundle.js'), 'utf8');
const runtime = Runtime.make({ globalObject: { name: 'globalThis' }, globals: () => ({ performance: { now: Host.fn(() => 0) }, console: { log: Host.fn(() => {}), warn: Host.fn(() => {}), error: Host.fn(() => {}) } }) });
const tests = {
  drums: `const p = s("bd [sd sd]"); return p.queryArc(0,1).map(h => h.value.s ?? h.value)`,
  notes: `const p = note("c3 [e3 g3]"); return p.queryArc(0,1).map(h => h.value.note)`,
  fast: `const p = note("c3 e3 g3").fast(2); return p.queryArc(0,1).map(h => h.value.note)`,
  euclid: `const p = s("bd(3,8)"); return p.queryArc(0,1).map(h => h.value.s)`,
  stack: `const p = stack(s("bd*4"), note("c3 e3")); return p.queryArc(0,1).map(h => h.value.s ?? h.value.note)`,
  badSyntax: `try { s("bd [sd"); return "no-error" } catch (e) { return "caught:" + String(e.message).slice(0,40) }`,
};
let fail = 0;
for (const [name, code] of Object.entries(tests)) {
  const out = await runtime.execute(lib + '\n' + code, { timeoutMs: 5000 });
  console.log(name, JSON.stringify(out).slice(0, 300));
  if (!out.ok) fail++;
}
process.exit(fail ? 1 : 0);
