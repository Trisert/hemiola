import assert from "node:assert/strict";

const paths = process.argv.slice(2);
assert.equal(paths.length, 2, "expected 0.0.23 and 0.0.25+/0.0.30 WASM paths");
for (const [index, path] of paths.entries()) {
  const {instance} = await WebAssembly.instantiate(await Bun.file(path).arrayBuffer(), {});
  const w = instance.exports;
  const a = w.blood_alloc(256, 16), b = w.blood_alloc(4096, 16);
  assert.ok(a && b);
  try {
    for (const prefix of ["kit/", "kit\\", "kit", "kit_", "../"]) {
      const src = Buffer.from(`<control> default_path=${prefix}\n<region> key=60 sample=hit.wav\n`);
      new Uint8Array(w.memory.buffer, a, src.length).set(src);
      const n = w.hem_sfz(a, src.length, b, 4096);
      assert.ok(n >= 4 && n <= 4096);
      const data = Buffer.from(w.memory.buffer, b, n);
      if (prefix === "../") {
        assert.equal(data.readUInt32LE(0), 0);
        continue;
      }
      assert.equal(data.readUInt32LE(0), 1);
      assert.equal(data.readUInt32LE(36), n - 40);
      const normalized = prefix.replace("\\", "/");
      // index 0 is the legacy 0.0.23 profile (auto-slash); 0.0.25+ and 0.0.30
      // concatenate default_path literally.
      const separator = index === 0 && !normalized.endsWith("/") ? "/" : "";
      assert.equal(data.toString("utf8", 40), `${normalized}${separator}hit.wav`);
    }
  } finally {
    try { w.blood_free(a, 256); } catch {}
    try { w.blood_free(b, 4096); } catch {}
  }
}
console.log("Verified SFZ prefix behavior across Blood 0.0.23 (legacy auto-slash) and 0.0.25+/0.0.30 (literal concatenation)");
