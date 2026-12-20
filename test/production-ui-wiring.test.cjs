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
