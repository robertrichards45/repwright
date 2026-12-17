const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const test = require("node:test");
const {runInNewContext} = require("node:vm");

test("active workout edits leave next-cue ownership with an unsettled rest clock", () => {
  const src = readFileSync(require.resolve("../public/app.js"), "utf8");
  const hook = src.match(/^function coachResumeGuided\(\) \{[\s\S]*?^\}/m)?.[0];
  assert.ok(hook);
  const cues = [];
  const env = {restEnd: 0, guide: {enabled: () => true, nextCue: (...args) => cues.push(args)}};
  runInNewContext(hook, env);
  for (const deadline of [Date.now() + 30000, Date.now() - 30000]) {
    env.restEnd = deadline;
    env.coachResumeGuided();
    assert.deepEqual(cues, [], "the retained clock owns the transition, even before an elapsed deadline is processed");
  }
  env.restEnd = 0;
  env.coachResumeGuided();
  assert.equal(cues.length, 1, "an idle workout still announces its new next step");
});
