const test = require("node:test");
const assert = require("node:assert/strict");
const {suggest} = require("../public/progression");

const target = {sets:3, reps:"8–12"};
const NOW = Date.parse("2026-01-08");
function session(date, effort = 7, weight = 40) {
  return {start:Date.parse(date), programId:"plan", exercises:[{exId:"row", kind:"strength", sets:Array.from(
    {length:3}, () => ({done:true, t:"n", w:weight, u:"lb", r:12, rpe:effort})
  )}]};
}
test("suggests a load review after two comparable, logged sessions", () => {
  assert.equal(suggest([session("2026-01-07"), session("2026-01-04")], "row", target, "plan", NOW).length, 2);
});
test("withholds advice after hard effort, missing effort, or changed loads", () => {
  for (const b of [session("2026-01-04",8), session("2026-01-04",""), session("2026-01-04",7,45)]) {
    assert.equal(suggest([session("2026-01-07"), b], "row", target, "plan", NOW), null);
  }
});
test("requires matching program, separate dates, and all planned sets", () => {
  assert.equal(suggest([session("2026-01-07"), session("2026-01-07")], "row", target, "plan", NOW), null);
  assert.equal(suggest([session("2026-01-07"), session("2026-01-04")], "row", target, "other", NOW), null);
  assert.equal(suggest([session("2026-01-07"), session("2026-01-04")], "row", {...target,sets:4}, "plan", NOW), null);
});
test("explicit hard effort, pain and early stopping override a low RPE", () => {
  for (const feedback of [{effort:"hard"},{effort:"pain"},{stoppedEarly:true}]) {
    const recent = session("2026-01-07");
    recent.exercises[0].sets[0].feedback = feedback;
    assert.equal(suggest([recent,session("2026-01-04")],"row",target,"plan", NOW),null);
  }
});

test("no increase after a layoff or a long gap between sessions", () => {
  assert.equal(suggest([session("2026-01-07"), session("2026-01-04")], "row", target, "plan", Date.parse("2026-02-10")), null);
  assert.equal(suggest([session("2026-01-07"), session("2025-11-20")], "row", target, "plan", NOW), null);
  assert.equal(suggest([session("2026-01-07"), session("2025-12-20")], "row", target, "plan", NOW).length, 2);
});

test("a workout eased by the readiness check-in never counts toward an increase", () => {
  const eased = {...session("2026-01-07"), readiness:{applied:true, level:"steady"}};
  assert.equal(suggest([eased, session("2026-01-04")], "row", target, "plan", NOW), null);
  const kept = {...session("2026-01-07"), readiness:{applied:false, level:"ease"}};
  assert.equal(suggest([kept, session("2026-01-04")], "row", target, "plan", NOW).length, 2);
});

test("mixed units, short history, pain and duplicate same-day imports never suggest an increase", () => {
  const kg = session("2026-01-04"); kg.exercises[0].sets.forEach(z => { z.u = "kg"; });
  assert.equal(suggest([session("2026-01-07"), kg], "row", target, "plan", NOW), null);
  assert.equal(suggest([session("2026-01-07")], "row", target, "plan", NOW), null);
  const pain = session("2026-01-07"); pain.exercises[0].sets[1].feedback = {effort:"pain"};
  assert.equal(suggest([pain, session("2026-01-04")], "row", target, "plan", NOW), null);
  const dup = session("2026-01-07"); dup.start += 3600000;
  assert.equal(suggest([dup, session("2026-01-07")], "row", target, "plan", NOW), null);
  const unlogged = session("2026-01-04"); unlogged.exercises[0].sets[2].done = false;
  assert.equal(suggest([session("2026-01-07"), unlogged], "row", target, "plan", NOW), null);
});

