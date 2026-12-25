const test = require("node:test");
const assert = require("node:assert");
const { spawn } = require("node:child_process");
const path = require("node:path");
const { createLiveBudgetGuard } = require("../ai-budget-store");

test("concurrent budget reservations cannot bypass account or global caps", async () => {
  const guard = createLiveBudgetGuard({
    RW_AI_GLOBAL_BUDGET_USD: "0.10",
    RW_AI_ACCOUNT_BUDGET_USD: "0.05",
    RW_AI_ESTIMATE_USD: "0.025",
  });
  const results = await Promise.all(
    Array.from({ length: 5 }, (_, i) =>
      guard.begin({ actor: "user_a", operation: `op_${i}` })
    )
  );
  const admitted = results.filter(r => r.status === "admitted");
  const rejected = results.filter(r => r.status === "account_limit");
  assert.strictEqual(admitted.length, 2, "only $0.05 / $0.025 = 2 requests may be admitted");
  assert.strictEqual(rejected.length, 3);
});

test("live /api/ai enforces budget cap while /api/health stays available", async () => {
  const port = 19650 + Math.floor(Math.random() * 300);
  const child = spawn(process.execPath, [path.join(__dirname, "..", "server.js")], {
    env: {
      ...process.env,
      PORT: String(port),
      OPENAI_API_KEY: "sk-test-fake-key-for-budget-gate",
      APP_PASSCODE: "test-budget-pass-1234567890",
      RW_AI_GLOBAL_BUDGET_USD: "0.01",
      RW_AI_ACCOUNT_BUDGET_USD: "0.01",
      RW_AI_ESTIMATE_USD: "0.02",
    },
    stdio: ["ignore", "pipe", "ignore"],
  });
  let out = "";
  child.stdout.on("data", d => { out += d; });
  try {
    for (let i = 0; i < 50 && !out.includes("BeyondRep on"); i++) {
      await new Promise(r => setTimeout(r, 100));
    }
    const base = `http://127.0.0.1:${port}`;
    const aiRes = await fetch(base + "/api/ai", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-rw-pass": "test-budget-pass-1234567890",
        "x-rw-provider": "openai",
      },
      body: JSON.stringify({ task: "text", prompt: "hello" }),
    });
    assert.strictEqual(aiRes.status, 429);
    const aiBody = await aiRes.json();
    assert.match(aiBody.error, /Manual workouts and logging still work/);
    assert.ok(["account_limit", "global_limit"].includes(aiBody.reason));

    const healthRes = await fetch(base + "/api/health");
    assert.strictEqual(healthRes.status, 200);
    await healthRes.arrayBuffer();
  } finally {
    child.kill();
  }
});

test("a corrupt, malformed or missing previously observed budget ledger fails closed without overwriting it", async () => {
  const fs = require("node:fs"), os = require("node:os");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rw-budget-recovery-"));
  const filePath = path.join(dir, "ledger.json");
  const env = { RW_AI_GLOBAL_BUDGET_USD: "0.025", RW_AI_ACCOUNT_BUDGET_USD: "0.025" };
  const now = new Date("2026-12-25T12:00:00Z");
  const begin = (guard, operation) => guard.begin({ actor: "tester", operation, now });
  try {
    const guard = createLiveBudgetGuard(env, { filePath });
    assert.equal((await begin(guard, "first")).status, "admitted");
    const intact = fs.readFileSync(filePath, "utf8");
    for (const broken of ["{partial", "{}", '{"version":1,"periods":{"2026-12":{"global":null,"accounts":{"tester":{}},"reservations":{}}}}']) {
      fs.writeFileSync(filePath, broken);
      const restarted = createLiveBudgetGuard(env, { filePath });
      assert.equal((await begin(restarted, "next")).status, "paused");
      assert.equal(restarted.status(now).storageUnavailable, true);
      assert.equal(restarted.status(now).totalUsd, null);
      assert.equal(fs.readFileSync(filePath, "utf8"), broken);
    }
    fs.unlinkSync(filePath);
    assert.equal((await begin(guard, "deleted")).status, "paused");
    assert.equal(fs.existsSync(filePath), false);
    fs.writeFileSync(filePath, intact);
    assert.equal((await begin(guard, "recovered")).status, "global_limit");
    assert.equal(guard.status(now).totalUsd, 0.025);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("budget ledger write failure rejects admission rather than losing spending protection", async () => {
  const fs = require("node:fs"), os = require("node:os");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rw-budget-write-"));
  try {
    const filePath = path.join(dir, "ledger.json");
    const guard = createLiveBudgetGuard({}, { filePath });
    fs.mkdirSync(filePath + "." + process.pid + ".tmp");
    assert.equal((await guard.begin({ actor:"tester", operation:"write" })).status, "paused");
    assert.equal(fs.existsSync(filePath), false);
    fs.rmdirSync(filePath + "." + process.pid + ".tmp");
    assert.equal((await guard.begin({ actor:"tester", operation:"write" })).status, "admitted");
    assert.equal(guard.status().totalUsd, 0.025);
  } finally { fs.rmSync(dir, { recursive:true, force:true }); }
});
