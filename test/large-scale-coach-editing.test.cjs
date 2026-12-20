const test = require("node:test");
const assert = require("node:assert/strict");

global.window = global;
require("../public/data.js");
const C = require("../public/coach-actions.js");
const WL = require("../public/workout-library.js");

const LIB = RW.EX_RAW.map(([n, m, s, e, p, d, r]) => ({
  id: n.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""),
  n, m, s, p, e, d, r,
}));

function big12WeekProgram() {
  const prog = WL.materializeProgram("lib_hyp-ul-4", { customName: "12-Week Upper/Lower" });
  prog.weeksTotal = 12;
  prog.blocks = [
    { ...prog.blocks[0], name: "Weeks 1–6", weeks: [1, 2, 3, 4, 5, 6], days: JSON.parse(JSON.stringify(prog.blocks[0].days)) },
    { ...prog.blocks[0], name: "Weeks 7–12", weeks: [7, 8, 9, 10, 11, 12], days: JSON.parse(JSON.stringify(prog.blocks[0].days)) },
  ];
  for (const b of prog.blocks) {
    for (const d of b.days) {
      for (const it of d.items) {
        if (it.kind === "warmup") continue;
        const found = LIB.find(x => x.n.toLowerCase() === it.ex.toLowerCase());
        if (found) it.exId = found.id;
      }
      d.items.push({ exId: "outdoor-run", ex: "Outdoor run", kind: "cardio", sets: 1, reps: "15 min", rest: 0, load: "" });
      d.items.push({ exId: "front-plank", ex: "Front plank", kind: "acc", sets: 3, reps: "30 s", rest: 45, load: "" });
    }
  }
  return prog;
}

test("applyLargeScaleOperations scales cleanly across 5, 10, 25, 50, and 100+ operations without truncation or source mutation", () => {
  const p = big12WeekProgram();
  const snap = JSON.stringify(p);
  for (const count of [5, 10, 25, 50, 110]) {
    const ops = Array.from({ length: count }, (_, i) => ({
      op: "prescribe",
      exercise: "Barbell bench press",
      sets: 3 + (i % 2),
      reps: "8",
    }));
    const res = C.applyLargeScaleOperations(p, { scope: "program", title: `${count}-op batch`, operations: ops }, { currentWeek: 1 }, LIB);
    assert.ok(res.next, `Expected ${count}-op batch to succeed`);
    assert.equal(res.rejected.length, 0);
    assert.equal(JSON.stringify(p), snap, "Source program must never be mutated");
  }
});

test("Bulk natural-language commands transform 100+ prescriptions and handle restriction-wide edits", () => {
  const p = big12WeekProgram();
  // Add a 3rd block so total prescriptions across blocks exceed 100
  p.blocks.push({ ...JSON.parse(JSON.stringify(p.blocks[0])), name: "Weeks 13–18", weeks: [13, 14, 15, 16, 17, 18] });
  p.weeksTotal = 18;

  const resEq = C.parseBulkProgramRequest("Replace all barbell exercises with dumbbell alternatives", p, { currentWeek: 1 }, LIB);
  assert.ok(resEq?.next);
  assert.ok(resEq.affectedCount >= 6, `Expected multiple barbell replacements, got ${resEq.affectedCount}`);
  for (const b of resEq.next.blocks) {
    for (const d of b.days) {
      assert.ok(!d.items.some(it => /barbell bench|back squat|bent-over row|overhead press/i.test(it.ex)), "Barbell lifts should be replaced");
    }
  }

  const resSets = C.parseBulkProgramRequest("Change every exercise to two sets", p, { currentWeek: 1 }, LIB);
  assert.ok(resSets?.next && resSets.affectedCount >= 50, `Expected 50+ set updates across 3 blocks, got ${resSets?.affectedCount}`);

  const resShoulder = C.parseBulkProgramRequest("Remove exercises that aggravate my shoulders", p, { currentWeek: 1 }, LIB);
  assert.ok(resShoulder?.next && resShoulder.affectedCount >= 3);

  const resPlank = C.parseBulkProgramRequest("Change every timed plank to 45 seconds", p, { currentWeek: 1 }, LIB);
  assert.ok(resPlank?.next);
  for (const b of resPlank.next.blocks) {
    for (const d of b.days) {
      for (const it of d.items) {
        if (/plank/i.test(it.ex)) assert.equal(it.reps, "45 s");
      }
    }
  }

  const resVol = C.parseBulkProgramRequest("Reduce my overall training volume by 20%", p, { currentWeek: 1 }, LIB);
  assert.ok(resVol?.next && resVol.affectedCount >= 10);

  const resRest = C.parseBulkProgramRequest("Increase rest periods for all compound lifts", p, { currentWeek: 1 }, LIB);
  assert.ok(resRest?.next && resRest.affectedCount >= 4);

  const resOutdoor = C.parseBulkProgramRequest("Remove every outdoor exercise from my program", p, { currentWeek: 1 }, LIB);
  assert.ok(resOutdoor?.next);
  for (const b of resOutdoor.next.blocks) {
    for (const d of b.days) {
      assert.ok(!d.items.some(it => /outdoor/i.test(it.ex)));
    }
  }
});

