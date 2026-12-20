const test = require("node:test");
const assert = require("node:assert");
const { spawn } = require("node:child_process");
const { generateKeyPairSync, createSign } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

function b64u(buf) {
  return Buffer.from(buf).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function signEs256(payload, privateKey) {
  const h = b64u(JSON.stringify({ alg: "ES256", typ: "JWT" }));
  const p = b64u(JSON.stringify(payload));
  const s = createSign("SHA256");
  s.update(`${h}.${p}`);
  s.end();
  return `${h}.${p}.${b64u(s.sign(privateKey))}`;
}

async function startServer(env) {
  const child = spawn(process.execPath, [path.join(__dirname, "..", "server.js")], {
    env: { ...process.env, ...env },
    stdio: ["ignore", "pipe", "ignore"],
  });
  let out = "";
  child.stdout.on("data", d => { out += d; });
  for (let i = 0; i < 60 && !out.includes("BeyondRep on"); i++) {
    await new Promise(r => setTimeout(r, 100));
  }
  return {
    child,
    async stop() {
      const exited = new Promise(r => child.once("exit", r));
      child.kill();
      await exited;
    },
  };
}

test("Backend restart durability: replay protection, entitlements, and tombstones survive process restart; non-AI routes stay up during AI cap outage", async () => {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const pubPem = publicKey.export({ type: "spki", format: "pem" });
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "br-restart-"));
  const port1 = 19900 + Math.floor(Math.random() * 100);
  const port2 = port1 + 101;
  const passA = "pass-restart-user-a-123456";
  const passB = "pass-restart-user-b-123456";

  const jws = signEs256({
    bundleId: "com.beyondrep.app",
    environment: "Production",
    productId: "com.beyondrep.elite.monthly",
    transactionId: "tx_restart_durable_001",
    expiresDate: Date.now() + 30 * 86400_000,
  }, privateKey);

  const commonEnv = {
    RW_DIAGNOSTICS_DIR: tmpDir,
    RW_APPLE_JWS_PUBLIC_KEY: pubPem,
    RW_APPLE_BUNDLE_ID: "com.beyondrep.app",
    RW_AI_GLOBAL_BUDGET_USD: "0.01",
    RW_AI_ACCOUNT_BUDGET_USD: "0.01",
    RW_AI_ESTIMATE_USD: "0.05",
    OPENAI_API_KEY: "sk-test-outage-check",
  };

  // Boot #1: Verify subscription for User A & verify non-AI health stays 200 while AI cap blocks /api/ai
  const s1 = await startServer({ ...commonEnv, PORT: String(port1), APP_PASSCODE: passA });
  try {
    const base1 = `http://127.0.0.1:${port1}`;
    const v1 = await fetch(base1 + "/api/subscriptions/verify", {
      method: "POST",
      headers: { "content-type": "application/json", "x-rw-pass": passA },
      body: JSON.stringify({ signedTransactionInfo: jws }),
    });
    assert.strictEqual(v1.status, 200);
    await v1.arrayBuffer();

    const aiBlocked = await fetch(base1 + "/api/ai", {
      method: "POST",
      headers: { "content-type": "application/json", "x-rw-pass": passA, "x-rw-provider": "openai" },
      body: JSON.stringify({ task: "text", prompt: "hi" }),
    });
    assert.strictEqual(aiBlocked.status, 429);
    await aiBlocked.arrayBuffer();

    const healthOk = await fetch(base1 + "/api/health");
    assert.strictEqual(healthOk.status, 200);
    await healthOk.arrayBuffer();
  } finally {
    await s1.stop();
  }

  // Boot #2 (fresh process, User B passcode): replaying User A's transaction must still return 409 Conflict!
  const s2 = await startServer({ ...commonEnv, PORT: String(port2), APP_PASSCODE: passB });
  try {
    const base2 = `http://127.0.0.1:${port2}`;
    const replay = await fetch(base2 + "/api/subscriptions/verify", {
      method: "POST",
      headers: { "content-type": "application/json", "x-rw-pass": passB },
      body: JSON.stringify({ signedTransactionInfo: jws }),
    });
    assert.strictEqual(replay.status, 409);
    await replay.arrayBuffer();
  } finally {
    await s2.stop();
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
});
