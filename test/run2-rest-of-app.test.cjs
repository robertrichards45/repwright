"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const appSrc = fs.readFileSync(path.join(ROOT, "public/app.js"), "utf8");
const proactive = require(path.join(ROOT, "public/coach-proactive.js"));
const coachReview = require(path.join(ROOT, "scripts/coach-review.cjs"));
const RWNamedGyms = require(path.join(ROOT, "public/gym-profiles.js"));
const RW = (() => {
  const s = {}; s.window = s;
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, "public/data.js"), "utf8"), s);
  return s.RW;
})();
const U = require(path.join(ROOT, "public/coach-unified-tools.js"));
const RWCoachActions = require(path.join(ROOT, "public/coach-actions.js"));

function extractFn(src, name) {
  let idx = src.indexOf(`async function ${name}(`);
  if (idx < 0) idx = src.indexOf(`function ${name}(`);
  assert.ok(idx >= 0, `Missing function ${name}`);
  let depth = 0, start = src.indexOf("{", idx);
  for (let i = start; i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}") {
      depth--;
      if (depth === 0) return src.slice(idx, i + 1);
    }
  }
  throw new Error(`Unclosed function ${name}`);
}

function makeMemoryDB(initial = {}) {
  const store = new Map(Object.entries(initial).map(([k, v]) => [k, JSON.stringify(v)]));
  const key = (t, k) => `${t}:${k}`;
  const clone = v => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  return {
    failStatePut: false,
    failReadback: false,
    rawMap: store,
    async get(t, k) {
      if (t === "kv" && k === "state" && this.failReadback) return null;
      const v = store.get(key(t, k));
      return v === undefined ? undefined : JSON.parse(v);
    },
    async put(t, k, val) {
      store.set(key(t, k), JSON.stringify(val));
    },
    async putStatePreservingBody(next) {
      if (this.failStatePut) throw new Error("disk full");
      store.set(key("kv", "state"), JSON.stringify(clone(next)));
    },
    async compareAndPutGymProfiles(...args) {
      const src = fs.readFileSync(path.join(ROOT, "public/db.js"), "utf8");
      const fragment = src.slice(src.indexOf("    compareAndPutGymProfiles:"), src.indexOf("    compareAndPutWorkoutTargets:"));
      const tx = async (table, mode, callback) => {
        const pending = new Map(store);
        const request = result => {
          const req = { result };
          queueMicrotask(() => req.onsuccess?.());
          return req;
        };
        const result = await callback({
          get(k) { const v = pending.get(key(table, k)); return request(v === undefined ? undefined : JSON.parse(v)); },
          put(value, k) { pending.set(key(table, k), JSON.stringify(value)); return request(k); },
          transaction: { abort() {} },
        });
        if (this.failStatePut) throw Error("disk full");
        for (const [k, v] of pending) store.set(k,v);
        return result;
      };
      return Function("tx", "return ({" + fragment + "}).compareAndPutGymProfiles")(tx)(...args);
    },
  };
}

test("profilePlanImpact detects training-relevant changes and ignores unrelated fields or array order", () => {
  const fn = vm.runInNewContext(`${extractFn(appSrc, "profilePlanImpact")}; profilePlanImpact`);
  const plain = x => JSON.parse(JSON.stringify(x));
  const base = { goals: ["strength", "health"], daysPerWeek: 4, sessionMin: 60, equipment: ["bb", "db"], limits: ["knee"], firstName: "Alex", age: 35 };
  assert.deepEqual(plain(fn(base, { ...base, firstName: "Jordan", age: 36, equipment: ["db", "bb"] })), { changed: false, labels: [] });
  assert.deepEqual(plain(fn(base, { ...base, goals: ["hypertrophy", "health"] })), { changed: true, labels: ["Primary goal", "Goals"] });
  assert.deepEqual(plain(fn(base, { ...base, daysPerWeek: 3, sessionMin: 45 })), { changed: true, labels: ["Workouts per week", "Session length"] });
  assert.deepEqual(plain(fn(base, { ...base, equipment: ["db"] })), { changed: true, labels: ["Equipment"] });
  assert.deepEqual(plain(fn(base, { ...base, limits: ["knee", "shoulder"] })), { changed: true, labels: ["Limitations"] });
});