test("Complex multi-instruction restructuring executes atomically with temporary vs permanent scope", () => {
  const p = big12WeekProgram();
  const res = C.parseBulkProgramRequest(
    "Replace all barbell exercises with machines, add 20 minutes of cardio twice a week, remove outdoor exercises, and keep every workout under 60 minutes",
    p,
    { currentWeek: 1 },
    LIB
  );
  assert.ok(res?.next, "Expected multi-instruction restructuring to succeed");
  assert.equal(res.scope, "program");

  const weekOnly = C.parseBulkProgramRequest("Change every exercise to 2 sets this week", p, { currentWeek: 1 }, LIB);
  assert.ok(weekOnly?.next);
  assert.equal(weekOnly.scope, "week");

  const kept = C.parseBulkProgramRequest("Replace all barbell exercises with machines, and keep my Barbell bench press", p, { currentWeek: 1 }, LIB);
  assert.ok(kept?.next);
  const allNames = kept.next.blocks.flatMap(b => b.days.flatMap(d => d.items.map(i => i.ex)));
  assert.ok(allNames.includes("Barbell bench press"), "Explicitly excluded Barbell bench press must be kept");
  assert.ok(!allNames.includes("Back squat"), "Other barbell lifts should be replaced");

  const fs = require("node:fs");
  const path = require("node:path");
  const appSrc = fs.readFileSync(path.join(__dirname, "..", "public", "app.js"), "utf8");
  assert.ok(appSrc.includes("if(!waiting&&await handleCoachLibraryRequest(q))return;"), "handleCoachLibraryRequest must run for voice/tool coachRunCommand parity");
});

