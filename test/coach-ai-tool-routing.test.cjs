// Owner-reported production failures (2026-12-20) and the structured AI tool path that replaces them.
// 1. "Add three 10-minute steady ride blocks plus 15 minutes of intervals to tomorrow's cardio session" was rejected with
//    "nothing to add for Spin bike — steady": plan adds required a day name even when the scope named the day, refused
//    a second copy of an exercise, and had no timed cardio blocks.
// 2. "Move Friday's Cardio session to today" was rebuilt by the AI as one add per exercise (and rejected the same way),
//    because the change protocol had no whole-workout schedule tool.
// Payloads below are the shapes the AI actually emits. Synthetic plans only; no storage, network or AI.
const assert = require("node:assert/strict");
const test = require("node:test");
const {readFileSync} = require("node:fs");
const C = require("../public/coach-actions.js");

const slug = s => String(s).toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
global.window = globalThis; eval(readFileSync(require.resolve("../public/data.js"), "utf8"));
const LIB = globalThis.RW.EX_RAW.map(([n, m, s, e, p, r]) => ({id:slug(n), n, m, s, e, p, r}));

const FRIDAY_CARDIO = [
  {exId:"spin-bike-steady", ex:"Spin bike — steady", kind:"cardio", sets:1, reps:"20 min", rest:0, load:"Moderate"},
  {exId:"spin-bike-intervals", ex:"Spin bike — intervals", kind:"cardio", sets:8, reps:"30 s hard", rest:60, load:"Hard (8/10)", note:"30 s hard, 60 s easy pedaling."},
  {exId:"elliptical-steady", ex:"Elliptical — steady", kind:"cardio", sets:1, reps:"15 min", rest:0},
  {exId:"brisk-walk-outdoors", ex:"Brisk walk (outdoors)", kind:"cardio", sets:1, reps:"20 min", rest:0}];
const plan = () => ({id:"p", name:"Owner plan", weeksTotal:8, blocks:[{name:"Build", weeks:[1, 2, 3, 4], days:[
  {dow:1, name:"Lower A", items:[{exId:"back-squat", ex:"Back squat", kind:"main", sets:3, reps:"5", rest:180, load:"275 lb"},
    {exId:"lying-leg-curl", ex:"Lying leg curl", kind:"acc", sets:3, reps:"10", rest:90}]},
  {dow:2, name:"Upper A", items:[{exId:"barbell-bench-press", ex:"Barbell bench press", kind:"main", sets:4, reps:"6", rest:180},
    {exId:"dumbbell-lateral-raise", ex:"Dumbbell lateral raise", kind:"acc", sets:3, reps:"12", rest:60}]},
  {dow:3, name:"Conditioning", items:[{exId:"goblet-squat", ex:"Goblet squat", kind:"acc", sets:3, reps:"10", rest:90},
    {exId:"spin-bike-steady", ex:"Spin bike — steady", kind:"cardio", sets:1, reps:"20 min", rest:0}]},
  {dow:5, name:"Cardio", items:FRIDAY_CARDIO.map(x => ({...x}))}]},
  {name:"Peak", weeks:[5, 6, 7, 8], days:[{dow:3, name:"Conditioning", items:[{exId:"spin-bike-steady", ex:"Spin bike — steady", kind:"cardio", sets:1, reps:"25 min", rest:0}]}]}]});
// Tomorrow is Wednesday (dow 3) in week 1.
const TOMORROW = {currentWeek:1, week:1, dow:3, units:"lb"};
const dayOf = (p, week, dow) => p.blocks.find(b => b.weeks.includes(week)).days.find(d => d.dow === dow);
const shape = items => items.map(i => `${i.ex} ${i.sets}×${i.reps}`);

