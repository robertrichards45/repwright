// RW-30.02: telemetry stays restricted. The usage ledger writes only allowlisted fields: never prompts, replies,
// audio, IP addresses, passcodes or user identifiers, whatever the caller passes in.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const {createUsageLedger} = require("../ai-usage.js");

test("usage ledger drops everything outside its allowlist", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rw-ledger-"));
  const file = path.join(dir, "usage.jsonl");
  const record = createUsageLedger(file, {publicDir:path.join(__dirname, "..", "public")});
  await record({feature:"dialogue", provider:"openai", model:"gpt-x", status:"completed", latencyMs:120,
    prompt:"my knee hurts SECRET-PROMPT", text:"SECRET-REPLY", messages:[{content:"SECRET-MSG"}], ip:"203.0.113.9",
    passcode:"SECRET-PASS", userId:"robert", email:"r@example.com", audio:"SECRET-AUDIO", usage:{input_tokens:10, output_tokens:5}});
  const raw = fs.readFileSync(file, "utf8");
  for (const leak of ["SECRET", "203.0.113.9", "robert", "example.com", "knee"]) assert.ok(!raw.includes(leak), leak);
  const entry = JSON.parse(raw.trim());
  assert.deepStrictEqual(Object.keys(entry).sort(),
    ["actor","cacheStatus","date","estimatedCostUsd","feature","id","imageCount","latencyMs","model","provider","status","usage","version"]);
  assert.strictEqual(entry.actor, "legacy-passcode");
});

test("unknown features and providers are not recorded, and the ledger cannot be written into the public folder", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rw-ledger-"));
  const file = path.join(dir, "usage.jsonl");
  const record = createUsageLedger(file, {publicDir:path.join(__dirname, "..", "public")});
  await record({feature:"debug-dump", provider:"openai"});
  await record({feature:"dialogue", provider:"elsewhere"});
  assert.ok(!fs.existsSync(file) || fs.readFileSync(file, "utf8") === "");
  const pub = path.join(__dirname, "..", "public", "leak-test.jsonl");
  assert.throws(() => createUsageLedger(pub, {publicDir:path.join(__dirname, "..", "public")}), /outside the public directory/);
  assert.ok(!fs.existsSync(pub), "ledger was written into the public folder");
});
