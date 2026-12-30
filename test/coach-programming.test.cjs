// The trainer's check on what Coach builds (owner, 2026-12-28: "I was trying to change chest day and it tried to put in
// another exercise that I was already doing"), and live voice getting the same abilities within the voice service's limit.
"use strict";
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path");
global.window = globalThis; eval(fs.readFileSync(require.resolve("../public/data.js"), "utf8")); delete global.window;
const Q = require("../public/builder-quality.js"), {startCoachCall} = require("../live-coach.js"), U = require("../public/coach-unified-tools.js");
const slug = s => String(s).toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const LIB = globalThis.RW.EX_RAW.map(([n, m, s, e, p]) => ({id:slug(n), n, m, s, e, p})), by = new Map(LIB.map(x => [x.id, x])), lookup = id => by.get(id) || null;
const L = (n, kind = "acc", sets = 3, reps = "10", extra = {}) => { assert.ok(by.has(slug(n)), n); return {exId:slug(n), ex:n, kind, sets, reps, rest:90, ...extra}; };
const week = days => [{name:"Base", weeks:[1, 2, 3, 4], days}];
const chest = () => ({dow:1, name:"Chest", items:[L("Barbell bench press", "main", 4, "6"), L("Incline dumbbell press"), L("Cable fly (mid)")]});
const back = () => ({dow:3, name:"Back", items:[L("Barbell bent-over row", "main", 4, "8"), L("Lat pulldown (wide grip)"), L("Pec deck (machine)")]});
const check = (after, ctx = {}, cfg = {goal:"muscle", experience:"intermediate", minutes:60}) => Q.coachReview(week([chest(), back()]), week(after), cfg, {lookup, candidates:LIB, days:[1], ...ctx});

