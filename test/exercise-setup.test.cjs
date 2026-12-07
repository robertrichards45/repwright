// RW-P54.04: the person's own smallest weight jump sizes increases and decreases.
const test = require("node:test"), assert = require("node:assert");
const G = require("../public/guided-coach.js");
test("default jumps are unchanged without a custom step", () => {
  assert.deepStrictEqual(G.loadProposal({w:"135", r:"8", u:"lb"}, true, null), {weight:140, unit:"lb", step:5});
  assert.deepStrictEqual(G.loadProposal({w:"60", r:"8", u:"kg"}, true, null), {weight:62.5, unit:"kg", step:2.5});
});
test("a custom jump is used for increases and decreases", () => {
  assert.deepStrictEqual(G.loadProposal({w:"50", r:"12", u:"lb"}, true, null, 2.5), {weight:52.5, unit:"lb", step:2.5});
  assert.deepStrictEqual(G.loadProposal({w:"100", r:"5", u:"lb"}, false, null, 15), {weight:85, unit:"lb", step:15});
  assert.deepStrictEqual(G.loadProposal({w:"20", r:"10", u:"kg"}, true, null, 1), {weight:21, unit:"kg", step:1});
});
test("a custom jump larger than 20% of the load is not suggested; effort rules still apply", () => {
  assert.strictEqual(G.loadProposal({w:"40", r:"10", u:"lb"}, true, null, 10), null);
  assert.strictEqual(G.loadProposal({w:"100", r:"10", u:"lb", rpe:"9"}, true, null, 2.5), null);
  assert.deepStrictEqual(G.loadProposal({w:"100", r:"10", u:"lb"}, true, null, 0), G.loadProposal({w:"100", r:"10", u:"lb"}, true, null));
});
