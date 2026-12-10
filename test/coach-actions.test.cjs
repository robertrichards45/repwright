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

test("corrects cardio readings and saves feedback against the right exercise", () => {
  const run = C.planHistoryCorrection(SESSIONS, C.parseHistoryCorrection("yesterday my treadmill run was 3.1 miles not 2.8"), LIB, NOW).proposal;
  assert.equal(run.op, "history_cardio");
  assert.deepEqual(run.changes.distance, {value:3.1, unit:"mi"});
  assert.deepEqual(run.rows[0], {label:"Distance", before:"2.8 mi", after:"3.1 mi"});
  const hr = C.planHistoryCorrection(SESSIONS, C.parseHistoryCorrection("yesterday my treadmill run average heart rate was 152"), LIB, NOW).proposal;
  assert.equal(hr.changes.heartRate, 152);
  assert.match(C.planHistoryCorrection(SESSIONS, C.parseHistoryCorrection("yesterday my treadmill run heart rate was 400"), LIB, NOW).invalid, /30 and 240/);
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
    "Hey, Coach: please begin the scheduled workout.",
    "Begin my guided workout for today, please!",
    "Please start the workout scheduled for today",
    "Okay Coach, start today’s workout now."
  ]) assert.deepEqual(C.parseStartTodayWorkout(text),{guided:true},text);
});

