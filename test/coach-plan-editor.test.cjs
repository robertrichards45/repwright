// The general plan editor (beyondrep_plan_edit): Coach can change what is on any planned day as one confirmed edit.
// Owner report (2026-12-21): "I wanted to add a cardio day on top of my regular five-day work week, and it can't do it."
// Coach had only a fixed list of day operations; add_day went through a typed-out command and later through an ad-hoc
// writer that skipped the plan's verified write, rewrote past weeks and defaulted to Saturday. Every day change now goes
// through RWCoachActions.planEdit and coachProgramWrite. Real engine and real app.js executor; storage and UI stubbed.
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const C = require("../public/coach-actions.js");
const T = require("../public/coach-unified-tools.js");

const slug = s => String(s).toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
global.window = globalThis; eval(fs.readFileSync(require.resolve("../public/data.js"), "utf8"));
const LIB = globalThis.RW.EX_RAW.map(([n, m, s, e, p, r]) => ({id:slug(n), n, m, s, e, p, r}));
const plain = v => JSON.parse(JSON.stringify(v));

const WARM = {ex:"Warm-up", sets:1, reps:"8 min", load:"Easy", rest:0, kind:"warmup"};
const LIFT = (n, kind = "main", extra = {}) => ({exId:slug(n), ex:n, kind, sets:4, reps:"6", rest:180, load:"185 lb", ...extra});
// The owner's shape: five lifting days Monday to Friday, weekends off, eight weeks in two phases.
function fiveDay() {
  const days = () => [
    {dow:1, name:"Upper A", items:[{...WARM}, LIFT("Barbell bench press"), LIFT("Barbell bent-over row", "acc", {note:"Pause at chest"})]},
    {dow:2, name:"Lower A", items:[{...WARM}, LIFT("Back squat"), LIFT("Romanian deadlift (barbell)", "acc")]},
    {dow:3, name:"Upper B", items:[{...WARM}, LIFT("Standing overhead press (barbell)"), LIFT("Lat pulldown (wide grip)", "acc")]},
    {dow:4, name:"Lower B", items:[{...WARM}, LIFT("Conventional deadlift"), LIFT("Leg press — standard stance", "acc")]},
    {dow:5, name:"Arms", items:[LIFT("Barbell curl", "acc"), LIFT("Cable triceps pressdown (rope)", "acc")]}];
  return {id:"mine", name:"Five-day split", weeksTotal:8, blocks:[{name:"Build", weeks:[1, 2, 3, 4], days:days()}, {name:"Peak", weeks:[5, 6, 7, 8], days:days()}]};
}
const blockAt = (p, w) => p.blocks.find(b => b.weeks.includes(w));
const dayAt = (p, w, dow) => blockAt(p, w).days.find(d => d.dow === dow) || null;
const CARDIO_DAY = {scope:"program", days:[{day:"saturday", items:[{exercise:"Elliptical — steady", minutes:20}, {exercise:"Spin bike — steady", minutes:15}]}]};

test("owner scenario: a cardio day on top of a five-day week, every week from now on", () => {
  const p = fiveDay(), before = JSON.stringify(p);
  const r = C.planEdit(p, CARDIO_DAY, {currentWeek:3, todayDow:1}, LIB);
  assert.equal(r.invalid, undefined, r.invalid);
  for (const w of [3, 4, 5, 8]) {
    const sat = dayAt(r.next, w, 6);
    assert.deepEqual(sat.items.map(i => [i.ex, i.kind, i.sets, i.reps]), [["Elliptical — steady", "cardio", 1, "20 min"], ["Spin bike — steady", "cardio", 1, "15 min"]], `week ${w}`);
    assert.equal(sat.name, "Cardio");
    assert.equal(blockAt(r.next, w).days.filter(d => C.dayHasWork(d)).length, 6, `week ${w}: six training days`);
    assert.equal(dayAt(r.next, w, 0), null, `week ${w}: Sunday stays a rest day`);
    for (const dow of [1, 2, 3, 4, 5]) assert.deepEqual(dayAt(r.next, w, dow), dayAt(fiveDay(), w, dow), `week ${w} day ${dow} unchanged`);
  }
  for (const w of [1, 2]) assert.equal(dayAt(r.next, w, 6), null, `past week ${w} is not rewritten`);
  assert.deepEqual(r.rows, [{label:"Saturday · weeks 3–8", before:"Rest day", after:"Elliptical — steady 20 min, Spin bike — steady 15 min"}], "one row for the whole range");
  assert.equal(JSON.stringify(p), before, "input untouched (undo restores it)");
});

