// Coach requests from the Workout Builder directive (§15) that run on the device: moving a planned day named by
// what it trains ("move leg day to Thursday") and asking for an easier day today ("I barely slept").
const test = require("node:test"), assert = require("node:assert/strict");
const C = require("../public/coach-actions.js"), A = require("../public/session-adjust.js");

test("a planned day named by what it trains is moved to a weekday", () => {
  assert.deepEqual(C.parseDayMove("Move leg day to Thursday."), {fromName:"leg", to:4, swap:false, scope:null});
  assert.equal(C.parseDayMove("move my upper body workout to friday every week").scope, "program");
  assert.equal(C.parseDayMove("push leg day to saturday next week").nextWeek, true);
  assert.deepEqual(C.parseDayMove("move my Tuesday workout to Wednesday"), {from:2, to:3, swap:false, scope:null});
  assert.equal(C.parseDayMove("move squats to thursday"), null);
  assert.equal(C.parseDayMove("should I move leg day to thursday?"), null);
});

test("the named day is found among the planned day names, and several matches are reported", () => {
  const P = {blocks:[{weeks:[1, 2], days:[{dow:1, name:"Upper A"}, {dow:3, name:"Lower A"}, {dow:5, name:"Upper B"}]},
    {weeks:[3], days:[{dow:2, name:"Legs"}]}]};
  assert.deepEqual(C.namedPlanDay(P, "leg", 1), {dow:3, name:"Lower A"});
  assert.deepEqual(C.namedPlanDay(P, "legs", 3), {dow:2, name:"Legs"});
  assert.equal(C.namedPlanDay(P, "upper body", 1).ambiguous.length, 2);
  assert.equal(C.namedPlanDay(P, "push", 1), null);
});

test("an easier day today is told apart from making the program easier", () => {
  assert.deepEqual(C.parseEasierToday("Give me something easier because I barely slept."), {sleep:"poor"});
  assert.deepEqual(C.parseEasierToday("go easy on me today, I'm wiped"), {energy:"low"});
  assert.deepEqual(C.parseEasierToday("take it easy today"), {});
  for (const q of ["make my workouts easier", "make my workouts easier from now on", "I want an easier program", "is it easier to squat or deadlift?", "easier"])
    assert.equal(C.parseEasierToday(q), null, q);
});

test("the check-in counts an explicit ask for an easier day, so with poor sleep it suggests an easier session", () => {
  const said = A.parseCheckIn("Give me something easier because I barely slept.");
  assert.equal(said.askedEasier, true);
  assert.equal(said.sleep, "poor");
  assert.equal(A.parseCheckIn("not any easier please").askedEasier, undefined);
  const w = {exercises:[{uid:"a", name:"Bench", kind:"strength", rest:120, sets:[{w:185, r:8}, {w:185, r:8}, {w:185, r:8}]}]};
  const p = A.proposeReadiness(w, said, {});
  assert.equal(p.level, "ease");
  assert.match(p.reasons[0], /you asked for an easier session/);
  assert.ok(p.changes.some(c => c.type === "load" && c.factor < 1));
  assert.equal(A.proposeReadiness(w, {sleep:"poor"}, {}).level, "steady");
});

test("travel is read with its dates, and past or unrelated travel talk is left alone", () => {
  const T = new Date(2026, 11, 14), days = r => C.travelWindow(r, T).map(d => d.toDateString());
  assert.deepEqual(C.parseTravel("I'm traveling next week."), {when:"next-week"});
  assert.deepEqual(days({when:"next-week"}), ["Mon Dec 21 2026", "Sun Dec 27 2026"]);
  assert.deepEqual(C.parseTravel("I'll be at a hotel for 4 days"), {when:"days", days:4});
  assert.deepEqual(days({when:"days", days:4}), ["Mon Dec 14 2026", "Thu Dec 17 2026"]);
  assert.equal(C.parseTravel("on a work trip this weekend").when, "this-weekend");
  assert.deepEqual(days({when:"this-weekend"}), ["Sat Dec 19 2026", "Sun Dec 20 2026"]);
  assert.deepEqual(C.parseTravel("I'm traveling"), {when:null});
  for (const q of ["I got back from traveling", "do you have travel workouts?", "I love to travel", "we are traveling for 40 days"]) assert.equal(C.parseTravel(q), null, q);
});

test("a gym named like travel is a gym switch, not a trip", () => {
  assert.equal(C.parseTravel("I’m at Travel Gym today"), null);
  assert.equal(C.parseTravel("I'm at the hotel gym this week"), null);
  assert.equal(C.parseTravel("I travel for work next week"), null);
});

test("never doing an exercise again is a permanent preference, told apart from finishing one or quitting training", () => {
  assert.deepEqual(C.parseNeverExercise("I don't want to do lateral raises anymore."), {name:"lateral raises"});
  assert.deepEqual(C.parseNeverExercise("I don't want to do that exercise anymore"), {name:"that"});
  assert.deepEqual(C.parseNeverExercise("no more burpees"), {name:"burpees"});
  assert.deepEqual(C.parseNeverExercise("stop giving me lunges"), {name:"lunges"});
  assert.deepEqual(C.parseNeverExercise("never program box jumps again"), {name:"box jumps"});
  for (const q of ["I'm done with burpees", "I don't want to work out anymore", "do I need lateral raises anymore?", "no more sets"])
    assert.equal(C.parseNeverExercise(q), null, q);
});

