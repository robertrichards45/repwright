// The virtual customers must test the same Coach instructions production uses. When app.js moved the intro into
// `const intro = …`, the harness silently fell back to a three-line stand-in, so its "Coach capability gap" reports
// described a Coach that users never see (owner, 2026-12-28: logged issues weren't getting repaired).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const harness = require("../virtual-customer-coach-harness.js");

test("virtual customers get production Coach's intro and proactive rule", () => {
  const app = fs.readFileSync(path.join(__dirname, "..", "public", "app.js"), "utf8");
  const intro = app.match(/const intro = `You are \$\{[\s\S]*?\}, (a practical fitness coach\.[^`]*)`;/);
  assert.ok(intro, "production Coach intro not found in app.js");
  // A distinctive production sentence that the stand-in does not contain.
  const sentence = intro[1].split(/(?<=\.)\s/).find(s => s.length > 60 && !s.includes("${"));
  assert.ok(sentence, "no plain sentence in the production intro");
  const prompt = harness.buildRealCoachSystemPrompt({ applicationState: "records" });
  assert.ok(prompt.includes(sentence.trim()), "harness prompt lacks the production intro");
  assert.match(prompt, /Proactive coaching rule:/);
  assert.match(prompt, /^You are BeyondRep Coach, a practical fitness coach\./);
});
