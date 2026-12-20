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
