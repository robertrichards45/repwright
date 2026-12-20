const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { preserveSplitDecision } = require("../public/adaptive-schedule");

test("preserveSplitDecision keeps established split unless material factors change", () => {
  const keep = preserveSplitDecision({ currentSplit: "upper_lower" });
  assert.strictEqual(keep.preserve, true);
  assert.strictEqual(keep.split, "upper_lower");

  const changeSchedule = preserveSplitDecision({ currentSplit: "push_pull_legs", scheduleDaysChanged: true });
  assert.strictEqual(changeSchedule.preserve, false);
  assert.match(changeSchedule.reason, /weekly training days changed/);
});

test("live-coach.js pauses Coach audio on barge-in and resumes only on the next response", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "public", "live-coach.js"), "utf8");
  assert.match(src, /current\.bargePaused\s*=\s*true/);
  assert.match(src, /current\.bargedResponse\s*=\s*current\.outputResponseId/);
  assert.match(src, /type:\s*"response\.cancel"/);
});

test("coachSystem instructs Coach not to re-ask profile/equipment or interrogate the user", () => {
  const app = fs.readFileSync(path.join(__dirname, "..", "public", "app.js"), "utf8");
  assert.match(app, /Never ask unnecessary clarifying questions or re-ask for profile/);
  assert.match(app, /Distinguish temporary constraints/);
});