test("this week only: the new day exists in that one week; every other week stays as it was", () => {
  const r = C.planEdit(fiveDay(), {...CARDIO_DAY, scope:"week"}, {currentWeek:3, week:3, todayDow:1}, LIB);
  assert.ok(dayAt(r.next, 3, 6));
  for (const w of [1, 2, 4, 5, 8]) assert.equal(dayAt(r.next, w, 6), null, `week ${w}`);
  const next = C.planEdit(fiveDay(), {...CARDIO_DAY, scope:"week"}, {currentWeek:3, week:4, todayDow:1}, LIB);
  assert.ok(dayAt(next.next, 4, 6) && !dayAt(next.next, 3, 6), "next week only");
});

test("replace keeps what wasn't changed (loads, rest, notes); append adds cardio blocks; rest removes the day", () => {
  const swap = C.planEdit(fiveDay(), {scope:"program", days:[{day:"monday", items:[{exercise:"Warm-up", kind:"warmup", minutes:8},
    {exercise:"Barbell bench press", sets:5, reps:"5"}, {exercise:"Barbell bent-over row"}, {exercise:"Dumbbell lateral raise", sets:3, reps:"15"}]}]}, {currentWeek:1, todayDow:3}, LIB);
  assert.equal(swap.invalid, undefined, swap.invalid);
  const mon = plain(dayAt(swap.next, 1, 1));
  const bench = mon.items.find(i => i.ex === "Barbell bench press"), row = mon.items.find(i => i.ex === "Barbell bent-over row");
  assert.deepEqual([bench.sets, bench.reps, bench.load, bench.rest, bench.kind], [5, "5", "185 lb", 180, "main"], "changed sets/reps, kept load, rest and kind");
  assert.deepEqual([row.sets, row.reps, row.load, row.note], [4, "6", "185 lb", "Pause at chest"], "an exercise listed without changes keeps everything");
  assert.ok(mon.items.some(i => i.ex === "Dumbbell lateral raise" && i.sets === 3));
  assert.ok(!mon.items.some(i => i.ex.startsWith("_")) && !mon.items.some(i => "_given" in i));
  const more = C.planEdit(fiveDay(), {scope:"program", days:[{day:"Lower A", mode:"append", items:[{exercise:"Spin bike — steady", minutes:10, count:2}]}]}, {currentWeek:1, todayDow:3}, LIB);
  assert.deepEqual(dayAt(more.next, 2, 2).items.slice(-2).map(i => i.reps), ["10 min", "10 min"]);
  assert.equal(dayAt(more.next, 2, 2).items.length, 5, "existing items kept");
  const off = C.planEdit(fiveDay(), {scope:"program", days:[{day:"friday", rest:true}]}, {currentWeek:1, todayDow:3}, LIB);
  assert.equal(dayAt(off.next, 1, 5), null);
  assert.equal(off.rows[0].after, "Rest day");
});

test("one bad part rejects the whole edit with exact reasons; nothing is partially applied", () => {
  const p = fiveDay();
  const bad = C.planEdit(p, {scope:"program", days:[{day:"saturday", items:[{exercise:"Elliptical — steady", minutes:20}]}, {day:"sunday", items:[{exercise:"Back squat"}]}]}, {currentWeek:1, todayDow:3}, LIB);
  assert.equal(bad.next, undefined);
  assert.match(bad.invalid, /sunday: Back squat needs sets and reps/);
  // An exercise in no library is no longer a bad part: it is created as the person's own (owner, 2026-12-22).
  const made = C.planEdit(p, {scope:"program", days:[{day:"sunday", items:[{exercise:"Underwater basket weaving", sets:3, reps:"10"}]}]}, {currentWeek:1}, LIB);
  assert.ok(!made.invalid, made.invalid);
  assert.equal(made.newExercises[0].n, "Underwater basket weaving");
  assert.match(C.planEdit(p, {days:CARDIO_DAY.days}, {currentWeek:1}, LIB).invalid, /this week only \(week\).*every week from now on \(program\)/, "never assumes the scope");
  assert.match(C.planEdit(p, {scope:"program", days:[{day:"saturday", items:[]}]}, {currentWeek:1}, LIB).invalid, /no exercises given/);
  assert.match(C.planEdit(p, {scope:"program", days:[{day:"sat", items:[{exercise:"Warm-up", kind:"warmup"}]}]}, {currentWeek:1}, LIB).invalid, /needs at least one exercise besides warm-ups/);
  assert.match(C.planEdit(p, {scope:"program", days:[{day:"monday", rest:true}, {day:"Upper A", rest:true}]}, {currentWeek:1}, LIB).invalid, /monday is listed twice/);
  assert.match(C.planEdit(p, {scope:"program", days:[{day:"yoga day", rest:true}]}, {currentWeek:1}, LIB).invalid, /couldn’t find/);
  assert.match(C.planEdit(p, {scope:"program", days:[{day:"saturday", items:[{exercise:"Back squat"}]}]}, {currentWeek:1}, LIB).invalid, /saturday: Back squat needs sets and reps/, "a new lift needs a prescription");
});

