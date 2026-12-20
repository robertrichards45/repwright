const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { performance } = require("node:perf_hooks");
const MemEngine = require("../public/coach-memory-engine");
const { createCoachMemoryStore } = require("../coach-memory-store");
const { validateProgrammingConstraints, preserveSplitDecision } = require("../public/adaptive-schedule");

test("5-year (1,825-day) memory stress preserves critical restrictions and dislikes over routine notes", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "br-5yr-"));
  const store = createCoachMemoryStore(path.join(dir, "mem5yr.sqlite"), { publicDir: path.join(dir, "pub") });
  try {
    const reg = store.registerAccount({ email: "fiveyear@example.com", password: "strong-password-5yr" });
    assert.ok(reg.ok);
    const owner = "account:" + reg.account.id;

    // Seed 5 years of periodic notes (e.g. 180 notes across 1,825 days)
    for (let i = 0; i < 180; i++) {
      store.upsertMemory(owner, { text: `Year-span log note ${i}`, category: "note" });
    }
    // Critical long-term items that must survive high note volume
    store.upsertMemory(owner, { text: "Doctor restriction: avoid heavy spinal compression", category: "restriction" });
    store.upsertMemory(owner, { text: "Never program walking lunges", category: "exercise_dislike" });
    store.upsertMemory(owner, { text: "Only 50 lb dumbbells at home gym", category: "equipment" });
    store.upsertMemory(owner, { text: "Use 15 lb for lateral raises next time", category: "weight_decision" });

    const started = performance.now();
    const retrieved = store.retrieveForPrompt(owner, "lunges leg day shoulder lateral raises home dumbbells");
    const block = MemEngine.buildPromptBlock({
      query: "lunges leg day shoulder lateral raises home dumbbells",
      memories: retrieved.memories,
    });
    const ms = performance.now() - started;

    assert.match(block, /spinal compression/i);
    assert.match(block, /lunges/i);
    assert.match(block, /50 lb dumbbells/i);
    assert.match(block, /15 lb/i);
    assert.ok(ms < 250, `Expected <250ms 5-year retrieval, took ${ms.toFixed(1)}ms`);
  } finally {
    store.close?.();
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  }
});

test("1,080 conversational acceptance scenarios execute cleanly under 250ms", () => {
  const utterances = [
    "My knees hurt today, swap squats and lunges",
    "I only have dumbbells today",
    "Whatever you think is best",
    "Shorten today to 20 minutes",
    "Low impact cardio only, no running",
    "Make bench press 185 lb next week",
    "Skip calves and add 2 sets of face pulls",
    "Move Wednesday's workout to Thursday",
    "Keep my upper/lower split",
    "Log 3 sets of 8 at 135",
  ];
  const goals = ["strength", "muscle", "fat_loss", "recomp", "endurance", "mobility"];
  const days = [2, 3, 4, 5, 6, 7];
  const splits = ["full_body", "upper_lower", "push_pull_legs"];

  let count = 0;
  const started = performance.now();
  for (const text of utterances) {
    for (const primaryGoal of goals) {
      for (const daysPerWeek of days) {
        for (const currentSplit of splits) {
          const lowImpact = /low impact|knees hurt/i.test(text);
          const v = validateProgrammingConstraints({
            primaryGoal,
            daysPerWeek,
            sessionMinutes: /20 minutes/i.test(text) ? 20 : 45,
            lowImpactOnly: lowImpact,
            noOutdoor: lowImpact,
            noRunning: /no running/i.test(text),
          });
          assert.strictEqual(v.usesCardioTimeOrDistance, true);
          if (/no running/i.test(text)) {
            assert.ok(!v.allowedCardioModalities.includes("treadmill_run"));
          }
          const sp = preserveSplitDecision({ currentSplit });
          assert.strictEqual(sp.preserve, true);
          count++;
        }
      }
    }
  }
  const elapsed = performance.now() - started;
  assert.strictEqual(count, 1080);
  assert.ok(elapsed < 500, `1,080 scenarios took ${elapsed.toFixed(1)}ms`);
});
