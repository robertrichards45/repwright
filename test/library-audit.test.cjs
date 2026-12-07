// RW-P55.01/04: exercise library integrity. Loads the shipped data files and checks every entry is usable.
const test = require("node:test"), assert = require("node:assert"), vm = require("node:vm"), fs = require("node:fs"), path = require("node:path");
const ctx = {}; ctx.window = ctx; vm.createContext(ctx);
for (const f of ["data.js", "exercise-reference.js"]) vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "public", f), "utf8"), ctx, {filename:f});
const RW = ctx.RW, REF = ctx.RW_EXERCISE_REFERENCE;
const app = fs.readFileSync(path.join(__dirname, "..", "public", "app.js"), "utf8");
const slug = s => String(s).toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const groupMap = JSON.parse(app.match(/const MUSCLE_GROUP = (\{[^}]*\})/)[1].replace(/(\w+):/g, '"$1":').replace(/""/g, '"'));
const refMap = JSON.parse(app.match(/const refMuscles = (\{[^}]*\})/)[1].replace(/([{,]\s*)([a-z]+):/g, '$1"$2":'));
const group = m => groupMap[m] || m;
const filters = new Set(RW.MUSCLES);

test("core library: unique ids, known equipment, muscles in filter groups, valid difficulty", () => {
  const ids = new Set();
  for (const [n, m, s, e, p, r] of RW.EX_RAW) {
    const id = slug(n); assert.ok(!ids.has(id), `duplicate id ${id}`); ids.add(id);
    assert.ok(n === n.trim() && !/\s\s/.test(n), `odd whitespace: ${n}`);
    for (const code of String(e).split(/[+|]/).filter(Boolean)) assert.ok(code in RW.EQUIP, `${n}: unknown equipment ${code}`);
    assert.ok(filters.has(group(m)), `${n}: primary ${m} not in a filter group`);
    for (const sec of String(s || "").split(",").map(x => x.trim()).filter(Boolean)) assert.ok(filters.has(group(sec)), `${n}: secondary ${sec} not in a filter group`);
    assert.ok([0, 1, 2, 3].includes(r), `${n}: difficulty ${r}`);
    assert.ok(p, `${n}: missing pattern`);
  }
});

test("guides, aliases and cue overrides point at real exercises", () => {
  const names = new Set(RW.EX_RAW.map(r => r[0])), ids = new Set(RW.EX_RAW.map(r => slug(r[0])));
  for (const k of Object.keys(RW.GUIDES || {})) assert.ok(names.has(k), `guide without exercise: ${k}`);
  for (const [a, t] of Object.entries(RW.ALIASES || {})) assert.ok(ids.has(slug(t)) || ids.has(t), `alias ${a} -> missing ${t}`);
  for (const k of Object.keys(RW.CUE_OVERRIDE || {})) assert.ok(ids.has(k) || ids.has(slug(k)), `cue override without exercise: ${k}`);
});

test("reference library: every entry lands in a muscle filter group and has instructions", () => {
  for (const [sourceId, n, primary, secondary, , , , instructions] of REF) {
    assert.ok(sourceId && n, "missing id/name");
    const m = refMap[primary[0]] || primary[0] || "other";
    assert.ok(filters.has(group(m)), `${n}: primary ${m} hidden from muscle filters`);
    assert.ok(Array.isArray(instructions) && instructions.length, `${n}: no instructions`);
  }
});

test("RW-P55.06: every core exercise has a known movement pattern and written cues", () => {
  const patterns = new Set([...app.match(/const PATTERNS = \{([^}]*)\}/)[1].matchAll(/(\w+):"/g)].map(m => m[1]));
  for (const [n, , , , p] of RW.EX_RAW) {
    assert.ok(patterns.has(p), `${n}: unknown pattern ${p}`);
    assert.ok((RW.CUE_OVERRIDE?.[n] || RW.CUES[p] || []).length > 0, `${n}: no cues for pattern ${p}`);
  }
});
