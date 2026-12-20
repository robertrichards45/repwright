const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { buildUnifiedHealthSnapshot, coachSummaryLine } = require("../public/unified-health");

test("buildUnifiedHealthSnapshot integrates training load, nutrition, hydration, and guidance", () => {
  const now = Date.now();
  const day = new Date(now).toISOString().slice(0, 10);
  const sessions = [{
    start: now - 3600_000,
    exercises: [{
      kind: "strength",
      sets: Array.from({ length: 14 }, () => ({ done: true, t: "n" })),
    }],
  }];
  const snap = buildUnifiedHealthSnapshot({
    sessions,
    foodByDay: { [day]: [{ name: "Chicken", cal: 450, protein: 45, carbs: 10, fat: 15 }] },
    day,
    targets: { cal: 2200, protein: 160 },
    hydrationOz: 24,
    profile: { goals: ["muscle"] },
    now,
  });

  assert.strictEqual(snap.training.acuteSets7d, 14);
  assert.strictEqual(snap.nutrition.calories, 450);
  assert.strictEqual(snap.nutrition.proteinRemaining, 115);
  assert.strictEqual(snap.nutrition.provenance, "user_logged");
  assert.ok(snap.guidance.some(g => g.includes("protein")));
  assert.ok(snap.guidance.some(g => g.includes("Hydration")));

  const line = coachSummaryLine(snap);
  assert.match(line, /Unified health/);
  assert.match(line, /450 kcal, 45g P/);
});

test("index.html and app.js wire unified-health.js into Nutrition and Coach", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "public", "index.html"), "utf8");
  const app = fs.readFileSync(path.join(__dirname, "..", "public", "app.js"), "utf8");
  assert.match(html, /unified-health\.js/);
  assert.match(app, /id="unifiedHealthFuelCard"/);
  assert.match(app, /coachSummaryLine\(unifiedSnap\)/);
});
