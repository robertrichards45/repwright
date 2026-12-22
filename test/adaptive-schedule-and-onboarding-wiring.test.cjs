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
  // Re-balance moves each missed workout to an open day of this week only, through the verified program write.
  const rebalance = src.slice(src.indexOf('case "adaptiveReschedule":'), src.indexOf('case "pauseStart":'));
  assert.match(rebalance, /const p = prog\(\);/, "the handler used an undefined activeProg() and threw");
  assert.match(rebalance, /RWCoachActions\.planDayMove\(next, \{from:m\.d\.dow, to, scope:"week"/);
  assert.match(rebalance, /coachProgramWrite\(p\.id, expected, next\.blocks, "Re-balance week"\)/);
  assert.match(rebalance, /coachProgramWrite\(p\.id, back, JSON\.parse\(expected\)\.blocks, "Undo re-balance week"\)/, "Undo restores the week through the same write");
});
