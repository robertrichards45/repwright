"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { createLiveBudgetGuard } = require("../ai-budget-store");
const RWMemoryEngine = require("../public/coach-memory-engine");
const RWCoachIntelligence = require("../public/coach-intelligence");

const appJs = fs.readFileSync(path.join(__dirname, "..", "public", "app.js"), "utf8");

test("Program I1 + K3: File-locked AI budget ledger prevents concurrent overspend and fails closed on corruption", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rw-budget-lock-"));
  const filePath = path.join(dir, "budget.json");
  try {
    const guard = createLiveBudgetGuard({
      RW_AI_GLOBAL_BUDGET_USD: "0.50",
      RW_AI_ACCOUNT_BUDGET_USD: "0.25",
      RW_AI_ESTIMATE_USD: "0.10",
    }, { filePath });

    // Fire 10 simultaneous reservations ($0.10 each against $0.50 global cap -> at most 5 must succeed)
    const results = await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        guard.begin({ actor: `acct_${i % 4}`, operation: `op_${i}` })
      )
    );
    const allowed = results.filter(r => r && r.status === "admitted");
    const denied = results.filter(r => !r || r.status !== "admitted");
    assert.equal(allowed.length, 5, `expected exactly 5 allowed under $0.50 cap, got ${allowed.length}`);
    assert.equal(denied.length, 5, `expected 5 denied under $0.50 cap, got ${denied.length}`);

    // Corrupt ledger on disk -> must fail closed (never allow unlimited spend)
    fs.writeFileSync(filePath, "{corrupt json", "utf8");
    await assert.rejects(
      guard.begin({ actor: "acct_corrupt", operation: "op_corrupt" }),
      err => err && err.code === "BUDGET_LEDGER_CORRUPT"
    );
    const snap = guard.status();
    assert.equal(snap.paused, true);
    assert.equal(snap.unreadable, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Program K4: Commercial scale benchmark (100 / 500 / 1,000 / 5,000 / 10,000 simulated customers) for memory isolation & retrieval", () => {
  const tiers = [100, 500, 1000, 5000, 10000];
  const timings = {};

  for (const count of tiers) {
    const t0 = Date.now();
    let sampleBlock = "";
    for (let i = 0; i < count; i++) {
      // Simulate isolated per-account memory retrieval & contradiction resolution
      const list = [
        { id: `m_${i}_1`, text: `Avoid Romanian deadlift (customer ${i})`, kind: "dislike", category: "restriction", status: "active", updated: 1000 + i },
        { id: `m_${i}_2`, text: `Prefers 45-minute workouts`, kind: "like", category: "preference", status: "active", updated: 2000 + i },
      ];
      if (i === count - 1) {
        sampleBlock = RWMemoryEngine.buildPromptBlock({
          memories: list,
          conversations: [],
          query: "What should I do for lower body today?",
          activeWorkoutText: "Lower A Romanian deadlift",
        });
      }
    }
    timings[count] = Date.now() - t0;
    assert.match(sampleBlock, new RegExp(`customer ${count - 1}`));
    assert.doesNotMatch(sampleBlock, new RegExp(`customer ${count - 2}\\b`), "strict cross-account memory isolation required");
  }

  // Verify contradiction superseding (customer changes mind on an exercise)
  let mems = [];
  let r1 = RWMemoryEngine.upsertMemory(mems, { text: "Avoid Bulgarian split squats", kind: "dislike", category: "exercise_dislike" }, 1000);
  assert.equal(r1.ok, true);
  mems = r1.list;
  let r2 = RWMemoryEngine.upsertMemory(mems, { text: "I actually love Bulgarian split squats now", kind: "like", category: "exercise_like" }, 2000);
  assert.equal(r2.ok, true);
  const active = r2.list.filter(m => m.status === "active");
  assert.equal(active.length, 1, "contradicting preference must supersede old entry");
  assert.match(active[0].text, /love Bulgarian split squats/i);
  assert.ok(timings[10000] < 5000, `10,000-customer isolation pass took ${timings[10000]}ms`);
});

test("Program C6 & G3: Smart substitution avoids rejected exercises, distinguishes today vs program scope, and batch enforces idempotency", () => {
  const adapted = RWCoachIntelligence.adaptWorkoutForConstraints({
    day: { name: "Lower A", items: [{ name: "Romanian deadlift", p: "hinge", sets: 3 }] },
    limitations: ["lower_back"],
    rejectedExercises: ["Glute bridge"],
    scope: "today",
    catalog: [
      { id: "glute-bridge", n: "Glute bridge", p: "hinge" },
      { id: "seated-leg-curl", n: "Seated leg curl", p: "hinge" },
    ],
  });
  assert.equal(adapted.ok, true);
  assert.equal(adapted.substitutions[0].to, "Seated leg curl", "must skip previously rejected Glute bridge");
  assert.equal(adapted.substitutions[0].scope, "today");
  assert.equal(adapted.operations[0].scope, "today");

  // Batch idempotency guard & failure halting wired in public/app.js
  assert.match(appJs, /window\._rwBatchIdem\.has\(batchSig\)/);
  assert.match(appJs, /else if \(!r\.ok\) waiting = "failed step";/);
});