test("a rest said for the whole plan sets or shifts every lift's rest, a kind of lift, or next week only", () => {
  const p = big12WeekProgram();
  const snap = JSON.stringify(p);
  const rests = (next, pick = () => true) => next.blocks.flatMap(b => b.days.flatMap(d => d.items.filter(i => i.kind !== "warmup" && pick(i)).map(i => i.rest)));
  const all = C.parseBulkProgramRequest("Make all my rest periods 90 seconds", p, { currentWeek: 1 }, LIB);
  assert.equal(all.title, "Rest 1.5 min on every exercise");
  assert.ok(rests(all.next, i => i.kind !== "cardio").every(r => r === 90));
  assert.ok(rests(all.next, i => i.kind === "cardio").every(r => r === 0), "cardio keeps its own recovery");
  const main = C.parseBulkProgramRequest("set the rest on my compound lifts to 3 minutes", p, { currentWeek: 1 }, LIB);
  assert.equal(main.title, "Rest 3 min on your main lifts");
  assert.ok(rests(main.next, i => i.kind === "main").every(r => r === 180));
  assert.deepEqual(rests(main.next, i => i.kind !== "main"), rests(p, i => i.kind !== "main"));
  const acc = C.parseBulkProgramRequest("give every accessory 45 seconds of rest", p, { currentWeek: 1 }, LIB);
  assert.ok(rests(acc.next, i => i.kind === "acc").every(r => r === 45));
  const more = C.parseBulkProgramRequest("add 30 seconds of rest to every exercise", p, { currentWeek: 1 }, LIB);
  assert.equal(more.title, "30 s more rest on every exercise");
  assert.equal(more.next.blocks[0].days[0].items.find(i => i.ex === "Front plank").rest, 75);
  const less = C.parseBulkProgramRequest("cut all my rests by 15 seconds", p, { currentWeek: 1 }, LIB);
  assert.equal(less.next.blocks[0].days[0].items.find(i => i.ex === "Front plank").rest, 30);
  const next = C.parseBulkProgramRequest("make my rest periods 2 minutes next week", p, { currentWeek: 3 }, LIB);
  assert.equal(next.scope, "week");
  assert.equal(next.week, 4);
  const long = C.parseBulkProgramRequest("make all my rest periods 8 minutes", p, { currentWeek: 1 }, LIB);
  const longer = C.parseBulkProgramRequest("add 30 seconds of rest to every exercise", long.next, { currentWeek: 1 }, LIB);
  assert.ok(rests(longer.next, i => i.kind !== "cardio").every(r => r === 510), "more rest never shortens a long rest");
  const top = C.parseBulkProgramRequest("make all my rest periods 10 minutes", p, { currentWeek: 1 }, LIB);
  assert.equal(C.parseBulkProgramRequest("add 30 seconds of rest to every exercise", top.next, { currentWeek: 1 }, LIB).next, null, "a rest at the ceiling stays");
  const superset = JSON.parse(snap);
  Object.assign(superset.blocks[0].days[0].items[1], { group: "A", rest: 0 });
  const grouped = C.parseBulkProgramRequest("make all my rest periods 90 seconds", superset, { currentWeek: 1 }, LIB);
  assert.equal(grouped.next.blocks[0].days[0].items[1].rest, 0, "a superset's zero rest into its partner stays zero");
  for (const q of ["set my rest to 2 minutes", "set my default rest to 90 seconds", "make all my rest periods 20 minutes", "set rest between sets to 90 seconds", "give my squats 2 minutes of rest", "make my rest timer 90 seconds for all exercises"])
    assert.equal(C.parseBulkProgramRequest(q, p, { currentWeek: 1 }, LIB), null, q);
  assert.equal(JSON.stringify(p), snap, "the source plan is never changed");
});

test("an equipment swap said as lifts, versions or without “all” changes every lift of that kind", () => {
  const p = big12WeekProgram();
  const barbell = (next) => next.blocks.flatMap(b => b.days.flatMap(d => d.items.filter(i => /^barbell/i.test(i.ex)).map(i => i.ex)));
  assert.ok(barbell(p).length > 0);
  for (const q of ["replace all my barbell lifts with dumbbells", "swap every barbell exercise for dumbbell versions", "replace barbell exercises with dumbbells", "change all my barbell lifts to dumbbell"]) {
    const res = C.parseBulkProgramRequest(q, p, { currentWeek: 1 }, LIB);
    assert.equal(res?.title, "Swap barbell lifts for dumbbell versions", q);
    assert.ok(res.affectedCount >= 6, q);
  }
  const week = C.parseBulkProgramRequest("replace all my barbell lifts with dumbbells next week", p, { currentWeek: 2 }, LIB);
  assert.equal(week.scope, "week");
  assert.equal(week.week, 3);
  assert.equal(C.parseBulkProgramRequest("replace my barbell bench with dumbbells", p, { currentWeek: 1 }, LIB), null);
});

