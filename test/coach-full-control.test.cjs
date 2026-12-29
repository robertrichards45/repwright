// Owner, 2026-12-21: "Coach … can do anything inside the app, even customize, change, create plans." These cover the
// general editors behind beyondrep_settings, beyondrep_history_edit and beyondrep_plan_create, plus custom exercises.
const test = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
const U = require("../public/coach-unified-tools.js");
const root = path.join(__dirname, "..");
const ctx = {window:{}, console}; vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(root, "public/coach-actions.js"), "utf8"), ctx);
const C = ctx.window.RWCoachActions;
const plain = x => JSON.parse(JSON.stringify(x));
const LIB = [
  {id:"barbell-bench-press", n:"Barbell bench press", m:"chest", s:"", e:"bb", p:"push", r:null},
  {id:"back-squat", n:"Back squat", m:"quads", s:"", e:"bb", p:"squat", r:null},
  {id:"seated-cable-row", n:"Seated cable row", m:"back", s:"", e:"cable", p:"pull", r:null},
  {id:"dumbbell-curl", n:"Dumbbell curl", m:"biceps", s:"", e:"db", p:"curl", r:null},
  {id:"rowing-machine-steady", n:"Rowing machine — steady", m:"cardio", s:"", e:"rower", p:"cardio", r:null},
];

test("settings: every key validates by its own type; consent, credentials and permissions are not settings", () => {
  for (const key of ["aiConsent", "aiPass", "liveVoiceConsent", "aiConsentProvider", "saveWorkoutsToHealth", "serverTier", "notify", "coachWakeEnabled"])
    assert.equal(U.checkSetting(key, true).ok, false, `${key} stays the user's own tap`);
  assert.deepEqual(plain(U.checkSetting("accentColor", "cobalt")), {ok:true, value:"cobalt"});
  assert.equal(U.checkSetting("accentColor", "neon").ok, false);
  assert.deepEqual(plain(U.checkSetting("guideCardio", "off")), {ok:true, value:false});
  assert.deepEqual(plain(U.checkSetting("restDefault", 120.4)), {ok:true, value:120});
  assert.equal(U.checkSetting("restDefault", 5).ok, false);
  assert.deepEqual(plain(U.checkSetting("workoutDayStart", "4:00")), {ok:true, value:"04:00"});
  assert.deepEqual(plain(U.checkSetting("plates", [10, 45, 25, 45])), {ok:true, value:[45, 25, 10]});
  assert.deepEqual(plain(U.checkSetting("fuelHidden", ["water", "rings"])), {ok:true, value:["rings", "water"]});
  assert.deepEqual(plain(U.checkSetting("dashboardLayout", {order:["nutrition", "body"], hidden:["travel"]})).value.order.slice(0, 2), ["nutrition", "body"]);
  assert.equal(U.checkSetting("coachName", "x".repeat(25)).ok, false);
  assert.deepEqual(plain(U.checkSetting("voiceStyle", "calm")), {ok:true, value:"calm"});
  assert.equal(U.SETTINGS_SCHEMA.voiceStyle.top, true);
  const call = U.validateToolCall("beyondrep_settings", {changes:[{key:"appearance", value:"light"}, {key:"textSize", value:"larger"}]});
  assert.equal(call.ok, true); assert.equal(call.call.changes.length, 2);
  assert.equal(U.validateToolCall("beyondrep_settings", {changes:[{key:"appearance", value:"light"}, {key:"appearance", value:"dark"}]}).ok, false);
});

