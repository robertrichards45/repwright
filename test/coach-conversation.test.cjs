"use strict";
// Coach and the athlete talk a change over; what they agree on is saved. The model says they agreed, the app checks it.
const test = require("node:test"), assert = require("node:assert/strict");
const C = require("../public/coach-actions.js"), T = require("../public/coach-unified-tools.js");
const swap = {tool:"plan_edit", scope:"program", days:[{day:"monday", mode:"update", items:[{exercise:"Barbell bench press", to:"Weighted dip"}]}]};
const talk = (...m) => m.map((content, i) => ({role:(m.length - i) % 2 ? "user" : "assistant", content}));
const holds = (words, call, ...m) => C.agreementHolds(words, call, talk(...m));
const idea = "I'm thinking of swapping bench for dips", opinion = "Good idea. Weighted dips train the same pressing muscles and your bench has stalled.";

test("agreement in any wording counts when Coach had talked about that exercise", () => {
  for (const yes of ["Yeah alright, let's run with that", "do it", "ok I trust you", "Fine — go with the dips then", "I still want it, change it"])
    assert.equal(holds(yes, swap, idea, opinion, yes), true, yes);
  assert.equal(holds("run with that", swap, idea, opinion, "Yeah alright, let’s run with that please"), true, "part of the message");
});
test("not agreement: a first request, a question, words they didn't say, or an exercise that never came up", () => {
  assert.equal(holds("swap bench for dips", swap, "swap bench for dips"), false, "no opinion given yet");
  assert.equal(holds("should I do it?", swap, idea, opinion, "should I do it?"), false);
  assert.equal(holds("yes do it", swap, idea, opinion, "what about my shoulders"), false, "invented agreement");
  assert.equal(holds("ok", swap, "how was my week", "You trained four times and slept well.", "ok"), false, "Coach never raised it");
  assert.equal(holds("do it", {...swap, days:[{day:"monday", items:[{exercise:"Barbell bench press", to:"Weighted dip"}, {exercise:"Cable crossover", sets:3, reps:"12"}]}]}, idea, opinion, "do it"), false, "an extra nobody discussed");
  assert.equal(holds("", swap, idea, opinion, "do it"), false);
});
test("days and removals are checked against what was discussed too", () => {
  const move = {tool:"schedule", action:"move_day", fromDay:"friday", toDay:"saturday", scope:"program"};
  assert.equal(holds("works for me", move, "can legs go to the weekend", "Saturday works well: it gives you 48 hours after Thursday.", "works for me"), true);
  assert.equal(holds("works for me", move, "how much protein", "Aim for about 160 g a day.", "works for me"), false);
});
test("the tools take the agreement and still validate the change", () => {
  for (const name of ["plan_edit", "workout_edit", "schedule", "plan_create"]) assert.ok(T.UNIFIED_REALTIME_TOOLS.find(t => t.name === `beyondrep_${name}`).parameters.properties.agreed, name);
  const v = T.validateToolCall("beyondrep_plan_edit", {...swap, agreed:"do it"});
  assert.equal(v.ok, true, v.error);
});
test("they leave the pick to Coach: at most two new exercises save, and only after talking", () => {
  const A = require("../public/coach-actions.js"), talk = [{role:"user", content:"add three presses"}, {role:"assistant", content:"I wouldn't add three flat presses."}, {role:"user", content:"just give me the one you'd pick then"}];
  const add = (...n) => ({operations:n.map(exercise => ({op:"add", exercise}))}), words = "the one you'd pick";
  assert.equal(A.agreementHolds(words, add("Machine chest press"), talk), false);
  assert.equal(A.agreementHolds(words, add("Machine chest press"), talk, {theirPick:true}), true);
  assert.equal(A.agreementHolds(words, add("A press", "B fly", "C dip"), talk, {theirPick:true}), false);
  assert.equal(A.agreementHolds(words, add("Machine chest press"), talk.slice(2), {theirPick:true}), false);
});
test("naming it themselves, filling one day for them, and a week laid out in full all count as agreed", () => {
  const A = require("../public/coach-actions.js"), say = (coach, user) => [{role:"user", content:"hi"}, {role:"assistant", content:coach}, {role:"user", content:user}];
  const swap = to => ({operations:[{op:"replace", from:"Leg extension (machine)", to}]});
  const talk = say("Step-ups are a middle ground. I'd keep the extensions.", "no, lunges. do it every week");
  assert.equal(A.agreementHolds("do it every week", swap("Dumbbell reverse lunge"), talk), true);
  assert.equal(A.agreementHolds("do it every week", swap("Hack squat (machine)"), talk), false);
  const day = n => ({days:[{day:"Saturday", items:n.map(exercise => ({exercise}))}]}), pick = say("Yes, a fourth day could help.", "Saturday, you pick what goes in it");
  assert.equal(A.agreementHolds("you pick what goes in it", day(["Seated cable row", "Hack squat", "Face pull"]), pick, {theirPick:true}), true);
  assert.equal(A.agreementHolds("you pick what goes in it", {days:[...day(["A row", "B squat"]).days, {day:"Monday", items:[{exercise:"C press"}]}]}, pick, {theirPick:true}), false);
});
test("agreement survives plurals, a rewritten day and a new day; an undiscussed exercise still gets its review", () => {
  const A = require("../public/coach-actions.js"), planned = ["Back squat", "Leg extension (machine)", "Cable fly (mid)", "Barbell bench press"];
  const say = (coach, user) => [{role:"user", content:"hi"}, {role:"assistant", content:coach}, {role:"user", content:user}], day = (d, n) => ({days:[{day:d, mode:"replace", items:n.map(exercise => ({exercise}))}]});
  assert.equal(A.agreementHolds("throw one on the last set", day("Tuesday", ["Cable fly (mid)"]), say("Drop sets can work on flyes.", "throw one on the last set then"), {planned}), true);
  const squats = say("I'd keep squats, they are progressing.", "I hear you but I still want them gone");
  assert.equal(A.agreementHolds("still want them gone", day("Friday", ["Leg extension (machine)"]), squats, {planned}), true);
  assert.equal(A.agreementHolds("still want them gone", day("Friday", ["Leg extension (machine)", "Kettlebell swing"]), squats, {planned}), false);
  const fourth = say("A fourth day could help.", "let's do it, Saturday");
  assert.equal(A.agreementHolds("let's do it", day("Saturday", ["Seated cable row", "Face pull", "Hip thrust"]), fourth, {planned, newDay:true}), true);
  assert.equal(A.agreementHolds("let's do it", day("Saturday", ["Seated cable row", "Face pull", "Hip thrust"]), fourth, {planned}), false);
  assert.equal(A.agreementHolds("add two presses", {operations:[{op:"add", exercise:"Machine chest press"}]}, say("Presses are plenty already.", "add two presses"), {planned}), true);
});
