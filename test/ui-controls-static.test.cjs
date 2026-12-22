// Owner audit, 2026-12-21: buttons with no writing and buttons that do nothing. These static guards keep the two
// causes found in code from coming back: an icon name with no drawing, and a data-act with no click handler.
// test/control_audit_accept.py checks the running app screen by screen.
const test = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
const pub = path.join(__dirname, "../public");
const files = fs.readdirSync(pub).filter(f => f.endsWith(".js"));
const src = Object.fromEntries(files.map(f => [f, fs.readFileSync(path.join(pub, f), "utf8")]));
src["index.html"] = fs.readFileSync(path.join(pub, "index.html"), "utf8");

test("every icon the app draws exists", () => {
  const s = src["app.js"];
  const a = s.indexOf("const ICON = {"), b = s.indexOf("const ic = "), c = s.indexOf("Object.assign(ICON, {"), d = s.indexOf("});", c) + 3;
  const ctx = {}; vm.createContext(ctx);
  vm.runInContext(s.slice(a, b).replace("const ICON", "globalThis.ICON") + s.slice(c, d), ctx);
  const keys = new Set(Object.keys(ctx.ICON)), missing = new Set();
  for (const t of Object.values(src)) for (const m of t.matchAll(/\bic\(\s*["']([a-zA-Z_][\w-]*)["']/g)) if (!keys.has(m[1])) missing.add(m[1]);
  // Icons chosen from lists (tabs, More, tour) are checked by name too.
  for (const name of ["today", "train", "progress", "library", "more", "fuel", "coach", "heart", "calc", "you", "spark", "mic"]) if (!keys.has(name)) missing.add(name);
  assert.deepEqual([...missing], []);
});

test("every data-act in the markup has a click handler", () => {
  const used = new Map(), handled = new Set();
  for (const [f, s] of Object.entries(src)) {
    for (const m of s.matchAll(/data-act=\\?["']?([a-zA-Z][\w-]*)/g)) { if (!used.has(m[1])) used.set(m[1], new Set()); used.get(m[1]).add(f); }
    for (const m of s.matchAll(/case\s+["']([a-zA-Z][\w-]*)["']\s*:/g)) handled.add(m[1]);
    for (const m of s.matchAll(/(?:dataset\.act|act)\s*={2,3}\s*["']([a-zA-Z][\w-]*)["']/g)) handled.add(m[1]);
    for (const m of s.matchAll(/\[data-act=\\?["']?([a-zA-Z][\w-]*)/g)) handled.add(m[1]);
  }
  const missing = [...used].filter(([k]) => !handled.has(k)).map(([k, f]) => `${k} (${[...f].join(", ")})`);
  assert.deepEqual(missing, []);
});