test("settings: the app's executor reviews, writes all-or-nothing, reads back and undoes", () => {
  const app = fs.readFileSync(path.join(root, "public/app.js"), "utf8"), db = fs.readFileSync(path.join(root, "public/db.js"), "utf8");
  const exec = app.slice(app.indexOf("async function coachSettingsChange("), app.indexOf("// \"today\", \"yesterday\""));
  assert.match(exec, /offerCoachChange\(/);
  assert.match(exec, /RWDB\.compareAndPutSettings\(writes, S\)/);
  assert.match(exec, /const off = writes\.filter/, "every written key is read back");
  assert.match(exec, /undo:\{type:"coachSettings"/);
  assert.match(exec, /fastingAllowed\(\)/, "an under-18 profile never gets the fasting timer");
  const put = db.slice(db.indexOf("compareAndPutSettings:"), db.indexOf("compareAndPutGymProfiles:"));
  assert.match(put, /if\(stale\)return resolve\(\{saved:false,reason:"stale"/, "a key that changed since the review blocks the whole write");
});

const SESSION = () => ({id:"s1", name:"Upper A", source:"repwright", start:Date.UTC(2026, 11, 18, 17), end:Date.UTC(2026, 11, 18, 18),
  exercises:[
    {uid:"a", exId:"barbell-bench-press", name:"Barbell bench press", kind:"strength", sets:[
      {id:"w", t:"w", w:"95", u:"lb", r:"10", done:true}, {id:"1", t:"n", w:"175", u:"lb", r:"8", done:true}, {id:"2", t:"n", w:"175", u:"lb", r:"8", done:true}]},
    {uid:"b", exId:"seated-cable-row", name:"Seated cable row", kind:"strength", sets:[{id:"3", t:"n", w:"120", u:"lb", r:"10", done:true}]},
  ]});
let n = 0; const uid = () => "u" + (++n);

test("history: set corrections count working sets, keep warm-ups, and name the records to recalculate", () => {
  const s = SESSION();
  const r = C.historyEdit(s, [{op:"set_set", exercise:"bench press", set:2, weight:185, reps:6}], LIB, {units:"lb", uid});
  assert.ok(!r.invalid, r.invalid);
  assert.deepEqual(plain(r.next.exercises[0].sets.map(z => [z.w, z.r])), [["95", "10"], ["175", "8"], ["185", "6"]]);
  assert.equal(r.rows[0].before, "175 lb × 8"); assert.equal(r.rows[0].after, "185 lb × 6");
  assert.deepEqual(plain(r.rebuild), [["barbell-bench-press", ""]]);
  assert.deepEqual(s, SESSION(), "the logged workout itself is untouched until saved");
});

test("history: add/remove sets and exercises, replace, rename, note; whole edit or nothing", () => {
  const s = SESSION();
  const r = C.historyEdit(s, [
    {op:"add_set", exercise:"Seated cable row", sets:2},
    {op:"add_exercise", exercise:"Dumbbell curl", sets:3, reps:12, weight:30},
    {op:"replace_exercise", exercise:"Barbell bench press", to:"Back squat"},
    {op:"rename", name:"Upper A (fixed)"}, {op:"note", note:"Felt strong"},
  ], LIB, {units:"lb", uid});
  assert.ok(!r.invalid, r.invalid);
  assert.equal(r.next.exercises[1].sets.length, 3);
  assert.equal(r.next.exercises[1].sets[2].w, "120", "a new set copies the last working set");
  assert.deepEqual(plain(r.next.exercises[2].sets.map(z => [z.w, z.r])), [["30", "12"], ["30", "12"], ["30", "12"]]);
  assert.equal(r.next.exercises[0].exId, "back-squat");
  assert.equal(r.next.name, "Upper A (fixed)"); assert.equal(r.next.workoutNote, "Felt strong");
  assert.ok(r.rebuild.some(([id]) => id === "barbell-bench-press") && r.rebuild.some(([id]) => id === "back-squat"), "both the old and the new exercise get records recalculated");
  const bad = C.historyEdit(s, [{op:"rename", name:"Kept?"}, {op:"set_set", exercise:"Deadlift", set:1, weight:300}], LIB, {units:"lb", uid});
  assert.match(bad.invalid, /isn’t in that workout/);
  const tooFar = C.historyEdit(s, [{op:"set_set", exercise:"Seated cable row", set:4, reps:9}], LIB, {units:"lb", uid});
  assert.match(tooFar.invalid, /has 1 set, not a set 4/);
  assert.match(C.historyEdit(s, [{op:"remove_set", exercise:"Seated cable row"}], LIB, {}).invalid, /only one set; remove the exercise instead/);
  assert.match(C.historyEdit(s, [{op:"remove_exercise", exercise:"Barbell bench press"}, {op:"remove_exercise", exercise:"Seated cable row"}], LIB, {}).invalid, /delete the workout instead/);
  assert.match(C.historyEdit(s, [{op:"set_set", exercise:"Seated cable row", set:1, weight:120, reps:10}], LIB, {}).invalid, /already/);
});

test("history: the executor finds the day, guards the live workout, recalculates records and undoes", () => {
  const app = fs.readFileSync(path.join(root, "public/app.js"), "utf8");
  const exec = app.slice(app.indexOf("async function coachHistoryWrite("), app.indexOf("async function coachLogPastWorkout("));
  assert.match(exec, /RWDB\.correctCompletedSet\(id, expected, current => window\.RWRecords \? RWRecords\.movedHistory\(/);
  assert.match(exec, /if \(ACTIVE && ACTIVE\.id === session\.id\)/);
  assert.match(exec, /undo:\{type:"coachHistoryRestore"/, "a deleted workout can come back");
  assert.match(exec, /undo:\{type:"coachHistory", id:session\.id/);
  const log = app.slice(app.indexOf("async function coachLogPastWorkout("), app.indexOf("async function coachPlanCreateTool("));
  assert.match(log, /buildPastSession\(pastDraft\(/, "logging a missed workout uses the same builder as Add past workout");
  assert.match(log, /RWDB\.savePastWorkouts\(\[session\], samePastWorkout\)/, "and the same duplicate guard");
});

test("plan create: phases, per-phase days, custom exercises and complete prescriptions", () => {
  const lib = [...LIB];
  const r = C.planCreate({name:"Six-week base", weeks:6, phases:[{name:"Build", weeks:4}, {name:"Peak", weeks:2, days:[{day:"monday", items:[{exercise:"Back squat", sets:5, reps:"3", load:"85%"}]}]}],
    days:[{day:"monday", name:"Lower", items:[{exercise:"Back squat", sets:3, reps:"5"}]},
          {day:"friday", items:[{exercise:"Sled push", sets:4, reps:"20 m", newExercise:{type:"strength", muscle:"legs", equipment:"sled"}}]},
          {day:"saturday", items:[{exercise:"Rowing machine — steady", minutes:30}]}]}, lib, {id:"p1"});
  assert.ok(!r.invalid, r.invalid);
  assert.equal(lib.length, LIB.length, "the library itself only changes when the plan is saved");
  assert.deepEqual(plain(r.program.blocks.map(b => [b.name, b.weeks])), [["Build", [1, 2, 3, 4]], ["Peak", [5, 6]]]);
  assert.deepEqual(plain(r.program.blocks[0].days.map(d => [d.dow, d.name])), [[1, "Lower"], [5, "Friday"], [6, "Cardio"]]);
  assert.equal(r.program.blocks[1].days.length, 1, "a phase with its own days uses them");
  assert.equal(r.program.blocks[0].days[1].items[0].exId, "c-sled-push");
  assert.deepEqual(plain(r.newExercises.map(x => [x.id, x.n, x.m, x.e, x.note])), [["c-sled-push", "Sled push", "legs", "", "Equipment: sled"]]);
  assert.equal(r.program.blocks[0].days[2].items[0].reps, "30 min");
  assert.match(C.planCreate({name:"X", weeks:4, days:[{day:"monday", items:[{exercise:"Back squat"}]}]}, LIB).invalid, /needs sets and reps/);
  // Any exercise can go in (owner, 2026-12-22): one in no library and not described is created as a strength exercise.
  const moon = C.planCreate({name:"X", weeks:4, days:[{day:"monday", items:[{exercise:"Moon walk", sets:3, reps:"5"}]}]}, LIB);
  assert.ok(!moon.invalid, moon.invalid);
  assert.deepEqual(plain(moon.newExercises.map(x => [x.id, x.n, x.p])), [["c-moon-walk", "Moon walk", ""]]);
  assert.match(C.planCreate({name:"X", weeks:4, phases:[{name:"A", weeks:3}], days:[{day:"monday", items:[{exercise:"Back squat", sets:3, reps:"5"}]}]}, LIB).invalid, /add up/);
});

test("plan edit: an exercise not in the library can be created as part of the edit", () => {
  const program = {id:"p", name:"P", weeksTotal:4, blocks:[{name:"Base", weeks:[1, 2, 3, 4], days:[{dow:1, name:"Lower", items:[{exId:"back-squat", ex:"Back squat", kind:"main", sets:3, reps:"5", load:"", rest:150}]}]}]};
  const lib = [...LIB];
  const r = C.planEdit(program, {scope:"program", days:[{day:"friday", items:[{exercise:"Sled push", sets:4, reps:"20 m", newExercise:{type:"strength"}}]}]}, {currentWeek:1, todayDow:1}, lib);
  assert.ok(!r.invalid, r.invalid);
  assert.equal(lib.length, LIB.length);
  assert.deepEqual(plain(r.newExercises.map(x => x.id)), ["c-sled-push"]);
  assert.equal(r.next.blocks[0].days.find(d => d.dow === 5).items[0].exId, "c-sled-push");
  const app = fs.readFileSync(path.join(root, "public/app.js"), "utf8");
  const exec = app.slice(app.indexOf("async function coachPlanEdit("), app.indexOf("// ---- Coach's general editors"));
  assert.match(exec, /coachSaveCustomExercises\(plan\.newExercises\)/, "the new exercise is saved only when the edit is confirmed");
});

test("plan create: the executor saves, verifies, starts when asked, and Undo restores the previous plan", () => {
  const app = fs.readFileSync(path.join(root, "public/app.js"), "utf8");
  const exec = app.slice(app.indexOf("async function coachPlanCreateTool("), app.indexOf("// ---- one path for a new program"));
  assert.match(exec, /await saveProgram\(program, true\)/);
  // The plan starts only when it was asked to and the athlete didn't choose "Save, keep <current plan>" on the card.
  assert.match(exec, /const start = choice\.keep \? null : startDate;/);
  assert.match(exec, /await activateProgram\(program\.id, start\)/);
  assert.match(exec, /if \(ACTIVE && start\)/, "never switches plans mid-workout");
  assert.match(exec, /undo:\{type:"coachPlanCreate", id:program\.id, prevId, prevStart/);
  const undo = app.slice(app.indexOf("  async coachPlanCreate(u) {"), app.indexOf("  async coachPlanCreate(u) {") + 900);
  assert.match(undo, /activateProgram\(u\.prevId, u\.prevStart\)/);
});

test("food diary: any entry on any day can be corrected or removed; the executor reviews, verifies and undoes", () => {
  assert.deepEqual(plain(U.validateToolCall("food_edit", {op:"update", date:"2026-12-18", food:"Chicken bowl", which:2, set:{cal:640.44, protein:48, name:"Chicken rice bowl"}}).call),
    {tool:"food_edit", op:"update", date:"2026-12-18", food:"Chicken bowl", which:2, set:{cal:640.4, protein:48, name:"Chicken rice bowl"}});
  assert.equal(U.validateToolCall("food_edit", {op:"update", date:"today", food:"x", set:{}}).ok, false);
  const app = fs.readFileSync(path.join(root, "public/app.js"), "utf8");
  const exec = app.slice(app.indexOf("async function coachFoodEditTool("), app.indexOf("// Any body measurement on any day"));
  assert.match(exec, /Which one\?/, "duplicates are asked about, never guessed");
  assert.match(exec, /RWDB\.replaceFoodEntry\(day, entry\.id, expected, next\)/);
  assert.match(exec, /RWDB\.removeFoodEntries\(day, \[entry\]\)/);
  assert.match(exec, /undo:\{type:"coachFoodEdit"/); assert.match(exec, /undo:\{type:"coachFoodRestore"/);
});

test("body: every measurement on any day can be logged, corrected or removed", () => {
  assert.deepEqual(plain(U.validateToolCall("body", {action:"edit", metric:"bodyfat", value:17.5, date:"2026-12-15"}).call),
    {tool:"body", action:"edit", metric:"bodyFatPct", value:17.5, unit:"%", date:"2026-12-15"}, "“bodyfat” is the stored bodyFatPct field");
  assert.deepEqual(plain(U.validateToolCall("body", {action:"log", metric:"leftArm", value:15.25, unit:"in"}).call).metric, "leftArm");
  assert.equal(U.validateToolCall("body", {action:"delete", metric:"waist", date:"yesterday"}).ok, true);
  assert.equal(U.validateToolCall("body", {action:"edit", metric:"shoe", value:10}).ok, false);
  const app = fs.readFileSync(path.join(root, "public/app.js"), "utf8");
  const exec = app.slice(app.indexOf("async function coachBodyEdit("), app.indexOf("// ---- one path for a new program"));
  assert.match(exec, /RWDB\.compareAndPutBody\(expected, next, weightOpt, S\)/);
  assert.match(exec, /nowLatest\.weight !== wasLatest\?\.weight/, "the profile weight follows only the latest weigh-in");
  assert.match(exec, /undo:\{type:"body"/);
  const today = app.slice(app.indexOf("async function coachBodyMeasurement("), app.indexOf("async function coachBodyMeasurement(") + 400);
  assert.match(today, /\["%", "kg", "lb", "in", "cm"\]\.includes\(reading\.unit\)/, "a waist in inches is no longer saved as pounds");
});

test("a narrower local handler's refusal is handed to the AI instead of shown", () => {
  const app = fs.readFileSync(path.join(root, "public/app.js"), "utf8");
  const fn = app.slice(app.indexOf("async function coachRefusalToAI("), app.indexOf("async function coachChangeTurnWithFallback("));
  assert.match(fn, /if\(!cloudCoachUsable\(\)\|\|coachCapture\)return false;/, "offline, the local answer stands");
  assert.match(fn, /COACH_WORDING_REFUSAL\.test/);
  assert.match(fn, /await coachCloudInstead\(q\);/);
  const turn = app.slice(app.indexOf("async function askUnwatched("), app.indexOf("const coachPainParts="));
  assert.match(turn, /if\(done\)\{await coachRefusalToAI\(q,before\);return;\}/, "“the chicken bowl on the 18th…” isn't refused by the today-only diary handler");
});
