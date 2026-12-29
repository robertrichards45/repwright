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
function executor({active = null, sessions = [], state = {}, dates = true} = {}) {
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
  // The makeup fixture (#1262) adds these date helpers itself.
  vm.runInContext([...(dates ? [take("const ymd = (d = new Date()) =>", "\n"), take("const parseYmd = s =>", "\n"), take("const addDays = (d, n) =>", "\n"),
    take("const mondayOf = d =>", "\n"), take("const calendarDay = d =>", "\n"), take("const programWeekAt = (date, startDate = S.startDate) =>", "\n")] : []),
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

function makeupFixture() {
  const fixture=executor({dates:false}), {ctx,src,offered}=fixture;
  const part=(a,b)=>src.slice(src.indexOf(a),src.indexOf(b,src.indexOf(a)));
  Object.assign(ctx,{S:{startDate:"2026-12-07"},trainingDate:()=>new Date(2026,11,26),
    window:{RWCoachUnifiedTools:T},trainingDay:d=>d.toISOString().slice(0,10),
    // The release's trainer's check sits between the makeup planner and coachPlanEdit; without the builder
    // quality module it reports nothing, but it reads the athlete's profile.
    trainingProfile:()=>({goals:["general"],equipment:[]}),
    offerCoachChange:async(_,meta,apply)=>offered.push({...meta,apply})});
  vm.runInContext([part("const pad = n =>","const trainingDate="),part("const parseYmd =","const DOW ="),
    part("const calendarDay =","const isLift ="),part("function coachMakeupPlan(","async function coachPlanEdit("),
    part("async function coachExecuteUnifiedTool(","const COACH_READS")].join("\n"),ctx);
  const save=ctx.coachProgramWrite;
  ctx.coachProgramWrite=(...args)=>args[4].matchesOccurrence(ctx.prog(),ctx.S,ctx.SESS,ctx.ACTIVE)
    ? save(...args) : {ok:false,stale:true};
  fixture.ask=opts=>ctx.coachExecuteUnifiedTool("beyondrep_schedule",{action:"missed",fromDay:"Thursday",toDay:"next_free",...opts});
  return fixture;
}
const press="Leg press — standard stance";
const loggedThursday=()=>({programId:"mine",wk:3,dow:4,exercises:[
  {exId:slug("Conventional deadlift"),sets:[{done:true}]},{exId:slug(press),skipped:true,sets:[]}]});

test("make up the lift left out on Thursday on the first free day, with review, readback and no change to logged work",async()=>{
  const {ctx,store,offered,ask,writes}=makeupFixture();
  ctx.SESS.push(loggedThursday());
  const original=plain(store.mine);
  const out=await ask({exercise:press});
  assert.equal(out.pending,true,out.text);
  assert.match(out.text,/Saturday 2026-12-26/);
  assert.equal(writes.length,0);
  assert.deepEqual(store.mine,original);
  assert.match(offered[0].reason,/Thursday 2026-12-24/);
  const saved=await offered[0].apply();
  assert.equal(saved.ok,true,saved.message);
  assert.equal(saved.undo.type,"program");
  assert.deepEqual(dayAt(store.mine,3,6).items,[dayAt(original,3,4).items[2]]);
  assert.deepEqual(ctx.SESS,[loggedThursday()]);
  for (let w=1;w<=8;w++) for(let d=0;d<7;d++) if(w!==3 || d!==6)
    assert.deepEqual(dayAt(store.mine,w,d),dayAt(original,w,d));
  assert.equal((await ask({exercise:press,toDay:"Sunday"})).ok,false);
  assert.equal(writes.length,1);
});

test("whole unlogged workout crosses calendar week to an explicitly free Thursday, once",async()=>{
  const {store,offered,ask}=makeupFixture();
  blockAt(store.mine,4).days=blockAt(store.mine,4).days.filter(d=>d.dow!==4);
  const out=await ask({fromDay:"Friday",toDay:"Thursday",scope:"week"});
  assert.equal(out.pending,true,out.text);
  assert.match(out.text,/Thursday 2026-12-31/);
  assert.equal((await offered[0].apply()).ok,true);
  assert.deepEqual(dayAt(store.mine,4,4).items,dayAt(fiveDay(),3,5).items);
  assert.equal(dayAt(store.mine,3,4),null);
  assert.equal((await ask({fromDay:"Friday",toDay:"Sunday"})).ok,false);
});

test("makeups reject invalid scope, past or occupied dates, unavailable equipment, completed work and pain",async()=>{
  for(const args of [{scope:"program"},{exercise:"Unknown lift"},{exercise:" "},{exercise:"<>"},{exerciseName:"Unknown"},{exercise:press,action:"move_day"},
    {exercise:press,choice:"skip"},{toDay:"Monday"},{toDay:"2026-12-25"},{toDay:"Thursdayish"}]){
    const {ask,offered}=makeupFixture();
    assert.equal((await ask(args)).ok,false,JSON.stringify(args));assert.equal(offered.length,0);
  }
  const {ctx,ask,offered}=makeupFixture();
  const log=loggedThursday();ctx.SESS.push(log);
  assert.equal((await ask({})).ok,false);
  assert.equal((await ask({exercise:"Conventional deadlift"})).ok,false);
  log.exercises[1].skipped="pain";
  assert.equal((await ask({exercise:press})).ok,false);
  ctx.SESS=[];ctx.coachPlanMovementIssue=()=>"Equipment unavailable";
  assert.equal((await ask({exercise:press})).ok,false);
  assert.equal(offered.length,0);
});

test("stale makeup approval cannot bypass changes to the log, active workout or calendar",async()=>{
  for(const change of [ctx=>ctx.SESS.push(loggedThursday()),ctx=>ctx.ACTIVE={programId:"mine",wk:3,dow:6},
    ctx=>ctx.S.dayOverrides={"2026-12-26":{type:"rest"}},ctx=>ctx.SESS.push({start:Date.UTC(2026,11,26,12)})]){
    const {ctx,ask,offered,writes}=makeupFixture();
    assert.equal((await ask({exercise:press})).pending,true);
    change(ctx);
    assert.equal((await offered[0].apply()).stale,true);
    assert.equal(writes.length,0);
  }
});

test("Saturday to Thursday uses the next dated move review and refuses an occupied Thursday",async()=>{
  const {ctx,src,store}=makeupFixture();
  const reviews=[];
  const block=blockAt(store.mine,3);
  block.days.push({...plain(dayAt(store.mine,3,5)),dow:6});
  const before=plain(store.mine);
  Object.assign(ctx,{coachRunScheduleRoute:()=>assert.fail("should not move inside the old week"),
    openMoveToday:date=>reviews.push(date)});
  vm.runInContext(src.slice(src.indexOf("function nextPlanned("),src.indexOf("let scheduleWrite="))+
    src.slice(src.indexOf("function eligibleMoveDates("),src.indexOf("async function changeToday(")),ctx);
  const ask=()=>ctx.coachExecuteUnifiedTool("schedule",{action:"move_day",fromDay:"today",toDay:"Thursday"});
  assert.equal((await ask()).ok,false);
  assert.deepEqual(reviews,[]);
  assert.deepEqual(store.mine,before);
  block.days=block.days.filter(d=>d.dow!==4);
  const out=await ask();
  assert.equal(out.needsInput,true,out.text);
  assert.equal(out.saved,false);
  assert.deepEqual(reviews,["2026-12-31"]);
});

test("Coach can identify a single unlogged movement from Thursday but cannot guess between two",async()=>{
  const {ctx,ask,offered,store}=makeupFixture();
  const log=loggedThursday();
  ctx.SESS=[log];
  blockAt(store.mine,3).days.push({dow:6,name:"Rest",items:[]});
  log.exercises.pop(); // finishing a workout omits untouched items from history
  const done=log.exercises.pop();
  assert.equal((await ask({exercise:"only_missed"})).ok,false);
  assert.equal(offered.length,0);
  log.exercises.push(done);
  const review=await ask({exercise:"only_missed"});
  assert.equal(review.pending,true,review.text);
  assert.match(review.text,/Leg press/);
  assert.doesNotMatch(review.text,/deadlift/);
  assert.equal((await offered[0].apply()).ok,true);
  assert.deepEqual(dayAt(store.mine,3,6).items,[dayAt(fiveDay(),3,4).items[2]]);
});

test("a short movement name can target a unique variant, and a blocked Saturday moves the proposal to Sunday",async()=>{
  const {ctx,ask,offered}=makeupFixture();
  ctx.S.dayOverrides={"2026-12-26":{type:"rest"}};
  ctx.SESS=[loggedThursday()];
  const review=await ask({exercise:"Leg press"});
  assert.equal(review.pending,true,review.text);
  assert.match(review.text,/Sunday 2026-12-27/);
  assert.equal(offered.length,1);
});

test("oversized Coach history drops old turns together, keeping the instruction and tool reply intact",()=>{
  const app=fs.readFileSync(require.resolve("../public/app.js"),"utf8");
  const ctx=vm.createContext({});
  vm.runInContext(app.slice(app.indexOf("function coachRequestWindow("),app.indexOf("async function aiCall(")),ctx);
  const messages=Array.from({length:20},(_,i)=>({role:i%2?"assistant":"user",content:"🏋".repeat(600)}));
  const latest=[{role:"user",content:"Put the one I didn't finish on a lighter day."},
    {role:"assistant",content:"Checking the schedule."},{role:"user",content:"APP DATA: Saturday open"}];
  const request={task:"coach",system:"guard".repeat(5000),messages:[...messages,...latest],unifiedTools:true};
  const trimmed=ctx.coachRequestWindow(request);
  assert.ok(trimmed.messages.length<request.messages.length);
  assert.equal(trimmed.messages[0].role,"user");
  assert.equal(trimmed.system,request.system);
  assert.deepEqual(trimmed.messages.slice(-3),latest);
  assert.ok(JSON.stringify(trimmed).replace(/[^\x00-\x7f]/g,"xxxxxx").length<90300); // Coach's instructions alone may be 36,000; the talk needs room beside them
  assert.equal(request.messages.length,23);
  assert.equal(ctx.coachRequestWindow(trimmed),trimmed);
  const other={...request,task:"plan"};
  assert.equal(ctx.coachRequestWindow(other),other);
});

test("builder refuses 16 weeks under a 24-week label, duplicate weeks and changed selection",()=>{
  const src=fs.readFileSync(require.resolve("../public/premium.js"),"utf8");
  const ctx=vm.createContext({});
  vm.runInContext(src.slice(src.indexOf("    function assertBuilderLength("),src.indexOf("    function auditGeneratedPlan(")),ctx);
  const make=n=>({weeksTotal:n,blocks:[{weeks:Array.from({length:n},(_,i)=>i+1)}]});
  for(const weeks of [16,24])ctx.assertBuilderLength(make(weeks),String(weeks));
  const partial=make(16);
  partial.weeksTotal=24;
  assert.throws(()=>ctx.assertBuilderLength(partial,24),/preview/);
  assert.throws(()=>ctx.assertBuilderLength(make(16),24),/preview/);
  const duplicate=make(24);duplicate.blocks[0].weeks[23]=23;
  assert.throws(()=>ctx.assertBuilderLength(duplicate,24),/preview/);
});

test("review, queue and safety context precede variable workout data and dialogue starts on a user turn",()=>{
  const app=fs.readFileSync(require.resolve("../public/app.js"),"utf8");
  const system=app.slice(app.indexOf("function coachSystem("),app.indexOf("function aiLimitsText("));
  // The release builds the prompt from named parts and joins them in a fixed order, so check that order: conversation
  // state (pending reviews, queue, missed-work rule) is sent before the workout day and the rest of the athlete's data.
  assert.ok(system.includes("coachConversationState()"));
  const order=system.match(/const sections = \[([^\]]*)\]/);
  assert.ok(order, "coachSystem joins its data sections in a fixed order");
  const parts=order[1].split(",").map(x=>x.trim());
  assert.ok(parts.indexOf("state")>=0 && parts.indexOf("state")<parts.indexOf("about") && parts.indexOf("about")<parts.indexOf("logged"), parts.join(","));
  assert.match(system, /const state = `Conversation state[^`]*coachConversationState\(\)[^`]*For missed work, use beyondrep_schedule/);
  const ctx=vm.createContext({});
  vm.runInContext(app.slice(app.indexOf("function coachRequestWindow("),app.indexOf("async function aiCall(")),ctx);
  const messages=Array.from({length:25},(_,i)=>({role:i%2?"assistant":"user",content:String(i)}));
  const result=ctx.coachRequestWindow({task:"coach",messages});
  assert.deepEqual(result.messages,messages.slice(12));
});

function missedReviewFixture(){
  const f=makeupFixture(), {ctx,src,store}=f;
  const take=(a,b)=>src.slice(src.indexOf(a),src.indexOf(b,src.indexOf(a)));
  const posts=[];
  Object.assign(ctx,{
    weekData:()=>({ws:new Date(2026,11,21),wkNum:3,rows:[1,2,3,4].map(dow=>({d:dayAt(store.mine,3,dow)}))}),
    isLift:()=>true,trainingDay:()=>"2026-12-26",
    coachAsk:async(_q,_question,state,choices)=>{ctx.pick=state;ctx.options=choices;},
    coachPost:async(_q,msg)=>posts.push(msg),coachRecentRedFlag:()=>null,
    guidedWorkoutKey:JSON.stringify,
    RWDB:{scheduleStamp:s=>JSON.stringify(s),get:async(_store,key)=>key==="active"?ctx.saved:ctx.S,
      compareAndPutSchedule:async(_stamp,_next,guard,occ)=>guard.id==="mine"&&occ.dismiss&&occ.dow===4}
  });
  ctx.S.activeProgramId="mine";
  ctx.S.missedDismissed={"2026-12-21":[1]};
  vm.runInContext([take("let scheduleWrite=false;","function openMoveToday("),
    take("function missedThisWeek()","/* ---- notebook ---- */"),
    take("async function coachMissedWorkout(","async function coachIntentTyped(")].join("\n"),ctx);
  return {...f,posts,choose:scope=>ctx.resumeMissedPick(null,ctx.pick,scope)};
}

test("skipping the selected Thursday preserves Monday's dismissal and leaves other missed days available",async()=>{
  const {ctx,choose,posts}=missedReviewFixture();
  await ctx.coachMissedWorkout(null);
  assert.equal(ctx.pick.dow,4);
  await choose("skip");
  assert.match(posts.at(-1),/Skipped only Thursday/);
  assert.deepEqual(plain(ctx.S.missedDismissed),{"2026-12-21":[1,4]});
  assert.deepEqual(plain(ctx.missedThisWeek().map(r=>r.d.dow)),[2,3]);
  await choose("skip");
  assert.match(posts.at(-1),/Nothing changed/);
});

test("a missed choice cannot dismiss a changed workout or claim a failed write succeeded",async()=>{
  for (const change of [f=>f.store.mine.id="another",f=>dayAt(f.store.mine,3,4).name="Revised",
    f=>f.ctx.S.dayOverrides={"2026-12-24":{type:"rest"}},f=>f.ctx.RWDB.compareAndPutSchedule=async()=>false,
    f=>f.ctx.RWDB.compareAndPutSchedule=async()=>{throw Error("unavailable");}]){
    const f=missedReviewFixture();
    await f.ctx.coachMissedWorkout(null);
    change(f);
    await f.choose("skip");
    assert.doesNotMatch(f.posts.at(-1),/Skipped only/);
    assert.deepEqual(plain(f.ctx.S.missedDismissed),{"2026-12-21":[1]});
  }
});

test("the open-day choice prepares a review from the offered date and writes only on confirmation",async()=>{
  const {ctx,choose,offered,writes,store}=missedReviewFixture();
  await ctx.coachMissedWorkout(null);
  assert.ok(ctx.options.some(([value])=>value==="next_free"));
  await choose("next_free");
  assert.equal(writes.length,0);
  assert.equal(offered.length,1);
  assert.equal((await offered[0].apply()).ok,true);
  assert.deepEqual(dayAt(store.mine,3,6).items,dayAt(store.mine,3,4).items);
  assert.deepEqual(plain(ctx.missedThisWeek().map(r=>r.d.dow)),[2,3]);
});

test("a missed workout is announced as started only after the exact active workout reads back",async()=>{
  for(const result of [false,{},true]){
    const {ctx,posts,choose}=missedReviewFixture();
    await ctx.coachMissedWorkout(null);
    ctx.startDay=async()=>result;
    await choose("today");
    assert.doesNotMatch(posts.at(-1),/^Started/);
    if (typeof result==="object") assert.match(posts.at(-1),/check-in/);
  }
  const {ctx,posts,choose}=missedReviewFixture();
  await ctx.coachMissedWorkout(null);
  ctx.startDay=async(wk,dow)=>{ctx.ACTIVE={id:"active",programId:"mine",wk,dow};ctx.saved=plain(ctx.ACTIVE);return true;};
  await choose("today");
  assert.match(posts.at(-1),/^Started Lower B/);
});

test("without a source day, the lift missed in today's finished workout takes priority",async()=>{
  const {ctx,ask,offered}=makeupFixture();
  ctx.trainingDate=()=>new Date(2026,11,25);
  ctx.SESS.push(loggedThursday(),{programId:"mine",wk:3,dow:5,exercises:[{exId:slug("Barbell curl"),sets:[{done:true}]}]});
  const result=await ask({fromDay:undefined,exercise:"only_missed"});
  assert.equal(result.pending,true,result.text);
  assert.match(offered[0].reason,/Friday 2026-12-25/);
  assert.match(result.text,/Cable triceps pressdown/);
});

test("the schedule transaction refuses a dismissal after another tab logs or starts the workout",async()=>{
  const code=fs.readFileSync(require.resolve("../public/db.js"),"utf8");
  for(const conflict of ["none","started","logged","rolled","switched","paused"]){
    const program=fiveDay(), state={activeProgramId:conflict==="switched"?"other":"mine",pause:conflict==="paused",other:"keep"};
    const session={programId:"mine",wk:3,dow:4};
    const request=result=>{
      const req={result};queueMicrotask(()=>req.onsuccess?.());return req;
    };
    let written=null;
    const db={transaction:()=>{
      const tx={objectStore:name=>({
        get:key=>request(name==="programs"?program:key==="state"?state:conflict==="started"?session:null),
        getAll:()=>request(conflict==="logged"?[session]:[]),
        put:value=>{written=value;}
      })};
      setImmediate(()=>tx.oncomplete?.());
      return tx;
    }};
    const ctx=vm.createContext({window:{},indexedDB:{open:()=>request(db)}});
    vm.runInContext(code,ctx);
    const api=ctx.window.RWDB, now=api.workoutDate(new Date(),state);
    const source=[now.getFullYear(),now.getMonth()+1,now.getDate()].map(n=>String(n).padStart(2,"0")).join("-");
    const result=await api.compareAndPutSchedule(api.scheduleStamp(state),
      {dayOverrides:{},missedDismissed:{week:[1,4]}},{id:program.id,value:JSON.stringify(program)},
      {wk:3,dow:4,dismiss:true,source:conflict==="rolled"?"2000-01-01":source});
    assert.equal(result,conflict==="none",conflict);
    if(result){assert.equal(written.other,"keep");assert.deepEqual(written.missedDismissed.week,[1,4]);}
    else assert.equal(written,null);
  }
});

test("missed buttons are tied to their own question, expire and can be claimed only once",async()=>{
  const {ctx,src}=missedReviewFixture();
  let calls=0,seq=0;
  Object.assign(ctx,{coachChangeQuestion:null,coachChangeId:()=>"pick-"+(++seq),CHAT:[],toast:()=>{},
    coachPost:async(q,text,extra)=>ctx.CHAT.push({text,...extra}),coachBusy:false,coachChangeBusy:false,
    pendingCoachChange:()=>null,startDay:async()=>{calls++;return false;}});
  vm.runInContext(src.slice(src.indexOf("function coachAsk(q, question,"),src.indexOf("// Routine, undoable workout changes")),ctx);
  const open=async()=>{
    await ctx.coachMissedWorkout(null);
    const m=ctx.CHAT.at(-1), choice=m.choices.find(c=>c.value==="today");
    return {q:choice.label,missedId:m.missedId,value:choice.value};
  };
  const old=await open(), fresh=await open();
  assert.ok(fresh.missedId);
  await ctx.takeMissedChoice(old);
  await ctx.takeMissedChoice({...fresh,value:"skip"});
  assert.equal(calls,0);
  ctx.coachChangeQuestion.at-=16*60000;
  await ctx.takeMissedChoice(fresh);
  assert.equal(calls,0);
  const live=await open();
  ctx.coachBusy=true;
  await ctx.takeMissedChoice(live);
  assert.equal(calls,0);
  ctx.coachBusy=false;
  await Promise.all([ctx.takeMissedChoice(live),ctx.takeMissedChoice(live)]);
  assert.equal(calls,1);
});

test("missed check-in cannot start after schedule, history or active workout changes in another tab",async()=>{
  const dbSrc=fs.readFileSync(require.resolve("../public/db.js"),"utf8");
  for(const conflict of ["none","schedule","history","active","expired"]){
    const {ctx,store,src,choose,posts}=missedReviewFixture();
    const stamp=+new Date(2026,11,26,12);
    class Clock extends Date {static now(){return stamp;}}
    let active,commit;
    const history=[], state=plain(ctx.S);
    const request=result=>{const r={result};queueMicrotask(()=>r.onsuccess?.());return r;};
    const db={transaction:()=>{
      const tx={objectStore:name=>({
        get:key=>request(name==="programs"?store.mine:key==="state"?state:active),
        getAll:()=>request(history),
        put:(value,key)=>{if(key==="active")active=value;return request(key);}
      })};
      setImmediate(()=>tx.oncomplete?.());return tx;
    }};
    const storage=vm.createContext({window:{},Date:Clock,structuredClone,indexedDB:{open:()=>request(db)}});
    vm.runInContext(dbSrc,storage);
    const api=storage.window.RWDB;
    Object.assign(ctx,{Date:Clock,document:{hidden:false},location:{hash:"#coach"},toast:()=>{},
      queueOtherWindowRefresh:()=>{},closeSheet:()=>{},RWDB:{...api,get:async s=>s==="programs"?store.mine:active},
      buildScheduledWorkout:(p,d,wk,dow)=>({id:"new",programId:p.id,wk,dow,exercises:[]}),
      readinessCheckIn:(_,options)=>{commit=options.commit;return {};},
      prepareStartingWorkout:async workout=>({workout}),publishNewWorkout:w=>{ctx.ACTIVE=w;return true;}});
    ctx.S.settings={};
    vm.runInContext(src.slice(src.indexOf("let manualWorkoutStarting=false;"),src.indexOf("function coachResumeActiveWorkout(")),ctx);
    await ctx.coachMissedWorkout(null);
    ctx.pick.at=stamp;
    await choose("today");
    assert.match(posts.at(-1),/check-in/);
    assert.equal(active,undefined);
    if(conflict==="schedule")state.dayOverrides={"2026-12-24":{type:"rest"}};
    if(conflict==="history")history.push(loggedThursday());
    if(conflict==="active")active={id:"another"};
    if(conflict==="expired")ctx.pick.at-=16*60000;
    const ok=await commit({isConnected:true,querySelectorAll:()=>[]});
    assert.equal(ok,conflict==="none",conflict);
    assert.equal(active?.id,conflict==="none"?"new":conflict==="active"?"another":undefined);
    if(ok)assert.equal(active.dow,4);
  }
});

test("a substitution accounts for the original lift and leaves only the real Thursday skip",async()=>{
  for(const legacy of [false,true]){
    const {ctx,ask,offered,store}=makeupFixture();
    const log=loggedThursday(), from=log.exercises[0].exId, to=slug("Barbell curl");
    log.exercises[0].exId=to;
    if(legacy) log.swaps=[{from,to}];
    else log.exercises[0].planned=from;
    ctx.SESS=[log];
    const before=plain(log);
    const original=await ask({exercise:from});
    assert.equal(original.ok,false);
    assert.match(original.text,/replacement/i);
    assert.equal(offered.length,0);
    const review=await ask({exercise:"only_missed"});
    assert.equal(review.pending,true,review.text);
    assert.match(review.text,/Leg press/);
    assert.equal((await offered[0].apply()).ok,true);
    assert.deepEqual(dayAt(store.mine,3,6).items,[dayAt(store.mine,3,4).items[2]]);
    assert.deepEqual(log,before);
  }
});

test("a swap alone cannot prove completion or authorize restoring the original",async()=>{
  const {ctx,ask,offered}=makeupFixture();
  const log=loggedThursday(), from=log.exercises[0].exId, to=slug("Barbell curl");
  log.swaps=[{from,to}];
  log.exercises=[{exId:slug(press),sets:[{done:true}]}];
  ctx.SESS=[log];
  for(const exercise of ["only_missed",from]){
    const result=await ask({exercise});
    assert.equal(result.ok,false);
    assert.match(result.text,/can’t verify.*replacement/i);
  }
  assert.equal(offered.length,0);
});

test("two skips can be made up separately without scheduling the same lift twice",async()=>{
  const {ctx,ask,offered,store,writes}=makeupFixture();
  const log=loggedThursday();
  Object.assign(log.exercises[0],{sets:[],skipped:true});
  ctx.SESS=[log];
  assert.equal((await ask({exercise:press})).pending,true);
  assert.equal((await offered[0].apply()).ok,true);
  const review=await ask({exercise:"only_missed"});
  assert.equal(review.pending,true,review.text);
  assert.match(review.text,/Sunday 2026-12-27/);
  assert.equal((await offered[1].apply()).ok,true);
  assert.deepEqual(dayAt(store.mine,3,0).items,[dayAt(store.mine,3,4).items[1]]);
  for(const exercise of [press,"only_missed"]){
    const again=await ask({exercise});
    assert.equal(again.ok,false);
    assert.match(again.text,/already.*makeup/i);
  }
  assert.equal(writes.length,2);
});

test("Coach cannot infer an omission from a log unrelated to the current prescription",async()=>{
  const {ctx,ask,offered,store}=makeupFixture();
  const log=loggedThursday();
  log.exercises=[{exId:slug("Barbell curl"),sets:[{done:true}]}];
  ctx.SESS=[log];
  dayAt(store.mine,3,4).items.splice(1,1);
  const review=await ask({exercise:"only_missed"});
  assert.equal(review.ok,false);
  assert.equal(offered.length,0);
});

test("a replacement saved while reviewing a makeup invalidates approval",async()=>{
  const {ctx,ask,offered,writes}=makeupFixture();
  const log=loggedThursday();
  ctx.SESS=[log];
  assert.equal((await ask({exercise:"only_missed"})).pending,true);
  log.exercises[1]={exId:slug("Barbell curl"),planned:slug(press),sets:[{done:true}]};
  const saved=await offered[0].apply();
  assert.equal(saved.stale,true);
  assert.equal(writes.length,0);
});

function startMakeupFixture(f, dow) {
  const {ctx,src,store}=f;
  Object.assign(ctx,{uid:()=>"makeup",guide:{applySaved(){}},makeExercise:i=>({
    exId:i.exId,planned:i.exId,name:i.ex,sets:[{done:true}]
  })});
  ctx.S.settings={units:"lb"};
  vm.runInContext(src.slice(src.indexOf("function buildScheduledWorkout("),src.indexOf("function publishNewWorkout(")),ctx);
  return ctx.buildScheduledWorkout(store.mine,dayAt(store.mine,3,dow),3,dow);
}

test("after calendar changes, saved makeup sessions still protect only their own exercise and program",async()=>{
  const f=makeupFixture(), {ctx,ask,offered,store}=f;
  ctx.SESS=[loggedThursday()];
  assert.equal((await ask({exercise:press})).pending,true);
  assert.equal((await offered[0].apply()).ok,true);
  const draft=startMakeupFixture(f,6);
  assert.deepEqual(plain(draft.makeupOf),{date:"2026-12-24",exerciseId:slug(press)});
  assert.notEqual(draft.makeupOf,dayAt(store.mine,3,6).makeupOf);
  blockAt(store.mine,3).days=blockAt(store.mine,3).days.filter(d=>d.dow!==6);
  ctx.SESS.push({...draft,start:Date.UTC(2026,11,26,12),end:Date.UTC(2026,11,26,13)});
  const retry=await ask({exercise:"only_missed",toDay:"Sunday"});
  assert.equal(retry.ok,false);
  assert.match(retry.text,/makeup.*record/i);
  ctx.SESS[1].programId="another";
  assert.equal((await ask({exercise:press,toDay:"Sunday"})).pending,true);
});

test("a separate makeup record arriving during approval cancels the proposed duplicate",async()=>{
  const {ctx,ask,offered,writes}=makeupFixture();
  ctx.SESS=[loggedThursday()];
  assert.equal((await ask({exercise:press})).pending,true);
  ctx.SESS.push({programId:"mine",wk:2,dow:1,makeupOf:{date:"2026-12-24",exerciseId:slug(press)},exercises:[]});
  assert.equal((await offered[0].apply()).stale,true);
  assert.equal(writes.length,0);
});

test("a saved full makeup keeps the original day out of reminders after the calendar changes",async()=>{
  const {ctx,ask,offered}=missedReviewFixture();
  ctx.SESS=[{programId:"mine",wk:3,dow:6,makeupOf:{date:"2026-12-24",exerciseId:null},exercises:[]}];
  assert.deepEqual(plain(ctx.missedThisWeek().map(r=>r.d.dow)),[2,3]);
  assert.equal((await ask({toDay:"Sunday"})).ok,false);
  assert.equal(offered.length,0);
});

test("a changed prescription cannot turn a newly added movement into the reported missing exercise",async()=>{
  const {ctx,ask,offered}=makeupFixture();
  const log=loggedThursday();
  log.exercises.pop();
  log.unloggedExercises=["Barbell curl"];
  ctx.SESS=[log];
  assert.equal((await ask({exercise:"only_missed"})).ok,false);
  assert.equal(offered.length,0);
  log.unloggedExercises=[press];
  assert.equal((await ask({exercise:"only_missed"})).pending,true);
});

test("a saved unfinished name alone can identify the lift when no sets were retained",async()=>{
  const {ctx,ask,offered}=makeupFixture();
  ctx.SESS=[{...loggedThursday(),exercises:[],unloggedExercises:[press]}];
  const result=await ask({exercise:"only_missed"});
  assert.equal(result.pending,true,result.text);
  assert.match(result.text,/Leg press/);
  assert.equal(offered.length,1);
});

async function missedAgain(){
  const f=missedReviewFixture(), {ctx,ask,store,offered}=f;
  assert.equal((await ask({})).pending,true);
  assert.equal((await offered[0].apply()).ok,true);
  ctx.trainingDate=()=>new Date(2026,11,27);
  ctx.trainingDay=()=>"2026-12-27";
  ctx.weekData=()=>({ws:new Date(2026,11,21),wkNum:3,rows:[4,6].map(dow=>({d:dayAt(store.mine,3,dow)}))});
  return f;
}

test("Find an open day works again when Saturday's Thursday makeup was also missed",async()=>{
  const {ctx,choose,offered,writes,store,ask}=await missedAgain();
  const original=plain(store.mine);
  await ctx.coachMissedWorkout(null);
  assert.equal(ctx.pick.dow,6);
  await choose("next_free");
  assert.equal(offered.length,2);
  assert.equal(writes.length,1);
  assert.match(offered[1].reason,/Saturday 2026-12-26/);
  assert.equal((await offered[1].apply()).ok,true);
  assert.deepEqual(dayAt(store.mine,3,0).items,dayAt(original,3,4).items);
  assert.deepEqual(dayAt(store.mine,3,0).makeupOf,{date:"2026-12-26",exerciseId:null});
  for(const dow of [4,6])assert.deepEqual(dayAt(store.mine,3,dow),dayAt(original,3,dow));
  assert.deepEqual(plain(ctx.missedThisWeek()),[]);
  for(const fromDay of ["Saturday","Thursday"])assert.equal((await ask({fromDay})).ok,false);
  assert.equal(writes.length,2);
});

test("a partial Saturday makeup offers only the missed lift and rechecks its history",async()=>{
  for(const late of [false,true]){
    const {ctx,ask,offered,store,writes}=await missedAgain();
    const session={...loggedThursday(),dow:6,makeupOf:{date:"2026-12-24",exerciseId:null}};
    ctx.SESS=[session];
    const review=await ask({fromDay:"yesterday",exercise:"only_missed"});
    assert.equal(review.pending,true,review.text);
    assert.match(review.text,/Leg press/);
    assert.doesNotMatch(review.text,/deadlift/);
    if(late)session.exercises[1]={exId:slug(press),sets:[{done:true}]};
    const saved=await offered[1].apply();
    if(late){assert.equal(saved.stale,true);assert.equal(writes.length,1);}
    else {
      assert.equal(saved.ok,true);
      assert.deepEqual(dayAt(store.mine,3,0).items,[dayAt(store.mine,3,4).items[2]]);
      assert.deepEqual(dayAt(store.mine,3,0).makeupOf,{date:"2026-12-26",exerciseId:slug(press)});
    }
  }
});

test("Coach refuses a false success if readback drops the source of a makeup",async()=>{
  const {ctx,ask,offered}=makeupFixture();
  const save=ctx.coachProgramWrite;
  ctx.coachProgramWrite=async(...args)=>{
    const result=await save(...args);
    delete dayAt(result.stored,3,6).makeupOf;
    return result;
  };
  assert.equal((await ask({})).pending,true);
  const saved=await offered[0].apply();
  assert.equal(saved.ok,false);
  assert.equal(saved.reason,"unverified");
});

test("a late entry for the original Thursday stops a repeated makeup before or during approval",async()=>{
  for(const late of [false,true]){
    const {ctx,ask,offered,writes}=await missedAgain();
    if(!late)ctx.SESS=[loggedThursday()];
    const review=await ask({fromDay:"Saturday"});
    if(!late)assert.equal(review.ok,false);
    else {
      assert.equal(review.pending,true);
      ctx.SESS=[loggedThursday()];
      assert.equal((await offered[1].apply()).stale,true);
    }
    assert.equal(writes.length,1);
  }
});

test("a single missed makeup can be inferred from its date but not from an ambiguous full workout",async()=>{
  const {ctx,ask,offered,store}=makeupFixture();
  assert.equal((await ask({exercise:"only_missed"})).ok,false);
  ctx.SESS=[loggedThursday()];
  assert.equal((await ask({exercise:press})).pending,true);
  assert.equal((await offered[0].apply()).ok,true);
  ctx.trainingDate=()=>new Date(2026,11,27);
  const result=await ask({fromDay:"Saturday",exercise:"only_missed"});
  assert.equal(result.pending,true,result.text);
  assert.equal((await offered[1].apply()).ok,true);
  assert.deepEqual(dayAt(store.mine,3,0).items,[dayAt(store.mine,3,4).items[2]]);
});

test("a later completion or pain record for the original single lift blocks a repeat",async()=>{
  for(const change of [{sets:[{done:true}]},{sets:[],skipped:"pain"}]){
    const {ctx,ask,offered}=makeupFixture();
    ctx.SESS=[loggedThursday()];
    assert.equal((await ask({exercise:press})).pending,true);
    assert.equal((await offered[0].apply()).ok,true);
    ctx.trainingDate=()=>new Date(2026,11,27);
    ctx.SESS[0].exercises[1]={exId:slug(press),...change};
    assert.equal((await ask({fromDay:"Saturday"})).ok,false);
    assert.equal(offered.length,1);
  }
});