test("VIEWS.profile places Saved gyms outside fitnessProfile form and offers plan update on change", () => {
  const profileView = appSrc.slice(appSrc.indexOf("VIEWS.profile ="), appSrc.indexOf("function profileFromForm("));
  assert.match(profileView, /\["pf-gyms",\s*"Gyms"\]/);
  const gymsIdx = profileView.indexOf('id="pf-gyms"');
  const formIdx = profileView.indexOf("${profileFields(");
  assert.ok(gymsIdx > 0 && formIdx > gymsIdx, "Saved gyms section must appear before profileFields form");

  const profileAfter = appSrc.slice(appSrc.indexOf("VIEWS.profile.after ="), appSrc.indexOf("let lastErrorCode ="));
  assert.match(profileAfter, /profilePlanImpact\(prev,\s*profile\)/);
  assert.match(profileAfter, /Update my plan/);
  assert.match(profileAfter, /href="#build"/);
  assert.match(profileAfter, /Ask Coach to adjust/);
  assert.match(profileAfter, /hydrateProfileGyms/);
});

test("buildScheduledWorkout adapts incompatible exercises for active saved gym and resets loadBasis", () => {
  const hasEquipLine = appSrc.match(/const hasEquip = [^\n]+/)[0];
  const exList = [
    { id: "barbell-bench-press", n: "Barbell bench press", p: "hpush", e: "bb+bn", k: "strength" },
    { id: "dumbbell-bench-press", n: "Dumbbell bench press", p: "hpush", e: "db+bn", k: "strength" },
  ];
  const byId = new Map(exList.map(x => [x.id, x]));
  const S = { settings: { activeGymId: "home-db", activeGymLabel: "Home gym", units: "lb" }, profile: { equipment: ["db", "bn"] }, loadBasis: {}, voiceAdapt: false, guidedLoads: {} };
  let n = 0;
  const hasEquip = vm.runInNewContext(`${hasEquipLine}; hasEquip`);
  const ctx = vm.createContext({
    Date, Math, Number, String, Array, Object, JSON, Set, Map, RegExp,
    S, RW, window: {},
    uid: () => `u${++n}`,
    exOf: id => byId.get(id) || null,
    kindOf: x => x?.k || "strength",
    allowed: (x, prof) => !x.e || x.e.split("|").some(alt => alt.split("+").every(k => k === "bw" || prof.equipment.includes(k))),
    trainingProfile: () => ({ equipment: S.profile.equipment }),
    guide: { applySaved: () => {} },
    makeExercise: item => {
      const x = byId.get(item.exId);
      return {
        uid: `e${++n}`, exId: x.id, name: x.n, kind: "strength",
        loadBasis: ctx.loadBasisFor(x),
        target: { sets: 3, reps: "8", load: "135 lb" },
        sets: [{ id: `s${++n}`, t: "n", w: "", r: "8", u: "lb", done: false }],
      };
    },
    bestSwap: (ex, eq) => exList.find(cand => cand.p === byId.get(ex.exId).p && cand.id !== ex.exId && hasEquip(cand.e, eq)) || null,
  });
  vm.runInContext([
    hasEquipLine,
    extractFn(appSrc, "defaultLoadBasis"),
    extractFn(appSrc, "loadBasisFor"),
    extractFn(appSrc, "applySwap"),
    extractFn(appSrc, "buildScheduledWorkout"),
  ].join("\n"), ctx);

  // 1) Barbell -> Dumbbell when switched to Home gym (db + bn): sets loadBasis to "each" and logs swap.
  const homeDraft = ctx.buildScheduledWorkout({ id: "p1" }, { name: "Push", items: [{ exId: "barbell-bench-press" }] }, 1, 1);
  assert.equal(homeDraft.exercises[0].exId, "dumbbell-bench-press");
  assert.equal(homeDraft.exercises[0].loadBasis, "each");
  assert.equal(homeDraft.exercises[0].target.load, "");
  assert.deepEqual(JSON.parse(JSON.stringify(homeDraft.adjustLog)), [{ title: "Barbell bench press → Dumbbell bench press (Home gym)" }]);

  // 2) Dumbbell -> Barbell when switched to Barbell rack (bb + rk + bn): resets loadBasis from "each" to null!
  S.settings.activeGymId = "bb-rack";
  S.settings.activeGymLabel = "Barbell rack";
  S.profile.equipment = ["bb", "rk", "bn"];
  const bbDraft = ctx.buildScheduledWorkout({ id: "p1" }, { name: "Push", items: [{ exId: "dumbbell-bench-press" }] }, 1, 1);
  assert.equal(bbDraft.exercises[0].exId, "barbell-bench-press");
  assert.equal(bbDraft.exercises[0].loadBasis, null, "barbell replacement must not retain dumbbell 'each' loadBasis");
  assert.deepEqual(JSON.parse(JSON.stringify(bbDraft.adjustLog)), [{ title: "Dumbbell bench press → Barbell bench press (Barbell rack)" }]);

  // 3) Default gym leaves exercises untouched even if equipment differs.
  S.settings.activeGymId = "default";
  delete S.settings.activeGymLabel;
  S.profile.equipment = ["db", "bn"];
  const defaultDraft = ctx.buildScheduledWorkout({ id: "p1" }, { name: "Push", items: [{ exId: "barbell-bench-press" }] }, 1, 1);
  assert.equal(defaultDraft.exercises[0].exId, "barbell-bench-press");
  assert.equal(defaultDraft.exercises[0].loadBasis, null);
  assert.equal(defaultDraft.adjustLog, undefined);
});

