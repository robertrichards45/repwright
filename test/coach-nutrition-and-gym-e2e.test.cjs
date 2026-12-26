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
  assert.equal(ctx.activeGymCalcScope({gymId:"old",equipmentToday:{version:1,gym:{id:"Garage"}}}),"garage");
  assert.equal(ctx.PROGS.p1.blocks[0].days[0].items[0].exId, "bench-press");
});

test("typed and spoken gym tools use the same confirmed inventory and offer a workout-only review",async()=>{
  const rows=[{id:"g1",label:"Home Gym",equipment:["db","bn"],maxLoads:{db:45,unit:"lb"},photo:"private-photo"},
    {id:"g2",label:"Home Studio",equipment:["bb"],maxLoads:{bb:400,unit:"lb"}}];
  const ctx={window:{RWNamedGyms:require("../public/gym-profiles.js"),RWCoachUnifiedTools:require("../public/coach-unified-tools.js")},
    RW:{EQUIP:{db:"Dumbbell",bn:"Bench",bb:"Barbell"}},CHAT:[],S:{settings:{activeGymId:"commercial"}},ACTIVE:null,
    RWDB:{get:async(s,k)=>{assert.equal(s,"kv");assert.equal(k,"gymProfiles");return rows;}},
    guidedWorkoutKey:w=>JSON.stringify(w),pendingCoachChange:()=>ctx.pending,COACH_READS:{}};
  vm.createContext(ctx);
  vm.runInContext(extractRange(appJs,"async function coachExecuteUnifiedTool(","const COACH_READS")+
    extractRange(appJs,"async function coachReadTools(","async function coachRunCommand("),ctx);
  const call=async(action,gymName)=>ctx.coachExecuteUnifiedTool("beyondrep_gym",{action,gymName});
  const inventory=await call("status","home gym");
  assert.match(inventory.text,/Dumbbell/);assert.match(inventory.text,/Bench/);assert.match(inventory.text,/45 lb/);
  assert.doesNotMatch(inventory.text,/private-photo|Barbell|400 lb/);
  const data=await ctx.coachReadTools([{tool:"gym",action:"status",gymName:"Home Gym"}]);
  assert.match(data,/45 lb/);assert.doesNotMatch(data,/private-photo/);
  assert.equal((await call("switch","Home")).ok,false);
  assert.equal((await call("switch","Home Gym")).saved,false);
  ctx.ACTIVE={id:"session",equipmentToday:{version:1,gym:{id:"g2"}}};
  let offered=0;
  ctx.coachSwitchGym=async(q,where,gyms,expected)=>{
    assert.equal(where.gym.id,"g1");assert.equal(gyms.length,2);assert.equal(expected,JSON.stringify(rows));
    offered++;ctx.pending={title:"Use Home Gym for this workout"};ctx.CHAT.push({content:"Swap to dumbbells for today?"});
  };
  const proposal=await call("switch","home gym");
  assert.equal(proposal.pending,true);assert.equal(proposal.saved,false);assert.match(proposal.text,/dumbbells/);
  assert.equal(ctx.S.settings.activeGymId,"commercial");
  ctx.RWDB.get=async()=>{ctx.ACTIVE={id:"other"};return rows;};
  assert.equal((await call("switch","g1")).ok,false);
  assert.equal(offered,1);
  ctx.RWDB.get=async()=>{throw Error("storage unavailable");};
  assert.equal((await call("status","home gym")).ok,false);
});
