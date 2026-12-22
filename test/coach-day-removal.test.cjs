// Owner-reported P0 (2026-12-21): Coach removed a cardio day's exercises but the day stayed in the program with its
// warm-up. Coach called it a rest day while Today/Train still showed "Cardio". Root cause: every removal and pruning
// path counted a warm-up as an exercise, so a day left with only a warm-up was kept, and the screens (dayFor /
// plannedDays) showed any day that had items while Coach's reader ignored warm-ups. Fix: one rule
// (RWCoachActions.dayHasWork) for removal engines and for the app's scheduled-day resolver, plus a remove_day tool.
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const C = require("../public/coach-actions.js");

const slug = s => String(s).toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
global.window = globalThis; eval(fs.readFileSync(require.resolve("../public/data.js"), "utf8"));
const LIB = globalThis.RW.EX_RAW.map(([n, m, s, e, p, r]) => ({id:slug(n), n, m, s, e, p, r}));

const WARM = {ex:"Warm-up", sets:1, reps:"10 min", load:"Easy", rest:0, note:"5 min easy spin bike", kind:"warmup"};
const program = () => ({id:"p", name:"Plan", weeksTotal:8, blocks:[{name:"B", weeks:[1, 2, 3, 4, 5, 6, 7, 8], days:[
  {dow:1, name:"Lower A", items:[{...WARM}, {exId:"back-squat", ex:"Back squat", kind:"main", sets:3, reps:"5", rest:180}, {exId:"lying-leg-curl", ex:"Lying leg curl", kind:"acc", sets:3, reps:"10", rest:90}]},
  {dow:3, name:"Upper A", items:[{...WARM}, {exId:"dumbbell-lateral-raise", ex:"Dumbbell lateral raise", kind:"acc", sets:3, reps:"12", rest:60}]},
  {dow:6, name:"Mobility", items:[{...WARM, ex:"Hip and back mobility"}]}]}]});
const block = (p, week) => p.blocks.find(b => b.weeks.includes(week));
const day = (p, week, dow) => block(p, week).days.find(d => d.dow === dow) || null;

// The owner's sequence: Coach adds a cardio day on a free weekday, a warm-up is with it, then Coach removes it.
function withCardioDay() {
  const added = C.planExerciseListChange(program(), {action:"add", exId:"spin-bike-steady", dow:5, scope:"program", currentWeek:1, sets:1, reps:"20 min"}, LIB);
  assert.ok(added.next, "the cardio day is created");
  for (const b of added.next.blocks) { const d = b.days.find(x => x.dow === 5); d.items.unshift({...WARM}); d.items.push({exId:"elliptical-steady", ex:"Elliptical — steady", kind:"cardio", sets:1, reps:"10 min", rest:0}); }
  return added.next;
}

test("dayHasWork: warm-ups, cool-downs and rest rows alone are not a workout", () => {
  assert.equal(C.dayHasWork({items:[{...WARM}]}), false);
  assert.equal(C.dayHasWork({items:[{...WARM}, {kind:"rest"}, {kind:"cooldown"}]}), false);
  assert.equal(C.dayHasWork({items:[]}), false);
  assert.equal(C.dayHasWork(null), false);
  assert.equal(C.dayHasWork({items:[{...WARM}, {kind:"cardio"}]}), true);
  assert.equal(C.dayHasWork({items:[{kind:"acc"}]}), true);
  assert.equal(C.dayHasWork({items:[], phases:[{name:"Intervals"}]}), true, "phase-only days stay workouts");
});

test("owner reproduction: removing every cardio exercise (AI ops) takes the whole day off, warm-up included", () => {
  const p = withCardioDay(), before = JSON.stringify(p);
  // What the AI sends for "remove that cardio day" when it edits exercises: one remove per cardio exercise, every week.
  const r = C.applyOperations(p, {scope:"program", operations:[{op:"remove", exercise:"Spin bike — steady", day:"friday"}, {op:"remove", exercise:"Elliptical — steady", day:"friday"}]}, {currentWeek:1}, LIB);
  assert.deepEqual(r.rejected, []);
  for (const w of [1, 4, 8]) assert.equal(day(r.next, w, 5), null, `week ${w}: no Friday container left`);
  assert.ok(r.rows.some(x => x.after === "removed · rest day"), "the review says it becomes a rest day");
  // Unrelated days, including a warm-up-only mobility day nobody touched, stay exactly as they were.
  for (const dow of [1, 3, 6]) assert.deepEqual(day(r.next, 1, dow), day(program(), 1, dow), `day ${dow} untouched`);
  assert.equal(JSON.stringify(p), before, "input untouched, so Undo restores it exactly");
});