test("cardio said after or at the end of every workout goes in every workout, and a change by an amount next week stays relative", () => {
  const p = big12WeekProgram();
  for (const d of p.blocks.flatMap(b => b.days)) d.items = d.items.filter(i => i.kind !== "cardio");
  const days = p.blocks[0].days.length;
  for (const q of ["add 5 minutes of cardio after every workout", "add 10 minutes of cardio to the end of every workout", "add 10 minutes of cardio to every workout"]) {
    const res = C.parseBulkProgramRequest(q, p, { currentWeek: 1 }, LIB);
    assert.match(res.title, /to every workout$/, q);
    assert.equal(res.next.blocks[0].days.filter(d => d.items.some(i => i.kind === "cardio")).length, days, q);
  }
  assert.equal(C.parseBulkProgramRequest("add 20 minutes of cardio twice a week", p, { currentWeek: 1 }, LIB).title, "Add 20 min of cardio to 2 workouts a week");
  assert.deepEqual(C.parseRelativeLoad("lower squats by 10% next week"), { exercise: "squats", percent: -10, scope: "week", nextWeek: true });
  assert.deepEqual(C.parseRelativeLoad("add 2 reps to bench this week"), { exercise: "bench", repDelta: 2, scope: "week" });
  assert.equal(C.parseScopedPrescription("lower squats by 10 lb next week"), null);
  assert.equal(C.parseScopedPrescription("drop squats to 200 lb next week").changes.load, "200 lb");
});

test("all cardio or every plank comes out of the plan, but a day never loses its last exercise", () => {
  const p = big12WeekProgram();
  const res = C.parseBulkProgramRequest("remove all cardio from my plan", p, { currentWeek: 1 }, LIB);
  assert.equal(res.title, "Remove cardio from your workouts");
  assert.ok(res.next.blocks.every(b => b.days.every(d => !d.items.some(i => i.kind === "cardio"))));
  const planks = C.parseBulkProgramRequest("take every plank out of my workouts", p, { currentWeek: 1 }, LIB);
  assert.ok(planks.next.blocks.every(b => b.days.every(d => !d.items.some(i => /plank/i.test(i.ex)))));
  const cardioDay = JSON.parse(JSON.stringify(p));
  cardioDay.blocks.forEach(b => b.days.push({ dow: 0, name: "Easy cardio", items: [{ exId: "outdoor-run", ex: "Outdoor run", kind: "cardio", sets: 1, reps: "30 min", rest: 0, load: "" }] }));
  const kept = C.parseBulkProgramRequest("remove all cardio from my plan", cardioDay, { currentWeek: 1 }, LIB);
  assert.ok(kept.next.blocks.every(b => b.days.find(d => d.name === "Easy cardio").items.length === 1), "a cardio-only day keeps its cardio");
  assert.equal(C.parseBulkProgramRequest("remove cardio", p, { currentWeek: 1 }, LIB), null);
});

test("an exercise added to or taken out of every workout changes each planned day, never a cardio-only day", () => {
  const p = big12WeekProgram();
  p.blocks.forEach(b => b.days.push({ dow: 0, name: "Easy cardio", items: [{ exId: "outdoor-run", ex: "Outdoor run", kind: "cardio", sets: 1, reps: "30 min", rest: 0, load: "" }] }));
  const add = C.parseExerciseListChange("add face pulls to every workout");
  assert.deepEqual([add.action, add.dow, add.scope, add.everyDay], ["add", null, "program", true]);
  const face = LIB.find(x => x.id === "face-pull-cable") || C.matchExercise("face pulls", LIB);
  const plan = C.planExerciseListChange(p, { action: "add", exId: face.id, dow: null, scope: "program", currentWeek: 1, everyDay: true }, LIB);
  assert.ok(plan.next.blocks.every(b => b.days.every(d => d.name === "Easy cardio" ? !d.items.some(i => i.exId === face.id) : d.items.some(i => i.exId === face.id))));
  assert.ok(C.planExerciseListChange(p, { action: "add", exId: face.id, dow: null, scope: "program", currentWeek: 1 }, LIB).invalid, "without every workout a day is still needed");
  const remove = C.parseExerciseListChange("take the front plank out of every workout");
  assert.deepEqual([remove.action, remove.exercise, remove.scope], ["remove", "front plank", "program"]);
});

