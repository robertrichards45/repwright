// RW-P52.02 / RW-P52.06: record types, comparability and edge cases.
const test = require("node:test"), assert = require("node:assert");
const R = require("../public/records.js");
const DAY = 86400000, T = Date.UTC(2026, 11, 7);
const set = (w, r, o = {}) => ({t:"n", w:String(w), u:"lb", r:String(r), done:true, ...o});
const ex = (sets, o = {}) => ({exId:"bench", kind:"strength", sets, ...o});
const sess = (daysAgo, exercise, o = {}) => ({id:"s" + daysAgo, start:T - daysAgo * DAY, exercises:[exercise], ...o});
const types = list => list.map(r => r.type);

test("load, reps-at-load and estimated-1RM records", () => {
  const prior = [sess(3, ex([set(135, 8), set(135, 8)]))];
  assert.deepStrictEqual(types(R.find(prior, ex([set(140, 5)]), T)), ["load"]);
  assert.deepStrictEqual(types(R.find(prior, ex([set(135, 10)]), T)), ["reps"]);
  assert.deepStrictEqual(types(R.find(prior, ex([set(130, 12)]), T)), ["reps"]);     // never 12 reps at 130 lb or more
  assert.match(R.describe(R.find(prior, ex([set(135, 10)]), T)[0], "lb"), /Most reps at this weight: 135 lb × 10 \(previously 8\)/);
  assert.deepStrictEqual(R.find(prior, ex([set(135, 8)]), T), []);           // matching is not a record
  assert.deepStrictEqual(R.find([], ex([set(200, 5)]), T), []);              // first time is not a record
});

test("only comparable sets count", () => {
  const prior = [sess(3, ex([set(135, 8)]))];
  for (const s of [set(300, 5, {t:"w"}), set(300, 5, {t:"d"}), set(300, 5, {done:false}), set(300, 5.5), set("", 5), set(300, 5, {u:"stone"})])
    assert.deepStrictEqual(R.find(prior, ex([s]), T), [], JSON.stringify(s));
  assert.deepStrictEqual(R.find(prior, ex([set(300, 5)], {timed:true}), T), []);
  assert.deepStrictEqual(R.find(prior, ex([set(300, 5)], {assisted:true}), T), []);
  assert.deepStrictEqual(types(R.find(prior, ex([set(300, 5, {t:"a"})]), T)), ["load"]);   // AMRAP counts
  // A different exercise or load convention is never compared.
  assert.deepStrictEqual(R.find([sess(3, ex([set(60, 8)], {loadBasis:"each"}))], ex([set(100, 8)], {loadBasis:"total"}), T), []);
  assert.deepStrictEqual(R.find([sess(3, {...ex([set(60, 8)]), exId:"row"})], ex([set(100, 8)]), T), []);
});

test("units convert both ways without false records", () => {
  const prior = [sess(3, ex([set(60, 5, {u:"kg"})]))];                        // 132.3 lb
  assert.deepStrictEqual(R.find(prior, ex([set(132.5, 5)]), T), []);           // same weight in lb
  assert.deepStrictEqual(types(R.find(prior, ex([set(62.5, 5, {u:"kg"})]), T)), ["load"]);
  assert.match(R.describe(R.find(prior, ex([set(62.5, 5, {u:"kg"})]), T)[0], "kg"), /Heaviest yet: 62\.5 kg × 5 \(previous best 60 kg\)/);
});

test("same-date workouts, later sessions and completion-only logs", () => {
  const morning = sess(0, ex([set(135, 8)]), {start:T - 3600e3});
  assert.deepStrictEqual(types(R.find([morning], ex([set(140, 8)]), T)), ["load"]);      // earlier the same day counts
  const later = {...sess(0, ex([set(200, 5)])), start:T + 3600e3};
  assert.deepStrictEqual(R.find([later], ex([set(140, 8)]), T), []);                     // future sessions don't
  assert.deepStrictEqual(R.find([sess(2, ex([set(135, 8)]), {completionOnly:true})], ex([set(140, 8)]), T), []);
});

test("duplicate or corrected imports do not create a record against themselves", () => {
  const imported = sess(5, ex([set(135, 8)]));
  const duplicate = {...imported, id:"dup"};
  assert.deepStrictEqual(R.find([imported, duplicate], ex([set(135, 8)]), T), []);
  const corrected = {...imported, exercises:[ex([set(145, 8)])]};
  assert.deepStrictEqual(R.find([corrected], ex([set(140, 8)]), T), []);                 // corrected history is the bar
});

test("sparse data: high-rep sets earn rep records, never estimated-1RM records", () => {
  assert.deepStrictEqual(types(R.find([sess(3, ex([set(50, 20)]))], ex([set(50, 25)]), T)), ["reps"]);
  assert.deepStrictEqual(types(R.find([sess(3, ex([set(100, 15)]))], ex([set(95, 20)]), T)), ["reps"]);
  assert.ok(!R.find([sess(3, ex([set(100, 15)]))], ex([set(95, 30), set(60, 40)]), T).some(r => r.type === "e1rm"));
});

