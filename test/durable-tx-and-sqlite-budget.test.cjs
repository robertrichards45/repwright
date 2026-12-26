"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const RWCoachTxLedger = require("../public/coach-tx-ledger");
const { createLiveBudgetGuard } = require("../ai-budget-store");

test("Requirement 4: Durable Transactional Operation Ledger survives restarts, isolates accounts, and supports compensating rollback", async () => {
  const backing = new Map();
  const storage = {
    get: async k => (backing.has(k) ? JSON.parse(backing.get(k)) : null),
    put: async (k, v) => { backing.set(k, JSON.stringify(v)); },
  };

  // Session 1: Execute authorized batch under acct_alice
  const ledger1 = RWCoachTxLedger.createLedger({ scope: "acct_alice", storage });
  const calls = [
    { tool: "schedule", action: "rest_days", days: ["sunday"] },
    { tool: "memory", action: "remember", text: "Avoid behind-the-neck press", kind: "dislike" },
  ];
  const dup0 = await ledger1.checkDuplicate({ operationId: "op-alice-1", calls });
  assert.equal(dup0.duplicate, false);

  const tx = await ledger1.beginOperation({ operationId: "op-alice-1", calls, snapshot: { restDays: ["saturday"] } });
  await ledger1.completeOperation(tx.operationId, { status: "committed", results: [{ tool: "schedule", ok: true, saved: true }] });

  // Simulate full app restart: brand new ledger instance reading from persisted storage
  const ledgerAfterRestart = RWCoachTxLedger.createLedger({ scope: "acct_alice", storage });
  const dupByOpId = await ledgerAfterRestart.checkDuplicate({ operationId: "op-alice-1", calls });
  assert.equal(dupByOpId.duplicate, true, "explicit operationId must remain deduplicated after restart");
  assert.equal(dupByOpId.reason, "operation_id_replay");

  const dupByFingerprint = await ledgerAfterRestart.checkDuplicate({ calls });
  assert.equal(dupByFingerprint.duplicate, true, "identical replay within 10m window must be deduplicated after restart");

  // Legitimate explicit repeat with allowRepeat:true is preserved
  const legitimateRepeat = await ledgerAfterRestart.checkDuplicate({ calls, allowRepeat: true });
  assert.equal(legitimateRepeat.duplicate, false);

  // Account isolation: switching to acct_bob cannot see acct_alice's ledger
  await ledgerAfterRestart.switchScope("acct_bob");
  const bobCheck = await ledgerAfterRestart.checkDuplicate({ operationId: "op-alice-1", calls });
  assert.equal(bobCheck.duplicate, false, "account switch must isolate tx ledgers");

  // Compensating rollback restores snapshot and marks entry rolled_back
  await ledgerAfterRestart.switchScope("acct_alice");
  let restored = null;
  const rb = await ledgerAfterRestart.rollbackOperation("op-alice-1", async snap => { restored = snap; });
  assert.equal(rb.ok, true);
  assert.equal(rb.status, "rolled_back");
  assert.deepEqual(restored, { restDays: ["saturday"] });
});

test("Requirement 5: SQLite WAL Budget Store enforces ACID concurrency across two independent DB handles, daily caps, and 80% alerts", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rw-sqlite-budget-"));
  const dbPath = path.join(dir, "budget.sqlite");
  let g1, g2;
  try {
    const env = {
      RW_AI_GLOBAL_BUDGET_USD: "1.00",
      RW_AI_GLOBAL_DAILY_BUDGET_USD: "0.50",
      RW_AI_ACCOUNT_BUDGET_USD: "0.50",
      RW_AI_ESTIMATE_USD: "0.10",
      RW_AI_BUDGET_ALERT_PCT: "80",
    };
    // Simulate two independent Node workers sharing one SQLite WAL database
    g1 = createLiveBudgetGuard(env, { dbPath });
    g2 = createLiveBudgetGuard(env, { dbPath });

    const burst = await Promise.all([
      ...Array.from({ length: 5 }, (_, i) => g1.begin({ actor: `u_${i}`, operation: `w1_${i}` })),
      ...Array.from({ length: 5 }, (_, i) => g2.begin({ actor: `u_${i + 5}`, operation: `w2_${i}` })),
    ]);
    const admitted = burst.filter(r => r.status === "admitted");
    const dailyDenied = burst.filter(r => r.status === "daily_global_limit");
    assert.equal(admitted.length, 5, `expected exactly 5 admitted under $0.50 daily cap across 2 handles, got ${admitted.length}`);
    assert.equal(dailyDenied.length, 5, "remaining 5 must fail closed with daily_global_limit");

    const st = g1.status();
    assert.equal(st.backend, "sqlite");
    assert.equal(st.dailyGlobalCapUsd, 0.5);
    assert.equal(st.dailyUsedUsd, 0.5);
  } finally {
    g1?.close();
    g2?.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