test("beyondrep_gym shares S.settings.activeGymId and RWNamedGyms with full readback, rollback, and delete reset", async () => {
  const S = { settings: { activeGymId: "default", units: "lb" }, profile: { equipment: ["bb", "bn"] } };
  const db = makeMemoryDB({ "kv:state": S });
  let idSeq = 0, renders = 0, watchPushes = 0;
  const ctx = vm.createContext({
    Date, Math, Number, String, Array, Object, JSON, Promise, Set, Map, RegExp, Error,
    window: {
      RWCoachUnifiedTools: U,
      RWGymProfiles: { list: () => [{ id: "default", name: "Default Gym" }, { id: "travel", name: "Travel" }] },
      RWNamedGyms,
    },
    RW, RWCoachActions, S, CHAT: [], ACTIVE: null, lastWatchSummary: "prev",
    uid: () => `gym-${++idSeq}`,
    render: () => { renders++; },
    pushWatchSummary: () => { watchPushes++; },
    pendingCoachChange: () => null,
    saveState: async () => {
      if (db.failStatePut) throw new Error("save failed");
      await db.put("kv", "state", S);
    },
    RWDB: db,
    coachEquipmentReadback: () => "none",
  });
  vm.runInContext(appSrc.slice(appSrc.indexOf("async function coachExecuteUnifiedTool("), appSrc.indexOf("const COACH_READS")), ctx);

  // Create named gym via structured tool
  const created = await ctx.coachExecuteUnifiedTool("gym", { action: "create", gymName: "Home Garage", equipment: ["db", "bn"] });
  assert.equal(created.ok, true);
  assert.equal(created.saved, true);
  const storedGyms = await db.get("kv", "gymProfiles");
  assert.equal(storedGyms.length, 1);
  assert.equal(storedGyms[0].label, "Home Garage");
  const homeId = storedGyms[0].id;

  // Status / list includes named gym
  const statusBefore = await ctx.coachExecuteUnifiedTool("gym", { action: "status" });
  assert.match(statusBefore.text, /Active gym: Default Gym\./);
  assert.match(statusBefore.text, /Home Garage/);

  // Switch to named gym persists activeGymId, activeGymLabel, and profile.equipment
  const switched = await ctx.coachExecuteUnifiedTool("gym", { action: "switch", gymName: "Home Garage" });
  assert.equal(switched.ok, true);
  assert.equal(switched.saved, true);
  assert.equal(switched.verified, true);
  const afterSwitch = await db.get("kv", "state");
  assert.equal(afterSwitch.settings.activeGymId, homeId);
  assert.equal(afterSwitch.settings.activeGymLabel, "Home Garage");
  assert.deepEqual(afterSwitch.profile.equipment, ["bn", "db"]);
  assert.ok(renders > 0 && watchPushes > 0);

  const back = await ctx.coachExecuteUnifiedTool("gym", { action: "switch", gymName: "Default Gym" });
  assert.equal(back.verified, true);
  assert.deepEqual((await db.get("kv", "state")).profile.equipment, ["bb", "bn"]);
  assert.equal((await ctx.coachExecuteUnifiedTool("gym", { action: "switch", gymName: "Home Garage" })).verified, true);
  // Failed readback does not publish an unverified selection in memory.
  db.failReadback = true;
  const failedSwitch = await ctx.coachExecuteUnifiedTool("gym", { action: "switch", gymName: "Travel" });
  db.failReadback = false;
  assert.equal(failedSwitch.ok, false);
  assert.equal(S.settings.activeGymId, homeId);
  assert.equal(S.settings.activeGymLabel, "Home Garage");
  assert.deepEqual([...S.profile.equipment], ["bn", "db"]);

  // An uncertain readback can mean the write actually committed. Never overwrite it from stale state.
  assert.equal((await db.get("kv","state")).settings.activeGymId, "travel");
  assert.equal((await ctx.coachExecuteUnifiedTool("gym", { action: "delete", gymName: "Home Garage" })).ok, false);
  assert.equal((await db.get("kv","gymProfiles")).length, 1);
  Object.assign(S, await db.get("kv","state"));
  assert.equal((await ctx.coachExecuteUnifiedTool("gym", { action: "switch", gymName: "Home Garage" })).verified, true);
  const edit = await ctx.coachExecuteUnifiedTool("gym", { action: "update", gymName: "Home Garage", equipment: ["db"] });
  assert.equal(edit.verified, true);
  assert.deepEqual((await db.get("kv","state")).profile.equipment, ["db"]);
  db.failStatePut = true;
  assert.equal((await ctx.coachExecuteUnifiedTool("gym", { action: "delete", gymName: "Home Garage" })).ok, false);
  db.failStatePut = false;
  assert.equal((await db.get("kv","gymProfiles")).length, 1);
  assert.equal((await db.get("kv","state")).settings.activeGymId, homeId);
  // Deleting active named gym removes it and resets activeGymId back to default in storage
  const deleted = await ctx.coachExecuteUnifiedTool("gym", { action: "delete", gymName: "Home Garage" });
  assert.equal(deleted.ok, true);
  assert.equal((await db.get("kv", "gymProfiles")).length, 0);
  const afterDelete = await db.get("kv", "state");
  assert.equal(afterDelete.settings.activeGymId, "default");
  assert.equal(afterDelete.settings.activeGymLabel, undefined);
  assert.deepEqual(afterDelete.profile.equipment, ["bb","bn"]);
});

