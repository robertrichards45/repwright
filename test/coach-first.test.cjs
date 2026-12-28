// Coach-first (owner, 2026-12-28): Coach can build any workout structure the app can run, change one exercise, one
// section, one day or every week, sees the athlete's whole history, and its instructions always reach the AI.
// Real plan engine, validator and history engine; the full app is covered by test/coach_first_accept.py.
"use strict";
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path");
const C = require("../public/coach-actions.js"), U = require("../public/coach-unified-tools.js"), I = require("../public/coach-intelligence.js"), G = require("../public/guided-coach.js");
const slug = s => String(s).toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
global.window = globalThis; eval(fs.readFileSync(require.resolve("../public/data.js"), "utf8"));
const LIB = globalThis.RW.EX_RAW.map(([n, m, s, e, p, r]) => ({id:slug(n), n, m, s, e, p, r}));
const lift = (n, kind = "acc", extra = {}) => ({exId:slug(n), ex:n, kind, sets:3, reps:"10", rest:90, load:"", ...extra});
const plan = () => ({id:"p", name:"Mine", weeksTotal:4, blocks:[{name:"Base", weeks:[1, 2, 3, 4], days:[
  {dow:1, name:"Upper", items:[{ex:"Warm-up", kind:"warmup", sets:1, reps:"5 min", load:"Easy", rest:0}, lift("Barbell bench press", "main", {load:"185 lb", rest:180, note:"Pause"}),
    lift("Barbell bent-over row"), lift("Barbell curl"), {exId:"spin-bike-steady", ex:"Spin bike — steady", kind:"cardio", sets:1, reps:"10 min", rest:0, load:""}, {ex:"Cool-down", kind:"warmup", sets:1, reps:"5 min", load:"Easy", rest:0}]},
  {dow:3, name:"Lower", items:[lift("Back squat", "main")]}]}]});
const day = (p, w = 2, dow = 1) => p.blocks.find(b => b.weeks.includes(w)).days.find(d => d.dow === dow);
const names = d => d.items.map(i => i.ex);
const edit = (p, args) => { const v = U.validateToolCall("beyondrep_plan_edit", args); if (!v.ok) return {invalid:v.error}; return C.planEdit(p, v.call, {currentWeek:2, todayDow:1}, LIB); };

test("a plan from scratch keeps supersets, circuits, ramps, drop sets, AMRAP, tempo and intervals", () => {
  const v = U.validateToolCall("beyondrep_plan_create", {name:"Everything", weeks:4, start:"later", days:[
    {day:"monday", items:[
      {exercise:"Barbell bench press", kind:"main", rest:180, tempo:"3-1-X-0", setList:[{type:"warmup", reps:8, weight:95}, {reps:5, weight:185}, {reps:3, weight:205}, {type:"drop", reps:10, weight:135}, {type:"amrap", weight:135}]},
      {exercise:"Barbell curl", sets:3, reps:"12", group:"a"}, {exercise:"Cable triceps pressdown (rope)", sets:3, reps:"12", group:"A", rest:75}]},
    {day:"saturday", items:[{exercise:"Push-up", sets:4, reps:"15", group:"B"}, {exercise:"Goblet squat", sets:4, reps:"12", group:"B"}, {exercise:"Kettlebell swing", sets:4, reps:"15", group:"B", rest:60},
      {exercise:"Spin bike — intervals", sets:12, reps:"30 s hard", rest:30}]}]});
  assert.equal(v.ok, true, v.error);
  const r = C.planCreate(v.call, LIB, {id:"n"});
  assert.equal(r.invalid, undefined, r.invalid);
  const [mon, sat] = r.program.blocks[0].days, bench = mon.items[0];
  assert.deepEqual([bench.sets, bench.reps, bench.load, bench.tempo, bench.rest], [5, "5", "185 lb", "3-1-X-0", 180]);
  assert.deepEqual(C.startingSetRows(bench).map(x => [x.t, x.r, x.w]), [["w", "8", "95"], ["n", "5", "185"], ["n", "3", "205"], ["d", "10", "135"], ["a", "", "135"]]);
  assert.deepEqual(mon.items.slice(1).map(i => [i.group, i.rest]), [["A", 0], ["A", 75]]);
  assert.deepEqual(sat.items.map(i => [i.group, i.sets, i.rest]), [["B", 4, 0], ["B", 4, 0], ["B", 4, 60], [undefined, 12, 30]]);
  assert.ok(!JSON.stringify(r.program).includes('"_'), "no working fields are saved");
});

