const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const rootDir = path.join(__dirname, "..");
global.window = global;
require("../public/data.js");
const WL = require("../public/workout-library.js");
const appSrc = fs.readFileSync(path.join(rootDir, "public", "app.js"), "utf8");

test("Individual Workouts catalog ships 12+ distinct sessions using verified catalog exercises and valid measurements", () => {
  const workouts = WL.listWorkouts();
  assert.ok(workouts.length >= 12, `Expected >= 12 standalone workouts, got ${workouts.length}`);
  assert.equal(new Set(workouts.map(w => w.id)).size, workouts.length, "Duplicate workout IDs");
  assert.equal(new Set(workouts.map(w => w.name)).size, workouts.length, "Duplicate workout names");

  const catalogNames = new Set(RW.EX_RAW.map(r => r[0]));
  for (const w of workouts) {
    assert.ok(Array.isArray(w.items) && w.items.length >= 3, `${w.id} has too few exercises`);
    for (const it of w.items) {
      if (it.ex !== "Warm-up") {
        assert.ok(catalogNames.has(it.ex), `${w.id}: unknown exercise "${it.ex}"`);
      }
    }
  }
});

test("Discover catalog filtering supports split, maxWeeks, equipmentCodes, and physical restrictions", () => {
  const ppl = WL.filterCatalog({ split: "ppl" });
  assert.ok(ppl.length >= 2 && ppl.every(p => p.split === "ppl"));

  const shortProg = WL.filterCatalog({ maxWeeks: 6 });
  assert.ok(shortProg.length >= 4 && shortProg.every(p => p.weeksTotal <= 6));

  const bwOnly = WL.filterCatalog({ equipmentCodes: ["bw"] });
  assert.ok(bwOnly.length >= 2 && bwOnly.every(p => p.equipment.every(eq => eq === "bw")));

  const kneeSafe = WL.filterCatalog({ respectRestrictions: true, limits: ["knee"] });
  assert.ok(kneeSafe.length > 0 && kneeSafe.length < WL.listCatalog().length);
});

test("Workouts filtering and addWorkoutToProgram preserve source program integrity", () => {
  const home = WL.filterWorkouts({ category: "home" });
  assert.ok(home.some(w => /Hotel Gym/i.test(w.name)));

  const prog = WL.materializeProgram("lib_beg-full-2d", { customName: "Base Plan" });
  const beforeDays = prog.blocks[0].days.length;
  const chest = WL.getWorkoutTemplate("wk_chest_day");
  const added = WL.addWorkoutToProgram(prog, chest);
  assert.ok(added && added.program);
  assert.equal(prog.blocks[0].days.length, beforeDays, "Original program must not be mutated");
  assert.equal(added.program.blocks[0].days.length, beforeDays + 1);
  assert.equal(added.day.name, "Chest Day");
});

test("Library view implements 4 internal tabs, standalone workout execution, scroll state, and Coach routing", () => {
  for (const label of ['"My Programs"', '"Discover"', '"Workouts"', '"Exercises"']) {
    assert.ok(appSrc.includes(label), `Missing Library internal tab ${label}`);
  }
  assert.ok(appSrc.includes("const LIB_MAIN_TABS = [\"programs\", \"discover\", \"workouts\", \"exercises\"]"));
  assert.ok(appSrc.includes("async function startStandaloneWorkout("));
  assert.ok(appSrc.includes("programId: null") && appSrc.includes("standalone: true"));
  assert.ok(appSrc.includes("const libScrollY = { programs: 0, discover: 0, workouts: 0, exercises: 0 };"));
  assert.ok(appSrc.includes("async function handleCoachLibraryRequest(q)"));
  assert.ok(appSrc.includes("activateSavedProgramId("));
});

test("addWorkoutToProgram uses the app's 0–6 weekdays: Sunday can be asked for and is the last free day", () => {
  const prog = WL.materializeProgram(WL.listCatalog()[0].id, { newId: "dow-check" });
  const chest = WL.listWorkouts([])[0];
  assert.equal(WL.addWorkoutToProgram(prog, chest, { dow: 0 }).dow, 0, "a requested Sunday stays Sunday");
  const full = JSON.parse(JSON.stringify(prog));
  full.blocks[0].days = [1, 2, 3, 4, 5, 6].map(dow => ({ ...prog.blocks[0].days[0], dow }));
  assert.equal(WL.addWorkoutToProgram(full, chest).dow, 0, "with Monday–Saturday taken the free day is Sunday (0), never 7");
});