test("hydrateProfileGyms Use this gym persists canonical state and calls equipmentTodaySheet(gym.equipment) when active", async () => {
  const gyms = RWNamedGyms.save(null, { id: "g-home", label: "Home gym", equipment: ["db", "bn"] }, Object.keys(RW.EQUIP));
  const S = { settings: { activeGymId: "default", units: "lb" }, profile: { equipment: ["bb", "bn"] } };
  const db = makeMemoryDB({ "kv:state": S, "kv:gymProfiles": gyms });
  const calls = { go: [], equipSheet: [], toasts: [] };
  const checkboxes = [{ value: "bb", checked: true }, { value: "db", checked: false }, { value: "bn", checked: true }];
  const useButtons = [];
  const host = {
    isConnected: true,
    _html: "",
    set innerHTML(v) {
      this._html = v;
      useButtons.length = 0;
      for (const m of v.matchAll(/data-gym-use="([^"]+)"/g)) {
        useButtons.push({ dataset: { gymUse: m[1] }, onclick: null });
      }
    },
    get innerHTML() { return this._html; },
  };
  let activeWorkout = null;
  const ctx = vm.createContext({
    Date, Math, Number, String, Array, Object, JSON, Promise, Set, Map, RegExp, Error, setTimeout,
    S, RW, RWDB: db, RWNamedGyms, window: { RWNamedGyms }, lastWatchSummary: "",
    get ACTIVE() { return activeWorkout; },
    route: () => "profile",
    esc: s => String(s ?? ""),
    uid: () => "id1",
    prog: () => null,
    toast: msg => calls.toasts.push(msg),
    warnSave: err => { throw err; },
    pushWatchSummary: () => {},
    go: r => calls.go.push(r),
    equipmentTodaySheet: eq => calls.equipSheet.push(eq),
    $: () => null,
    $$: sel => sel === "[data-gym-use]" ? useButtons : sel === '#fitnessProfile input[name="equipment"]' ? checkboxes : [],
  });
  vm.runInContext(extractFn(appSrc, "hydrateProfileGyms"), ctx);

  // Idle: clicking Use this gym persists activeGymId + activeGymLabel + equipment and syncs form checkboxes
  await ctx.hydrateProfileGyms(host);
  assert.equal(useButtons.length, 1, `unexpected HTML: ${host.innerHTML}`);
  await useButtons[0].onclick();
  const storedIdle = await db.get("kv", "state");
  assert.equal(storedIdle.settings.activeGymId, "g-home");
  assert.equal(storedIdle.settings.activeGymLabel, "Home gym");
  assert.deepEqual(storedIdle.profile.equipment, ["bn", "db"]);
  assert.deepEqual(checkboxes.map(c => [c.value, c.checked]), [["bb", false], ["db", true], ["bn", true]]);
  assert.equal(calls.equipSheet.length, 0);

  // Active strength workout: switches route to train and invokes equipmentTodaySheet(gym.equipment)
  activeWorkout = { id: "w1", exercises: [] };
  await useButtons[0].onclick();
  assert.deepEqual(calls.go, ["train"]);
  assert.deepEqual(calls.equipSheet.map(x => [...x]), [["bn", "db"]]);

  // Verify equipmentTodaySheet(initialEquip) pre-checks initialEquip checkboxes
  let capturedSheetHtml = "";
  const sheetCtx = vm.createContext({
    Date, Math, Number, String, Array, Object, JSON, Set, Map, RegExp,
    ACTIVE: { id: "w1", exercises: [] }, SERVER: { provider: "openai" }, RW, window: {},
    aiReady: () => false, hasAiConsent: () => false, esc: s => String(s ?? ""),
    sheet: html => { capturedSheetHtml = html; return { isConnected: true }; },
    $: () => ({}), $$: () => [], mountNamedGyms: () => {},
  });
  vm.runInContext([extractFn(appSrc, "confirmedEquipment"), extractFn(appSrc, "equipmentTodaySheet")].join("\n"), sheetCtx);
  sheetCtx.equipmentTodaySheet(["db", "bd"]);
  assert.match(capturedSheetHtml, /data-confirmed-equip="db" checked/);
  assert.match(capturedSheetHtml, /data-confirmed-equip="bd" checked/);
  assert.doesNotMatch(capturedSheetHtml, /data-confirmed-equip="bb" checked/);
});

