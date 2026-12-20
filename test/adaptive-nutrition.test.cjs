"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const A = require("../public/adaptive-nutrition.js");

const TODAY = "2026-12-19";
const day = back => new Date(Date.parse(TODAY + "T12:00:00Z") - back * 864e5).toISOString().slice(0, 10);
function history({days = 21, cal = 2200, startLb = 200, lbPerWeek = -1, weighEvery = 2, skip = []} = {}) {
  const food = {}, body = [];
  for (let b = 1; b <= days; b++) {
    if (!skip.includes(b)) food[day(b)] = [{id:"a" + b, cal:cal * 0.4}, {id:"b" + b, cal:cal * 0.6}];
    if (b % weighEvery === 0) body.push({date:day(b), weight:startLb + (lbPerWeek / 7) * (days - b)});
  }
  return {food, body};
}

test("expenditure = average intake minus weight change at 3,500 kcal per pound", () => {
  const {food, body} = history({cal:2200, lbPerWeek:-1});
  const e = A.estimate(food, body, TODAY);
  assert.equal(e.ok, true);
  assert.equal(e.avgIntake, 2200);
  assert.equal(e.ratePerWeekLb, -1);
  assert.equal(e.tdee, 2700); // losing 1 lb a week = 500 kcal a day below expenditure
  assert.equal(e.confidence, "high");
  const gain = A.estimate(...Object.values(history({cal:3000, lbPerWeek:0.5})), TODAY);
  assert.equal(gain.tdee, 2750);
});

test("today is excluded, partly logged days are left out of the average", () => {
  const {food, body} = history({cal:2200, lbPerWeek:0});
  food[TODAY] = [{cal:150}];                      // today in progress
  food[day(3)] = [{cal:400}];                     // a day with only a snack logged
  const e = A.estimate(food, body, TODAY);
  assert.equal(e.avgIntake, 2200);
  assert.equal(e.loggedDays, 20);
});

test("not enough data says exactly what is missing", () => {
  const few = A.estimate(...Object.values(history({days:21, weighEvery:30})), TODAY);
  assert.equal(few.ok, false); assert.equal(few.reason, "data"); assert.equal(few.needs.weighIns, 4);
  const short = A.estimate(...Object.values(history({days:7})), TODAY);
  assert.equal(short.ok, false); assert.equal(short.needs.days, 3); assert.ok(short.needs.spanDays > 0);
  assert.deepEqual(A.estimate({}, [], "bad").reason, "date");
});

test("implausible results are refused rather than shown", () => {
  const {food, body} = history({cal:900, lbPerWeek:3});
  const e = A.estimate(food, body, TODAY);
  assert.equal(e.ok, false); assert.equal(e.reason, "fit");
});

test("suggestions follow the goal, move at most 300 kcal at a time and never go below 1,200", () => {
  const e = {ok:true, tdee:2700};
  assert.deepEqual(A.suggest(e, {goals:["fatloss"], current:0}).target, 2200);
  assert.equal(A.suggest(e, {goals:["muscle"], current:0}).target, 2950);
  assert.equal(A.suggest(e, {goals:["general"], current:0}).target, 2700);
  const stepped = A.suggest(e, {goals:["general"], current:2000});
  assert.equal(stepped.target, 2300); assert.equal(stepped.change, 300); assert.equal(stepped.limited, true);
  assert.equal(A.suggest({ok:true, tdee:1300}, {goals:["fatloss"]}).target, 1200);
  assert.equal(A.suggest(e, {goals:["general"], current:2690}).none, "onTrack");
});

test("no suggestion for people under 18 or without an estimate", () => {
  assert.equal(A.suggest({ok:true, tdee:2500}, {goals:["fatloss"], age:16}).none, "age");
  assert.equal(A.suggest({ok:false}, {}).none, "estimate");
});

test("Coach questions about burn or adjusting calories are recognised; explicit target numbers are not", () => {
  for (const q of ["What's my TDEE?", "how many calories do I burn", "show my energy estimate", "what are my maintenance calories"])
    assert.deepEqual(A.parseEnergyQuestion(q), {kind:"burn"}, q);
  for (const q of ["Should I change my calories?", "am I eating enough", "what should my calories be", "how many calories should I eat"])
    assert.deepEqual(A.parseEnergyQuestion(q), {kind:"adjust"}, q);
  for (const q of ["set my calories to 2200", "log a banana", "how many calories in a banana", ""])
    assert.equal(A.parseEnergyQuestion(q), null, q);
});