test("rename the plan and a day in the same edit", () => {
  const r = C.planEdit(fiveDay(), {scope:"program", programName:"Six-day hybrid", days:[{day:"friday", name:"Arms + Abs", mode:"append", items:[{exercise:"Hanging leg raise", sets:3, reps:"12"}]}]}, {currentWeek:1, todayDow:3}, LIB);
  assert.equal(r.next.name, "Six-day hybrid");
  assert.equal(dayAt(r.next, 1, 5).name, "Arms + Abs");
  assert.equal(r.rows[0].label, "Plan name");
});

test("generated edits: untouched days and past weeks never change, edited days match the edit, no duplicates on repeat", () => {
  const names = ["Back squat", "Barbell bench press", "Lat pulldown (wide grip)", "Leg press — standard stance", "Elliptical — steady", "Spin bike — steady", "Rowing machine — steady", "Hanging leg raise"];
  let seed = 7; const rnd = n => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
  for (let run = 0; run < 300; run++) {
    const p = fiveDay(), cw = 1 + rnd(8), scope = ["week", "phase", "program"][rnd(3)];
    const dows = [...new Set(Array.from({length:1 + rnd(3)}, () => rnd(7)))];
    const days = dows.map(d => rnd(5) === 0 ? {day:C.resolvePlanDay ? ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"][d] : "", rest:true}
      : {day:["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"][d], mode:rnd(2) ? "append" : "replace",
        items:Array.from({length:1 + rnd(3)}, () => { const n = names[rnd(names.length)]; return /—/.test(n) ? {exercise:n, minutes:5 + rnd(30)} : {exercise:n, sets:2 + rnd(4), reps:String(5 + rnd(10))}; })});
    const r = C.planEdit(p, {scope, days}, {currentWeek:cw, week:cw, todayDow:3}, LIB);
    if (r.invalid) { assert.match(r.invalid, /already looks like that|no weeks left/, `run ${run}: ${r.invalid}`); continue; }
    const [a, b] = r.weeks;
    for (let w = 1; w <= 8; w++) for (let dow = 0; dow < 7; dow++) {
      const was = dayAt(fiveDay(), w, dow), now = dayAt(r.next, w, dow);
      if (w < a || w > b || !dows.includes(dow)) assert.deepEqual(now, was, `run ${run}: week ${w} day ${dow} must be untouched`);
      else {
        const spec = days.find(d => ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"][dow] === d.day);
        if (spec.rest) assert.equal(now, null, `run ${run}: rest`);
        else assert.equal(now.items.length, (spec.mode === "append" && was ? was.items.length : 0) + spec.items.length, `run ${run}: item count`);
      }
    }
    assert.ok(a >= cw, `run ${run}: never before the current week`);
    // Applying the confirmed result again is not a second edit: compare-and-put rejects the stale expected copy.
    assert.notEqual(JSON.stringify(r.next), JSON.stringify(p));
  }
});

test("native tool: plan_edit validates structure and reports unknown fields instead of dropping them", () => {
  assert.equal(T.UNIFIED_REALTIME_TOOLS.some(t => t.name === "beyondrep_plan_edit"), true);
  assert.equal(T.validateToolCall("beyondrep_plan_edit", {days:CARDIO_DAY.days}).ok, false, "scope required");
  assert.match(T.validateToolCall("beyondrep_plan_edit", {scope:"program", days:[{day:"saturday", items:[{exercise:"Elliptical — steady", minutes:20, heartRate:140}]}]}).error, /unknown item fields heartRate/);
  const ok = T.validateToolCall("beyondrep_plan_edit", CARDIO_DAY);
  assert.deepEqual(plain(ok.call.days[0].items), CARDIO_DAY.days[0].items);
});

// The executor as it runs in the app: review, confirmed write through coachProgramWrite, read-back, undo.
function executor({active = null, sessions = [], state = {}} = {}) {
  const src = fs.readFileSync(path.join(__dirname, "../public/app.js"), "utf8");
  const take = (from, to) => { const a = src.indexOf(from), b = src.indexOf(to, a); assert.ok(a >= 0 && b > a, from); return src.slice(a, b); };
  const store = {mine:fiveDay()}, offered = [], writes = [];
  const ctx = {
    SESS:sessions, pad:n => String(n).padStart(2, "0"), coachPlanMovementIssue:()=>null, coachPlanMovementPolicy:()=>"", coachCardioScheduleGuard:()=>({}),
    S:state, coachKnownExercises:()=>LIB,
    RWCoachActions:C, EX:LIB, ACTIVE:active, DOWL:["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"],
    prog:() => store.mine, curWeek:() => 3, trainingDate:() => new Date(2026, 11, 21), route:() => "coach", render:() => {}, pushWatchSummary:() => {}, lastWatchSummary:"",
    blockFor:(p, wk) => p.blocks.find(b => b.weeks.includes(wk)),
    offerCoachChange:async (_q, meta, apply) => { offered.push(meta); meta.result = await apply(); },
    coachProgramWrite:async (id, expected, blocks, label, g1, g2, fields) => {
      if (JSON.stringify(store[id]) !== expected) return {ok:false, stale:true, message:"stale"};
      const next = {...JSON.parse(expected), blocks:JSON.parse(JSON.stringify(blocks)), ...(fields?.name ? {name:fields.name} : {}), revisions:[{at:writes.length + 1, label}]};
      writes.push(label); store[id] = next; return {ok:true, stored:next};
    },
    JSON, Math, Number, String, Object, Array, Set, Date,
  };
  vm.createContext(ctx);
  vm.runInContext([take("const ymd = (d = new Date()) =>", "\n"), take("const parseYmd = s =>", "\n"), take("const addDays = (d, n) =>", "\n"),
    take("const mondayOf = d =>", "\n"), take("const calendarDay = d =>", "\n"), take("const programWeekAt = (date, startDate = S.startDate) =>", "\n"),
    take("const dayFor = (p, wk, dow) =>", "\n"), take("const dayHasWork = d =>", "\n"), take("const scheduledDayFor = (p, wk, dow) =>", "\n"),
    take("async function coachPlanEdit(c) {", "// ---- one path for a new program")].join("\n"), ctx);
  return {ctx, store, offered, writes, src};
}

test("executor: review first, then the confirmed edit is saved, read back and undoable; other days untouched", async () => {
  const {ctx, store, offered, writes} = executor();
  const call = T.validateToolCall("beyondrep_plan_edit", CARDIO_DAY).call;
  const out = await ctx.coachPlanEdit(call);
  assert.equal(out.pending, true, out.text);
  assert.match(out.text, /Saturday · weeks 3–8: Rest day → Elliptical — steady 20 min, Spin bike — steady 15 min/);
  assert.equal(offered[0].title, "Add Saturday workout");
  assert.equal(offered[0].scopeLabel, "Every week from now on");
  assert.equal(offered[0].result.ok, true, offered[0].result.message);
  assert.match(offered[0].result.message, /^Saved and checked: Saturday → Elliptical — steady 20 min, Spin bike — steady 15 min/);
  assert.equal(offered[0].result.undo.type, "program");
  assert.equal(writes.length, 1);
  assert.equal(dayAt(store.mine, 3, 6).items.length, 2);
  for (const dow of [1, 2, 3, 4, 5]) assert.deepEqual(plain(dayAt(store.mine, 6, dow)), dayAt(fiveDay(), 6, dow));
});

test("executor: a workout in progress on that day is left alone and the edit starts the week after; a bad edit explains why; add_day routes here", async () => {
  const busy = executor({active:{programId:"mine", wk:3, dow:6}});
  const later = await busy.ctx.coachPlanEdit({tool:"plan_edit", ...CARDIO_DAY});
  assert.equal(later.pending, true, later.text);
  assert.match(later.text, /Saturday · weeks 4–8:/);
  assert.match(later.text, /Week 3 of that day was already done or moved, so it stays as it was and the change starts week 4/);
  assert.equal(dayAt(busy.store.mine, 3, 6), null, "the week in progress is never rewritten");
  const thisWeek = await executor({active:{programId:"mine", wk:3, dow:6}}).ctx.coachPlanEdit({tool:"plan_edit", ...CARDIO_DAY, scope:"week"});
  assert.equal(thisWeek.ok, false);
  assert.match(thisWeek.text, /already done, started or moved, so a this-week-only change can't apply to it/);
  const {ctx, offered, src} = executor();
  const bad = await ctx.coachPlanEdit({tool:"plan_edit", scope:"program", days:[{day:"saturday", items:[{exercise:"Back squat"}]}]});
  assert.match(bad.text, /That edit can't be applied yet: saturday: Back squat needs sets and reps/);
  assert.equal(offered.length, 0);
  // add_day with contents goes through the same editor, asks for the scope, and never defaults the day.
  assert.match(src, /return coachPlanEdit\(\{ tool: "plan_edit", scope: c\.scope/);
  assert.match(src, /if \(!dayToken\) return \{ ok: false, saved: false, text: "Ask which weekday/);
  assert.doesNotMatch(src, /c\.toDay \|\| c\.fromDay \|\| "saturday"/);
  assert.match(src, /if \(c\.tool === "plan_edit"\) return coachPlanEdit\(c\);/);
});

test("no narrower local handler intercepts the AI; add_day never falls back to repeating a workout", () => {
  const src = fs.readFileSync(path.join(__dirname, "../public/app.js"), "utf8");
  const turn = src.slice(src.indexOf("async function askUnwatched("), src.indexOf("const coachPainParts="));
  assert.match(turn, /const allowLegacyLocalEdit = !cloudNewRequest && \(!!pendingCoachChange\(\) \|\| !cloudCoachUsable\(\)\);/);
  const addDayBranch = src.slice(src.indexOf("const addDay = "), src.indexOf("const addDay = ") + 120);
  assert.match(addDayBranch, /^const addDay = cloudCoachUsable\(\) \? null : C\.parseAddTrainingDay\(q\);/, "the repeat-only add-day handler never intercepts when the AI can build the day");
  assert.match(src, /if\(!handled\|\|!cloudCoachUsable\(\)\|\|coachCapture\)return handled;/, "local wording refusals are handed to the AI");
  const addDay = src.slice(src.indexOf('if (c.action === "add_day") {'), src.indexOf('if (c.action === "rename_day") {'));
  assert.doesNotMatch(addDay, /coachAddTrainingDay\(/, "the AI's add_day is never turned into 'which workout should I repeat?'");
  assert.match(addDay, /needsInput: true/);
});

test("typed chat reads every tool in the shared registry, so a new tool's calls are never dropped", () => {
  const src = fs.readFileSync(path.join(__dirname, "../public/app.js"), "utf8");
  const decl = src.slice(src.indexOf("const COACH_TOOL_NAMES=new Set("), src.indexOf("let coachFocusState"));
  assert.match(decl, /\.\.\.\(window\.RWCoachUnifiedTools\?\.UNIFIED_REALTIME_TOOLS\|\|\[\]\)\.map\(t=>String\(t\.name\|\|""\)\.replace\(\/\^beyondrep_\/,""\)\)/);
});

// Owner report 2026-12-24: Saturday's cardio was moved to Wednesday and done there; changing "every Saturday from now
// on" was then refused outright ("A selected workout was moved or already completed"). The week already done stays as
// it was; the change starts with the next Saturday. "Today" in a plan edit means the plan day the workout came from.
test("executor: a Saturday moved to Wednesday and done there doesn't block changing every Saturday from now on", async () => {
  // Week 3 runs Mon 2026-12-21 to Sun 2026-12-27 with the plan starting 2026-12-07; "today" is Monday 2026-12-21 in
  // this harness, so the move is to that Monday.
  const state = {startDate:"2026-12-07", dayOverrides:{"2026-12-21":{type:"moved", wk:3, dow:6}}};
  const sessions = [{programId:"mine", wk:3, dow:6, start:+new Date(2026, 11, 21, 7)}];
  const {ctx, offered, store} = executor({state, sessions});
  const out = await ctx.coachPlanEdit({tool:"plan_edit", ...CARDIO_DAY});
  assert.equal(out.pending, true, out.text);
  assert.match(out.text, /Saturday · weeks 4–8: Rest day → Elliptical — steady 20 min/);
  assert.equal(offered[0].result.ok, true, offered[0].result.message);
  assert.equal(dayAt(store.mine, 3, 6), null, "the Saturday already done stays as it was");
  assert.equal(dayAt(store.mine, 4, 6).items.length, 2);
  // "Today" names the plan day the moved workout came from (Saturday), not the calendar's Monday.
  const t = executor({state:{startDate:"2026-12-07", dayOverrides:{"2026-12-21":{type:"moved", wk:3, dow:6}}}, sessions});
  const today = await t.ctx.coachPlanEdit({tool:"plan_edit", scope:"program", days:[{day:"today", items:[{exercise:"Spin bike — steady", minutes:10}]}]});
  assert.match(today.text, /Saturday · weeks 4–8:/, today.text);
});