test("two lifts become a superset in each day that has both, and come back apart", () => {
  const p = big12WeekProgram();
  const day = p.blocks[0].days.find(d => d.items.some(i => i.ex === "Front plank") && d.items.filter(i => i.kind === "acc").length >= 2);
  const [x, y] = day.items.filter(i => i.kind === "acc" && i.exId !== "front-plank" && !i.group);
  assert.deepEqual(C.parseSuperset("superset curls with triceps pushdowns every week"), { action: "pair", exercise: "curls", other: "triceps pushdowns", dow: null, scope: "program" });
  assert.equal(C.parseSuperset("stop supersetting curls and pushdowns this week").action, "unpair");
  assert.equal(C.parseSuperset("make curls and pushdowns a superset on friday").dow, 5);
  assert.equal(C.parseSuperset("should I superset curls and pushdowns?"), null);
  const paired = C.planSuperset(p, { action: "pair", exId: y.exId, otherId: x.exId, scope: "program", currentWeek: 1 }, LIB);
  const after = paired.next.blocks[0].days.find(d => d.name === day.name && d.dow === day.dow).items;
  const i = after.findIndex(it => it.exId === y.exId);
  assert.equal(after[i + 1].exId, x.exId, "the second lift moves right after the first");
  assert.ok(after[i].group && after[i].group === after[i + 1].group);
  assert.equal(after[i].rest, 0);
  assert.equal(after[i + 1].rest, Math.max(Number(x.rest) || 0, Number(y.rest) || 0));
  assert.match(C.planSuperset(paired.next, { action: "pair", exId: y.exId, otherId: x.exId, scope: "program", currentWeek: 1 }, LIB).invalid, /already a superset/);
  const apart = C.planSuperset(paired.next, { action: "unpair", exId: y.exId, otherId: x.exId, scope: "program", currentWeek: 1 }, LIB);
  const back = apart.next.blocks[0].days.find(d => d.name === day.name && d.dow === day.dow).items;
  assert.ok(back.every(it => !it.group));
  assert.ok(back.find(it => it.exId === y.exId).rest > 0, "the first lift gets its own rest again");
  assert.match(C.planSuperset(p, { action: "unpair", exId: y.exId, otherId: x.exId, scope: "program", currentWeek: 1 }, LIB).invalid, /aren’t a superset/);
  const reversed = C.planSuperset(paired.next, { action: "unpair", exId: x.exId, otherId: y.exId, scope: "program", currentWeek: 1 }, LIB);
  const again = reversed.next.blocks[0].days.find(d => d.name === day.name && d.dow === day.dow).items;
  const pairRest = Math.max(Number(x.rest) || 0, Number(y.rest) || 0);
  assert.equal(again.find(it => it.exId === y.exId).rest, pairRest, "named in the other order, the first lift still gets the pair's rest");
  assert.equal(again.find(it => it.exId === x.exId).rest, pairRest);
});

test("two planned lifts trade places, and the end of the workout reads as last", () => {
  const p = big12WeekProgram();
  const day = p.blocks[0].days[0];
  const [x, y] = day.items.filter(i => i.kind !== "warmup");
  assert.deepEqual(C.parseExerciseOrder("swap the order of squats and lunges every week"), { exercise: "squats", where: "swap", other: "lunges", dow: null, scope: "program" });
  assert.equal(C.parseExerciseOrder("flip bench and rows on monday").dow, 1);
  assert.equal(C.parseExerciseOrder("move squats to the end of the workout every week").where, "last");
  assert.equal(C.parseExerciseOrder("swap squats for lunges"), null);
  const plan = C.planExerciseOrder(p, { exId: x.exId, where: "swap", otherId: y.exId, scope: "program", currentWeek: 1 }, LIB);
  const after = plan.next.blocks[0].days[0].items, ix = day.items.indexOf(x), iy = day.items.indexOf(y);
  assert.equal(after[ix].exId, y.exId);
  assert.equal(after[iy].exId, x.exId);
  assert.equal(after.length, day.items.length);
});