test("incident 1: the owner's three steady rides plus intervals become three separate blocks and one interval block", () => {
  const payloads = {
    // What the AI sent: no day (the scope names it) and the three rides as "sets".
    production:[{op:"add", exercise:"Spin bike — steady", sets:3, reps:"10 min"}, {op:"add", exercise:"Spin bike — intervals", sets:1, reps:"15 min"}],
    oneAddPerRide:[1, 2, 3].map(() => ({op:"add", exercise:"Spin bike — steady", sets:1, reps:"10 minutes", kind:"cardio"}))
      .concat([{op:"add", exercise:"Spin bike — intervals", minutes:15, kind:"cardio"}]),
    namedDay:[1, 2, 3].map(() => ({op:"add", day:"Conditioning", exercise:"Spin bike — steady", sets:1, reps:"10 min"}))
      .concat([{op:"add", day:"Conditioning", exercise:"Spin bike — intervals", minutes:15}]),
    documented:[{op:"add", exercise:"Spin bike — steady", minutes:10, count:3}, {op:"add", exercise:"Spin bike — intervals", minutes:15}],
  };
  for (const [name, operations] of Object.entries(payloads)) {
    const p = plan(), before = JSON.stringify(p);
    const r = C.applyOperations(p, {scope:"tomorrow", operations}, TOMORROW, LIB);
    assert.deepEqual(r.rejected, [], name);
    const day = dayOf(r.next, 1, 3);
    // Existing items stay first and unchanged; three distinct 10-minute rides; 15 minutes of the plan's own interval pattern.
    assert.deepEqual(shape(day.items), ["Goblet squat 3×10", "Spin bike — steady 1×20 min", "Spin bike — steady 1×10 min",
      "Spin bike — steady 1×10 min", "Spin bike — steady 1×10 min", "Spin bike — intervals 10×30 s hard"], name);
    const intervals = day.items.at(-1);
    assert.equal(intervals.rest, 60, name);
    assert.equal(intervals.sets * (30 + intervals.rest), 900, `${name}: 15 minutes of work and recovery`);
    assert.match(intervals.note, /^15 min of intervals/, name);
    const added = day.items.slice(2, 5);
    assert.equal(new Set(added).size, 3, `${name}: separate objects`);
    // Nothing else moves: other days, the later phase and the original plan object.
    assert.deepEqual(dayOf(r.next, 1, 5), dayOf(plan(), 1, 5), name);
    assert.deepEqual(r.next.blocks.find(b => b.weeks.includes(5)), plan().blocks[1], name);
    assert.equal(JSON.stringify(p), before, `${name}: input untouched`);
    // The review shows every block the athlete will get.
    assert.equal(r.rows.filter(x => /^add Spin bike — steady 10 min/.test(x.after)).length, 3, name);
    assert.equal(r.rows.filter(x => /^add Spin bike — intervals 15 min/.test(x.after)).length, 1, name);
  }
});

test("incident 1 follow-ups: change only one ride, the last ride, remove one, put intervals between rides", () => {
  const base = C.applyOperations(plan(), {scope:"tomorrow", operations:[{op:"add", exercise:"Spin bike — steady", minutes:10, count:3}]}, TOMORROW, LIB).next;
  // Wednesday now has: goblet squat, steady 20, steady 10, steady 10, steady 10.
  const last = C.applyOperations(base, {scope:"tomorrow", operations:[{op:"prescribe", exercise:"Spin bike — steady", occurrence:-1, minutes:20}]}, TOMORROW, LIB);
  assert.deepEqual(shape(dayOf(last.next, 1, 3).items).slice(1), ["Spin bike — steady 1×20 min", "Spin bike — steady 1×10 min", "Spin bike — steady 1×10 min", "Spin bike — steady 1×20 min"]);
  const second = C.applyOperations(base, {scope:"tomorrow", operations:[{op:"prescribe", exercise:"Spin bike — steady", occurrence:2, reps:"15 minutes"}]}, TOMORROW, LIB);
  assert.deepEqual(shape(dayOf(second.next, 1, 3).items).slice(1), ["Spin bike — steady 1×20 min", "Spin bike — steady 1×15 min", "Spin bike — steady 1×10 min", "Spin bike — steady 1×10 min"]);
  const third = C.applyOperations(base, {scope:"tomorrow", operations:[{op:"remove", exercise:"Spin bike — steady", occurrence:3}]}, TOMORROW, LIB);
  assert.deepEqual(shape(dayOf(third.next, 1, 3).items).slice(1), ["Spin bike — steady 1×20 min", "Spin bike — steady 1×10 min", "Spin bike — steady 1×10 min"]);
  const between = C.applyOperations(base, {scope:"tomorrow", operations:[{op:"add", exercise:"Spin bike — intervals", minutes:15, after:"Spin bike — steady", anchorOccurrence:2}]}, TOMORROW, LIB);
  assert.deepEqual(shape(dayOf(between.next, 1, 3).items).slice(1, 4), ["Spin bike — steady 1×20 min", "Spin bike — steady 1×10 min", "Spin bike — intervals 10×30 s hard"]);
  // "Add another ten minutes of cycling": one more block of a cardio exercise that's already there.
  const another = C.applyOperations(base, {scope:"tomorrow", operations:[{op:"add", exercise:"Spin bike — steady", minutes:10}]}, TOMORROW, LIB);
  assert.equal(dayOf(another.next, 1, 3).items.filter(i => i.exId === "spin-bike-steady").length, 5);
  // A copy that isn't there is reported plainly.
  const missing = C.applyOperations(base, {scope:"tomorrow", operations:[{op:"remove", exercise:"Spin bike — steady", occurrence:9}]}, TOMORROW, LIB);
  assert.equal(missing.next, null);
  assert.match(missing.rejected[0], /Spin bike — steady \(number 9\) isn’t in Wednesday’s workout/);
  // "Make that change permanent": the same add for the whole program reaches every Conditioning day.
  const forever = C.applyOperations(plan(), {scope:"program", operations:[{op:"add", day:"Conditioning", exercise:"Spin bike — steady", minutes:10, count:3}]}, {currentWeek:1}, LIB);
  assert.equal(dayOf(forever.next, 5, 3).items.filter(i => i.reps === "10 min").length, 3);
});