test("more work for a muscle group adds a set to its exercises, or trades one from another accessory to keep the length", () => {
  assert.deepEqual(C.parseEmphasis("I want to focus more on my shoulders."), {group:"shoulders", noun:"shoulder", keepLength:false});
  assert.deepEqual(C.parseEmphasis("Add more exercises for my arms without making my workouts longer."), {group:"arms", noun:"arm", keepLength:true});
  for (const q of ["I want more rest", "can you add more cardio", "do more biceps today", "should I focus on shoulders?"]) assert.equal(C.parseEmphasis(q), null, q);
  const lib = [{id:"bench", n:"Bench", m:"chest", p:"hpush"}, {id:"lat", n:"Lateral raise", m:"shoulders", p:"iso"}, {id:"curl", n:"Curl", m:"biceps", p:"iso"}, {id:"fly", n:"Fly", m:"chest", p:"iso"}];
  const P = {id:"p", weeksTotal:4, blocks:[{name:"A", weeks:[1, 2, 3, 4], days:[{dow:1, name:"Upper", items:[{exId:"bench", kind:"main", sets:3, reps:"8"},
    {exId:"lat", kind:"acc", sets:3, reps:"12"}, {exId:"fly", kind:"acc", sets:3, reps:"12"}, {exId:"curl", kind:"acc", sets:3, reps:"12"}]}]}]};
  const sets = (plan, w, id) => plan.next.blocks.find(b => b.weeks.includes(w)).days[0].items.find(i => i.exId === id).sets;
  const more = C.planEmphasis(P, {group:"shoulders", currentWeek:2}, lib);
  assert.equal(sets(more, 2, "lat"), 4); assert.equal(sets(more, 1, "lat"), 3); assert.equal(sets(more, 2, "bench"), 3);
  const same = C.planEmphasis(P, {group:"arms", keepLength:true, currentWeek:2}, lib);
  const total = (plan, w) => plan.next.blocks.find(b => b.weeks.includes(w)).days[0].items.reduce((n, i) => n + i.sets, 0);
  assert.equal(sets(same, 2, "curl"), 4); assert.equal(total(same, 2), 12); assert.equal(sets(same, 2, "bench"), 3);
  assert.match(C.planEmphasis(P, {group:"legs", currentWeek:2}, lib).invalid, /no leg exercises.*lunges/);
});

test("taking out everything that bothers a body part is a movement limit with a plan review", () => {
  assert.deepEqual(C.parseProfileChange("Take out everything that bothers my lower back.", []), {addLimits:["spine"], reviewPlan:true});
  assert.deepEqual(C.parseProfileChange("remove anything that hurts my knees", []), {addLimits:["knee"], reviewPlan:true});
  assert.equal(C.parseProfileChange("take out everything that bothers my mood", []), null);
});

test("equipment for today, indoors only, a new plan and a fat-loss-with-muscle goal are each read on the device", () => {
  assert.deepEqual(C.parseGearToday("I only have dumbbells today."), {gear:["db", "bw"]});
  assert.deepEqual(C.parseGearToday("just bands and a pull-up bar today"), {gear:["bd", "pb", "bw"]});
  for (const q of ["I only have 20 minutes today", "I have dumbbells", "only dumbbells?"]) assert.equal(C.parseGearToday(q), null, q);
  assert.deepEqual(C.parseNoOutdoor("I don't want to work out outside."), {});
  assert.deepEqual(C.parseNoOutdoor("no more outdoor runs"), {});
  assert.equal(C.parseNoOutdoor("I don't want to run outside today"), null);
  assert.deepEqual(C.parseRebuild("Redesign my entire workout program."), {});
  assert.equal(C.parseRebuild("what is a good program?"), null);
  assert.deepEqual(C.parseProfileChange("I want to lose weight but maintain my muscle.", []), {setGoals:["fatloss", "muscle"], offerRebuild:true});
  assert.equal(C.parseProfileChange("I lost weight but kept my muscle", []), null);
  const labels = {goals:{fatloss:"Fat loss", muscle:"Muscle", general:"General health"}, limits:{}};
  assert.deepEqual(C.planProfileChange({goals:["general"]}, {setGoals:["fatloss", "muscle"]}, labels).next, ["fatloss", "muscle", "general"]);
  assert.ok(C.planProfileChange({goals:["fatloss", "muscle"]}, {setGoals:["fatloss", "muscle"], offerRebuild:true}, labels).invalid);
});

test("a workout for today is read with its focus and time; programs and questions are left alone", () => {
  assert.deepEqual(C.parseBuildToday("build me a chest workout for today"), {focus:"muscles", groups:["chest"], minutes:null, area:"chest"});
  assert.deepEqual(C.parseBuildToday("make me a 30 minute leg workout"), {focus:"muscles", groups:["legs"], minutes:30, area:"leg"});
  assert.deepEqual(C.parseBuildToday("build me a biceps and triceps workout"), {focus:"muscles", groups:["biceps", "triceps"], minutes:null, area:"biceps and triceps"});
  assert.deepEqual(C.parseBuildToday("make me an upper body workout for today"), {focus:"upper", groups:[], minutes:null, area:"upper body"});
  assert.deepEqual(C.parseBuildToday("give me a workout for today"), {focus:"auto", groups:[], minutes:null, area:null});
  for (const q of ["plan a workout", "what workout should I do today?", "build me a new program"]) assert.equal(C.parseBuildToday(q), null, q);
});

test("asking for a new plan opens the Builder", () => {
  for (const q of ["build me a new plan", "I want a new workout plan", "make me a new program", "Redesign my entire workout program."]) assert.deepEqual(C.parseRebuild(q), {}, q);
  for (const q of ["what is a good program?", "is my plan good"]) assert.equal(C.parseRebuild(q), null, q);
});