test("isPlanLimitError identifies quota/tier errors only and VIEWS.coach links to #subscriptions", () => {
  const fn = vm.runInNewContext(`${extractFn(appSrc, "isPlanLimitError")}; isPlanLimitError`);
  assert.equal(fn({ status: 402 }), true);
  assert.equal(fn({ status: 429, reason: "weekly_limit" }), true);
  assert.equal(fn({ status: 429, reason: "account_limit" }), true);
  assert.equal(fn({ status: 429, code: "plan_limit" }), true);
  assert.equal(fn({ status: 429, reason: "server_daily_limit" }), true);
  assert.equal(fn({ status: 500, reason: "provider_error" }), false);
  assert.equal(fn({ status: 0, message: "offline" }), false);
  assert.equal(fn(null), false);

  const coachView = appSrc.slice(appSrc.indexOf("VIEWS.coach ="), appSrc.indexOf("const COACH_DRAFT_KEY"));
  assert.match(coachView, /isPlanLimitError\(coachFailure\)/);
  assert.match(coachView, /href="#subscriptions"/);
  assert.match(coachView, /Workouts, timers, and manual logging still work/);

  const askCloud = appSrc.slice(appSrc.indexOf("coachFailure = {q,"), appSrc.indexOf("coachFailure = {q,") + 220);
  assert.match(askCloud, /status:error\?\.status/);
  assert.match(askCloud, /reason:error\?\.reason/);
});

