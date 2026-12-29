// The owner's own in-app problem reports must reach the repair pipeline (owner, 2026-12-28).
// Customer reports still stay in Support until the owner reviews them.
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const R = require("../public/problem-report");

test("owner app reports become repair jobs; customer and billing reports do not", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "br-own-rep-"));
  const port = 19950 + Math.floor(Math.random() * 40);
  const ownerKey = "owner-key-secret-0987654321";
  const child = spawn(process.execPath, [path.join(__dirname, "..", "server.js")], {
    env: {
      ...process.env, PORT: String(port), RW_DIAGNOSTICS_DIR: tmpDir, RW_FEEDBACK_FILE: path.join(tmpDir, "feedback.jsonl"),
      GITHUB_TOKEN: "", RW_REPAIR_DISPATCH_TOKEN: "", RW_BEYONDREP_REPAIR_DISPATCH_TOKEN: "",
      RW_AUTONOMOUS_PROJECT_ID: "beyondrep", RW_AUTONOMOUS_REPAIR_DISPATCH: "0", RW_OWNER_KEY: ownerKey,
      OPENAI_API_KEY: "", ANTHROPIC_API_KEY: "",
    },
    stdio: ["ignore", "pipe", "ignore"],
  });
  let out = "";
  child.stdout.on("data", d => { out += d; });
  try {
    for (let i = 0; i < 100 && !out.includes("BeyondRep on"); i++) await new Promise(r => setTimeout(r, 100));
    const base = `http://127.0.0.1:${port}`;
    const send = async (report, key) => {
      const res = await fetch(base + "/api/feedback", {
        method: "POST", headers: { "content-type": "application/json", ...(key ? { "x-owner-key": key } : {}) }, body: JSON.stringify(report),
      });
      assert.equal(res.status, 200);
      return res.json();
    };
    const jobs = async () => {
      const r = await fetch(base + "/api/owner/repairs", { headers: { "x-owner-key": ownerKey } });
      assert.equal(r.status, 200);
      const j = await r.json();
      return (j.pipeline?.jobs || []).filter(x => String(x.id).startsWith("owner-app."));
    };

    const customer = await send(R.build({ category: "guidance", description: "Coach told me to skip legs again" }));
    assert.equal(customer.repair, undefined);
    const wrongKey = await send(R.build({ category: "guidance", description: "Coach skipped my plan change" }), "not-the-owner-key");
    assert.equal(wrongKey.repair, undefined);
    assert.equal((await jobs()).length, 0);

    const own = await send(R.build({ category: "command", description: "Asked Coach to swap bench for dumbbell press and nothing changed" }), ownerKey);
    assert.equal(own.repair?.queued, true);
    const billing = await send(R.build({ category: "subscription", description: "Trial did not start" }), ownerKey);
    assert.equal(billing.repair?.queued, false);

    const idea = await send(R.build({ category: "idea", description: "Let me pin my favourite workouts to the top" }), ownerKey);
    assert.equal(idea.repair?.queued, true);
    assert.equal(idea.repair?.dispatched, false);
    assert.equal(idea.repair?.state, "awaiting_owner_approval");

    const list = (await jobs()).filter(j => j.kind !== "improvement");
    assert.equal(list.length, 1);
    assert.equal(list[0].feature, "coach");
    assert.match(list[0].label, /swap bench/);

    // Re-sending the same report does not queue a second job.
    const report = R.build({ category: "data", description: "Yesterday's sets vanished after sync" });
    await send(report, ownerKey);
    const again = await send(report, ownerKey);
    assert.equal(again.duplicate, true);
    assert.equal((await jobs()).length, 3);
  } finally {
    child.kill();
  }
});
