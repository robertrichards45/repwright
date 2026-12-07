// RW-06.01 natural-language variants, RW-08.03 false activations, RW-09.03 quiet/mute phrasings.
const test = require("node:test");
const assert = require("node:assert");
const G = require("../public/guided-coach.js");

const cases = {
  "did 8 at 135": {type:"set", reps:8, load:135, unit:null},
  "log 135 for 8": {type:"set", reps:8, load:135, unit:null},
  "8 reps at 135 pounds": {type:"set", reps:8, load:135, unit:"lb"},
  "I did 8 reps at 60 kg": {type:"set", reps:8, load:60, unit:"kg"},
  "undo that": {type:"undo_last_set"},
  "scratch that last set": {type:"undo_last_set"},
  "too heavy": {type:"effort", easy:false},
  "that was too light": {type:"effort", easy:true},
  "my shoulder hurts": {type:"record_effort", value:"pain"},
  "that hurt": {type:"record_effort", value:"pain"},
  "pain in my knee": {type:"record_effort", value:"pain"},
  "give me 30 more seconds": {type:"extend_rest_timer", seconds:30},
  "2 more minutes": {type:"extend_rest_timer", seconds:120},
  "be quiet": {type:"pause_coach"},
  "mute": {type:"mute_coach_mic"},
  "stop listening": {type:"mute_coach_mic"},
  "yes": {type:"confirm"}, "yeah": {type:"confirm"}, "go ahead": {type:"confirm"},
  "no": {type:"cancel"}, "nope": {type:"cancel"}, "leave it": {type:"cancel"},
  "hey coach, did 8 at 135": {type:"set", reps:8, load:135},
  "ok coach undo that": {type:"undo_last_set"},
};

test("everyday phrasings map to the same commands", () => {
  for (const [text, want] of Object.entries(cases)) {
    const got = G.parse(text);
    for (const [k, v] of Object.entries(want)) assert.deepStrictEqual(got[k], v, `${text} → ${k}`);
  }
});

test("false activations are ignored, not sent to the AI", () => {
  for (const text of ["", "um", "uhh", "hmm", "hey coach", "ok coach", "coach", "Hey coach."]) {
    assert.strictEqual(G.parse(text).type, "ignore", JSON.stringify(text));
  }
});

test("real questions still reach the coach, and pain questions are not logged as pain", () => {
  for (const text of ["does squatting hurt my knees", "what should I eat for dinner", "how many sets left"]) {
    assert.strictEqual(G.parse(text).type, "question", text);
  }
});

test("out-of-range values are rejected rather than guessed", () => {
  assert.strictEqual(G.parse("give me 20 more minutes").type, "invalid_rest");
  assert.notStrictEqual(G.parse("did 500 at 135").type, "set");
  assert.notStrictEqual(G.parse("did 8 at 5000").type, "set");
});