// RW-P51.01/06 regression set for the set types added in RW-P54.01.
function variant(date, edit) { const s = session(date); edit(s.exercises[0]); return s; }
const recent = ["2026-01-07", "2026-01-04"];
test("AMRAP working sets count toward the evidence", () => {
  const ss = recent.map(d => variant(d, e => { e.sets[2].t = "a"; e.sets[2].r = 15; }));
  assert.ok(suggest(ss, "row", target, "plan", NOW));
});
test("assisted and timed exercises never suggest a heavier load", () => {
  assert.equal(suggest(recent.map(d => variant(d, e => { e.assisted = true; })), "row", target, "plan", NOW), null);
  assert.equal(suggest(recent.map(d => variant(d, e => { e.timed = true; })), "row", target, "plan", NOW), null);
});
test("per-side rows: a left/right pair is one set, and unmatched sides block advice", () => {
  const pairs = n => Array.from({length:n}, () => ["L","R"]).flat().map(side => ({done:true, t:"n", w:40, u:"lb", r:12, rpe:7, side}));
  // 3 full pairs = 3 sets: eligible.
  assert.ok(suggest(recent.map(d => variant(d, e => { e.sets = pairs(3); })), "row", target, "plan", NOW));
  // 1.5 pairs (3 rows) is not 3 sets.
  assert.equal(suggest(recent.map(d => variant(d, e => { e.sets = pairs(2).slice(0, 3); })), "row", target, "plan", NOW), null);
  // A weaker right side (below the rep ceiling) blocks the increase.
  assert.equal(suggest(recent.map(d => variant(d, e => { e.sets = pairs(3); e.sets[5].r = 9; })), "row", target, "plan", NOW), null);
});
test("dumbbell weight basis must match between sessions", () => {
  const [a, b] = recent.map(d => variant(d, e => { e.loadBasis = "each"; }));
  b.exercises[0].loadBasis = "total";
  assert.equal(suggest([a, b], "row", target, "plan", NOW), null);
  b.exercises[0].loadBasis = "each";
  assert.ok(suggest([a, b], "row", target, "plan", NOW));
});
test("drop sets after the working sets don't change the outcome", () => {
  const ss = recent.map(d => variant(d, e => { e.sets.push({done:true, t:"d", w:25, u:"lb", r:20, rpe:9}); }));
  assert.ok(suggest(ss, "row", target, "plan", NOW));
});

const {strengthTrend} = require("../public/progression");
const TREND_NOW=Date.parse("2026-01-23T17:00:00Z");
const sameLift=(weights,effort=[])=>weights.map((w,i)=>session(
  ["2025-12-28T17:00:00Z","2026-01-04T17:00:00Z","2026-01-12T17:00:00Z","2026-01-20T17:00:00Z"][i],
  effort[i]??7,w));
test("strength trend requires four distinct recent exposures over three weeks, regardless of input order",()=>{
  const rows=sameLift([40,40,45,45]);
  assert.equal(strengthTrend(rows.slice().reverse(),"row",TREND_NOW).status,"higher");
  assert.equal(strengthTrend(rows.slice(1),"row",TREND_NOW).status,"insufficient");
  const duplicate=structuredClone(rows[1]);duplicate.start+=3600000;
  assert.equal(strengthTrend([rows[0],rows[1],duplicate,rows[3]],"row",TREND_NOW).status,"insufficient");
  assert.equal(strengthTrend(rows,"row",Date.parse("2026-02-15")).status,"insufficient");
});
test("one outlier isn't a trend; steady load is distinct from easier or harder recorded effort",()=>{
  const cases=[
    [[40,40,40,45],[],"mixed"],[[40,40,45,45],[],"higher"],[[40,40,35,35],[],"lower"],
    [[40,40,40,40],[8,8,7,7],"easier"],[[40,40,40,40],[7,7,8,8],"harder"],
    [[40,40,40,40],[],"steady"],[[40,40,40,40],[7,7,"",7],"effort_unknown"]
  ];
  for(const [w,e,expect] of cases)assert.equal(strengthTrend(sameLift(w,e),"row",TREND_NOW).status,expect);
});
test("different equipment, rep counts or adjusted workouts never masquerade as a plateau",()=>{
  for(const [edit,expected] of [
    [s=>{s.equipmentToday={available:["dumbbell"]};},"setup"],
    [s=>{s.exercises[0].sets.forEach(z=>{z.r=8;});},"setup"],
    [s=>{s.exercises[0].loadBasis="total";},"setup"],
    [s=>{s.exercises[0].sets.at(-1).done=false;},"modified"],
    [s=>{s.readiness={applied:true,level:"ease"};},"modified"]
  ]){
    const rows=sameLift([40,40,40,40]);edit(rows[3]);
    assert.deepEqual(strengthTrend(rows,"row",TREND_NOW),{status:expected});
  }
});