test("questions, unsafe clauses, another date or multiple actions cannot start a workout",()=>{
  for(const text of [
    "", "  ", null, {}, "start", "start workout", "start my workout", "start guided coach",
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
  const unqualified=C.parseCardioSplit(`Split the elliptical into ${parts} this workout only`);
  assert.equal(Object.hasOwn(unqualified,"sourceSeconds"),false);
  assert.deepEqual(unqualified.split.segments.map(x=>x.seconds),[300,600,300]);
  for(const source of [
    "0-minute elliptical","181-minute elliptical","1.5-minute elliptical","-20-minute elliptical",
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
    ["Hey Coach, what rest time and reps are planned for my next working set?","both"],
    ["What's my planned rest after the next set?","rest"],
    ["How much rest is planned after my next lifting set in this workout?","rest"],
    ["How many reps are prescribed for my next set?","reps"],
    ["What is the prescribed rep target for the next working set?","reps"],
  ])assert.deepEqual(C.parseNextSetTargets(text),{metric},text);
  for(const text of [
    "What's next?", "How much rest is left?", "What exercise comes after this one?",
    "How many reps did I log in my next set?", "What reps should I do for my next set?",
    "What rest would you suggest after my next set?", "What are the prescribed reps after my next set?",
    "What was the prescribed rest for my last set?", "What is the prescribed rest for my next set tomorrow?",
    "What is the prescribed rest for my next set, and start it?", "Set the planned rest for my next set to 90 seconds",
    "What are the prescribed reps and rest for my next set? Make it longer.",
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

test("named avoidance handles natural speech and asks scope without guessing",()=>{
  for(const words of ["I don't want to do outdoor walks","I didn’t wanna do outdoor walks","Coach, I don't like doing outdoor walking","get rid of outdoor walks"])
    assert.deepEqual(C.parseNamedAvoidance(words),{name:words.includes("walking")?"outdoor walking":"outdoor walks",scope:null});
  assert.deepEqual(C.parseNamedAvoidance("I don't want to do squats today"),{name:"squats",scope:"current"});
  assert.deepEqual(C.parseNamedAvoidance("I don't want to do squats going forward"),{name:"squats",scope:"program"});
  for(const words of ["Should I stop squats?","I don't want to do squats and deadlifts","I don't want to do squats if my back hurts","drop the last set of rows"])
    assert.equal(C.parseNamedAvoidance(words),null,words);
  assert.equal(C.resolveAvoidanceExercise("outdoor walks",LIB,["brisk-walk-outdoors","treadmill-run"]).id,"brisk-walk-outdoors");
  assert.equal(C.resolveAvoidanceExercise("squats",LIB,["back-squat"]).id,"back-squat");
  assert.equal(C.resolveAvoidanceExercise("squats",LIB,["back-squat","front-squat"]),null);
  assert.equal(C.resolveAvoidanceExercise("outdoor walks",LIB,["back-squat"]),null);
  assert.equal(C.avoidanceScopeReply("all future workouts"),"program");
  assert.equal(C.avoidanceScopeReply("just today"),"current");
  assert.equal(C.avoidanceScopeReply("today and future workouts"),null);
});
test("Coach recommendation requires exact approval and supports next choice",()=>{
  const options=[{id:"el",n:"Elliptical — steady"},{id:"bk",n:"Spin bike — steady"}];
  for(const words of ["I don't know, whatever you think","whatever you think is best","you choose","not sure","pick the best one"])
    assert.equal(C.avoidanceChoice(words,options),"recommend",words);
  assert.equal(C.avoidanceChoice("elliptical",options),"el");
  assert.equal(C.avoidanceApproval("yes"),"confirm");
  assert.equal(C.avoidanceApproval("no"),"next");
  assert.equal(C.avoidanceApproval("cancel"),"cancel");
  assert.equal(C.avoidanceApproval("yes but not that"),null);
});
test("named replacement changes only selected future occurrences, not today or completed templates",()=>{
  const from=LIB.find(x=>x.id==="brisk-walk-outdoors"),to=LIB.find(x=>x.id==="elliptical-steady");
  const item={exId:from.id,ex:from.n,kind:"cardio",sets:1,reps:"20 min",rest:0,load:"",note:"outdoors"};
  const p={id:"p",weeksTotal:3,blocks:[{name:"phase",weeks:[1,2,3],days:[{dow:1,name:"Monday",items:[{...item}]},{dow:3,name:"Wednesday",items:[{...item}]}]}]};
  const original=JSON.stringify(p),r=C.planAvoidanceReplace(p,[{week:1,dow:3},{week:2,dow:1},{week:2,dow:3}],from,to);
  assert.equal(r.count,3);assert.equal(JSON.stringify(p),original);
  const day=(w,d)=>r.next.blocks.find(b=>b.weeks.includes(w)).days.find(x=>x.dow===d).items[0];
  assert.equal(day(1,1).exId,from.id);assert.equal(day(1,3).exId,to.id);assert.equal(day(2,1).reps,"20 min");assert.equal(day(3,3).exId,from.id);
  assert.equal(day(1,3).note,undefined);
  p.blocks[0].days[0].items.push({...item,exId:to.id});
  assert.ok(C.planAvoidanceReplace(p,[{week:2,dow:1}],from,to).invalid);
});

test("combined cardio preferences recognize both clauses and preserve scope",()=>{
  const phrase="I don’t wanna do any outdoor exercises, and also I don’t wanna do 20 minutes straight on a machine";
  assert.deepEqual(C.parseCombinedCardioPreferences(phrase),{avoidOutdoor:true,continuousLimitSeconds:1200,scope:null});
  assert.equal(C.parseCombinedCardioPreferences(phrase+" today only").scope,"current");
  assert.equal(C.parseCombinedCardioPreferences(phrase+" going forward").scope,"program");
  assert.equal(C.parseCombinedCardioPreferences("I don't want to do outdoor walks"),null);
  assert.equal(C.parseCombinedCardioPreferences(phrase+" and remove all squats").invalid,true);
});
test("combined cardio planner preserves total time and unrelated exercises while enforcing both constraints",()=>{
  const ids=["elliptical-steady","spin-bike-steady","incline-treadmill-walk"];
  const candidates=ids.map(id=>LIB.find(x=>x.id===id));
  const outdoor={exId:"brisk-walk-outdoors",kind:"cardio",sets:1,reps:"20 min",rest:0};
  const long={exId:"incline-treadmill-walk",kind:"cardio",sets:1,reps:"20 min",rest:0};
  const lift={exId:"back-squat",kind:"main",sets:3,reps:"5",rest:180};
  const r=C.combinedCardioDay([lift,outdoor],LIB,candidates,1200);
  assert.equal(r.edits.length,1);assert.deepEqual(r.output[0],{index:0});
  assert.equal(r.edits[0].seconds,1200);
  assert.deepEqual(r.edits[0].segments.map(x=>[x.exId,x.reps]),[["elliptical-steady","10 min"],["spin-bike-steady","10 min"]]);
  const second=C.combinedCardioDay([lift,long],LIB,candidates,1200);
  assert.equal(second.edits[0].seconds,1200);
  assert.ok(second.edits[0].segments.every(x=>x.reps==="10 min"));
  assert.ok(C.combinedCardioDay([outdoor],LIB,candidates.slice(0,1),1200).invalid);
  assert.ok(C.combinedCardioDay([outdoor],LIB,candidates,1200,()=>false).invalid);
  assert.ok(C.combinedCardioDay([{...outdoor,rest:30}],LIB,candidates,1200).invalid);
  assert.equal(C.combinedCardioDay([lift],LIB,candidates,1200).edits.length,0);
});

test("cloud workout-change claims cannot be treated as verified saves",()=>{
  for(const s of ["I've changed your workout routine.","I have updated your plan.","Your workout has been updated.","Done!","Changes saved."])
    assert.equal(C.unverifiedWorkoutChangeClaim(s),true,s);
  for(const s of ["I recommend changing your workout.","I can update your plan.","Would you like me to change your workout?","Your workout can be updated."])
    assert.equal(C.unverifiedWorkoutChangeClaim(s),false,s);
});

test("bulk cardio duration requests do not require a named machine",()=>{
  for(const q of ["Break up all 20-minute cardio blocks into shorter segments","All cardio events that are 20 minute long I wanna break up into shorter segments","I don't want to do 20 minutes straight on any cardio machine","Split every twenty minute cardio session into shorter segments"])
    assert.deepEqual(C.parseBulkCardioSplit(q),{avoidOutdoor:false,continuousLimitSeconds:1200,exactDuration:true,scope:null},q);
  assert.equal(C.parseBulkCardioSplit("Anytime I have a 20-minute stretch on a cardio machine, I want to break it up into shorter segments").scope,"program");
  assert.equal(C.parseBulkCardioSplit("Split all 20 minute cardio blocks today only").scope,"current");
  assert.equal(C.parseBulkCardioSplit("Split all 20 minute cardio blocks going forward").scope,"program");
  for(const q of ["Split my 20 minute elliptical into 10 minutes on the bike","Should I split all 20 minute cardio blocks?","Split all 20 minute cardio blocks and delete all squats"])assert.equal(C.parseBulkCardioSplit(q),null,q);
});
test("bulk cardio splits every exact-duration steady block and leaves other times and lifting unchanged",()=>{
  const lib=LIB,candidates=["elliptical-steady","spin-bike-steady","incline-treadmill-walk"].map(id=>lib.find(x=>x.id===id));
  const cardio=(exId,reps,rest=0)=>({exId,kind:"cardio",sets:1,reps,rest});
  const items=[cardio("elliptical-steady","20 min"),{exId:"back-squat",kind:"main",sets:3,reps:"5",rest:180},cardio("spin-bike-steady","20:00"),cardio("incline-treadmill-walk","30 min"),cardio("spin-bike-intervals","20 min",60),cardio("brisk-walk-outdoors","20 min")];
  const before=JSON.stringify(items),r=C.bulkCardioDay(items,lib,candidates,1200);
  assert.equal(r.edits.length,2);assert.equal(JSON.stringify(items),before);
  assert.deepEqual(r.edits.map(e=>e.index),[0,2]);
  for(const e of r.edits){assert.equal(e.seconds,1200);assert.equal(e.segments.length,2);assert.ok(e.segments.every(x=>x.reps==="10 min"));assert.notEqual(e.segments[0].exId,e.segments[1].exId);}
  assert.ok(C.bulkCardioDay(items,lib,candidates,1200,()=>false).invalid);
  assert.ok(C.bulkCardioDay(items,lib,candidates.slice(0,1),1200).invalid);
});

test("mixed routine commands preserve all clauses and scope",()=>{
  const r=C.parseRoutineEditBundle("Replace back squat with leg press and change dumbbell curl to 3 sets of 12 and move dumbbell curl before leg press going forward");
  assert.equal(r.scope,"program");assert.deepEqual(r.operations.map(x=>x.op),["replace","prescribe","reorder"]);
  assert.equal(C.parseRoutineEditBundle("Remove back squat and do something confusing today"),null);
  assert.equal(C.parseRoutineEditBundle("Set dumbbell curl to 12 reps today").scope,"current");
});
test("mixed routine edits are atomic across selected future occurrences",()=>{
  const lib=LIB, item=(id)=>({exId:id,ex:lib.find(x=>x.id===id).n,kind:"acc",sets:3,reps:"8",rest:90,load:""});
  const day={dow:1,name:"Lower",items:[item("back-squat"),item("dumbbell-curl")]};
  const p={id:"p",weeksTotal:3,blocks:[{weeks:[1,2,3],name:"Build",days:[day]}]};
  const q=C.parseRoutineEditBundle("Replace back squat with leg press standard stance and change dumbbell curl to 3 sets of 12 and move dumbbell curl before leg press standard stance going forward");
  const before=JSON.stringify(p),r=C.routineBundlePlan(p,[{week:2,dow:1,day},{week:3,dow:1,day}],q.operations,lib);
  assert.equal(r.invalid,undefined,r.invalid);assert.equal(r.count,2);assert.equal(JSON.stringify(p),before);
  assert.deepEqual(r.next.blocks.find(b=>b.weeks.includes(1)).days[0],day);
  const updated=r.next.blocks.find(b=>b.weeks.includes(2)).days[0].items;
  assert.deepEqual(updated.map(x=>x.exId),["dumbbell-curl","leg-press-standard-stance"]);assert.equal(updated[0].reps,"12");
  assert.ok(C.routineBundlePlan(p,[{week:2,dow:1,day}],q.operations,lib,x=>x.id!=="leg-press-standard-stance").invalid);
  assert.ok(C.routineBundlePlan(p,[{week:2,dow:1,day}],[...q.operations,{op:"remove",exercise:"unknown thing"}],lib).invalid);
});


test("free-form cloud routine operations are validated as one complete scoped request",()=>{
  const source=readFileSync(require.resolve("../public/app.js"),"utf8");
  const start=source.indexOf("function cloudRoutineRequest("),end=source.indexOf("function coachCloudChange(",start);
  assert.ok(start>=0&&end>start);
  const validate=new Function(source.slice(start,end)+"\nreturn cloudRoutineRequest;")();
  const valid={kind:"routine-edit",scope:"program",operations:[
    {op:"replace",from:"Back squat",to:"Leg press standard stance"},
    {op:"prescribe",exercise:"Dumbbell curl",sets:3,reps:"12",rest:90},
    {op:"reorder",exercise:"Dumbbell curl",anchor:"Leg press standard stance",position:"before"}]};
  assert.deepEqual(validate(valid),{scope:"program",operations:valid.operations});
  for(const invalid of [{...valid,scope:"unknown"},{...valid,scope:null},
    {...valid,operations:[...valid.operations,{op:"prescribe",exercise:"Back squat",load:"100 lb"}]},
    {...valid,operations:[{op:"reorder",exercise:"Back squat",anchor:"Dumbbell curl",position:"between"}]},
    {...valid,operations:[{op:"prescribe",exercise:"Back squat"}]},
    {...valid,operations:Array(13).fill(valid.operations[0])}])assert.equal(validate(invalid),null);
  const item=id=>({exId:id,ex:LIB.find(x=>x.id===id).n,kind:"acc",sets:3,reps:"8",rest:90,load:""});
  const day={dow:1,name:"Lower",items:[item("back-squat"),item("dumbbell-curl")]};
  const p={id:"p",weeksTotal:3,blocks:[{weeks:[1,2,3],name:"Build",days:[day]}]};
  const result=C.routineBundlePlan(p,[{week:2,dow:1,day}],validate(valid).operations,LIB);
  assert.equal(result.invalid,undefined,result.invalid);
  assert.deepEqual(result.next.blocks.find(b=>b.weeks.includes(2)).days[0].items.map(x=>x.exId),
    ["dumbbell-curl","leg-press-standard-stance"]);
  assert.deepEqual(result.next.blocks.find(b=>b.weeks.includes(1)).days[0],day);
  assert.ok(C.routineBundlePlan(p,[{week:2,dow:1,day}],validate(valid).operations,LIB,x=>x.id!=="leg-press-standard-stance").invalid);
});