test("one-time removal: only this week loses the workout; week 2+ and history-bearing weeks keep it", () => {
  const p = withCardioDay();
  const r = C.applyOperations(p, {scope:"week", operations:[{op:"remove", exercise:"Spin bike — steady", day:"friday"}, {op:"remove", exercise:"Elliptical — steady", day:"friday"}]}, {currentWeek:2, week:2}, LIB);
  assert.equal(day(r.next, 2, 5), null, "week 2 Friday is a rest day");
  for (const w of [1, 3, 8]) assert.equal(day(r.next, w, 5)?.items.length, 3, `week ${w} keeps Friday`);
});

test("removing one of several cardio exercises keeps the day", () => {
  const r = C.applyOperations(withCardioDay(), {scope:"program", operations:[{op:"remove", exercise:"Elliptical — steady", day:"friday"}]}, {currentWeek:1}, LIB);
  assert.deepEqual(day(r.next, 1, 5).items.map(i => i.kind), ["warmup", "cardio"]);
  assert.ok(!r.rows.some(x => /rest day/.test(x.after)));
});

test("planExerciseListChange remove: the last working exercise makes the day a rest day (it used to leave the warm-up)", () => {
  const p = withCardioDay();
  const first = C.planExerciseListChange(p, {action:"remove", exId:"elliptical-steady", dow:5, scope:"program", currentWeek:1}, LIB);
  const second = C.planExerciseListChange(first.next, {action:"remove", exId:"spin-bike-steady", dow:5, scope:"program", currentWeek:1}, LIB);
  assert.equal(day(second.next, 1, 5), null);
  assert.equal(second.restDays, 1);
  assert.equal(second.rows[0].after, "removed · rest day");
  // Strength days follow the same rule; the only main lift is still protected.
  const upper = C.planExerciseListChange(program(), {action:"remove", exId:"dumbbell-lateral-raise", dow:3, scope:"program", currentWeek:1}, LIB);
  assert.equal(day(upper.next, 1, 3), null, "a strength day with only accessory work left becomes a rest day too");
  const main = C.planExerciseListChange(program(), {action:"remove", exId:"back-squat", dow:1, scope:"program", currentWeek:1}, LIB);
  assert.equal(main.reason, "main");
});

test("moving the only working exercise off a day is refused instead of leaving a warm-up-only workout", () => {
  const r = C.planExerciseMove(program(), {exId:"dumbbell-lateral-raise", from:3, to:1, scope:"program", currentWeek:1}, LIB);
  assert.ok(!r.next || day(r.next, 1, 3)?.items.some(i => i.kind !== "warmup"), "Upper A never ends up as a warm-up alone");
});

test("remove_day tool: resolves the day and the validated engine removes the whole container, warm-up and all", () => {
  const p = withCardioDay(), ctx = {todayDow:5, currentWeek:2};
  for (const value of ["friday", "Friday", "Friday's cardio", "Cardio", "today"])
    assert.deepEqual(C.resolveScheduleOp(p, {op:"remove_day", day:value, scope:"week"}, ctx), {remove:true, request:{dow:5, scope:"week", upcoming:true}}, value);
  assert.equal(C.resolveScheduleOp(p, {op:"remove_day", day:"friday"}, ctx).request.scope, null, "unsaid scope: the app asks");
  assert.match(C.resolveScheduleOp(p, {op:"remove_day", day:"yoga"}, ctx).invalid, /couldn’t find/);
  const once = C.planDayRemove(p, {dow:5, scope:"week", currentWeek:2, week:2});
  assert.equal(day(once.next, 2, 5), null);
  assert.equal(day(once.next, 3, 5).items.length, 3, "recurring weeks keep it");
  const always = C.planDayRemove(p, {dow:5, scope:"program", currentWeek:2, week:2});
  for (const w of [2, 5, 8]) assert.equal(day(always.next, w, 5), null);
  assert.equal(day(always.next, 1, 5).items.length, 3, "a past week is not rewritten");
  assert.deepEqual(C.scheduleOperations({operations:[{op:"remove_day", day:"friday"}]}).length, 1);
});

