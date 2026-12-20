const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

test("public/app.js wires setup checklist and adaptive weekly rescheduling with Undo", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "public", "app.js"), "utf8");
  assert.match(src, /id="onboardingChecklistCard"/);
  assert.match(src, /data-act="dismissOnboardingChecklist"/);
  assert.match(src, /data-act="adaptiveReschedule"/);
  assert.match(src, /case "adaptiveReschedule":/);
  assert.match(src, /window\.RWAdaptiveSchedule\?\.restructureWeek\?\./);
  assert.match(src, /PROGS\[priorProg\.id\] = priorProg/);
});
