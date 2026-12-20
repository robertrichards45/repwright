"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const A = require("../public/adaptive-nutrition.js");

const TODAY = "2026-12-19";
const day = back => new Date(Date.parse(TODAY + "T12:00:00Z") - back * 864e5).toISOString().slice(0, 10);
function history({days = 21, cal = 2200, startLb = 200, lbPerWeek = -1, weighEvery = 2, skip = []} = {}) {
  const food = {}, body = [];
  for (let b = 1; b <= days; b++) {
    if (!skip.includes(b)) food[day(b)] = [{id:"a" + b, cal:cal * 0.4}, {id:"b" + b, cal:cal * 0.6}];
    if (b % weighEvery === 0) body.push({date:day(b), weight:startLb + (lbPerWeek / 7) * (days - b),measurementMeta:{weight:{method:"scale"}}});
  }
  return {food, body};
}
const estimate=({food,body},dates=Object.keys(food))=>A.estimate(food,body,TODAY,21,dates);

test("expenditure = average intake minus weight change at 3,500 kcal per pound", () => {
  const {food, body} = history({cal:2200, lbPerWeek:-1});
  const e = estimate({food,body});
  assert.equal(e.ok, true);
  assert.equal(e.avgIntake, 2200);
  assert.equal(e.ratePerWeekLb, -1);
  assert.equal(e.tdee, 2700); // losing 1 lb a week = 500 kcal a day below expenditure
  assert.equal(e.coverage, "more complete");
  assert.match(A.describe(e,{weightUnit:"kg"}),/-0\.5 kg\/week/);
  const gain = estimate(history({cal:3000, lbPerWeek:0.5}));
  assert.ok(Math.abs(gain.tdee-2750)<=50);
});

test("today and unconfirmed days are excluded; days with missing energy are not guessed", () => {
  const {food, body} = history({cal:2200, lbPerWeek:0});
  food[TODAY] = [{cal:150}];                      // today in progress
  food[day(3)] = [{cal:400}];                     // a day with only a snack logged
  food[day(4)]=[{cal:1500},{cal:null}];
  const e = estimate({food,body},Object.keys(food).filter(d=>d!==day(3)));
  assert.equal(e.avgIntake, 2200);
  assert.equal(e.loggedDays, 19);
  assert.equal(A.estimate(food,body,TODAY).ok,false);
});

test("not enough data says exactly what is missing", () => {
  const few = estimate(history({days:21, weighEvery:30}));
  assert.equal(few.ok, false); assert.equal(few.reason, "data"); assert.equal(few.needs.weighIns, 5);
  const short = estimate(history({days:7}));
  assert.equal(short.ok, false); assert.equal(short.needs.days, 7); assert.ok(short.needs.spanDays > 0);
  assert.deepEqual(A.estimate({}, [], "bad").reason, "date");
});

test("implausible results are refused rather than shown", () => {
  const {food, body} = history({cal:900, lbPerWeek:3});
  const e = estimate({food,body});
  assert.equal(e.ok, false); assert.equal(e.reason, "fit");
});

test("suggestions follow the primary goal, move at most 200 kcal at a time and withhold unsafe cuts", () => {
  const e = {ok:true,tdee:2700,latestWeightLb:200};
  const opts={age:35,eligible:true,heightIn:70};
  assert.equal(A.suggest(e, {...opts,goals:["fatloss"], current:0}).target,2450);
  assert.equal(A.suggest(e, {...opts,goals:["muscle","fatloss"], current:0}).target,2850);
  assert.equal(A.suggest(e, {...opts,goals:["general"], current:0}).target,2700);
  const stepped=A.suggest(e,{...opts,goals:["general"],current:2000});
  assert.equal(stepped.target,2200);assert.equal(stepped.change,200);assert.equal(stepped.limited,true);
  assert.equal(A.suggest({...e,tdee:1300},{...opts,goals:["fatloss"]}).none,"goal");
  assert.equal(A.suggest({...e,latestWeightLb:105},{...opts,goals:["fatloss"]}).none,"goal");
  assert.equal(A.suggest(e,{...opts,age:19,goals:["fatloss"]}).none,"goal");
  assert.equal(A.suggest(e,{...opts,goals:["general"],current:2690}).none,"onTrack");
  assert.equal(A.suggest(e,{...opts,goals:["general"],current:2200,today:TODAY,lastChangeDate:day(3)}).none,"recentChange");
});

test("no suggestion for people under 18 or without an estimate", () => {
  assert.equal(A.suggest({ok:true, tdee:2500}, {goals:["fatloss"], age:16,eligible:true}).none, "age");
  assert.equal(A.suggest({ok:true,tdee:2500},{goals:["general"],age:35}).none,"age");
  assert.equal(A.suggest({ok:false}, {}).none, "estimate");
});

test("ambiguous or unmatched weight methods do not manufacture a trend",()=>{
  const h=history();
  const original=h.body.length;
  h.body.push({...h.body[0],weight:200});
  assert.equal(estimate(h).weighIns,original-1);
  h.body.push({date:TODAY,weight:195,measurementMeta:{weight:{method:"estimate"}}});
  assert.equal(estimate(h).ok,false);
});

test("Coach questions about burn or adjusting calories are recognised; explicit target numbers are not", () => {
  for (const q of ["What's my TDEE?", "how many calories do I burn", "show my energy estimate", "what are my maintenance calories"])
    assert.deepEqual(A.parseEnergyQuestion(q), {kind:"burn"}, q);
  for (const q of ["Should I change my calories?", "am I eating enough", "what should my calories be", "how many calories should I eat"])
    assert.deepEqual(A.parseEnergyQuestion(q), {kind:"adjust"}, q);
  for (const q of ["set my calories to 2200", "log a banana", "how many calories in a banana", ""])
    assert.equal(A.parseEnergyQuestion(q), null, q);
});