// The app's schedule resolver, taken from public/app.js itself: Today, Train, the calendar, reminders, Coach's date
// reader and the Watch all ask scheduledDayFor/plannedDays, so a warm-up-only day is a rest day on every screen.
test("app schedule resolver: a warm-up-only remnant is a rest day on every screen; editing code still finds it", () => {
  const src = fs.readFileSync(path.join(__dirname, "../public/app.js"), "utf8");
  const grab = re => { const m = re.exec(src); assert.ok(m, `missing ${re}`); return m[0]; };
  const code = [
    grab(/const dayFor = \(p, wk, dow\) => \{[^\n]*\};/),
    grab(/const dayHasWork = d => RWCoachActions\.dayHasWork\(d\);/),
    grab(/const scheduledDayFor = \(p, wk, dow\) => \{[^\n]*\};/),
    grab(/function plannedDays\(block\) \{\r?\n[^\n]*\r?\n\}/),
  ].join("\n") + "\n;({dayFor, scheduledDayFor, plannedDays});";
  const remnant = program();
  remnant.blocks[0].days.push({dow:5, name:"Cardio", items:[{...WARM}]});
  const ctx = vm.createContext({RWCoachActions:C, blockFor:(p, wk) => p.blocks.find(b => b.weeks.includes(wk))});
  const app = vm.runInContext(code, ctx);
  assert.equal(app.scheduledDayFor(remnant, 1, 5), null, "Friday shows as a rest day");
  assert.equal(app.dayFor(remnant, 1, 5).name, "Cardio", "the plan editor can still find and fix it");
  assert.deepEqual(app.plannedDays(remnant.blocks[0]).map(d => d.name), ["Lower A", "Upper A"], "week lists drop the remnant and the warm-up-only mobility day");
  assert.equal(app.scheduledDayFor(remnant, 1, 1).name, "Lower A");
  // Every schedule display goes through the resolver.
  for (const caller of [/options\.push\(\{day:scheduledDayFor\(p, override\.wk/, /options\.push\(\{day:scheduledDayFor\(p, wk, d\.getDay\(\)\)/, /!scheduledDayFor\(p,wk,d\.getDay\(\)\)&&/,
    /return wk>0&&wk<=p\.weeksTotal&&!!scheduledDayFor\(p,wk,d\.getDay\(\)\);/, /const day=scheduledDayFor\(p,wk,dow\);/, /scheduledDayFor\(p,override\.wk,override\.dow\):scheduledDayFor\(p,wk,date\.getDay\(\)\)/,
    /day:scheduledDayFor\(program,w,d\)/, /blk\.days = blk\.days\.filter\(d => RWCoachActions\.dayHasWork\(d\)\)/, /if \(route\.remove\) return coachDayRemove\(null, route\.request\);/])
    assert.match(src, caller);
});

test("beyondrep_schedule skip_day is a typed whole-day removal: needs a day, takes a scope, never a command sentence", () => {
  const T = require("../public/coach-unified-tools.js");
  assert.equal(T.validateToolCall("beyondrep_schedule", {action:"skip_day"}).ok, false, "never defaults to today");
  const every = T.validateToolCall("beyondrep_schedule", {action:"skip_day", fromDay:"Friday", scope:"program"});
  assert.equal(every.ok, true);
  assert.equal(every.call.scope, "program");
  const src = fs.readFileSync(path.join(__dirname, "../public/app.js"), "utf8");
  assert.match(src, /c\.action === "skip_day" \? \{op:"remove_day", day:c\.fromDay, scope:c\.scope\}/);
  assert.doesNotMatch(src, /skip_day: `skip \$\{c\.fromDay/);
});