test("Fresh-install VIEWS.today preserves calm welcome contract with essential actions and Coach access", () => {
  const todaySrc = appSrc.slice(appSrc.indexOf("VIEWS.today ="), appSrc.indexOf("VIEWS.today.after="));
  const impSection = todaySrc.slice(todaySrc.indexOf("const imp ="), todaySrc.indexOf("const ns ="));
  assert.match(impSection, /Welcome to BeyondRep/);
  assert.match(impSection, /<div class="fp-quick"><a class="fp-qa" href="#build">[^<]*.*Build a plan with Coach/);
  assert.match(impSection, /Start blank workout/);
  assert.match(impSection, /Take the 30-second tour/);
  assert.match(impSection, /href="#learn"/);
  const freshBranch = todaySrc.slice(todaySrc.indexOf("if (imp && !SESS.length && !ACTIVE && !S.pause)"), todaySrc.indexOf("const coach ="));
  assert.match(freshBranch, /today-first-coach/);
  assert.match(freshBranch, /Talk to \$\{esc\(cname\)\}/);
  assert.match(freshBranch, /releaseNoticeCard\(\)/);
  assert.match(freshBranch, /data-premium="music"/);
});

test("Settings Your data links directly to encrypted progress photos backup & restore", () => {
  const dataSection = appSrc.slice(appSrc.indexOf('${open("data")}'), appSrc.indexOf('${open("data")}') + 1400);
  assert.match(dataSection, /href="#photos"/);
  assert.match(dataSection, /Progress photos backup/i);
});

test("fmtW converts saved lb/kg weights cleanly without mutating the source unit", () => {
  const fmtLine = appSrc.match(/const fmtW = [^\n]+/)[0];
  const ctx = { S: { settings: { units: "kg" } }, KG: 0.45359237, rnd: (v, s) => Math.round(v / s) * s };
  const fmtW = vm.runInNewContext(`${fmtLine}; fmtW`, ctx);
  assert.equal(fmtW(100, "lb"), "45.5");
  assert.equal(fmtW(100, "kg"), "100");
  ctx.S.settings.units = "lb";
  assert.equal(fmtW(100, "kg"), "220.5");
  assert.equal(fmtW(135, "lb"), "135");
  assert.equal(fmtW("", "lb"), "");
});

test("coachingReview encodes Run 1 follow-ups for long-run arithmetic and swap sensitivity warning", () => {
  assert.match(proactive.coachingReview.consistency, /long run is strictly the longest/i);
  assert.match(proactive.coachingReview.judgment, /one-line caution when a requested swap touches a noted sensitivity/i);
  for (const c of coachReview.cases) {
    const body = JSON.stringify({ task: "coach", messages: [{ role: "user", content: c.turns[0] }], system: coachReview.instructions(false) + "\nSynthetic training log & profile: " + c.profile });
    assert.ok(Buffer.byteLength(body, "utf8") <= 12000, `Turn 1 for ${c.id} exceeds 12KB: ${Buffer.byteLength(body, "utf8")}`);
  }
});

test("a matching gym ID without saved equipment cannot produce a verified switch", async () => {
  const S = {settings:{activeGymId:"default"},profile:{equipment:["bb"]}};
  const gym = { id:"home", label:"Garage", equipment:["db"] };
  const db = makeMemoryDB({"kv:state":S,"kv:gymProfiles":[gym]});
  const get = db.get.bind(db);
  db.get = async (table,k) => {
    const row = await get(table,k);
    if (k === "state") delete row.profile;
    return row;
  };
  await assert.rejects(RWNamedGyms.selectGym(db,S,[gym],[gym],gym), /confirm/);
  assert.equal(S.settings.activeGymId,"default");
  assert.deepEqual(S.profile.equipment,["bb"]);
});
