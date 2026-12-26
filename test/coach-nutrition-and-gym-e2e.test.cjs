"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const appJs = fs.readFileSync(path.join(root, "public/app.js"), "utf8");

function extractRange(src, startMarker, endMarker) {
  const s = src.indexOf(startMarker);
  const e = src.indexOf(endMarker, s);
  assert.ok(s >= 0 && e > s, `missing slice ${startMarker} .. ${endMarker}`);
  return src.slice(s, e);
}

test("COACH_READS.nutrition returns verified diary totals and targets without fabricating food", async () => {
  const readsSlice = extractRange(appJs, "const COACH_READS={", "async function coachReadTools(calls){");
  const ctx = {
    Date, Math, Object, Array, Number, String, Boolean, Set, Promise,
    S: { settings: { nutritionOn: true, units: "lb" }, profile: { weightLb: 185 }, body: [] },
    FOOD: {
      "2026-12-25": [
        { name: "Eggs", cal: 210, protein: 18, carbs: 2, fat: 14 },
        { name: "Oats", cal: 300, protein: 10, carbs: 54, fat: 5 },
      ],
      "2026-12-24": [],
    },
    coachToolDay: d => (d === "today" ? "2026-12-25" : /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : null),
    setTargets: () => ({ calories: 2500, protein: 185, carbs: 260, fat: 80 }),
    RWDB: { get: async () => null },
    window: {},
    ymd: () => "2026-12-25",
    addDays: d => d,
    DOWL: ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"],
  };
  vm.createContext(ctx);
  vm.runInContext(`${readsSlice}\nthis.COACH_READS = COACH_READS;`, ctx);

  const today = ctx.COACH_READS.nutrition({ date: "today" });
  assert.equal(today.date, "2026-12-25");
  assert.equal(today.entries.length, 2);
  assert.deepEqual(today.totals, { cal: 510, protein: 28, carbs: 56, fat: 19 });
  assert.deepEqual(today.dailyTargets, { calories: 2500, protein: 185, carbs: 260, fat: 80 });

  const emptyDay = ctx.COACH_READS.nutrition({ date: "2026-12-24" });
  assert.equal(emptyDay.entries.length, 0);
  assert.deepEqual(emptyDay.totals, { cal: 0, protein: 0, carbs: 0, fat: 0 });

  // A bounded entry list must not cap the actual day's nutrient totals.
  ctx.FOOD["2026-12-25"] = Array.from({length:75},(_,i)=>({name:"Food "+i,cal:20,protein:2,carbs:3,fat:1}));
  const crowded=ctx.COACH_READS.nutrition({date:"today"});
  assert.equal(crowded.entries.length,60);
  assert.equal(crowded.entryCount,75);
  assert.equal(crowded.omittedEntries,15);
  assert.deepEqual(crowded.totals,{cal:1500,protein:150,carbs:225,fat:75});
  assert.equal(ctx.FOOD["2026-12-25"].length,75,"read never changes diary");

  ctx.S.settings.nutritionOn = false;
  const off = ctx.COACH_READS.nutrition({ date: "today" });
  assert.match(off.error, /turned off/i);
});

test("home gym profile scope resolves location-specific equipment and machineSpecs without mutating permanent program", () => {
  const scopeSlice = extractRange(appJs, "function activeGymCalcScope(workout) {", "function getGymMachineSpec(");
  const ctx = {
    String, Boolean, Object,
    travelRange: () => null,
    ymd: () => "2026-12-25",
    trainingDate: () => new Date(),
    S: {
      settings: {
        activeGymId: "home-gym",
        machineSpecs: {
          "home-gym": { cableStack: "150 lb", maxDumbbell: "50 lb" },
          default: { cableStack: "250 lb", maxDumbbell: "120 lb" },
        },
      },
      gyms: [
        { id: "default", name: "Commercial Gym", equipment: ["barbell", "dumbbell", "cable", "machine"] },
        { id: "home-gym", name: "Home Garage", equipment: ["dumbbell", "bench", "band"] },
      ],
    },
    PROGS: {
      p1: { id: "p1", name: "5-Day Split", blocks: [{ days: [{ name: "Push", items: [{ exId: "bench-press" }] }] }] },
    },
  };
  vm.createContext(ctx);
  vm.runInContext(scopeSlice, ctx);

  assert.equal(ctx.activeGymCalcScope(null), "home-gym");
  assert.equal(ctx.activeGymCalcScope({ gymId: "default" }), "default");
  assert.equal(ctx.PROGS.p1.blocks[0].days[0].items[0].exId, "bench-press");
});
