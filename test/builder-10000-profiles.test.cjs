const test = require("node:test");
const assert = require("node:assert");
const { performance } = require("node:perf_hooks");
const {
  validateProgrammingConstraints,
  buildCardioSegments,
  preserveSplitDecision,
} = require("../public/adaptive-schedule");

test("10,080 synthetic customer profiles pass programming quality, modality, and split-continuity checks", () => {
  const goals = ["strength", "muscle", "fat_loss", "recomp", "endurance", "mobility", "military", "law_enforcement", "healthy_aging", "maintenance"];
  const daysList = [1, 2, 3, 4, 5, 6, 7];
  const minsList = [15, 20, 30, 45, 60, 90];
  const ages = [18, 30, 45, 65];
  const configs = [
    { noOutdoor: false, noRunning: false, lowImpactOnly: false, multiMachine: false },
    { noOutdoor: true, noRunning: false, lowImpactOnly: false, multiMachine: true },
    { noOutdoor: true, noRunning: true, lowImpactOnly: true, multiMachine: false },
    { noOutdoor: true, noRunning: true, lowImpactOnly: true, multiMachine: true },
    { noOutdoor: false, noRunning: true, lowImpactOnly: false, multiMachine: true },
    { noOutdoor: true, noRunning: false, lowImpactOnly: true, multiMachine: false },
  ];

  let count = 0;
  const started = performance.now();
  for (const primaryGoal of goals) {
    for (const daysPerWeek of daysList) {
      for (const sessionMinutes of minsList) {
        for (const age of ages) {
          for (const cfg of configs) {
            const c = validateProgrammingConstraints({
              primaryGoal,
              daysPerWeek,
              sessionMinutes,
              age,
              ...cfg,
            });
            assert.strictEqual(c.usesCardioTimeOrDistance, true);
            assert.ok(c.daysPerWeek >= 1 && c.daysPerWeek <= 7);
            assert.ok(c.allowedCardioModalities.length >= 1);
            if (cfg.noOutdoor) assert.ok(!c.allowedCardioModalities.includes("outdoor_run"));
            if (cfg.noRunning || cfg.lowImpactOnly) assert.ok(!c.allowedCardioModalities.includes("treadmill_run"));

            const segs = buildCardioSegments({
              totalMinutes: sessionMinutes,
              allowedModalities: c.allowedCardioModalities,
              maxPerMachine: 15,
              multiMachine: cfg.multiMachine,
            });
            assert.strictEqual(segs.reduce((s, x) => s + x.minutes, 0), sessionMinutes);

            const split = preserveSplitDecision({ currentSplit: "upper_lower" });
            assert.strictEqual(split.preserve, true);
            count++;
          }
        }
      }
    }
  }
  const elapsed = performance.now() - started;
  assert.strictEqual(count, 10080);
  assert.ok(elapsed < 2000, `Expected <2000ms for 10,080 profiles, took ${elapsed.toFixed(1)}ms`);
});
