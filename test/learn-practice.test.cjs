// Hands-free practice workout: natural phrasing goes through the real Guided and Coach intent parsers, every practice
// goal can be met, the engine is pure (never touches storage) and the input state is never mutated.
const test = require("node:test"), assert = require("node:assert"), fs = require("fs"), path = require("path");
const P = require("../public/learn-practice.js");
const deps = {guided:require("../public/guided-coach.js"), intent:require("../public/coach-intent.js")};
function run(lines, units = "lb") {
  let s = P.create({units}), t = 1e6; const out = [];
  for (const line of lines) { const r = P.handle(s, line, deps, t); t += 5000; s = r.state; out.push(r); }
  return {s, out};
}

test("logging a set asks for confirmation first, like real Guided Coach", () => {
  const {s, out} = run(["I did eight at one thirty-five"]);
  assert.equal(out[0].kind, "review");
  assert.equal(s.exercises[0].sets[0].done, false);
  const done = run(["I did eight at one thirty-five", "confirm"]);
  assert.deepEqual(done.s.exercises[0].sets[0], {r:8, w:135, done:true});
  assert.ok(done.s.rest && done.out[1].mission === "log_set");
  assert.equal(run(["135 for 8", "cancel"]).s.exercises[0].sets[0].done, false);
});

test("every practice goal can be met in everyday words", () => {
  const {s} = run(["start warm-up for five minutes", "ten reps with 135", "yes", "actually that was seven", "rest two minutes", "add 30 seconds", "hold on", "I'm back",
    "make it 145", "make that permanent", "confirm", "add a set", "that felt too easy", "skip curls", "I'm done for today", "confirm"]);
  assert.deepEqual(P.progress(s), {done:P.MISSIONS.length, total:P.MISSIONS.length});
  assert.ok(s.finished);
});

test("pain is never treated as a command, and AI-only requests are explained honestly", () => {
  const pain = run(["I did 8 at 135", "my shoulder hurts", "confirm"]);
  assert.equal(pain.out[1].kind, "safety");
  assert.equal(pain.s.exercises[0].sets[0].done, false, "a pending set is dropped, not logged, after pain words");
  const swap = run(["replace bench with dumbbell press"]).out[0];
  assert.equal(swap.kind, "ai"); assert.match(swap.reply, /AI Coach/); assert.match(swap.reply, /Swap exercise/);
});

test("kilogram practice uses kilograms", () => {
  const {out} = run(["I did 8 at 60", "confirm"], "kg");
  assert.match(out[1].reply, /60 kg/);
});

test("the engine is pure: no storage access and the input state is untouched", () => {
  const code = fs.readFileSync(path.join(__dirname, "../public/learn-practice.js"), "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
  for (const word of ["RWDB", "indexedDB", "localStorage", "sessionStorage", "fetch(", "ACTIVE", "SESS"]) assert.ok(!code.includes(word), word);
  const s = P.create(), before = JSON.stringify(s);
  P.handle(s, "I did 8 at 135", deps); P.handle(s, "rest 2 minutes", deps);
  assert.equal(JSON.stringify(s), before);
});