test("repeat rules: cardio and warm-ups repeat; one add of a lift already there is explained, two adds repeat it", () => {
  const once = C.applyOperations(plan(), {scope:"program", operations:[{op:"add", day:"Lower A", exercise:"Back squat", sets:3, reps:"5"}]}, {currentWeek:1}, LIB);
  assert.equal(once.next, null);
  assert.match(once.rejected[0], /Back squat is already in Lower A\. To do more of it, change its sets instead/);
  const twice = C.applyOperations(plan(), {scope:"program", operations:[{op:"add", day:"Upper A", exercise:"Push-up", sets:2, reps:"15"},
    {op:"add", day:"Upper A", exercise:"Push-up", sets:2, reps:"12"}]}, {currentWeek:1}, LIB);
  assert.deepEqual(twice.rejected, []);
  assert.equal(dayOf(twice.next, 1, 2).items.filter(i => /push-up/i.test(i.ex)).length, 2);
  const warm = C.applyOperations(plan(), {scope:"tomorrow", operations:[{op:"add", exercise:"Spin bike — steady", minutes:5, before:"Goblet squat"}]}, TOMORROW, LIB);
  assert.deepEqual(shape(dayOf(warm.next, 1, 3).items).slice(0, 2), ["Spin bike — steady 1×5 min", "Goblet squat 3×10"]);
});

test("plan adds without a day say which day is needed instead of 'nothing to add'", () => {
  const r = C.applyOperations(plan(), {scope:"program", operations:[{op:"add", exercise:"Spin bike — steady", minutes:10}]}, {currentWeek:1}, LIB);
  assert.equal(r.next, null);
  assert.match(r.rejected[0], /which day should get Spin bike — steady\? Name the day/);
  assert.ok(!r.rejected.some(x => /nothing to add/.test(x)));
  const cardioNoTime = C.applyOperations(plan(), {scope:"tomorrow", operations:[{op:"add", exercise:"Spin bike — steady"}]}, TOMORROW, LIB);
  assert.match(cardioNoTime.rejected[0], /Spin bike — steady needs a time, like 10 minutes/);
});

test("incident 2: the AI rebuilding Friday's cardio one exercise at a time is caught, never saved as a duplicate", () => {
  // The production payload: one add per Friday exercise, for today (Sunday) with no workout open.
  const operations = FRIDAY_CARDIO.map(x => ({op:"add", exercise:x.ex, sets:x.sets, reps:x.reps}));
  const r = C.applyOperations(plan(), {scope:"tomorrow", operations}, {currentWeek:1, week:1, dow:0}, LIB);
  assert.equal(r.next, null);
  assert.deepEqual(r.rebuiltDay, {dow:5, name:"Cardio"});
  assert.match(r.rejected[0], /rebuild your Cardio workout \(friday\) one exercise at a time.*move_day/);
});