test("milestones: active weeks, this week vs last week, recent records; rest weeks never punish", () => {
  const now = new Date(2026, 11, 9, 12).getTime();                 // Wednesday
  const at = (y, m, d) => new Date(y, m, d, 9).getTime();
  const s = (id, t, extra = {}) => ({id, start:t, setCount:10, volumeLb:5000, exercises:[], prs:[], ...extra});
  const list = [s("a", at(2026, 11, 8), {prs:[{exId:"bench", name:"Bench", text:"Heaviest yet: 140 lb × 5"}]}),
    s("b", at(2026, 11, 1)), s("c", at(2026, 10, 24)), s("d", at(2026, 10, 3)), s("x", at(2026, 11, 7), {completionOnly:true}),
    s("future", now + 86400000)];
  const m = R.milestones(list, now);
  assert.strictEqual(m.weeks, 8);
  assert.strictEqual(m.activeWeeks, 4);
  assert.deepStrictEqual(m.active.slice(-3), [true, true, true]);
  assert.deepStrictEqual(m.thisWeek, {workouts:1, sets:10, volumeLb:5000});
  assert.deepStrictEqual(m.lastWeek, {workouts:1, sets:10, volumeLb:5000});
  assert.strictEqual(m.recordsThisMonth, 1);
  assert.strictEqual(m.recent[0].session, "a");
  assert.strictEqual(R.shareText(m.recent[0]), "New record — Bench: Heaviest yet: 140 lb × 5. Logged with BeyondRep.");
  assert.strictEqual(R.milestones([], now).activeWeeks, 0);
});

test("corrected history only rebuilds dependent badges, preserving unrelated raw data",()=>{
  const prior=sess(4,ex([set(100,8)]),{source:"repwright"});
  const old=sess(3,ex([set(120,8)]),{source:"repwright",prs:[{exId:"bench",type:"load",text:"old"}],
    coachReview:{status:"ready",summary:"old"}});
  const later=sess(2,ex([set(115,8)]),{source:"repwright",prs:[{exId:"row",type:"reps"}],volumeLb:920});
  const unrelated=sess(1,ex([set(135,8)],{exId:"row"}),{source:"repwright",coachReview:{status:"ready"}});
  const differentBasis=sess(0,ex([set(135,8)],{loadBasis:"each"}),{source:"repwright",coachReview:{status:"ready"}});
  const corrected={...old,exercises:[ex([set(100,7)])],volumeLb:700};
  const changes=R.correctedHistory([prior,old,later,unrelated,differentBasis],corrected,"bench","lb");
  assert.deepStrictEqual(changes.map(row=>row.id),[old.id,later.id]);
  assert.deepStrictEqual(changes[0].prs,[]);
  assert.equal(changes[0].coachReview.status,"stale");
  assert.equal(changes[1].volumeLb,920);
  assert.deepStrictEqual(changes[1].prs[0],later.prs[0]);
  assert.match(changes[1].prs[1].text,/115 lb × 8.*previous best 100 lb/);
});

// Use the actual shared application volume functions, isolated from browser state.
const volumeSource = require("node:fs").readFileSync(require.resolve("../public/app.js"),"utf8");
const volumeFunctions = require("node:vm").runInNewContext(
  volumeSource.slice(volumeSource.indexOf("function defaultLoadBasis("),volumeSource.indexOf("/* RW-P54.01")) + "\n" +
  volumeSource.split("\n").find(line=>line.startsWith("const loadCounts =")) + "\n" +
  volumeSource.slice(volumeSource.indexOf("function weightedSetVolumeLb("),volumeSource.indexOf("function volumeBreakdown(")) +
  "\n({strengthVolumeLb,sessionVolumeLb})",
  {exOf:id=>({id,n:id,e:id==="db"?"db":""}),toLb:(w,u)=>u==="kg"?w/0.45359237:w}
);
const {strengthVolumeLb:sumVolume,sessionVolumeLb:historyVolume}=volumeFunctions;
test("paired dumbbell rows are not doubled again; bilateral per-hand and total loads agree",()=>{
  const rows=[set(60,10,{side:"L"}),set(60,10,{side:"R"})];
  assert.equal(sumVolume([ex(rows,{exId:"db",loadBasis:"each",sides:true})]),1200);
  assert.equal(sumVolume([ex([rows[0]],{exId:"db",loadBasis:"each",sides:true})]),600);
  assert.equal(sumVolume([ex([set(60,10)],{exId:"db",loadBasis:"each"})]),1200);
  assert.equal(sumVolume([ex([set(120,10)],{exId:"db",loadBasis:"total"})]),1200);
  assert.equal(sumVolume([ex([set(340,10)],{exId:"leg-press",loadBasis:null})]),3400);
  assert.equal(sumVolume([ex([set(382.5,8),set(382.5,8),set(382.5,8),set(382.5,8),set(382.5,8),set(382.5,8),set(382.5,8),set(382.5,8),set(382.5,8),set(382.5,8)])]),30600);
});
test("volume excludes warm-ups, unfinished, timed, assisted, skipped, cardio and invalid entries",()=>{
  assert.equal(sumVolume([ex([set(100,10),set(500,10,{t:"w"}),set(500,10,{done:false}),set(500,"30s"),set(500,2.5),set(500,10,{u:""}),set(-500,10)]),
    ex([set(500,10)],{timed:true}),ex([set(500,10)],{assisted:true}),ex([set(500,10)],{skipped:true}),ex([set(500,10)],{kind:"cardio"})]),1000);
  assert.equal(sumVolume([ex([set(100,10,{u:"kg"})])]),2205);
});
test("history uses detailed rows rather than stale aggregate without changing stored data; summary-only history remains",()=>{
  const row={volumeLb:2400,exercises:[ex([set(60,10,{side:"L"}),set(60,10,{side:"R"})],{loadBasis:"each"})]};
  const before=JSON.stringify(row);
  assert.equal(historyVolume(row),1200);
  assert.equal(JSON.stringify(row),before);
  assert.equal(historyVolume({volumeLb:30600,exercises:[]}),30600);
  assert.equal(historyVolume({volumeLb:30600,completionOnly:true,exercises:[]}),0);
});