test("owner's chest day: an exercise already in the plan comes back with real alternatives", () => {
  const same = chest(); same.items[2] = L("Incline dumbbell press");
  const twice = check([same, back()]);
  assert.match(twice[0].text, /Incline dumbbell press is already in Chest/);
  assert.ok(twice[0].tryInstead.length >= 3);
  for (const n of twice[0].tryInstead) { const x = by.get(slug(n)); assert.equal(x.m, "chest"); assert.ok(![...same.items, ...back().items].some(i => i.exId === x.id), n + " isn't in the plan"); }
  const other = chest(); other.items[2] = L("Pec deck (machine)");
  assert.match(check([other, back()])[0].text, /already in this plan on Back/);
  assert.deepEqual(check([other, back()], {named:new Set([slug("Pec deck (machine)")])}), [], "what they asked for by name is their choice");
  const good = chest(); good.items[2] = L("High-to-low cable fly");
  assert.deepEqual(check([good, back()]), []);
});
// Real-AI run 5: the AI picked a chest dip and the check talked it into a second incline press.
test("good choices pass, and no medicine-ball throws are suggested for a press", () => {
  const with_ = f => { const d = chest(); f(d.items); return check([d, back()]); };
  assert.deepEqual(with_(i => { i[1] = L("Chest dip"); }), []);
  assert.deepEqual(with_(i => i.push(L("Chest dip"))), []);
  assert.deepEqual(with_(i => i.push(L("Low-to-high cable fly", "acc", 2))), []);
  assert.deepEqual(with_(i => { i[0] = L("Paused bench press", "main", 4, "6"); }), []);
  assert.match(with_(i => i.push(L("Dumbbell lateral raise")))[0].text, /chest day and Dumbbell lateral raise trains shoulders/);
  const copy = with_(i => i.push(L("Decline dumbbell press")))[0];
  assert.match(copy.text, /nearly the same movement/); assert.ok(!copy.tryInstead.includes("Medicine ball chest pass") && copy.tryInstead.includes("Chest dip"), String(copy.tryInstead));
});
test("near-copies, painful lifts, overlong and overstuffed days are caught; old problems aren't blamed on the change", () => {
  const twin = chest(); twin.items.push(L("Dumbbell bench press"), L("Machine chest press"));
  assert.ok(check([twin, back()]).some(i => /nearly the same movement/.test(i.text)));
  const sore = chest(); sore.items[1] = L("Incline barbell bench press");
  assert.match(check([sore, back()], {careful:new Set([slug("Incline barbell bench press")])})[0].text, /hurt or been kept out/);
  const huge = chest(); huge.items[0].sets = 6; huge.items[1].sets = 5; huge.items[2].sets = 5;
  assert.ok(check([huge, back()]).some(i => /16 hard sets for chest/.test(i.text)));
  assert.ok(check([huge, back()], {estMinutes:d => d.items.reduce((t, i) => t + i.sets * 5, 0)}).some(i => /they have 60/.test(i.text)));
  const messy = [{...chest(), items:[...chest().items, L("Cable fly (mid)")]}, back()];
  const now = JSON.parse(JSON.stringify(messy)); now[1].items[1].sets = 4;
  assert.deepEqual(Q.coachReview(week(messy), week(now), {goal:"muscle"}, {lookup, candidates:LIB, days:[3]}), []);
});
test("a new plan is judged against the goal", () => {
  const bad = [{dow:1, name:"Push day", items:[L("Barbell bench press", "main", 5, "12"), L("Dumbbell bench press"), L("Incline dumbbell press")]}, {dow:3, name:"Arms", items:[L("Barbell curl"), L("Cable triceps pressdown (rope)")]}, {dow:5, name:"Shoulders", items:[L("Seated dumbbell shoulder press"), L("Dumbbell lateral raise")]}];
  const strength = Q.coachReview([], week(bad), {goal:"strength", experience:"intermediate", minutes:60}, {lookup, candidates:LIB, brandNew:true}).map(i => i.key);
  for (const k of ["goal-heavy", "balance", "lower"]) assert.ok(strength.includes(k), k + " " + strength);
  assert.ok(Q.coachReview([], week(bad), {goal:"muscle", experience:"intermediate"}, {lookup, candidates:LIB, brandNew:true}).some(i => /back would get 0 hard sets/.test(i.text)));
  const good = [
    {dow:1, name:"Upper A", items:[L("Barbell bench press", "main", 4, "5"), L("Barbell bent-over row", "main", 4, "6"), L("Incline dumbbell press"), L("Lat pulldown (wide grip)"), L("Barbell curl")]},
    {dow:2, name:"Lower A", items:[L("Back squat", "main", 4, "5"), L("Romanian deadlift (barbell)", "acc", 3, "8"), L("Leg extension (machine)"), L("Standing calf raise (machine)")]},
    {dow:4, name:"Upper B", items:[L("Standing overhead press (barbell)", "main", 4, "5"), L("Pull-up", "main", 4, "6"), L("Cable fly (mid)"), L("Seated cable row"), L("Cable triceps pressdown (rope)")]},
    {dow:5, name:"Lower B", items:[L("Conventional deadlift", "main", 3, "5"), L("Leg press — standard stance"), L("Lying leg curl (machine)"), L("Front plank", "acc", 3, "45 s")]}];
  assert.deepEqual(Q.coachReview([], week(good), {goal:"strength", experience:"intermediate", minutes:75}, {lookup, candidates:LIB, brandNew:true}).map(i => i.key), []);
});
test("Coach chooses from exercises sorted by purpose, without the ones already in the plan", () => {
  const menu = Q.exerciseMenu(LIB, new Set([slug("Barbell bench press")]));
  assert.match(menu, /^Chest, flat press: /); assert.ok(!menu.includes("Barbell bench press;")); assert.match(menu, /\nBack, row: /);
  assert.match(Q.coachStandard({goal:"powerlifting"}), /Goal is strength/); assert.match(Q.coachStandard({goal:"muscle"}), /10 or more hard sets/);
  assert.match(Q.weekAtAGlance(week([chest(), back()])[0], lookup), /chest 13/);
});
test("live voice: every tool and structure, within the voice service's size limit, however long the history", async () => {
  const session = async context => { let s; await startCoachCall({name:"openai", key:"k"}, {sdp:"v=0\r\nm=audio 9 x\r\n", context, style:"motivational", voice:"marin", changes:true, setCapture:true, unifiedTools:true}, async (_u, r) => { s = JSON.parse(r.body.get("session")); return new Response("v=0\r\nm=audio 1 x\r\n"); }); return s; };
  const s = await session("GUIDE first line\n" + Array.from({length:3000}, (_, i) => `{"date":"2026-12-${i}","sets":[["199","lb","8","8",null,null]]}`).join("\n") + "\nLAST");
  const names = s.tools.map(t => t.name);
  // beyondrep_review is typed-only: by voice a spoken yes or no to the review already answers the card.
  for (const t of U.UNIFIED_REALTIME_TOOLS) if (t.name !== "beyondrep_review") assert.ok(names.includes(t.name), t.name);
  assert.ok(!names.includes("beyondrep_review"));
  const edit = JSON.stringify(s.tools.find(t => t.name === "beyondrep_plan_edit"));
  for (const word of ["group", "tempo", "setList", "amrap", "section", "update"]) assert.ok(edit.includes(word), word);
  for (const t of s.tools) { const full = U.UNIFIED_REALTIME_TOOLS.find(x => x.name === t.name); if (full) assert.deepEqual(Object.keys(t.parameters.properties), Object.keys(full.parameters.properties).filter(k => k !== "consent"), t.name); } // agreement by voice is their exact words in "agreed"
  const count = t => (t.match(/[A-Za-z]{1,8}|\d{1,3}|[^\sA-Za-z\d]{1,2}/g) || []).length;
  assert.ok(count(JSON.stringify(s.tools)) * 0.83 + count(s.instructions) < 16000, "instructions and tools stay under 16,384 tokens");
  assert.match(s.instructions, /GUIDE first line/); assert.match(s.instructions, /Shortened to fit/); assert.doesNotMatch(s.instructions, /LAST/); assert.doesNotMatch(s.instructions, /\u0000/);
  assert.match(s.instructions, /Go straight to the tool/); assert.equal(s.max_output_tokens, 4096);
});

