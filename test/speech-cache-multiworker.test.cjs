// RW-14.04 (with RW-14.01): the shared speech cache stays consistent and private across several server processes,
// and only fixed, non-personal cue lines can ever be cached.
const test = require("node:test"), assert = require("node:assert");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const {spawn} = require("node:child_process");
const {isRecurringCue, recurringCues} = require("../public/guided-coach.js");
const CACHE = path.resolve(__dirname, "..", "generic-speech-cache.js");
const PUBLIC = path.resolve(__dirname, "..", "public");
// POSIX modes are only enforced where the platform stores them; Windows reports a synthetic 0o666.
const posix = process.platform !== "win32";


function worker(dir, tag) {
  const code = `const {createGenericSpeechCache} = require(${JSON.stringify(CACHE)});
    const cache = createGenericSpeechCache(${JSON.stringify(dir)}, {publicDir:${JSON.stringify(PUBLIC)}});
    const audio = Buffer.concat([Buffer.from("ID3"), Buffer.alloc(4000, ${tag})]);
    cache({kind:"recurring-cue", text:"How did that set feel?", style:"calm", voice:"sage", intensity:"normal", adult:false, model:"m"},
      async () => { await new Promise(r => setTimeout(r, Math.random() * 30)); return audio; })
      .then(r => { process.stdout.write(r.cacheStatus + ":" + r.audio.length); }, e => { process.stdout.write("ERR " + e.message); process.exitCode = 1; });`;
  return new Promise(resolve => { const p = spawn(process.execPath, ["-e", code]); let out = ""; p.stdout.on("data", d => out += d); p.on("close", c => resolve({code:c, out})); });
}

test("four processes writing the same cue at once leave one complete, private file and no temporary files", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rw-speech-"));
  const results = await Promise.all([1, 2, 3, 4].map(n => worker(dir, n)));
  for (const r of results) { assert.strictEqual(r.code, 0, r.out); assert.match(r.out, /^(miss|hit):4003$/); }
  const files = fs.readdirSync(dir);
  assert.strictEqual(files.filter(f => f.endsWith(".audio")).length, 1, files.join(","));
  assert.strictEqual(files.filter(f => f.endsWith(".tmp")).length, 0, files.join(","));
  const file = path.join(dir, files.find(f => f.endsWith(".audio")));
  const data = fs.readFileSync(file);
  assert.strictEqual(data.length, 4003);
  assert.ok([1, 2, 3, 4].includes(data[10]) && data.subarray(3).every(b => b === data[10]), "file mixes writers");
  if (posix) assert.strictEqual(fs.statSync(file).mode & 0o777, 0o600);
  // A later process reads it as a hit without generating anything.
  const again = await worker(dir, 9);
  assert.match(again.out, /^hit:4003$/);
  fs.rmSync(dir, {recursive:true, force:true});
});

test("a planted hard link to the cache entry is never served", async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rw-speech-"));
  await worker(dir, 1);
  const file = path.join(dir, fs.readdirSync(dir).find(f => f.endsWith(".audio")));
  try {
    fs.linkSync(file, path.join(dir, "planted"));
  } catch (e) {
    fs.rmSync(dir, {recursive:true, force:true});
    if (process.platform !== "win32" || e?.code !== "EPERM") throw e;
    t.skip("Windows sandbox does not permit hardlink creation");
    return;
  }
  const r = await worker(dir, 7);
  assert.match(r.out, /^miss:4003$/, "a multiply-linked file must not be trusted");
  fs.rmSync(dir, {recursive:true, force:true});
});

test("only the fixed recurring lines qualify for the shared cache; personal or numeric lines never do", () => {
  assert.ok(recurringCues.length >= 3);
  for (const line of recurringCues) {
    assert.ok(isRecurringCue(line));
    assert.doesNotMatch(line, /\d/);
  }
  for (const personal of ["Nice work, Robert.", "Next: bench press, 135 pounds for 8.", "How did that set feel? 135", "", "How did that set feel?!"])
    assert.strictEqual(isRecurringCue(personal), false, personal);
});
