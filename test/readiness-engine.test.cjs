const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { assessReadiness, muscleGroupRecovery, DISCLAIMER } = require("../public/readiness-engine");

test("assessReadiness returns unmeasured when no data exists (never fabricates)", () => {
  const res = assessReadiness({});
  assert.strictEqual(res.score, null);
  assert.strictEqual(res.band, "unmeasured");
  assert.strictEqual(res.disclaimer, DISCLAIMER);
});

test("assessReadiness recommends recovery_day on pain and deload on elevated HRV/RHR fatigue", () => {
  const painRes = assessReadiness({ checkIn: { fatigue: 3, soreness: 3, stress: 3, sleepHours: 7, pain: true } });
  assert.strictEqual(painRes.recommendation.action, "recovery_day");
  assert.strictEqual(painRes.recommendation.volumeMultiplier, 0);

  const fatigued = assessReadiness({
    checkIn: { fatigue: 5, soreness: 4, stress: 4, sleepHours: 5 },
    wearable: { sleepHours: 5, hrvMs: 32, restingHrBpm: 68 },
    baseline: { hrvMs: 55, restingHrBpm: 58 },
  });
  assert.ok(fatigued.score < 55);
  assert.ok(["deload", "recovery_day"].includes(fatigued.recommendation.action));
  assert.strictEqual(fatigued.confidence, "medium");
});

test("muscleGroupRecovery tracks 96h sets and hours since last session", () => {
  const now = Date.now();
  const sessions = [{
    start: now - 6 * 3600_000,
    exercises: [{
      kind: "strength",
      exId: "bench",
      sets: Array.from({ length: 6 }, () => ({ done: true, t: "n" })),
    }],
  }];
  const mr = muscleGroupRecovery(sessions, () => ({ primaryMuscles: ["Chest"] }), { now });
  assert.strictEqual(mr.length, 1);
  assert.strictEqual(mr[0].muscle, "Chest");
  assert.strictEqual(mr[0].status, "fatigued");
});

test("index.html and app.js wire readiness-engine and VIEWS.recovery", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "public", "index.html"), "utf8");
  const app = fs.readFileSync(path.join(__dirname, "..", "public", "app.js"), "utf8");
  assert.match(html, /readiness-engine\.js/);
  assert.match(app, /VIEWS\.recovery\s*=/);
  assert.match(app, /\["recovery",\s*"Recovery & readiness"\]/);
});