test("a prescription written the way coaches write it is understood, not turned away", () => {
  const A = require("../public/coach-actions.js"), lib = [{id:"dumbbell-split-squat", n:"Dumbbell split squat", m:"quads", p:"lunge"}, {id:"back-squat", n:"Back squat", m:"quads", p:"squat"}];
  const reps = r => { const x = A.planCreate({name:"T", weeks:4, days:[{day:"Friday", name:"L", items:[{exercise:"Dumbbell split squat", sets:3, reps:r, rest:60}]}]}, lib, {}); return x.program?.blocks?.[0]?.days?.[0]?.items?.[0]?.reps ?? x.rejected?.[0] ?? x.invalid; };
  for (const [said, kept] of [["8 each leg", "8 each side"], ["8-10 per side", "8–10 each side"], ["8/leg", "8 each side"], ["10 to 12", "10–12"], ["8 reps", "8"], ["30 seconds", "30 s"], ["30 sec each side", "30 s each side"], ["8–12", "8–12"], ["5 min", "5 min"]])
    assert.strictEqual(reps(said), kept, said);
  for (const bad of ["lots", "8 – 10 – 12"]) assert.match(String(reps(bad)), /sets/, bad);
  assert.match(reps("AMRAP"), /setTargets/);
});

test("the full week distinguishes moving bench work from multiplying it, including later phases",()=>{
  const block=(weekNo,counts)=>({weeks:[weekNo],days:counts.map((sets,dow)=>({dow,name:"Day "+dow,items:[L("Barbell bench press","main",sets,"3")]}))});
  const saved=[block(1,[4,4]),block(2,[4,4])], original=JSON.stringify(saved);
  const issues=counts=>Q.coachReview(saved,[saved[0],block(2,counts)],{goal:"powerlifting"},{lookup,named:new Set(["barbell-bench-press"])});
  const jump=issues([4,3,3,4,3,3,3]).find(i=>i.key.startsWith("frequency-"));
  assert.ok(jump);
  assert.match(jump.text,/8 sets.*2 days.*23 sets.*7 days/);
  assert.ok(!issues([2,1,1,1,1,1,1]).some(i=>i.key.startsWith("frequency-")));
  assert.match(Q.weekAtAGlance(saved[0],lookup),/Barbell bench press.*8 sets.*2 days/);
  assert.equal(JSON.stringify(saved),original);
});

test("a compact session has no hidden 15 percent allowance and later blocks are checked",()=>{
  const old={...chest(),dow:1}, longer={...chest(),dow:1,items:[...old.items,L("Chest dip","acc",1)]};
  const base={weeks:[1],days:[old]}, now={weeks:[2],days:[longer]};
  const opts={lookup,estMinutes:d=>d.items.length>3?22:20};
  const results=Q.coachReview([base,{...base,weeks:[2]}],[base,now],{minutes:20},opts);
  assert.ok(results.some(i=>i.key.startsWith("time-")&&/22 minutes.*20/.test(i.text)));
  assert.ok(!Q.coachReview([now],[now],{minutes:20},opts).some(i=>i.key.startsWith("time-")));
});
