// Coach capability registry: every entry is well-formed, every read tool it names exists in the app, every action tool
// it advertises is handled, and docs/COACH_CAPABILITIES.md matches the registry (node test/coach-capabilities.test.cjs --write).
const test = require("node:test"), assert = require("node:assert"), fs = require("fs"), path = require("path");
const R = require("../public/coach-capabilities.js");
const app = fs.readFileSync(path.join(__dirname, "../public/app.js"), "utf8");
const DOC = path.join(__dirname, "../docs/COACH_CAPABILITIES.md");
function render() {
  const yes = v => v ? "yes" : "—";
  const rows = R.LIST.map(c => `| ${c.domain} | ${c.label} | ${yes(c.read)} | ${yes(c.write)} | ${yes(c.verify)} | ${yes(c.undo)} | ${c.via} | ${c.risk} | ${c.status}${c.note ? ` (${c.note})` : ""} |`);
  const n = s => R.LIST.filter(c => c.status === s).length;
  return `# Coach capability registry\n\nGenerated from \`public/coach-capabilities.js\` by \`node test/coach-capabilities.test.cjs --write\`. Do not edit by hand.\n\n` +
    `${R.LIST.length} application functions: ${n("supported")} supported, ${n("partial")} partial, ${n("missing")} missing, ${n("excluded")} excluded on purpose.\n\n` +
    `| Domain | Function | Read | Write | Verify | Undo | How Coach reaches it | Risk | Status |\n|---|---|---|---|---|---|---|---|---|\n${rows.join("\n")}\n\n` +
    `## Gaps to close\n\n${R.gaps().map(c => `- **${c.label}** (${c.status})${c.note ? `: ${c.note}` : ""}`).join("\n")}\n`;
}
if (process.argv.includes("--write")) { fs.writeFileSync(DOC, render()); console.log("wrote", DOC); }
test("registry entries are well-formed and unique", () => {
  const ids = new Set();
  for (const c of R.LIST) {
    assert.ok(!ids.has(c.id), c.id); ids.add(c.id);
    assert.ok(["supported","partial","missing","excluded"].includes(c.status), c.id);
    assert.ok(["routine","confirm","excluded"].includes(c.risk), c.id);
    assert.ok(typeof c.via === "string" && c.via, c.id);
    if (c.write && c.status === "supported") assert.ok(c.verify, `${c.id}: a supported write must be verified`);
    if (c.status === "excluded") assert.ok(!c.write && c.risk === "excluded", c.id);
    if (c.via === "command" && c.status === "supported") assert.ok(c.example, `${c.id}: commands need an example the AI can copy`);
  }
});
test("read and action tools named by the registry exist in the app", () => {
  for (const c of R.LIST) for (const m of c.via.matchAll(/read:(\w+)/g)) {
    assert.ok(R.READ_TOOLS[m[1]], `${c.id}: read tool ${m[1]} described`);
    assert.match(app, new RegExp(`\\n  (?:async )?${m[1]}\\(`), `${c.id}: COACH_READS.${m[1]} implemented`);
  }
  for (const c of R.LIST) for (const m of c.via.matchAll(/tool:(\w+)/g)) assert.match(app, new RegExp(`c\\.tool\\s*===\\s*"${m[1]}"`), `${c.id}: action tool ${m[1]} handled`);
  assert.match(R.prompt(), /beyondrep-tools/);
});
test("docs/COACH_CAPABILITIES.md is up to date", () => assert.equal(fs.readFileSync(DOC, "utf8").replace(/\r\n/g, "\n"), render().replace(/\r\n/g, "\n")));
