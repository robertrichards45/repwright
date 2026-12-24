const test = require("node:test");
const assert = require("node:assert/strict");
const H = require("../public/health-import.js");
const T0 = Date.UTC(2026, 11, 18, 12);
const run = (o = {}) => ({uuid:"A1B2C3D4-0000-1111-2222-333344445555", type:37, start:T0, end:T0 + 30 * 6e4, seconds:1800, km:5.01, kcal:350, hr:152, app:"Strava", ...o});

test("a run becomes a cardio session with time, distance in the person's units, heart rate and the source app", () => {
  const s = H.toSession(run(), {units:"lb"});
  assert.equal(s.id, "hk-A1B2C3D4-0000-1111-2222-333344445555");
  assert.equal(s.name, "Run · Strava"); assert.equal(s.source, "health"); assert.equal(s.imported.app, "Strava");
  const e = s.exercises[0];
  assert.equal(e.exId, "outdoor-run"); assert.equal(e.kind, "cardio"); assert.equal(e.distanceUnit, "mi");
  assert.deepEqual([e.sets[0].min, e.sets[0].dist, e.sets[0].hr, e.sets[0].done], ["30", "3.11", "152", true]);
  assert.equal(H.toSession(run(), {units:"kg"}).exercises[0].sets[0].dist, "5.01");
});

test("indoor runs, walks and rides use the treadmill and bike exercises", () => {
  assert.equal(H.typeInfo(37, true).exId, "treadmill-run");
  assert.equal(H.typeInfo(52, true).exId, "incline-treadmill-walk");
  assert.equal(H.typeInfo(13, true).exId, "spin-bike-steady");
  assert.equal(H.typeInfo(13, false).exId, "outdoor-cycling");
});

test("a strength workout from another app is labelled as time only, with no invented sets", () => {
  const s = H.toSession(run({type:50, km:null, app:"Strong"}), {units:"lb"});
  assert.equal(s.name, "Strength training · Strong");
  assert.equal(s.exercises[0].sets.length, 1); assert.equal(s.exercises[0].sets[0].dist, "");
  assert.match(s.imported.note, /no sets or reps/); assert.equal(s.volumeLb, 0);
});

test("unknown types and missing app names still import plainly", () => {
  const s = H.toSession(run({type:9999, app:""}), {});
  assert.equal(s.name, "Workout · another app");
});

test("already imported, deleted on this phone, overlapping a BeyondRep workout, or invalid: skipped", () => {
  const mine = {id:"own1", source:"repwright", start:T0 - 5 * 6e4, end:T0 + 40 * 6e4};
  const r = H.plan([run(), run({uuid:"B0000000-0000-0000-0000-000000000001", start:T0 + 864e5, end:T0 + 864e5 + 18e5}),
    run({uuid:"C0000000-0000-0000-0000-000000000002", start:T0 + 2 * 864e5, end:T0 + 2 * 864e5 + 18e5}),
    run({uuid:"bad"}), run({uuid:"D0000000-0000-0000-0000-000000000003", start:T0 + 3 * 864e5, end:T0 + 3 * 864e5 + 18e5})],
    [mine, {id:"hk-B0000000-0000-0000-0000-000000000001", source:"health", start:0}], ["C0000000-0000-0000-0000-000000000002"], {});
  assert.deepEqual({add:r.add.map(s => s.id), duplicate:r.duplicate, overlap:r.overlap, deleted:r.deleted, invalid:r.invalid},
    {add:["hk-D0000000-0000-0000-0000-000000000003"], duplicate:1, overlap:1, deleted:1, invalid:1});
});

test("a short walk before a BeyondRep workout is not an overlap; the same Health workout twice in one batch imports once", () => {
  const mine = {id:"own1", source:"repwright", start:T0 + 30 * 6e4, end:T0 + 90 * 6e4};
  assert.equal(H.overlapsOwn(run({end:T0 + 32 * 6e4}), [mine]), false);
  assert.equal(H.plan([run(), run()], [], [], {}).add.length, 1);
});

test("the first read covers 90 days; later reads start 3 days before the last one", () => {
  assert.equal(H.window(null, T0).from, T0 - 90 * 864e5);
  assert.equal(H.window({to:T0 - 864e5}, T0).from, T0 - 4 * 864e5);
});

test("text from Health can't inject markup", () => {
  assert.equal(H.toSession(run({app:"<img src=x onerror=1>Evil"}), {}).imported.app, "img src=x onerror=1Evil");
});

