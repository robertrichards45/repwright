// Coach change engine: understanding, scope and proposals from synthetic records. No storage, network or AI.
const assert = require("node:assert/strict");
const test = require("node:test");
const {readFileSync} = require("node:fs");
const C = require("../public/coach-actions.js");

const slug = s => String(s).toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
global.window = globalThis; eval(readFileSync(require.resolve("../public/data.js"), "utf8"));
const LIB = globalThis.RW.EX_RAW.map(([n, m, s, e, p, r]) => ({id:slug(n), n, m, s, e, p, r}));

const NOW = new Date(2026, 11, 8, 12, 0).getTime(), DAY = 864e5;
const bench = (id, start, sets) => ({id, start, end:start + 3600e3, name:"Upper A", source:"repwright",
  exercises:[{exId:"barbell-bench-press", name:"Barbell bench press", kind:"strength", target:{sets:3, reps:"6-8"},
    sets:sets.map(([w, r], i) => ({id:id + i, t:"n", w:String(w), u:"lb", r:String(r), done:true}))},
    {exId:"treadmill-run", name:"Treadmill run", kind:"cardio", sets:[{id:id + "c", t:"n", min:"20", dist:"2.8 mi", done:true}]}]});
const SESSIONS = [bench("y", NOW - DAY - 3 * 3600e3, [[205, 8], [205, 8], [205, 7]]), bench("old", NOW - 5 * DAY, [[200, 8], [200, 8], [200, 8]])];

test("one lift logged on the wrong day moves its workout only when that lift is alone in it", () => {
  const parse = C.parseHistoryCorrection, plan = (sessions, q) => C.planHistoryCorrection(sessions, parse(q), LIB, NOW);
  for (const [q, moveTo] of [["move bench from yesterday to today", {daysAgo:0}], ["move yesterday's bench to monday", {weekday:1}],
    ["bench yesterday was actually on sunday", {weekday:0}], ["i logged bench yesterday but it was today", {daysAgo:0}],
    ["bench was on sunday, not yesterday", {weekday:0}], ["bench yesterday should have been 3 days ago", {daysAgo:3}]])
    assert.deepEqual(parse(q), {daysAgo:1, exercise:"bench", moveTo, moveLift:true}, q);
  // A whole workout, a feeling or another lift's name isn't a lift moving days.
  assert.equal(parse("move my workout to monday"), null);
  assert.deepEqual(parse("yesterday's workout was actually on sunday"), {daysAgo:1, moveTo:{weekday:0}});
  for (const q of ["move bench to monday", "bench should be on monday", "bench yesterday was heavy", "squats yesterday were deep"]) assert.equal(parse(q), null, q);
  assert.ok(parse("bench yesterday was actually incline bench").replaceWith);
  // With the treadmill run in the same workout, Coach says it can only move the whole workout and changes nothing.
  const shared = plan(SESSIONS, "move bench from yesterday to today");
  assert.match(shared.invalid, /Barbell bench press shares that workout with 1 other exercise, and I can only move a whole workout\..*Nothing changed\./);
  assert.equal(shared.historyCorrectionNoWrite, true);
  // Alone in its workout, the lift moves with it.
  const alone = JSON.parse(JSON.stringify(SESSIONS)); for (const x of alone) x.exercises = x.exercises.slice(0, 1);
  const p = plan(alone, "bench yesterday was actually on sunday").proposal;
  assert.deepEqual([p.op, p.delta, p.sessionId], ["history_move", -DAY, "y"]);
  assert.match(p.confirm, /^I found Barbell bench press, the only exercise in yesterday’s Upper A, on .*\. I’ll move that workout to .* at the same time of day/);
  assert.match(plan(alone, "move squats from yesterday to today").invalid, /I couldn’t find .* in that workout\. Nothing changed\./);
});

test("explicit dated History correction parses just one numbered side and exact actual values", () => {
  const q = "Correct recorded set 2 right of Barbell bench press on 2026-12-08 to 9 reps at 45 pounds";
  assert.deepEqual(C.parseExactSidedHistoryCorrection(q),
    {day:"2026-12-08", exercise:"Barbell bench press", ordinal:2, side:"R", weight:45, reps:9, unit:"lb", basis:null});
  assert.deepEqual(C.parseExactSidedHistoryCorrection("  CORRECT recorded set 48 left of Single-arm row (Bench) on 2000-02-29 to 200 reps at 12.25 kilos EACH  "),
    {day:"2000-02-29", exercise:"Single-arm row (Bench)", ordinal:48, side:"L", weight:12.25, reps:200, unit:"kg", basis:"each"});
  assert.equal(C.parseExactSidedHistoryCorrection(q+" total").basis,"total");
  assert.equal(C.parseExactSidedHistoryCorrection(q.replace("45 pounds","2000 lb")).weight,2000);
  for (const phrase of [
    q+"?", q+" and record the other side", q+"\n", q.replace("right","left or right"), q.replace("right",""),
    q.replace("set 2","set 49"), q.replace("set 2","set 0"), q.replace("9 reps","201 reps"), q.replace("9 reps","0 reps"),
    q.replace("45 pounds","0 lb"), q.replace("45 pounds","2000.01 lb"), q.replace("45 pounds","45"), q+" each total",
    q.replace("2026-12-08","yesterday"), q.replace("2026-12-08","2026-2-08"), q.replace("2026-12-08","2026-02-29"),
    q.replace("2026-12-08","1900-02-29"), q.replace("2026-12-08","0000-01-01"), q.replace("2026-12-08","2026-04-31"),
    q.replace("2026-12-08","2026-13-01"), q.replace("2026-12-08","2026-12-00"), q.replace("Barbell bench press","a".repeat(81)),
  ]) {
    assert.equal(C.parseExactSidedHistoryCorrection(phrase),null,phrase);
    assert.equal(C.isExactSidedHistoryLead(phrase),true,phrase);
  }
  assert.equal(C.isExactSidedHistoryLead("Correct yesterday's bench press"),false);
  assert.equal(C.parseExactSidedHistoryCorrection("Could you "+q.toLowerCase()),null);
});


const program = () => ({id:"p", name:"Strength 5-day", weeksTotal:8, blocks:[
  {name:"Build", weeks:[1, 2, 3, 4], days:[
    {dow:1, name:"Lower A", items:[{exId:"back-squat", ex:"Back squat", kind:"main", sets:3, reps:"5", rest:180, load:"275 lb"},
      {exId:"leg-press-standard-stance", ex:"Leg press — standard stance", kind:"acc", sets:3, reps:"6", rest:120, load:"350 lb"},
      {exId:"lying-leg-curl", ex:"Lying leg curl", kind:"acc", sets:4, reps:"10", rest:90}]},
    {dow:2, name:"Upper A", items:[{exId:"barbell-bench-press", ex:"Barbell bench press", kind:"main", sets:4, reps:"6", rest:180},
      {exId:"barbell-bent-over-row", ex:"Barbell bent-over row", kind:"acc", sets:4, reps:"8", rest:120},
      {exId:"dumbbell-lateral-raise", ex:"Dumbbell lateral raise", kind:"acc", sets:4, reps:"12", rest:60}]},
    {dow:3, name:"Conditioning", items:[{exId:"treadmill-run", ex:"Treadmill run", kind:"cardio", sets:1, reps:"30 min", rest:0}]},
    {dow:4, name:"Lower B", items:[{exId:"back-squat", ex:"Back squat", kind:"main", sets:4, reps:"3", rest:180}]},
    {dow:5, name:"Upper B", items:[{exId:"standing-overhead-press-barbell", ex:"Overhead press", kind:"main", sets:4, reps:"5", rest:180}]}]},
  {name:"Peak", weeks:[5, 6, 7, 8], days:[{dow:1, name:"Lower A", items:[{exId:"back-squat", ex:"Back squat", kind:"main", sets:5, reps:"3", rest:180}]}]}]});

test("understands everyday requests to change the plan, including casual spelling", () => {
  for (const q of ["Can you make changes to my exercise plan?", "Can u make changes to my exercise plan?", "can u change my exercise plan",
    "Can you edit my workout?", "I don't like this exercise.", "Change tomorrow's workout.", "Make my workouts shorter.",
    "I want to start training for strength instead.", "I think my current program is too easy.", "Review my notes and make adjustments.",
    "I'm training for a Marine Corps PFT", "pls swap squats for leg press in my wrkout"])
    assert.equal(C.intent(q)?.type, "modify", q);
  for (const q of ["What is a good bench press?", "How many sets should I do?", "Why do my legs hurt?", "hi coach",
    "What's today's workout, and should I change it if my knee hurts?", "Should I change my program?", "Is it ok to swap squats for leg press?"])
    assert.equal(C.intent(q), null, q);
});

test("works out the scope, and asks only when it can't tell", () => {
  assert.equal(C.intent("Can you make changes to my exercise plan?").scope, "program");
  assert.equal(C.intent("Can you edit my workout?").scope, null);
  assert.equal(C.scopeOf("change tomorrow's workout"), "tomorrow");
  assert.equal(C.scopeOf("yesterday I did 225 not 205"), "history");
  assert.equal(C.scopeOf("someone is using the bench press"), "current");
  assert.equal(C.scopeOf("only for next week"), "week");
  assert.equal(C.scopeOf("for the rest of this phase"), "phase");
  assert.equal(C.scopeOf("replace barbell squats with leg press in my program"), "program");
  assert.equal(C.scopeOf("replace barbell squats with leg press"), null);
  assert.match(C.scopeQuestion("replace").question, /today’s workout only, tomorrow, one week, or all future workouts/);
});

test("matches everyday exercise names, preferring what the person already does", () => {
  assert.equal(C.matchExercise("barbell squats", LIB).id, "back-squat");
  assert.equal(C.matchExercise("leg press", LIB).id, "leg-press-standard-stance");
  assert.equal(C.matchExercise("bench press", LIB).id, "barbell-bench-press");
  assert.equal(C.matchExercise("bench", LIB, ["dumbbell-bench-press"]).id, "dumbbell-bench-press");
  assert.equal(C.matchExercise("RDLs", LIB).id, "romanian-deadlift-barbell");
  assert.equal(C.matchExercise("hack squat", LIB, ["back-squat"]).id, "hack-squat-machine", "a different variant is not swallowed by the one in the plan");
  assert.equal(C.matchExercise("qwerty flux", LIB), null);
});

test("gym shorthand: 2 plates is 225 lb, the 30s are 30 lb dumbbells, leg press plates aren't converted", () => {
  assert.deepEqual(C.parseHistoryCorrection("bench yesterday was 2 plates"), { daysAgo: 1, exercise: "bench", weight: 225, unit: "lb", plates: 2 });
  assert.equal(C.parseHistoryCorrection("squat yesterday was 3 plates for 5").weight, 315);
  assert.equal(C.parseHistoryCorrection("squat yesterday was 3 plates for 5").reps, 5);
  assert.equal(C.parseHistoryCorrection("squat yesterday was a plate a side").weight, 135);
  assert.equal(C.parseHistoryCorrection("yesterday's curls were 25s").weight, 25);
  assert.equal(C.parseHistoryCorrection("I used the 30s for curls yesterday").weight, 30);
  assert.equal(C.parseHistoryCorrection("leg press yesterday was 4 plates"), null);
});

test("plates in a kilogram gym are 20 kg plates on a 20 kg bar, and a weight with its unit isn't read as the lift", () => {
  const kg = JSON.parse(JSON.stringify(SESSIONS[0]));
  for (const set of kg.exercises[0].sets) { set.w = "90"; set.u = "kg"; }
  const fix = C.planHistoryCorrection([kg], C.parseHistoryCorrection("bench yesterday set 2 was 2 plates"), LIB, NOW);
  assert.equal(fix.proposal.weight, 100);
  assert.equal(fix.proposal.unit, "kg");
  const add = C.planHistoryCorrection([kg], C.parseHistoryCorrection("add a set of 3 plates for 5 to bench yesterday"), LIB, NOW);
  assert.match(add.proposal.confirm, /140 kg × 5/);
  assert.equal(C.parseHistoryCorrection("add a set of 225 lb for 5 to squat yesterday").exercise, "squat");
  assert.equal(C.parseHistoryCorrection("add a set of 100 kg for 5 to squat yesterday").exercise, "squat");
});

test("everyday wording for a set's reps: actually, only, I got, should be", () => {
  const parse = C.parseHistoryCorrection;
  assert.deepEqual(parse("My last set of bench yesterday was actually 7 reps"), {daysAgo:1, set:-1, exercise:"bench", reps:7});
  assert.deepEqual(parse("yesterday's bench set 3 was only 6 reps"), {daysAgo:1, set:3, exercise:"bench", reps:6});
  assert.deepEqual(parse("I only got 6 on my last set of bench yesterday"), {daysAgo:1, set:-1, exercise:"bench", reps:6});
  assert.deepEqual(parse("bench yesterday set 3 should be 7 reps"), {daysAgo:1, set:3, exercise:"bench", reps:7});
  assert.deepEqual(parse("bench yesterday was actually 215 not 205"), {daysAgo:1, exercise:"bench", weight:215, unit:null, was:205});
  // "3 plates not 2": the old weight is plates too.
  assert.equal(parse("yesterday's squats were 3 plates not 2").was, 225);
  const plan = C.planHistoryCorrection(SESSIONS, parse("I only got 6 on my last set of bench yesterday"), LIB, NOW).proposal;
  assert.match(plan.confirm, /set 3/);
  assert.match(plan.confirm, /6 reps at 205 pounds/);
});

test("a run of sets changes only those sets: the last two, sets 2 and 3, the first and second", () => {
  const parse = C.parseHistoryCorrection;
  assert.deepEqual(parse("the last two sets of bench yesterday were 6 reps"), {daysAgo:1, exercise:"bench", reps:6, pick:{last:2}});
  assert.deepEqual(parse("sets 2 and 3 of bench yesterday were 195"), {daysAgo:1, exercise:"bench", weight:195, unit:null, pick:{from:2, to:3}});
  assert.deepEqual(parse("my last 2 bench sets yesterday were 195 lb"), {daysAgo:1, exercise:"bench", weight:195, unit:"lb", pick:{last:2}});
  // Before, "first and second set" changed set 2 only.
  assert.deepEqual(parse("first and second set of bench yesterday were 6 reps").pick, {from:1, to:2});
  // A small bare number could be reps or weight, so it isn't guessed.
  assert.equal(parse("the last two sets of bench yesterday were 6"), null);
  const plan = words => C.planHistoryCorrection(SESSIONS, parse(words), LIB, NOW);
  const two = plan("the last two sets of bench yesterday were 6 reps").proposal;
  assert.equal(two.op, "history_strength_sets");
  assert.deepEqual(two.setIndexes, [1, 2]);
  assert.match(two.confirm, /I’ll change sets 2 and 3 to 6 reps and keep the weights/);
  assert.deepEqual(two.rows.map(r => r.label), ["Set 2", "Set 3"]);
  assert.match(plan("last 4 sets of bench yesterday were 6 reps").question, /3 logged sets/);
});

test("a plain lift name lands on the plain lift, not the machine one or an odd variant", () => {
  assert.equal(C.matchExercise("lateral raises", LIB).id, "dumbbell-lateral-raise");
  assert.equal(C.matchExercise("curls", LIB).id, "dumbbell-curl");
  assert.equal(C.matchExercise("chest fly", LIB).id, "dumbbell-fly");
  assert.equal(C.matchExercise("flyes", LIB).id, "dumbbell-fly");
  assert.equal(C.matchExercise("lunges", LIB).id, "dumbbell-walking-lunge");
  assert.equal(C.matchExercise("leg curl", LIB).id, "lying-leg-curl-machine");
  assert.equal(C.matchExercise("machine curl", LIB).id, "machine-curl", "saying machine still picks the machine");
  assert.equal(C.matchExercise("machine lateral raise", LIB).id, "machine-lateral-raise");
  assert.equal(C.matchExercise("curls", LIB, ["barbell-curl"]).id, "barbell-curl", "the lift already in the plan still wins");
  assert.equal(C.matchExercise("cable fly", LIB).id, "cable-fly-mid");
});

test("History refuses unidentified or ambiguous Coach corrections without guessing a row", () => {
  const session=bench("side",NOW-DAY,[[20,8],[25,8],[30,8],[35,8]]);
  const e=session.exercises[0];
  e.sides=true;
  e.sets.forEach((row,i)=>Object.assign(row,{side:i%2?"R":"L",recordedPosition:{position:i+1,working:1+Math.floor(i/2),shared:1+Math.floor(i/2),csv:i+1}}));
  const requests=[
    "Yesterday on my first bench press set, I did 45 pounds for 8 reps.",
    "Yesterday on my first bench press set, on the right side I did 45 pounds for 8 reps.",
    "Yesterday on my second bench press set, I did 45 pounds for 8 reps."
  ];
  for(const words of requests){
    const plan=C.planHistoryCorrection([session],C.parseHistoryCorrection(words),LIB,NOW);
    assert.equal(plan.proposal,undefined,words);
    assert.equal(plan.historyCorrectionNoWrite,true,words);
  }
  const sparse=structuredClone(session);
  delete sparse.exercises[0].sides;
  sparse.exercises[0].sets=sparse.exercises[0].sets.slice(1,2);
  assert.equal(C.planHistoryCorrection([sparse],C.parseHistoryCorrection(requests[0]),LIB,NOW).historyCorrectionNoWrite,true);
  assert.equal(C.planHistoryCorrection(SESSIONS,C.parseHistoryCorrection(requests[1]),LIB,NOW).historyCorrectionNoWrite,true,
    "an unmatched side cannot fall back to a bilateral row either");
  const whole=C.planHistoryCorrection([session],C.parseHistoryCorrection("Add a note to yesterday's bench press: I felt it on the right side"),LIB,NOW);
  assert.equal(whole.proposal?.op,"history_feedback");
  assert.equal(whole.proposal?.setIndex,null);
  const unknown=C.parseHistoryCorrection("Yesterday on my first sparklestone set, I did 55 pounds for 8 reps.");
  assert.equal(unknown.exercise,"sparklestone");
  const refusal=C.planHistoryCorrection(SESSIONS,unknown,LIB,NOW);
  assert.equal(refusal.proposal,undefined);
  assert.equal(refusal.historyCorrectionNoWrite,true);
  assert.match(refusal.invalid,/couldn’t match the exercise/);
});

test("corrects yesterday's second bench set: finds it, states the old and new values, never guesses", () => {
  const request = C.parseHistoryCorrection("Coach, yesterday on my second bench press set, I did 225 pounds for eight reps, not 205.");
  assert.deepEqual({d:request.daysAgo, set:request.set, w:request.weight, r:request.reps, u:request.unit, was:request.was},
    {d:1, set:2, w:225, r:8, u:"lb", was:205});
  const {proposal} = C.planHistoryCorrection(SESSIONS, request, LIB, NOW);
  assert.equal(proposal.op, "history_strength");
  assert.equal(proposal.sessionId, "y");
  assert.equal(proposal.setIndex, 1);
  assert.deepEqual(proposal.rows, [{label:"Set 2", before:"205 lb × 8", after:"225 lb × 8"}]);
  assert.equal(proposal.confirm, "I found yesterday’s Barbell bench press. You recorded 8 reps at 205 pounds for set 2. I’ll correct that to 8 reps at 225 pounds. Is that right?");
  assert.match(proposal.reason, /Future plan targets don’t change/);
  // Ambiguity: which set?
  assert.match(C.planHistoryCorrection(SESSIONS, C.parseHistoryCorrection("yesterday on bench I did 225 for 8"), LIB, NOW).question, /Which set/);
  // Nothing that day.
  assert.match(C.planHistoryCorrection(SESSIONS, C.parseHistoryCorrection("3 days ago on my first bench press set I did 225 for 8"), LIB, NOW).question, /couldn’t find a completed workout/);
  // Unsafe or meaningless values are rejected, not saved.
  assert.match(C.planHistoryCorrection(SESSIONS, C.parseHistoryCorrection("yesterday on my second bench press set i did 2500 lb for 8 reps"), LIB, NOW).invalid, /up to 2000/);
  assert.match(C.planHistoryCorrection(SESSIONS, C.parseHistoryCorrection("yesterday on my second bench press set i did 205 lb for 8 reps"), LIB, NOW).invalid, /already shows/);
});

test("history corrections read everyday wordings and a weight for every set", () => {
  const parse = C.parseHistoryCorrection;
  assert.deepEqual(parse("I actually did 8 reps on my last set of bench yesterday"), {daysAgo:1, set:-1, exercise:"bench", reps:8});
  assert.deepEqual(parse("set 2 of bench yesterday was 5 reps"), {daysAgo:1, set:2, exercise:"bench", reps:5});
  assert.deepEqual(parse("change yesterday's bench set 3 to 6 reps"), {daysAgo:1, set:3, exercise:"bench", reps:6});
  assert.deepEqual(parse("yesterday's bench was 215 not 205"), {daysAgo:1, exercise:"bench", weight:215, unit:null, was:205});
  assert.deepEqual(parse("change my bench from yesterday to 215"), {daysAgo:1, exercise:"bench", weight:215, unit:null});
  assert.equal(parse("I did 210 on bench yesterday").weight, 210);
  assert.equal(parse("yesterday my treadmill run was 3.1 miles not 2.8").distance, 3.1, "cardio corrections are unchanged");
  const all = C.planHistoryCorrection(SESSIONS, parse("yesterday's bench was 215 not 205"), LIB, NOW).proposal;
  assert.equal(all.op, "history_strength_sets");
  assert.deepEqual(all.setIndexes, [0, 1, 2]);
  assert.deepEqual(all.rows.map(r => r.after), ["215 lb × 8", "215 lb × 8", "215 lb × 7"], "reps stay as logged");
  assert.match(all.confirm, /All 3 sets were logged at 205 pounds/);
  assert.ok(C.planHistoryCorrection(SESSIONS, parse("yesterday's bench was 215 not 200"), LIB, NOW).question, "a weight that doesn't match asks which set");
  assert.equal(C.planHistoryCorrection(SESSIONS, parse("yesterday's bench set 2 was 215 not 205"), LIB, NOW).proposal.op, "history_strength");
  const mixed = JSON.parse(JSON.stringify(SESSIONS)); mixed[0].exercises[0].sets[2].w = "195";
  assert.ok(C.planHistoryCorrection(mixed, parse("change yesterday's bench to 215"), LIB, NOW).question, "different weights per set ask which set");
  assert.match(C.planHistoryCorrection(SESSIONS, parse("change yesterday's bench to 205"), LIB, NOW).invalid, /already shows 205/);
});

test("history corrections can remove one logged set but never a lift's only set", () => {
  const parse = C.parseHistoryCorrection;
  assert.deepEqual(parse("delete the last set of bench from yesterday"), {daysAgo:1, set:-1, exercise:"bench", remove:true});
  assert.equal(parse("I didn't do the third set of bench yesterday").remove, true);
  assert.equal(parse("remove bench from yesterday").remove, undefined, "a whole exercise is not a set");
  const plan = C.planHistoryCorrection(SESSIONS, parse("remove set 2 of bench from yesterday"), LIB, NOW).proposal;
  assert.deepEqual([plan.op, plan.setIndex, plan.rows[0].before], ["history_remove_set", 1, "205 lb × 8"]);
  assert.match(plan.confirm, /your other 2 sets stay/);
  const one = JSON.parse(JSON.stringify(SESSIONS)); one[0].exercises[0].sets.splice(1);
  assert.match(C.planHistoryCorrection(one, parse("delete the last set of bench from yesterday"), LIB, NOW).invalid, /only logged set/);
  assert.ok(C.planHistoryCorrection(SESSIONS, parse("remove set 5 of bench from yesterday"), LIB, NOW).question);
});

test("changes a past workout's recorded time only", () => {
  const parse = C.parseHistoryCorrection;
  assert.equal(parse("yesterday's workout took 45 minutes").durationMin, 45);
  assert.equal(parse("my last session was an hour and 10 minutes, not 2 hours").durationMin, 70);
  assert.equal(parse("change yesterday's workout to an hour and a half").durationMin, 90);
  assert.equal(parse("yesterday's bench was 215 not 205").durationMin, undefined);
  const timed = JSON.parse(JSON.stringify(SESSIONS)); timed[0].end = timed[0].start + 3600e3;
  const plan = C.planHistoryCorrection(timed, parse("yesterday's workout took 45 minutes"), LIB, NOW).proposal;
  assert.deepEqual([plan.op, plan.minutes, plan.rows[0].before, plan.rows[0].after], ["history_duration", 45, "1 hr", "45 min"]);
  assert.match(C.planHistoryCorrection(timed, parse("yesterday's workout took an hour"), LIB, NOW).invalid, /already shows 1 hr/);
  timed[0].source = "apple-health";
  assert.match(C.planHistoryCorrection(timed, parse("yesterday's workout took 45 minutes"), LIB, NOW).invalid, /another app/);
});

test("moves a past workout to another day, asking first", () => {
  const parse = C.parseHistoryCorrection;
  assert.deepEqual(parse("yesterday's workout was actually on sunday"), {daysAgo:1, moveTo:{weekday:0}});
  assert.deepEqual(parse("move my last workout to yesterday"), {last:true, moveTo:{daysAgo:1}});
  assert.deepEqual(parse("change the date of yesterday's workout to monday"), {daysAgo:1, moveTo:{weekday:1}});
  assert.deepEqual(parse("that workout was 3 days ago, not yesterday"), {daysAgo:1, moveTo:{daysAgo:3}});
  assert.equal(parse("move my workout to monday"), null);
  assert.deepEqual(parse("move monday's workout to yesterday"), {weekday:1, moveTo:{daysAgo:1}});
  assert.deepEqual(parse("move my workout from monday to yesterday"), {weekday:1, moveTo:{daysAgo:1}});
  const dated = C.shiftSessionTime({start:0, dateOnly:true, recordedDate:"2026-12-31", exercises:[]}, 2 * DAY + 3600e3);
  assert.equal(dated.recordedDate, "2027-01-02");
  const plan = C.planHistoryCorrection(SESSIONS, parse("yesterday's workout was actually on sunday"), LIB, NOW).proposal;
  assert.deepEqual([plan.op, plan.delta], ["history_move", -DAY]);
  assert.match(plan.confirm, /I’ll move it to .* at the same time of day/);
  assert.equal(C.planHistoryCorrection(SESSIONS, parse("move yesterday's workout to today"), LIB, NOW).proposal.delta, DAY);
  assert.match(C.planHistoryCorrection(SESSIONS, parse("move yesterday's workout to today"), LIB, NOW - 3 * 3600e3 + 1800e3).invalid, /future/);
  assert.match(C.planHistoryCorrection(SESSIONS, parse("yesterday's workout was really yesterday"), LIB, NOW).invalid, /already on/);
  const other = JSON.parse(JSON.stringify(SESSIONS)); other[0].source = "apple-health";
  assert.match(C.planHistoryCorrection(other, parse("move yesterday's workout to today"), LIB, NOW).invalid, /another app/);
  const s = {...SESSIONS[0], exercises:[{...SESSIONS[0].exercises[0], sets:[{at:SESSIONS[0].start + 60e3, w:"0", note:{at:5}}]}]};
  const shifted = C.shiftSessionTime(s, DAY);
  assert.deepEqual([shifted.start, shifted.end, shifted.exercises[0].sets[0].at, shifted.exercises[0].sets[0].note.at],
    [s.start + DAY, s.end + DAY, s.start + 60e3 + DAY, 5]);
  assert.equal(s.exercises[0].sets[0].at, SESSIONS[0].start + 60e3);
});

test("changes the exercise logged in a past workout, asking first", () => {
  const parse = C.parseHistoryCorrection;
  for (const q of ["yesterday I did incline bench press, not bench press", "change yesterday's bench to incline bench press",
    "the bench I logged yesterday was incline bench press", "replace bench with incline bench press in yesterday's workout"])
    assert.deepEqual([parse(q).replaceWith, parse(q).daysAgo], ["incline bench press", 1], q);
  assert.equal(parse("change yesterday's bench to 215").replaceWith, undefined);
  assert.equal(parse("change yesterday's bench set 2 to 7 reps").replaceWith, undefined);
  const plan = C.planHistoryCorrection(SESSIONS, parse("change yesterday's bench to incline bench press"), LIB, NOW).proposal;
  assert.deepEqual([plan.op, plan.fromId, plan.toId, plan.exerciseIndex], ["history_replace_exercise", "barbell-bench-press", "incline-barbell-bench-press", 0]);
  assert.match(plan.confirm, /3 logged sets\. I’ll change it to Incline Barbell Bench Press and keep the weights and reps as logged/i);
  assert.match(C.planHistoryCorrection(SESSIONS, parse("change yesterday's bench to barbell bench press"), LIB, NOW).invalid, /already shows/);
  assert.match(C.planHistoryCorrection(SESSIONS, parse("change yesterday's squats to leg press"), LIB, NOW).invalid, /couldn’t find/);
  assert.match(C.planHistoryCorrection(SESSIONS, parse("change yesterday's bench to treadmill run"), LIB, NOW).invalid, /Open that workout in History/);
  const sided = JSON.parse(JSON.stringify(SESSIONS)); sided[0].exercises[0].sides = true;
  assert.match(C.planHistoryCorrection(sided, parse("change yesterday's bench to incline bench press"), LIB, NOW).invalid, /side-by-side/);
});

test("won't shorten a past workout's time to before its last logged set", () => {
  const timed = JSON.parse(JSON.stringify(SESSIONS)); timed[0].exercises[0].sets[2].at = timed[0].start + 50 * 60e3;
  assert.match(C.planHistoryCorrection(timed, C.parseHistoryCorrection("yesterday's workout took 45 minutes"), LIB, NOW).invalid,
    /last set was logged 50 min in/);
  assert.equal(C.planHistoryCorrection(timed, C.parseHistoryCorrection("yesterday's workout took 55 minutes"), LIB, NOW).proposal.minutes, 55);
});

test("removes a whole logged strength exercise from a past workout, asking first", () => {
  const parse = C.parseHistoryCorrection;
  for (const q of ["remove bench from yesterday's workout", "delete yesterday's bench", "I didn't do bench yesterday"])
    assert.deepEqual([parse(q).removeExercise, parse(q).exercise], [true, "bench"], q);
  assert.equal(parse("remove it from yesterday"), null);
  const plan = C.planHistoryCorrection(SESSIONS, parse("remove bench from yesterday's workout"), LIB, NOW).proposal;
  assert.equal(plan.op, "history_remove_exercise");
  assert.equal(plan.exerciseId, "barbell-bench-press");
  assert.match(plan.confirm, /3 logged sets.*the other exercise stays/);
  assert.match(C.planHistoryCorrection(SESSIONS, parse("remove the treadmill run from yesterday's workout"), LIB, NOW).invalid, /Open that workout in History/);
  const alone = JSON.parse(JSON.stringify(SESSIONS)); alone[0].exercises.splice(1);
  assert.match(C.planHistoryCorrection(alone, parse("remove bench from yesterday's workout"), LIB, NOW).invalid, /only exercise/);
  const hurt = JSON.parse(JSON.stringify(SESSIONS)); hurt[0].exercises[0].feedback = {effort:"pain"};
  assert.match(C.planHistoryCorrection(hurt, parse("remove bench from yesterday's workout"), LIB, NOW).invalid, /pain feedback/);
});

test("corrects cardio readings and saves feedback against the right exercise", () => {
  const run = C.planHistoryCorrection(SESSIONS, C.parseHistoryCorrection("yesterday my treadmill run was 3.1 miles not 2.8"), LIB, NOW).proposal;
  assert.equal(run.op, "history_cardio");
  assert.deepEqual(run.changes.distance, {value:3.1, unit:"mi"});
  assert.deepEqual(run.rows[0], {label:"Distance", before:"2.8 mi", after:"3.1 mi"});
  const hr = C.planHistoryCorrection(SESSIONS, C.parseHistoryCorrection("yesterday my treadmill run average heart rate was 152"), LIB, NOW).proposal;
  assert.equal(hr.changes.heartRate, 152);
  assert.match(C.planHistoryCorrection(SESSIONS, C.parseHistoryCorrection("yesterday my treadmill run heart rate was 400"), LIB, NOW).invalid, /30 and 240/);
  for (const said of ["my run yesterday was 25 minutes", "the treadmill yesterday should be 25 minutes", "change my treadmill run yesterday to 25 minutes, not 20"]) {
    const time = C.planHistoryCorrection(SESSIONS, C.parseHistoryCorrection(said), LIB, NOW).proposal;
    assert.equal(time.op, "history_cardio", said);
    assert.deepEqual(time.changes, {minutes:25}, said);
    assert.deepEqual(time.rows, [{label:"Time", before:"20 min", after:"25 min"}], said);
  }
  assert.match(C.planHistoryCorrection(SESSIONS, C.parseHistoryCorrection("my treadmill run yesterday was 25 minutes not 30"), LIB, NOW).question, /shows 20 min, not 30/);
  assert.match(C.planHistoryCorrection(SESSIONS, C.parseHistoryCorrection("my bench yesterday was 25 minutes"), LIB, NOW).invalid, /no time to change/);
  assert.equal(C.parseHistoryCorrection("my bench rest yesterday was 2 minutes"), null, "rest time isn't a cardio time");
  for (const said of ["I ran 25 minutes yesterday", "I ran for 25 minutes yesterday, not 20", "my run yesterday took 25 minutes", "the treadmill run lasted 25 minutes yesterday"]) {
    const time = C.planHistoryCorrection(SESSIONS, C.parseHistoryCorrection(said), LIB, NOW).proposal;
    assert.deepEqual(time.changes, {minutes:25}, said);
  }
  assert.deepEqual(C.planHistoryCorrection(SESSIONS, C.parseHistoryCorrection("yesterday's treadmill run took an hour and 5 minutes"), LIB, NOW).proposal.rows,
    [{label:"Time", before:"20 min", after:"1 hr 5 min"}]);
  assert.equal(C.parseHistoryCorrection("yesterday's workout took 45 minutes").exercise, undefined, "the whole workout's time stays its own request");
  for (const [said, distance, unit] of [["my run yesterday was 5k in 25 minutes", 5, "km"], ["I ran 3 miles in 25 minutes yesterday", 3, "mi"], ["yesterday's run was 3 miles in 25 minutes", 3, "mi"]]) {
    const both = C.planHistoryCorrection(SESSIONS, C.parseHistoryCorrection(said), LIB, NOW).proposal;
    assert.deepEqual(both.changes, {distance:{value:distance, unit}, minutes:25}, said);
  }
  assert.deepEqual(C.planHistoryCorrection(SESSIONS, C.parseHistoryCorrection("the run yesterday was 5k"), LIB, NOW).proposal.changes, {distance:{value:5, unit:"km"}});
  // A stopwatch time: mm:ss, or h:mm:ss.
  for (const [said, minutes, after] of [["the run yesterday was 25:30", 25.5, "25.5 min"], ["my run yesterday took 25:30", 25.5, "25.5 min"],
    ["the run yesterday was 25.5 minutes", 25.5, "25.5 min"], ["the treadmill run yesterday was 1:05:00", 65, "1 hr 5 min"]]) {
    const time = C.planHistoryCorrection(SESSIONS, C.parseHistoryCorrection(said), LIB, NOW).proposal;
    assert.deepEqual(time.changes, {minutes}, said);
    assert.deepEqual(time.rows, [{label:"Time", before:"20 min", after}], said);
  }
  assert.deepEqual(C.planHistoryCorrection(SESSIONS, C.parseHistoryCorrection("I ran 3 miles in 24:00 yesterday"), LIB, NOW).proposal.changes, {distance:{value:3, unit:"mi"}, minutes:24});
  assert.match(C.planHistoryCorrection(SESSIONS, C.parseHistoryCorrection("the run yesterday was 25:15"), LIB, NOW).invalid, /whole or half minutes/);
  assert.equal(C.parseHistoryCorrection("move my run yesterday to 6:30"), null, "a clock time to move to isn't a run's time");
  assert.equal(C.parseHistoryCorrection("i walked 10k steps yesterday"), null, "steps aren't a distance");
  for (const said of ["bench yesterday: the last set was 6 reps", "for bench yesterday, set 3 was 6 reps"]) {
    const fix = C.planHistoryCorrection(SESSIONS, C.parseHistoryCorrection(said), LIB, NOW).proposal;
    assert.equal(fix.exerciseId, "barbell-bench-press", said);
    assert.equal(fix.setIndex, 2, said);
  }
  assert.equal(C.parseHistoryCorrection("add a note to bench yesterday: grip slipped").feedback, "grip slipped", "a note keeps its colon");
  for (const said of ["my heart rate on the run yesterday was 150", "my average heart rate on yesterday's run was 150"])
    assert.equal(C.planHistoryCorrection(SESSIONS, C.parseHistoryCorrection(said), LIB, NOW).proposal.changes.heartRate, 150, said);
  assert.equal(C.parseHistoryCorrection("yesterday's workout took 45 minutes").durationMin, 45, "the whole workout's time is unchanged");
  const note = C.planHistoryCorrection(SESSIONS, C.parseHistoryCorrection("add a note to yesterday's bench press: my grip gave out before my chest"), LIB, NOW).proposal;
  assert.equal(note.op, "history_feedback");
  assert.equal(note.exerciseId, "barbell-bench-press");
  assert.equal(note.value, "my grip gave out before my chest");
});

test("replaces an exercise for exactly the requested scope without copying the old weight", () => {
  const p = program();
  const all = C.planReplace(p, {fromId:"back-squat", toId:"hack-squat-machine", scope:"program", currentWeek:2}, LIB);
  assert.equal(all.count, 3, "Lower A + Lower B in weeks 2–4 and Lower A in weeks 5–8");
  assert.deepEqual(all.next.blocks.map(b => b.weeks.join(",")), ["1", "2,3,4", "5,6,7,8"]);
  assert.equal(all.next.blocks[0].days[0].items[0].exId, "back-squat", "week 1 (already past) keeps its template");
  const moved = all.next.blocks[1].days[0].items[0];
  assert.deepEqual([moved.exId, moved.sets, moved.reps, moved.load], ["hack-squat-machine", 3, "5", ""], "sets/reps kept, 275 lb not carried over");
  assert.match(moved.note, /starting weight/);
  assert.equal(all.next.blocks[2].days[0].items[0].exId, "hack-squat-machine");
  // A day that already has the new exercise loses the old one instead of doubling the new one.
  const dup = C.planReplace(p, {fromId:"back-squat", toId:"leg-press-standard-stance", scope:"program", currentWeek:2}, LIB);
  const lowerA = dup.next.blocks[1].days[0].items.map(i => i.exId);
  assert.deepEqual(lowerA, ["leg-press-standard-stance", "lying-leg-curl"]);
  assert.match(dup.rows[0].after, /removed \(this day already has/);
  // One day only.
  const tomorrow = C.planReplace(p, {fromId:"back-squat", toId:"hack-squat-machine", scope:"tomorrow", currentWeek:2, week:3, dow:1}, LIB);
  assert.equal(tomorrow.count, 1);
  const w3 = tomorrow.next.blocks.find(b => b.weeks.join() === "3");
  assert.equal(w3.days.find(d => d.dow === 1).items[0].exId, "hack-squat-machine");
  assert.equal(w3.days.find(d => d.dow === 4).items[0].exId, "back-squat", "other days that week are untouched");
  assert.equal(tomorrow.next.blocks.find(b => b.weeks.includes(4)).days[0].items[0].exId, "back-squat", "other weeks untouched");
  assert.equal(JSON.stringify(p), JSON.stringify(program()), "input program is never mutated");
  assert.match(C.planReplace(p, {fromId:"pull-up", toId:"chin-up", scope:"program", currentWeek:2}, LIB).invalid, /isn’t in/);
});

test("250 lb leg press: an equipment limit, not the person's strength", () => {
  const cap = C.parseEquipmentCap("Coach, my leg press only goes up to 250 pounds. Adjust my workout.");
  assert.deepEqual(cap, {exercise:"leg press", cap:250, unit:"lb", home:false});
  const leg = LIB.find(x => x.id === "leg-press-standard-stance");
  const plan = C.planEquipmentCap({exercise:leg, weight:350, reps:6, sets:3, unit:"lb", cap:250, goal:"strength"}, LIB, ["lp"]);
  assert.equal(plan.recommended, "unilateral");
  assert.equal(plan.options[0].exerciseId, "single-leg-leg-press");
  assert.ok(plan.options[0].weight <= 250, "never prescribes above the machine");
  assert.match(plan.options[0].why, /within the 250 lb limit/);
  const reps = plan.options.find(o => o.id === "reps");
  assert.equal(reps.weight, 250);
  assert.ok(Number(reps.reps) > 6 && Number(reps.reps) <= 15);
  assert.match(reps.why, /not the same heavy strength stimulus/, "honest that it isn't identical");
  assert.match(plan.note, /not your strength limit/);
  assert.equal(C.planEquipmentCap({exercise:leg, weight:200, reps:6, sets:3, unit:"lb", cap:250}, LIB).fits, true);
  const size = C.planEquipmentCap({exercise:leg, weight:350, reps:6, sets:3, unit:"lb", cap:250, goal:"size"}, LIB, ["lp"]);
  assert.equal(size.recommended, "reps");
});

test("shortens workouts by trimming accessories, never the main lifts", () => {
  const short = C.planShorten(program(), {minutes:30, scope:"program", currentWeek:1}, LIB);
  const upper = short.next.blocks[0].days.find(d => d.name === "Upper A");
  assert.equal(upper.items[0].sets, 4, "bench press untouched");
  assert.ok(C.estimateDayMinutes(upper) <= 30 || upper.items.length < 3);
  assert.ok(short.rows.length >= 1);
  assert.match(C.planShorten(program(), {minutes:240, currentWeek:1}, LIB).invalid, /already fit/);
  assert.match(C.planShorten(program(), {minutes:5, currentWeek:1}, LIB).invalid, /between 15 minutes/);
  assert.equal(C.parseTime("This workout is taking too long. I've only got another 20 minutes.").minutes, 20);
  assert.equal(C.parseTime("I only have 45 minutes to exercise now").minutes, 45);
});


test("length estimates include explicit phase time and every interval recovery", () => {
  const day={items:[
    {kind:"cardio",sets:4,reps:"45 sec brisk",rest:90},
    {kind:"warmup",ex:"Easy bike",reps:"6 min"}
  ],phaseTargets:{version:1,warmup:7,cooldown:5},
  phaseRoutines:{version:1,warmup:[{id:"spin-bike-steady",minutes:5},{id:"elliptical-steady",minutes:4}]}};
  assert.equal(C.estimateDayMinutes(day),25);
  assert.equal(C.estimateDayMinutes(day,{includePhases:false}),11);
  assert.equal(C.estimateDayMinutes({items:[{kind:"cardio",sets:1,reps:"2:30",rest:0}]}),4);
  const lift={kind:"main",sets:3,reps:"6",rest:150,exercisePhaseRoutines:{version:1,
    warmup:[{id:"spin-bike-steady",minutes:2},{id:"elliptical-steady",minutes:2}]}};
  assert.equal(C.estimateDayMinutes({items:[lift]}),13);
});

test("shortening generated plans preserves the primary lift and cannot approve an impossible total", () => {
  const lift={exId:"barbell-bench-press",kind:"strength",sets:4,reps:"5–8",rest:150};
  const accessory={exId:"dumbbell-curl",kind:"strength",sets:4,reps:"10–12",rest:90};
  const interval={exId:"spin-bike-intervals",kind:"cardio",sets:8,reps:"45 sec brisk",rest:90};
  const day={dow:1,name:"Upper body",items:[lift,accessory,interval],
    phaseTargets:{version:1,warmup:8,cooldown:5}};
  const input={id:"p",weeksTotal:1,blocks:[{weeks:[1],days:[day]}]};
  const shortened=C.planShorten(input,{minutes:30,currentWeek:1},LIB);
  const resultingDay=shortened.next.blocks[0].days[0];
  assert.deepEqual(resultingDay.items[0],lift);
  assert.deepEqual(resultingDay.phaseTargets,day.phaseTargets);
  assert.ok(C.estimateDayMinutes(resultingDay)<=30);
  const impossible=C.planShorten(input,{minutes:15,currentWeek:1},LIB);
  assert.match(impossible.invalid,/Upper body.*15 minutes/);
  assert.equal(impossible.next,undefined);
  assert.deepEqual(input.blocks[0].days[0].items,[lift,accessory,interval]);
});

test("a maximum session time reclaims excessive accessory rest before removing feasible work", () => {
  const input = {id:"p", weeksTotal:1, blocks:[{weeks:[1], days:[{dow:1, name:"Upper body", items:[
    {exId:"barbell-bench-press", kind:"main", sets:3, reps:"5–8", rest:180},
    {exId:"dumbbell-curl", kind:"strength", sets:6, reps:"10–12", rest:600},
    {exId:"spin-bike-intervals", kind:"cardio", sets:1, reps:"20 min", rest:0},
  ], phaseTargets:{version:1, warmup:8, cooldown:5}}]}]};
  const result = C.planShorten(input, {minutes:60, currentWeek:1}, LIB);
  assert.ok(result.next, JSON.stringify(result));
  const day = result.next.blocks[0].days[0];
  assert.ok(C.estimateDayMinutes(day) <= 60);
  assert.equal(day.items[0].sets, 3, "the primary lift keeps its prescribed sets");
  const curl = day.items.find(item => item.exId === "dumbbell-curl");
  assert.ok(curl, "feasible accessory work is retained");
  assert.equal(curl.rest, 90, "avoidable accessory recovery is shortened before volume is discarded");
  assert.ok(curl.sets >= 2 && curl.sets < 6, "only the necessary accessory set reduction is made");
});

test("turns a five-day program into four days and keeps every main lift", () => {
  assert.deepEqual(C.parseDays("Change my five-day workout program to four days"), {days:4, from:5});
  const four = C.planDays(program(), {days:4, currentWeek:1}, LIB);
  const build = four.next.blocks[0];
  assert.equal(build.days.length, 4);
  const mains = build.days.flatMap(d => d.items.filter(i => i.kind === "main" || i.kind === "cardio").map(i => i.exId));
  for (const id of ["back-squat", "barbell-bench-press", "standing-overhead-press-barbell", "treadmill-run"]) assert.ok(mains.includes(id), id);
  assert.match(C.planDays(program(), {days:5, currentWeek:1}, LIB).invalid, /already has 5/);
  assert.equal(C.parseDays("change my workout program to 3 days").days, 3);
  assert.equal(C.parseDays("I can only train three days a week").days, 3);
});

test("uses recorded feedback: one easy comment waits, repeated easy sessions progress, pain stops progression", () => {
  const withFeedback = (notes, rpe = "7") => notes.map((n, i) => ({id:"f" + i, start:NOW - (i + 1) * 2 * DAY, exercises:[{exId:"barbell-bench-press", name:"Barbell bench press",
    kind:"strength", target:{sets:2,reps:"6-8"}, feedback:n ? {text:n} : undefined,
    sets:Array.from({length:2},()=>({t:"n",w:"205",u:"lb",r:"8",rpe,done:true}))}]}));
  const one = C.feedbackProposal(C.feedbackSignals(withFeedback(["That was easy", null, null]), "barbell-bench-press", 4, {now:NOW}), {name:"bench press", load:205});
  assert.ok(one.wait, "a single positive comment is not enough");
  const two = C.feedbackProposal(C.feedbackSignals(withFeedback(["That was easy", "I could have done three more reps", null]), "barbell-bench-press", 4, {now:NOW}), {name:"bench press", load:205});
  assert.equal(two.increase, 10);
  const pain = C.feedbackProposal(C.feedbackSignals(withFeedback(["easy", "easy but sharp pain in my shoulder"]), "barbell-bench-press", 4, {now:NOW}), {name:"bench press", load:205});
  assert.ok(pain.safety && !pain.increase);
  const grip = C.feedbackProposal(C.feedbackSignals(withFeedback(["That was easy", "my grip gave out before my chest"]), "barbell-bench-press", 4, {now:NOW}), {name:"bench press", load:205});
  assert.ok(!grip.safety, "naming a muscle is not a symptom");
  const hard = C.feedbackProposal(C.feedbackSignals(withFeedback(["the last two reps were difficult", "too hard"], "9.5"), "barbell-bench-press", 4, {now:NOW}), {name:"bench press", load:205});
  assert.equal(hard.decrease, true);
});

test("parses replacement requests both ways round", () => {
  assert.deepEqual(C.parseReplace("Coach, replace barbell squats with leg press in my program."), {from:"barbell squats", to:"leg press", scope:"program"});
  assert.deepEqual(C.parseReplace("use dumbbell bench instead of bench press today"), {from:"bench press", to:"dumbbell bench", scope:"current"});
  assert.equal(C.parseReplace("Is it ok to swap squats for leg press?"), null, "advice, not an instruction");
  assert.equal(C.parseDays("Should I train 4 days a week?"), null);
});

test("recognizes which saved gym the person is at, and only when they mean a gym", () => {
  const gyms = [{id:"home", label:"Home"}, {id:"big", label:"Big Gym"}];
  assert.equal(C.parseGym("I am at Big Gym today", gyms).gym.id, "big");
  assert.equal(C.parseGym("I'm back at my home gym", gyms).gym.id, "home");
  assert.equal(C.parseGym("switch to big gym equipment", gyms).gym.id, "big");
  assert.deepEqual(C.parseGym("I'm at the hotel gym", gyms), {unknown:"hotel"});
  assert.equal(C.parseGym("Should I train at home?", gyms), null);
});

test("nutrition targets: set, adjust, avoid foods; unsafe or impossible targets are refused", () => {
  const ex = ["milk", "eggs", "shellfish"], prefs = {calories:2500, protein:150, exclusions:[], avoid:""};
  const plan = t => C.planNutrition(prefs, C.parseNutrition(t, ex));
  assert.equal(plan("Set my calories to 2200").next.calories, 2200);
  assert.equal(plan("lower my calories by 200").next.calories, 2300);
  assert.equal(plan("raise my protein to 190 grams").next.protein, 190);
  assert.deepEqual(plan("I don't eat shellfish anymore").next.exclusions, ["shellfish"]);
  assert.equal(plan("I do not eat mushrooms").next.avoid, "mushrooms");
  assert.match(plan("set my calories to 900").invalid, /under 1,200/);
  assert.match(plan("set my protein to 900 g").invalid, /between 20 and 500/);
  assert.match(C.planNutrition({}, C.parseNutrition("lower my calories by 200", ex)).invalid, /don’t have a calorie target/);
  assert.equal(C.parseNutrition("Should I eat more protein?", ex), null);
  assert.equal(JSON.stringify(prefs), JSON.stringify({calories:2500, protein:150, exclusions:[], avoid:""}), "input not mutated");
});

test("recognizes one cardio block without turning the request into a whole-workout edit",()=>{
  assert.deepEqual(C.parseCardioSection("Make my second cardio section 15 minutes today"),
    {scope:"current",machine:null,index:2,timing:{work:900,rest:0}});
  assert.deepEqual(C.parseCardioSection("Change the treadmill to 20 minutes tomorrow"),
    {scope:"tomorrow",machine:"treadmill",index:null,timing:{work:1200,rest:0}});
  assert.deepEqual(C.parseCardioSection("Set my bike to 30 seconds hard and 60 seconds easy").timing,{work:30,rest:60});
  assert.deepEqual(C.cardioSectionTiming("60 seconds recovery and 30 seconds hard"),{work:30,rest:60});
  assert.equal(C.parseCardioSection("Can you change up the cardio for one section?").timing,null);
  assert.equal(C.parseCardioSection("Set my treadmill to 15 to 20 minutes").timing,null);
  assert.equal(C.parseCardioSection("Set my treadmill to 2 miles in 20 minutes").timing,null);
  assert.deepEqual(C.parseCardioSection("I only have 20 minutes for the elliptical").timing,{work:1200,rest:0});
  assert.deepEqual(C.cardioSectionTiming("twenty five minutes"),{work:1500,rest:0});
  assert.equal(C.cardioSectionTiming("one hundred and five minutes"),null);
  assert.deepEqual(C.parseCardioSection("Change the treadmill to 5 minutes and 30 seconds today").timing,{work:330,rest:0});
  assert.deepEqual(C.cardioSectionTiming("five minutes thirty seconds"),{work:330,rest:0});
  assert.equal(C.cardioSectionTiming("five minutes and 75 seconds"),null);
  assert.equal(C.cardioSectionTiming("5 minutes and 30 seconds easy"),null);
  assert.equal(C.cardioSectionTiming("5 minutes and 30 seconds to 6 minutes"),null);
  assert.equal(C.parseCardioSection("Make my whole workout cardio"),null);
  assert.equal(C.parseCardioSection("Should I change my cardio to 20 minutes?"),null);
  assert.equal(C.parseCardioSection("Change the treadmill workout I logged yesterday to 20 minutes"),null);
});

test("keeps future one-block cardio timing distinct from the active workout",()=>{
  const named=C.parseCardioSection("Set Monday’s elliptical block to 12 minutes going forward");
  assert.deepEqual(named,{scope:"program",workoutWeekday:1,machine:"elliptical",index:null,timing:{work:720,rest:0}});
  assert.deepEqual(C.parseCardioSection("Change my bike intervals on Fridays to 40 seconds hard, 80 seconds recovery going forward"),
    {scope:"program",workoutWeekday:5,machine:"bike",index:null,timing:{work:40,rest:80}});
  assert.deepEqual(C.parseCardioSection("Set my third cardio section to five minutes and 30 seconds for all future Thursday workouts"),
    {scope:"program",workoutWeekday:4,machine:null,index:3,timing:{work:330,rest:0}});
  assert.equal(C.parseCardioSection("Would you please change Sunday’s elliptical block to 12 minutes from now on?").workoutWeekday,0);
  const unnamed=C.parseCardioSection("Set the elliptical block to 12 minutes for future workouts only");
  assert.equal(unnamed.scope,"program");
  assert.equal(unnamed.workoutWeekday,null);
  for(const words of [
    "Set Monday’s elliptical block to 12 minutes", "Set the elliptical block to 12 minutes next workout",
    "Set Monday’s elliptical block to 12 minutes today", "Set Monday’s elliptical block to 12 minutes tomorrow",
    "Set Monday’s elliptical block to 12 minutes today and going forward",
    "Set Monday and Tuesday’s elliptical block to 12 minutes going forward",
    "Set Monday's elliptical and bike to 12 minutes going forward",
    "Set Monday’s elliptical block to 12 minutes; skip rest going forward",
    "Set Monday's elliptical block to 12 minutes and skip rest going forward",
    "Set Monday’s future elliptical round to 12 minutes",
    "Set Monday’s cardio block 99 to 12 minutes going forward"
  ]){
    const got=C.parseCardioSection(words);
    assert.ok(got&&got.scope!=="current",words);
    assert.ok(!got.timing||got.invalidScope,words);
  }
});

test("splits one cardio block without dropping movements or guessing partial durations",()=>{
  const parsed=C.parseCardioSplit("Break up the 20-minute elliptical block into elliptical, bike, and row machine");
  assert.equal(parsed.machine,"elliptical");
  assert.equal(parsed.splitScope,null);
  assert.deepEqual(C.allocateCardioSplit(1200,parsed.split.segments),[
    {exId:"elliptical-steady",seconds:420},{exId:"spin-bike-steady",seconds:420},{exId:"rowing-machine-steady",seconds:360}
  ]);
  const timed=C.parseCardioSplit("Split my elliptical into 5-minute elliptical, 10-minute bike and 5-minute rowing just today");
  assert.equal(timed.splitScope,"once");
  assert.deepEqual(timed.split.segments.map(x=>x.seconds),[300,600,300]);
  const spoken=C.parseCardioSplit("Split my elliptical into 5 minutes and 30 seconds of elliptical, bike for ten minutes, and rowing for four minutes thirty seconds today only");
  assert.equal(spoken.split.error,"");
  assert.equal(spoken.splitScope,"once");
  assert.deepEqual(spoken.split.segments.map(x=>x.seconds),[330,600,270]);
  assert.match(C.parseCardioSplit("Split my elliptical into 5 minutes and 95 seconds of elliptical and bike for ten minutes").split.error,/supported/);
  assert.equal(C.parseCardioSplit("Split my elliptical into elliptical, bike and rowing moving forward").splitScope,"future");
  assert.match(C.parseCardioSplit("Split the elliptical into bike and rowing today and going forward").split.error,/Choose either/);
  assert.deepEqual(C.parseCardioSplit("Break my elliptical up into different exercises like elliptical bike and row machine").split.segments,parsed.split.segments);
  assert.deepEqual(C.parseCardioSplit("Replace elliptical with elliptical, bike and rowing").split.segments,parsed.split.segments);
  assert.equal(C.parseCardioSplit("Replace elliptical with bike today"),null);
  assert.match(C.parseCardioSplit("Split my elliptical into bike and 5 minutes rowing").split.error,/all the times/);
  assert.match(C.parseCardioSplit("Split my elliptical into bike and mystery machine").split.error,/supported/);
  assert.equal(C.allocateCardioSplit(120,parsed.split.segments),null);
});

test("future phase edits require explicit scope and preserve other workouts and phases",()=>{
 const q=C.parseFuturePhaseTarget("Set Monday’s warm-up target to seven minutes going forward");
 assert.deepEqual(q,{phase:"warmup",weekday:1,minutes:7,invalid:false});
 assert.equal(C.parseFuturePhaseTarget("Set Monday's warm-up target to 7 minutes"),null);
 assert.equal(C.parseFuturePhaseTarget("Change my cool-down target to 6 minutes today only"),null);
 assert.equal(C.parseFuturePhaseTarget("Set Monday's warm-up target to 20 minutes going forward").invalid,true);
 const p=program(), first=p.blocks[0].days[0];first.phaseTargets={version:1,warmup:3,cooldown:5};
 const before=JSON.stringify(p), changes=C.planFuturePhaseTarget(p,{...q,firstWeek:2});
 assert.equal(JSON.stringify(p),before);
 assert.equal(changes.count,7);
 const days=w=>changes.next.blocks.find(x=>x.weeks.includes(w)).days;
 assert.deepEqual(days(1),p.blocks[0].days);
 assert.deepEqual(days(2)[0].phaseTargets,{version:1,warmup:7,cooldown:5});
 assert.deepEqual(days(2).slice(1),p.blocks[0].days.slice(1));
 assert.deepEqual(days(6)[0].phaseTargets,{version:1,warmup:7,cooldown:null});
 assert.deepEqual(days(6)[0].items,p.blocks[1].days[0].items);
 assert.match(C.planFuturePhaseTarget(p,{...q,firstWeek:9}).invalid,/no future/i);
});

test('Coach recognizes explicitly today-only prepared phase sequences with exact minutes',()=>{
 const m=C.parseActivePhaseRoutine("Hey Coach, change today's warm-up sequence to four minutes on rowing machine, then 2 minutes stationary bike.");
 assert.deepEqual(m,{phase:'warmup',routine:[{id:'rowing-machine-steady',minutes:4},{id:'spin-bike-steady',minutes:2}]});
 const cooldown=C.parseActivePhaseRoutine('Set my cool-down sequence to stationary bike for two minutes and then rowing machine for three minutes, this workout only');
 assert.deepEqual(cooldown,{phase:'cooldown',routine:[{id:'spin-bike-steady',minutes:2},{id:'rowing-machine-steady',minutes:3}]});
 assert.equal(C.parseActivePhaseRoutine('Set my warm-up sequence to 4 minutes rowing machine, then 2 minutes stationary bike'),null);
 assert.equal(C.parseActivePhaseRoutine("Set today's warm-up sequence to 4 minutes rowing machine then 2 minutes stationary bike from now on"),null);
 assert.deepEqual(C.parseActivePhaseRoutine("Set today's warm-up sequence to one minute elliptical and five seconds stationary bike").routine,[{id:'elliptical-steady',minutes:1},null]);
 assert.deepEqual(C.parseActivePhaseRoutine("Set today's warm-up sequence to an easy bike ride").routine,[null]);
});

test('explicit future phase sequence keeps today, the other phase and other days exact',()=>{
 const P=require('../public/workout-phases.js');
 const req=C.parseFuturePhaseRoutine("Change Monday's warm-up sequence to four minutes elliptical then 2 minutes rower moving forward");
 assert.equal(req.weekday,1);
 assert.equal(C.parseFuturePhaseRoutine("Change Monday's warm-up sequence to 4 minutes elliptical then 2 minutes rower"),null);
 const monday={dow:1,name:'Monday training',items:[{kind:'strength'}],phaseRoutines:{version:1,cooldown:[
   {id:'rowing-machine-steady',minutes:3},{id:'spin-bike-steady',minutes:2}]}};
 const tuesday={...monday,dow:2,name:'Tuesday training'};
 const program={weeksTotal:3,blocks:[{name:'Selected phase',weeks:[1,2,3],days:[monday,tuesday]}]};
 const before=structuredClone(program);
 const input={...req,firstWeek:2,readRoutine:P.readRoutine,routineText:P.routineText};
 const result=C.planFuturePhaseTarget(program,input);
 assert.equal(result.count,2);
 assert.deepEqual(result.next.blocks[0].days,[monday,tuesday]);
 assert.deepEqual(result.next.blocks[1].days[1],tuesday);
 assert.deepEqual(result.next.blocks[1].days[0].phaseRoutines.cooldown,monday.phaseRoutines.cooldown);
 assert.deepEqual(result.next.blocks[1].days[0].phaseRoutines.warmup,req.routine);
 assert.deepEqual(program,before);
 assert.match(C.planFuturePhaseTarget(result.next,input).invalid,/no future workout.+different phase setting/i);
 assert.ok(C.planFuturePhaseTarget(program,{...input,routine:[req.routine[0],req.routine[0]]}).invalid);
});

const feedbackLift = "barbell-bench-press";
function reviewSession(id, day, options = {}) {
  const {start = NOW - day * DAY, weight = 205, unit = "lb", basis = "", efforts = ["easy","easy","easy"],
    reps = [8,8,8], target = {sets:3,reps:"6-8"}, readiness, programId = "p",
    equipment, feedback, shape = {}} = options;
  return {id, start, programId, readiness, equipmentToday:equipment ? {available:equipment} : undefined,
    exercises:[{exId:feedbackLift, kind:"strength", target, loadBasis:basis, feedback,
      sets:reps.map((r,i)=>({r:String(r),w:String(weight),u:unit,t:"n",done:true,feedback:efforts[i]?{effort:efforts[i]}:undefined})),...shape}]};
}
function reviewOf(rows, options = {}) {
  const signals = C.feedbackSignals(rows, feedbackLift, 4, {now:NOW, programId:"p", ...options});
  return {signals, plan:C.feedbackProposal(signals, {name:"bench press", load:signals.anchor?.weight})};
}

test("progression takes structured working-set feedback and the comparable workout load, not warm-ups or drop sets", () => {
  const first = reviewSession("first",1), second = reviewSession("second",3);
  first.exercises[0].sets.unshift({done:true,t:"w",r:"5",w:"300",u:"kg",feedback:{effort:"hard"}});
  first.exercises[0].sets.push({done:true,t:"d",r:"4",w:"5",u:"kg",feedback:{effort:"easy"}});
  const before = structuredClone([first,second]);
  const {signals,plan} = reviewOf([second,first]);
  assert.deepEqual(signals.anchor,{weight:205,unit:"lb",basis:"",gymProfileId:null,repFloor:6,repCeiling:8,requiredSets:3});
  assert.equal(signals.hard,0);
  assert.equal(plan.increase,10);
  assert.deepEqual([first,second],before,"no review mutates saved workout records");
  assert.ok(!C.feedbackProposal(signals,{name:"bench press",load:300}).increase,"a different caller load is refused");
  for (const [weight,increment] of [[70,2.5],[100,5]])
    assert.equal(reviewOf([reviewSession("kg1",1,{weight,unit:"kg"}),reviewSession("kg2",2,{weight,unit:"kg"})]).plan.increase,increment);
});

test("verified low working-set reserve holds the load despite comfortable overall feedback",()=>{
  const make=(id,day,rir,extra={})=>{
    const row=reviewSession(id,day,{efforts:[],feedback:{effort:"easy"},...extra});
    if(rir!==undefined)row.exercises[0].sets[2].rir=rir;
    return row;
  };
  const newest=make("newest",1,undefined), easy=make("easy",3,"3");
  assert.equal(reviewOf([newest,easy]).plan.increase,10);
  for(const rir of [0,"0",1,"2"]){
    const rows=[newest,make("prior",3,rir)];
    const before=structuredClone(rows);
    const {signals,plan}=reviewOf(rows);
    assert.equal(signals.ready,false);
    assert.match(plan.hold,/reps in reserve/);
    assert.equal(plan.increase,undefined);
    assert.equal(plan.safety,undefined);
    assert.equal(plan.decrease,undefined);
    assert.deepEqual(rows,before);
  }
  for(const mismatch of [{weight:195},{target:{sets:3,reps:"7-8"}}]){
    const historic=make("older",5,0,mismatch);
    assert.equal(reviewOf([newest,easy,historic]).plan.increase,10);
    const incompatible=reviewOf([newest,historic]);
    assert.equal(incompatible.signals.lowReserve,false);
    assert.equal(incompatible.plan.increase,undefined);
  }
  const warm=structuredClone(easy);
  warm.exercises[0].sets.unshift({done:true,t:"w",r:"5",w:"90",u:"lb",rir:0});
  assert.equal(reviewOf([newest,warm]).plan.increase,10);
});

test("the immutable load anchor retains the exact named gym without loosening setup parity", () => {
  const a = {...reviewSession("a",1), gymProfileId:"home-gym"};
  const b = {...reviewSession("b",2), gymProfileId:"home-gym"};
  const {signals, plan} = reviewOf([a,b]);
  assert.equal(signals.anchor.gymProfileId,"home-gym");
  assert.ok(Object.isFrozen(signals.anchor));
  assert.equal(plan.increase,10);
  assert.ok(!reviewOf([a,{...b,gymProfileId:"travel-gym"}]).plan.increase);
  assert.ok(!reviewOf([a,{...b,gymProfileId:undefined}]).plan.increase);
  assert.equal(reviewOf([a,{...b,gymProfileId:42}]).signals.anchor.gymProfileId,"home-gym");
  assert.equal(reviewOf([{...a,gymProfileId:42},{...b,gymProfileId:42}]).signals.anchor.gymProfileId,null);
  const actual = (s,id) => ({...s,equipmentToday:{gym:{id}}});
  assert.equal(reviewOf([actual(a,"home-gym"),b]).plan.increase,10,"stored vs legacy representations match");
  assert.equal(reviewOf([actual(a,"work-gym"),actual(b,"work-gym")]).signals.anchor.gymProfileId,"work-gym");
  assert.ok(!reviewOf([actual(a,"work-gym"),actual(b,"travel-gym")]).plan.increase,"actual saved-gym selections differ");
});

test("one structured warning or contradictory hard set wins over multiple easy sessions", () => {
  const a=reviewSession("a",1), b=reviewSession("b",2), c=reviewSession("c",3,{efforts:["easy","hard","easy"]});
  const conflict=reviewOf([a,b,c]);
  assert.equal(conflict.signals.hard,1);
  assert.match(conflict.plan.hold,/hard work/);
  assert.ok(!conflict.plan.increase);
  const pain=reviewSession("pain",4,{efforts:["pain"],reps:[4],programId:"other"});
  assert.match(reviewOf([a,b,pain]).plan.safety,/warning sign/);
  const warm=reviewSession("warm",1,{shape:{sets:[{t:"w",done:true,feedback:{effort:"pain"}}]}});
  assert.match(reviewOf([a,b,warm]).plan.safety,/warning sign/);
  const skipped=reviewSession("skip",0,{shape:{sets:[],skipped:"pain"}});
  assert.match(reviewOf([a,b,skipped]).plan.safety,/warning sign/);
  const noPain=reviewSession("noPain",2,{feedback:{note:"No pain and felt easy"}});
  assert.equal(reviewOf([a,noPain]).plan.increase,10);
  const rpe=reviewSession("rpe",3); rpe.exercises[0].sets[1].rpe="9";
  assert.match(reviewOf([a,b,rpe]).plan.hold,/hard work/);
});

test("progression requires full distinct and comparable recent trained days in the requested program", () => {
  const a = reviewSession("a",1), b=reviewSession("b",3);
  const oneUnrated = reviewSession("one",2,{efforts:["easy"]});
  const future = reviewSession("future",-1);
  const noWork = reviewSession("warm",2,{shape:{sets:[{t:"w",done:true,feedback:{effort:"easy"}}]}});
  const notDone = reviewSession("incomplete",2); notDone.exercises[0].sets[1].done=false;
  const old = [reviewSession("late",22),reviewSession("older",24)];
  for (const [name,rows] of [
    ["working-set feedback not workout-wide",[a,oneUnrated]],
    ["future logs",[a,future]],
    ["not actual working reps",[a,b,noWork]],
    ["incomplete working sets",[a,b,notDone]],
    ["two workouts on the same day",[a,reviewSession("same",1,{start:a.start + 60_000})]],
    ["outside recent window",old],
    ["different program",[a,reviewSession("other",3,{programId:"other"})]],
    ["different load of the same unit",[a,reviewSession("load",2,{weight:200})]],
    ["different units",[a,reviewSession("units",2,{unit:"kg"})]],
    ["different per-side load convention",[a,reviewSession("basis",2,{basis:"each"})]],
    ["different equipment",[a,reviewSession("gym",2,{equipment:["rack","barbell"]})]],
    ["readiness-reduced",[a,reviewSession("reduced",2,{readiness:{applied:true,level:"reduce"}})]],
    ["below top of range",[a,reviewSession("below",2,{reps:[8,7,8]})]],
    ["untargeted work",[a,reviewSession("untargeted",2,{target:{reps:"6-8"}})]],
    ["one-set target is insufficient",[a,reviewSession("one-target",2,{target:{sets:1,reps:"6-8"},reps:[8]})]],
    ["negated easy report",[a,reviewSession("negated",2,{efforts:[],feedback:{note:"The warm-up felt easy but the work wasn't really easy"}})]],
    ["timed or assisted variant",[a,reviewSession("assist",2,{shape:{assisted:true}})]],
    ["exercise stopped early",[a,reviewSession("stop",2,{feedback:{stoppedEarly:true}})]]
  ]) assert.ok(!reviewOf(rows).plan.increase,name);
  const wt=reviewOf([a,b,noWork]);
  assert.equal(wt.signals.sessions,2,"warm-ups do not count as trained sessions");
  assert.ok(!reviewOf([{start:NOW - DAY, exercises:[null]}, a, {start:NOW - 3*DAY}]).plan.increase);
});

function progressionPlan(days, weeks=[1,2,3]) {
  return {id:"p",weeksTotal:Math.max(...weeks),blocks:[{name:"Training",weeks,days}]};
}
const benchMain = (load="205 lb", overrides={}) => ({exId:feedbackLift,kind:"main",ex:"Bench",sets:3,reps:"6–8",load,rest:180,note:"Stay controlled.",...overrides});
const planDay = (dow, ...items) => ({dow,name:`Day ${dow}`,items});
const progression = (p, options={}) => C.planComparableFeedbackIncrease(p, {
  exId:feedbackLift,anchor:{weight:205,unit:"lb",basis:"",repFloor:6,repCeiling:8,requiredSets:3},increase:10,firstWeek:2,...options}, LIB);
const dayItems = (p,week,dow) => p.blocks.find(b=>b.weeks.includes(week))?.days.find(d=>d.dow===dow)?.items;

test("feedback increases exactly one future comparable prescription, not the block or program", () => {
  const p = progressionPlan([
    planDay(1,benchMain()),
    planDay(2,benchMain("75% 1RM")),
    planDay(3,benchMain("RPE 8")),
    planDay(4,benchMain("255 lb")),
    planDay(5,benchMain()),
    planDay(6,benchMain(),{exId:"back-squat",load:"250 lb"}),
    planDay(0,benchMain())
  ]);
  const before = structuredClone(p);
  const r = progression(p,{firstDow:2,exclude:[{week:2,dow:5}]});
  assert.deepEqual(r.target,{week:2,dow:6,exId:feedbackLift,weight:215,unit:"lb",basis:""});
  assert.equal(r.count,1);
  assert.equal(r.rows[0].before,"205 lb");
  assert.equal(r.rows[0].after,"215 lb");
  assert.deepEqual(p,before,"the proposal never updates its input");
  for (const week of [1,2,3]) for (const dow of [0,1,2,3,4,5,6]) {
    const expected = structuredClone(dayItems(p,week,dow));
    if (week === 2 && dow === 6) expected[0].load = "215 lb";
    assert.deepEqual(dayItems(r.next,week,dow),expected,`week ${week}, day ${dow}`);
  }
});

test("feedback does not invent a load, guess the training basis, or select an ambiguous occurrence", () => {
  for (const [label,...items] of [
    ["missing explicit load",benchMain("")],["percentage",benchMain("75%")],["RPE",benchMain("rpe 7")],
    ["vague cue",benchMain("heavy")],["higher existing load",benchMain("205.5 lb")],["lower existing load",benchMain("200 lb")],
    ["different units",benchMain("205 kg")],["different basis",benchMain("205 lb total")],
    ["wrong set count",benchMain("205 lb",{sets:4})],["wrong reps",benchMain("205 lb",{reps:"7–8"})],
    ["a test",benchMain("205 lb",{kind:"test"})],["accessory",benchMain("205 lb",{kind:"acc"})],["assisted",benchMain("205 lb",{assisted:true})],
    ["duplicates",benchMain(),benchMain()],["conflicting load convention",benchMain("205 lb each",{loadBasis:"total"})]
  ]) assert.ok(progression(progressionPlan([planDay(3,...items)])).invalid,label);
  const p = progressionPlan([planDay(1,benchMain()),planDay(0,benchMain())]);
  assert.equal(progression(p,{firstDow:0}).target.dow,0);
  assert.equal(progression(p,{firstDow:0,exclude:[{week:2,dow:0}]}).target.week,3);
  assert.equal(progression(p,{firstDow:0,exclude:[{week:2,dow:0}]}).target.dow,1);
  assert.ok(progression(p,{increase:20}).invalid);
  assert.ok(progression(p,{increase:0}).invalid);
  assert.ok(progression(p,{increase:-5}).invalid);
});

test("feedback preserves explicit per-hand and total pounds/kilos with no conversion", () => {
  for (const [basis,load,field,expected] of [
    ["each","70 kg per hand",undefined,"72.5 kg per hand"],
    ["each","70 kg","each","72.5 kg each"],
    ["total","70 kg total","total","72.5 kg total"],
    ["total","70 kg combined",undefined,"72.5 kg combined"]
  ]) {
    const p = progressionPlan([planDay(5,benchMain(load,{loadBasis:field}))]);
    const r = progression(p,{anchor:{weight:70,unit:"kg",basis,repFloor:6,repCeiling:8,requiredSets:3},increase:2.5});
    assert.equal(r.rows[0]?.after,expected);
    assert.equal(r.target.basis,basis);
  }
  const unclear = progressionPlan([planDay(5,benchMain("70 kg"))]);
  assert.ok(progression(unclear,{anchor:{weight:70,unit:"kg",basis:"each",repFloor:6,repCeiling:8,requiredSets:3},increase:2.5}).invalid);
});

test("automatic Coach effort listening accepts narrowly scoped replies, not background speech", () => {
  for (const input of [
    "Too hard after the sixth rep.", "Too hard after the seventh rep", "Too heavy on my 9th rep",
    "It felt too light", "That interval felt pretty hard", "very easy", "too easy", "just right", "no pain",
    "My knee hurts.", "My right shoulder started hurting after that set", "I stopped because my grip slipped",
    "I stopped the set early because it was too heavy"
  ]) assert.equal(C.automaticEffortReply(input), true, input);
  for (const input of [
    "I left my keys in the locker", "I left my keys in the car", "are those your keys?",
    "my boss said it would be too hard to find parking", "It felt cold outside",
    "It was too hard to find parking", "That was hard to watch",
    "Felt good", "This set felt good walking to the car", "This exercise was too hard to explain",
    "This set felt good and log five reps", "yes", "confirm",
    "My friend said my knee hurts", "My knee hurts when I drive", "His knee hurts", "Can I stop this?",
    "I stopped because the light was red", "I stopped because my grip slipped off the door handle",
    'She said "too hard"', "Too hard. What time is pickup?", null, {}
  ]) assert.equal(C.automaticEffortReply(input), false, String(input));
});

test("automatic overall feedback permits one bounded form clause, not other speech",()=>{
  assert.equal(C.automaticEffortReply("It felt good but my lower back started hurting.","exercise"),true);
  for(const q of ["It felt good but my form stayed steady.","This exercise felt hard and my technique was sloppy."]){
    assert.equal(C.automaticEffortReply(q,"exercise"),true,q);
    for(const scope of ["set","cardio-exercise",undefined])assert.equal(C.automaticEffortReply(q,scope),false,q);
  }
  const checked={id:"technique",start:Date.now()-60000,exercises:[{
    exId:"barbell-bench-press",kind:"strength",target:{sets:2,reps:"8"},
    sets:[{t:"n",done:true,r:"8",w:"135",u:"lb"},{t:"n",done:true,r:"8",w:"135",u:"lb"}],
    feedback:{effort:"right",note:"It felt good but my form stayed steady.",stoppedEarly:false}
  }]};
  const signals=C.feedbackSignals([checked],"barbell-bench-press");
  assert.deepEqual(signals.comments,["it felt good but my form stayed steady"]);
  assert.equal(signals.easy,0);
  assert.equal(signals.ready,false);
  for(const q of ["It did not feel good but my form stayed steady.","It felt good but my form was not steady.",
    "It felt good but my form stayed steady and change the weight.","This set felt good but my form stayed steady.",
    "It felt good but my medicine wore off.","It felt good but my form stayed steady or sloppy."])
    assert.equal(C.automaticEffortReply(q,"exercise"),false,q);
});

test("shared effort owner only recognizes an explicit leading subject",()=>{
 assert.deepEqual(C.explicitEffortOwner("That set felt hard"),{form:"that",subject:"set"});
 assert.deepEqual(C.explicitEffortOwner("My last rep felt hard"),{form:"my last",subject:"set"});
 assert.deepEqual(C.explicitEffortOwner("The interval felt hard"),{form:"the",subject:"interval"});
 assert.deepEqual(C.explicitEffortOwner("This exercise felt hard"),{form:"this",subject:"exercise"});
 assert.equal(C.explicitEffortOwner("That felt hard"),null);
 assert.equal(C.explicitEffortOwner("My shoulder started hurting after that set"),null);
});

test("explicit new set and exercise anchors must name the exact automatic feedback scope",()=>{
 for(const [input,scope,other] of [
   ["This set felt good.","set","exercise"],["This set was too hard","set","exercise"],
   ["This exercise felt good","exercise","set"],["This exercise felt about right","exercise","set"],
   ["This set felt good but my knee hurts","set","exercise"],
 ]){
   assert.equal(C.automaticEffortReply(input,scope),true,input);
   assert.equal(C.automaticEffortReply(input,other),false,input);
   assert.equal(C.automaticEffortReply(input),false,input);
 }
 for(const phrase of ["That set felt hard","The set was about right","My last set felt hard",
   "That rep felt hard","The rep was too heavy","My last rep was too easy"]){
   assert.equal(C.automaticEffortReply(phrase,"set"),true,phrase);
   for(const scope of ["exercise","cardio-exercise"])assert.equal(C.automaticEffortReply(phrase,scope),false,phrase);
 }
 for(const scope of ["set","exercise","cardio-exercise"]){
   assert.equal(C.automaticEffortReply("That interval felt pretty hard",scope),false);
   assert.equal(C.automaticEffortReply("That felt about right",scope),true);
   assert.equal(C.automaticEffortReply("That felt hard",scope),true);
   assert.equal(C.automaticEffortReply("My shoulder started hurting after that set",scope),true);
 }
 for(const scope of ["exercise","set"]){
   assert.equal(C.automaticEffortReply("It felt good",scope),true);
   for(const text of ["Felt good","This set felt good walking to the car","This exercise was too hard to explain","This set felt good and log five reps","yes","confirm"])
     assert.equal(C.automaticEffortReply(text,scope),false,text);
 }
});

test("automatic effort accepts one specific feedback contrast but never appended requests or background", () => {
  for (const input of [
    "Good, but the weight was too light.", "It felt easy, but my knee hurts.",
    "Just right but my right shoulder started hurting after that set",
    "Too hard but I got all my reps.", "Too hard, but I completed all of the reps"
  ]) assert.equal(C.automaticEffortReply(input), true, input);
  for (const input of [
    "Good, but can you show me my previous weight?", "It felt easy, but your voice cut out.",
    "Too hard, but I left my keys in the car", "Good, but my boss said the weight was too light",
    "It felt easy, but my knee hurts when I drive", "It felt easy. But my knee hurts",
    "It felt easy.But my knee hurts", "It felt easy． But my knee hurts",
    "Good but the weight was too light. Show my previous weight",
    "Good but the weight was too light but my knee hurts",
    "Let's get lunch but the weight was too light", "My boss said good, but my knee hurts"
  ]) assert.equal(C.automaticEffortReply(input), false, input);
});

test("offline intake parses one explicit already-eaten named saved portion, meal and day", () => {
  for (const [text, foodName, quantity, meal, day] of [
    ["I ate 1 saved portion of Turkey wrap for lunch today.", "Turkey wrap", 1, "lunch", "today"],
    ["I had 2.25 saved portions of Greek yogurt for a snack yesterday", "Greek yogurt", 2.25, "snack", "yesterday"],
    ["I ate two saved portions of Grandma’s Chili for dinner yesterday", "Grandma’s Chili", 2, "dinner", "yesterday"],
    ["I drank half saved portion of Cold brew for breakfast today", "Cold brew", 0.5, "breakfast", "today"],
    ["I consumed 1 saved portion of Café protein bar for a snack today", "Café protein bar", 1, "snack", "today"]
  ]) assert.deepEqual(C.parseSavedPortionIntake(text), {foodName,quantity,meal,day}, text);
});

test("reserved saved-portion plans, questions and negations stay local without starting a draft", () => {
  for (const text of [
    "If I ate 1 saved portion of Turkey wrap for lunch today", "I will eat 1 saved portion of Turkey wrap for lunch today",
    "I might have 1 saved portion of Turkey wrap for lunch today", "I did not eat 1 saved portion of Turkey wrap for lunch today",
    "I ate no saved portion of Turkey wrap for lunch today", "I ate 1 saved portion of Turkey wrap for lunch today?",
    "Should I eat 1 saved portion of Turkey wrap for lunch today?", "Did I eat a saved portion today?",
    "I’ll eat a saved portion of Turkey wrap later", "Could you log a saved portion for tomorrow?"
  ]) assert.deepEqual(C.parseSavedPortionIntake(text), {unsupported:true}, text);
});

test("general meal planning and unrelated meals do not enter the reserved intake lane", () => {
  for (const text of [
    "I ate nothing for lunch today", "I had a tough workout today",
    "She ate 1 saved portion of Turkey wrap for lunch today", "Show me my nutrition targets",
    "What should I eat?", "Should I eat turkey for lunch?", "I will eat lunch", "What is a saved portion?", null
  ]) assert.equal(C.parseSavedPortionIntake(text), null, String(text));
});

test("unsupported intake offers guidance without selecting a quantity, food, meal or date", () => {
  for (const text of [
    "I ate a burrito for lunch today", "I had 300 grams of chicken for lunch today", "I had lunch today",
    "I ate 1 saved portion of Turkey wrap today", "I ate 1 saved portion of Turkey wrap for lunch",
    "I ate 1 saved portion of Turkey wrap for lunch last Monday",
    "I ate 0 saved portions of Turkey wrap for lunch today", "I ate 21 saved portions of Turkey wrap for lunch today",
    "I ate 1/2 saved portion of Turkey wrap for lunch today", "I ate 0.123 saved portions of Turkey wrap for lunch today",
    "I ate 1 saved portion of Turkey wrap and Apple for lunch today",
    "I ate 1 saved portion of Turkey wrap plus 2 saved portions of Apple for lunch today",
    "I ate 1 saved portion of Turkey wrap, Apple for lunch today",
    "I ate 1 saved portion of Turkey wrap. Please add Milk for lunch today",
    "I ate 1 saved portion of something for lunch today",
    "I ate one saved portion of Turkey wrap yesterday for lunch today"
  ]) assert.deepEqual(C.parseSavedPortionIntake(text), {unsupported:true}, text);
  assert.deepEqual(C.parseSavedPortionIntake("I ate 1 saved portion of Turkey wrap\nfor lunch today"), {unsupported:true});
});

test("locally recognizes just-eaten reports without assuming foods, plans, or negations", () => {
  assert.deepEqual(C.parseSavedPortionIntake("I just ate 1 saved portion of Turkey wrap for lunch today."),
    {foodName:"Turkey wrap",quantity:1,meal:"lunch",day:"today"});
  assert.deepEqual(C.parseSavedPortionIntake("I just ate three chicken wings for lunch today."), {unsupported:true});
  for(const text of [
    "I just ate no saved portions today.", "If I just ate 1 saved portion of Turkey wrap for lunch today",
    "I just ate 1 saved portion of Turkey wrap for lunch today?"
  ]) assert.deepEqual(C.parseSavedPortionIntake(text), {unsupported:true}, text);
  for(const text of ["I just ate nothing today.", "I just had a tough workout today.",
    "I just want to eat chicken wings for lunch.", "I just didn't eat the chicken wings."]) {
    assert.equal(C.parseSavedPortionIntake(text), null, text);
  }
});

test("Guided's written mixed check-in allows only one exact food and one workout snapshot", () => {
  const food="I ate 1 saved portion of Turkey wrap for lunch today";
  const remaining="What’s left in my workout?";
  const request={foodName:"Turkey wrap",quantity:1,meal:"lunch",day:"today"};
  assert.deepEqual(C.parseGuidedPortionSnapshot(food+"; "+remaining),{request});
  assert.deepEqual(C.parseGuidedPortionSnapshot(remaining+"; "+food),{request});
  assert.equal(C.parseGuidedPortionSnapshot(food),null);
  assert.equal(C.parseGuidedPortionSnapshot(remaining),null);
  // Existing typed Coach and one-shot voice do not adopt the composite parser.
  assert.deepEqual(C.parseSavedPortionIntake(food+"; "+remaining),{unsupported:true});
  for(const text of [
    food+"; skip rest", food+"; "+remaining+"; add a set", food+"; "+food,
    remaining+"; Should I eat 1 saved portion of Turkey wrap for lunch today?",
    remaining+"; I ate 1 saved portion of Turkey wrap and an apple for lunch today",
    food+"; "+remaining+" and exit Coach", food+";\n"+remaining,
    remaining+"; "+food+" "+"x".repeat(120), "; "+food
  ]) assert.deepEqual(C.parseGuidedPortionSnapshot(text),{unsupported:true},text);
});

test("skipping one explicit set cannot fall through to generic tail trimming",()=>{
  assert.deepEqual(C.parseSkipWorkingSet("Skip set 2 of Barbell bench press today"),
    {scope:"current",mode:"ordinal",ordinal:2,exercise:"barbell bench press"});
  assert.deepEqual(C.parseSkipWorkingSet("Skip the final set of bench press"),
    {scope:"current",mode:"final",ordinal:null,exercise:"bench press"});
  assert.deepEqual(C.parseSkipWorkingSet("Hey Coach, skip the next working set only."),
    {scope:"current",mode:"next",ordinal:null,exercise:null});
  for(const words of ["Skip set 2", "Skip set 2 of bench press tomorrow", "Skip set 2 of bench press; start rest",
    "Skip the final set of bench press or dumbbell curl", "Skip set 49 of bench press",
    "Skip the last two sets of bench press", "Skip the next set only from now on"]){
    assert.deepEqual(C.parseSkipWorkingSet(words),{scope:"unsupported"},words);
    assert.equal(C.parseRemaining(words),null,words);
  }
  for(const words of ["Change my next Barbell bench press set to 125 lb",
    "Set only the next working set of Barbell bench press to 125 pounds in this workout",
    "Set the weight for my next set to 50 kg"]) {
    assert.equal(C.singleSetTargetEdit(words),"next",words);
    assert.equal(C.parseRemaining(words),null,words);
  }
  assert.equal(C.singleSetTargetEdit("What is the weight for my next set?"),null);
  assert.equal(C.singleSetTargetEdit("Change my remaining bench sets to 125 lb"),null);
  for(const words of ["Change only my last open Barbell bench press set to 125 lb in this workout",
    "Change my last Barbell bench press set to 125 lb"]) {
    assert.equal(C.singleSetTargetEdit(words),"last",words);
    assert.equal(C.parseRemaining(words),null,words);
  }
  const history="Yesterday on my last bench press set, I did 125 pounds for 8 reps, not 135.";
  assert.equal(C.singleSetTargetEdit(history),null);
  assert.equal(C.parseHistoryCorrection(history).set,-1);
  assert.equal(C.singleSetTargetEdit("What did I log for my last set?"),null);
  for(const words of ["Change my last two bench sets to 125 lb",
    "Change my last bench press set to 125 lb from my last workout",
    "Change my next two bench sets to 125 lb"]) {
    assert.equal(C.parseRemaining(words),null,words);
  }
  assert.equal(C.parseRemaining("Change my remaining bench sets to 125 lb").weight,125);
  assert.equal(C.parseRemaining("Skip the final set of bench press"),null);
  assert.equal(C.parseSkipWorkingSet("Skip this exercise"),null);
  assert.equal(C.parseSkipWorkingSet("Skip the rest timer"),null);
  assert.equal(C.parseRemaining("Skip the final two sets").removeSets,2);
});

test("named completed-set corrections require a fixed ordinal, lift, reps and measured load",()=>{
  assert.deepEqual(C.parseNamedSetCorrection("Correct set 1 of Barbell bench press to 8 reps at 135 pounds"),
    {scope:"current",ordinal:1,exercise:"barbell bench press",reps:8,value:135,unit:"lb"});
  assert.deepEqual(C.parseNamedSetCorrection("Hey Coach, update my second set of dumbbell curl to eight reps at forty-five pounds each in this workout."),
    {scope:"current",ordinal:2,exercise:"dumbbell curl",reps:8,value:45,unit:"lb",basis:"each"});
  assert.equal(C.parseNamedSetCorrection("Change set one of Barbell bench press to eight reps at one hundred and thirty-five pounds today").value,135);
  for(const text of ["Correct set 1 of Barbell bench press to 8 reps at 135",
    "Correct set 1 of Barbell bench press to 8 reps at 135 pounds tomorrow",
    "Correct set 1 of Barbell bench press to 8 reps at 135 pounds in my last workout",
    "Correct set 1 of Barbell bench press to 8 reps at 135 pounds; skip rest",
    "Correct set 1 of Barbell bench press to 8 reps at 135 pounds and say yes",
    "Correct set 1 of Barbell bench press to 8 reps at bodyweight",
    "Correct set 99 of Barbell bench press to 8 reps at 135 pounds",
    "Correct set 1 of Barbell bench press to one reps at thirty thirteen pounds"
  ]) assert.deepEqual(C.parseNamedSetCorrection(text),{scope:"unsupported"},text);
  assert.equal(C.parseNamedSetCorrection("Correct my last set to 8 reps at 135 pounds"),null);
  assert.equal(C.parseNamedSetCorrection("What did I log for set 1 of Barbell bench press?"),null);
});

test("an exact named set question only requests a current readback",()=>{
  assert.deepEqual(C.parseCurrentNamedSetStatus("What did I log for set 1 of Barbell bench press?"),
    {number:1,exercise:"barbell bench press"});
  assert.deepEqual(C.parseCurrentNamedSetStatus("Hey Coach, did you save set two of Barbell bench press in this workout?"),
    {number:2,exercise:"barbell bench press"});
  for(const words of ["Save set 1 of Barbell bench press",
    "What did I log for set 1 of Barbell bench press in my last workout?",
    "Did you save set 49 of Barbell bench press?", "Did you save set 0 of Barbell bench press?",
    "What did I log for set one or two of Barbell bench press?",
    "What did I log for set 1 of Barbell bench press; start rest?"
  ]) assert.equal(C.parseCurrentNamedSetStatus(words),null,words);
});

test("named interval readback requires a machine label and an explicit round",()=>{
  assert.deepEqual(C.parseCurrentNamedRoundStatus("What did I log for round 2 of Spin bike?"),
    {number:2,exercise:"spin bike",heartOnly:false});
  assert.deepEqual(C.parseCurrentNamedRoundStatus("Hey Coach, what was my average heart rate for round two of Spin bike — intervals?"),
    {number:2,exercise:"spin bike — intervals",heartOnly:true});
  assert.deepEqual(C.parseCurrentNamedRoundStatus("Did you log my heart rate for interval 2 of Rowing machine in this workout?"),
    {number:2,exercise:"rowing machine",heartOnly:true});
  for(const text of ["Log heart rate for round 2 of Spin bike", "What did I log for round 49 of Spin bike?",
    "What did I log for round 2 of Spin bike in my last workout?", "What did I log for round 2?",
    "What did I log for round 2 of Spin bike; pause this timer?"])
    assert.equal(C.parseCurrentNamedRoundStatus(text),null,text);
});

test("only an exact current or scheduled workout imperative can start Guided",()=>{
  for(const text of [
    "start my workout today",
    "start today’s workout",
    "begin my scheduled workout",
    "start today’s guided workout",
    "Coach, let’s start today’s workout",
    "Hey Coach, let’s start my workout.",
    "Let’s begin my guided workout now",
    "Hey, Coach: please begin the scheduled workout.",
    "Begin my guided workout for today, please!",
    "Please start the workout scheduled for today",
    "Okay Coach, start today’s workout now."
  ]) assert.deepEqual(C.parseStartTodayWorkout(text),{guided:true},text);
});

test("an explicit optional check-in skip only accompanies an exact launch today",()=>{
  for(const words of ["Start today’s workout and skip the check-in",
    "Hey Coach, let’s start my guided workout and skip today’s readiness check in.",
    "Begin my scheduled workout now and skip the optional readiness check-in"])
    assert.deepEqual(C.parseStartTodayWorkout(words),{guided:true,skipCheckIn:true},words);
  for(const words of ["Start tomorrow’s workout and skip the check-in",
    "Start today’s workout and skip the warm-up", "Start today’s workout and skip the check-in and log a set",
    "Start today’s workout; skip the check-in", "Will you start today’s workout and skip the check-in?",
    "Start today’s workout and skip the check-in next time", "Start today’s workout and skip the check-in if it opens",
    "Start today’s workout and don’t skip the check-in"])
    assert.equal(C.parseStartTodayWorkout(words),null,words);
});

test("questions, unsafe clauses, another date or multiple actions cannot start a workout",()=>{
  for(const text of [
    "", "  ", null, {}, "start", "start workout", "start my workout", "start guided coach",
    "let’s start", "let’s start my workout tomorrow", "let’s start my workout if I feel better",
    "start my warm-up today", "start the timer", "start my next workout", "start my scheduled workout tomorrow",
    "start the workout I missed yesterday", "begin yesterday’s workout", "start next Monday’s workout",
    "begin my workout later today", "start today’s workout at 6", "what’s my workout today?",
    "start today’s workout?", "could I start today’s workout", "can you start today’s workout?",
    "how do I start today’s workout?", "I might start my workout today", "I started today’s workout",
    "if I start my workout today", "I wish I could start today’s workout", "don't start today’s workout",
    "please don't start today’s workout", "start today’s workout despite the dizziness",
    "start today’s workout if my pain goes away", "start today’s workout and skip my warm-up",
    "start today’s workout with this plan", "start today’s workout. Start today’s workout",
    "start today’s workout; start a timer", "start today’s workout\nthen log a set",
    "start today’s workout, or tomorrow’s", "start. My workout today", "start today’s workout…",
    "start today’s workout please?", "start today’s workout " + "now ".repeat(40)
  ]) assert.equal(C.parseStartTodayWorkout(text),null,String(text));
});

test("explicit out-of-scope launches can get a local no-write reply without claiming workout advice",()=>{
  for(const text of [
    "Start tomorrow’s guided workout",
    "Coach, let’s begin Saturday’s workout",
    "Please start my scheduled workout tomorrow",
    "Start the workout scheduled for next Monday",
    "Begin my workout on November 23, 2026",
    "Start my workout on 2026-12-24",
    "Start my workout on 12/24/2026",
    "Begin yesterday’s workout",
    "Start the workout from last Tuesday",
    "Start my last workout",
    "Start the workout I missed yesterday",
    "Start the next scheduled workout",
    "Start a workout",
    "Start today’s blank workout",
    "Start today’s workout at 6",
    "Start a blank workout today",
    "Begin an unscheduled workout",
    "Start my workout",
    "Begin my workout later today"
  ]){
    assert.equal(C.parseStartTodayWorkout(text),null,text);
    assert.equal(C.isUnsupportedWorkoutStart(text),true,text);
  }
  for(const text of [
    "start", "start my warm-up today", "start today’s workout", "Coach, begin my scheduled workout",
    "How do I start tomorrow’s workout?", "Can you start my workout on Thursday?", "Begin my workout tomorrow?",
    "I want to start tomorrow’s guided workout", "Start tomorrow’s workout if my knee feels better",
    "Start tomorrow’s workout and skip all warm-ups", "Start the workout I missed yesterday and replace it",
    "Don’t start tomorrow’s workout", "Start the workout on a day that isn’t too hard",
    "Start my workout tomorrow; make changes to the plan", "Begin a workout if you think I should",
    "Start a quick workout for my shoulder pain", null, {}
  ]) assert.equal(C.isUnsupportedWorkoutStart(text),false,String(text));
});

test('explicit current phase bundle preserves each ordered routine in either order',()=>{
 const bike={id:'spin-bike-steady',minutes:4}, elliptical={id:'elliptical-steady',minutes:2}, rower={id:'rowing-machine-steady',minutes:3};
 const expected={routines:{warmup:[bike,elliptical],cooldown:[rower]}};
 assert.deepEqual(C.parseActivePhaseRoutineBundle("Set today’s warm-up sequence to 4 minutes stationary bike, then 2 minutes elliptical; and set the cool-down sequence to 3 minutes rowing machine"),expected);
 assert.deepEqual(C.parseActivePhaseRoutineBundle("Set the cool-down sequence to 3 minutes rowing machine and set the warm-up sequence to 4 minutes stationary bike this workout only"),{routines:{warmup:[bike],cooldown:[rower]}});
 assert.deepEqual(C.parseActivePhaseRoutineBundle("Hey Coach, please change today's warm up sequence to stationary bike for four minutes, elliptical for two minutes; change my cool-down activity sequence to rowing machine for three minutes."),expected);
 assert.deepEqual(C.parseActivePhaseRoutineBundle("Set today's warm-up sequence to 4 minutes stationary bike and then 2 minutes elliptical and set the cool-down sequence to 3 minutes rowing machine"),expected);
 assert.deepEqual(C.parseActivePhaseRoutineBundle("Set the warm-up sequence to 4 minutes stationary bike; 2 minutes elliptical and make today's cooldown sequence as 3 minutes rowing machine"),expected);
});

test('phase bundle fails closed if incomplete, malformed, duplicated, or not explicitly current',()=>{
 const invalid={routines:null,invalid:true};
 for(const phrase of [
   "Set today’s warm-up sequence to 4 minutes stationary bike; set the cool-down sequence",
   "Set today’s warm-up sequence; set the cool-down sequence to 3 minutes rowing machine",
   "Set the warm-up sequence to 4 minutes stationary bike; set the cool-down sequence to rowing machine today only",
   "Set today's warm-up sequence to 4 minutes stationary bike; set the cool-down sequence to 10 seconds elliptical",
   "Set today's warm-up sequence to 4 minutes stationary bike and 2 minutes elliptical; set the cool-down sequence to 3 minutes rowing machine; change the warm-up sequence to 5 minutes elliptical",
   "Set today's warm-up sequence to 4 minutes stationary bike; set the cool-down sequence to 3 minutes rowing machine and delete my workout",
 ]) assert.deepEqual(C.parseActivePhaseRoutineBundle(phrase),invalid,phrase);
 for(const phrase of [
   "Should I set today's warm-up sequence to 4 minutes stationary bike and set the cool-down sequence to 3 minutes rowing machine?",
   "Don't set today's warm-up sequence to 4 minutes stationary bike and set the cool-down sequence to 3 minutes rowing machine.",
   "Set the warm-up sequence to 4 minutes stationary bike and set the cool-down sequence to 3 minutes rowing machine",
   "Set today's warm-up sequence to 4 minutes stationary bike and set the cool-down sequence to 3 minutes rowing machine moving forward",
   "Set today's warm-up sequence to 4 minutes stationary bike and set the cool-down sequence to 3 minutes rowing machine tomorrow",
   "Set Monday's warm-up sequence to 4 minutes stationary bike and set today's cool-down sequence to 3 minutes rowing machine",
   "Set today's warm-up sequence to 4 minutes stationary bike and set Monday's cool-down sequence to 3 minutes rowing machine",
   "Set today's warm-up sequence to 4 minutes stationary bike and then 2 minutes elliptical",
 ]) assert.equal(C.parseActivePhaseRoutineBundle(phrase),null,phrase);
});

test('future paired phase request has one explicit recurring weekday in either order',()=>{
 const warmup=[{id:'spin-bike-steady',minutes:4},{id:'elliptical-steady',minutes:2}];
 const cooldown=[{id:'rowing-machine-steady',minutes:3},{id:'spin-bike-steady',minutes:2}];
 const expected={weekday:1,routines:{warmup,cooldown}};
 for(const phrase of [
   "Set Monday’s warm-up sequence to 4 minutes stationary bike then 2 minutes elliptical; and set the cool-down sequence to 3 minutes rowing machine then 2 minutes stationary bike going forward",
   "Set the cool-down sequence to 3 minutes rowing machine, 2 minutes stationary bike and set Monday's warm-up sequence to 4 minutes stationary bike and then 2 minutes elliptical moving forward",
   "Hey Coach, change Monday's cool-down sequence to 3 minutes rowing machine and 2 minutes stationary bike; set Monday's warm-up sequence to 4 minutes stationary bike; 2 minutes elliptical from now on."
 ]) assert.deepEqual(C.parseFuturePhaseRoutineBundle(phrase),expected,phrase);
 for(const phrase of [
   "Don't set Monday's warm-up sequence to 4 minutes stationary bike and set the cooldown sequence to 3 minutes rowing machine going forward",
   "Set today's warm-up sequence to 4 minutes stationary bike and set Monday's cooldown sequence to 3 minutes rowing machine going forward",
   "Set Monday's warm-up sequence to 4 minutes stationary bike and set today's cooldown sequence to 3 minutes rowing machine going forward",
   "Set Monday's warm-up sequence to 4 minutes stationary bike and set Tuesday's cooldown sequence to 3 minutes rowing machine going forward",
   "Set Monday's warm-up sequence to 4 minutes stationary bike today only and set Monday's cooldown sequence to 3 minutes rowing machine going forward",
   "Set Monday's warm-up sequence to 4 minutes stationary bike going forward and set Monday's cooldown sequence to 3 minutes rowing machine going forward",
   "Set the warm-up sequence to 4 minutes stationary bike and set the cooldown sequence to 3 minutes rowing machine going forward",
   "Set Monday's warm-up sequence to 4 minutes stationary bike and 2 minutes elliptical going forward",
 ]) assert.equal(C.parseFuturePhaseRoutineBundle(phrase),null,phrase);
 for(const phrase of [
   "Set Monday's warm-up sequence and set the cooldown sequence to 3 minutes rowing machine going forward",
   "Set Monday's warm-up sequence to 4 minutes stationary bike and set the cooldown sequence to 3 seconds rowing machine from now on",
   "Set Monday's warm-up sequence to 4 minutes stationary bike and set the cooldown sequence to 3 minutes rowing machine; change the warm-up sequence to 5 minutes elliptical moving forward",
 ]) assert.deepEqual(C.parseFuturePhaseRoutineBundle(phrase),{weekday:1,routines:null,invalid:true},phrase);
});

test('future paired phase planning validates both, keeps unchanged blocks intact and reports exact changed weeks',()=>{
 const P=require('../public/workout-phases.js');
 const bike={id:'spin-bike-steady',minutes:4},elliptical={id:'elliptical-steady',minutes:2},rower={id:'rowing-machine-steady',minutes:3};
 const routines={warmup:[bike,elliptical],cooldown:[rower,bike]};
 const input={weekday:1,firstWeek:2,routines,readRoutine:P.readRoutine,routineText:P.routineText};
 const monday={dow:1,name:'Monday',items:[{kind:'strength',id:'spare'}],
   phaseRoutines:{version:1,warmup:routines.warmup,cooldown:[bike,rower],metadata:'preserved'},phaseTargets:{version:1,warmup:4}};
 const tuesday={...monday,dow:2,name:'Tuesday'};
 const noChange={...monday,phaseRoutines:{version:1,...routines}};
 const rest={...monday,items:[{kind:'rest'},{kind:'warmup'}]};
 const template=(weeks,days)=>({weeks,days,name:'Block'});
 const p={id:'training',weeksTotal:10,blocks:[
   template([1,2,3],[monday,tuesday]),template([4],[noChange,tuesday]),template([5],[tuesday]),
   template([6],[rest,tuesday]),template([7,8],[noChange,tuesday])]};
 const original=structuredClone(p);
 const result=C.planFuturePhaseRoutineBundle(p,input);
 assert.deepEqual(result.weeks,[2,3]);
 assert.equal(result.count,2);
 assert.deepEqual(result.next.blocks[0],template([1],[monday,tuesday]));
 assert.deepEqual(result.next.blocks[1].days[0],{...monday,phaseRoutines:{...monday.phaseRoutines,...routines}});
 assert.deepEqual(result.next.blocks[1].days[1],tuesday);
 assert.deepEqual(result.next.blocks.slice(2),original.blocks.slice(1));
 assert.deepEqual(result.rows.map(row=>row.label),["Monday · Warm-up","Monday · Cool-down"]);
 assert.equal(result.rows[0].before,result.rows[0].after);
 assert.notEqual(result.rows[1].before,result.rows[1].after);
 assert.deepEqual(p,original);
 assert.ok(C.planFuturePhaseRoutineBundle(p,{...input,routines:{...routines,cooldown:[rower,rower]}}).invalid);
 assert.ok(C.planFuturePhaseRoutineBundle(p,{...input,firstWeek:11}).invalid);
 assert.ok(C.planFuturePhaseRoutineBundle(result.next,input).invalid);
 assert.match(C.planFuturePhaseRoutineBundle({...p,blocks:[...p.blocks,template([7],[monday])]},input).invalid,/overlap/);
 const duplicate=p.blocks.map((block,i)=>i===2?template([5],[monday,monday,tuesday]):block);
 assert.match(C.planFuturePhaseRoutineBundle({...p,blocks:duplicate},input).invalid,/More than one workout/);
 assert.deepEqual(p,original);
});

test('an unscoped explicit two-phase bundle preserves both sequences for one scope question',()=>{
 const bike={id:'spin-bike-steady',minutes:5},row={id:'rowing-machine-steady',minutes:2};
 const expected={routines:{warmup:[bike,row],cooldown:[{...row,minutes:3},{...bike,minutes:2}]}};
 for(const phrase of [
   "Change my warm-up sequence to five minutes stationary bike then two minutes rowing machine; and set my cool-down sequence to three minutes rowing machine then two minutes stationary bike",
   "Coach, can you set the cool-down sequence to 3 minutes rowing machine, 2 minutes stationary bike and set the warm-up sequence to 5 minutes stationary bike, 2 minutes rowing machine?",
 ]) assert.deepEqual(C.parseUnscopedPhaseRoutineBundle(phrase),expected,phrase);
 for(const phrase of [
   "Set the warm-up sequence to 5 minutes stationary bike; and set the cool-down sequence",
   "Set the warm-up sequence to 5 minutes stationary bike; set the cool-down sequence to 3 seconds rowing machine",
   "Set the warm-up sequence to 5 minutes stationary bike; set the cool-down sequence to 2.5 minutes rowing machine",
   "Set the warm-up sequence to 5 minutes stationary bike; set the cool-down sequence to 3 minutes rowing machine; change the warm-up sequence to 2 minutes elliptical",
 ]) assert.deepEqual(C.parseUnscopedPhaseRoutineBundle(phrase),{routines:null,invalid:true},phrase);
});

test('scope clarification never strips date, recurrent, conditional or negated context',()=>{
 const base="Set the warm-up sequence to 5 minutes stationary bike and set the cool-down sequence to 3 minutes rowing machine";
 for(const phrase of [
   base.replace('the warm-up',"today's warm-up"),
   base.replace('the cool-down',"Monday's cool-down")+' going forward',
   base.replace('the warm-up',"today's warm-up")+' from now on',
   base+' this workout only',base+' for the current session',base+' today',base+' tomorrow',
   base+' for Wed.',base+' for November 12',base+' for Dec. 12',base+' on 2026-12-09',base+' on 12/09',base+' on the 12th',
   base+' on all recurring workouts',base+' if my knee feels better',base+' unless I skip training',
   base+' but not the cool-down',
   "Don't "+base,"Should I "+base,"If the bike is free, "+base,
   "Set the warm-up sequence to 5 minutes bike and elliptical",
 ]) assert.equal(C.parseUnscopedPhaseRoutineBundle(phrase),null,phrase);
});

test("exact early-stop duration is reserved for automatic cardio exercise feedback",()=>{
 for(const words of ["I stopped four minutes early.","I stopped 4 minutes early","I stopped one minute early!",
    "I stopped forty-two minutes early","I stopped sixty minutes early"]){
   assert.equal(C.automaticCardioEarlyReply(words),true,words);
   assert.equal(C.automaticEffortReply(words,"cardio-exercise"),true,words);
   for(const scope of [undefined,"set","exercise"])assert.equal(C.automaticEffortReply(words,scope),false,words);
 }
 for(const words of ["I stopped after six minutes","I stopped four minutes early because I got a call",
    "I stopped four minutes early, and log a set","I stopped four minutes early but my knee hurts",
    "I stopped four minutes early?","Did I stop four minutes early?","I stopped, four minutes early",
    "I stopped 2.5 minutes early","I stopped zero minutes early","I stopped sixty-one minutes early",
    "I stopped twenty twelve minutes early","I stopped\nfour minutes early","She stopped four minutes early"]){
   assert.equal(C.automaticCardioEarlyReply(words),false,words);
   assert.equal(C.automaticEffortReply(words,"cardio-exercise"),false,words);
 }
 assert.equal(C.automaticEffortReply("This exercise felt good","cardio-exercise"),true);
 assert.equal(C.automaticEffortReply("This set felt good","cardio-exercise"),false);
 assert.equal(C.automaticEffortReply("I stopped because my grip slipped","cardio-exercise"),true);
 assert.equal(C.automaticCardioEarlyReply("I stopped because my grip slipped"),false);
});

test("an explicit reopen or resume names only the in-progress workout",()=>{
 for(const words of ["Resume my workout","Continue my current workout","Take me back to my workout",
   "Coach, reopen the active workout please.", "Hey Coach, please resume this workout!",
   "Go back to my current workout now","Let's continue my in-progress workout"])
   assert.equal(C.parseResumeActiveWorkout(words),true,words);
 for(const words of ["Resume","Continue", "Start my workout today", "Resume my music", "Continue my cardio",
   "Resume my rest timer", "Resume the cardio interval", "Resume my next workout", "Resume my scheduled workout today",
   "Resume my last workout", "Continue tomorrow’s workout", "Continue my current workout after lunch",
   "Can you resume my workout?", "Should I continue my workout?", "Resume my workout?",
   "Resume my workout and skip rest", "Resume my workout. Log six reps", "Resume my workout\nCancel",
   "Don't resume my workout", "Edit my current workout", "Confirm", null, {}])
   assert.equal(C.parseResumeActiveWorkout(words),false,String(words));
 assert.deepEqual(C.parseStartTodayWorkout("Start my workout today"),{guided:true});
 assert.equal(C.parseStartTodayWorkout("Resume my workout"),null);
});

test("named recurring cardio split binds one weekday without guessing or changing one-off scopes",()=>{
  const machines=["elliptical-steady","spin-bike-steady","rowing-machine-steady"], parts="elliptical, bike, and row machine";
  for(const text of [`Split Monday’s elliptical block into ${parts} going forward.`,`Split elliptical into ${parts} on Mondays going forward`]){
    const parsed=C.parseCardioSplit(text);
    assert.equal(parsed.scope,"program",text);assert.equal(parsed.workoutWeekday,1,text);
    assert.equal(parsed.invalidScope,false,text);assert.equal(parsed.splitScope,"future",text);
    assert.equal(parsed.split.error,"",text);assert.deepEqual(parsed.split.segments.map(x=>x.exId),machines,text);
  }
  const timed=C.parseCardioSplit("Split Monday’s 20-minute elliptical block into 5-minute elliptical, 10-minute bike, and 5-minute row machine going forward");
  assert.equal(timed.workoutWeekday,1);assert.deepEqual(timed.split.segments.map(x=>x.seconds),[300,600,300]);
  for(const text of [`Split elliptical into ${parts} for future workouts only`,`Split elliptical into ${parts} for all future workouts`,
    `Split Monday’s elliptical into ${parts} on Tuesdays going forward`,`Split Monday’s elliptical into ${parts} today and going forward`]){
    const parsed=C.parseCardioSplit(text);assert.equal(parsed.scope,"program",text);
    assert.equal(parsed.invalidScope,true,text);assert.equal(parsed.workoutWeekday,null,text);
  }
  for(const [ending,scope,splitScope] of [["today only","current","once"],["tomorrow only","tomorrow","once"],["going forward","current","future"],["","current",null]]){
    const parsed=C.parseCardioSplit(`Split elliptical into ${parts} ${ending}`);
    assert.equal(parsed.scope,scope);assert.equal(parsed.splitScope,splitScope);
  }
});

test("equipment cap requires an exact, nonconflicting scope when qualified",()=>{
  const claim="Coach, my leg press only goes up to 250 pounds";
  const base={exercise:"leg press",cap:250,unit:"lb",home:false};
  assert.deepEqual(C.parseEquipmentCap(`${claim}. Adjust my workout.`),base);
  for(const scope of ["this workout only","for today only","adjust my workout only for this workout","just this workout","adjust this workout","adjust today’s workout","use it for today"]){
    assert.deepEqual(C.parseEquipmentCap(`${claim}; ${scope}.`),{...base,capScope:"active"},scope);
  }
  assert.deepEqual(C.parseEquipmentCap(`${claim}. Remember this at Home for future workouts only.`),
    {...base,home:true,capScope:"gym",gymName:"home"});
  const homeClaim="My home leg press only goes up to 250 pounds";
  assert.deepEqual(C.parseEquipmentCap(homeClaim+"; adjust this workout only, don’t save it to the gym"),
    {...base,home:true,capScope:"active"});
  assert.deepEqual(C.parseEquipmentCap(homeClaim+"; remember the limit at Home for future workouts only"),
    {...base,home:true,capScope:"gym",gymName:"home"});
  assert.deepEqual(C.parseEquipmentCap(`${claim}, and remember it at Northside Barbell for future workouts only`),
    {...base,capScope:"gym",gymName:"northside barbell"});
  for(const suffix of [
    "remember this for future workouts only","remember this at Home","future workouts only",
    "today only, and remember this at Home for future workouts only",
    "remember this at Home or Northside for future workouts only","remember this here for future workouts only",
    "remember this at Home for future workouts only, then alter today's workout","tomorrow only",
    "if I train there, this workout only","this workout only?",
    "this workout only or tomorrow only","don’t adjust this workout only","do not use it for today",
    "adjust this workout and remove squats","adjust today’s workout for all gyms","use it for today and reuse it tomorrow",
    "adjust this workout only, don’t save it to the gym or restore the program",
  ])assert.equal(C.parseEquipmentCap(`${claim}; ${suffix}`)?.capScope,"invalid",suffix);
  assert.equal(C.parseEquipmentCap("How do I set a machine limit for future workouts?"),null);
});

test("named cap words require one exact unit-bound measurement and one explicit scope",()=>{
  const lead="My home leg press only goes up to ";
  const today="; use slower reps for this workout only";
  const base={exercise:"leg press",cap:250,unit:"lb",home:true};
  for(const amount of ["250 pounds","two hundred fifty pounds","two hundred and fifty pounds","two hundred fifty lbs"])
    assert.deepEqual(C.parseEquipmentCap(lead+amount+today),{...base,capScope:"active",capStrategy:"reps"},amount);
  assert.deepEqual(C.parseEquipmentCap(lead+"one hundred ten kilograms; remember the limit at Home for future workouts only"),
    {...base,cap:110,unit:"kg",capScope:"gym",gymName:"home"});
  for(const amount of [
    "two hundred fifty","about two hundred fifty pounds","two hundred, fifty pounds","zero pounds",
    "two hundred fifty or three hundred pounds","200 and fifty pounds","200 or 250 pounds",
    "two hundred fifty pounds or three hundred pounds","250 pounds or 300 pounds","two hundred fifty ounces",
  ])assert.equal(C.parseEquipmentCap(lead+amount+today)?.invalidAmount,true,amount);
  assert.equal(C.parseEquipmentCap(lead+"two hundred fifty pounds")?.invalidAmount,true);
  assert.equal(C.parseEquipmentCap(lead+"two hundred fifty pounds; this workout only and remember it at Home for future workouts only")?.capScope,"invalid");
});

test("a much lower gym cap never promises unilateral equivalence or exceeding half the old load",()=>{
  const standard=LIB.find(row=>row.id==="leg-press-standard-stance"), single=LIB.find(row=>row.id==="single-leg-leg-press");
  const result=C.planEquipmentCap({exercise:standard,weight:350,reps:6,sets:2,unit:"lb",cap:130,goal:"strength"},[single]);
  const one=result.options.find(row=>row.id==="unilateral");
  assert.equal(one.weight,130);
  assert.match(one.why,/may not feel like your usual bilateral load/);
  assert.doesNotMatch(one.why,/above half|heavy enough|same effort/);
});

test("equipment limit adaptation picks one exact known option only for an active workout",()=>{
  const lead="My home leg press only goes up to 250 pounds; ";
  const active={exercise:"leg press",cap:250,unit:"lb",home:true,capScope:"active"};
  for(const [tail,strategy] of [
    ["use slower reps for this workout only","reps"],
    ["use the slower-rep option for today only","reps"],
    ["use the one-sided option for this workout only","unilateral"],
    ["use the unilateral option only for today","unilateral"],
  ])assert.deepEqual(C.parseEquipmentCap(lead+tail),{...active,capStrategy:strategy},tail);
  assert.deepEqual(C.parseEquipmentCap(lead+"use the single-leg option for this workout only"),{...active,capStrategy:"unilateral",capSide:"leg"});
  assert.deepEqual(C.parseEquipmentCap(lead+"adjust this workout only"),active);
  for(const tail of [
    "use slower reps","use the unilateral option",
    "if it feels easy use slower reps for this workout only",
    "don’t use slower reps for this workout only",
    "use slower reps or the single-leg option for this workout only",
    "use slower reps and the unilateral option for this workout only",
    "use a faster option for this workout only",
    "use the single-leg option for future workouts only",
    "use slower reps for this workout only and remember this at Home for future workouts only",
    "use slower reps for this workout only and double the weight",
  ])assert.deepEqual(C.parseEquipmentCap(lead+tail),{...active,capScope:"invalid"},tail);
});

test("named round distance is an exact readback intent, not part of the generic report",()=>{
  const distance=(number,exercise)=>({number,exercise,heartOnly:false,distanceOnly:true});
  assert.deepEqual(C.parseCurrentNamedRoundStatus("What distance did I log for round 2 of Spin bike?"),distance(2,"spin bike"));
  assert.deepEqual(C.parseCurrentNamedRoundStatus("Did you save my distance for round 2 of Spin bike?"),distance(2,"spin bike"));
  assert.deepEqual(C.parseCurrentNamedRoundStatus("What was my recorded distance for interval 2 on Spin bike?"),distance(2,"spin bike"));
  assert.deepEqual(C.parseCurrentNamedRoundStatus("Hey Coach, what was the logged distance for interval round three on Rowing machine in this workout?"),distance(3,"rowing machine"));
  assert.deepEqual(C.parseCurrentNamedRoundStatus("What did I log for round 2 of Spin bike?"),{number:2,exercise:"spin bike",heartOnly:false});
  for(const words of [
    "What distance should I log for round 2 of Spin bike?",
    "What was my distance for Spin bike?",
    "What distance did I log for round 2?",
    "What distance did I log for round 2 on that machine?",
    "What distance did I log for round 0 of Spin bike?",
    "What distance did I log for round 49 of Spin bike?",
    "What distance did I log for round 2 of Spin bike yesterday?",
    "Did you save my distance for round 2 of Spin bike yesterday?",
    "Did you save my distance for round 2 of Spin bike and show calories?",
    "What distance did I log for round 2 of Spin bike and show calories?",
    "What distance did I log for round 2 of Spin bike. Explain?",
    "What distance did I log for round 2 of Spin bike; pause the timer?",
  ])assert.equal(C.parseCurrentNamedRoundStatus(words),null,words);
});

test("cardio split keeps an exact source-minute qualifier separate from all destination times",()=>{
  const parts="5-minute elliptical, 10-minute bike, and 5-minute row machine";
  for(const [head,ending,scope] of [
    ["the 20-minute elliptical block","this workout only","current"],
    ["the 20‑minute elliptical block","this workout only","current"],
    ["the 20 minute elliptical block","tomorrow only","tomorrow"],
    ["the twenty-minute elliptical block","this workout only","current"],
    ["the twenty minute elliptical block","tomorrow only","tomorrow"],
    ["Monday’s twenty-minute elliptical block","going forward","program"],
    ["Monday’s 20‑minute elliptical block","going forward","program"],
    ["Monday’s 20 minute elliptical block","going forward","program"],
  ]){
    const parsed=C.parseCardioSplit(`Split ${head} into ${parts} ${ending}`);
    assert.equal(parsed.scope,scope);
    if(scope==="program"){
      assert.equal(parsed.workoutWeekday,1);
      assert.equal(parsed.invalidScope,false);
    }
    assert.equal(parsed.sourceSeconds,1200);
    assert.equal(parsed.split.error,"");
    assert.deepEqual(parsed.split.segments.map(x=>x.seconds),[300,600,300]);
  }
  for(const [duration,seconds] of [["twenty-five",1500],["one hundred and eighty",10800]]){
    const parsed=C.parseCardioSplit(`Split the ${duration}-minute elliptical block into ${parts} this workout only`);
    assert.equal(parsed.sourceSeconds,seconds);
    assert.equal(parsed.split.error,"");
  }
  const unqualified=C.parseCardioSplit(`Split the elliptical into ${parts} this workout only`);
  assert.equal(Object.hasOwn(unqualified,"sourceSeconds"),false);
  assert.deepEqual(unqualified.split.segments.map(x=>x.seconds),[300,600,300]);
  for(const source of [
    "0-minute elliptical","181-minute elliptical","1.5-minute elliptical","-20-minute elliptical",
    "twenty to thirty minute elliptical","twenty minutes or thirty minutes elliptical",
    "a twenty minute elliptical","one hundred eighty-one minute elliptical","zero-minute elliptical",
    "twenty-second elliptical","twenty-minute elliptical block and bike",
    "20 to 30 minute elliptical","20‑minute‑ish elliptical","20-second elliptical",
    "20-minute elliptical for another 10 minutes","elliptical for 20 minutes","20. minute elliptical","20min elliptical","20m elliptical",
  ]){
    const parsed=C.parseCardioSplit(`Split the ${source} into elliptical, bike and row machine this workout only`);
    assert.match(parsed.split.error,/exact source block length/,source);
    assert.equal(Object.hasOwn(parsed,"sourceSeconds"),false,source);
  }
  assert.match(C.parseCardioSplit("Split the 20-minute elliptical block into elliptical and bike today and going forward").split.error,/Choose either/);
});


test("cardio split distinguishes local calendar today, explicit current workout, and unresolved weekday",()=>{
  const machines="elliptical, bike, and row machine";
  const head="Split the 20-minute elliptical block into ";
  for(const phrase of [head+machines+" today only",head+machines+" today",head+machines+" just today",`Split today’s 20-minute elliptical block into ${machines}`]){
    const actual=C.parseCardioSplit(phrase);
    assert.equal(actual.calendarToday,true,phrase);
    assert.equal(actual.scope,"current",phrase);
    assert.equal(actual.splitScope,"once",phrase);
    assert.equal(actual.sourceSeconds,1200,phrase);
    assert.equal(actual.split.error,"",phrase);
  }
  assert.equal(C.parseCardioSplit(head+machines+" in this workout only").calendarToday,undefined);
  assert.equal(C.parseCardioSplit(head+machines+" tomorrow only").scope,"tomorrow");
  assert.equal(C.parseCardioSplit(head+machines+" for today and tomorrow only").scope,"date");
  assert.equal(C.parseCardioSplit(`Split Monday’s elliptical block into ${machines}`).scope,"date");
  assert.equal(C.parseCardioSplit(`Split Monday’s elliptical block into ${machines} going forward`).scope,"program");
});

test("explicit in-this-workout cardio split keeps words out of the last segment",()=>{
  const plan=C.parseCardioSplit("Split the 20-minute elliptical block into elliptical, bike, and row machine in this workout only");
  assert.equal(plan.sourceSeconds,1200);
  assert.equal(plan.splitScope,"once");
  assert.equal(plan.split.error,"");
  assert.equal(plan.split.segments.at(-1).exId,"rowing-machine-steady");
});

test("recorded reps, load, or reserve can be requested for one exact named active set",()=>{
  for(const [text,metric,exercise] of [
    ["How many reps in reserve did I record for set 2 of Barbell bench press?","rir","barbell bench press"],
    ["Hey Coach, what was my saved RIR on set two of Barbell bench press in this workout?","rir","barbell bench press"],
    ["What weight did I log for set 2 of Barbell bench press?","load","barbell bench press"],
    ["What was the recorded load on set 2 of Clean and press?","load","clean and press"],
    ["How many reps did I record for set 2 of Barbell bench press?","reps","barbell bench press"],
    ["How many reps were saved for set 2 of Barbell bench press?","reps","barbell bench press"],
  ])assert.deepEqual(C.parseCurrentNamedSetStatus(text),{number:2,exercise,metric},text);
  assert.deepEqual(C.parseCurrentNamedSetStatus("What did I log for set 2 of Barbell bench press?"),
    {number:2,exercise:"barbell bench press"});
  for(const text of [
    "How many reps should I do for set 2 of Barbell bench press?",
    "How much weight should I use for set 2 of Barbell bench press?",
    "Log 2 RIR for set 2 of Barbell bench press",
    "How many reps did I log?",
    "How many reps did I log for set 2?",
    "How many reps did I log for set 49 of Barbell bench press?",
    "What load did I record for set 2 of Barbell bench press yesterday?",
    "What load did I record for set 2 of Barbell bench press and show the whole plan?",
    "What load did I record for set 2 of Barbell bench press. Change it?",
  ])assert.equal(C.parseCurrentNamedSetStatus(text),null,text);
});

test("read the existing next-set prescription rather than a timer, result or advice",()=>{
  for(const [text,metric] of [
    ["What are the prescribed reps and rest for my next set?","both"],
    ["What are the reps and rest for my next set?","both"],
    ["How many reps for the next set?","reps"],
    ["What is my rest after the next lifting set?","rest"],
    ["Hey Coach, what rest time and reps are planned for my next working set?","both"],
    ["What's my planned rest after the next set?","rest"],
    ["How much rest is planned after my next lifting set in this workout?","rest"],
    ["How many reps are prescribed for my next set?","reps"],
    ["What is the prescribed rep target for the next working set?","reps"],
    ["What plates do I need for my next set?","plates"],
    ["Hey Coach, which plates go on each side for the next lifting set?","plates"],
    ["How long do I rest after my next set?", "rest"],
    ["How long is my rest after the next lifting set?", "rest"],
    ["What weight is set for my next set?", "load"],
    ["What's the planned weight for the next lifting set?", "load"],
    ["What weight did I enter for my next set?", "load"],
  ])assert.deepEqual(C.parseNextSetTargets(text),{metric},text);
  for(const text of [
    "What's next?", "How much rest is left?", "What exercise comes after this one?",
    "How many reps did I log in my next set?", "What reps should I do for my next set?",
    "What rest would you suggest after my next set?", "What are the prescribed reps after my next set?",
    "What was the prescribed rest for my last set?", "What is the prescribed rest for my next set tomorrow?",
    "What is the prescribed rest for my next set, and start it?", "Set the planned rest for my next set to 90 seconds",
    "What are the prescribed reps and rest for my next set? Make it longer.",
    "What plates do I need for my next set and change the weight?",
    "Which plates go on each side for 225 pounds?",
    "What plates do I need for my last set?",
    "How long do I rest after my next set and start a timer",
    "How long do I rest after my next set tomorrow",
    "What weight should I lift for my next set?",
    "What's the planned weight for my next set and change it",
  ])assert.equal(C.parseNextSetTargets(text),null,text);
});

test("private written set note intent requires one exact named numbered active set",()=>{
  for(const [question,exercise,number] of [
    ["Show the saved note for set 2 of Barbell bench press","barbell bench press",2],
    ["What note did I save for my second set of Barbell bench press?","barbell bench press",2],
    ["What did I say about set 2 of Barbell bench press?","barbell bench press",2],
    ["Hey Coach, open the private note on set number six of Clean and press in this workout.","clean and press",6],
    ["What did I write about my fifth set of Dumbbell row during my current workout?","dumbbell row",5],
  ])assert.deepEqual(C.parseNamedSavedSetNote(question),{number,exercise},question);
  for(const question of [
    "What did I log for set 2 of Barbell bench press?",
    "Show the note for my last set", "Show the note for set 2",
    "Show the note for set 2 of Barbell bench press in my last workout",
    "Show the note for set 2 of Barbell bench press tomorrow",
    "Show the note for set 49 of Barbell bench press",
    "Read aloud my note for set 2 of Barbell bench press",
    "Share my note for set 2 of Barbell bench press",
    "Edit the note for set 2 of Barbell bench press",
    "Show the note for set 2 of Barbell bench press and share it",
    "Show the note for set 2 of Barbell bench press. Then show the plan.",
    "Show the note for set 2 or 3 of Barbell bench press",
  ])assert.equal(C.parseNamedSavedSetNote(question),null,question);
});

test("unsupported numbered private note reads remain local without authorizing display or mutation",()=>{
  for(const question of [
    "Read aloud my note for set 2 of Barbell bench press",
    "Please read my saved note out loud for my second set of Barbell bench press",
    "Show me the note for set 2 of Barbell bench press in my last workout",
    "Show the note for set 2 of Barbell bench press and share it",
    "What did I write about my seventh set of Barbell bench press?",
    "Open the note for set 49 of Barbell bench press",
    "Show the note for set 2 or 3 of Barbell bench press",
    "Show the note for set 2",
  ]){
    assert.equal(C.isNamedSetNoteReadRequest(question),true,question);
    assert.equal(C.parseNamedSavedSetNote(question),null,question);
  }
  assert.equal(C.isNamedSetNoteReadRequest("Show the saved note for set 2 of Barbell bench press"),true);
  for(const question of [
    "Log a note for set 2 of Barbell bench press",
    "Edit the note for set 2 of Barbell bench press",
    "Delete my note on the second set of Barbell bench press",
    "Save my written note for set 2 of Barbell bench press",
    "What did I log for set 2 of Barbell bench press?",
    "Show the note for my last set",
  ])assert.equal(C.isNamedSetNoteReadRequest(question),false,question);
});

test("sparse bilateral History corrections select verified original labels instead of compacted indices", () => {
  const day = bench("sparse", NOW - DAY, [[135,8],[140,7]]);
  const [lift,bike] = day.exercises;
  const mark = (row,n) => ({...row,recordedPosition:{position:n,working:n,shared:n,csv:n}});
  lift.sets = lift.sets.map((row,i) => mark(row,i+2));
  bike.sets = [2,3].map(n => mark({...bike.sets[0],id:"cardio"+n,interval:{work:30,recovery:60}},n));
  const verify = e => e.sets.map(row => String(row.recordedPosition.working));
  const plan = (request, verifier=verify) => C.planHistoryCorrection([day], request, LIB, NOW, verifier);
  const req = {daysAgo:1,exercise:"barbell bench press",weight:145,unit:"lb",reps:9};
  for (const set of [1,4,undefined]) assert.equal(plan({...req,set}).historyCorrectionNoWrite,true);
  assert.equal(C.planHistoryCorrection([day],{...req,set:2},LIB,NOW).historyCorrectionNoWrite,true);
  assert.equal(plan({...req,set:2},() => null).historyCorrectionNoWrite,true);
  assert.equal(plan({...req,set:2},() => ["2","2"]).historyCorrectionNoWrite,true);
  assert.equal(plan({...req,set:2},() => ["A","3"]).historyCorrectionNoWrite,true);
  const first = plan({...req,set:2}).proposal;
  assert.equal(first.setIndex,0);
  assert.equal(first.rows[0].label,"Set 2");
  assert.match(first.confirm,/set 2\./);
  const last = plan({...req,set:-1}).proposal;
  assert.equal(last.setIndex,1);
  assert.equal(last.rows[0].label,"Set 3");
  assert.equal(plan({daysAgo:1,exercise:"barbell bench press",set:1,feedback:"Hard"}).historyCorrectionNoWrite,true);
  const feedback=plan({daysAgo:1,exercise:"barbell bench press",set:2,feedback:"Hard"}).proposal;
  assert.equal(feedback.setIndex,0);
  assert.equal(feedback.rows[0].label,"Set 2 feedback");
  assert.equal(plan({daysAgo:1,exercise:"barbell bench press",feedback:"Hard"},() => null).proposal.setIndex,null);
  const cardio = {daysAgo:1,exercise:"treadmill run",heartRate:152};
  assert.equal(plan({...cardio,set:1}).historyCorrectionNoWrite,true);
  const secondRound = plan({...cardio,set:2}).proposal;
  assert.equal(secondRound.setIndex,0);
  assert.match(secondRound.title,/round 2/);
  assert.match(secondRound.confirm,/round 2\./);
  const duplicate=structuredClone(day);
  duplicate.exercises.push({...structuredClone(bike),uid:"separate-bike"});
  const refused=C.planHistoryCorrection([duplicate],{...cardio,set:2},LIB,NOW,verify);
  assert.equal(refused.historyCorrectionNoWrite,true);
  assert.equal(refused.proposal,undefined);
  lift.sets.splice(1,1);
  assert.equal(plan(req).proposal.rows[0].label,"Set 2");
  assert.equal(C.planHistoryCorrection(SESSIONS,{...req,set:2},LIB,NOW).proposal.rows[0].label,"Set 2");
});

test("feedback progression rejects duplicate session IDs and malformed numeric evidence",()=>{
 const first=reviewSession("first",1);
 const duplicate=reviewSession("first",2);
 assert.ok(!reviewOf([first,duplicate]).plan.increase);
 assert.ok(!reviewOf([first,{...reviewSession("second",2),id:""}]).plan.increase);
 for(const [field,value] of [["r","0x8"],["r","8e0"],["r",Number.MAX_SAFE_INTEGER+1],["w","2.05e2"],["rpe",true],["rpe","0x1"]]){
   const second=reviewSession("second",2);
   second.exercises[0].sets[1][field]=value;
   assert.ok(!reviewOf([first,second]).plan.increase,field+" "+value);
 }
 assert.equal(reviewOf([first,reviewSession("second",2)]).plan.increase,10);
 const warning=reviewSession("first",3,{feedback:{effort:"pain"}});
 assert.match(reviewOf([first,duplicate,warning]).plan.safety,/warning sign/);
});


test("the plain next lifting set question is a read-only identity request",()=>{
  assert.deepEqual(C.parseNextSetTargets("What’s my next set?"),{metric:"identity"});
  assert.deepEqual(C.parseNextSetTargets("Hey Coach, which is the next lifting set in this workout?"),{metric:"identity"});
  assert.equal(C.parseNextSetTargets("What's my next set and log eight reps?"),null);
  assert.equal(C.parseNextSetTargets("What's next in my last workout?"),null);
});

test("conversational exercise alternatives use existing scoped replacement proposals", () => {
  assert.deepEqual(C.parseReplace("Coach, I'd rather do leg press than barbell squats today"), {from:"barbell squats",to:"leg press",scope:"current"});
  assert.deepEqual(C.parseReplace("I would prefer to use dumbbell bench rather than bench press going forward"), {from:"bench press",to:"dumbbell bench",scope:"program"});
  assert.deepEqual(C.parseReplace("I'd rather do leg press than squats"), {from:"squats",to:"leg press",scope:null});
  assert.equal(C.parseReplace("I'd rather do leg press than squats if my knee hurts"),null);
  assert.equal(C.parseReplace("I'd rather do leg press than squats?"),null);
});

test("a typed body measurement parses only one named reading with its own unit",()=>{
  assert.deepEqual(C.parseBodyMeasurementReport("I weighed 212 pounds today"),{key:"weight",value:212,unit:"lb"});
  assert.deepEqual(C.parseBodyMeasurementReport("  my weight is 96 kg  "),{key:"weight",value:96,unit:"kg"});
  assert.deepEqual(C.parseBodyMeasurementReport("today I weighed in at 198.5 lbs"),{key:"weight",value:198.5,unit:"lb"});
  assert.deepEqual(C.parseBodyMeasurementReport("I measured my body fat 22 percent"),{key:"bodyFatPct",value:22,unit:"%"});
  assert.deepEqual(C.parseBodyMeasurementReport("body fat is 18%"),{key:"bodyFatPct",value:18,unit:"%"});
  // Questions, lists, other days and unitless numbers must fall through to the
  // existing handlers rather than becoming a save.
  for (const phrase of ["What should I weigh?","what is my weight?","I weighed 200 pounds and my waist is 34 inches",
    "I weighed 200 pounds yesterday","I weighed 200 pounds and body fat 22 percent","I weighed 200",
    "I weighed 200 pounds?", "I weighed 200 pounds; save it", "I weighed 2000 pounds", "I weighed 12 pounds",
    "I weighed in at 200 pounds and then left", "goal weight 190 pounds", ""])
    assert.equal(C.parseBodyMeasurementReport(phrase),null,phrase);
  assert.equal(C.parseBodyMeasurementReport("x".repeat(161)),null);
});

// -------- individual planned sets (universal editing) --------
{
  const lib = [{id:"barbell-bench-press", n:"Barbell Bench Press", p:"push"}, {id:"back-squat", n:"Back Squat", p:"squat"}, {id:"treadmill-run", n:"Treadmill Run", p:"cardio"}];
  const base = () => ({id:"p", weeksTotal:4, blocks:[{name:"Build", weeks:[1,2,3,4], days:[
    {dow:1, name:"Upper", items:[{exId:"barbell-bench-press", ex:"Barbell Bench Press", kind:"main", sets:3, reps:"8", load:"185 lb", rest:120},
      {exId:"treadmill-run", ex:"Treadmill Run", kind:"cardio", sets:1, reps:"20 min", rest:0}]},
    {dow:3, name:"Lower", items:[{exId:"back-squat", ex:"Back Squat", kind:"main", sets:4, reps:"5-6", load:"RPE 8", rest:180}]}]}]});
  const bench = (p, block = 0) => p.blocks[block].days[0].items[0];

  test("one planned set changes in one week only; other sets and weeks keep their exact templates", () => {
    const p = base(), snapshot = JSON.stringify(p);
    const r = C.planSetTarget(p, {exId:"barbell-bench-press", set:2, changes:{reps:10}, scope:"week", currentWeek:1, week:2}, lib);
    assert.equal(JSON.stringify(p), snapshot, "pure: the input plan is untouched");
    assert.equal(r.count, 1);
    assert.deepEqual(r.next.blocks.map(b => b.weeks), [[1], [2], [3, 4]]);
    assert.equal(bench(r.next, 0).setTargets, undefined);
    assert.equal(bench(r.next, 2).setTargets, undefined);
    assert.deepEqual(C.activeSetTargets(bench(r.next, 1)).map(x => x.r), ["8", "10", "8"]);
    assert.equal(bench(r.next, 1).sets, 3);
    assert.deepEqual(r.rows[0], {label:"Barbell Bench Press · Upper, week 2", before:"Set 2: 185 lb × 8 reps", after:"Set 2: 185 lb × 10 reps"});
    assert.equal(C.setTargetsSummary(bench(r.next, 1)), "Set 1: 185 lb × 8 reps · Set 2: 185 lb × 10 reps · Set 3: 185 lb × 8 reps");
  });

  test("warm-up sets are added before working sets and counted separately", () => {
    const r = C.planSetTarget(base(), {exId:"barbell-bench-press", action:"add", warmup:true, changes:{weight:95, reps:8, unit:"lb"}, scope:"program", currentWeek:1}, lib);
    const rows = C.activeSetTargets(bench(r.next));
    assert.deepEqual(rows.map(x => x.t), ["w", "n", "n", "n"]);
    assert.equal(bench(r.next).sets, 4);
    const edited = C.planSetTarget(r.next, {exId:"barbell-bench-press", set:-1, changes:{weight:205}, scope:"program", currentWeek:1}, lib);
    assert.deepEqual(C.activeSetTargets(bench(edited.next)).map(x => x.w), ["95", "185", "185", "205"]);
    const warm = C.planSetTarget(r.next, {exId:"barbell-bench-press", set:1, warmup:true, changes:{reps:5}, scope:"program", currentWeek:1}, lib);
    assert.deepEqual(C.activeSetTargets(bench(warm.next)).map(x => x.r), ["5", "8", "8", "8"]);
  });

  test("removing a set keeps at least one working set and never touches cardio", () => {
    const one = base(); bench(one).sets = 1;
    assert.match(C.planSetTarget(one, {exId:"barbell-bench-press", action:"remove", set:1, scope:"program", currentWeek:1}, lib).invalid, /at least one working set/);
    const r = C.planSetTarget(base(), {exId:"barbell-bench-press", action:"remove", set:-1, scope:"program", currentWeek:1}, lib);
    assert.equal(bench(r.next).sets, 2);
    assert.match(C.planSetTarget(base(), {exId:"treadmill-run", set:1, changes:{reps:5}, scope:"program", currentWeek:1}, lib).invalid, /cardio/);
    assert.match(C.planSetTarget(base(), {exId:"barbell-bench-press", set:7, changes:{reps:5}, scope:"program", currentWeek:1}, lib).invalid, /doesn’t have that working set/);
    assert.match(C.planSetTarget(base(), {exId:"barbell-bench-press", set:2, changes:{reps:500}, scope:"program", currentWeek:1}, lib).invalid, /1–100/);
    assert.equal(C.planSetTarget(base(), {exId:"barbell-bench-press", set:2, changes:{type:"w"}, scope:"program", currentWeek:1}, lib).count, 1);
    assert.match(C.planSetTarget(one, {exId:"barbell-bench-press", set:1, changes:{type:"w"}, scope:"program", currentWeek:1}, lib).invalid, /at least one working set/);
  });

  test("a later uniform change by any editor wins over older per-set rows; a set-count change keeps the rows it can", () => {
    const r = C.planSetTarget(base(), {exId:"barbell-bench-press", set:2, changes:{reps:10}, scope:"program", currentWeek:1}, lib);
    const item = bench(r.next);
    assert.equal(C.activeSetTargets({...item, reps:"6"}), null, "uniform reps change makes rows stale");
    assert.equal(C.activeSetTargets({...item, load:"205 lb"}), null, "uniform load change makes rows stale");
    assert.equal(C.activeSetTargets({...item, exId:"back-squat"}), null, "a replaced exercise never inherits loads");
    assert.deepEqual(C.activeSetTargets({...item, sets:2}).map(x => x.r), ["8", "10"]);
    assert.deepEqual(C.activeSetTargets({...item, sets:5}).map(x => x.r), ["8", "10", "8", "8", "8"]);
    // planPrescription changes reps program-wide: rows stop applying, the new uniform target applies everywhere
    const uniform = C.planPrescription(r.next, {exId:"barbell-bench-press", changes:{reps:"6"}, scope:"program", currentWeek:1}, lib);
    assert.equal(C.activeSetTargets(bench(uniform.next)), null);
  });

  test("storeSetTargets validates rows and drops rows identical to the uniform target", () => {
    const item = {...bench(base())};
    assert.equal(C.storeSetTargets(item, [{t:"n", r:"8", w:"185", u:"lb"}, {t:"n", r:"8", w:"185", u:"lb"}, {t:"n", r:"8", w:"185", u:"lb"}]), true);
    assert.equal(item.setTargets, undefined);
    assert.equal(C.storeSetTargets(item, [{t:"w", r:"8", w:"95"}]), false, "needs a working set");
    assert.equal(C.storeSetTargets(item, [{t:"n", r:"abc"}]), false);
    assert.equal(C.storeSetTargets(item, [{t:"n", w:"3000"}]), false);
    assert.equal(C.storeSetTargets(item, [{t:"w", r:"5", w:"135", u:"lb"}, {t:"n", r:"", w:"", u:"lb"}]), true);
    assert.equal(item.sets, 2);
    assert.deepEqual(item.setTargets.base, {exId:"barbell-bench-press", reps:"8", load:"185 lb"});
    // A range or effort target is kept for rows left blank, and materializes as blank rows
    const squat = base().blocks[0].days[1].items[0];
    assert.deepEqual(C.materializeSetTargets(squat, "kg").map(x => [x.r, x.w, x.u]), [["", "", "kg"], ["", "", "kg"], ["", "", "kg"], ["", "", "kg"]]);
  });

  test("cloud Coach proposals can change one planned set through the same validated engine", () => {
    const r = C.applyOperations(base(), {scope:"program", title:"Heavier top set", operations:[{op:"set", exercise:"bench press", set:3, weight:195, unit:"lb"}, {op:"set", exercise:"treadmill", set:1, reps:5}]}, {currentWeek:1}, lib);
    assert.deepEqual(C.activeSetTargets(bench(r.next)).map(x => x.w), ["185", "185", "195"]);
    assert.equal(r.rejected.length, 1);
    const valid=C.applyOperations(base(), {scope:"program", title:"Heavier top set", operations:[{op:"set", exercise:"bench press", set:3, weight:195, unit:"lb"}]}, {currentWeek:1}, lib);
    assert.deepEqual(C.activeSetTargets(bench(valid.next)).map(x => x.w), ["185", "185", "195"]);
  });

  test("adding a training day on a weekday is a plan request, not a food diary repeat", () => {
    assert.deepEqual(C.parseAddTrainingDay("add another training day on Saturday"), {dow:6, scope:null});
    assert.deepEqual(C.parseAddTrainingDay("add a workout on Saturdays"), {dow:6, scope:"program"});
    assert.deepEqual(C.parseAddTrainingDay("add a workout on Saturday every week"), {dow:6, scope:"program"});
    assert.deepEqual(C.parseAddTrainingDay("Add an extra training day on Saturday this week"), {dow:6, scope:"week"});
    assert.deepEqual(C.parseAddTrainingDay("add a workout on Saturday next week"), {dow:6, scope:"week", nextWeek:true});
    assert.deepEqual(C.parseAddTrainingDay("can you add one more session on Sunday"), {dow:0, scope:null});
    for (const q of ["add another serving of oatmeal on Saturday", "should I add a training day on Saturday", "add a training day on Saturday?", "add bench on Saturday"])
      assert.equal(C.parseAddTrainingDay(q), null, q);
  });
  test("changing every planned weight at once moves each plain weight and its per-set targets", () => {
    assert.deepEqual(C.parseBulkLoad("increase all my weights by 5 lb"), {delta:5, scope:null, unit:"lb"});
    assert.deepEqual(C.parseBulkLoad("add 10 pounds to every lift from now on"), {delta:10, scope:"program", unit:"lb"});
    assert.deepEqual(C.parseBulkLoad("lower all my main lifts by 10%"), {delta:-10, scope:null, percent:true, kind:"main"});
    assert.deepEqual(C.parseBulkLoad("take 5 kg off all my accessory lifts this week"), {delta:-5, scope:"week", unit:"kg", kind:"acc"});
    assert.deepEqual(C.parseBulkLoad("drop all my weights by 10 lb next week"), {delta:-10, scope:"week", unit:"lb", nextWeek:true});
    assert.deepEqual(C.parseBulkLoad("increase all my weights by 50%"), {invalid:true, percent:true});
    for (const q of ["increase bench by 5 lb", "should I increase all my weights by 5 lb", "increase all my sets by 2"]) assert.equal(C.parseBulkLoad(q), null, q);
    const program = {weeksTotal:4, blocks:[{weeks:[1, 2, 3, 4], days:[{dow:1, name:"Upper", items:[
      {exId:"bench", ex:"Bench press", kind:"main", sets:2, reps:"8", load:"185 lb", setTargets:{version:1, base:{exId:"bench", reps:"8", load:"185 lb"}, rows:[{t:"n", r:"", w:"185", u:"lb"}, {t:"n", r:"", w:"195", u:"lb"}]}},
      {exId:"row", ex:"Cable row", kind:"acc", sets:3, reps:"10", load:"40 kg"},
      {exId:"plank", ex:"Plank", kind:"acc", sets:3, reps:"30 sec", load:"bodyweight"},
      {exId:"bike", ex:"Bike", kind:"warmup", sets:1, reps:"5 min", load:"10 lb"}]}]}]};
    const r = C.planBulkLoad(program, {delta:5, unit:"lb", scope:"program", currentWeek:2});
    const items = r.next.blocks.find(b => b.weeks.includes(3)).days[0].items;
    assert.equal(items[0].load, "190 lb");
    assert.deepEqual(items[0].setTargets.rows.map(x => x.w), ["190", "200"]);
    assert.equal(items[0].setTargets.base.load, "190 lb");
    assert.equal(items[1].load, "42.5 kg");
    assert.equal(items[2].load, "bodyweight");
    assert.equal(items[3].load, "10 lb");
    assert.equal(r.next.blocks.find(b => b.weeks.includes(1)).days[0].items[0].load, "185 lb");
    assert.equal(r.count, 2);
    assert.equal(C.planBulkLoad(program, {delta:-10, percent:true, kind:"main", scope:"week", currentWeek:1, week:1}).rows[0].after, "165 lb");
    assert.equal(C.planBulkLoad(program, {delta:-500, unit:"lb", kind:"main", scope:"program", currentWeek:1}).reason, "zero");
  });
  test("a swap said with every week or a weekday plural changes the plan, and the tail isn't part of the new exercise", () => {
    assert.deepEqual(C.parseReplace("swap bench for incline bench every week"), {from:"bench", to:"incline bench", scope:"program"});
    assert.deepEqual(C.parseReplace("replace squats with leg press on Fridays"), {from:"squats", to:"leg press", scope:"program", dow:5});
    assert.deepEqual(C.parseReplace("replace squats with leg press every Friday"), {from:"squats", to:"leg press", scope:"program", dow:5});
    assert.deepEqual(C.parseReplace("swap bench for incline bench from now on"), {from:"bench", to:"incline bench", scope:"program"});
    assert.equal(C.parseReplace("replace squats with leg press on friday").scope, "date");
    assert.equal(C.parseReplace("swap bench for incline bench today").scope, "current");
  });
  test("a planned day named by what it trains can be made a rest day", () => {
    assert.deepEqual(C.parseDayRemove("skip leg day this week"), {fromName:"leg", remove:true, scope:"week"});
    assert.deepEqual(C.parseDayRemove("skip legs this week"), {fromName:"legs", remove:true, scope:"week"});
    assert.deepEqual(C.parseDayRemove("drop my upper body workout"), {fromName:"upper body", remove:true, scope:null});
    assert.deepEqual(C.parseDayRemove("make leg day a rest day"), {fromName:"leg", remove:true, scope:null});
    assert.deepEqual(C.parseDayRemove("drop push day every week"), {fromName:"push", remove:true, scope:"program"});
    for (const q of ["skip leg day", "remove chest from my plan", "drop chest"]) assert.equal(C.parseDayRemove(q), null, q);
  });
  test("an exercise's place said as the first or last exercise, or the start or end of a day's workout, reorders it", () => {
    assert.deepEqual(C.parseExerciseOrder("make bench the first exercise on Monday"), {exercise:"bench", where:"first", dow:1, scope:null});
    assert.deepEqual(C.parseExerciseOrder("move bench to the start of my Monday workout"), {exercise:"bench", where:"first", dow:1, scope:null});
    assert.deepEqual(C.parseExerciseOrder("move curls to the end of Friday's workout"), {exercise:"curls", where:"last", dow:5, scope:null});
    assert.deepEqual(C.parseExerciseOrder("make curls the last exercise every week"), {exercise:"curls", where:"last", dow:null, scope:"program"});
  });
  test("an order change or swap on a plan day named by what it trains keeps the day's name for the app to find", () => {
    assert.deepEqual(C.parseExerciseOrder("put squats first on my leg day"), {exercise:"squats", where:"first", dow:null, scope:null, dayName:"leg"});
    assert.deepEqual(C.parseExerciseOrder("move curls after rows on my pull day"), {exercise:"curls", where:"after", other:"rows", dow:null, scope:null, dayName:"pull"});
    assert.deepEqual(C.parseExerciseOrder("do bench first on Upper A"), {exercise:"bench", where:"first", dow:null, scope:null, dayName:"upper a"});
    assert.equal(C.parseExerciseOrder("put squats first on monday").dow, 1);
    assert.deepEqual(C.parseReplace("swap lunges for goblet squats on my leg day"), {from:"lunges", to:"goblet squats", scope:"program", dayName:"leg"});
    assert.deepEqual(C.parseReplace("replace bench with incline bench on push day every week"), {from:"bench", to:"incline bench", scope:"program", dayName:"push"});
    assert.equal(C.parseReplace("swap bench for incline bench on my monday workout").dayName, undefined);
    assert.equal(C.parseReplace("swap bench for incline bench in my next workout").dayName, undefined);
    assert.equal(C.parseReplace("swap bench for incline bench on my leg day this week").scope, "week");
  });
  test("a set, rep or weight change on one named weekday keeps the weekday, so the app can ask next one or every one", () => {
    assert.deepEqual(C.parseRelativeLoad("add a set of curls on Monday"), {exercise:"curls", setDelta:1, scope:null, dow:1});
    assert.deepEqual(C.parseRelativeLoad("add 2 sets to curls in my Monday workout"), {exercise:"curls", setDelta:2, scope:null, dow:1});
    assert.deepEqual(C.parseRelativeLoad("add 2 reps to bench on Friday's workout"), {exercise:"bench", repDelta:2, scope:null, dow:5});
    assert.deepEqual(C.parseRelativeLoad("add 10 lb to bench on next Monday"), {exercise:"bench", delta:10, unit:"lb", scope:null, dow:1});
    assert.equal(C.parseRelativeLoad("add 2 sets to bench every Friday").scope, "program");
    assert.equal(C.parseRelativeLoad("add 2 sets to bench on Monday next time"), null);
    assert.deepEqual(C.parseSetTargetChange("add a set to curls in my Monday workout"), {action:"add", warmup:false, exercise:"curls", changes:{}, scope:"date"});
  });
  test("a prescription, set or relative change on a plan day named by what it trains keeps the day's name for the app", () => {
    assert.deepEqual(C.parseScopedPrescription("make lunges 3x8 on my leg day"), {exercise:"lunges", changes:{sets:3, reps:"8"}, dow:null, scope:"program", dayName:"leg"});
    assert.equal(C.parseScopedPrescription("make lunges 3x8 on my leg day this week").scope, "week");
    assert.equal(C.parseScopedPrescription("change the rest on lunges to 60 seconds on my upper body workout").dayName, "upper body");
    assert.deepEqual(C.parseSetTargetChange("add a set to squats on my leg day"), {action:"add", warmup:false, exercise:"squats", changes:{}, scope:"program", dayName:"leg"});
    assert.equal(C.parseSetTargetChange("remove the last set of squats on my leg day").dayName, "leg");
    assert.deepEqual(C.parseRelativeLoad("add 2 reps to bench on my push day"), {exercise:"bench", repDelta:2, scope:"program", dayName:"push"});
    assert.deepEqual(C.parseRelativeLoad("add 10 lb to squats on my leg day"), {exercise:"squats", delta:10, unit:"lb", scope:"program", dayName:"leg"});
    assert.equal(C.parseRelativeLoad("add a set to squats in my next workout").scope, "occurrence");
    assert.equal(C.parseScopedPrescription("make lunges 3x8 on sunday").dow, 0);
    assert.equal(C.parseSetTargetChange("add a set to curls in my Monday workout").scope, "date");
  });
  test("an exercise added before or after another one keeps where it goes", () => {
    assert.deepEqual(C.parseExerciseListChange("add face pulls after bench on monday"), {action:"add", exercise:"face pulls", sets:null, reps:null, dow:1, scope:null, after:"bench"});
    assert.deepEqual(C.parseExerciseListChange("add face pulls on monday after bench"), {action:"add", exercise:"face pulls", sets:null, reps:null, dow:1, scope:null, after:"bench"});
    assert.deepEqual(C.parseExerciseListChange("add curls to my pull day before rows"), {action:"add", exercise:"curls", sets:null, reps:null, dow:null, scope:null, dayName:"pull", before:"rows"});
    assert.equal(C.parseExerciseListChange("add 3 sets of curls after rows on friday").sets, 3);
    assert.equal(C.parseExerciseListChange("put face pulls after bench on monday"), null);
    const lib = [{id:"bench", n:"Bench press", p:"push"}, {id:"fp", n:"Face pull", p:"pull"}, {id:"row", n:"Row", p:"pull"}];
    const program = {weeksTotal:2, blocks:[{weeks:[1, 2], days:[{dow:1, name:"Upper", items:[
      {exId:"bench", ex:"Bench press", kind:"main", sets:3, reps:"8", rest:120, load:""}, {exId:"row", ex:"Row", kind:"acc", sets:3, reps:"10", rest:90, load:""}]}]}]};
    const after = C.planExerciseListChange(program, {action:"add", exId:"fp", dow:1, scope:"program", currentWeek:1, afterId:"bench"}, lib);
    assert.deepEqual(after.next.blocks[0].days[0].items.map(i => i.exId), ["bench", "fp", "row"]);
    assert.match(after.rows[0].after, /after Bench press$/);
    const before = C.planExerciseListChange(program, {action:"add", exId:"fp", dow:1, scope:"program", currentWeek:1, beforeId:"bench"}, lib);
    assert.deepEqual(before.next.blocks[0].days[0].items.map(i => i.exId), ["fp", "bench", "row"]);
  });
  test("a placed add changes only days with exactly one of that exercise, and never makes a day", () => {
    const lib = [{id:"bench", n:"Bench press", p:"push"}, {id:"fp", n:"Face pull", p:"pull"}, {id:"row", n:"Row", p:"pull"},
      {id:"squat", n:"Back squat", p:"squat"}, {id:"run", n:"Treadmill run", p:"cardio"}];
    const item = (exId, kind = "acc") => ({exId, ex:lib.find(x => x.id === exId).n, kind, sets:3, reps:"8", rest:90, load:""});
    const program = {weeksTotal:4, blocks:[
      {weeks:[1, 2], days:[{dow:1, name:"Upper", items:[item("bench", "main"), item("row")]}, {dow:3, name:"Lower", items:[item("squat", "main")]}]},
      {weeks:[3, 4], days:[{dow:1, name:"Upper B", items:[item("row", "main")]}, {dow:3, name:"Lower", items:[item("squat", "main")]}]}]};
    const before = JSON.stringify(program);
    // Bench is planned, but not on Wednesday: nothing is appended there.
    const elsewhere = C.planExerciseListChange(program, {action:"add", exId:"fp", dow:3, scope:"program", currentWeek:1, afterId:"bench"}, lib);
    assert.equal(elsewhere.reason, "anchor");
    assert.equal(JSON.stringify(program), before);
    // Monday has bench in weeks 1-2 only: weeks 3-4 stay as they are.
    const partial = C.planExerciseListChange(program, {action:"add", exId:"fp", dow:1, scope:"program", currentWeek:1, afterId:"bench"}, lib);
    assert.equal(partial.count, 1); assert.equal(partial.unanchored, 1);
    assert.deepEqual(partial.next.blocks.map(b => b.days[0].items.map(i => i.exId)), [["bench", "fp", "row"], ["row"]]);
    // Two of the anchor in one day: that day isn't changed.
    const twice = {weeksTotal:1, blocks:[{weeks:[1], days:[{dow:1, name:"Upper", items:[item("bench", "main"), item("row"), item("bench")]}]}]};
    assert.equal(C.planExerciseListChange(twice, {action:"add", exId:"fp", dow:1, scope:"program", currentWeek:1, afterId:"bench"}, lib).reason, "anchor");
    // An anchored cardio session on a rest day doesn't create a cardio day.
    const rest = C.planExerciseListChange(program, {action:"add", exId:"run", dow:6, scope:"program", currentWeek:1, afterId:"bench", sets:1, reps:"20 min"}, lib);
    assert.equal(rest.reason, "noday");
    assert.equal(C.planExerciseListChange(program, {action:"add", exId:"run", dow:6, scope:"program", currentWeek:1, sets:1, reps:"20 min"}, lib).created, 2);
  });
  test("a lift's weight changed by a percent keeps the percent for the app to round", () => {
    assert.deepEqual(C.parseRelativeLoad("lower squats by 10%"), {exercise:"squats", percent:-10, scope:null});
    assert.deepEqual(C.parseRelativeLoad("make squats 10% lighter every week"), {exercise:"squats", percent:-10, scope:"program"});
    assert.deepEqual(C.parseRelativeLoad("increase bench by 5 percent next time"), {exercise:"bench", percent:5, scope:"occurrence"});
    assert.deepEqual(C.parseRelativeLoad("make bench 5 lb heavier"), {exercise:"bench", delta:5, unit:"lb", scope:null});
    assert.equal(C.parseRelativeLoad("lower squats by 60%").percentLimit, true);
    assert.deepEqual(C.parseRelativeLoad("increase bench by 5 lb"), {exercise:"bench", delta:5, unit:"lb", scope:null});
  });
  test("renaming a planned day renames it every week; a logged workout or a food is left to its own editor", () => {
    assert.deepEqual(C.parseDayRename("rename my Monday workout to Push Day"), {dow:1, name:"Push Day"});
    assert.deepEqual(C.parseDayRename("call my friday workout leg day"), {dow:5, name:"Leg Day"});
    assert.deepEqual(C.parseDayRename("rename Upper A to Push Day in my plan"), {fromName:"upper a", name:"Push Day"});
    assert.deepEqual(C.parseDayRename("rename Monday's workout to Push Day in my plan"), {dow:1, name:"Push Day"});
    assert.equal(C.scopeOf("rename Monday's workout to Push Day in my plan"), "program");
    assert.equal(C.scopeOf("rename Monday's workout to Push Day"), "history");
    for (const q of ["rename Monday's workout to Push Day", "rename yesterday's workout to Leg Day", "rename Monday's squats to front squats", "what should I rename my Monday workout to?"])
      assert.equal(C.parseDayRename(q), null, q);
    const program = {blocks:[{weeks:[1, 2], days:[{dow:1, name:"Upper A", items:[]}, {dow:3, name:"Lower A", items:[]}]}, {weeks:[3, 4], days:[{dow:1, name:"Upper A", items:[]}]}]};
    const r = C.planDayRename(program, {fromName:"upper a", name:"Push Day"});
    assert.equal(r.count, 2);
    assert.deepEqual(r.next.blocks.map(b => b.days.map(d => d.name)), [["Push Day", "Lower A"], ["Push Day"]]);
    assert.equal(program.blocks[0].days[0].name, "Upper A");
    assert.equal(C.planDayRename(program, {dow:5, name:"Push Day"}).reason, "missing");
    assert.equal(C.planDayRename(program, {dow:3, name:"Lower A"}).reason, "same");
  });
  test("natural set-level requests are parsed with their scope; advice and compound requests are not", () => {
    assert.deepEqual(C.parseRelativeLoad("add 2 sets to bench every Friday"), {exercise:"bench", setDelta:2, scope:"program", dow:5});
    assert.deepEqual(C.parseRelativeLoad("add 2 reps to squats on Fridays"), {exercise:"squats", repDelta:2, scope:"program", dow:5});
    assert.deepEqual(C.parseRelativeLoad("increase bench by 5 lb on Monday every week"), {exercise:"bench", delta:5, unit:"lb", scope:"program", dow:1});
    assert.equal(C.parseRelativeLoad("increase bench by 5 lb every week every Friday"), null);
    // A weekday said with "every", as a plural, or with "every week" is that day in every week of the program.
    assert.deepEqual(C.parseSetTargetChange("add a set to bench every Friday"), {action:"add", warmup:false, exercise:"bench", changes:{}, scope:"program", dow:5});
    assert.deepEqual(C.parseSetTargetChange("add a set to bench on Friday every week"), {action:"add", warmup:false, exercise:"bench", changes:{}, scope:"program", dow:5});
    assert.deepEqual(C.parseSetTargetChange("remove the last set of squats on Fridays"), {action:"remove", set:-1, warmup:false, exercise:"squats", scope:"program", dow:5});
    assert.deepEqual(C.parseSetTargetChange("make the second set of bench 10 reps every Monday"), {action:"edit", set:2, warmup:false, exercise:"bench", changes:{reps:10}, scope:"program", dow:1});
    assert.deepEqual(C.parseSetTargetChange("add a set to bench on Friday"), {action:"add", warmup:false, exercise:"bench", changes:{}, scope:"date"});
    // "The last set" is a set, not "last Friday", so an instruction with only a weekday plans ahead.
    assert.deepEqual(C.parseSetTargetChange("remove the last set of squats on Friday"), {action:"remove", set:-1, warmup:false, exercise:"squats", scope:"date"});
    assert.deepEqual(C.parseSetTargetChange("take a set off bench on Monday"), {action:"remove", set:-1, warmup:false, exercise:"bench", scope:"date"});
    assert.equal(C.scopeOf("remove the last set of squats on Friday"), "date");
    assert.equal(C.scopeOf("remove the last set of squats last Friday"), "history");
    assert.equal(C.scopeOf("I did 3 sets of squats on Friday"), "history");
    assert.equal(C.scopeOf("remove the last set of squats yesterday"), "history");
    assert.deepEqual(C.parseSetTargetChange("Make the second set of bench 10 reps tomorrow"), {action:"edit", set:2, warmup:false, exercise:"bench", changes:{reps:10}, scope:"tomorrow"});
    assert.deepEqual(C.parseSetTargetChange("change set 3 of squats to 225 for 5 from now on"), {action:"edit", set:3, warmup:false, exercise:"squats", changes:{weight:225, reps:5}, scope:"program"});
    assert.deepEqual(C.parseSetTargetChange("Coach, can you make my first set of bench 135 lb for 10 next week"), {action:"edit", set:1, warmup:false, exercise:"bench", changes:{weight:135, unit:"lb", reps:10}, scope:"week"});
    assert.deepEqual(C.parseSetTargetChange("make the final warm-up set of squat 60 kg"), {action:"edit", set:-1, warmup:true, exercise:"squat", changes:{weight:60, unit:"kg"}, scope:null});
    assert.deepEqual(C.parseSetTargetChange("add a warm-up set to bench press"), {action:"add", warmup:true, exercise:"bench press", changes:{}, scope:null});
    assert.deepEqual(C.parseSetTargetChange("remove the last set of curls from now on"), {action:"remove", set:-1, warmup:false, exercise:"curls", scope:"program"});
    for (const q of ["drop a set from curls from now on", "remove one set of curls from now on", "take a set off curls from now on", "take one set off of curls from now on"])
      assert.deepEqual(C.parseSetTargetChange(q), {action:"remove", set:-1, warmup:false, exercise:"curls", scope:"program"}, q);
    assert.equal(C.parseSetTargetChange("cut a warm-up set from bench").warmup, true);
    assert.equal(C.parseSetTargetChange("drop a set"), null);
    assert.equal(C.parseSetTargetChange("change the third set of bench to 185").ambiguous, 185);
    assert.equal(C.parseSetTargetChange("should I change the second set of bench to 10 reps"), null);
    assert.equal(C.parseSetTargetChange("change the second set of bench to 185 and then remove squats"), null);
    assert.equal(C.parseSetTargetChange("change my remaining bench sets to 185"), null);
  });

  test("starting rows fill empty set weights from the exercise's planned load", () => {
    const item = {exId:"barbell-bench-press", kind:"main", sets:3, reps:"8", load:"185 lb"};
    assert.equal(C.storeSetTargets(item, [{t:"w", r:"5", w:"", u:"lb"}, {t:"n", r:"8", w:"", u:"lb"}, {t:"n", r:"6", w:"205", u:"lb"}], "lb"), true);
    assert.deepEqual(C.startingSetRows(item, "lb").map(r => [r.t, r.r, r.w, r.u]), [["w", "5", "185", "lb"], ["n", "8", "185", "lb"], ["n", "6", "205", "lb"]]);
    assert.equal(item.setTargets.rows[1].w, "", "the stored plan keeps the inherited weight empty");
    const free = {exId:"barbell-bench-press", kind:"main", sets:2, reps:"8", load:"RPE 8"};
    C.storeSetTargets(free, [{t:"n", r:"8", w:"", u:"lb"}, {t:"n", r:"5", w:"", u:"lb"}], "lb");
    assert.deepEqual(C.startingSetRows(free, "lb").map(r => r.w), ["", ""], "a descriptive load can't fill a weight box");
    assert.equal(C.startingSetRows({exId:"x", sets:3, reps:"8"}, "lb"), null);
  });
}

// -------- adding and removing one exercise (universal editing) --------
{
  const parse = C.parseExerciseListChange;
  test("reads everyday requests to add or remove one exercise, and leaves set, load and advice wording alone", () => {
    assert.deepEqual(parse("Add face pulls to Thursday"), {action:"add", exercise:"face pulls", sets:null, reps:null, dow:4, scope:null});
    assert.deepEqual(parse("add 3 sets of 12 face pulls to tomorrow's workout"), {action:"add", exercise:"face pulls", sets:3, reps:12, dow:"tomorrow", scope:"tomorrow"});
    assert.deepEqual(parse("coach, add face pulls 3x15 to every Friday"), {action:"add", exercise:"face pulls", sets:3, reps:15, dow:5, scope:"program"});
    assert.equal(parse("add planks to my Monday workouts").scope, "program");
    assert.equal(parse("add face pulls to Thursday only").scope, "date");
    assert.equal(parse("add face pulls to next Thursday").next, true);
    assert.equal(parse("add curls to my plan").dow, null);
    assert.equal(parse("add 12 sets of curls to thursday").invalidSets, true);
    assert.deepEqual(parse("remove lunges from my plan"), {action:"remove", exercise:"lunges", dow:null, scope:"program", plan:true});
    assert.deepEqual(parse("take curls out of today's workout"), {action:"remove", exercise:"curls", dow:"today", scope:"current"});
    assert.deepEqual(parse("remove lunges"), {action:"remove", exercise:"lunges", dow:null, scope:null});
    assert.equal(parse("remove lunges this week").scope, "week");
    assert.equal(parse("get rid of lunges permanently").scope, "program");
    assert.deepEqual(parse("cut leg extensions from next Tuesday"), {action:"remove", exercise:"leg extensions", dow:2, scope:"date", next:true});
    assert.deepEqual(parse("add face pulls to this Thursday"), {action:"add", exercise:"face pulls", sets:null, reps:null, dow:4, scope:"date"}, "“this” keeps today when today is Thursday");
    for (const q of ["drop the weight on bench", "take tomorrow off", "remove the last set of curls", "add 10 lb to bench", "add a set to bench",
      "should I add curls to thursday", "add curls and dips to thursday", "replace lunges with step-ups", "add more volume to thursday",
      "remove the first warm-up set of barbell bench press", "Delete my note on the second set of Barbell bench press", "take that back", "add 15 seconds to rest"])
      assert.equal(parse(q), null, q);
  });

  test("adds one exercise to one weekday in scope, after the lifts and before a cool-down, and never touches other days", () => {
    const p = program(), snapshot = JSON.stringify(p);
    const r = C.planExerciseListChange(p, {action:"add", exId:"face-pull-cable", dow:2, scope:"program", currentWeek:2, sets:3, reps:"15", load:"Could do 2 more reps"}, LIB);
    assert.equal(JSON.stringify(p), snapshot, "the input program is not mutated");
    assert.equal(r.count, 1);
    const wk = w => r.next.blocks.find(b => b.weeks.includes(w));
    assert.deepEqual(wk(1).days.find(d => d.dow === 2).items.map(i => i.exId), ["barbell-bench-press", "barbell-bent-over-row", "dumbbell-lateral-raise"], "week 1 already happened");
    const added = wk(3).days.find(d => d.dow === 2).items.at(-1);
    assert.deepEqual([added.exId, added.kind, added.sets, added.reps, added.load], ["face-pull-cable", "acc", 3, "15", "Could do 2 more reps"]);
    assert.equal(wk(3).days.find(d => d.dow === 1).items.length, 3, "Monday is unchanged");
    const cool = program();
    cool.blocks[0].days[1].items.push({exId:"treadmill-run", ex:"Cool-down walk", kind:"cardio", sets:1, reps:"5 min", rest:0});
    const c = C.planExerciseListChange(cool, {action:"add", exId:"face-pull-cable", dow:2, scope:"week", currentWeek:1, week:2}, LIB);
    assert.deepEqual(c.next.blocks.find(b => b.weeks.includes(2)).days.find(d => d.dow === 2).items.slice(-2).map(i => i.exId), ["face-pull-cable", "treadmill-run"]);
    assert.equal(C.planExerciseListChange(p, {action:"add", exId:"barbell-bent-over-row", dow:2, scope:"program", currentWeek:1}, LIB).reason, "present");
    assert.equal(C.planExerciseListChange(p, {action:"add", exId:"face-pull-cable", dow:0, scope:"program", currentWeek:1}, LIB).reason, "noday");
    assert.match(C.planExerciseListChange(p, {action:"add", exId:"face-pull-cable", dow:null, scope:"program", currentWeek:1}, LIB).invalid, /Which day/);
    assert.match(C.planExerciseListChange(p, {action:"add", exId:"face-pull-cable", dow:2, sets:11, scope:"program", currentWeek:1}, LIB).invalid, /1–10/);
  });

  test("a cardio session added to a free weekday becomes its own cardio day", () => {
    const p = program(), snapshot = JSON.stringify(p);
    assert.deepEqual(C.parseExerciseListChange("add a 20 minute run on Saturday"), {action:"add", exercise:"run", sets:1, reps:"20 min", dow:6, scope:null});
    assert.equal(C.parseExerciseListChange("add 30 minutes of rowing to Sundays").reps, "30 min");
    assert.equal(C.parseExerciseListChange("add an easy 25-minute bike ride on Saturday").exercise, "bike ride");
    assert.equal(C.parseExerciseListChange("add a 500 minute run on Saturday"), null);
    const r = C.planExerciseListChange(p, {action:"add", exId:"treadmill-run", dow:6, scope:"program", currentWeek:2, sets:1, reps:"20 min", rest:0}, LIB);
    assert.equal(JSON.stringify(p), snapshot, "the input program is not mutated");
    assert.ok(r.count >= 1 && r.created === r.count);
    const wk = w => r.next.blocks.find(b => b.weeks.includes(w));
    assert.equal(wk(1).days.some(d => d.dow === 6), false, "week 1 already happened");
    const sat = wk(3).days.find(d => d.dow === 6);
    assert.equal(sat.name, "Cardio");
    assert.deepEqual(sat.items.map(i => [i.exId, i.kind, i.sets, i.reps]), [["treadmill-run", "cardio", 1, "20 min"]]);
    assert.equal(wk(3).days.at(-1).dow, 6, "Saturday is placed in weekday order");
    assert.equal(r.rows[0].before, "Rest day");
    const once = C.planExerciseListChange(p, {action:"add", exId:"treadmill-run", dow:6, scope:"week", currentWeek:1, week:2, sets:1, reps:"20 min"}, LIB);
    assert.equal(once.count, 1);
    assert.equal(once.next.blocks.find(b => b.weeks.includes(3)).days.some(d => d.dow === 6), false, "only week 2 changes");
    assert.equal(C.planExerciseListChange(p, {action:"add", exId:"face-pull-cable", dow:6, scope:"program", currentWeek:1}, LIB).reason, "noday", "a strength exercise still needs a workout that day");
  });

  test("plural exercise names match their singular library names", () => {
    const ctx = ["dumbbell-walking-lunge", "barbell-bench-press"];
    assert.equal(C.matchExercise("lunges", LIB, ctx)?.id, "dumbbell-walking-lunge");
    assert.equal(C.matchExercise("bench presses", LIB, ctx)?.id, "barbell-bench-press");
    assert.equal(C.matchExercise("leg extensions", LIB, ctx)?.id, "leg-extension-machine");
  });

  test("removes one exercise everywhere in scope but keeps a day's only main lift", () => {
    const p = program();
    const r = C.planExerciseListChange(p, {action:"remove", exId:"dumbbell-lateral-raise", scope:"program", currentWeek:1}, LIB);
    assert.equal(r.count, 1);
    assert.ok(!r.next.blocks.flatMap(b => b.days.flatMap(d => d.items)).some(i => i.exId === "dumbbell-lateral-raise"));
    assert.deepEqual(r.rows[0].after, "removed");
    const w = C.planExerciseListChange(p, {action:"remove", exId:"dumbbell-lateral-raise", dow:2, scope:"week", currentWeek:1, week:2}, LIB);
    const days = w.next.blocks.filter(b => b.days.some(d => d.dow === 2)).map(b => [b.weeks.join(","), b.days.find(d => d.dow === 2).items.some(i => i.exId === "dumbbell-lateral-raise")]);
    assert.deepEqual(days, [["1", true], ["2", false], ["3,4", true]]);
    assert.equal(C.planExerciseListChange(p, {action:"remove", exId:"back-squat", scope:"program", currentWeek:1}, LIB).reason, "main");
    assert.equal(C.planExerciseListChange(p, {action:"remove", exId:"face-pull-cable", scope:"program", currentWeek:1}, LIB).reason, "missing");
  });
}

// -------- moving one exercise to another day (universal editing) --------
test("reads requests to move one exercise to another day", () => {
  assert.deepEqual(C.parseExerciseMove("move curls to Friday"), {exercise:"curls", from:null, to:5, scope:null});
  assert.deepEqual(C.parseExerciseMove("move face pulls from Monday to Thursday every week"), {exercise:"face pulls", from:1, to:4, scope:"program"});
  assert.deepEqual(C.parseExerciseMove("move my lateral raises to tomorrow"), {exercise:"lateral raises", from:null, to:"tomorrow", scope:null});
  assert.equal(C.parseExerciseMove("move curls to friday this week").scope, "week");
  assert.equal(C.parseExerciseMove("move curls to friday next week").nextWeek, true);
  for (const q of ["move today's workout to friday", "move tomorrow to friday", "move curls to my plan", "move bench to 225", "should I move curls to friday", "move curls and dips to friday"])
    assert.equal(C.parseExerciseMove(q), null, q);
});

test("moves one exercise with its prescription to another weekday in every week of the scope", () => {
  const p = program(), snapshot = JSON.stringify(p);
  const r = C.planExerciseMove(p, {exId:"dumbbell-lateral-raise", to:5, scope:"program", currentWeek:2}, LIB);
  assert.equal(JSON.stringify(p), snapshot);
  assert.equal(r.count, 1);
  const wk = w => r.next.blocks.find(b => b.weeks.includes(w));
  assert.ok(wk(1).days.find(d => d.dow === 2).items.some(i => i.exId === "dumbbell-lateral-raise"), "week 1 already happened");
  assert.ok(!wk(3).days.find(d => d.dow === 2).items.some(i => i.exId === "dumbbell-lateral-raise"));
  const moved = wk(3).days.find(d => d.dow === 5).items.at(-1);
  assert.deepEqual([moved.exId, moved.sets, moved.reps, moved.rest], ["dumbbell-lateral-raise", 4, "12", 60]);
  assert.deepEqual([r.rows[0].before, r.rows[0].after], ["Tuesday (Upper A)", "Friday (Upper B)"]);
  assert.equal(C.planExerciseMove(p, {exId:"back-squat", to:5, scope:"program", currentWeek:1}, LIB).reason, "ambiguous");
  assert.equal(C.planExerciseMove(p, {exId:"back-squat", from:1, to:5, scope:"program", currentWeek:1}, LIB).reason, "main");
  const mixed = program();
  mixed.blocks[1].days.push({dow:2, name:"Upper A", items:[{exId:"barbell-bench-press", ex:"Barbell bench press", kind:"main", sets:4, reps:"6", rest:180},
    {exId:"dumbbell-lateral-raise", ex:"Dumbbell lateral raise", kind:"acc", sets:3, reps:"12", rest:60}]},
    {dow:4, name:"Lower B", items:[{exId:"back-squat", ex:"Back squat", kind:"main", sets:4, reps:"3", rest:180},
    {exId:"dumbbell-lateral-raise", ex:"Dumbbell lateral raise", kind:"acc", sets:3, reps:"12", rest:60}]},
    {dow:5, name:"Upper B", items:[{exId:"standing-overhead-press-barbell", ex:"Overhead press", kind:"main", sets:4, reps:"5", rest:180}]});
  assert.equal(C.planExerciseMove(mixed, {exId:"dumbbell-lateral-raise", to:5, scope:"program", currentWeek:1}, LIB).reason, "ambiguous", "one unclear phase stops the whole move");
  assert.equal(C.planExerciseMove(p, {exId:"dumbbell-lateral-raise", to:0, scope:"program", currentWeek:1}, LIB).reason, "noday");
  assert.equal(C.planExerciseMove(p, {exId:"barbell-bent-over-row", to:2, scope:"program", currentWeek:1}, LIB).reason, "present");
  const one = C.planExerciseMove(p, {exId:"leg-press-standard-stance", to:4, scope:"week", currentWeek:1, week:2}, LIB);
  assert.deepEqual(one.next.blocks.filter(b => b.days.some(d => d.dow === 4 && d.items.some(i => i.exId === "leg-press-standard-stance"))).map(b => b.weeks), [[2]]);
});

test("spoken cardio splits accept explicit minutes on or using a named machine",()=>{
  const phrase="Split my 15-minute bike block into 8 minutes on the bike and 7 minutes using the rower this workout only";
  const actual=C.parseCardioSplit(phrase);
  assert.equal(actual.splitScope,"once");
  assert.equal(actual.sourceSeconds,900);
  assert.equal(actual.split.error,"");
  assert.deepEqual(actual.split.segments,[{exId:"spin-bike-steady",seconds:480},{exId:"rowing-machine-steady",seconds:420}]);
  assert.match(C.parseCardioSplit("Split the 15-minute bike block into 8 minutes on the bike and 7 on the rower this workout only").split.error,/supported|all the times/);
  assert.match(C.parseCardioSplit("Split the 15-minute bike block into 8 minutes on the bike and 7 minutes using an unknown machine this workout only").split.error,/supported/);
});

// -------- exercise order within a workout (universal editing) --------
test("reads requests to change where one exercise sits in its workout", () => {
  assert.deepEqual(C.parseExerciseOrder("do face pulls first on Thursday"), {exercise:"face pulls", where:"first", dow:4, scope:null});
  assert.deepEqual(C.parseExerciseOrder("put curls after rows"), {exercise:"curls", where:"after", other:"rows", dow:null, scope:null});
  assert.deepEqual(C.parseExerciseOrder("move planks to the end"), {exercise:"planks", where:"last", dow:null, scope:null});
  assert.equal(C.parseExerciseOrder("start with face pulls").where, "first");
  assert.equal(C.parseExerciseOrder("put lateral raises before bench every week").scope, "program");
  assert.equal(C.parseExerciseOrder("do curls last this week").scope, "week");
  assert.equal(C.parseExerciseOrder("put curls first on every Monday").scope, "program");
  assert.deepEqual(C.parseExerciseOrder("do curls first on next Saturday"), {exercise:"curls", where:"first", dow:6, scope:"date", next:true});
  assert.deepEqual(C.parseExerciseOrder("do curls first on today's workout"), {exercise:"curls", where:"first", dow:"today", scope:"current"});
  assert.equal(C.parseExerciseListChange("put curls first on every Monday"), null, "an order request is not an addition");
  assert.equal(C.parseExerciseOrder("do my curls first").where, "first");
  for (const q of ["do I do curls first", "do curls first?", "do my curls first?", "move curls to friday", "put a note on bench", "do bench", "put curls after curls"])
    assert.equal(C.parseExerciseOrder(q), null, q);
});

test("reorders one exercise in every planned day of the scope that has it", () => {
  const p = program(), snapshot = JSON.stringify(p);
  const r = C.planExerciseOrder(p, {exId:"dumbbell-lateral-raise", where:"first", scope:"program", currentWeek:2}, LIB);
  assert.equal(JSON.stringify(p), snapshot);
  const tue = w => r.next.blocks.find(b => b.weeks.includes(w)).days.find(d => d.dow === 2).items.map(i => i.exId);
  assert.deepEqual(tue(1), ["barbell-bench-press", "barbell-bent-over-row", "dumbbell-lateral-raise"], "week 1 already happened");
  assert.deepEqual(tue(3), ["dumbbell-lateral-raise", "barbell-bench-press", "barbell-bent-over-row"]);
  assert.deepEqual([r.rows[0].before, r.rows[0].after], ["1. Barbell bench press, 2. Barbell bent-over row, 3. Dumbbell lateral raise",
    "1. Dumbbell lateral raise, 2. Barbell bench press, 3. Barbell bent-over row"]);
  const after = C.planExerciseOrder(p, {exId:"barbell-bench-press", where:"after", otherId:"barbell-bent-over-row", dow:2, scope:"week", currentWeek:1, week:2}, LIB);
  assert.deepEqual(after.next.blocks.find(b => b.weeks.includes(2)).days.find(d => d.dow === 2).items.map(i => i.exId), ["barbell-bent-over-row", "barbell-bench-press", "dumbbell-lateral-raise"]);
  assert.equal(C.planExerciseOrder(p, {exId:"barbell-bench-press", where:"first", scope:"program", currentWeek:1}, LIB).reason, "already");
  assert.equal(C.planExerciseOrder(p, {exId:"back-squat", where:"before", otherId:"barbell-bench-press", scope:"program", currentWeek:1}, LIB).reason, "missing");
});

// -------- one exercise's sets, reps, weight or rest for one day or week (universal editing) --------
test("reads one-day and one-week prescription changes and leaves open-ended ones to the future-lift editor", () => {
  const r = C.parseScopedPrescription;
  assert.deepEqual(r("make rows 3x8 this week"), {exercise:"rows", changes:{sets:3, reps:"8"}, dow:null, scope:"week"});
  assert.deepEqual(r("change curls to 4 sets of 12 on Thursday"), {exercise:"curls", changes:{sets:4, reps:"12"}, dow:4, scope:null});
  assert.deepEqual(r("set bench to 185 lb tomorrow"), {exercise:"bench", changes:{load:"185 lb"}, dow:"tomorrow", scope:"tomorrow"});
  assert.deepEqual(r("change the rest on squats to 3 minutes next week"), {exercise:"squats", changes:{rest:180}, dow:null, scope:"week", nextWeek:true});
  assert.deepEqual(r("make my lateral raises 3 x 12-15 at RPE 8 this week").changes, {sets:3, reps:"12-15", load:"RPE 8"});
  assert.equal(r("make curls 15 reps on every Friday").scope, "program");
  assert.equal(r("set squat weight to 225 pounds on tomorrow's workout").changes.load, "225 lb");
  assert.equal(r("change bench to 12 sets this week").invalid, true);
  for (const q of ["make bench 0 reps tomorrow", "make bench 3x0 this week", "make bench 3x0-8 this week", "make bench 3x10-8 this week"])
    assert.equal(r(q).invalid, true, q);
  assert.deepEqual(r("make squats 3x5 at 225 on Friday", {units:"lb"}).changes, {sets:3, reps:"5", load:"225 lb"}, "a bare weight after \"at\" is in the person's units");
  assert.equal(r("make Friday's squats 3x5 at 100", {units:"kg"}).changes.load, "100 kg");
  assert.equal(r("make squats 3x5 at 225 on Friday"), null, "with no units known a bare weight is not read");
  for (const q of ["make rows 3x8", "change bench to 4 sets from now on", "make the second set of bench 10 reps tomorrow", "should I make rows 3x8 this week", "make curls easier this week"])
    assert.equal(r(q), null, q);
});

// The future-lift reader lives in app.js; load just its three functions.
function futureLiftReader(units) {
  const src = require("node:fs").readFileSync(require.resolve("../public/app.js"), "utf8");
  const grab = name => src.match(new RegExp(`^function ${name}\\([\\s\\S]*?^\\}`, "m"))?.[0];
  const code = ["coachReadLiftTargetClause", "coachFutureLiftParts", "coachFutureLiftRequest"].map(grab);
  assert.ok(code.every(Boolean));
  const env = {RWCoachActions: C, RWGuided: {}, ...(units ? {S: {settings: {units}}} : {})};
  require("node:vm").runInNewContext(code.join("\n"), env);
  return (...args) => JSON.parse(JSON.stringify(env.coachFutureLiftRequest(...args)));
}

test("future lift targets: \"5x5\" shorthand, rep ranges and no \"to\" read the same as the long form", () => {
  const F = futureLiftReader();
  const long = F("change squats to 5 sets of 5 from now on");
  assert.deepEqual(long.changes, {sets:5, reps:"5"});
  for (const q of ["change squats to 5x5 from now on", "make squats 5x5 from now on", "make squats 5 x 5 going forward"])
    assert.deepEqual(F(q).changes, long.changes, q);
  assert.equal(F("make squats 5x5 from now on").name, "squats");
  assert.deepEqual(F("make leg press 3x12 going forward"), {name:"leg press", changes:{sets:3, reps:"12"}});
  assert.deepEqual(F("change bench to 4x8 at 185 lb from now on").changes, {sets:4, reps:"8", load:"185 lb"});
  assert.equal(F("change squats to 3x8-10 from now on").changes.reps, "8-10");
  assert.equal(F("change bench to 3x10-8 from now on").invalid, true, "a range that runs backwards is refused");
});

test("future lift targets: with no day or \"from now on\" the request is marked open so Coach can ask", () => {
  const F = futureLiftReader();
  assert.equal(F("make squats 5x5"), null, "the future-lift editor alone still needs \"from now on\"");
  assert.deepEqual(F("make squats 5x5", {unscoped:true}), {name:"squats", changes:{sets:5, reps:"5"}, unscoped:true});
  assert.equal(F("change bench to 4 sets of 8", {unscoped:true}).unscoped, true);
  assert.equal(F("make squats 5x5 from now on", {unscoped:true}).unscoped, undefined);
  for (const q of ["make squats 5x5 tomorrow", "set the timer to 5 minutes", "make my workouts easier"])
    assert.equal(F(q, {unscoped:true}), null, q);
});

test("future lift targets: \"every week\", a weight with no unit, \"do 4x8 on bench\" and \"bench should be 4x8\"", () => {
  const F = futureLiftReader("lb");
  assert.deepEqual(F("make squats 3x5 at 225 every week"), {name:"squats", changes:{sets:3, reps:"5", load:"225 lb"}, invalid:false});
  assert.deepEqual(futureLiftReader("kg")("make squats 3x5 at 100 from now on").changes.load, "100 kg", "a bare weight is in the person's own units");
  assert.deepEqual(F("make squats 3x5 at 225", {unscoped:true}).unscoped, true);
  for (const q of ["bench should be 4x8 from now on", "do 4 sets of 8 on bench from now on", "do 4x8 for bench every workout"])
    assert.deepEqual(F(q), {name:"bench", changes:{sets:4, reps:"8"}}, q);
  for (const q of ["my bench should be 4x8", "I want to do 4x8 on bench", "let's do 4x8 on bench"])
    assert.deepEqual(F(q, {unscoped:true}), {name:"bench", changes:{sets:4, reps:"8"}, unscoped:true}, q);
  assert.equal(F("change bench to 4x8 with 185", {unscoped:true}), null, "only \"at\" takes a weight with no unit");
  for (const q of ["make Friday's curls 4x12 every week", "bench yesterday should be 3x8", "the oatmeal should be 2 servings",
    "my goal weight should be 180 lb", "do 5x5 on squats today", "my workout should be 45 minutes", "do 3 sets on Monday"])
    assert.equal(F(q, {unscoped:true}), null, q);
});

test("a one-day prescription change touches only that weekday in that week", () => {
  const p = program();
  const r = C.planPrescription(p, {exId:"back-squat", changes:{sets:5, reps:"2"}, scope:"week", currentWeek:1, week:2, dow:4}, LIB);
  const items = r.next.blocks.flatMap(b => b.days.flatMap(d => d.items.filter(i => i.exId === "back-squat").map(i => [b.weeks.join(","), d.dow, i.sets, i.reps])));
  assert.deepEqual(items.filter(x => x[3] === "2"), [["2", 4, 5, "2"]]);
});

// -------- whole-day moves and swaps (universal editing) --------
test("reads requests to move or swap whole planned days", () => {
  assert.deepEqual(C.parseDayMove("move my Tuesday workout to Wednesday"), {from:2, to:3, swap:false, scope:null});
  assert.deepEqual(C.parseDayMove("swap my Monday and Thursday workouts"), {from:1, to:4, swap:true, scope:null});
  assert.equal(C.parseDayMove("move Tuesday to Wednesday every week").scope, "program");
  assert.equal(C.parseDayMove("switch Tuesday and Thursday from now on").scope, "program");
  assert.equal(C.parseDayMove("move Tuesdays to Wednesdays").scope, "program");
  assert.equal(C.parseDayMove("swap Monday with Thursday this week").scope, "week");
  assert.deepEqual(C.parseDayMove("move my workout from Friday to Saturday"), {from:5, to:6, swap:false, scope:null});
  assert.equal(C.parseDayMove("move my Tuesday workout to Wednesday next week").nextWeek, true);
  assert.equal(C.parseDayMove("move this Tuesday to Wednesday").upcoming, true);
  for (const q of ["move curls to Friday", "should I move Tuesday to Wednesday", "move Tuesday to Tuesday", "move today to Friday", "move Tuesday to Wednesday?"])
    assert.equal(C.parseDayMove(q), null, q);
  assert.equal(C.parseExerciseMove("move my Tuesday workout to Wednesday"), null, "a whole day is not an exercise");
});

test("moves or swaps whole planned days in every week of the scope", () => {
  const p = program(), snapshot = JSON.stringify(p);
  const r = C.planDayMove(p, {from:5, to:6, scope:"program", currentWeek:2});
  assert.equal(JSON.stringify(p), snapshot);
  const days = w => r.next.blocks.find(b => b.weeks.includes(w)).days.map(d => `${d.dow}:${d.name}`);
  assert.deepEqual(days(1), ["1:Lower A", "2:Upper A", "3:Conditioning", "4:Lower B", "5:Upper B"], "week 1 already happened");
  assert.deepEqual(days(3), ["1:Lower A", "2:Upper A", "3:Conditioning", "4:Lower B", "6:Upper B"]);
  assert.equal(r.next.blocks.find(b => b.weeks.includes(3)).days.at(-1).items[0].exId, "standing-overhead-press-barbell", "the exercises go with the day");
  assert.equal(C.planDayMove(p, {from:2, to:3, scope:"program", currentWeek:1}).reason, "occupied");
  const swap = C.planDayMove(p, {from:2, to:4, swap:true, scope:"week", currentWeek:1, week:2});
  const wk2 = swap.next.blocks.find(b => b.weeks.includes(2)).days;
  assert.deepEqual(wk2.map(d => `${d.dow}:${d.name}`), ["1:Lower A", "2:Lower B", "3:Conditioning", "4:Upper A", "5:Upper B"]);
  assert.deepEqual(swap.next.blocks.find(b => b.weeks.includes(3)).days.map(d => d.dow), [1, 2, 3, 4, 5]);
  assert.equal(swap.rows.length, 2);
  assert.equal(C.planDayMove(p, {from:0, to:6, scope:"program", currentWeek:1}).reason, "missing");
  assert.equal(C.planDayMove(p, {from:2, to:6, scope:"program", currentWeek:9}).reason, "noweeks");
});

// -------- copying a whole planned day (universal editing) --------
test("reads requests to copy a whole planned day to another weekday", () => {
  assert.deepEqual(C.parseDayCopy("copy my Monday workout to Saturday"), {from:1, to:6, copy:true, scope:null});
  assert.deepEqual(C.parseDayCopy("repeat Monday's workout on Saturday"), {from:1, to:6, copy:true, scope:null});
  assert.equal(C.parseDayCopy("duplicate Monday to Saturday every week").scope, "program");
  assert.equal(C.parseDayCopy("copy my workout from Tuesday to Sunday this week").scope, "week");
  assert.equal(C.parseDayCopy("do my Monday workout again on Saturdays").scope, "program");
  assert.equal(C.parseDayCopy("copy Monday to Saturday next week").nextWeek, true);
  assert.equal(C.parseDayCopy("copy Monday to this Saturday").upcoming, true);
  assert.deepEqual(C.parseDayCopy("copy my Monday workout to next Saturday"), {from:1, to:6, copy:true, scope:"week", upcoming:true, nextDay:true});
  assert.equal(C.parseDayCopy("copy Monday to this Saturday").nextDay, undefined);
  assert.equal(C.parseDayMove("move next Tuesday to Wednesday").nextDay, true);
  assert.equal(C.parseDayCopy("copy my Monday workout to Saturday too").to, 6);
  for (const q of ["copy Monday to Monday", "should I copy Monday to Saturday", "copy Monday to Saturday?", "copy today to Saturday",
    "do my Monday workout on Saturday", "copy curls to Friday", "move my Monday workout to Saturday"])
    assert.equal(C.parseDayCopy(q), null, q);
  assert.equal(C.parseDayMove("copy my Monday workout to Saturday"), null, "a copy is not a move");
  assert.equal(C.parseExerciseListChange("copy my Monday workout to Saturday"), null);
});

test("a planned day changed, put or done on another weekday is a move, not a rename", () => {
  assert.deepEqual(C.parseDayMove("change my leg day to Saturday"), {fromName:"leg", to:6, swap:false, scope:null});
  assert.deepEqual(C.parseDayMove("put leg day on saturday every week"), {fromName:"leg", to:6, swap:false, scope:"program"});
  assert.deepEqual(C.parseDayMove("switch my monday workout to friday"), {from:1, to:5, swap:false, scope:null});
  assert.deepEqual(C.parseDayMove("have my push workout on thursday this week"), {fromName:"push", to:4, swap:false, scope:"week"});
  assert.equal(C.parseDayMove("swap my monday and friday workouts").swap, true);
  for (const q of ["change my leg day to push day", "do bench on friday", "change monday's workout to push day"]) assert.equal(C.parseDayMove(q), null, q);
});

test("copies a whole planned day onto a free weekday and keeps the original", () => {
  const p = program(), snapshot = JSON.stringify(p);
  const r = C.planDayMove(p, {from:1, to:6, copy:true, scope:"program", currentWeek:2});
  assert.equal(JSON.stringify(p), snapshot);
  const days = w => r.next.blocks.find(b => b.weeks.includes(w)).days;
  assert.deepEqual(days(1).map(d => d.dow), [1, 2, 3, 4, 5], "week 1 already happened");
  assert.deepEqual(days(3).map(d => `${d.dow}:${d.name}`), ["1:Lower A", "2:Upper A", "3:Conditioning", "4:Lower B", "5:Upper B", "6:Lower A"]);
  assert.deepEqual(days(3).at(-1).items, days(3)[0].items, "every exercise is copied");
  days(3).at(-1).items[0].sets = 99;
  assert.notEqual(days(3)[0].items[0].sets, 99, "the copy is its own day");
  assert.equal(r.rows[0].before, "Rest day");
  const wk = C.planDayMove(p, {from:1, to:0, copy:true, scope:"week", currentWeek:1, week:2});
  assert.deepEqual(wk.next.blocks.find(b => b.weeks.includes(2)).days.map(d => d.dow), [0, 1, 2, 3, 4, 5]);
  assert.deepEqual(wk.next.blocks.find(b => b.weeks.includes(3)).days.map(d => d.dow), [1, 2, 3, 4, 5]);
  const busy = C.planDayMove(p, {from:1, to:2, copy:true, scope:"week", currentWeek:1, week:2});
  assert.equal(busy.reason, "occupied");
  assert.match(busy.invalid, /Tuesday already has Upper A/);
  assert.equal(C.planDayMove(p, {from:1, to:2, copy:true, swap:true, scope:"week", currentWeek:1, week:2}).reason, "occupied");
  assert.equal(C.planDayMove(p, {from:0, to:6, copy:true, scope:"program", currentWeek:1}).reason, "missing");
});

test("a reviewed local exercise choice can be explained without committing or reviving stale approval", async () => {
  const vm = require("node:vm");
  const source = readFileSync(require.resolve("../public/app.js"), "utf8");
  const start = source.indexOf("function groundedSwapEquipmentFollowup(text)");
  const end = source.indexOf("const groundedGuidedSwaps=", start);
  assert.ok(start >= 0 && end > start);
  const exercise = {uid:"lift", name:"Bench press"}, workout = {id:"fixture", exercises:[exercise]};
  const state = {profile:"confirmed",settings:{deviceRoutineReadback:false}};
  let writes = 0, savedProfile = "confirmed", resolvedCurrent = exercise;
  const currentStart = source.indexOf("const groundedCurrentSwapWords=");
  const currentEnd = source.indexOf("\n", currentStart);
  assert.ok(currentStart >= 0 && currentEnd > currentStart);
  const make = vm.runInNewContext(source.slice(currentStart,currentEnd)+"\n"+source.slice(start,end)+"\nmakeGroundedSwapConversation", {
    document:{hidden:false}, ACTIVE:workout, S:state, PROGS:{}, RWCoachActions:C,
    RWGuided:{isUnscopedPresentPain:()=>false},
    RWDB:{get:async(_store,key)=>key==="active"?structuredClone(workout):{profile:savedProfile}},
    groundedSwapRequest:words=>words==="offer"?{name:"bench",next:false}:words==="current"?{name:"this exercise",next:false}:null,
    groundedOfferedDescription:()=>null, groundedSwapMatch:()=>exercise, groundedCurrentSwapMatch:()=>resolvedCurrent,
    guidedWorkoutKey:value=>JSON.stringify(value), rankedProgramId:()=>null,
    rankedProfileStamp:value=>value?.profile, groundedSwapCandidates:(_workout,_exercise,request)=>request.excluded?.includes("db")?[]:[{id:"alt",n:"Dumbbell bench press"}],
    prepareRankedSubstitute:async()=>({apply:async allowed=>{assert.ok(allowed());writes++;return {ok:true,message:"Saved."}}})
  });
  const review=make(()=>true);
  assert.match((await review("offer")).text,/Say yes/);
  assert.match((await review("Why that one?")).text,/same movement pattern.*confirmed equipment.*Nothing changed/);
  assert.equal(writes,0);
  assert.match((await review("yes")).text,/Saved/);
  assert.equal(writes,1);
  await review("offer");
  assert.match((await review("The dumbbells are taken.")).text,/No verified option remains/);
  assert.match((await review("yes")).text,/No verified option remains/);
  assert.equal(writes,1);
  assert.match((await review("offer")).text,/Say yes/);
  assert.equal(await review("I don't have dumbbells at my other gym"),null);
  assert.equal(await review("yes"),null);
  assert.equal(writes,1);
  assert.match((await review("offer")).text,/Say yes/);
  assert.match((await review("I can't use dumbbells or the cable machine, what else?")).text,/No verified option remains/);
  assert.match((await review("yes")).text,/No verified option remains/);
  assert.equal(writes,1);
  assert.match((await review("offer")).text,/Say yes/);
  assert.match((await review("I can't use the unknown resistance station")).text,/couldn’t identify that equipment/);
  assert.equal(await review("yes"),null);
  assert.equal(writes,1);
  await review("current");
  resolvedCurrent=null;
  assert.match((await review("yes")).text,/Ask for new options/);
  assert.equal(writes,1);
  await review("offer");
  savedProfile="changed";
  assert.match((await review("Why that one?")).text,/restrictions changed/);
  await review("yes");
  assert.equal(writes,1);
});


test("current lifting set count accepts one scoped read without parsing edits", () => {
  const vm = require("node:vm");
  const source = readFileSync(require.resolve("../public/app.js"), "utf8");
  const start=source.indexOf("function coachCurrentLiftCountRequested(words)");
  const end=source.indexOf("function coachWorkoutRemainingRequested(words)",start);
  assert.ok(start>=0&&end>start);
  const read=vm.runInNewContext(source.slice(start,end)+"coachCurrentLiftCountRequested",{RWCoachActions:C});
  for(const words of ["How many sets do I have left on this exercise?","Hey Coach, how many working sets remain on the current lift?",
    "Is this my last working set for this exercise?"]) assert.equal(read(words),true,words);
  for(const words of ["How many sets are left in this workout?","Remove the last set of this lift.","How many sets are left on Bench Press?",
    "How many sets are left on this exercise and pause my rest timer?","How many sets are left on this exercise tomorrow?"])
    assert.equal(read(words),false,words);
});

// -------- deload week (program modification) --------
test("reads requests for a deload week", () => {
  assert.deepEqual(C.parseDeload("make next week a deload"), {week:"next"});
  assert.deepEqual(C.parseDeload("Make this week a deload week"), {week:"this"});
  assert.deepEqual(C.parseDeload("deload week 6"), {week:6});
  assert.deepEqual(C.parseDeload("I need a deload"), {week:"next"});
  assert.deepEqual(C.parseDeload("give me a deload week in week 3"), {week:3});
  assert.deepEqual(C.parseDeload("do a deload this week"), {week:"this"});
  assert.deepEqual(C.parseDeload("turn week 4 into a deload"), {week:4});
  for (const q of ["what's a deload?", "should I deload next week", "do I need a deload", "make next week harder", "deload week 99", "how often should I deload"])
    assert.equal(C.parseDeload(q), null, q);
});

test("a deload lightens one week and leaves the rest of the plan alone", () => {
  const p = program(), snapshot = JSON.stringify(p);
  const r = C.planDeload(p, {week:3, currentWeek:2}, LIB);
  assert.equal(JSON.stringify(p), snapshot);
  const wk = w => r.next.blocks.find(b => b.weeks.includes(w));
  assert.equal(wk(3).name, "Deload");
  assert.deepEqual(wk(3).weeks, [3]);
  const lower = wk(3).days.find(d => d.dow === 1).items;
  assert.deepEqual(lower.map(i => [i.sets, i.load || ""]), [[2, "250 lb"], [2, "315 lb"], [2, ""]]);
  assert.equal(wk(3).days.find(d => d.dow === 3).items[0].reps, "30 min", "cardio stays as planned");
  assert.deepEqual(wk(2).days.find(d => d.dow === 1).items.map(i => i.sets), [3, 3, 4]);
  assert.deepEqual(wk(4).days.find(d => d.dow === 1).items.map(i => i.sets), [3, 3, 4]);
  assert.equal(r.count, 4);
  assert.equal(C.planDeload(r.next, {week:3, currentWeek:2}, LIB).reason, "already");
  assert.equal(C.planDeload(p, {week:1, currentWeek:2}, LIB).reason, "past");
  assert.equal(C.planDeload(p, {week:9, currentWeek:2}, LIB).reason, "range");
  const skip = C.planDeload(p, {week:2, currentWeek:2, skip:[1, 2]}, LIB);
  assert.deepEqual(skip.next.blocks.find(b => b.weeks.includes(2)).days.find(d => d.dow === 1).items.map(i => i.sets), [3, 3, 4], "a done day stays");
  assert.equal(C.planDeload(p, {week:2, currentWeek:2, skip:[1, 2, 4, 5]}, LIB).reason, "nothing");
});

test("reads requests for a deload every few weeks", () => {
  assert.deepEqual(C.parseDeloadEvery("add a deload every 4th week"), {every:4});
  assert.deepEqual(C.parseDeloadEvery("Deload every four weeks"), {every:4});
  assert.deepEqual(C.parseDeloadEvery("make every fourth week a deload week"), {every:4});
  assert.deepEqual(C.parseDeloadEvery("every 3rd week should be a deload"), {every:3});
  assert.deepEqual(C.parseDeloadEvery("schedule a deload week every 6 weeks"), {every:6});
  assert.deepEqual(C.parseDeloadEvery("deload every other week"), {every:2});
  assert.deepEqual(C.parseDeloadEvery("I want a deload every 4 weeks from now on"), {every:4});
  for (const q of ["deload every week", "should I deload every 4th week", "how often should I deload?", "make next week a deload", "add a deload"])
    assert.equal(C.parseDeloadEvery(q), null, q);
  assert.equal(C.parseDeload("add a deload every 4th week"), null, "one-week deload doesn't claim it");
});

test("a deload every few weeks lightens each matching week from now on", () => {
  const p = program(), snapshot = JSON.stringify(p);
  const r = C.planDeloadEvery(p, {every:2, currentWeek:3}, LIB);
  assert.equal(JSON.stringify(p), snapshot);
  const total = p.weeksTotal || Math.max(...p.blocks.flatMap(b => b.weeks));
  const expected = [];
  for (let w = 4; w <= total; w += 2) expected.push(w);
  assert.deepEqual(r.deloadWeeks, expected, "week 2 has passed");
  const wk = (plan, w) => plan.blocks.find(b => b.weeks.includes(w));
  for (const w of expected) assert.equal(wk(r.next, w).name, "Deload", `week ${w}`);
  assert.notEqual(wk(r.next, 3).name, "Deload");
  assert.notEqual(wk(r.next, 5).name, "Deload");
  assert.deepEqual(wk(r.next, 5).days, wk(p, 5).days, "an odd week stays as planned");
  const again = C.planDeloadEvery(r.next, {every:2, currentWeek:3}, LIB);
  assert.equal(again.reason, "already");
  const one = C.planDeload(p, {week:4, currentWeek:3}, LIB).next;
  const mixed = C.planDeloadEvery(one, {every:2, currentWeek:3}, LIB);
  assert.deepEqual(mixed.deloadWeeks, expected.slice(1), "an existing deload week stays");
  assert.equal(mixed.already, 1);
  assert.equal(C.planDeloadEvery(p, {every:total + 1, currentWeek:1}, LIB).reason, "range");
  const done = C.planDeloadEvery(p, {every:2, currentWeek:4, skip:{4:[1, 2]}}, LIB);
  assert.deepEqual(wk(done.next, 4).days.find(d => d.dow === 1), wk(p, 4).days.find(d => d.dow === 1), "a done day stays");
  assert.notDeepEqual(wk(done.next, 4).days.find(d => d.dow === 4), wk(p, 4).days.find(d => d.dow === 4), "a day still ahead is lighter");
});

test("a deload trims and lightens individual planned sets", () => {
  const p = program();
  const sq = p.blocks[0].days[0].items[0];
  C.storeSetTargets(sq, [{t:"w", r:"5", w:"135", u:"lb"}, {t:"n", r:"5", w:"275", u:"lb"}, {t:"n", r:"5", w:"285", u:"lb"}, {t:"n", r:"3", w:"295", u:"lb"}]);
  const r = C.planDeload(p, {week:2, currentWeek:1}, LIB);
  const item = r.next.blocks.find(b => b.weeks.includes(2)).days[0].items[0];
  assert.deepEqual(C.activeSetTargets(item).map(x => [x.t, x.w]), [["w", "135"], ["n", "250"], ["n", "255"]], "warm-ups stay as planned");
  const rpe = program();
  rpe.blocks[0].days[1].items[0].load = "RPE 10";
  assert.equal(C.planDeload(rpe, {week:2, currentWeek:1}, LIB).next.blocks.find(b => b.weeks.includes(2)).days[1].items[0].load, "RPE 8");
  const other = r.next.blocks.find(b => b.weeks.includes(3)).days[0].items[0];
  assert.equal(C.activeSetTargets(other).length, 4, "other weeks keep their sets");
});

// -------- harder or easier phase (program modification) --------
test("reads requests to make the plan harder or easier", () => {
  assert.deepEqual(C.parseIntensity("make my workouts harder"), {direction:"harder", scope:null});
  assert.deepEqual(C.parseIntensity("Make my workouts easier for the rest of the phase"), {direction:"easier", scope:"phase"});
  assert.deepEqual(C.parseIntensity("make my training a bit harder from now on"), {direction:"harder", scope:"program"});
  assert.deepEqual(C.parseIntensity("make the program more challenging for the rest of the program"), {direction:"harder", scope:"program"});
  assert.deepEqual(C.parseIntensity("make next week easier"), {direction:"easier", scope:"week", week:"next"});
  assert.deepEqual(C.parseIntensity("make my workouts a little easier this week"), {direction:"easier", scope:"week", week:"this"});
  assert.deepEqual(C.parseIntensity("make my lifting tougher for the rest of the block"), {direction:"harder", scope:"phase"});
  for (const q of ["why are my workouts harder", "make bench harder", "make it harder", "should I make my workouts harder",
    "make my workouts harder?", "my workouts are too easy", "make my workouts shorter", "make next week a deload"])
    assert.equal(C.parseIntensity(q), null, q);
});

test("a harder or easier phase adds or removes one working set and leaves weights alone", () => {
  const p = program(), snapshot = JSON.stringify(p);
  const r = C.planIntensity(p, {direction:"harder", scope:"phase", currentWeek:2}, LIB);
  assert.equal(JSON.stringify(p), snapshot);
  const wk = w => r.next.blocks.find(b => b.weeks.includes(w));
  assert.deepEqual(r.weeks, [2, 4]);
  assert.deepEqual(wk(2).days.find(d => d.dow === 1).items.map(i => [i.sets, i.load || ""]), [[4, "275 lb"], [4, "350 lb"], [5, ""]]);
  assert.equal(wk(2).days.find(d => d.dow === 3).items[0].sets, 1, "cardio stays as planned");
  assert.deepEqual(wk(1).days.find(d => d.dow === 1).items.map(i => i.sets), [3, 3, 4], "past weeks stay");
  assert.equal(wk(5).days[0].items[0].sets, 5, "the next phase stays");
  assert.equal(r.count, 12);
  const easy = C.planIntensity(p, {direction:"easier", scope:"program", currentWeek:2}, LIB);
  assert.deepEqual(easy.weeks, [2, 8]);
  assert.deepEqual(easy.next.blocks.find(b => b.weeks.includes(6)).days[0].items.map(i => i.sets), [4]);
  const capped = program();
  capped.blocks[0].days = [{dow:1, name:"Lower A", items:[{exId:"back-squat", ex:"Back squat", kind:"main", sets:6, reps:"5", rest:180}]}];
  assert.equal(C.planIntensity(capped, {direction:"harder", scope:"phase", currentWeek:1}, LIB).reason, "nothing");
  capped.blocks[0].days[0].items[0].sets = 8;
  assert.equal(C.planIntensity(capped, {direction:"harder", scope:"phase", currentWeek:1}, LIB).reason, "nothing", "8 sets stay 8, never fewer");
  const full = program(), sq = full.blocks[0].days[0].items[0];
  C.storeSetTargets(sq, [...Array(5)].map(() => ({t:"w", r:"5", w:"135", u:"lb"})).concat([...Array(5)].map(() => ({t:"n", r:"5", w:"275", u:"lb"}))));
  const grown = C.planIntensity(full, {direction:"harder", scope:"week", currentWeek:2, week:2}, LIB);
  const kept = grown.next.blocks.find(b => b.weeks.includes(2)).days[0].items[0];
  assert.deepEqual(C.activeSetTargets(kept).map(x => x.t).join(""), "wwwwwnnnnn", "full planned sets stay as they are");
  capped.blocks[0].days[0].items[0].sets = 2;
  assert.equal(C.planIntensity(capped, {direction:"easier", scope:"phase", currentWeek:1}, LIB).reason, "nothing");
});

test("a harder phase leaves done days and deload weeks alone, and grows planned sets", () => {
  const p = program();
  const r = C.planIntensity(p, {direction:"harder", scope:"phase", currentWeek:2, skip:{2:[1]}}, LIB);
  const wk = w => r.next.blocks.find(b => b.weeks.includes(w));
  assert.deepEqual(wk(2).weeks, [2]);
  assert.deepEqual(wk(2).days.find(d => d.dow === 1).items.map(i => i.sets), [3, 3, 4], "a done day stays");
  assert.deepEqual(wk(2).days.find(d => d.dow === 2).items.map(i => i.sets), [5, 5, 5]);
  assert.deepEqual(wk(3).days.find(d => d.dow === 1).items.map(i => i.sets), [4, 4, 5], "later weeks still change");
  const deload = C.planDeload(program(), {week:3, currentWeek:2}, LIB).next;
  const d = C.planIntensity(deload, {direction:"harder", scope:"phase", currentWeek:2}, LIB);
  assert.deepEqual(d.next.blocks.find(b => b.weeks.includes(3)).days.find(x => x.dow === 1).items.map(i => i.sets), [2, 2, 2], "the deload stays light");
  assert.equal(d.deloads, 1);
  assert.deepEqual(d.weeks, [2, 4], "the phase runs on past its deload week");
  const sets = program(), sq = sets.blocks[0].days[0].items[0];
  C.storeSetTargets(sq, [{t:"w", r:"5", w:"135", u:"lb"}, {t:"n", r:"5", w:"275", u:"lb"}, {t:"n", r:"3", w:"295", u:"lb"}]);
  const s = C.planIntensity(sets, {direction:"harder", scope:"week", currentWeek:2, week:2}, LIB);
  const item = s.next.blocks.find(b => b.weeks.includes(2)).days[0].items[0];
  assert.deepEqual(C.activeSetTargets(item).map(x => [x.t, x.r, x.w]), [["w", "5", "135"], ["n", "5", "275"], ["n", "3", "295"], ["n", "3", "295"]]);
  const fewer = C.planIntensity(sets, {direction:"easier", scope:"week", currentWeek:2, week:2}, LIB);
  assert.deepEqual(C.activeSetTargets(fewer.next.blocks.find(b => b.weeks.includes(2)).days[0].items[0]).map(x => x.t), ["w", "n", "n"], "main lifts keep two working sets");
});

// -------- replace one day's workout with another day's --------
test("reads requests to replace one day's workout with another's", () => {
  assert.deepEqual(C.parseDayCopy("replace Saturday with Monday's workout"), {from:1, to:6, copy:true, replace:true, scope:null});
  assert.deepEqual(C.parseDayCopy("make Tuesday the same as Monday"), {from:1, to:2, copy:true, replace:true, scope:null});
  assert.deepEqual(C.parseDayCopy("do my Monday workout on Thursday instead"), {from:1, to:4, copy:true, replace:true, scope:null});
  assert.equal(C.parseDayCopy("replace my Thursday workout with my Monday workout every week").scope, "program");
  assert.equal(C.parseDayCopy("replace Thursday with Monday this week").scope, "week");
  for (const q of ["replace squats with leg press", "replace Monday with Monday", "should I replace Thursday with Monday", "replace Thursday with Monday?"])
    assert.equal(C.parseDayCopy(q), null, q);
});

test("replacing a day puts a copy of the other day in its place", () => {
  const p = program(), snapshot = JSON.stringify(p);
  const r = C.planDayMove(p, {from:1, to:4, copy:true, replace:true, scope:"phase", currentWeek:2});
  assert.equal(JSON.stringify(p), snapshot);
  const wk = w => r.next.blocks.find(b => b.weeks.includes(w));
  const thu = wk(2).days.filter(d => d.dow === 4);
  assert.equal(thu.length, 1, "one Thursday workout");
  assert.equal(thu[0].name, "Lower A");
  assert.deepEqual(thu[0].items.map(i => i.exId), wk(2).days.find(d => d.dow === 1).items.map(i => i.exId));
  assert.equal(wk(2).days.find(d => d.dow === 1).name, "Lower A", "Monday stays");
  assert.equal(wk(1).days.find(d => d.dow === 4).name, "Lower B", "past weeks stay");
  assert.equal(wk(5).days.find(d => d.dow === 1).name, "Lower A", "the next phase stays");
  assert.deepEqual(r.rows[0], {label:"Thursday · weeks 2–4", before:"Lower B", after:"Lower A (same as Monday)"});
  assert.equal(r.rows.length, 1);
  assert.equal(C.planDayMove(p, {from:1, to:4, copy:true, scope:"phase", currentWeek:2}).reason, "occupied", "a plain copy still refuses");
  const free = C.planDayMove(p, {from:1, to:6, copy:true, replace:true, scope:"phase", currentWeek:2});
  assert.equal(free.rows[0].before, "Rest day");
});

// -------- make a day a rest day --------
test("reads requests to make a day a rest day", () => {
  assert.deepEqual(C.parseDayRemove("make Friday a rest day"), {dow:5, remove:true, scope:null});
  assert.deepEqual(C.parseDayRemove("remove my Friday workout"), {dow:5, remove:true, scope:null});
  assert.equal(C.parseDayRemove("take Fridays off from now on").scope, "program");
  assert.equal(C.parseDayRemove("make Fridays rest days").scope, "program");
  assert.equal(C.parseDayRemove("skip Friday this week").scope, "week");
  assert.equal(C.parseDayRemove("cancel my Friday workout next week").nextWeek, true);
  assert.equal(C.parseDayRemove("drop Thursday's workout from my plan").dow, 4);
  for (const q of ["skip Friday", "remove lunges from Friday", "should I make Friday a rest day", "make Friday a rest day?", "make Friday harder"])
    assert.equal(C.parseDayRemove(q), null, q);
});

test("a rest day takes one weekday's workout off the weeks asked for", () => {
  const p = program(), snapshot = JSON.stringify(p);
  const r = C.planDayRemove(p, {dow:4, scope:"phase", currentWeek:2});
  assert.equal(JSON.stringify(p), snapshot);
  const wk = w => r.next.blocks.find(b => b.weeks.includes(w));
  assert.equal(wk(2).days.some(d => d.dow === 4), false);
  assert.equal(wk(4).days.some(d => d.dow === 4), false);
  assert.equal(wk(1).days.some(d => d.dow === 4), true, "past weeks stay");
  assert.equal(wk(2).days.length, 4, "other days stay");
  assert.deepEqual(r.rows[0], {label:"Thursday · weeks 2–4", before:"Lower B", after:"Rest day"});
  assert.equal(r.count, 1);
  const week = C.planDayRemove(p, {dow:4, scope:"week", currentWeek:2, week:3});
  assert.deepEqual(week.weeks, [3, 3]);
  assert.equal(week.next.blocks.find(b => b.weeks.includes(4)).days.some(d => d.dow === 4), true, "only week 3 changes");
  assert.equal(C.planDayRemove(p, {dow:6, scope:"phase", currentWeek:2}).reason, "missing");
  assert.equal(C.planDayRemove(p, {dow:1, scope:"week", currentWeek:6, week:6}).reason, "last", "the only workout stays");
});

test("saved equipment changes when the person says they got or lost gear, never for one workout", () => {
  const P = C.parseEquipmentChange;
  assert.deepEqual(P("I just bought a pull-up bar"), {add:["pb"]});
  assert.deepEqual(P("I got a squat rack and a barbell for my garage"), {add:["rk", "bb"]});
  assert.deepEqual(P("add kettlebells to my equipment"), {add:["kb"]});
  assert.deepEqual(P("I don't have a barbell anymore"), {remove:["bb"]});
  assert.deepEqual(P("my treadmill broke"), {remove:["tm"]});
  assert.deepEqual(P("I sold my rowing machine"), {remove:["rw"]});
  assert.deepEqual(P("remove the treadmill from my equipment"), {remove:["tm"]});
  assert.deepEqual(P("I bought a barbell, dumbbells and a bench"), {add:["bb", "db", "bn"]});
  assert.deepEqual(P("I bought a barbell, dumbbells, and a bench"), {add:["bb", "db", "bn"]});
  assert.deepEqual(P("remove the treadmill, the rowing machine from my equipment"), {remove:["tm", "rw"]});
  for (const q of ["I only have dumbbells today", "I got a new job", "what equipment do I need", "my bench",
    "I don't have a barbell", "I got 8 hours of sleep", "I got a barbell here", "can i use a pull-up bar"]) assert.equal(P(q), null, q);
  const labels = {bb:"Barbell", db:"Dumbbells", pb:"Pull-up bar", bw:"Bodyweight", tm:"Treadmill"};
  const add = C.planEquipmentChange(["bw", "db"], {add:["pb"]}, labels);
  assert.deepEqual(add.next, ["db", "pb"], "bodyweight-only no longer applies once gear is added");
  assert.deepEqual(add.rows, [{label:"Equipment", before:"Bodyweight, Dumbbells", after:"Dumbbells, Pull-up bar"}]);
  assert.deepEqual(C.planEquipmentChange(["db", "tm"], {remove:["tm"]}, labels).next, ["db"]);
  assert.match(C.planEquipmentChange(["pb"], {add:["pb"]}, labels).invalid, /already lists Pull-up bar/);
  assert.match(C.planEquipmentChange(["db"], {remove:["bb"]}, labels).invalid, /doesn’t list Barbell/);
});

test("food diary edits: a portion of what was logged, removing it, or moving it to another day", () => {
  const p = t => C.parseFoodLogEdit(t);
  assert.deepEqual(p("I only ate half of that"), {action:"scale", factor:0.5, target:{last:true}});
  assert.deepEqual(p("I ate two thirds of the oatmeal").target, {name:"oatmeal", day:"today"});
  assert.deepEqual(p("Remove the snack I just logged"), {action:"remove", target:{last:true}});
  assert.deepEqual(p("Move that meal to yesterday"), {action:"move", toDay:"yesterday", target:{last:true}});
  assert.deepEqual(p("I ate that yesterday"), {action:"move", toDay:"yesterday", target:{last:true}});
  assert.equal(p("move the protein bar to yesterday").loose, true);
  assert.equal(p("remove bench").loose, true);
  for (const t of ["remove it", "move that to yesterday", "delete the last set I logged", "remove bench from yesterday's workout",
    "should I eat half of that?", "I ate half of my workout", "I ate two saved portions of Oatmeal for lunch today",
    "I ate half a saved portion of oatmeal", "I had two servings of rice"]) assert.equal(p(t), null, t);
  const day = [{id:"a", name:"Oatmeal"}, {id:"b", name:"Protein bar"}, {id:"c", name:"Protein shake"}];
  assert.equal(C.findFoodEntry(day, {last:true}).entry.id, "c");
  assert.equal(C.findFoodEntry(day, {name:"oatmeal"}).entry.id, "a");
  assert.equal(C.findFoodEntry(day, {name:"protein"}).ambiguous, 2);
  assert.ok(C.findFoodEntry(day, {name:"bench"}, e => e.name, true).missing);
  assert.ok(C.findFoodEntry([], {last:true}).missing);
  const bar = {id:"b", name:"Protein bar", src:"manual", cal:210, protein:20, carbs:"", fat:7, coachIntake:{version:1, quantity:2}};
  const half = C.scaleFoodEntry(bar, 0.5);
  assert.deepEqual([half.cal, half.protein, half.carbs, half.fat, half.coachIntake.quantity, half.portionFactor], [105, 10, "", 3.5, 1, 0.5]);
  assert.equal(C.scaleFoodEntry({id:"x", name:"Water"}, 0.5), null);
  assert.equal(C.scaleFoodEntry({id:"x", cal:15000}, 2), null);
  assert.deepEqual(p("Change that serving to eight ounces"), {action:"amount", amount:{value:8, unit:"oz"}, target:{last:true}});
  assert.deepEqual(p("the rice was 150 g"), {action:"amount", amount:{value:150, unit:"g"}, target:{name:"rice", day:"today"}});
  for (const t of ["change my protein target to 180 grams", "change my protein to 180 grams", "make that 8 reps", "make that 100 lbs"])
    assert.equal(p(t), null, t);
  const chicken = C.resizeFoodEntry({id:"k", name:"Chicken breast (6 oz)", cal:270, protein:51, fat:6}, {value:8, unit:"oz"});
  assert.deepEqual([chicken.next.name, chicken.next.cal, chicken.next.protein, chicken.next.fat], ["Chicken breast (8 oz)", 360, 68, 8]);
  assert.ok(C.resizeFoodEntry({id:"o", name:"Oatmeal", cal:300}, {value:8, unit:"oz"}).unknown);
  assert.ok(C.resizeFoodEntry({id:"r", name:"Rice (200 g)", cal:260}, {value:200, unit:"g"}).same);
  assert.equal(Math.round(C.resizeFoodEntry({id:"r", name:"Rice (200 g)", cal:260}, {value:7, unit:"oz"}).next.cal), 258);
});

test("food diary edits: a count eaten instead of the count logged, or the same food twice", () => {
  const p = t => C.parseFoodLogEdit(t);
  assert.deepEqual(p("i ate 2 eggs not 3"), {action:"scale", factor:2 / 3, target:{name:"eggs", day:"today"}, counts:{ate:2, logged:3}});
  assert.deepEqual(p("I only had one slice of pizza instead of two").counts, {ate:1, logged:2});
  assert.deepEqual(p("i had 3 eggs, not 2").factor, 1.5);
  assert.deepEqual(p("i ate 2 eggs not 3 yesterday").target, {name:"eggs", day:"yesterday"});
  // "Two eggs instead of three" was read as double the entry "eggs instead of three".
  assert.deepEqual(p("i ate two eggs instead of three").target, {name:"eggs", day:"today"});
  assert.deepEqual(p("i had the protein bar twice"), {action:"scale", factor:2, target:{name:"protein bar", day:"today"}});
  assert.deepEqual(p("I had it twice"), {action:"scale", factor:2, target:{last:true}});
  for (const t of ["i ate 3 eggs not 3", "i had 2 sets not 3", "i ate 30 eggs not 3"]) assert.equal(p(t), null, t);
  // A fraction said with a count after it stays a fraction of the entry.
  assert.deepEqual(p("i ate two thirds of the oatmeal instead of one"), {action:"scale", factor:2 / 3, target:{name:"oatmeal", day:"today"}});
  assert.deepEqual(p("i ate a third of the oatmeal instead of one"), {action:"scale", factor:1 / 3, target:{name:"oatmeal", day:"today"}});
  const eggs = C.scaleFoodEntry({id:"e", name:"Eggs (3 large)", cal:210, protein:18, fat:15}, 2 / 3);
  assert.deepEqual([eggs.cal, eggs.protein, eggs.fat], [140, 12, 10]);
});

test("food diary edits: servings said against servings logged, and the wrong day said with the right one", () => {
  const p = t => C.parseFoodLogEdit(t);
  assert.deepEqual(p("that was 2 servings not 1"), {action:"scale", factor:2, target:{last:true}, counts:{ate:2, logged:1, unit:"serving"}});
  assert.deepEqual(p("the oatmeal was one serving instead of two"),
    {action:"scale", factor:0.5, target:{name:"oatmeal", day:"today"}, counts:{ate:1, logged:2, unit:"serving"}});
  assert.deepEqual(p("i had the protein bar yesterday, not today"), {action:"move", toDay:"yesterday", target:{name:"protein bar", day:"today"}});
  assert.deepEqual(p("i ate it yesterday not today"), {action:"move", toDay:"yesterday", target:{last:true}});
  // Without a food word the name has to match a diary entry, so "bench was today, not yesterday" still reaches the workout history.
  assert.deepEqual(p("the oatmeal was from yesterday not today"), {action:"move", toDay:"yesterday", target:{name:"oatmeal", day:"today"}, loose:true});
  assert.equal(p("bench was today not yesterday").loose, true);
  for (const t of ["it was yesterday not today", "that was 2 servings not 2", "the oatmeal was yesterday not yesterday", "i had 2 servings yesterday not today"])
    assert.equal(p(t), null, t);
});

test("food diary edits: a new name for one entry, or a copy of it logged again", () => {
  const p = t => C.parseFoodLogEdit(t);
  assert.deepEqual(p("Rename the protein bar to Quest Bar"), {action:"rename", name:"Quest Bar", target:{name:"protein bar", day:"today"}, loose:true});
  assert.deepEqual(p("change the name of that to greek yogurt"), {action:"rename", name:"Greek yogurt", target:{last:true}});
  assert.deepEqual(p("rename the oatmeal I ate yesterday to steel cut oats").target, {name:"oatmeal", day:"yesterday"});
  assert.deepEqual(p("log the protein bar again"), {action:"repeat", target:{name:"protein bar", day:"today"}, fallbackDay:"yesterday"});
  assert.deepEqual(p("I had another protein bar"), {action:"repeat", target:{name:"protein bar", day:"today"}, fallbackDay:"yesterday"});
  assert.deepEqual(p("log the chicken from yesterday again"), {action:"repeat", target:{name:"chicken", day:"yesterday"}});
  assert.deepEqual(p("i had it again"), {action:"repeat", target:{last:true}});
  // The same name, a name with no letters, a day that doesn't say which entry, and workout words aren't read.
  for (const t of ["rename the oatmeal to oatmeal", "rename the oatmeal to 123", "i had the oatmeal yesterday again", "add another set",
    "rename yesterday's workout to push day"]) assert.equal(p(t), null, t);
});

test("food diary edits: a food said not eaten is removed; more than one entry is never read as one", () => {
  const p = t => C.parseFoodLogEdit(t);
  assert.deepEqual(p("I didn't eat the oatmeal"), {action:"remove", target:{name:"oatmeal", day:"today"}});
  assert.deepEqual(p("i never ate that"), {action:"remove", target:{last:true}});
  assert.deepEqual(p("i didn't drink the protein shake yesterday"), {action:"remove", target:{name:"protein shake", day:"yesterday"}});
  // "Have" alone needs a matching diary entry, so "I didn't have time" goes on to other readers.
  assert.deepEqual(p("i didn't have the protein bar"), {action:"remove", target:{name:"protein bar", day:"today"}, loose:true});
  // A portion said with the negative isn't a food never eaten, and a food named "All Bran" is still one entry.
  for (const t of ["I didn't eat the oatmeal, only half", "i didn't eat all of the oatmeal", "i didn't eat the whole protein bar"]) assert.equal(p(t), null, t);
  assert.deepEqual(p("remove All Bran from my food log"), {action:"remove", target:{name:"all bran", day:"today"}});
  assert.deepEqual(p("the All Bran was 250 calories").target, {name:"all bran", day:"today"});
  for (const t of ["delete everything i logged today", "remove the last two things i logged", "remove all of it"]) {
    assert.equal(p(t), null, t);
    assert.equal(C.parseHistoryCorrection(t), null, t);
  }
  // Removing many entries at once gets one plain answer; one named entry, "undo that" and a bare "remove everything" don't.
  const b = t => C.parseBulkRemoval(t);
  assert.deepEqual(b("delete everything I logged today"), {scope:"any", day:"today"});
  assert.deepEqual(b("clear my food log"), {scope:"food", day:"today", whole:true});
  assert.deepEqual(b("wipe yesterday's diary"), {scope:"food", day:"yesterday", whole:true});
  assert.deepEqual(b("delete all my meals from yesterday"), {scope:"food", day:"yesterday", whole:true});
  // The whole day's diary, said with "all", is cleared after a review; it is never read as a food or a lift named "all my food".
  for (const [t, day] of [["remove all my food from yesterday", "yesterday"], ["remove all the food I logged yesterday", "yesterday"], ["delete all of today's meals", "today"], ["clear today's food diary", "today"]])
    assert.deepEqual(b(t), {scope:"food", day, whole:true}, t);
  // Only some of the day (the snacks) still gets the plain answer.
  assert.deepEqual(b("delete all my snacks from today"), {scope:"food", day:"today"});
  assert.deepEqual(b("delete all the sets I logged today"), {scope:"workout", day:"today"});
  assert.equal(C.parseHistoryCorrection("delete all the sets I logged today"), null);
  // A named lift's sets go to the reader that removes them.
  assert.deepEqual(C.parseHistoryCorrection("delete the first two sets of bench yesterday"), {daysAgo:1, exercise:"bench", dropFirst:2});
  for (const t of ["delete the first two sets of bench yesterday", "remove the last two sets of squats"]) assert.equal(b(t), null, t);
  assert.deepEqual(b("delete the last two sets"), {scope:"workout", day:"today"});
  for (const t of ["remove the oatmeal", "remove All Bran from my food log", "undo that", "remove everything", "undo everything", "delete my last set", "clear my log", "how do I clear my food log?"])
    assert.equal(b(t), null, t);
});

test("food diary edits: servings said with no count logged", () => {
  const p = t => C.parseFoodLogEdit(t);
  assert.deepEqual(p("the oatmeal was 2 servings"), {action:"scale", servings:2, target:{name:"oatmeal", day:"today"}});
  assert.deepEqual(p("change the oatmeal to 2 servings"), {action:"scale", servings:2, target:{name:"oatmeal", day:"today"}});
  assert.deepEqual(p("make the protein bar 2 servings"), {action:"scale", servings:2, target:{name:"protein bar", day:"today"}});
  assert.deepEqual(p("make that 1.5 servings"), {action:"scale", servings:1.5, target:{last:true}});
  assert.deepEqual(p("the chicken was half a serving yesterday"), {action:"scale", servings:0.5, target:{name:"chicken", day:"yesterday"}});
  // Servings said against servings logged keep their counts; a meal, a daily target or a workout isn't one entry.
  assert.deepEqual(p("the oatmeal was 2 servings, not 1").counts, {ate:2, logged:1, unit:"serving"});
  for (const t of ["lunch was 2 servings", "make my protein 2 servings", "set my sets to 2 servings", "the oatmeal was 0 servings", "the oatmeal was 30 servings"])
    assert.equal(p(t), null, t);
});

test("food diary edits: an entry swapped for another food", () => {
  const p = t => C.parseFoodLogEdit(t);
  assert.deepEqual(p("I had a banana instead of the oatmeal"), {action:"swap", food:"Banana", target:{name:"oatmeal", day:"today"}});
  assert.deepEqual(p("I had the protein bar instead of the oatmeal yesterday"), {action:"swap", food:"Protein bar", target:{name:"oatmeal", day:"yesterday"}});
  assert.deepEqual(p("I had chicken instead of steak for dinner"), {action:"swap", food:"Chicken", target:{name:"steak", day:"today"}});
  // Without "ate" or "had", the words may be a lift ("swap squats for leg press"), so a diary entry by that name must exist.
  assert.deepEqual(p("swap the oatmeal for a banana"), {action:"swap", food:"Banana", target:{name:"oatmeal", day:"today"}, loose:true});
  assert.deepEqual(p("the oatmeal was actually granola"), {action:"swap", food:"Granola", target:{name:"oatmeal", day:"today"}, loose:true});
  // Counts, fractions, values, days and words that aren't a food keep their own readers or none.
  assert.equal(p("I ate 2 eggs instead of 3").action, "scale");
  assert.deepEqual(p("I had half instead of the whole thing"), {action:"scale", factor:0.5, target:{last:true}});
  // "Half instead of the oatmeal" names no portion of one entry; it's never read as the last entry.
  assert.equal(p("I had half instead of the oatmeal"), null);
  assert.equal(p("the oatmeal was actually 250 calories").action, "values");
  for (const t of ["the chicken was actually yesterday", "it was actually lunch", "my workout was actually great", "I had it instead of the oatmeal"])
    assert.equal(p(t), null, t);
});

test("food diary edits: yesterday's food copied into today", () => {
  const p = t => C.parseFoodLogEdit(t), copy = {action:"copyDay", from:"yesterday", to:"today"};
  for (const t of ["copy yesterday's food to today", "Repeat yesterday’s meals", "log yesterday's food diary again", "copy my food from yesterday to today",
    "I ate the same as yesterday", "I had the same thing as yesterday", "log the same food as yesterday", "same food as yesterday", "add yesterday's entries"])
    assert.deepEqual(p(t), copy, t);
  // A workout, a meal or another day isn't this copy.
  for (const t of ["copy yesterday's workout", "repeat yesterday's breakfast", "copy today's food to tomorrow", "I did the same as yesterday", "did I eat the same as yesterday?"])
    assert.notDeepEqual(p(t), copy, t);
});

test("food diary edits: one entry's calories and macros, said as numbers", () => {
  const p = t => C.parseFoodLogEdit(t);
  assert.deepEqual(p("the protein bar was 250 calories"), {action:"values", values:{cal:250}, target:{name:"protein bar", day:"today"}});
  assert.deepEqual(p("the oatmeal had 30g protein"), {action:"values", values:{protein:30}, target:{name:"oatmeal", day:"today"}});
  assert.deepEqual(p("that was 250 calories"), {action:"values", values:{cal:250}, target:{last:true}});
  assert.deepEqual(p("the protein bar yesterday had 22 g protein, 30 g carbs and 8 g fat"),
    {action:"values", values:{protein:22, carbs:30, fat:8}, target:{name:"protein bar", day:"yesterday"}});
  for (const t of ["change the calories of my protein bar to 250", "change the protein bar's calories to 250"])
    assert.deepEqual(p(t), {action:"values", values:{cal:250}, target:{name:"protein bar", day:"today"}}, t);
  // A day's or meal's total, a daily target and a value named twice aren't one entry's values.
  for (const t of ["i had 2000 calories yesterday", "lunch was 600 calories", "my protein was 150 g yesterday", "change my protein to 180",
    "the oatmeal had 30 g protein and 40 g protein", "bench yesterday was 225"]) assert.equal(p(t), null, t);
  // "The protein bar's protein" is the entry, not the daily target.
  assert.equal(C.parseNutrition("change the protein bar's protein to 20"), null);
  assert.deepEqual(C.parseNutrition("set today's protein to 150"), {protein:{value:150}});
  assert.deepEqual(C.parseNutrition("change my protein to 180"), {protein:{value:180}});
  const bar = {id:"b", name:"Protein bar", cal:210, protein:20, carbs:22, fat:7};
  assert.deepEqual(C.setFoodValues(bar, {cal:250}), {next:{...bar, cal:250}, changed:["cal"]});
  assert.ok(C.setFoodValues(bar, {cal:210, protein:20}).same);
  assert.equal(C.setFoodValues(bar, {cal:25000}), null);
  // Calories figured from macros are figured again; a stated calorie count replaces them.
  const macro = {...bar, cal:227, calFromMacros:true};
  assert.deepEqual(C.setFoodValues(macro, {protein:25}).next.cal, 25 * 4 + 22 * 4 + 7 * 9);
  assert.equal(C.setFoodValues(macro, {protein:25}).next.calFromMacros, true);
  assert.equal("calFromMacros" in C.setFoodValues(macro, {cal:240}).next, false);
  assert.equal("calFromMacros" in C.setFoodValues({...macro, carbs:""}, {protein:25}).next, false);
});

test("goals, movement limits and exercises to avoid change in the profile, never for one workout", () => {
  const P = q => C.parseProfileChange(q, LIB);
  assert.deepEqual(P("my main goal is fat loss now"), {goal:"fatloss"});
  assert.deepEqual(P("change my goal to build muscle"), {goal:"muscle"});
  assert.deepEqual(P("my goal is to get stronger"), {goal:"strength"});
  assert.deepEqual(P("add endurance to my goals"), {addGoals:["conditioning"]});
  assert.deepEqual(P("remove fat loss from my goals"), {removeGoals:["fatloss"]});
  assert.deepEqual(P("avoid knee stress"), {addLimits:["knee"]});
  assert.deepEqual(P("go easy on my shoulders"), {addLimits:["shoulder"]});
  assert.deepEqual(P("my knees are fine now"), {removeLimits:["knee"]});
  assert.deepEqual(P("no more high impact"), {addLimits:["impact"]});
  assert.deepEqual(P("never give me burpees"), {avoidExercises:[{name:"burpee", count:1}]});
  assert.equal(P("don't give me lunges anymore").avoidExercises[0].name, "lunge", "a family word leaves out every lunge");
  assert.ok(P("don't give me lunges anymore").avoidExercises[0].count > 1);
  assert.deepEqual(P("I can do burpees again"), {allowExercises:[{name:"burpee", count:1}]});
  for (const q of ["avoid burpees", "avoid knee stress today", "what's my goal", "no more squats today", "set my goal to 2000 calories",
    "stop the timer", "my goal is world peace", "should I avoid knee stress?"]) assert.equal(P(q), null, q);
  const labels = {goals:{general:"General health and fitness", fatloss:"Fat loss", muscle:"Build muscle"}, limits:{knee:"Knee stress", impact:"High-impact movements"}};
  const goal = C.planProfileChange({goals:["muscle", "general"]}, {goal:"fatloss"}, labels);
  assert.deepEqual(goal.next, ["fatloss", "muscle", "general"]);
  assert.match(goal.say, /fat loss your main goal in place of build muscle/);
  assert.match(C.planProfileChange({goals:["fatloss"]}, {goal:"fatloss"}, labels).invalid, /already fat loss/);
  assert.match(C.planProfileChange({goals:["fatloss"]}, {removeGoals:["fatloss"]}, labels).invalid, /at least one goal/);
  assert.deepEqual(C.planProfileChange({limits:["impact"]}, {addLimits:["knee"]}, labels).next, ["impact", "knee"]);
  assert.deepEqual(C.planProfileChange({limits:["impact", "knee"]}, {removeLimits:["knee"]}, labels).next, ["impact"]);
  const avoid = C.planProfileChange({avoid:"Burpee"}, {avoidExercises:[{name:"lunge", count:7}]}, labels);
  assert.equal(avoid.next, "Burpee, lunge");
  assert.match(avoid.say, /leaves out 7 exercises/);
  assert.match(C.planProfileChange({avoid:"Burpee"}, {avoidExercises:[{name:"burpee", count:1}]}, labels).invalid, /already avoids/);
  assert.equal(C.planProfileChange({avoid:"Burpee, lunge"}, {allowExercises:[{name:"burpee", count:1}]}, labels).next, "lunge");
  assert.deepEqual(P("my goal is general health and fitness"), {goal:"general"});
  assert.equal(C.planProfileChange({avoid:"Reverse lunge"}, {avoidExercises:[{name:"lunge", count:7}]}, labels).next, "Reverse lunge, lunge",
    "one avoided variant doesn't cover the whole family");
  assert.equal(C.planProfileChange({avoid:"Reverse lunge"}, {allowExercises:[{name:"lunge", count:7}]}, labels).next, "");
  assert.match(C.planProfileChange({avoid:"lunge"}, {allowExercises:[{name:"reverse lunge", count:1}]}, labels).invalid, /every exercise with “lunge”/);
});

test("questions about logged progress are read-only and explain thin or mixed evidence", () => {
  const P = C.parseProgressQuestion;
  assert.deepEqual(P("How is my bench going?"), {kind:"trend", exercise:"bench"});
  assert.deepEqual(P("am I plateauing on squats?"), {kind:"stall", exercise:"squats"});
  assert.deepEqual(P("is my deadlift stuck"), {kind:"stall", exercise:"deadlift"});
  assert.deepEqual(P("how often do I deadlift"), {kind:"frequency", exercise:"deadlift"});
  assert.deepEqual(P("how often do I do bench press"), {kind:"frequency", exercise:"bench press"});
  assert.deepEqual(P("how consistent have I been?"), {kind:"consistency"});
  assert.deepEqual(P("how many workouts did I do this week"), {kind:"consistency"});
  for (const q of ["make my bench heavier", "how is my workout going", "am I plateauing", "how do I bench", "change my squat progress"])
    assert.equal(P(q), null, q);
  const day = d => Date.UTC(2026, 10, d), fmt = d => new Date(d).toISOString().slice(5, 10);
  const logs = [185, 185, 195, 200].map((weight, i) => ({date:day(1 + i * 7), weight, rpe:null}));
  assert.match(C.describeProgress("bench press", {status:"higher", unit:"lb", reps:8, logs}, null, {fmtDate:fmt}), /going up\. At 8 reps you went from 185 lb to 200 lb/);
  assert.match(C.describeProgress("bench press", {status:"setup"}, null), /same setup/);
  assert.match(C.describeProgress("bench press", {status:"insufficient"}, null, {seen:2}), /found 2 bench press sessions/);
  assert.match(C.describeProgress("back squat", {status:"insufficient"}, {status:"review", weeks:5, sessions:[1, 2, 3, 4, 5, 6]}), /looks like a plateau.*6 sessions over 5 weeks/);
  assert.match(C.describeProgress("back squat", {status:"higher", unit:"kg", reps:5, logs}, {status:"changed"}, {fmtDate:fmt}), /^No plateau/);
  assert.match(C.describeProgress("back squat", {status:"insufficient"}, {status:"gaps"}), /gaps of more than three weeks/);
});

test("weekly volume questions count finished working sets, never pounds", () => {
  const {parseProgressQuestion:p, volumeGroup, countWorkingSets} = C;
  assert.deepEqual(p("How many sets did I do for chest this week?"), {kind:"volume", target:"chest", week:"this"});
  assert.deepEqual(p("what's my weekly volume"), {kind:"volume", target:null, week:"this"});
  assert.deepEqual(p("What’s my bench progress?"), {kind:"trend", exercise:"bench"});
  assert.deepEqual(p("what was my training volume for legs last week?"), {kind:"volume", target:"legs", week:"last"});
  assert.deepEqual(p("how many sets of bench did I do this week"), {kind:"volume", target:"bench", week:"this"});
  // Without a week, "how many sets did I do" stays with today's workout recap, and changes never parse as questions.
  assert.equal(p("how many sets did I do"), null);
  assert.equal(p("how many sets did I do for chest"), null);
  assert.equal(p("change my volume for chest"), null);
  assert.deepEqual(volumeGroup("my pecs").muscles, ["chest"]);
  assert.deepEqual(volumeGroup("quad").muscles, ["quads"]);
  assert.equal(volumeGroup("bench"), null);
  const day = 864e5, now = 100 * day;
  const set = (done, t = "n") => ({done, t, w:"100", r:"8", u:"lb"});
  const sessions = [
    {start:now - 1 * day, exercises:[{exId:"a", sets:[set(true), set(true), set(true, "w"), set(false)]}, {exId:"b", skipped:true, sets:[set(true)]}]},
    {start:now - 2 * day, completionOnly:true, exercises:[{exId:"a", sets:[set(true)]}]},
    {start:now - 3 * day, exercises:[{exId:"b", sets:[set(true)]}, {exId:"a", sets:[]}]},
    {start:now - 9 * day, exercises:[{exId:"a", sets:[set(true)]}]}
  ];
  const week = countWorkingSets(sessions, {from:now - 7 * day, to:now + 1});
  assert.equal(week.sets, 3, "warm-ups, unfinished sets, skipped exercises and completion-only records are left out");
  assert.equal(week.days, 2);
  assert.deepEqual([...week.byKey], [["a", 2], ["b", 1]]);
  assert.equal(countWorkingSets(sessions, {from:now - 7 * day, to:now + 1, include:e => e.exId === "a"}).sets, 2);
  const sided = [{start:now - day, exercises:[{exId:"c", sets:[{...set(true), side:"L"}, {...set(true), side:"R"}, {...set(true), side:"L"}, {...set(true), side:"R"}]}]}];
  assert.equal(countWorkingSets(sided, {from:now - 7 * day, to:now + 1}).sets, 2, "a left and right pair is one set");
});

test("should I deload reads every lift and never calls one stalled lift a whole-week deload", () => {
  const {parseProgressQuestion:p, describeDeload:d} = C;
  for (const q of ["Should I deload?", "do I need a deload week", "is it time for a deload", "am I due for a deload"])
    assert.deepEqual(p(q), {kind:"deload"}, q);
  assert.equal(p("make next week a deload"), null);
  assert.match(d([{name:"bench", trend:"insufficient", stall:"insufficient"}]), /can’t tell yet/);
  assert.match(d([{name:"bench", trend:"higher"}, {name:"squat", trend:"steady", stall:"changed"}]), /Nothing in your logs points to a deload right now. 2 lifts are/);
  const mixed = d([{name:"bench", trend:"higher"}, {name:"row", trend:"mixed"}]);
  assert.match(mixed, /1 lift is going up or holding steady\. Row has no clear direction yet\./, "a mixed trend is not counted as steady");
  assert.match(d([{name:"row", trend:"mixed"}]), /can’t call any lift steady either\. Row has no clear direction yet/);
  const one = d([{name:"bench", trend:"higher"}, {name:"back squat", trend:"steady", stall:"review"}]);
  assert.match(one, /Only one lift points that way: back squat looks stalled/);
  assert.match(one, /isn’t a strong case/);
  const two = d([{name:"back squat", trend:"steady", stall:"review"}, {name:"bench", trend:"lower"}]);
  assert.match(two, /A deload week looks reasonable: back squat looks stalled; bench has come down/);
  assert.match(two, /make next week a deload/);
  assert.match(two, /only your logged sets/);
});

test("recovery questions read check-ins and logged feedback, not lifts", () => {
  const {parseProgressQuestion:p, describeRecovery:r} = C;
  for (const q of ["How has my recovery been?", "how is my recovery going", "am I recovering well?", "have I been recovering ok lately",
    "how have I been sleeping?", "how has my sleep been lately", "am I overtraining?", "am I recovering well between workouts"])
    assert.deepEqual(p(q), {kind:"recovery"}, q);
  assert.equal(p("make my recovery better"), null);
  assert.equal(p("how is my bench going")?.kind, "trend");
  const z = {workouts:0, checked:0, poorSleep:0, lowEnergy:0, sore:0, flagged:0, pain:0, stoppedEarly:0, lighter:0};
  assert.match(r(z, z), /no saved workouts|don’t see any saved workouts/);
  assert.match(r(z, {...z, workouts:3}), /haven’t saved a workout in the last 4 weeks/);
  assert.match(r({...z, workouts:5}, z), /didn’t fill in the quick check-in before any of your 5 workouts/);
  const now = {...z, workouts:8, checked:6, poorSleep:3, lowEnergy:1, sore:0, flagged:3, pain:2, stoppedEarly:1, lighter:2};
  const text = r(now, {...z, workouts:8, checked:5, flagged:1});
  assert.match(text, /checked in before 6 of 8 workouts/);
  assert.match(text, /sleep was poor 3 times and energy was low 1 time\./);
  assert.match(text, /more often than the 4 weeks before, when 1 of 5 check-ins/);
  assert.match(text, /Coach lightened 2 workouts/);
  assert.match(text, /reported pain in 2 workouts and stopped an exercise early in 1 workout\./);
  assert.match(text, /not a medical judgment\. Pain that keeps coming back/);
  assert.match(r({...z, workouts:4, checked:3}, z), /None of them showed poor sleep/);
  assert.doesNotMatch(r({...z, workouts:4, checked:3, pain:1}, z), /keeps coming back/);
});

test("progress questions about body, food, cardio and plans aren't matched to a lift; muscle groups get a group read", () => {
  const {parseProgressQuestion:p, describeGroupTrend:g} = C;
  for (const q of ["how is my weight going", "how has my body weight been trending", "how is my diet going", "how is my protein going",
    "how are my macros going", "how is my cardio going", "how is my running going", "how are my steps going", "how is my program going",
    "how is my waist going", "how is my progress", "am I plateauing on weight loss", "how often do I do cardio"])
    assert.equal(p(q), null, q);
  assert.deepEqual(p("how often do I run"), {kind:"frequency", exercise:"run"});
  assert.deepEqual(p("how is my bench going"), {kind:"trend", exercise:"bench"});
  assert.deepEqual(p("how are my legs going"), {kind:"trend", exercise:"legs"});
  assert.match(g("chest", []), /don’t see any chest lifts/);
  const text = g("legs", [{name:"back squat", trend:"insufficient", stall:"review"}, {name:"leg press", trend:"higher"}, {name:"lunge", trend:"setup"}]);
  assert.match(text, /^Here’s how each leg lift you trained in the last 12 weeks is going\./);
  assert.match(text, /Back squat looks stalled\. Leg press is going up\. Lunge changed setup recently/);
  assert.match(text, /like “how is my bench going\?”/);
  const many = g("back", Array.from({length:7}, (_, i) => ({name:`row ${i}`, trend:"steady"})));
  assert.match(many, /2 more back lifts aren’t listed/);
});

test("a set someone did but didn't log is added to that past workout only after review", () => {
  const parse = C.parseHistoryCorrection;
  assert.deepEqual(parse("add a set of 8 at 135 to yesterday's bench"), {daysAgo:1, exercise:"bench", add:{count:1, reps:8, weight:135, unit:null}});
  assert.deepEqual(parse("I did one more set of bench yesterday, 8 reps at 135"), {daysAgo:1, exercise:"bench", add:{count:1, reps:8, weight:135, unit:null}});
  assert.deepEqual(parse("I forgot to log my last set of squats on Monday: 5 reps at 225"), {weekday:1, exercise:"squats", add:{count:1, reps:5, weight:225, unit:null}});
  assert.deepEqual(parse("add 2 sets of 10 at 50 lb to my curls from yesterday"), {daysAgo:1, exercise:"curls", add:{count:2, reps:10, weight:50, unit:"lb"}});
  assert.deepEqual(parse("I also did 3 sets of 10 curls at 30 yesterday"), {daysAgo:1, exercise:"curls", add:{count:3, reps:10, weight:30, unit:null}});
  assert.deepEqual(parse("add one more set to yesterday's squats, 5 at 225"), {daysAgo:1, exercise:"squats", add:{count:1, reps:5, weight:225, unit:null}});
  // Corrections and removals keep their meaning.
  assert.equal(parse("I actually did 10 reps on my last set of bench yesterday").add, undefined);
  assert.equal(parse("delete the last set of bench from yesterday").remove, true);
  assert.equal(parse("add a set to bench tomorrow"), null);

  const plan = C.planHistoryCorrection(SESSIONS, parse("add a set of 8 at 205 to yesterday's bench"), LIB, NOW).proposal;
  assert.equal(plan.op, "history_add_sets");
  assert.equal(plan.sessionId, "y");
  assert.deepEqual([plan.count, plan.reps, plan.weight, plan.total], [1, 8, 205, 4]);
  assert.match(plan.confirm, /with 3 logged sets\. I’ll add a set of 205 lb × 8 after them/);
  const stop = words => C.planHistoryCorrection(SESSIONS, parse(words), LIB, NOW);
  assert.match(stop("add a set of 8 to yesterday's bench").invalid, /Tell me the weight too/);
  assert.match(stop("add a set of 8 at 90 kg to yesterday's bench").invalid, /logged in pounds/);
  // An exercise that isn't in that workout yet is added as a new entry.
  const fresh = stop("add squats to yesterday's workout, 3 sets of 5 at 225").proposal;
  assert.equal(fresh.op, "history_add_exercise");
  assert.deepEqual([fresh.sessionId, fresh.count, fresh.reps, fresh.weight, fresh.others], ["y", 3, 5, 225, 2]);
  assert.match(fresh.exerciseName, /squat/i);
  assert.match(stop("I forgot to log 3 sets of squats yesterday").invalid, /Tell me the sets and reps too/);
});

test("spelled-out counts and named logged sets keep their meaning when adding sets", () => {
  const parse = C.parseHistoryCorrection;
  assert.deepEqual(parse("add three sets of eight at 135 to yesterday's bench"), {daysAgo:1, exercise:"bench", add:{count:3, reps:8, weight:135, unit:null}});
  assert.deepEqual(parse("add three sets of eight curls at 30 yesterday"), {daysAgo:1, exercise:"curls", add:{count:3, reps:8, weight:30, unit:null}});
  const fix = parse("I also did 8 reps at 135 on my last set of bench yesterday");
  assert.equal(fix.add, undefined);
  assert.deepEqual([fix.set, fix.reps, fix.weight], [-1, 8, 135]);
});

test("a past workout logged in the wrong unit keeps its numbers and changes only the unit, after review", () => {
  const parse = C.parseHistoryCorrection;
  assert.deepEqual(parse("yesterday's bench was kilos not pounds"), {daysAgo:1, unitTo:"kg", exercise:"bench"});
  assert.deepEqual(parse("I logged yesterday's bench in lb but it was kg"), {daysAgo:1, unitTo:"kg", exercise:"bench"});
  assert.deepEqual(parse("change yesterday's bench to kg"), {daysAgo:1, unitTo:"kg", exercise:"bench"});
  assert.deepEqual(parse("i did bench in kg yesterday not lb"), {daysAgo:1, unitTo:"kg", exercise:"bench"});
  assert.deepEqual(parse("my squat on monday was in kg not lb"), {weekday:1, unitTo:"kg", exercise:"squat"});
  assert.deepEqual(parse("yesterday's workout should be in kg"), {daysAgo:1, unitTo:"kg"});
  // A new weight is still a weight correction, and plans and settings aren't history.
  assert.equal(parse("the bench yesterday was 100 kg").unitTo, undefined);
  assert.equal(parse("change tomorrow's bench to kg"), null);
  assert.deepEqual(parse("delete yesterday's workout"), {daysAgo:1, deleteWorkout:true});

  const plan = words => C.planHistoryCorrection(SESSIONS, parse(words), LIB, NOW);
  const one = plan("yesterday's bench was kilos not pounds").proposal;
  assert.equal(one.op, "history_unit");
  assert.deepEqual([one.sessionId, one.from, one.to, one.changes.length], ["y", "lb", "kg", 3]);
  assert.ok(one.changes.every(c => c.ei === one.changes[0].ei));
  assert.match(one.confirm, /3 sets logged in pounds\. I’ll change them to kilograms and keep the numbers, so 205 lb × \d+ becomes 205 kg × \d+/);
  const all = plan("yesterday's workout should be in kg").proposal;
  assert.equal(all.op, "history_unit");
  assert.ok(all.changes.length >= one.changes.length);
  assert.match(plan("yesterday's bench was lb not kg").invalid, /already logged in lb\. Nothing changed\./);
  assert.match(plan("delete yesterday's workout").invalid, /open it in History/);
  // A name it can't read, one set or one side never widens to more sets.
  assert.deepEqual(parse("I used kg not lb for bench yesterday"), {daysAgo:1, unitTo:"kg", exercise:"bench"});
  assert.match(plan("kg not lb yesterday").question, /Which exercise was logged in the wrong unit/);
  assert.match(plan("yesterday's bench was kg not lb for set 2").invalid, /one set or one side, open the workout in History\. Nothing changed\./);
  assert.equal(parse("yesterday's squats were kg not lb on the left").scoped, true);
});

test("extra logged sets are trimmed from the end of a past exercise only after review", () => {
  const parse = C.parseHistoryCorrection;
  assert.deepEqual(parse("yesterday I did 2 sets of bench not 3"), {daysAgo:1, exercise:"bench", keepSets:2, wasSets:3});
  assert.deepEqual(parse("I only did 2 sets of bench yesterday"), {daysAgo:1, exercise:"bench", keepSets:2});
  // A plain report isn't a correction.
  assert.equal(parse("I did 3 sets of bench yesterday"), null);
  const plan = words => C.planHistoryCorrection(SESSIONS, parse(words), LIB, NOW);
  const trim = plan("I only did 2 sets of bench yesterday").proposal;
  assert.equal(trim.op, "history_trim_sets");
  assert.deepEqual([trim.sessionId, trim.keep, trim.setIndexes.length], ["y", 2, 1]);
  assert.match(trim.confirm, /with 3 logged sets\. I’ll remove the last one \(205 lb × \d+\), so 2 sets stay/);
  assert.match(plan("yesterday I did 2 sets of bench not 4").invalid, /shows 3 logged sets that day, not 4/);
  assert.match(plan("I only did 3 sets of bench yesterday").invalid, /already shows 3 logged sets/);
  assert.match(plan("I only did 4 sets of bench yesterday").invalid, /tell me the reps and weight/);
});

test("a set count said after the lift and day trims the same way", () => {
  const parse = C.parseHistoryCorrection, plan = words => C.planHistoryCorrection(SESSIONS, parse(words), LIB, NOW);
  for (const q of ["bench yesterday i only did 2 sets", "bench yesterday was only 2 sets", "bench yesterday should have been 2 sets"])
    assert.deepEqual(parse(q), {daysAgo:1, exercise:"bench", keepSets:2}, q);
  for (const q of ["bench yesterday i did 2 sets not 3", "bench yesterday was 2 sets, not 3"])
    assert.deepEqual(parse(q), {daysAgo:1, exercise:"bench", keepSets:2, wasSets:3}, q);
  assert.match(plan("bench yesterday i only did 2 sets").proposal.confirm, /I’ll remove the last one \(205 lb × \d+\), so 2 sets stay/);
  // A plain report still isn't a correction.
  assert.equal(parse("bench yesterday i did 3 sets"), null);
});

test("a set to remove, said after the lift and day or joined by from, is read the same way", () => {
  const parse = C.parseHistoryCorrection, plan = words => C.planHistoryCorrection(SESSIONS, parse(words), LIB, NOW);
  for (const q of ["bench yesterday drop the last set", "bench yesterday, delete the last set", "remove the last set from bench yesterday"])
    assert.deepEqual(parse(q), {daysAgo:1, exercise:"bench", set:-1, remove:true}, q);
  for (const q of ["bench yesterday remove set 2", "bench yesterday, remove the second set", "remove set 2 from my bench yesterday"])
    assert.deepEqual(parse(q), {daysAgo:1, exercise:"bench", set:2, remove:true}, q);
  assert.match(plan("bench yesterday drop the last set").proposal.confirm, /Set 3 shows 205 lb for 7 reps\. I’ll remove that set/);
  // Other requests after the lift and day keep their own meaning.
  assert.equal(parse("bench yesterday remove the note"), null);
});

test("a lift logged under the wrong name, said with actually or should have been, is offered for review", () => {
  const parse = C.parseHistoryCorrection, plan = words => C.planHistoryCorrection(SESSIONS, parse(words), LIB, NOW);
  for (const q of ["bench yesterday was actually incline bench", "my bench yesterday was actually incline", "yesterday's bench was really incline bench", "bench yesterday should have been incline bench"])
    assert.deepEqual(parse(q), {daysAgo:1, replaceFrom:"bench", replaceWith:"incline bench"}, q);
  assert.match(plan("bench yesterday was actually incline bench").proposal.confirm, /I’ll change it to Incline barbell bench press and keep the weights and reps as logged/);
  // How the lift went, a number or a set type isn't a new name, and without "actually" a plain description stays out.
  for (const q of ["bench yesterday was actually heavy", "bench yesterday was actually a struggle", "bench yesterday was actually 225", "squats yesterday were deep", "deadlift yesterday was conventional"])
    assert.equal(parse(q)?.replaceWith, undefined, q);
  assert.deepEqual(parse("bench yesterday was actually 2 sets"), {daysAgo:1, exercise:"bench", keepSets:2});
});

test("two set changes said with change … to read the same as two with was", () => {
  const parse = C.parseHistoryCorrection, plan = words => C.planHistoryCorrection(SESSIONS, parse(words), LIB, NOW);
  for (const q of ["change set 2 of bench yesterday to 6 reps and set 3 to 5 reps", "change set 2 of bench yesterday to 6 reps and set 3 to 5"])
    assert.deepEqual(parse(q), {daysAgo:1, exercise:"bench", perSet:[{set:2, reps:6}, {set:3, reps:5}]}, q);
  assert.deepEqual(parse("change set 2 of bench yesterday to 215 for 6 and set 3 to 225 for 5").perSet,
    [{set:2, weight:215, unit:null, reps:6}, {set:3, weight:225, unit:null, reps:5}]);
  assert.match(plan("change set 2 of bench yesterday to 6 reps and set 3 to 5").proposal.confirm,
    /I’ll change set 2 from 205 lb × 8 to 205 lb × 6 and set 3 from 205 lb × 7 to 205 lb × 5/);
});

test("a skipped lift said day first, and \"make set 2 … 6 reps\", are read; a whole workout or \"much\" isn't a lift", () => {
  const parse = C.parseHistoryCorrection, plan = words => C.planHistoryCorrection(SESSIONS, parse(words), LIB, NOW);
  for (const q of ["yesterday i didn't do bench", "yesterday, i didn't do bench", "i didn't do bench yesterday"])
    assert.deepEqual(parse(q), {daysAgo:1, exercise:"bench", removeExercise:true}, q);
  assert.deepEqual(parse("on monday i didn't do squats"), {weekday:1, exercise:"squats", removeExercise:true});
  for (const q of ["i didn't finish my workout yesterday", "i didn't finish the workout yesterday", "i didn't do much yesterday", "yesterday i didn't do anything"])
    assert.equal(parse(q), null, q);
  assert.deepEqual(parse("make set 2 of bench yesterday 6 reps"), {daysAgo:1, set:2, exercise:"bench", reps:6});
  assert.match(plan("make set 2 of bench yesterday 6 reps").proposal.confirm, /I’ll correct that to 6 reps at 205 pounds/);
  assert.equal(parse("make set 2 of bench yesterday heavier"), null);
});

test("a past workout is renamed only after review, and a day name stays a date move", () => {
  const parse = C.parseHistoryCorrection;
  assert.deepEqual(parse("rename yesterday's workout to Push Day"), {daysAgo:1, renameTo:"Push Day"});
  assert.deepEqual(parse("call yesterday's workout leg day"), {daysAgo:1, renameTo:"Leg day"});
  assert.deepEqual(parse("change yesterday's workout name to Upper B"), {daysAgo:1, renameTo:"Upper B"});
  assert.deepEqual(parse("move yesterday's workout to monday"), {daysAgo:1, moveTo:{weekday:1}});
  assert.equal(parse("rename yesterday's workout to monday"), null);
  // A bare weekday names the logged workout to rename; other requests about that day aren't history edits.
  assert.deepEqual(parse("call Monday's workout leg day"), {weekday:1, renameTo:"Leg day"});
  assert.deepEqual(parse("rename Monday's workout to Push Day"), {weekday:1, renameTo:"Push Day"});
  assert.deepEqual(parse("change Monday's workout name to Push Day"), {weekday:1, renameTo:"Push Day"});
  assert.equal(C.scopeOf("make Monday's workout harder"), null);
  const plan = words => C.planHistoryCorrection(SESSIONS, parse(words), LIB, NOW);
  const p = plan("rename yesterday's workout to Push Day").proposal;
  assert.equal(p.op, "history_rename");
  assert.deepEqual([p.sessionId, p.name], ["y", "Push Day"]);
  assert.match(p.confirm, /^I found yesterday’s workout, called “.+”\. I’ll rename it “Push Day” and leave everything else as logged/);
  assert.match(plan(`rename yesterday's workout to ${p.before}`).invalid, /already called/);
});

test("every logged set of a past exercise gets new reps or weight when the person says all of them", () => {
  const parse = C.parseHistoryCorrection, plan = words => C.planHistoryCorrection(SESSIONS, parse(words), LIB, NOW);
  assert.deepEqual(parse("I did 10 reps on every set of bench yesterday"), {daysAgo:1, exercise:"bench", reps:10, allSets:true});
  assert.deepEqual(parse("change yesterday's bench to 185 for all sets"), {daysAgo:1, exercise:"bench", weight:185, unit:null, allSets:true});
  const reps = plan("all my bench sets yesterday were 10 reps not 8").proposal;
  assert.equal(reps.op, "history_strength_sets");
  assert.deepEqual([reps.setIndexes, reps.weight, reps.reps], [[0, 1, 2], null, 10]);
  assert.match(reps.confirm, /3 logged sets \(205 lb × 8, 205 lb × 8, 205 lb × 7\)\. I’ll change every set to 10 reps and keep the weights/);
  const both = plan("every bench set yesterday was 185 for 10").proposal;
  assert.deepEqual(both.rows.map(r => r.after), ["185 lb × 10", "185 lb × 10", "185 lb × 10"]);
  assert.match(plan("all my bench sets yesterday were 10 reps not 9").invalid, /none of the sets were 9 reps/);
  assert.match(plan("change yesterday's bench to 205 for all sets").invalid, /already shows 205 lb/);
  assert.equal(plan("change all my bench sets yesterday to 185 kg").question, "Those sets were logged in lb. Give the corrected weight in lb.");
  // The named exercise is kept: with two strength lifts it picks bench, and a lift not in the workout isn't swapped in.
  assert.deepEqual(parse("all my bench sets yesterday were 10 reps"), {daysAgo:1, reps:10, exercise:"bench", allSets:true});
  assert.deepEqual(parse("all sets of bench yesterday were 10 reps"), {daysAgo:1, reps:10, exercise:"bench", allSets:true});
  const two = JSON.parse(JSON.stringify(SESSIONS));
  two[0].exercises.splice(1, 0, {exId:"barbell-back-squat", name:"Barbell back squat", kind:"strength", target:{sets:2, reps:"5"},
    sets:[[225, 5], [225, 5]].map(([w, r], i) => ({id:"sq" + i, t:"n", w:String(w), u:"lb", r:String(r), done:true}))});
  const pick = C.planHistoryCorrection(two, parse("all my bench sets yesterday were 10 reps"), LIB, NOW).proposal;
  assert.deepEqual([pick.exerciseId, pick.setIndexes], ["barbell-bench-press", [0, 1, 2]]);
  const onlySquat = JSON.parse(JSON.stringify(two));
  onlySquat[0].exercises.splice(0, 1);
  assert.ok(!C.planHistoryCorrection(onlySquat, parse("all my bench sets yesterday were 10 reps"), LIB, NOW).proposal);
  // Without "all", a mixed-rep exercise still asks which set.
  assert.match(plan("yesterday's bench was 10 reps").question, /Which set/);
  // A bare number is read from the log: far above the reps is the weight, near the reps is the reps, otherwise Coach asks.
  assert.deepEqual(parse("all 3 sets of bench yesterday were 185"), {daysAgo:1, bare:185, exercise:"bench", allSets:true});
  const heavier = plan("all three sets of bench yesterday were 185").proposal;
  assert.deepEqual([heavier.weight, heavier.reps, heavier.rows.map(r => r.after)], [185, null, ["185 lb × 8", "185 lb × 8", "185 lb × 7"]]);
  const more = plan("all my bench sets yesterday were 10").proposal;
  assert.deepEqual([more.weight, more.reps], [null, 10]);
  assert.equal(plan("all my bench sets yesterday were 60").question, "Is 60 the weight or the reps? Say “60 lb” or “60 reps”.");
  assert.equal(parse("my bench yesterday was 185"), null);
});

test("a note for a whole past workout goes in its workout notes, keeping the person's words", () => {
  const parse = C.parseHistoryCorrection, plan = words => C.planHistoryCorrection(SESSIONS, parse(words), LIB, NOW);
  assert.deepEqual(parse("Add a note to yesterday's workout: Slept 5 hours, shoulder tight."), {daysAgo:1, workoutNote:"Slept 5 hours, shoulder tight."});
  assert.deepEqual(parse("note for my last workout - gym was packed"), {last:true, workoutNote:"gym was packed"});
  assert.deepEqual(parse("add a note to my workout on monday: gym was crowded"), {weekday:1, workoutNote:"gym was crowded"});
  assert.equal(parse("add a note to yesterday's bench: felt easy").exercise, "bench");
  const p = plan("add a note to yesterday's workout that my shoulder was tight").proposal;
  assert.deepEqual([p.op, p.before, p.after, p.note], ["history_note", "", "my shoulder was tight", "my shoulder was tight"]);
  assert.match(p.confirm, /I’ll add “my shoulder was tight” to its workout notes\. Is that right\?/);
  const noted = [{...SESSIONS[0], workoutNote:"Good pump"}];
  const more = C.planHistoryCorrection(noted, parse("add a note to yesterday's workout: slept badly"), LIB, NOW).proposal;
  assert.equal(more.after, "Good pump\nslept badly");
  assert.match(more.confirm, /after the note already there/);
  assert.match(C.planHistoryCorrection(noted, parse("add a note to yesterday's workout: Good pump"), LIB, NOW).invalid, /already say/);
});

test("working sets logged by mistake become warm-ups only from the start, keeping one working set", () => {
  const parse = C.parseHistoryCorrection, plan = words => C.planHistoryCorrection(SESSIONS, parse(words), LIB, NOW);
  assert.deepEqual(parse("my first bench set yesterday was a warm up"), {daysAgo:1, exercise:"bench", warmupSet:1});
  assert.deepEqual(parse("mark the first set of bench yesterday as a warm-up"), {daysAgo:1, exercise:"bench", warmupSet:1});
  assert.deepEqual(parse("the first 2 sets of squats yesterday were warm-ups"), {daysAgo:1, exercise:"squats", warmupSets:2});
  assert.deepEqual(parse("my first two bench sets yesterday were warmups"), {daysAgo:1, exercise:"bench", warmupSets:2});
  assert.equal(parse("the first set of bench yesterday wasn't a warm up").warmupSet, undefined);
  const one = plan("yesterday's first bench set was a warmup set").proposal;
  assert.deepEqual([one.op, one.setIndexes, one.rows[0].after], ["history_set_warmup", [0], "warm-up"]);
  assert.match(one.confirm, /I’ll mark set 1 \(205 lb × 8\) as a warm-up, so 2 working sets stay\. Is that right\?/);
  assert.deepEqual(plan("the first 2 sets of bench yesterday were warm-ups").proposal.setIndexes, [0, 1]);
  assert.match(plan("the first 3 sets of bench yesterday were warm-ups").invalid, /would leave none/);
  assert.match(plan("mark set 2 of bench as a warm up yesterday").question, /Were sets 1–2 of .* all warm-ups\?/);
});

test("other equipment for a past lift names one matching exercise, or nothing", () => {
  const parse = C.parseHistoryCorrection, plan = words => C.planHistoryCorrection(SESSIONS, parse(words), LIB, NOW);
  assert.deepEqual(parse("yesterday's bench was with dumbbells"), {daysAgo:1, replaceFrom:"bench", equipment:"db"});
  assert.deepEqual(parse("I used the smith machine for squats on Monday"), {weekday:1, replaceFrom:"squats", equipment:"sm"});
  assert.deepEqual(parse("i did bench with dumbbells yesterday, not a barbell"), {daysAgo:1, replaceFrom:"bench", equipment:"db"});
  assert.deepEqual([plan("yesterday's bench was with dumbbells").proposal.toId, plan("yesterday's bench was on the smith machine").proposal.toId],
    ["dumbbell-bench-press", "smith-machine-bench-press"]);
  assert.match(plan("yesterday's bench was with a barbell").invalid, /already logged as a barbell exercise/);
  assert.equal(parse("yesterday's workout was with dumbbells"), null);
});

test("a name that fits two lifts in the workout asks which one", () => {
  const row = (exId, name) => ({exId, name, kind:"strength", sets:[{t:"n", w:"135", u:"lb", r:"8", done:true}]});
  const day = [{...SESSIONS[0], exercises:[row("barbell-bent-over-row", "Barbell bent-over row"), row("seated-cable-row", "Seated cable row")]}];
  const plan = words => C.planHistoryCorrection(day, C.parseHistoryCorrection(words), LIB, NOW);
  assert.match(plan("yesterday's rows were 135x10").question, /Barbell bent-over row and Seated cable row\. Which one do you mean\?/);
  assert.match(plan("change yesterday's rows to pendlay rows").question, /Which one do you mean\?/);
  assert.equal(plan("my seated cable row yesterday was 120 for 10").proposal.exerciseName, "Seated cable row");
});

test("short ways of naming a past lift find the lift", () => {
  const parse = C.parseHistoryCorrection;
  assert.deepEqual(parse("bench yesterday should be 215 for 8"), {daysAgo:1, exercise:"bench", weight:215, unit:null, reps:8});
  assert.deepEqual(parse("bench yesterday 215x6"), {daysAgo:1, exercise:"bench", weight:215, unit:null, reps:6});
  assert.deepEqual(parse("yesterday i benched 215"), {daysAgo:1, exercise:"bench", weight:215, unit:null});
  assert.deepEqual(parse("i squatted 225 for 5 yesterday"), {daysAgo:1, exercise:"squat", weight:225, unit:null, reps:5});
  assert.equal(parse("bench yesterday was 3x8"), null);
  assert.deepEqual(parse("yesterday i benched 215 for 7 on the last set"), {daysAgo:1, set:-1, exercise:"bench", weight:215, unit:null, reps:7});
  assert.deepEqual(parse("squat yesterday 225x5 on the second set"), {daysAgo:1, set:2, exercise:"squat", weight:225, unit:null, reps:5});
  assert.match(C.planHistoryCorrection(SESSIONS, parse("yesterday i benched 215 for 7"), LIB, NOW).question, /Barbell bench press/);
});

test("every set of a past lift can be given in full, in order", () => {
  const parse = C.parseHistoryCorrection, plan = words => C.planHistoryCorrection(SESSIONS, parse(words), LIB, NOW);
  assert.deepEqual(parse("my bench sets yesterday were 205x8, 215x6, 225×4"),
    {daysAgo:1, exercise:"bench", setList:[{weight:205, reps:8}, {weight:215, reps:6}, {weight:225, reps:4}], unit:null});
  assert.deepEqual(parse("Yesterday I did bench at 205 for 8, 8, and 6").setList.map(v => v.reps), [8, 8, 6]);
  assert.deepEqual(parse("bench yesterday was 3 sets of 8 at 205").setList, [{weight:205, reps:8}, {weight:205, reps:8}, {weight:205, reps:8}]);
  const p = plan("my bench sets yesterday were 205x8, 215x6, 225x4").proposal;
  assert.deepEqual([p.op, p.setIndexes, p.values], ["history_strength_sets", [0, 1, 2], [{w:205, r:8}, {w:215, r:6}, {w:225, r:4}]]);
  assert.match(p.confirm, /logged as 205 lb × 8, 205 lb × 8, 205 lb × 7\. I’ll change it to 205 lb × 8, 215 lb × 6, 225 lb × 4\. Is that right\?/);
  assert.match(plan("my bench sets yesterday were 205x8 215x6").invalid, /shows 3 logged sets .* and you gave 2/);
  assert.match(plan("yesterday i did bench at 205 for 8, 8 and 7").invalid, /already shows/);
  assert.match(plan("my bench sets yesterday were 90 kg x 8, 95 kg x 6, 100 kg x 4").question, /logged in lb/);
  assert.equal(plan("add a note to bench yesterday: 205x8, 215x6, 225x4").proposal.op, "history_feedback");
  // Sets × reps at a weight, the way people say it in a gym
  const three = [{weight:215, reps:8}, {weight:215, reps:8}, {weight:215, reps:8}];
  for (const words of ["change yesterday's bench to 3x8 at 215", "yesterday's bench was actually 3x8 at 215", "bench yesterday was 3 x 8 @ 215",
    "my bench yesterday should be 3 sets of 8 at 215", "i did 3x8 at 215 on bench yesterday", "yesterday i did 3 sets of 8 at 215 on bench"])
    assert.deepEqual(parse(words)?.setList, three, words);
  assert.equal(parse("i did 3x8 at 215 on bench"), null);
  assert.deepEqual(plan("change yesterday's bench to 3x8 at 215").proposal.values, [{w:215, r:8}, {w:215, r:8}, {w:215, r:8}]);
  assert.equal(parse("add 3x8 at 215 to bench yesterday").add.count, 3);
});

test("a past working set can be marked as a drop set, and notes find the lift", () => {
  const parse = C.parseHistoryCorrection, plan = words => C.planHistoryCorrection(SESSIONS, parse(words), LIB, NOW);
  assert.deepEqual(parse("the last set of bench yesterday was a drop set"), {daysAgo:1, exercise:"bench", dropSet:true, set:-1});
  const p = plan("the last set of bench yesterday was a drop set").proposal;
  assert.deepEqual([p.op, p.setIndex], ["history_set_drop", 2]);
  assert.match(p.confirm, /I’ll mark set 3 \(205 lb × 7\) as a drop set\. Is that right\?/);
  assert.match(plan("set 1 of bench yesterday was a drop set").invalid, /first working set can’t be one/);
  assert.match(plan("set 5 of bench yesterday was a drop set").question, /Which one was the drop set\?/);
  assert.equal(parse("the last set of bench yesterday wasn't a drop set"), null);
  assert.deepEqual(parse("add a note to bench yesterday: shoulder felt tight"), {daysAgo:1, feedback:"shoulder felt tight", exercise:"bench"});
  assert.deepEqual(parse("note on set 2 of bench yesterday: grip slipped"), {daysAgo:1, set:2, exercise:"bench", feedback:"grip slipped"});
  assert.deepEqual(parse("add a note to yesterday's workout: slept badly"), {daysAgo:1, workoutNote:"slept badly"});
});

test("effort on a past set is recorded for one named set only", () => {
  const parse = C.parseHistoryCorrection, plan = words => C.planHistoryCorrection(SESSIONS, parse(words), LIB, NOW);
  assert.deepEqual(parse("my last bench set yesterday was rpe 9"), {daysAgo:1, set:-1, exercise:"bench", rpe:9});
  assert.deepEqual(parse("set 2 of squats yesterday was an rpe 8.5"), {daysAgo:1, set:2, exercise:"squats", rpe:8.5});
  const p = plan("my last bench set yesterday was rpe 9").proposal;
  assert.deepEqual([p.op, p.setIndexes, p.rpe, p.rows[0].before], ["history_set_rpe", [2], "9", "not recorded"]);
  assert.deepEqual(parse("every set of bench yesterday was rpe 9"), {daysAgo:1, exercise:"bench", rpe:9, allSets:true});
  assert.deepEqual(plan("all my bench sets yesterday were rpe 8").proposal.setIndexes, [0, 1, 2]);
  assert.match(plan("my bench yesterday was rpe 9").question, /Which set was RPE 9, or was it every set\?/);
  assert.deepEqual(parse("my squat yesterday was 225 for 5"), {daysAgo:1, exercise:"squat", weight:225, unit:null, reps:5});
  assert.match(p.confirm, /I’ll record RPE 9 for set 3 \(205 lb × 7\)\. Is that right\?/);
  assert.match(plan("set 5 of bench yesterday was rpe 8").question, /only has 3 logged sets/);
  const rated = [{...SESSIONS[0], exercises:[{...SESSIONS[0].exercises[0], sets:SESSIONS[0].exercises[0].sets.map(z => ({...z, rpe:"8"}))}]}];
  assert.match(C.planHistoryCorrection(rated, parse("set 1 of bench yesterday was rpe 8"), LIB, NOW).invalid, /already shows RPE 8/);
});

test("a past warm-up can count as a working set again", () => {
  const parse = C.parseHistoryCorrection;
  assert.deepEqual(parse("my first bench set yesterday wasn't a warm up"), {daysAgo:1, exercise:"bench", toWorking:true, set:1});
  assert.deepEqual(parse("the warm up set of bench yesterday was actually a working set"), {daysAgo:1, exercise:"bench", toWorking:true});
  assert.deepEqual(parse("the first set of bench yesterday was a working set, not a warm-up"), {daysAgo:1, exercise:"bench", toWorking:true, set:1});
  const ex = SESSIONS[0].exercises[0], warm = [{...SESSIONS[0], exercises:[{...ex, sets:ex.sets.map((z, i) => i ? z : {...z, t:"w"})}, SESSIONS[0].exercises[1]]}];
  const p = C.planHistoryCorrection(warm, parse("the warm up set of bench yesterday was actually a working set"), LIB, NOW).proposal;
  assert.deepEqual([p.op, p.setIndex, p.rows[0].after], ["history_set_working", 0, "working set"]);
  assert.match(C.planHistoryCorrection(SESSIONS, parse("the warm up set of bench yesterday was actually a working set"), LIB, NOW).invalid, /no warm-up sets logged/);
  assert.match(C.planHistoryCorrection(warm, parse("the second set of bench yesterday wasn't a warm up"), LIB, NOW).invalid, /already a working set/);
});

test("a past workout's start time changes only after review, keeping its day and length", () => {
  const parse = C.parseHistoryCorrection, plan = words => C.planHistoryCorrection(SESSIONS, parse(words), LIB, NOW);
  assert.deepEqual(parse("I started yesterday's workout at 6:30 a.m."), {daysAgo:1, startAt:{hour:6, minute:30}});
  assert.deepEqual(parse("change the start time of yesterday's workout to 18:15"), {daysAgo:1, startAt:{hour:18, minute:15}});
  assert.deepEqual(parse("yesterday's workout was at 7 in the evening"), {daysAgo:1, startAt:{hour:19, minute:0}});
  assert.deepEqual(parse("yesterday's workout was on tuesday"), {daysAgo:1, moveTo:{weekday:2}});
  const p = plan("I started yesterday's workout at 6:30 am").proposal;
  assert.equal(p.op, "history_start");
  const to = new Date(SESSIONS[0].start + p.delta);
  assert.deepEqual([to.getDate(), to.getHours(), to.getMinutes()], [new Date(SESSIONS[0].start).getDate(), 6, 30]);
  assert.match(p.confirm, /I’ll change the start to 6:30.AM and move its set times with it, so it keeps its length/);
  const moved = C.shiftSessionTime(SESSIONS[0], p.delta);
  assert.equal(moved.end - moved.start, SESSIONS[0].end - SESSIONS[0].start);
  assert.match(plan("I started yesterday's workout at 7").invalid, /with am or pm/);
  assert.match(plan("yesterday's workout started at 9 am").invalid, /already starts at 9:00.AM/);
  const today = [{...SESSIONS[0], id:"t", start:NOW - 2 * 3600e3, end:NOW - 3600e3}];
  assert.match(C.planHistoryCorrection(today, parse("I started my last workout at 11:30 am"), LIB, NOW).invalid, /in the future/);
});

test("a set named after the lift and day, like \"bench yesterday set 2 should be 210\", fixes that set's weight", () => {
  for (const text of ["bench yesterday set 2 should be 210", "bench yesterday set two should've been 210", "set 2 of bench yesterday should be 210",
    "on bench yesterday the second set was 210", "yesterday set 2 on bench was 210", "bench yesterday the second set was 210 lb"]) {
    const request = C.parseHistoryCorrection(text);
    assert.deepEqual({set:request?.set, ex:request?.exercise, w:request?.weight}, {set:2, ex:"bench", w:210}, text);
    const {proposal} = C.planHistoryCorrection(SESSIONS, request, LIB, NOW);
    assert.deepEqual(proposal.rows, [{label:"Set 2", before:"205 lb × 8", after:"210 lb × 8"}], text);
  }
  // A small bare number is read against the logged set: 6 on a 205 lb set is the reps, 60 could be either, so Coach asks.
  for (const text of ["bench yesterday set 2 was 6", "set 2 of bench yesterday was 6 not 8", "my second bench set yesterday was only 6", "change set 2 of bench yesterday to 6"])
    assert.deepEqual(C.planHistoryCorrection(SESSIONS, C.parseHistoryCorrection(text), LIB, NOW).proposal.rows, [{label:"Set 2", before:"205 lb × 8", after:"205 lb × 6"}], text);
  assert.match(C.planHistoryCorrection(SESSIONS, C.parseHistoryCorrection("set 2 of bench yesterday was 60"), LIB, NOW).question, /weight or the reps/);
  assert.deepEqual(C.planHistoryCorrection(SESSIONS, C.parseHistoryCorrection("set 2 of bench yesterday was 215 not 205"), LIB, NOW).proposal.rows, [{label:"Set 2", before:"205 lb × 8", after:"215 lb × 8"}]);
  assert.equal(C.parseHistoryCorrection("the second set of bench yesterday was 10 reps").reps, 10);
});

test("a named set with no verb, or with the day before the lift, still fixes that set", () => {
  const P = q => C.parseHistoryCorrection(q);
  assert.deepEqual(P("bench yesterday last set 6 reps"), {daysAgo:1, set:-1, exercise:"bench", reps:6});
  assert.deepEqual(P("yesterday's bench, set 3: 6 reps"), {daysAgo:1, set:3, exercise:"bench", reps:6});
  assert.deepEqual(P("yesterday bench set 3 was 6 reps"), {daysAgo:1, set:3, exercise:"bench", reps:6});
  assert.deepEqual(P("last set of bench yesterday 6 reps"), {daysAgo:1, set:-1, exercise:"bench", reps:6});
  assert.deepEqual(P("bench yesterday set 2 210 lb"), {daysAgo:1, set:2, exercise:"bench", weight:210, unit:"lb"});
  assert.equal(P("bench yesterday set 3 6 reps not 7").was, 7);
  assert.equal(P("set 3 8 reps"), null);
  assert.deepEqual(C.planHistoryCorrection(SESSIONS, P("yesterday bench set 3 6 reps"), LIB, NOW).proposal.rows, [{label:"Set 3", before:"205 lb × 7", after:"205 lb × 6"}]);
});

test("two sets with their own fixes in one message change both, or Coach asks for one at a time", () => {
  const P = q => C.parseHistoryCorrection(q), plan = q => C.planHistoryCorrection(SESSIONS, P(q), LIB, NOW);
  assert.deepEqual(P("set 2 of bench yesterday was 6 reps and set 3 was 5 reps"), {daysAgo:1, exercise:"bench", perSet:[{set:2, reps:6}, {set:3, reps:5}]});
  const p = plan("yesterday's bench set 2 was 6 reps and set 3 was 5").proposal;
  assert.deepEqual([p.op, p.setIndexes, p.values, p.picked], ["history_strength_sets", [1, 2], [{w:205, r:6}, {w:205, r:5}], "sets 2 and 3"]);
  assert.match(p.confirm, /change set 2 from 205 lb × 8 to 205 lb × 6 and set 3 from 205 lb × 7 to 205 lb × 5/);
  assert.deepEqual(plan("the second set of bench yesterday was 6 reps and the last set was 5").proposal.setIndexes, [1, 2]);
  assert.deepEqual(P("the second set of bench yesterday was 6 reps and the third was 5"), {daysAgo:1, exercise:"bench", perSet:[{set:2, reps:6}, {set:3, reps:5}]});
  assert.deepEqual(plan("set 2 of bench yesterday was 210 and set 3 was 215").proposal.values, [{w:210, r:8}, {w:215, r:7}]);
  assert.deepEqual(plan("set 2 of bench yesterday was 210 lb for 6 and set 3 was 215 for 5").proposal.values, [{w:210, r:6}, {w:215, r:5}]);
  assert.match(plan("set 2 of bench yesterday was 60 and set 3 was 5").question, /weight or the reps for set 2/);
  assert.match(plan("set 2 of bench yesterday was 6 reps and set 7 was 5 reps").question, /Which sets/);
  for (const q of ["set 2 of bench yesterday was 6 reps and set 3 felt hard", "remove set 3 of bench yesterday and set 2"])
    assert.match(plan(q).question, /one set at a time/, q);
  assert.equal(P("set 2 was 6 reps and set 3 was 5"), null);
  assert.deepEqual(P("sets 2 and 3 of bench yesterday were 6 reps").pick, {from:2, to:3});
});

test("the last few sets of a past lift can be removed by count", () => {
  const P = q => C.parseHistoryCorrection(q), plan = q => C.planHistoryCorrection(SESSIONS, P(q), LIB, NOW);
  assert.deepEqual(P("delete the last two sets of bench yesterday"), {daysAgo:1, exercise:"bench", dropLast:2});
  assert.deepEqual(P("remove the last 2 sets of yesterday's bench"), {daysAgo:1, exercise:"bench", dropLast:2});
  const p = plan("delete the last two sets of bench yesterday").proposal;
  assert.deepEqual([p.op, p.setIndexes, p.keep], ["history_trim_sets", [1, 2], 1]);
  assert.match(plan("drop the last 3 sets of bench yesterday").invalid, /out completely/);
  assert.deepEqual(P("the last two sets of bench yesterday were 6 reps").pick, {last:2});
  assert.equal(P("drop the last set of bench yesterday").remove, true);
  // "The first two sets" come off the start of the list.
  assert.deepEqual(P("delete the first two sets of bench yesterday"), {daysAgo:1, exercise:"bench", dropFirst:2});
  const f = plan("delete the first two sets of bench yesterday").proposal;
  assert.deepEqual([f.op, f.setIndexes, f.keep, f.rows.map(r => r.label)], ["history_trim_sets", [0, 1], 1, ["Set 1", "Set 2"]]);
  assert.match(f.confirm, /remove the first 2 \(205 lb × 8, 205 lb × 8\), so 1 set stays/);
  assert.match(plan("drop the first 3 sets of bench yesterday").invalid, /out completely/);
  assert.equal(P("remove the first set of bench yesterday").remove, true);
});

test("the middle set is found from how many sets were logged", () => {
  const P = q => C.parseHistoryCorrection(q), plan = (q, sessions = SESSIONS) => C.planHistoryCorrection(sessions, P(q), LIB, NOW);
  assert.deepEqual(P("the middle set of bench yesterday was 6 reps"), {daysAgo:1, set:"middle", exercise:"bench", reps:6});
  const p = plan("the middle set of bench yesterday was 6 reps").proposal;
  assert.deepEqual([p.op, p.setIndex, p.reps], ["history_strength", 1, 6]);
  assert.equal(plan("remove the middle set of bench yesterday").proposal.setIndex, 1);
  assert.deepEqual(plan("the middle set of bench yesterday was rpe 9").proposal.setIndexes, [1]);
  // Four sets have no single middle set, so Coach asks which one.
  const four = [bench("y", NOW - DAY - 3 * 3600e3, [[205, 8], [205, 8], [205, 7], [205, 6]])];
  assert.match(plan("the middle set of bench yesterday was 6 reps", four).question, /isn’t one middle set/);
  assert.equal(P("the middle set of bench yesterday was 6 reps and set 3 was 5")?.set, undefined);
});

test("a set named with only the day keeps its number, and \"add a fourth set\" adds the next set", () => {
  const P = q => C.parseHistoryCorrection(q), plan = (q, sessions = SESSIONS) => C.planHistoryCorrection(sessions, P(q), LIB, NOW);
  assert.deepEqual(P("the second set yesterday was 6 reps"), {daysAgo:1, set:2, reps:6});
  assert.equal(P("yesterday the first set was 215").set, 1);
  assert.equal(P("yesterday the first set was 215").exercise, undefined);
  assert.equal(P("my last set yesterday was 6 reps").set, -1);
  // With two lifts that day, Coach asks which one instead of guessing.
  const row = {exId:"barbell-row", name:"Barbell row", kind:"strength", sets:[{id:"r0", t:"n", w:"155", u:"lb", r:"10", done:true}]};
  const two = SESSIONS.map(s => s.id === "y" ? {...s, exercises:[...s.exercises, row]} : s);
  assert.match(plan("the second set yesterday was 6 reps", two).question || "", /Which one/);
  // "Add a fourth set" is the next set after three logged ones; "add a third set" would be a set that's already there.
  assert.deepEqual(P("add a fourth set to bench yesterday, 205 for 6").add, {count:1, reps:6, weight:205, unit:null, nth:4});
  assert.equal(plan("add a fourth set to bench yesterday, 205 for 6").proposal.op, "history_add_sets");
  assert.match(plan("add a third set to bench yesterday, 205 for 6").invalid, /a new set would be set 4/);
});

test("a set named by what was logged, like \"the 205x7\", is that set", () => {
  const P = q => C.parseHistoryCorrection(q), plan = q => C.planHistoryCorrection(SESSIONS, P(q), LIB, NOW);
  assert.deepEqual(P("change the 205x7 on bench yesterday to 205x6"), {daysAgo:1, exercise:"bench", weight:205, unit:null, reps:6, fromSet:{weight:205, reps:7, unit:null}});
  for (const q of ["change the 205x7 on bench yesterday to 205x6", "the 205 for 7 set on bench yesterday should be 205 for 6", "the 205x7 on bench yesterday was actually 205x6"])
    assert.match(plan(q).proposal.confirm, /for set 3\. I’ll correct that to 6 reps at 205 pounds/, q);
  // Two sets with those numbers: Coach asks which. None: nothing changes.
  assert.match(plan("fix the 205x8 on bench yesterday to 215x8").question, /Sets 1 and 2 .* were both 205 × 8\. Which set/);
  assert.match(plan("change the 225x7 on bench yesterday to 225x6").invalid, /so no set was 225 × 7\. Nothing changed\./);
  // Named by its reps alone.
  assert.deepEqual(P("the 7 on bench yesterday should be a 6"), {daysAgo:1, exercise:"bench", reps:6, fromSet:{weight:null, reps:7, unit:null}});
  for (const q of ["the 7 on bench yesterday should be a 6", "the 7 rep set on bench yesterday should be 6", "the set of 7 on bench yesterday was really 6", "bench yesterday, the 7 should be a 6"])
    assert.match(plan(q).proposal.confirm, /for set 3\. I’ll correct that to 6 reps at 205 pounds/, q);
  assert.match(plan("fix the 8 on bench yesterday to 9").question, /Sets 1 and 2 .* were both 8 reps\. Which set/);
  assert.match(plan("the 5 on bench yesterday should be 6").invalid, /so no set was 5 reps\. Nothing changed\./);
  assert.equal(P("the 7 on my workout yesterday should be 6"), null, "a workout isn't a lift");
});

test("a second exercise after \"and\" is named as waiting, not dropped", () => {
  const P = q => C.parseHistoryCorrection(q), plan = q => C.planHistoryCorrection(SESSIONS, P(q), LIB, NOW);
  for (const q of ["bench yesterday set 3 was 6 reps and the treadmill was 30 minutes", "bench yesterday set 3 was 6 reps and treadmill yesterday was 30 minutes"]) {
    assert.deepEqual(P(q), {daysAgo:1, set:3, exercise:"bench", reps:6, otherExercise:"treadmill"}, q);
    assert.match(plan(q).proposal.confirm, /I’ll correct that to 6 reps at 205 pounds\. Is that right\? After this, tell me the treadmill change on its own\.$/, q);
  }
  assert.equal(P("bench yesterday set 3 was 6 reps and set 2 was 9 reps").otherExercise, undefined, "two sets of one lift stay one request");
  assert.equal(P("the last set of bench yesterday was 6 reps and it felt hard").otherExercise, undefined);
});

test("one set's weight and reps joined by \"and\" are one change", () => {
  const P = q => C.parseHistoryCorrection(q), plan = q => C.planHistoryCorrection(SESSIONS, P(q), LIB, NOW);
  for (const q of ["bench yesterday set 3 was 6 reps and 225 lb", "set 3 of bench yesterday was 225 lb and 6 reps", "set 3 of bench yesterday was 225 and 6 reps",
    "set 3 of bench yesterday was 6 reps and 225", "bench yesterday set 3 was 6 and 225", "set 3 of bench yesterday was 225 and 6"]) {
    const r = P(q);
    assert.deepEqual([r.set, r.reps, r.weight], [3, 6, 225], q);
    assert.match(plan(q).proposal.confirm, /for set 3\. I’ll correct that to 6 reps at 225 pounds/, q);
  }
  assert.deepEqual(P("set 3 of bench yesterday was 6 reps and set 1 was 9").perSet, [{set:3, reps:6}, {set:1, reps:9}], "two sets stay two sets");
});

test("what someone did, said after the lift and day, is read for the set they name", () => {
  const P = q => C.parseHistoryCorrection(q), plan = q => C.planHistoryCorrection(SESSIONS, P(q), LIB, NOW);
  for (const q of ["bench yesterday I did 215 not 205 on set 2", "bench yesterday on set 2 I did 215 not 205", "set 2 of bench yesterday I did 215 not 205"])
    assert.match(plan(q).proposal.confirm, /for set 2\. I’ll correct that to 8 reps at 215 pounds/, q);
  for (const q of ["bench yesterday last set i did 6", "the last set of bench yesterday I only got 6", "bench yesterday I got 6 reps on the last set"])
    assert.match(plan(q).proposal.confirm, /for set 3\. I’ll correct that to 6 reps at 205 pounds/, q);
  // The old numbers after "not" name the set.
  for (const q of ["I benched 215 for 6 yesterday not 205 for 7", "bench yesterday was 215x6 not 205x7"])
    assert.match(plan(q).proposal.confirm, /for set 3\. I’ll correct that to 6 reps at 215 pounds/, q);
  assert.match(plan("bench yesterday was 215 for 8 not 205 for 8").question, /Sets 1 and 2 .* were both 205 × 8\. Which set/);
});

test("a set someone left out, said after the lift and day, is added", () => {
  const P = q => C.parseHistoryCorrection(q), plan = q => C.planHistoryCorrection(SESSIONS, P(q), LIB, NOW);
  for (const q of ["bench yesterday add a set of 6 at 205", "bench yesterday, i forgot a set of 6 at 205", "i forgot a set of 6 at 205 on bench yesterday",
    "bench yesterday i did another set of 6 at 205", "bench yesterday there was a 4th set of 6 at 205"]) {
    assert.deepEqual((({count, reps, weight}) => ({count, reps, weight}))(P(q).add), {count:1, reps:6, weight:205}, q);
    assert.equal(P(q).exercise, "bench", q);
    assert.match(plan(q).proposal.confirm, /I’ll add a set of 205 lb × 6 after them/, q);
  }
  assert.equal(P("bench yesterday i also did 2 more sets of 6 at 205").add.count, 2);
  // A note keeps its own words.
  assert.equal(P("bench yesterday add a note: felt heavy")?.add, undefined);
});

test("a list of reps alone keeps each set's weight, and fits the sets someone picked", () => {
  const P = q => C.parseHistoryCorrection(q), plan = q => C.planHistoryCorrection(SESSIONS, P(q), LIB, NOW);
  for (const q of ["bench yesterday I did 8, 8 and 6", "bench yesterday reps were 8 8 6", "bench yesterday was 8, 8 and 6 reps", "yesterday on bench i did 8 8 6",
    "i did 8 8 6 on bench yesterday", "I got 8, 8 and 6 reps on bench yesterday"]) {
    assert.deepEqual(P(q).setList, [{weight:null, reps:8}, {weight:null, reps:8}, {weight:null, reps:6}], q);
    assert.match(plan(q).proposal.confirm, /I’ll change it to 205 lb × 8, 205 lb × 8, 205 lb × 6\./, q);
  }
  assert.deepEqual(plan("bench yesterday I did 8 8 6").proposal.values, [{w:205, r:8}, {w:205, r:8}, {w:205, r:6}]);
  // One weight after the reps is every set's weight; a list of weights alone keeps each set's reps.
  for (const q of ["bench yesterday i did 8 8 6 at 215", "bench yesterday was 8, 8 and 6 at 215"])
    assert.match(plan(q).proposal.confirm, /I’ll change it to 215 lb × 8, 215 lb × 8, 215 lb × 6\./, q);
  for (const q of ["bench yesterday the weights were 205, 215 and 225", "bench yesterday i did 205 215 and 225", "bench yesterday was 205, 215 and 225 lb"]) {
    assert.deepEqual(P(q).setList, [{weight:205, reps:null}, {weight:215, reps:null}, {weight:225, reps:null}], q);
    assert.match(plan(q).proposal.confirm, /I’ll change it to 205 lb × 8, 215 lb × 8, 225 lb × 7\./, q);
  }
  assert.equal(P("bench yesterday i did 8 8 6 at 15"), null);
  // A reps list and a weights list together pair up set by set, either way round; lists of different lengths aren't read.
  for (const q of ["bench yesterday reps were 8 8 6 and weights 205 215 225", "bench yesterday the weights were 205, 215 and 225 and the reps were 8, 8 and 6",
    "bench yesterday i did 8, 8 and 6 at 205, 215 and 225"]) {
    assert.deepEqual(P(q).setList, [{weight:205, reps:8}, {weight:215, reps:8}, {weight:225, reps:6}], q);
    assert.match(plan(q).proposal.confirm, /I’ll change it to 205 lb × 8, 215 lb × 8, 225 lb × 6\./, q);
  }
  assert.equal(P("bench yesterday i did 8 8 6 at 205 215"), null);
  // A different count of sets changes nothing, and a list with no lift named isn't read as one.
  assert.match(plan("bench yesterday i did 8 and 6").invalid, /shows 3 logged sets .* and you gave 2/);
  for (const q of ["yesterday was 8 9", "the workout yesterday was 8 8 6"]) assert.equal(P(q), null, q);
  // Picked sets take one rep count each, in order.
  for (const q of ["my last two sets of bench yesterday were 6 and 5", "sets 2 and 3 of bench yesterday were 6 and 5"]) {
    const p = plan(q).proposal;
    assert.match(p.confirm, /I’ll change set 2 to 6 reps and set 3 to 5 reps, and keep the weights/, q);
    assert.deepEqual(p.values, [{w:205, r:6}, {w:205, r:5}], q);
  }
  // Weights for the picked sets keep their reps, and one weight after the reps goes on each picked set.
  for (const q of ["the last two sets of bench yesterday were 215 and 225", "sets 2 and 3 of bench yesterday were 215 and 225"])
    assert.match(plan(q).proposal.confirm, /I’ll change set 2 to 215 lb and set 3 to 225 lb, and keep the reps/, q);
  assert.match(plan("the last two sets of bench yesterday were 6 and 5 at 215").proposal.confirm, /I’ll change set 2 to 215 lb × 6 and set 3 to 215 lb × 5\./);
  assert.match(plan("the last two sets of bench yesterday were 6 5 4").question, /You named 2 sets and gave 3 rep counts\./);
  // One set with two rep counts is a question, not the first number alone.
  assert.match(plan("set 3 of bench yesterday was 6 and 9").question, /Set 3 of Barbell bench press can show one rep count\. Was it 6 reps or 9\?/);
});

test("\"all sets\" said after the lift and day, or with no lift, still means every set", () => {
  const P = q => C.parseHistoryCorrection(q), plan = q => C.planHistoryCorrection(SESSIONS, P(q), LIB, NOW);
  const every = {daysAgo:1, exercise:"bench", reps:6, allSets:true};
  for (const q of ["bench yesterday all sets were 6 reps", "bench yesterday every set was 6 reps", "bench yesterday all 3 sets 6 reps"]) assert.deepEqual(P(q), every, q);
  assert.deepEqual(P("bench yesterday, all three sets were 215 for 6"), {daysAgo:1, exercise:"bench", weight:215, unit:null, reps:6, allSets:true});
  assert.deepEqual(P("bench yesterday all sets rpe 8"), {daysAgo:1, exercise:"bench", rpe:8, allSets:true});
  assert.equal(P("bench yesterday all sets at 215").bare, 215);
  // "All my sets" and "all of my sets" name no lift: "my" is not one.
  for (const q of ["all my sets yesterday were 6 reps", "all of my sets yesterday were 6 reps"]) assert.deepEqual(P(q), {daysAgo:1, reps:6, allSets:true}, q);
  assert.match(plan("bench yesterday all sets were 6 reps").proposal.confirm, /I’ll change every set to 6 reps and keep the weights/);
});

test("a set number said beside the lift, before or after it, keeps both", () => {
  const P = q => C.parseHistoryCorrection(q), plan = q => C.planHistoryCorrection(SESSIONS, P(q), LIB, NOW);
  const want = {daysAgo:1, set:3, exercise:"bench", reps:6};
  for (const q of ["set 3 bench yesterday 6 reps", "bench set 3 yesterday was 6 reps", "bench set 3 from yesterday 6 reps",
    "fix bench from yesterday, third set 6 reps", "change set 3 bench yesterday to 6 reps"]) assert.deepEqual(P(q), want, q);
  assert.match(plan("bench set 3 yesterday was 6 reps").proposal.confirm, /for set 3\. I’ll correct that to 6 reps at 205 pounds/);
  // Words that aren't a lift stay out of the lift's name.
  assert.equal(P("set 2 felt hard yesterday"), null);
});

test("a fix word before the lift, or a small number someone did, reads the set it names", () => {
  const P = q => C.parseHistoryCorrection(q), plan = q => C.planHistoryCorrection(SESSIONS, P(q), LIB, NOW);
  assert.deepEqual(P("change bench yesterday set 2 to 6 reps"), {daysAgo:1, set:2, exercise:"bench", reps:6});
  assert.deepEqual([P("fix bench yesterday, the last set should be 6 reps").exercise, P("fix bench yesterday, the last set should be 6 reps").set], ["bench", -1]);
  assert.match(plan("change bench yesterday set 2 to 6 reps").proposal.confirm, /for set 2\. I’ll correct that to 6 reps at 205 pounds/);
  // "I did 6 on set 2" is 6 reps, not 6 pounds; "I did 215 not 205 on set 2" is the weight.
  assert.match(plan("I did 6 on set 2 of bench yesterday").proposal.confirm, /correct that to 6 reps at 205 pounds/);
  assert.match(plan("I did 6 not 8 on set 2 of bench yesterday").proposal.confirm, /correct that to 6 reps at 205 pounds/);
  assert.match(plan("I did 215 not 205 on set 2 of bench yesterday").proposal.confirm, /correct that to 8 reps at 215 pounds/);
  assert.equal(P("bench yesterday set 2 was 6 reps").exercise, "bench");
});

test("two sets named after the lift and day both change, with neither dropped", () => {
  const P = q => C.parseHistoryCorrection(q), plan = q => C.planHistoryCorrection(SESSIONS, P(q), LIB, NOW);
  const both = [{set:1, bare:215}, {set:2, bare:225}];
  assert.deepEqual(P("yesterday's bench, the first set was 215 and the second was 225").perSet, both);
  assert.deepEqual(P("yesterday's bench was 215 for the first set and 225 for the second").perSet, both);
  assert.deepEqual(P("bench yesterday was 6 reps on the second set and 5 reps on the third").perSet, [{set:2, reps:6}, {set:3, reps:5}]);
  assert.match(plan("yesterday's bench, the first set was 215 and the second was 225").proposal.confirm,
    /change set 1 from 205 lb × 8 to 215 lb × 8 and set 2 from 205 lb × 8 to 225 lb × 8/);
  // One set named that way keeps its lift, and a day alone still isn't a lift.
  assert.equal(P("yesterday's bench, the first set was 215").exercise, "bench");
  assert.equal(P("on bench yesterday the second set was 210").exercise, "bench");
});

test("two sets logged in the wrong order can trade places", () => {
  const P = q => C.parseHistoryCorrection(q), plan = (q, sessions = SESSIONS) => C.planHistoryCorrection(sessions, P(q), LIB, NOW);
  assert.deepEqual(P("swap sets 2 and 3 of bench yesterday"), {daysAgo:1, exercise:"bench", swap:[2, 3]});
  assert.deepEqual(P("sets 2 and 3 of bench yesterday were in the wrong order").swap, [2, 3]);
  assert.deepEqual(P("swap the last two sets of bench yesterday").swap, [-2, -1]);
  const p = plan("swap sets 2 and 3 of bench yesterday").proposal;
  assert.deepEqual([p.op, p.setIndexes, p.picked], ["history_swap_sets", [1, 2], "sets 2 and 3"]);
  assert.match(p.confirm, /swap sets 2 and 3, so set 2 shows 205 lb × 7 and set 3 shows 205 lb × 8/);
  assert.deepEqual(plan("swap the last two sets of bench yesterday").proposal.setIndexes, [1, 2]);
  assert.deepEqual(plan("swap set 1 and the last set of bench yesterday").proposal.setIndexes, [0, 2]);
  // Identical sets change nothing, a set that wasn't logged is asked about, and two lifts aren't a set swap.
  assert.match(plan("swap sets 1 and 2 of bench yesterday").invalid, /show the same thing/);
  assert.match(plan("swap sets 2 and 5 of bench yesterday").question, /Which two sets should trade places/);
  assert.equal(P("swap bench and squat yesterday"), null);
});

test("how hard a run of sets felt is recorded for just those sets", () => {
  const P = q => C.parseHistoryCorrection(q), plan = q => C.planHistoryCorrection(SESSIONS, P(q), LIB, NOW);
  assert.deepEqual(P("the last two sets of bench yesterday were rpe 9"), {daysAgo:1, exercise:"bench", rpe:9, pick:{last:2}});
  assert.deepEqual(P("bench yesterday sets 2 and 3 were rpe 8").pick, {from:2, to:3});
  const p = plan("the last two sets of bench yesterday were rpe 9").proposal;
  assert.deepEqual([p.op, p.setIndexes, p.rpe, p.picked], ["history_set_rpe", [1, 2], "9", "sets 2 and 3"]);
  assert.match(p.confirm, /record RPE 9 for sets 2 and 3 \(205 lb × 8, 205 lb × 7\)/);
  assert.deepEqual(plan("the first two sets of bench yesterday were rpe 7").proposal.setIndexes, [0, 1]);
  // Effort with a new weight or reps is told one set at a time, and the plain fixes are unchanged.
  assert.equal(P("the last two sets of bench yesterday were rpe 9 and 6 reps"), null);
  assert.equal(P("the last two sets of bench yesterday were 6 reps").reps, 6);
});

test("a run of sets named after the lift and day is read like one named before it", () => {
  const P = q => C.parseHistoryCorrection(q), plan = q => C.planHistoryCorrection(SESSIONS, P(q), LIB, NOW);
  const want = {daysAgo:1, exercise:"bench", reps:6, pick:{last:2}};
  assert.deepEqual(P("bench yesterday the last two sets were 6 reps"), want);
  assert.deepEqual(P("yesterday's bench, the last two sets were 6 reps"), want);
  assert.deepEqual(P("yesterday bench last two sets 6 reps"), want);
  assert.deepEqual(P("bench yesterday sets 2 and 3 were 6 reps"), {...want, pick:{from:2, to:3}});
  assert.deepEqual(P("bench yesterday: the last 2 sets were 200"), {daysAgo:1, exercise:"bench", weight:200, unit:null, pick:{last:2}});
  assert.deepEqual(plan("bench yesterday the last two sets were 6 reps").proposal.setIndexes, [1, 2]);
  // The usual order and talk that isn't about a past lift read as before.
  assert.deepEqual(P("on monday the last two sets of squat were 5 reps").exercise, "squat");
  assert.equal(P("today the last two sets were hard"), null);
  // "The first two sets" is sets 1 to 2, in either order.
  assert.deepEqual(P("the first two sets of bench yesterday were 6 reps"), {...want, pick:{from:1, to:2}});
  assert.deepEqual(P("bench yesterday the first two sets were 6 reps"), {...want, pick:{from:1, to:2}});
  assert.deepEqual(plan("my first 2 sets of bench yesterday were 200").proposal.setIndexes, [0, 1]);
  assert.equal(P("the first set of bench yesterday was 6 reps").set, 1);
});

test("added sets written the way a log writes them: 3x12 at 20, 185x10, 185 x 10", () => {
  const parse = C.parseHistoryCorrection;
  assert.deepEqual(parse("yesterday I also did lateral raises 3x12 at 20"), {daysAgo:1, exercise:"lateral raises", add:{count:3, reps:12, weight:20, unit:null}});
  // The day can sit between the lift and the sets: "I also did curls yesterday, 3 sets of 12 at 30".
  assert.deepEqual(parse("I also did curls yesterday, 3 sets of 12 at 30"), {daysAgo:1, exercise:"curls", add:{count:3, reps:12, weight:30, unit:null}});
  assert.equal(parse("i also did hammer curls on monday, 2 sets of 10 at 25").exercise, "hammer curls");
  assert.deepEqual(parse("I also did 3x12 lateral raises at 20 yesterday"), {daysAgo:1, exercise:"lateral raises", add:{count:3, reps:12, weight:20, unit:null}});
  assert.deepEqual(parse("add 5x5 squats at 225 to yesterday"), {daysAgo:1, exercise:"squats", add:{count:5, reps:5, weight:225, unit:null}});
  assert.deepEqual(parse("add a set of 185x10 to bench yesterday"), {daysAgo:1, exercise:"bench", add:{count:1, reps:10, weight:185, unit:null}});
  assert.deepEqual(parse("add a set of 185 x 10 to bench yesterday"), {daysAgo:1, exercise:"bench", add:{count:1, reps:10, weight:185, unit:null}});
  const {proposal} = C.planHistoryCorrection(SESSIONS, parse("add a set of 185x10 to bench yesterday"), LIB, NOW);
  assert.match(proposal.confirm, /add a set of 185 lb × 10/);
  // A weight × reps correction on a named set is still a correction, not an addition.
  assert.equal(parse("squat yesterday 225x5 on the second set").add, undefined);
});

test("a scoped spoken named swap can ask for options without specifying a replacement",()=>{
  const {runInNewContext}=require("node:vm");
  const source=readFileSync(require.resolve("../public/app.js"),"utf8");
  const from=source.indexOf("const groundedCurrentSwapWords=");
  const end=source.indexOf("function groundedSwapMatch(",from);
  assert.ok(from>=0&&end>from);
  const request=runInNewContext(source.slice(from,end)+"\ngroundedSwapRequest",{
    RWCoachActions:C,groundedSwapGearNames:()=>null,groundedSwapEquipmentFollowup:()=>null
  });
  const phrase="Can you swap out the bench press in this workout?";
  assert.equal(C.parseReplace(phrase),null);
  assert.equal(request(phrase)?.name,"bench press");
  assert.equal(request("Swap out the bench press for this workout only")?.name,"bench press");
  assert.equal(request("Swap out the bench press going forward"),null);
  assert.equal(request("Swap out the bench press and the row in this workout"),null);
  assert.equal(request("Swap out the bench press with dumbbell bench press in this workout"),null);
});

test("history corrections: the workout said after the lift names the day", () => {
  const p = t => C.parseHistoryCorrection(t);
  assert.deepEqual(p("the 2nd set of squats in my last workout was 225"), {last:true, set:2, exercise:"squats", weight:225, unit:null, bareWeight:true});
  assert.deepEqual(p("the last set of bench in my last session was 6 reps"), {last:true, set:-1, exercise:"bench", reps:6});
  assert.deepEqual(p("the second set of squats in yesterday's workout was 225"), {daysAgo:1, set:2, exercise:"squats", weight:225, unit:null, bareWeight:true});
  assert.deepEqual(p("the second set of squats in Monday's workout was 225"), {weekday:1, set:2, exercise:"squats", weight:225, unit:null, bareWeight:true});
  assert.deepEqual(p("I did 3 sets of bench in my last workout, not 4"), {last:true, exercise:"bench", keepSets:3, wasSets:4});
  assert.deepEqual(p("add a note to bench in yesterday's workout: shoulder felt tight"), {daysAgo:1, feedback:"shoulder felt tight", exercise:"bench"});
  // "The date of yesterday's workout" is the workout itself, and wordings that already read the workout as the day stay as they were.
  assert.deepEqual(p("change the date of yesterday's workout to monday"), {daysAgo:1, moveTo:{weekday:1}});
  assert.deepEqual(p("remove the curls from yesterday's workout"), {daysAgo:1, exercise:"curls", removeExercise:true});
  assert.deepEqual(p("move the curls from yesterday's workout to today"), {daysAgo:1, exercise:"curls", moveTo:{daysAgo:0}, moveLift:true});
  // A note keeps the words and capitals it was given, even when it mentions a workout.
  assert.deepEqual(p("add a note to yesterday's workout: Felt Stronger Than In My Last Workout"), {daysAgo:1, workoutNote:"Felt Stronger Than In My Last Workout"});
  // These wordings reach the history review in the app, which asks scopeOf first.
  for (const q of ["the second set of squats in Monday's workout was 225", "the second set of bench in my most recent workout was 7 reps",
    "the second set of bench in my latest workout was 7 reps", "the second set of bench in my last workout was 7 reps"]) assert.equal(C.scopeOf(q), "history", q);
  assert.equal(C.scopeOf("swap bench for incline in Monday's workout"), null);
  assert.equal(C.scopeOf("what did I do in my next workout"), null);
});

test("history corrections: the lift actually done, said with actually, instead of or it was", () => {
  const p = t => C.parseHistoryCorrection(t);
  assert.deepEqual(p("I actually did squats yesterday not deadlifts"), {daysAgo:1, replaceFrom:"deadlifts", replaceWith:"squats"});
  assert.deepEqual(p("I did front squats instead of back squats yesterday"), {daysAgo:1, replaceFrom:"back squats", replaceWith:"front squats"});
  assert.deepEqual(p("on monday I did hammer curls instead of barbell curls"), {weekday:1, replaceFrom:"barbell curls", replaceWith:"hammer curls"});
  assert.deepEqual(p("it was squats not deadlifts yesterday"), {daysAgo:1, replaceFrom:"deadlifts", replaceWith:"squats"});
  assert.deepEqual(p("yesterday the deadlifts were actually rdls"), {daysAgo:1, replaceFrom:"deadlifts", replaceWith:"rdls"});
  assert.deepEqual(p("yesterday the bench was actually incline"), {daysAgo:1, replaceFrom:"bench", replaceWith:"incline bench"});
  // How it went is never read as a lift.
  assert.equal(p("yesterday it was heavy not light"), null);
  assert.equal(p("it was easy not hard yesterday"), null);
});

test("food diary edits: the day said before 'was actually'", () => {
  assert.deepEqual(C.parseFoodLogEdit("yesterday the oatmeal was actually granola"), {action:"swap", food:"Granola", target:{name:"oatmeal", day:"yesterday"}, loose:true});
  assert.deepEqual(C.parseFoodLogEdit("the oatmeal was actually granola"), {action:"swap", food:"Granola", target:{name:"oatmeal", day:"today"}, loose:true});
});

test("history corrections: a lift said as skipped is taken out of that workout", () => {
  const p = t => C.parseHistoryCorrection(t);
  assert.deepEqual(p("I skipped bench yesterday"), {daysAgo:1, exercise:"bench", removeExercise:true});
  assert.deepEqual(p("yesterday I skipped the curls"), {daysAgo:1, exercise:"curls", removeExercise:true});
  assert.deepEqual(p("on monday I skipped squats"), {weekday:1, exercise:"squats", removeExercise:true});
  assert.deepEqual(p("I skipped the last set of bench yesterday"), {daysAgo:1, set:-1, exercise:"bench", remove:true});
  // A skipped workout, meal, run or whole day is never read as a lift.
  for (const t of ["I skipped leg day yesterday", "I skipped breakfast yesterday", "I skipped my run yesterday", "yesterday I skipped my workout", "I skipped the gym yesterday"])
    assert.equal(p(t), null, t);
});

test("history corrections: sets said as forgotten are added, with a weight written straight after the reps", () => {
  const p = t => C.parseHistoryCorrection(t);
  const squats = {daysAgo:1, exercise:"squats", add:{count:3, reps:5, weight:225, unit:null}};
  assert.deepEqual(p("I forgot squats yesterday, 3 sets of 5 at 225"), squats);
  assert.deepEqual(p("forgot to log my squats yesterday 3x5 225"), squats);
  assert.deepEqual(p("I forgot to log squats yesterday 3 sets of 5 225 lb"), {...squats, add:{...squats.add, unit:"lb"}});
  assert.deepEqual(p("yesterday I forgot curls, 3x10 at 30"), {daysAgo:1, exercise:"curls", add:{count:3, reps:10, weight:30, unit:null}});
  // Forgetting something else, or a lift not done, adds nothing.
  for (const t of ["I forgot to do squats yesterday", "I forgot my belt yesterday, 3 sets of squats felt rough", "I forgot that bench yesterday was 3 sets"])
    assert.equal(p(t), null, t);
});

test("history corrections: a logged lift renamed is swapped for the one named", () => {
  const p = t => C.parseHistoryCorrection(t);
  assert.deepEqual(p("rename yesterday's bench to incline bench"), {daysAgo:1, replaceFrom:"bench", replaceWith:"incline bench"});
  assert.deepEqual(p("change the name of yesterday's curls to hammer curls"), {daysAgo:1, replaceFrom:"curls", replaceWith:"hammer curls"});
  assert.deepEqual(p("rename my curls on monday to hammer curls"), {weekday:1, replaceFrom:"curls", replaceWith:"hammer curls"});
  // "Monday's squats" alone may be the plan's Monday, so a rename said that way isn't read as the record.
  assert.equal(p("can you rename monday's squats to front squats"), null);
  // A weekday said with "'s" before "was actually" is a logged lift, and is routed to the record.
  assert.deepEqual(p("monday's squats were actually front squats"), {weekday:1, replaceFrom:"squats", replaceWith:"front squats"});
  assert.equal(C.scopeOf("monday's squats were actually front squats"), "history");
  assert.equal(C.scopeOf("rename my curls on monday to hammer curls"), "history");
  assert.notEqual(C.scopeOf("change monday's squats to front squats"), "history");
  assert.notEqual(C.scopeOf("next monday's squats were actually going to be front squats"), "history");
  // Renaming a whole workout, or with no day, is not a lift swap.
  assert.deepEqual(p("rename yesterday's workout to push day"), {daysAgo:1, renameTo:"Push day"});
  assert.equal(p("rename bench to incline bench"), null);
});

test("food diary edits: a day said with 's names that day's entry", () => {
  const f = t => C.parseFoodLogEdit(t);
  assert.deepEqual(f("rename yesterday's oatmeal to porridge").target, {name:"oatmeal", day:"yesterday"});
  assert.deepEqual(f("yesterday's oatmeal was actually porridge").target, {name:"oatmeal", day:"yesterday"});
});

test("history corrections: a lift that ended early keeps only the sets done", () => {
  const p = t => C.parseHistoryCorrection(t);
  const bench = {daysAgo:1, exercise:"bench", keepSets:2};
  for (const t of ["I stopped bench after 2 sets yesterday", "yesterday I stopped bench after 2 sets", "I quit bench after 2 sets yesterday",
    "I stopped after 2 sets of bench yesterday", "I only got through 2 sets of bench yesterday", "I cut bench short at 2 sets yesterday", "I stopped bench yesterday after two sets"])
    assert.deepEqual(p(t), bench, t);
  assert.deepEqual(p("I made it through 3 sets of squats on monday"), {weekday:1, exercise:"squats", keepSets:3});
  assert.deepEqual(p("I called it after 3 sets of deadlifts yesterday"), {daysAgo:1, exercise:"deadlifts", keepSets:3});
  // A whole workout stopped early, or no lift named, isn't one lift's sets.
  for (const t of ["I stopped after 2 sets yesterday", "I stopped my workout after 2 sets yesterday", "I quit the gym after 2 sets yesterday"])
    assert.equal(p(t), null, t);
});

test("history corrections: effort said with no \"my\", or for plural sets, is read", () => {
  const P = C.parseHistoryCorrection;
  assert.deepEqual(P("bench yesterday was rpe 9"), {daysAgo:1, exercise:"bench", rpe:9});
  assert.deepEqual(P("yesterday bench was rpe 8.5"), {daysAgo:1, exercise:"bench", rpe:8.5});
  assert.deepEqual(P("bench on monday was rpe 9"), {weekday:1, exercise:"bench", rpe:9});
  assert.deepEqual(P("my bench sets yesterday were rpe 8"), {daysAgo:1, exercise:"bench", rpe:8, allSets:true});
  assert.deepEqual(P("the squat sets on monday felt like rpe 9"), {weekday:1, exercise:"squat", rpe:9, allSets:true});
  for (const words of ["yesterday was rpe 8", "everything yesterday was rpe 8", "i was rpe 9 yesterday", "workout yesterday was rpe 8",
    "bench yesterday was rpe 9 and 6 reps", "my warm up sets yesterday were rpe 5", "my bench sets yesterday were rpe 8 and 6 reps"])
    assert.equal(P(words), null, words);
});

test("history corrections: a set taken to failure is RPE 10", () => {
  const P = C.parseHistoryCorrection;
  assert.deepEqual(P("the last set of squats yesterday was to failure"), {daysAgo:1, set:-1, exercise:"squats", rpe:10});
  assert.deepEqual(P("I went to failure on my last set of bench yesterday"), {daysAgo:1, set:-1, exercise:"bench", rpe:10});
  assert.deepEqual(P("yesterday I went to failure on the last set of bench"), {daysAgo:1, set:-1, exercise:"bench", rpe:10});
  assert.deepEqual(P("my last set of bench yesterday was a failure set"), {daysAgo:1, set:-1, exercise:"bench", rpe:10});
  assert.deepEqual(P("set 2 of squats on monday was taken to failure"), {weekday:1, set:2, exercise:"squats", rpe:10});
  assert.deepEqual(P("all my bench sets yesterday were to failure"), {daysAgo:1, exercise:"bench", rpe:10, allSets:true});
  for (const words of ["i went to failure yesterday", "my workout yesterday was to failure"]) assert.equal(P(words), null, words);
  assert.equal(P("add a note to yesterday's workout: The Bench Was To Failure").workoutNote, "The Bench Was To Failure");
  assert.equal(P("note on bench yesterday: last set was to failure").rpe, undefined);
  assert.equal(P("feedback for squats yesterday the last set was to failure")?.rpe, undefined);
});

test("history corrections: a lift said as done on another day is moved there", () => {
  const P = C.parseHistoryCorrection;
  assert.deepEqual(P("I did bench on tuesday not monday"), {weekday:1, exercise:"bench", moveTo:{weekday:2}, moveLift:true});
  assert.deepEqual(P("bench was on tuesday, not monday"), {weekday:1, exercise:"bench", moveTo:{weekday:2}, moveLift:true});
  assert.deepEqual(P("i did bench today, not yesterday"), {daysAgo:1, exercise:"bench", moveTo:{daysAgo:0}, moveLift:true});
  assert.equal(P("i did it on tuesday not monday"), null);
  assert.equal(C.scopeOf("I did bench on tuesday not monday"), "history");
});

test("food diary edits: a time earlier today, a unit written with its number, and the newest entry", () => {
  const F = C.parseFoodLogEdit;
  assert.deepEqual(F("the oatmeal this morning was 400 calories"), {action:"values", values:{cal:400}, target:{name:"oatmeal", day:"today"}});
  assert.deepEqual(F("my oatmeal this morning was 2 servings"), {action:"scale", servings:2, target:{name:"oatmeal", day:"today"}});
  assert.deepEqual(F("remove the oatmeal from this morning").target, {name:"oatmeal", day:"today"});
  assert.deepEqual(F("the chicken was 200g"), {action:"amount", amount:{value:200, unit:"g"}, target:{name:"chicken", day:"today"}});
  assert.deepEqual(F("change the chicken to 6oz"), {action:"amount", amount:{value:6, unit:"oz"}, target:{name:"chicken", day:"today"}});
  assert.deepEqual(F("delete my last food entry"), {action:"remove", target:{last:true}});
  assert.deepEqual(F("remove the most recent entry"), {action:"remove", target:{last:true}});
});

test("food diary edits: a meal beside the food, values said with \"as\", and \"X, not Y\"", () => {
  const F = C.parseFoodLogEdit;
  const two = {action:"scale", factor:2/3, target:{name:"eggs", day:"today"}, counts:{ate:2, logged:3}};
  assert.deepEqual(F("I had 2 eggs for breakfast, not 3"), two);
  assert.deepEqual(F("I had 2 eggs, not 3, for breakfast"), two);
  assert.deepEqual(F("I had 2 eggs, not 3, at breakfast yesterday").target, {name:"eggs", day:"yesterday"});
  assert.equal(F("I had 2 eggs, not 3, today, at breakfast yesterday"), null);
  assert.deepEqual(F("the oatmeal for breakfast was 400 calories"), {action:"values", values:{cal:400}, target:{name:"oatmeal", day:"today"}});
  assert.deepEqual(F("remove the eggs from breakfast").target, {name:"eggs", day:"today"});
  // "Another oatmeal for lunch" logs a new portion; it isn't a copy of today's oatmeal.
  assert.equal(F("I had another oatmeal for lunch"), null);
  assert.deepEqual(F("log the oatmeal as 350 calories"), {action:"values", values:{cal:350}, target:{name:"oatmeal", day:"today"}});
  assert.deepEqual(F("log that as 350 calories"), {action:"values", values:{cal:350}, target:{last:true}});
  assert.deepEqual(F("change the oatmeal to 350 calories and 12g protein").values, {cal:350, protein:12});
  assert.equal(F("set my dinner to 600 calories"), null);
  assert.equal(F("change my calorie goal to 2000 calories"), null);
  assert.deepEqual(F("I had granola, not oatmeal"), {action:"swap", food:"Granola", target:{name:"oatmeal", day:"today"}});
  assert.deepEqual(F("I had a banana, not an apple, yesterday"), {action:"swap", food:"Banana", target:{name:"apple", day:"yesterday"}});
  assert.deepEqual(F("it was granola, not the oatmeal"), {action:"swap", food:"Granola", target:{name:"oatmeal", day:"today"}, loose:true});
  assert.deepEqual(F("I had 2 eggs, not 3").counts, {ate:2, logged:3});
  assert.equal(F("it was great, not bad"), null);
  assert.equal(F("it was yesterday, not today"), null);
});

test("plain removals leave the food diary and lasting dislikes to their own readers", () => {
  assert.equal(C.parseExerciseListChange("remove the turkey sandwich from my food log"), null);
  assert.equal(C.parseExerciseListChange("delete the eggs from my breakfast"), null);
  assert.equal(C.parseExerciseListChange("I don't want to do lateral raises anymore"), null);
  assert.equal(C.parseExerciseListChange("I don't want to do burpees ever again"), null);
  assert.deepEqual(C.parseNeverExercise("I don't want to do lateral raises anymore"), {name:"lateral raises"});
  assert.equal(C.parseExerciseListChange("remove lateral raises from Upper A").dayName, "upper a");
  assert.equal(C.parseExerciseListChange("I don't want to do lunges today").skip, true);
});

test("plain removals: plan day names and skip phrasing (owner report 2026-12-16)", () => {
  assert.deepEqual(C.parseExerciseListChange("remove lateral raises from Upper A"), {action:"remove", exercise:"lateral raises", dow:null, scope:null, dayName:"upper a"});
  assert.equal(C.parseExerciseListChange("add curls to upper b").dayName, "upper b");
  assert.deepEqual(C.parseExerciseListChange("I don't want to do lunges today"), {action:"remove", exercise:"lunges", dow:"today", scope:"current", skip:true});
  assert.equal(C.parseExerciseListChange("skip lunges today").exercise, "lunges");
  for (const q of ["skip today", "skip the last set", "skip leg day", "skip my workout"]) assert.equal(C.parseExerciseListChange(q), null, q);
  assert.equal(C.parseExerciseListChange("delete the lunges from my plan").plan, true);
});

test("exercise-list requests leave permanent preferences and explicit nutrition diaries to their own routes", () => {
  for (const q of ["I don't want to do lateral raises anymore.", "I do not want to do lunges ever again"]) {
    assert.ok(C.parseNeverExercise(q), q);
    assert.equal(C.parseExerciseListChange(q), null, q);
  }
  for (const suffix of ["my food log", "the nutrition diary", "my food journal", "my diary"]) {
    const q = "remove the turkey sandwich from " + suffix;
    assert.equal(C.parseFoodLogEdit(q)?.action, "remove", q);
    assert.equal(C.parseExerciseListChange(q), null, q);
  }
  assert.equal(C.parseExerciseListChange("remove curls from Upper A").dayName, "upper a");
  assert.equal(C.parseExerciseListChange("I don't want to do lunges today").scope, "current");
});

test("plan prescriptions: a day said before the lift (\"Friday's curls\") is the same as one said after it", () => {
  const r = C.parseScopedPrescription;
  assert.deepEqual(r("make Friday's curls 4 sets of 12"), r("make curls 4 sets of 12 on Friday"));
  assert.deepEqual(r("change Friday's curls to 4x12"), {exercise:"curls", changes:{sets:4, reps:"12"}, dow:5, scope:null});
  assert.deepEqual(r("set Friday's squat rest to 2 minutes").changes, {rest:120});
  assert.equal(r("make tomorrow's squats 5x5").scope, "tomorrow");
  assert.equal(r("make my Monday's bench 3 sets of 8").dow, 1);
  const week = r("make Friday's curls 4x12 this week");
  assert.equal(week.exercise, "curls"); assert.equal(week.dow, 5); assert.equal(week.scope, "week");
  // Two days, a whole workout, or no change to make are not read as a lift's prescription.
  for (const q of ["change Friday's curls to 4x12 on Saturday", "make Friday's workout 4 sets", "change Friday's bench to 225"]) assert.equal(r(q), null, q);
});

test("history corrections: a lift's feel said in plain words is a note, and \"duration\" is the workout's length", () => {
  const H = C.parseHistoryCorrection;
  assert.deepEqual(H("bench felt easy yesterday"), {daysAgo:1, exercise:"bench", feedback:"felt easy"});
  assert.deepEqual(H("my bench yesterday felt really heavy"), {daysAgo:1, exercise:"bench", feedback:"felt really heavy"});
  assert.deepEqual(H("squats felt hard on Monday"), {weekday:1, exercise:"squats", feedback:"felt hard"});
  assert.deepEqual(H("my knee hurt during squats yesterday"), {daysAgo:1, exercise:"squats", feedback:"knee hurt"});
  assert.deepEqual(H("my lower back felt tight after deadlifts on Tuesday"), {weekday:2, exercise:"deadlifts", feedback:"lower back felt tight"});
  assert.deepEqual(H("squats hurt my back yesterday"), {daysAgo:1, exercise:"squats", feedback:"hurt my back"});
  assert.deepEqual(H("my workout yesterday felt easy"), {daysAgo:1, workoutNote:"felt easy"});
  // With no day it's about today's workout, and a number or RPE is another kind of correction.
  for (const q of ["bench felt easy", "it felt easy yesterday", "I felt great yesterday", "my chest felt great yesterday", "I hurt my back yesterday"]) assert.equal(H(q), null, q);
  assert.equal(H("bench felt like rpe 8 yesterday")?.feedback, undefined);
  assert.equal(H("the last set of bench yesterday was to failure").rpe, 10);
  for (const q of ["change yesterday's workout duration to 60 minutes", "change the duration of yesterday's workout to 60 minutes"])
    assert.deepEqual(H(q), {daysAgo:1, durationMin:60}, q);
  assert.deepEqual(H("yesterday's workout duration was 50 minutes"), {daysAgo:1, durationMin:50});
});

test("relative lift loads: \"increase bench by 5 lb\", \"add 10 lb to my squat\" and \"go 5 lb lighter\" read the lift and the signed change", () => {
  const read = q => JSON.parse(JSON.stringify(C.parseRelativeLoad(q)));
  assert.deepEqual(read("increase bench by 5 pounds"), {exercise:"bench", delta:5, unit:"lb", scope:null});
  assert.deepEqual(read("Increase my bench press by 5 lbs from now on"), {exercise:"bench press", delta:5, unit:"lb", scope:"program"});
  assert.deepEqual(read("add five pounds to bench next time"), {exercise:"bench", delta:5, unit:"lb", scope:"occurrence"});
  assert.deepEqual(read("bump my squat up 10 lbs"), {exercise:"squat", delta:10, unit:"lb", scope:null});
  assert.deepEqual(read("go 5 lb lighter on deadlifts"), {exercise:"deadlifts", delta:-5, unit:"lb", scope:null});
  assert.deepEqual(read("take 10 pounds off my rows"), {exercise:"rows", delta:-10, unit:"lb", scope:null});
  assert.deepEqual(read("drop deadlift weight by 20"), {exercise:"deadlift", delta:-20, unit:null, scope:null});
  assert.deepEqual(read("can you please raise my overhead press by 2.5 kg"), {exercise:"overhead press", delta:2.5, unit:"kg", scope:null});
  assert.deepEqual(read("increase bench by 500"), {exercise:"bench", scope:null, invalid:true});
  // Food targets, body weight, a day, sets, a second lift and questions are left to other readers.
  for (const q of ["lower my calories by 200", "increase my protein by 20", "reduce weight by 5 pounds", "increase Monday's bench by 5",
    "should I increase bench by 5 lb", "increase bench and squats by 5"]) assert.equal(C.parseRelativeLoad(q), null, q);
});

test('relative reps: "add 2 reps to bench", "do one fewer rep on squats" and "take a rep off squats every week" read the lift and the signed reps', () => {
  const read = q => JSON.parse(JSON.stringify(C.parseRelativeLoad(q)));
  assert.deepEqual(read("add 2 reps to bench"), {exercise:"bench", repDelta:2, scope:null});
  assert.deepEqual(read("add two reps to bench every week"), {exercise:"bench", repDelta:2, scope:"program"});
  assert.deepEqual(read("do 2 more reps on curls"), {exercise:"curls", repDelta:2, scope:null});
  assert.deepEqual(read("do one fewer rep on squats"), {exercise:"squats", repDelta:-1, scope:null});
  assert.deepEqual(read("take a rep off squats next time"), {exercise:"squats", repDelta:-1, scope:"occurrence"});
  assert.deepEqual(read("increase bench by 2 reps"), {exercise:"bench", repDelta:2, scope:null});
  assert.deepEqual(read("remove 2 reps from bench each week"), {exercise:"bench", repDelta:-2, scope:"program"});
  assert.deepEqual(read("add 20 reps to bench"), {exercise:"bench", scope:null, reps:true, invalid:true});
  for (const q of ["do I add reps to bench", "should I add 2 reps to bench", "add 2 reps to all my lifts", "add a rep to Monday bench"])
    assert.equal(C.parseRelativeLoad(q), null, q);
});

test('relative sets: "add 2 sets to bench", "do one more set of squats every week" and "remove 2 sets from curls next time"; "all my lifts" is left alone', () => {
  const read = q => JSON.parse(JSON.stringify(C.parseRelativeLoad(q)));
  assert.deepEqual(read("add 2 sets to bench"), {exercise:"bench", setDelta:2, scope:null});
  assert.deepEqual(read("do one more set of squats every week"), {exercise:"squats", setDelta:1, scope:"program"});
  assert.deepEqual(read("remove 2 sets from curls next time"), {exercise:"curls", setDelta:-2, scope:"occurrence"});
  assert.deepEqual(read("increase bench by 2 sets"), {exercise:"bench", setDelta:2, scope:null});
  assert.deepEqual(read("add 9 sets to bench"), {exercise:"bench", scope:null, sets:true, invalid:true});
  for (const q of ["increase all my weights by 5 lb", "add 5 lb to all my lifts", "add 2 sets to all lifts", "do I add sets to bench"])
    assert.equal(C.parseRelativeLoad(q), null, q);
  // "Every week" or "each week" on a single-set change is every workout.
  assert.equal(C.parseSetTargetChange("take one set off of squats every week").scope, "program");
  assert.deepEqual(JSON.parse(JSON.stringify(C.parseSetTargetChange("drop a set from curls each week"))), {action:"remove", set:-1, warmup:false, exercise:"curls", scope:"program"});
});

test("best-lift questions read the heaviest logged set",()=>{
  const C=require("../public/coach-actions");
  for(const [q,exercise] of [["What's my best squat?","squat"],["what is my bench PR","bench"],["whats my max bench","bench"],
    ["What's my personal record on deadlift?","deadlift"],["what is the most weight I have lifted on bench","bench"]])
    assert.deepEqual(C.parseProgressQuestion(q),{kind:"best",exercise},q);
  assert.equal(C.parseProgressQuestion("my best week"),null);
  assert.equal(C.parseProgressQuestion("set my bench PR to 225"),null);
});

test("a named replacement uses a new exact library exercise, never a planned longer variant", () => {
  const catalog = [
    {id:"old-squat",n:"Old squat",p:"squat"},
    {id:"target",n:"Supported squat",p:"squat"},
    {id:"variant",n:"Supported squat with band",p:"squat"}
  ];
  assert.equal(C.matchReplacement("supported squat",catalog,["old-squat","variant"]).id,"target");
  assert.equal(C.matchReplacement("target",catalog,["variant"]).id,"target");
  assert.equal(C.matchReplacement("supported squat",[...catalog,{...catalog[1],id:"second"}],["variant"]),null);
  assert.equal(C.matchReplacement("hammer curls",[...catalog,{id:"hammer-curl",n:"Hammer curl",p:"biceps"}],[]).id,"hammer-curl");
  assert.equal(C.matchReplacement("Hammer curl",[...catalog,{id:"hammer-curl",n:"Hammer curl",p:"biceps"},{id:"ref-hammer-curls",n:"Hammer Curls",p:"biceps",reference:true}],[]).id,"hammer-curl");
  assert.equal(C.matchReplacement("leg press",[...catalog,{id:"leg-press-standard-stance",n:"Leg press — standard stance",p:"leg",e:"lp"}],[]).id,"leg-press-standard-stance");
  assert.equal(C.matchReplacement("hack squat",[...catalog,{id:"hack-squat-machine",n:"Hack squat (machine)",p:"squat",e:"lp"}],[]).id,"hack-squat-machine");
});

test("multi-swap scopes new library movements, drops old loads, and supports per-day safety gates", () => {
  const p = program();
  const squat = p.blocks[0].days[0].items[0];
  p.blocks[0].days[0].items[2].exId = "lying-leg-curl-machine";
  assert.equal(C.storeSetTargets(squat, [{t:"w",r:"5",w:"135",u:"lb"},{t:"n",r:"5",w:"275",u:"lb"},{t:"n",r:"5",w:"285",u:"lb"}]), true);
  const snapshot = JSON.stringify(p);
  const proposal = {scope:"tomorrow",operations:[
    {op:"replace",from:"back squat",to:"hack-squat-machine"},
    {op:"replace",from:"lying leg curl",to:"seated leg curl"}
  ]};
  const opts = {currentWeek:1,week:1,dow:1};
  const result = C.applyOperations(p,proposal,opts,LIB);
  assert.deepEqual(result.rejected,[]);
  const items = result.next.blocks.find(b=>b.weeks.includes(1)).days.find(d=>d.dow===1).items;
  const moved = items[0];
  assert.deepEqual([moved.exId,moved.sets,moved.load,moved.setTargets],["hack-squat-machine",2,"",undefined]);
  assert.ok(items.some(x=>x.exId==="seated-leg-curl-machine"));
  const guarded = C.applyOperations(p,{...proposal,operations:[proposal.operations[0]]},{
    ...opts, validateMovement({exercise,day}) { return exercise.id === "hack-squat-machine" && day.dow===1 ? "No suitable equipment" : null; }
  },LIB);
  assert.equal(guarded.next,null);
  assert.deepEqual(guarded.rejected,["No suitable equipment"]);
  assert.equal(JSON.stringify(p),snapshot);
});

test("plan change batches review valid operations while listing invalid operations", () => {
  const p = program(), snapshot = JSON.stringify(p);
  const result = C.applyOperations(p,{scope:"program",operations:[
    {op:"replace",from:"back squat",to:"hack-squat-machine"},
    {op:"replace",from:"bench press",to:"not an exercise"}
  ]},{currentWeek:1},LIB);
  assert.ok(result.next);
  assert.match(result.rejected.join(" "),/couldn’t match/);
  assert.equal(JSON.stringify(p),snapshot);
  const tooMany=C.applyOperations(p,{scope:"program",operations:Array.from({length:25},()=>({op:"days",days:5}))},{currentWeek:1},LIB);
  assert.equal(tooMany.next,null);
  assert.match(tooMany.rejected.join(" "),/up to 24 operations/);
});

test("strength and cardio replacements require explicit prescriptions and reset incompatible targets", () => {
  const strength = program();
  const cardioOut = C.applyOperations(strength,{scope:"week",operations:[
    {op:"replace",from:"back squat",to:"treadmill run"}
  ]},{currentWeek:1},LIB);
  assert.equal(cardioOut.next,null);
  assert.match(cardioOut.rejected.join(" "),/explicit cardio duration/);
  const cardioIn = C.applyOperations(strength,{scope:"week",operations:[
    {op:"replace",from:"treadmill run",to:"back squat"}
  ]},{currentWeek:1},LIB);
  assert.equal(cardioIn.next,null);
  assert.match(cardioIn.rejected.join(" "),/explicit sets/);

  const toCardio = C.applyOperations(strength,{scope:"week",operations:[
    {op:"replace",from:"back squat",to:"treadmill run",minutes:20}
  ]},{currentWeek:1},LIB);
  assert.deepEqual(toCardio.rejected,[]);
  const lower = toCardio.next.blocks[0].days.find(day=>day.dow===1).items[0];
  assert.deepEqual([lower.kind,lower.sets,lower.reps,lower.rest,lower.load],["cardio",1,"20 min",0,""]);

  const toStrength = C.applyOperations(strength,{scope:"week",operations:[
    {op:"replace",from:"treadmill run",to:"back squat",sets:3,reps:"8",rest:120}
  ]},{currentWeek:1},LIB);
  assert.deepEqual(toStrength.rejected,[]);
  const condition = toStrength.next.blocks[0].days.find(day=>day.dow===3).items[0];
  assert.deepEqual([condition.kind,condition.sets,condition.reps,condition.rest,condition.load],["acc",3,"8",120,""]);
});


test("cardio-to-cardio substitutions preserve time without requiring conversion fields", () => {
  const saved = program();
  const original = structuredClone(saved);
  const condition = saved.blocks[0].days.find(day=>day.dow===3).items[0];
  const target = LIB.find(x=>x.p==="cardio" && x.id!=="treadmill-run" && /bike/i.test(x.n));
  assert.ok(target, "the actual library has a compatible bike");
  const direct = C.planReplace(saved,{fromId:"treadmill-run",toId:target.id,scope:"week",currentWeek:1},LIB);
  assert.ok(direct.next, JSON.stringify(direct));
  const updated=direct.next.blocks[0].days.find(day=>day.dow===3).items[0];
  assert.equal(updated.exId,target.id);
  assert.equal(updated.reps,condition.reps);
  assert.equal(updated.sets,condition.sets);
  assert.equal(updated.rest,condition.rest);
  assert.match(updated.note,/keep the planned duration/);
  assert.doesNotMatch(updated.note,/NaN|undefined|null/);
  const proposal=C.applyOperations(saved,{scope:"week",operations:[{op:"replace",from:"treadmill run",to:target.n}]},{currentWeek:1},LIB);
  assert.deepEqual(proposal.rejected,[]);
  const proposed=proposal.next.blocks[0].days.find(day=>day.dow===3).items[0];
  assert.equal(proposed.reps,condition.reps);
  assert.match(proposed.note,/keep the planned duration/);
  assert.deepEqual(saved,original);
});

test("a training-days change said as the plan, the training or a split reads as days a week", () => {
  assert.deepEqual(C.parseDays("change my training to 3 days a week"), {days:3, from:null});
  assert.deepEqual(C.parseDays("make my plan 4 days a week"), {days:4, from:null});
  assert.deepEqual(C.parseDays("switch to a 3-day split"), {days:3, from:null});
  assert.deepEqual(C.parseDays("go to four days a week from now on"), {days:4, from:null});
  assert.equal(C.parseDays("make it 3 days a week"), null);
  assert.equal(C.parseDays("change my leg day to Saturday"), null);
});

test("a time limit said per workout or from now on reads as the whole plan, even mid-workout", () => {
  for (const q of ["I only have 45 minutes per workout", "I can only train 45 minutes each session", "I only have 45 minutes for my workouts", "I only have 45 minutes from now on"])
    assert.deepEqual(C.parseTime(q), { minutes: 45, remaining: false, scope: "program" }, q);
  assert.equal(C.parseTime("I only have 45 minutes").scope, null);
  assert.equal(C.parseTime("I only have 20 more minutes per workout").remaining, true);
});

test("a time cap said as cutting, shortening or each workout reads as the whole plan", () => {
  for (const [q, minutes] of [["cut every workout to 45 minutes", 45], ["shorten my workouts to 40 minutes", 40], ["make each session 50 minutes long", 50], ["bring my workouts down to 50 minutes", 50]])
    assert.deepEqual(C.parseTime(q), { minutes, remaining: false, scope: "program" }, q);
});

test("training days named as weekdays move every workout onto them, in order, from next week", () => {
  assert.deepEqual(C.parseTrainingDays("I want to train Monday, Wednesday and Friday"), {dows:[1, 3, 5]});
  assert.deepEqual(C.parseTrainingDays("change my training days to Tue, Thu and Sat"), {dows:[2, 4, 6]});
  assert.deepEqual(C.parseTrainingDays("my workouts should be on Mondays and Thursdays"), {dows:[1, 4]});
  assert.equal(C.parseTrainingDays("I want to train Monday"), null);
  assert.equal(C.parseTrainingDays("I did not train Monday and Friday"), null);
  const p = {weeksTotal:4, blocks:[{name:"B", weeks:[1, 2, 3, 4], days:[{dow:1, name:"Upper", items:[]}, {dow:3, name:"Lower", items:[]}, {dow:5, name:"Full", items:[]}]}]};
  const r = C.planTrainingDays(p, {dows:[6, 2, 4], currentWeek:1});
  assert.deepEqual(r.next.blocks.map(b => [b.weeks, b.days.map(d => [d.name, d.dow])]),
    [[[1], [["Upper", 1], ["Lower", 3], ["Full", 5]]], [[2, 3, 4], [["Upper", 2], ["Lower", 4], ["Full", 6]]]]);
  assert.equal(C.planTrainingDays(p, {dows:[2, 4], currentWeek:1}).reason, "count");
  assert.equal(C.planTrainingDays(p, {dows:[1, 3, 5], currentWeek:1}).reason, "same");
  assert.equal(C.planTrainingDays(p, {dows:[2, 4, 6], currentWeek:4}).reason, "noweeks");
  const phased = {weeksTotal:4, blocks:[{name:"A", weeks:[1, 2], days:[{dow:1, name:"U", items:[]}, {dow:3, name:"L", items:[]}, {dow:5, name:"F", items:[]}]},
    {name:"B", weeks:[3, 4], days:[{dow:1, name:"U", items:[]}, {dow:2, name:"L", items:[]}, {dow:4, name:"F", items:[]}, {dow:5, name:"X", items:[]}]}]};
  assert.equal(C.planTrainingDays(phased, {dows:[2, 4, 6], currentWeek:1}).reason, "count");
});

test("rest days named as weekdays leave the other weekdays to train on", () => {
  assert.deepEqual(C.parseTrainingDays("make Wednesday and Sunday my rest days"), {dows:[1, 2, 4, 5, 6], rest:[3, 0]});
  assert.deepEqual(C.parseTrainingDays("my rest days are Wed and Sun"), {dows:[1, 2, 4, 5, 6], rest:[3, 0]});
  assert.deepEqual(C.parseTrainingDays("I want Wednesdays and Sundays off"), {dows:[1, 2, 4, 5, 6], rest:[3, 0]});
  assert.equal(C.parseTrainingDays("make Friday a rest day"), null);
  const p = {weeksTotal:4, blocks:[{name:"B", weeks:[1, 2, 3, 4], days:[{dow:1, name:"U", items:[]}, {dow:3, name:"L", items:[]}]}]};
  const r = C.planTrainingDays(p, {dows:[1, 2, 4, 5, 6], currentWeek:1});
  assert.equal(r.reason, "count"); assert.equal(r.planDays, 2);
});

test("one rest day named as a weekday leaves the other six to train on", () => {
  for (const q of ["make Sunday my rest day", "my rest day is Sunday", "I want Sundays off", "I want Sunday off every week", "my only rest day is sunday"])
    assert.deepEqual(C.parseTrainingDays(q), {dows:[1, 2, 3, 4, 5, 6], rest:[0]}, q);
  for (const q of ["I want Sunday off", "make Sunday a rest day", "make sunday my rest day?"])
    assert.equal(C.parseTrainingDays(q), null, q);
  const six = {weeksTotal:4, blocks:[{name:"B", weeks:[1, 2, 3, 4], days:[0, 1, 2, 3, 4, 5].map(dow => ({dow, name:`D${dow}`, items:[]}))}]};
  const r = C.planTrainingDays(six, {dows:[0, 1, 2, 3, 4, 5].filter(d => d !== 3).concat(6).sort(), currentWeek:1});
  assert.deepEqual(r.next.blocks.find(b => b.weeks.includes(2)).days.map(d => d.dow).sort(), [0, 1, 2, 4, 5, 6]);
});

test("a schedule moved by a day or two shifts every workout from next week, never across the week's edge", () => {
  assert.deepEqual(C.parseScheduleShift("move all my workouts one day later"), {shift:1});
  assert.deepEqual(C.parseScheduleShift("push everything back a day"), {shift:1});
  assert.deepEqual(C.parseScheduleShift("shift my schedule two days earlier"), {shift:-2});
  assert.equal(C.parseScheduleShift("move my Monday workout one day later"), null);
  assert.equal(C.parseScheduleShift("move my workouts forward by a day"), null);
  const p = {weeksTotal:4, blocks:[{name:"B", weeks:[1, 2, 3, 4], days:[{dow:1, name:"U", items:[]}, {dow:3, name:"L", items:[]}, {dow:5, name:"F", items:[]}]}]};
  assert.deepEqual(C.planTrainingDays(p, {shift:1, currentWeek:1}).next.blocks.map(b => [b.weeks, b.days.map(d => d.dow)]), [[[1], [1, 3, 5]], [[2, 3, 4], [2, 4, 6]]]);
  const sunday = {weeksTotal:4, blocks:[{name:"B", weeks:[1, 2, 3, 4], days:[{dow:1, name:"U", items:[]}, {dow:0, name:"S", items:[]}]}]};
  assert.equal(C.planTrainingDays(sunday, {shift:1, currentWeek:1}).reason, "wrap");
});

test("a target said as a wish, a day said off and \"instead of … every week\" are read", () => {
  assert.deepEqual(C.parseNutrition("my protein should be 180"), { protein: { value: 180 } });
  assert.deepEqual(C.parseNutrition("I want to eat 2200 calories a day"), { calories: { value: 2200 } });
  assert.deepEqual(C.parseNutrition("I need 160g protein daily"), { protein: { value: 160 } });
  assert.equal(C.parseNutrition("I want 30g of protein"), null);
  assert.deepEqual(C.parseDayRemove("make Tuesday an off day"), { dow: 2, remove: true, scope: null });
  assert.deepEqual(C.parseDayRemove("make Tuesdays off"), { dow: 2, remove: true, scope: "program" });
  assert.deepEqual(C.parseReplace("use dumbbell bench instead of bench every week"), { from: "bench", to: "dumbbell bench", scope: "program" });
  assert.deepEqual(C.parseReplace("use dumbbell bench instead of bench on my push day every week"), { from: "bench", to: "dumbbell bench", scope: "program", dayName: "push" });
});

test("an exercise moved to the end of a named day's workout keeps the day and the lift's name", () => {
  assert.deepEqual(C.parseExerciseOrder("move squats to the end of the workout on Monday"), {exercise:"squats", where:"last", dow:1, scope:null});
  assert.deepEqual(C.parseExerciseOrder("put squats at the end of Monday's workout"), {exercise:"squats", where:"last", dow:1, scope:null});
  assert.deepEqual(C.parseExerciseOrder("put curls at the start of the session on Friday"), {exercise:"curls", where:"first", dow:5, scope:null});
  assert.deepEqual(C.parseExerciseOrder("move squats to the end of the workout"), {exercise:"squats", where:"last", dow:null, scope:null});
});

test("a calorie or protein target shifted by adding or taking off an amount", () => {
  assert.deepEqual(C.parseNutrition("add 200 calories to my daily target"), { calories: { delta: 200 } });
  assert.deepEqual(C.parseNutrition("cut 250 calories from my target"), { calories: { delta: -250 } });
  assert.deepEqual(C.parseNutrition("take 20 grams off my protein goal"), { protein: { delta: -20 } });
  assert.deepEqual(C.parseNutrition("add 15g of protein to my goal"), { protein: { delta: 15 } });
  assert.equal(C.parseNutrition("add 200 calories"), null);
});

test("structured edits reorder an exercise and pair a superset through the reviewed planners", () => {
  const p = program(), snapshot = JSON.stringify(p);
  const order = C.applyOperations(p, {scope:"program", operations:[{op:"reorder", exercise:"lateral raise", where:"first", day:"Tuesday"}]}, {currentWeek:2}, LIB);
  assert.equal(JSON.stringify(p), snapshot);
  assert.deepEqual(order.rejected, []);
  const upper = order.next.blocks.find(b => b.weeks.includes(3)).days.find(d => d.dow === 2).items.map(i => i.exId);
  assert.deepEqual(upper, ["dumbbell-lateral-raise", "barbell-bench-press", "barbell-bent-over-row"]);
  const pair = C.applyOperations(p, {scope:"program", operations:[{op:"superset", exercise:"bent-over row", other:"lateral raise"}]}, {currentWeek:2}, LIB);
  assert.deepEqual(pair.rejected, []);
  const day = pair.next.blocks.find(b => b.weeks.includes(3)).days.find(d => d.dow === 2).items;
  assert.equal(day.find(i => i.exId === "barbell-bent-over-row").rest, 0, "the first lift goes straight into the second");
  const bad = C.applyOperations(p, {scope:"program", operations:[{op:"reorder", exercise:"lateral raise", where:"sideways"}]}, {currentWeek:2}, LIB);
  assert.equal(bad.next, null); assert.equal(bad.rejected.length, 1);
  assert.equal(C.applyOperations(p, {scope:"program", operations:[{op:"superset", exercise:"bench press"}]}, {currentWeek:2}, LIB).rejected.length, 1);
});

test("a one-off structured reorder keeps the calendar day the app resolved", () => {
  const p = program();
  const clash = C.applyOperations(p, {scope:"tomorrow", operations:[{op:"reorder", exercise:"lateral raise", where:"first", day:"Monday"}]}, {currentWeek:2, dow:2}, LIB);
  assert.equal(clash.next, null); assert.match(clash.rejected[0], /names monday/);
  const same = C.applyOperations(p, {scope:"tomorrow", operations:[{op:"reorder", exercise:"lateral raise", where:"first"}]}, {currentWeek:2, dow:2}, LIB);
  assert.deepEqual(same.rejected, []);
  assert.equal(same.next.blocks.find(b => b.weeks.includes(2)).days.find(d => d.dow === 2).items[0].exId, "dumbbell-lateral-raise");
});

test("structured edits shift every planned weight and make training harder or easier through the reviewed planners", () => {
  const p = program(), snapshot = JSON.stringify(p);
  const up = C.applyOperations(p, {scope:"program", operations:[{op:"bulk_load", delta:5, unit:"lb"}]}, {currentWeek:2}, LIB);
  assert.equal(JSON.stringify(p), snapshot);
  assert.deepEqual(up.rejected, []);
  const squat = up.next.blocks.find(b => b.weeks.includes(3)).days.find(d => d.dow === 1).items[0];
  assert.equal(squat.load, "280 lb");
  const mainOnly = C.applyOperations(p, {scope:"program", operations:[{op:"bulk_load", delta:-10, percent:true, kind:"main"}]}, {currentWeek:2}, LIB);
  const lower = mainOnly.next.blocks.find(b => b.weeks.includes(3)).days.find(d => d.dow === 1).items;
  assert.equal(lower[0].load, "250 lb"); assert.equal(lower[1].load, "350 lb", "an accessory weight stays");
  const harder = C.applyOperations(p, {scope:"program", operations:[{op:"intensity", direction:"harder"}]}, {currentWeek:2}, LIB);
  assert.deepEqual(harder.rejected, []);
  assert.equal(harder.next.blocks.find(b => b.weeks.includes(3)).days.find(d => d.dow === 2).items[0].sets, 5);
  for (const op of [{op:"bulk_load", delta:0}, {op:"bulk_load", delta:30, percent:true}, {op:"intensity", direction:"sideways"}])
    assert.equal(C.applyOperations(p, {scope:"program", operations:[op]}, {currentWeek:2}, LIB).next, null, JSON.stringify(op));
  assert.equal(C.applyOperations(p, {scope:"tomorrow", operations:[{op:"intensity", direction:"easier"}]}, {currentWeek:2, dow:2}, LIB).next, null);
});

test("structured edits move a planned lift to another weekday and add work for a muscle group through the reviewed planners", () => {
  const p = program(), snapshot = JSON.stringify(p);
  const week3 = r => r.next.blocks.find(b => b.weeks.includes(3)).days;
  const moved = C.applyOperations(p, {scope:"phase", operations:[{op:"move_to_day", exercise:"dumbbell lateral raise", to:"friday"}]}, {currentWeek:2}, LIB);
  assert.equal(JSON.stringify(p), snapshot);
  assert.deepEqual(moved.rejected, []);
  const days = week3(moved);
  assert.ok(!days.find(d => d.dow === 2).items.some(i => i.exId === "dumbbell-lateral-raise"));
  const raise = days.find(d => d.dow === 5).items.find(i => i.exId === "dumbbell-lateral-raise");
  assert.equal(raise.sets, 4); assert.equal(raise.reps, "12");
  const more = C.applyOperations(p, {scope:"program", operations:[{op:"emphasis", group:"shoulders"}]}, {currentWeek:2, units:"lb"}, LIB);
  assert.deepEqual(more.rejected, []);
  assert.equal(week3(more).find(d => d.dow === 2).items.find(i => i.exId === "dumbbell-lateral-raise").sets, 5);
  for (const [scope, op] of [["program", {op:"move_to_day", exercise:"lying leg curl", to:"someday"}], ["today", {op:"move_to_day", exercise:"lying leg curl", to:"friday"}],
    ["program", {op:"move_to_day", exercise:"lying leg curl", to:"friday", from:"blursday"}], ["program", {op:"emphasis", group:"elbows"}], ["week", {op:"emphasis", group:"shoulders"}]])
    assert.equal(C.applyOperations(p, {scope, operations:[op]}, {currentWeek:2, dow:1}, LIB).next, null, `${scope} ${JSON.stringify(op)}`);
});

test("nutrition planner sets carb and fat targets within limits and shows before and after", () => {
  const p = C.planNutrition({calories:2200, carbs:200}, {carbs:{value:260}, fat:{value:70}});
  assert.equal(p.next.carbs, 260); assert.equal(p.next.fat, 70); assert.equal(p.next.calories, 2200);
  assert.deepEqual(p.rows.map(r => [r.label, r.before, r.after]), [["Daily carbs", "200 g", "260 g"], ["Daily fat", "not set", "70 g"]]);
  assert.equal(C.planNutrition({carbs:200}, {carbs:{delta:-30}}).next.carbs, 170, "a change by an amount starts from the current target");
  assert.match(C.planNutrition({}, {fat:{delta:5}}).invalid, /don’t have a fat target/);
  assert.match(C.planNutrition({}, {carbs:{value:5}}).invalid, /between 20 and 1000/);
  assert.match(C.planNutrition({}, {fat:{value:900}}).invalid, /between 10 and 400/);
});
