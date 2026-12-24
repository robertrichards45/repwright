// RW-P52.02 / RW-P52.06: record types, comparability and edge cases.
const test = require("node:test"), assert = require("node:assert");
const R = require("../public/records.js");
const DAY = 86400000, T = Date.UTC(2026, 11, 7);
const set = (w, r, o = {}) => ({t:"n", w:String(w), u:"lb", r:String(r), done:true, ...o});
const ex = (sets, o = {}) => ({exId:"bench", kind:"strength", sets, ...o});
const sess = (daysAgo, exercise, o = {}) => ({id:"s" + daysAgo, start:T - daysAgo * DAY, exercises:[exercise], ...o});
const types = list => list.map(r => r.type);

test("maximum load evidence cannot be displaced by a lighter high-rep set", () => {
  const prior = [sess(3, ex([set(100, 8)]))];
  for (const sets of [[set(101,3),set(100.5,12)],[set(100.5,12),set(101,3)]]) {
    const result = R.find(prior, ex(sets), T);
    assert.deepStrictEqual(types(result), ["load"]);
    assert.strictEqual(result[0].set.lb,101);
  }
  assert.deepStrictEqual(types(R.find(prior, ex([set(100.5,12)]), T)), ["reps"]);
});

test("nonfinite, coerced and invalid timestamp evidence is excluded", () => {
  const bad = [set(Infinity,5),set(100,5,{w:true}),set(100,5,{r:true}),set(100,5,{done:"false"}),
    set(100,5,{w:{valueOf:()=>100}}),set(1e308,5,{u:"kg"}),set(100,Number.MAX_SAFE_INTEGER+1)];
  assert.deepStrictEqual(R.workingSets(ex(bad)), []);
  assert.deepStrictEqual(R.workingSets(ex([null,...bad,set(100,5)])), [{lb:100,w:100,u:"lb",r:5}]);
  for (const start of [-Infinity,NaN,String(T-DAY),null,-9e15]) {
    assert.deepStrictEqual(R.find([sess(3,ex([set(100,5)]),{start})],ex([set(110,5)]),T),[]);
  }
  assert.deepStrictEqual(R.find([sess(3,ex([set(100,5)]))],ex([set(110,5)]),Infinity),[]);
});

test("large histories do not exceed JavaScript argument limits", () => {
  const rows = Array.from({length:150000},()=>set(100,8));
  const prior = [sess(3,ex(rows))];
  assert.deepStrictEqual(types(R.find(prior,ex([set(101,3)]),T)),["load"]);
  assert.deepStrictEqual(types(R.find(prior,ex([set(100,9)]),T)),["reps"]);
  assert.deepStrictEqual(R.find(prior,ex([set(100,8)]),T),[]);
});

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