test("structures that can't run are refused with a reason the AI can act on, never dropped", () => {
  const bad = items => edit(plan(), {scope:"program", days:[{day:"monday", items}]}).invalid;
  assert.match(bad([{exercise:"Barbell curl", sets:3, reps:"10", group:"A"}]), /at least two exercises/);
  assert.match(bad([{exercise:"Barbell curl", sets:3, reps:"10", group:"A"}, {exercise:"Push-up", sets:4, reps:"10", group:"A"}]), /same number of sets/);
  assert.match(bad([{exercise:"Barbell curl", setList:[{type:"drop", reps:8}, {reps:8}]}]), /drop set after a working set/);
  assert.match(bad([{exercise:"Barbell curl", sets:4, setList:[{reps:8}, {reps:8}]}]), /setList has 2/);
  assert.match(bad([{exercise:"Barbell curl", sets:3, reps:"8", tempo:"slow"}]), /tempo/);
  assert.match(bad([{exercise:"Push-up", sets:3, reps:"8", group:"A"}, {exercise:"Jump rope", sets:3, reps:"30 s", group:"A"}]), /only strength/);
  assert.match(bad([{exercise:"Barbell curl", sets:3, reps:"8", superset:"A"}]), /unknown item fields superset/);
});

test("update changes one exercise and nothing else", () => {
  const p = plan(), before = day(plan()), r = edit(p, {scope:"week", days:[{day:"monday", mode:"update", items:[{exercise:"Barbell bench press", setList:[{reps:5}, {reps:5}, {type:"amrap", reps:5}]}]}]});
  assert.equal(r.invalid, undefined, r.invalid);
  const now = day(r.next);
  assert.deepEqual(names(now), names(before));
  assert.deepEqual(now.items.filter((_, i) => i !== 1), before.items.filter((_, i) => i !== 1));
  assert.deepEqual([now.items[1].load, now.items[1].note, now.items[1].rest], ["185 lb", "Pause", 180]);
  assert.deepEqual(C.startingSetRows(now.items[1]).map(x => x.t), ["n", "n", "a"]);
  assert.deepEqual(day(r.next, 3), before, "other weeks untouched");
  assert.match(edit(plan(), {scope:"week", days:[{day:"monday", mode:"update", items:[{exercise:"Back squat", sets:3, reps:"5"}]}]}).invalid, /isn't in that workout/);
  // Rest alone is a real change and is shown.
  const rest = edit(plan(), {scope:"program", days:[{day:"monday", mode:"update", items:[{exercise:"Barbell curl", rest:45}]}]});
  assert.equal(day(rest.next).items[3].rest, 45); assert.match(rest.rows[0].after, /rest 45 s/);
});

test("update pairs lifts already on the day, takes them apart, and never leaves half a superset", () => {
  const paired = edit(plan(), {scope:"program", days:[{day:"monday", mode:"update", items:[{exercise:"Barbell bench press", group:"A"}, {exercise:"Barbell curl", group:"A"}]}]});
  assert.equal(paired.invalid, undefined, paired.invalid);
  assert.deepEqual(names(day(paired.next)).slice(1, 4), ["Barbell bench press", "Barbell curl", "Barbell bent-over row"], "moved together");
  assert.deepEqual(day(paired.next).items.slice(1, 3).map(i => i.rest), [0, 180]);
  const apart = edit(paired.next, {scope:"program", days:[{day:"monday", mode:"update", items:[{exercise:"Barbell bench press", group:""}]}]});
  assert.ok(day(apart.next).items.every(i => !i.group && (i.kind !== "acc" && i.kind !== "main" || i.rest > 0)));
  const more = edit(paired.next, {scope:"program", days:[{day:"monday", mode:"append", items:[{exercise:"Push-up", sets:3, reps:"10", group:"A"}, {exercise:"Lateral raise (dumbbell)", sets:3, reps:"12", group:"A"}]}]});
  assert.equal(more.invalid, undefined, more.invalid);
  assert.deepEqual(day(more.next).items.filter(i => i.group).map(i => i.group), ["A", "A", "B", "B"], "a new superset never joins an old one");
});

test("a section is replaced or removed on its own", () => {
  const r = edit(plan(), {scope:"program", days:[{day:"monday", section:"accessory", items:[{exercise:"Lat pulldown (wide grip)", sets:3, reps:"12"}]}, {day:"monday", section:"cardio", items:[]}]});
  assert.equal(r.invalid, undefined, r.invalid);
  assert.deepEqual(names(day(r.next)), ["Warm-up", "Barbell bench press", "Lat pulldown (wide grip)", "Cool-down"]);
  assert.equal(day(r.next).name, "Upper");
  const warm = edit(plan(), {scope:"program", days:[{day:"monday", section:"cooldown", items:[]}, {day:"wednesday", section:"warmup", items:[{exercise:"Treadmill walk", minutes:8}]}]});
  assert.equal(names(day(warm.next)).at(-1), "Spin bike — steady"); assert.equal(day(warm.next, 2, 3).items[0].kind, "warmup");
  assert.match(edit(plan(), {scope:"program", days:[{day:"wednesday", section:"main", items:[]}]}).invalid, /at least one exercise/);
});

test("easier and harder weeks keep warm-up, drop and AMRAP sets", () => {
  const p = plan(), item = day(p).items[1];
  C.storeSetTargets(item, [{t:"w", r:"5", w:"95"}, {t:"n", r:"5"}, {t:"n", r:"5"}, {t:"d", r:"10"}, {t:"a", r:""}]);
  const types = dir => C.startingSetRows(day(C.planIntensity(p, {direction:dir, scope:"program", currentWeek:2}, LIB).next).items[1]).map(x => x.t).join("");
  assert.equal(types("harder"), "wnnnda");
  day(p).items[1].kind = "acc"; // an accessory may drop to one ordinary set; a main lift keeps two
  assert.equal(types("easier"), "wnda");
});

test("hands-free follows a circuit round by round", () => {
  const ex = n => ({uid:n, group:"A", kind:"strength", sets:[1, 2].map(i => ({id:n + i, t:"n", done:false}))}), w = ["a", "b", "c"].map(ex), seen = [];
  for (let at = 1; at <= 6; at++) { const n = G.resolvePairedGuidedSet(w, 0); seen.push(w[n.ei].sets[n.si].id); Object.assign(w[n.ei].sets[n.si], {done:true, at}); }
  assert.deepEqual(seen, ["a1", "b1", "c1", "a2", "b2", "c2"]);
});

test("instructions always arrive whole; only data is shortened, at a line, and it says so", () => {
  const rules = ["R".repeat(9000), "TOOLS " + "t".repeat(9000)], long = Array.from({length:4000}, (_, i) => `session ${i}`).join("\n");
  const out = U.fitPrompt(rules, ["state", long, "last"], 24000);
  assert.ok(out.length <= 24000 && out.startsWith(rules.join("\n") + "\nstate\n"));
  assert.match(out, /Shortened to fit/);
  for (const line of out.split("\n").filter(l => l.startsWith("session"))) assert.match(line, /^session \d+$/);
  assert.ok(out.length > 23900, "the room is used");
  const server = fs.readFileSync(path.join(__dirname, "../server.js"), "utf8");
  assert.match(server, /slice\(0, b\.task === "coach" \? COACH_LIMITS\.system : 20000\)/); assert.match(server, /slice\(0, COACH_LIMITS\.message\)/);
  const small = JSON.parse(U.fitJson({name:"x", sessions:Array.from({length:500}, (_, i) => ({i, note:"n".repeat(40)}))}, 3000));
  assert.equal(small.sessions[0].i, 0); assert.equal(small.omitted, 500 - small.sessions.length);
});

test("the history summary uses every workout and only what was recorded", () => {
  const now = Date.UTC(2026, 11, 28, 17), D = 864e5, sessions = [];
  const add = (daysAgo, w, extra = {}) => sessions.push({id:"s" + daysAgo, start:now - daysAgo * D, end:now - daysAgo * D + 50 * 6e4, programId:"old", workoutNote:"private words", exercises:[
    {exId:"bench", name:"Bench", kind:"strength", sets:[{t:"w", w:"45", u:"lb", r:"10", done:true}, {t:"n", w:String(w), u:"lb", r:"5", rpe:"8", done:true}, {t:"n", w:"500", u:"lb", r:"5", done:false}], ...extra}]});
  for (let d = 700, w = 100; d > 600; d -= 7, w += 5) add(d, w);
  for (let d = 80; d >= 3; d -= 7) add(d, 180);
  add(2, 180, {skipped:"pain", sets:[]});
  const h = I.buildAthleteHistory({sessions, units:"lb", now, muscleOf:() => "chest", planName:() => "Old plan"});
  assert.equal(h.workouts, sessions.length); assert.equal(h.longestGaps[0].days, 522);
  const bench = h.lifts[0];
  assert.equal(bench.firstEstMax, Math.round(100 * (1 + 5 / 30))); assert.equal(bench.bestSet, "180 lb x 5", "an unfinished set is never a record");
  assert.ok(bench.bestPhase.gainPct > 5 && bench.painReports === 1); assert.deepEqual(h.careWith[0], {name:"Bench", painReports:1, skipped:1});
  assert.equal(h.plansFollowed[0].name, "Old plan"); assert.ok(!JSON.stringify(h).includes("private words"));
  assert.deepEqual(I.buildAthleteHistory({sessions:[], now}), {recorded:false, note:"no workouts are saved yet"});
});