test("incident 2: move_day resolves Friday's cardio and today, and the schedule engine moves the whole workout once", () => {
  const p = plan(), ctx = {todayDow:0, currentWeek:1};
  for (const from of ["friday", "Friday", "fri", "Friday's cardio", "Cardio", "cardio", "friday's workout"]) {
    const r = C.resolveScheduleOp(p, {op:"move_day", from, to:"today", mode:"move", scope:"week"}, ctx);
    assert.deepEqual(r.request, {from:5, to:0, swap:false, copy:false, replace:false, scope:"week"}, from);
  }
  // Scope left out: the app asks this week or every week.
  assert.equal(C.resolveScheduleOp(p, {op:"move_day", from:"friday", to:"today"}, ctx).request.scope, null);
  // Other natural requests map onto the same tool.
  const req = op => C.resolveScheduleOp(p, {op:"move_day", ...op}, ctx).request;
  assert.deepEqual(req({from:"tomorrow", to:"today", scope:"week"}), {from:1, to:0, swap:false, copy:false, replace:false, scope:"week"});
  assert.deepEqual(req({from:"today", to:"tuesday", scope:"week"}), {from:0, to:2, swap:false, copy:false, replace:false, scope:"week"});
  assert.deepEqual(req({from:"today", to:"friday", mode:"swap", scope:"week"}), {from:0, to:5, swap:true, copy:false, replace:false, scope:"week"});
  assert.deepEqual(req({from:"leg day", to:"tuesday", scope:"program"}), {from:1, to:2, swap:false, copy:false, replace:false, scope:"program"});
  assert.deepEqual(req({from:"friday", to:"sunday", mode:"copy", scope:"week"}), {from:5, to:0, swap:false, copy:true, replace:false, scope:"week"});
  assert.deepEqual(C.resolveScheduleOp(p, {op:"swap_days", from:"monday", to:"friday", scope:"week"}, ctx).request.swap, true);
  // Same day, unknown day and two days in one value are explained.
  assert.match(C.resolveScheduleOp(p, {op:"move_day", from:"leg day", to:"monday"}, ctx).invalid, /already on Monday/);
  assert.match(C.resolveScheduleOp(p, {op:"move_day", from:"yoga", to:"today"}, ctx).invalid, /couldn’t find “yoga”/);
  assert.match(C.resolveScheduleOp(p, {op:"move_day", from:"friday or saturday", to:"today"}, ctx).invalid, /more than one day/);
  // Ambiguous kinds ask which one.
  const two = plan(); two.blocks[0].days.push({dow:6, name:"Lower B", items:[{exId:"back-squat", ex:"Back squat", kind:"main", sets:3, reps:"3", rest:180}]});
  assert.equal(C.resolveScheduleOp(two, {op:"move_day", from:"leg day", to:"today"}, ctx).ambiguous.length, 2);

  // The existing schedule engine does the move: every exercise, time, interval and order intact, other weeks unchanged.
  const moved = C.planDayMove(p, {...req({from:"friday", to:"today", scope:"week"}), currentWeek:1, week:1});
  assert.ok(moved.next);
  const wk1 = moved.next.blocks.find(b => b.weeks.length === 1 && b.weeks[0] === 1);
  assert.equal(wk1.days.find(d => d.dow === 5), undefined, "Friday is empty this week");
  assert.deepEqual(wk1.days.find(d => d.dow === 0).items, FRIDAY_CARDIO, "the whole session, unchanged, on Sunday");
  assert.equal(wk1.days.filter(d => d.name === "Cardio").length, 1, "never duplicated");
  for (const w of [2, 3, 4]) assert.deepEqual(dayOf(moved.next, w, 5).items, FRIDAY_CARDIO, `week ${w} keeps Friday`);
  // Copy keeps Friday; an occupied day is refused by the engine (the app offers a swap).
  const copied = C.planDayMove(p, {from:5, to:0, copy:true, scope:"week", currentWeek:1, week:1});
  const cw = copied.next.blocks.find(b => b.weeks.length === 1 && b.weeks[0] === 1);
  assert.deepEqual([cw.days.find(d => d.dow === 5).items, cw.days.find(d => d.dow === 0).items], [FRIDAY_CARDIO, FRIDAY_CARDIO]);
  assert.equal(C.planDayMove(p, {from:5, to:1, scope:"week", currentWeek:1, week:1}).reason, "occupied");
});

test("schedule tools are never mixed into exercise edits", () => {
  const r = C.applyOperations(plan(), {scope:"program", operations:[{op:"move_day", from:"friday", to:"today"}]}, {currentWeek:1}, LIB);
  assert.equal(r.next, null);
  assert.match(r.rejected[0], /whole-workout move goes through the schedule/);
  assert.deepEqual(C.scheduleOperations({operations:[{op:"add"}, {op:"move_day"}, {op:"copy_day"}]}).map(x => x.op), ["move_day", "copy_day"]);
});

test('active exact interval prescriptions retain requested round counts and reject conflicting quantities',()=>{
  const x=LIB.find(x=>x.id==='spin-bike-intervals'), p=plan(), exact=o=>C.addPrescription({kind:'cardio',exactCardio:true,...o},x,p);
  const made=exact({sets:8,reps:'25 s hard',rest:35,count:1});
  assert.equal(made.items.length,1);assert.deepEqual(made.items.map(({sets,reps,rest})=>[sets,reps,rest]),[[8,'25 s hard',35]]);
  assert.ok(exact({sets:8,reps:'25 s hard',rest:35,count:7}).invalid);
  assert.ok(exact({sets:8,reps:'25 s hard',rest:35,minutes:12}).invalid);
  assert.ok(exact({sets:31,reps:'25 s hard',rest:35}).invalid);
  assert.ok(exact({sets:8,reps:'25 s hard',rest:0}).invalid);
  assert.ok(exact({sets:3,minutes:15}).invalid);
  assert.equal(exact({minutes:15}).items[0].sets,10);
  assert.ok(exact({minutes:14}).invalid,'do not silently round the duration');
});
