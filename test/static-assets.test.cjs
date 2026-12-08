// Startup reliability: compressed app files, content ETags and 304 revalidation (static-assets.js).
const assert = require("assert"), fs = require("fs"), os = require("os"), path = require("path"), zlib = require("zlib");
const {createStaticCache} = require("../static-assets");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rw-static-"));
const js = path.join(dir, "app.js"), img = path.join(dir, "a.webp"), tiny = path.join(dir, "t.js");
fs.writeFileSync(js, "const x = 1;\n".repeat(2000)); fs.writeFileSync(img, Buffer.alloc(5000, 7)); fs.writeFileSync(tiny, "1");
const cache = createStaticCache(), st = f => fs.statSync(f), req = (h = {}) => ({headers:h});

let r = cache.respond(js, st(js), req({"accept-encoding":"gzip, deflate, br"}));
assert.strictEqual(r.status, 200); assert.strictEqual(r.headers["Content-Encoding"], "br");
assert.strictEqual(zlib.brotliDecompressSync(r.body).toString(), fs.readFileSync(js, "utf8"), "Brotli body round-trips");
assert.ok(r.body.length < fs.statSync(js).size / 10, "text compresses heavily");
assert.strictEqual(r.headers.Vary, "Accept-Encoding");
const etag = r.headers.ETag; assert.match(etag, /^"[\w-]{22}"$/);

r = cache.respond(js, st(js), req({"accept-encoding":"gzip"}));
assert.strictEqual(r.headers["Content-Encoding"], "gzip"); assert.strictEqual(zlib.gunzipSync(r.body).toString(), fs.readFileSync(js, "utf8"));
r = cache.respond(js, st(js), req());
assert.strictEqual(r.headers["Content-Encoding"], undefined); assert.strictEqual(r.body.length, fs.statSync(js).size, "identity when nothing is accepted");

for (const tag of [etag, `W/${etag}`, `"other", ${etag}`, "*"]) {
  r = cache.respond(js, st(js), req({"if-none-match":tag, "accept-encoding":"br"}));
  assert.strictEqual(r.status, 304, tag); assert.strictEqual(r.body, null);
}
assert.strictEqual(cache.respond(js, st(js), req({"if-none-match":'"stale"'})).status, 200, "a stale tag gets the file");

// A changed file gets a new tag even within the same second.
fs.writeFileSync(js, "const y = 2;\n".repeat(2000)); const later = new Date(Date.now() + 5000); fs.utimesSync(js, later, later);
r = cache.respond(js, st(js), req({"if-none-match":etag}));
assert.strictEqual(r.status, 200); assert.notStrictEqual(r.headers.ETag, etag, "new version, new ETag");

// Images and tiny files are not recompressed; they still carry an ETag.
r = cache.respond(img, st(img), req({"accept-encoding":"br"})); assert.strictEqual(r.headers["Content-Encoding"], undefined); assert.ok(r.headers.ETag);
r = cache.respond(tiny, st(tiny), req({"accept-encoding":"br"})); assert.strictEqual(r.headers["Content-Encoding"], undefined);

// The memory cap is respected.
const small = createStaticCache({maxBytes:60000});
for (let i = 0; i < 12; i++) { const f = path.join(dir, `f${i}.js`); fs.writeFileSync(f, `let v${i} = "${"x".repeat(6000)}";`); small.respond(f, st(f), req()); }
assert.ok(small.bytes() <= 60000, `cache stays under its cap (${small.bytes()})`);
fs.rmSync(dir, {recursive:true, force:true});
console.log("static-assets: br/gzip/identity, ETag 304 (strong, weak, list, *), new tag on change, no image recompression, memory cap");