const {strengthStallReview} = require("../public/progression");
const stallNow=Date.parse("2026-03-05T12:00Z");
const stallHistory=()=>Array.from({length:6},(_,i)=>{
  const s=session(new Date(stallNow-(6+7*i)*864e5).toISOString(),7,40);
  s.id="lift-"+i;return s;
});
test("a possible stall needs six comparable completed sessions over at least five weeks",()=>{
 const logs=stallHistory();
 const result=strengthStallReview(logs.slice().reverse(),"row",stallNow);
 assert.equal(result.status,"review");assert.equal(result.weeks,5);
 assert.equal(result.sessions[0].id,"lift-0");assert.equal(result.sessions[5].id,"lift-5");
 assert.equal(strengthStallReview(logs.slice(0,5),"row",stallNow).status,"insufficient");
 const short=logs.map((s,i)=>({...s,start:stallNow-(1+4*i)*864e5}));
 assert.equal(strengthStallReview(short,"row",stallNow).status,"gaps");
 const duplicate=structuredClone(logs);duplicate[1].start=duplicate[0].start-3600000;
 assert.equal(strengthStallReview(duplicate,"row",stallNow).status,"same_day");
 assert.equal(logs[0].exercises[0].sets[0].w,40);
});
test("separate change in effort, incomplete entries, equipment and actual volume from an Unchanged review",()=>{
 for(const [change,status] of [
  [s=>s.exercises[0].sets[0].w=42,"changed"],
  [s=>s.exercises[0].sets[0].r=11,"changed"],
  [s=>s.exercises[0].sets[0].rpe="","effort_unknown"],
  [s=>s.exercises[0].sets[0].rpe=8,"effort_changed"],
  [s=>s.exercises[0].sets[0].done=false,"incomplete"],
  [s=>s.exercises[0].target={sets:99},"incomplete"],
  [s=>s.equipmentToday={available:["db"]},"setup"],
  [s=>s.exercises[0].feedback={effort:"pain"},"disrupted"],
  [s=>s.readiness={applied:true,level:"ease"},"disrupted"]
 ]){
  const logs=stallHistory();change(logs[2]);
  assert.equal(strengthStallReview(logs,"row",stallNow).status,status);
 }
 const logs=stallHistory();logs.push({completionOnly:true,programId:logs[0].programId,start:logs[4].start+864e5});
 assert.equal(strengthStallReview(logs,"row",stallNow).status,"incomplete");
});

test("newest measured session controls progression even when imported history is unordered",()=>{
  const old=session("2026-01-04"), middle=session("2026-01-05"), newest=session("2026-01-07");
  newest.exercises[0].feedback={effort:"pain"};
  assert.equal(suggest([old,middle,newest],"row",target,"plan",NOW),null);
  delete newest.exercises[0].feedback;
  const history=[old,newest,middle], before=JSON.stringify(history);
  assert.deepEqual(suggest(history,"row",target,"plan",NOW).map(e=>e.date),[newest.start,middle.start]);
  assert.equal(JSON.stringify(history),before);
});
test("future, undated, completion-only and duplicate-ID entries cannot supply load evidence",()=>{
  const measured=session("2026-01-04");
  for(const invalid of [session("2026-01-09"),{...session("2026-01-07"),start:NaN},
    {...session("2026-01-07"),completionOnly:true}]){
    assert.equal(suggest([invalid,measured],"row",target,"plan",NOW),null);
  }
  const a={...session("2026-01-07"),id:"same-record"},b={...measured,id:"same-record"};
  assert.equal(suggest([a,b],"row",target,"plan",NOW),null);
});
test("ambiguous exercise rows, mixed side conventions and malformed effort evidence fail closed",()=>{
  const older=session("2026-01-04");
  const duplicate=session("2026-01-07");
  duplicate.exercises.push({...duplicate.exercises[0],feedback:{effort:"pain"}});
  assert.equal(suggest([duplicate,older],"row",target,"plan",NOW),null);
  for(const edit of [
    e=>{e.sets=[{...e.sets[0],side:"L"},{...e.sets[0],side:"R"},...e.sets.slice(1)];},
    e=>{e.sets.forEach(z=>z.done="false");}
  ]){
    const recent=session("2026-01-07");edit(recent.exercises[0]);
    assert.equal(suggest([recent,older],"row",target,"plan",NOW),null);
  }
  const infinite=recent.map(d=>session(d,7,Infinity));
  assert.equal(suggest(infinite,"row",target,"plan",NOW),null);
});
test("load advice and strength trends do not equate different gym contexts",()=>{
  const a={...session("2026-01-07"),gymProfileId:"home",equipmentToday:{available:["db","bn"]}};
  const b={...session("2026-01-04"),gymProfileId:"other",equipmentToday:{available:["bn","db"]}};
  assert.equal(suggest([a,b],"row",target,"plan",NOW),null);
  b.gymProfileId="home";
  assert.ok(suggest([a,b],"row",target,"plan",NOW));
  b.equipmentToday={available:["db"]};
  assert.equal(suggest([a,b],"row",target,"plan",NOW),null);
  const logs=sameLift([40,40,45,45]);
  logs.forEach((s,i)=>s.gymProfileId=i<2?"home":"other");
  assert.equal(strengthTrend(logs,"row",TREND_NOW).status,"setup");
});
