"use strict";
// The athlete's own name for an exercise works in every lookup, not only plan edits (Codex P2 on #1327).
const test = require("node:test"), assert = require("node:assert/strict");
const A = require("../public/coach-actions.js");
const lib = [{id:"leg-press", n:"Leg press", p:"squat", aka:"Chicken squats"}, {id:"back-squat", n:"Back squat", p:"squat"}, {id:"front-squat", n:"Front squat", p:"squat"}];
test("the shared matcher finds an exercise by the athlete's own name", () => {
  for (const said of ["Chicken squats", "chicken squats", "my chicken squats", "Chicken  Squats!"]) assert.equal(A.matchExercise(said, lib)?.id, "leg-press", said);
  assert.equal(A.matchReplacement("chicken squats", lib)?.id, "leg-press");
  assert.equal(A.matchExercise("chicken squats", lib, ["back-squat"])?.id, "leg-press", "their own name wins over a similar lift in the plan");
});
test("standard names still match as before", () => {
  assert.equal(A.matchExercise("leg press", lib)?.id, "leg-press");
  assert.equal(A.matchExercise("front squat", lib)?.id, "front-squat");
  assert.equal(A.matchExercise("chicken squats", lib.map(({aka, ...x}) => x)), null);
});
