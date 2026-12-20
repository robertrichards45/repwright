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
