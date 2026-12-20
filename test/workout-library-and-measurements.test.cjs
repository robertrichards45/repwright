const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const rootDir = path.join(__dirname, "..");
global.window = global;
require("../public/data.js");
const WL = require("../public/workout-library.js");
const appSrc = fs.readFileSync(path.join(rootDir, "public", "app.js"), "utf8");

test("Workout Library ships 70+ distinct programs across all 8 categories using only verified catalog exercises and valid measurements", () => {
  const catalog = WL.listCatalog();
  assert.ok(catalog.length >= 70, `Expected >= 70 programs, got ${catalog.length}`);
  assert.equal(new Set(catalog.map(p => p.id)).size, catalog.length, "Duplicate program IDs");
  assert.equal(new Set(catalog.map(p => p.name)).size, catalog.length, "Duplicate program names");

  const validCategories = new Set(WL.CATEGORIES.map(c => c.id));
  for (const cat of validCategories) {
    assert.ok(catalog.some(p => p.category === cat), `Category ${cat} has no programs`);
  }

  const catalogNames = new Set(RW.EX_RAW.map(r => r[0]));
  const holdRe = /\b(?:plank|wall sit|dead hang|hollow body|stretch|open book|hip switch|floss|child's pose|cat-cow)\b/i;

  for (const tpl of catalog) {
    assert.ok(validCategories.has(tpl.category));
    const days = tpl.buildDays();
    assert.ok(days.length >= 2, `${tpl.id} has too few days`);
    for (const d of days) {
      assert.ok(d.items.length >= 2, `${tpl.id} day ${d.name} has too few items`);
      for (const it of d.items) {
        if (it.ex !== "Warm-up") {
          assert.ok(catalogNames.has(it.ex), `${tpl.id}: unknown exercise "${it.ex}"`);
        }
        if (holdRe.test(it.ex)) {
          assert.match(String(it.reps), /\b(?:s|min)\b/, `${tpl.id}: hold "${it.ex}" must prescribe duration, got "${it.reps}"`);
        }
      }
    }
  }
});

test("Workout Library filtering, materialization isolation, and program statuses work accurately", () => {
  const beg = WL.filterCatalog({ category: "beginner", level: "beginner" });
  assert.ok(beg.length >= 8);
  const express = WL.filterCatalog({ maxMin: 20 });
  assert.ok(express.some(p => p.estMinutes <= 20));

  const copy1 = WL.materializeProgram("lib_str-5x5", { customName: "My Home 5x5" });
  assert.equal(copy1.name, "My Home 5x5");
  assert.equal(copy1.templateId, "lib_str-5x5");
  copy1.blocks[0].days[0].items[1].reps = "8";
  // Original template remains untouched
  const fresh = WL.getTemplate("lib_str-5x5").buildDays();
  assert.equal(fresh[0].items[1].reps, "5");

  assert.equal(WL.programStatus(copy1, { activeProgramId: copy1.id }), "Active");
  assert.equal(WL.programStatus(copy1, { activeProgramId: copy1.id, paused: true }), "Paused");
  assert.equal(WL.programStatus(copy1, { activeProgramId: "other" }), "Saved");
  assert.equal(WL.programStatus(copy1, { isArchived: true }), "Archived");
});

test("Systemic exercise measurement classification assigns timed holds, carries, cardio, and strength properly", () => {
  const ctx = {};
  const start = appSrc.indexOf("const TIMED_HOLD_RE");
  const end = appSrc.indexOf("/* ================= state ================= */", start);
  const fn1 = appSrc.slice(start, end);
  const s2 = appSrc.indexOf("function setModeDefaults(");
  const e2 = appSrc.indexOf("function setModesFor(", s2);
  const fn2 = appSrc.slice(s2, e2);
  vm.runInNewContext(`${fn1}\n${fn2}\nObject.assign(this, { kindOf, defaultPrescriptionFor, setModeDefaults });`, ctx);

  assert.equal(ctx.kindOf({ n: "Front plank", p: "core" }), "time");
  assert.equal(ctx.kindOf({ n: "Side plank", p: "core" }), "time");
  assert.equal(ctx.kindOf({ n: "Wall sit", p: "quads" }), "time");
  assert.equal(ctx.kindOf({ n: "Dead hang", p: "forearms" }), "time");
  assert.equal(ctx.kindOf({ n: "Hip flexor stretch (half-kneeling)", p: "mobility" }), "time");
  assert.equal(ctx.kindOf({ n: "Farmer's carry (dumbbells)", p: "carry" }), "carry");
  assert.equal(ctx.kindOf({ n: "Barbell bench press", p: "hpush" }), "strength");
  assert.equal(ctx.kindOf({ n: "Treadmill run", p: "cardio" }), "cardio");

  assert.equal(ctx.defaultPrescriptionFor({ n: "Front plank", p: "core" }).reps, "45 s");
  assert.equal(ctx.setModeDefaults({ n: "Front plank", p: "core" }).timed, true);
  assert.equal(ctx.setModeDefaults({ n: "Side plank", p: "core" }).sides, true);
  assert.equal(ctx.setModeDefaults({ n: "Barbell bench press", p: "hpush" }).timed, false);
});
