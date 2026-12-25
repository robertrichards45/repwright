const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

test("public/app.js wires guide, subscriptions, progress summary, and durable workout checkpointing", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "public", "app.js"), "utf8");
  assert.match(src, /VIEWS\.guide\s*=/);
  assert.match(src, /VIEWS\.subscriptions\s*=/);
  assert.match(src, /progressAchievementsAndRangeCard\(\)/);
  assert.match(src, /checkpointWorkoutSnapshot\?\.\(localStorage,\s*ACTIVE\)/);
  assert.match(src, /restoreWorkoutSnapshot\?\.\(localStorage\)/);
  assert.match(src, /\/api\/account\/delete/);
  assert.match(src, /id="deleteAccountStatus"/);
  assert.match(src, /Account deletion incomplete/);
  assert.match(src, /\["guide",\s*"Interactive guide & tutorials"\]/);
  assert.match(src, /\["subscriptions",\s*"Subscription & account deletion"\]/);
});

test("program previews expose an approval boundary for generated, imported, and library programs", () => {
  const app = fs.readFileSync(path.join(__dirname, "..", "public", "app.js"), "utf8");
  const premium = fs.readFileSync(path.join(__dirname, "..", "public", "premium.js"), "utf8");
  for (const label of ["Activate Program", "Edit Program", "Discuss with Coach", "Compare with Current Program", "Save as Draft", "Regenerate Program", "Discard Preview"])
    assert.match(app + premium, new RegExp(label));
  assert.match(premium, /PROGRAM_DRAFTS_KEY\s*=\s*"programDrafts\.v1"/);
  assert.match(premium, /restoreProgramDraftIfNeeded/);
  assert.match(premium, /draftOnly:true/);
  assert.match(app, /Unactivated program preview is open/);
  assert.match(app, /Your active program and workout history stay untouched until you explicitly activate/);
});