test("recent milestones sort and label by workout day, not date-only placeholders", () => {
  const day = d => new Date(2026, 11, d).getTime(), now = day(12)+3600e3;
  const row = (id, start, workoutDay, dateOnly=false) => ({id,start,workoutDay,dateOnly,
    prs:[{name:id,text:"New best"}]});
  const sessions = [
    row("older date-only",day(20),day(7),true),
    row("newer date-only",day(2),day(10),true),
    row("timed",day(9)+3600e3,day(9)),
    row("unverified date-only",day(11),NaN,true),
  ];
  const result = R.milestones(sessions,now,8,()=>0,{sessionDay:s=>s.workoutDay});
  assert.deepStrictEqual(result.recent.map(r=>[r.session,r.date]),[
    ["newer date-only",day(10)],["timed",day(9)],["older date-only",day(7)]]);
  assert.equal(result.recordsThisMonth,3);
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

test("a workout moved later gives the workouts it now follows their own records",()=>{
  const first=sess(4,ex([set(100,8)]),{source:"repwright",prs:[]});
  const heavy=sess(3,ex([set(120,8)]),{source:"repwright",prs:[{exId:"bench",type:"load",text:"old"}]});
  const between=sess(1,ex([set(110,8)]),{source:"repwright",prs:[]});
  const moved={...heavy,start:T,end:T+3600e3};
  const changes=R.movedHistory([first,heavy,between],moved,"lb",heavy.start);
  assert.deepStrictEqual(changes.map(row=>row.id).sort(),[between.id,heavy.id].sort());
  const now=Object.fromEntries(changes.map(row=>[row.id,row]));
  assert.ok(now[between.id].prs.some(r=>r.type==="load"&&/110 lb/.test(r.text)));
  assert.ok(now[heavy.id].prs.some(r=>r.type==="load"&&/120 lb/.test(r.text)));
  const back=R.movedHistory([first,now[heavy.id],now[between.id]],{...now[heavy.id],start:heavy.start,end:undefined},"lb",T);
  assert.deepStrictEqual(Object.fromEntries(back.map(row=>[row.id,row]))[between.id].prs,[]);
});

test("changing a logged exercise rebuilds records for the old and the new exercise",()=>{
  const benchBefore=sess(4,ex([set(100,8)]),{source:"repwright",prs:[]});
  const benchAfter=sess(1,ex([set(110,8)]),{source:"repwright",prs:[]});
  const mixedUp=sess(3,ex([set(120,8)]),{source:"repwright",prs:[]});
  const changed={...mixedUp,exercises:[ex([set(120,8)],{exId:"incline"})]};
  const rows=Object.fromEntries(R.movedHistory([benchBefore,mixedUp,benchAfter],changed,"lb",mixedUp.start,[["bench",""]]).map(row=>[row.id,row]));
  assert.ok(rows[benchAfter.id].prs.some(r=>r.type==="load"&&/110 lb/.test(r.text)));
  assert.ok(rows[mixedUp.id]);
});

test("single-side dumbbell rows count once across strength volume paths", () => {
  const source = require("node:fs").readFileSync(require.resolve("../public/app.js"), "utf8");
  const helper = source.split("\n").find(line => line.startsWith("const handsFor ="));
  const loadCounts = source.split("\n").find(line => line.startsWith("const loadCounts ="));
  const volume = source.slice(source.indexOf("function strengthVolumeLb("), source.indexOf("const CARDIO_DISTANCE_UNITS="));
  const {handsFor, strengthVolumeLb} = require("node:vm").runInNewContext(
    [helper, loadCounts, volume, "({handsFor, strengthVolumeLb})"].join("\n"),
    {loadBasisFor: () => "each", exOf: id => ({id}), toLb: (w,u) => u === "kg" ? w / 0.45359237 : w}
  );
  const paired = ex([set(60,10,{side:"L"}),set(60,10,{side:"R"})],{loadBasis:"each"});
  assert.equal(strengthVolumeLb([paired]),1200);
  assert.equal(strengthVolumeLb([ex([set(60,10,{side:"L"})],{loadBasis:"each"})]),600);
  assert.equal(strengthVolumeLb([ex([set(60,10,{side:"R"})],{loadBasis:"each"})]),600);
  assert.equal(strengthVolumeLb([ex([set(60,10)],{loadBasis:"each"})]),1200);
  assert.equal(strengthVolumeLb([ex([set(120,10)],{loadBasis:"total"})]),1200);
  assert.equal(strengthVolumeLb([ex([set(60,10,{side:"L",done:false})],{loadBasis:"each"})]),0);
  assert.equal(strengthVolumeLb([ex([set(60,10,{side:"R",t:"w"})],{loadBasis:"each"})]),0);
  assert.equal(strengthVolumeLb([ex([set(10,10,{side:"L",u:"kg"})],{loadBasis:"each"})]),220);
  assert.equal(strengthVolumeLb([ex([set(Infinity,10),set(50,"10 reps"),set(true,12),set(50,4.5),set(10,10,{side:"L"})],{loadBasis:"each"})]),100);
  assert.equal(handsFor({exId:"db"},{side:"L"}),1);
  assert.equal(handsFor({exId:"db"},{}),2);
  assert.equal(handsFor({loadBasis:null},{}),1);
  assert.equal(handsFor({loadBasis:"each"}),2); // migration still detects per-hand exercises
  // Live totals, records, and past-workout intake use side-aware volume.
  assert.equal((source.match(/\*\s*handsFor\(e,z\)/g)||[]).length,3);
  assert.doesNotMatch(source,/\*\s*handsFor\(e\)/);
});

test("strength estimates use only finished, bounded, comparable evidence per session", () => {
  const sets=[set(90,5),set(100,5,{done:false}),set(300,5,{t:"d"}),set(500,5,{t:"w"}),set(600,5,{u:"stone"}),set(200,13)];
  const rows=[
    sess(2,ex(sets,{loadBasis:"each"}),{exercises:[ex(sets,{loadBasis:"each"}),ex([set(80,2)],{loadBasis:"each"})]}),
    sess(1,ex([set(45,6,{u:"kg",t:"a"})],{loadBasis:"each"})),
    sess(0,ex([set(180,5)],{loadBasis:"total"})),
    sess(1,ex([set(250,5)],{loadBasis:"unknown"})),
    sess(1,ex([set(300,5)],{loadBasis:"each"}),{completionOnly:true}),
    sess(1,ex([set(300,5)],{loadBasis:"each",assisted:true})),
    sess(-1,ex([set(280,5)],{loadBasis:"each"}))
  ];
  const before=JSON.stringify(rows);
  const result=R.strengthEstimateSeries(rows,"bench",{now:T,day:s=>s.start-DAY});
  assert.deepStrictEqual(result.map(g=>[g.basis,g.points.length]),[["each",2],["total",1]]);
  assert.deepStrictEqual(result[0].points[0],{date:T-3*DAY,start:T-2*DAY,estimate:105,loadLb:90,reps:5,sessionId:"s2"});
  assert.ok(Math.abs(result[0].points[1].loadLb-99.208) < .001);
  assert.strictEqual(result[1].points[0].estimate,210);
  assert.deepStrictEqual(R.strengthEstimateSeries(rows,"other",{now:T}),[]);
  assert.strictEqual(JSON.stringify(rows),before);
});

test("date-only strength evidence uses the verified entered day instead of a placeholder time", () => {
  const exercise=ex([set(100,5)]), day=T-DAY;
  const rows=[
    sess(-1,exercise,{id:"provided-day",dateOnly:true,day:T}),
    sess(1,exercise,{id:"future-day",dateOnly:true,day:T+DAY}),
    sess(1,exercise,{id:"damaged-day",dateOnly:true}),
    sess(-1,exercise,{id:"timed-future",day}),
    sess(1,exercise,{id:"timed-past",day})
  ];
  const input=JSON.stringify(rows);
  const result=R.strengthEstimateSeries(rows,"bench",{now:T,day:s=>s.day,dateOnlyDay:s=>s.day});
  assert.deepStrictEqual(result[0].points.map(x=>[x.sessionId,x.date]),[["timed-past",day],["provided-day",T]]);
  assert.strictEqual(JSON.stringify(rows),input);
});

test("weekly milestones count sets for workouts saved without a set count (no '0 sets' beside weight lifted)", () => {
  const R = require("../public/records.js");
  const now = new Date(2026, 11, 17, 18).getTime();
  const z = (w, r, o = {}) => ({t:"n", w:String(w), u:"lb", r:String(r), done:true, ...o});
  const sessions = [
    {id:"a", start:new Date(2026, 11, 15, 17).getTime(), exercises:[{kind:"strength", sets:[z(100, 8), z(100, 8), z(45, 10, {t:"w"}), z(100, 6, {done:false})]}]},
    {id:"b", start:new Date(2026, 11, 16, 17).getTime(), setCount:5, exercises:[{kind:"strength", sets:[z(100, 8)]}]},
    {id:"c", start:new Date(2026, 11, 16, 18).getTime(), exercises:[{kind:"strength", skipped:true, sets:[z(100, 8)]}]},
  ];
  const m = R.milestones(sessions, now);
  assert.equal(m.thisWeek.workouts, 3);
  assert.equal(m.thisWeek.sets, 2 + 5 + 0, "finished non-warm-up sets, or the saved count when there is one");
});
