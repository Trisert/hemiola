import { Runtime } from "psychoscript";
const runtime = Runtime.make({ globals: () => ({}) });
for (const code of [
  `class A extends Error { constructor(m){ super(m); this.name='X'; this.foo=1; } } const e = new A('boom'); return [e instanceof Error, e instanceof A, e.message, e.name, e.foo, String(e)]`,
  `function F(x){ this.x = x } try { const f = new F(1); return ['ok', f.x]; } catch(e){ return ['err', String(e)]; }`,
  `function F(x){ return {x} } const f = new F(1); return f`,
  `const f = function(x){this.x=x}; const o = Object.create(f.prototype); return 'ok'`,
  `class B { constructor(x){ this.x = x } } function G(x){ this.x=x } Object.setPrototypeOf(G.prototype, B.prototype); return typeof G`,
  `const o = {a:1}; const p = Object.create(o); return [Object.getPrototypeOf(p) === o, p.a]`,
]) {
  const r = await runtime.execute(code);
  console.log(JSON.stringify(r.ok !== undefined ? r : r), '\n');
}