test("imported workouts survive a sealed backup and the restore checks", async () => {
  const {createHash} = require("node:crypto");
  const {add, verify} = require("../public/backup-integrity");
  const digest = async s => createHash("sha256").update(s).digest("hex");
  const sessions = [H.toSession(run(), {units:"lb"}), H.toSession(run({uuid:"E0000000-0000-0000-0000-000000000004", type:50, km:null, app:"Strong"}), {units:"kg"})];
  const saved = await add({app:"Repwright", version:1, state:{settings:{units:"lb"}}, programs:[], sessions}, digest);
  assert.equal(await verify(JSON.parse(JSON.stringify(saved)), digest), "checked");
});

// Evaluate the actual active-workout import implementation with a controlled
// Health bridge and a compare-and-put store, not a duplicate algorithm.
function activeHeartHarness({watch=false, bpm=145, hold=false}={}) {
  const vm=require("node:vm"), fs=require("node:fs"), app=fs.readFileSync(require.resolve("../public/app.js"),"utf8");
  const source=app.slice(app.indexOf("const heartRateImports = new Set();"),app.indexOf("async function importHeartRate("));
  const time=Date.now(), row={id:"round",done:true,at:time-1000,min:"1.50",interval:{work:30,recovery:60}};
  const earlier={id:"previous",done:true,at:time-92000,min:"1"};
  const exercise={uid:"bike",exId:"bike",kind:"cardio",sets:[earlier,row]};
  const workout={id:"current",start:time-200000,exercises:[exercise]}, settings={autoHeartRateSince:time-200000};
  // The earlier round already has a verified measurement.
  earlier.hr="120";
  const requests=[]; let persisted=structuredClone(workout), writes=0, release;
  const context=vm.createContext({window:{},document:{hidden:false,querySelector:()=>null},ACTIVE:workout,S:{settings},Date,
    healthHeartRate:()=>!!settings.autoHeartRateSince, watchHr:watch?{id:"current",samples:[
      [time-93000,200],[time-91000,140],[time-81000,160],[time-81000,160],[time,210]]}:null,
    guidedWrite:false,workoutPhaseWrite:false,finishingWorkout:false,equipmentTodayWrite:false,
    waitForLocalActiveWrites:async()=>{},guidedWorkoutKey:JSON.stringify,route:()=>"train",render(){},queueOtherWindowRefresh(){},
    heartRateRequest:async request=>{requests.push(request);if(hold)await new Promise(r=>release=r);return {bpm};},
    RWDB:{get:async(_,key)=>structuredClone(key==="state"?{settings}:persisted),
      compareAndPutActive:async(expected,next,{lease,expectedWarmupState})=>{
        if(JSON.stringify(persisted)!==expected||JSON.stringify({settings})!==expectedWarmupState||!lease())return false;
        writes++;persisted=structuredClone(next);return true;
      }}
  });
  vm.runInContext(source,context);
  return {row,exercise,workout,settings,requests,time,context,release:()=>release?.(),writes:()=>writes,persisted:()=>persisted,
    scan:async()=>{vm.runInContext("maybeSyncActiveHeartRate()",context);await new Promise(r=>setImmediate(r));}};
}
test("active cardio imports only its measured round from Health and durably saves it",async()=>{
  const h=activeHeartHarness();await h.scan();
  assert.deepEqual(JSON.parse(JSON.stringify(h.requests)),[{type:"importHeartRate",from:h.time-91000,to:h.time-1000}]);
  assert.equal(h.writes(),1);assert.equal(h.row.hr,"145");assert.equal(h.persisted().exercises[0].sets[1].hrSource,"health");
});
test("same-workout live Watch samples average only the exact round and ignore duplicate/stale samples",async()=>{
  const h=activeHeartHarness({watch:true});await h.scan();
  assert.equal(h.requests.length,0);assert.equal(h.row.hr,"150");assert.equal(h.row.hrSource,"watch");
});
test("missing measurement, active interval, revoked consent or changed workout never writes a reading",async()=>{
  let h=activeHeartHarness({bpm:0});await h.scan();assert.equal(h.writes(),0);assert.equal(h.row.hr,undefined);
  h=activeHeartHarness();h.workout.interval={};await h.scan();assert.equal(h.requests.length,0);
  h=activeHeartHarness();h.settings.autoHeartRateSince=h.time-30000;await h.scan();assert.equal(h.requests.length,0);
  h=activeHeartHarness({hold:true});await h.scan();h.settings.autoHeartRateSince=0;h.release();await new Promise(r=>setImmediate(r));assert.equal(h.writes(),0);
  h=activeHeartHarness({hold:true});await h.scan();h.context.ACTIVE={id:"other"};h.release();await new Promise(r=>setImmediate(r));assert.equal(h.writes(),0);
  h=activeHeartHarness({hold:true});await h.scan();h.row.hr="161";h.release();await new Promise(r=>setImmediate(r));assert.equal(h.writes(),0);assert.equal(h.row.hr,"161");
});
