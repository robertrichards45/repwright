// Natural Language Architecture enforcement: the scanner must reject phrase-dependent conversational routing, allow
// approved deterministic processing, refuse expansion of legacy patterns, and detect attempts to weaken enforcement.
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {execFileSync} = require("node:child_process");
const NL = require("../tools/nl-architecture/check.cjs");

const FIX = path.join(__dirname, "nl-architecture-fixtures");
const scan = name => NL.scanSource(fs.readFileSync(path.join(FIX, name), "utf8"), name);
const empty = {files:{}}, none = {entries:[]};

test("prohibited phrase handlers, utterance lists, exact sentences and dynamic regexes fail", () => {
  for (const [name, rule] of [["violation-phrase-handler.js", "regex"], ["violation-synonym-list.js", "phrases"],
    ["violation-exact-sentence.js", "compare"], ["violation-dynamic-regex.js", "regex"]]) {
    const found = scan(name);
    assert.ok(found.some(f => f.rule === rule), `${name} should be flagged as ${rule}`);
    assert.ok(NL.violations(found, empty, none).length > 0, `${name} must fail compliance`);
  }
});

test("number, unit and date extraction, wake phrase, validation and structured tool execution pass", () => {
  for (const name of ["legit-number-extraction.js", "legit-wake-and-validation.js"])
    assert.deepEqual(scan(name), [], `${name} must not be flagged`);
});

test("legacy patterns are tolerated, but another copy or an edited (expanded) pattern fails", () => {
  const legacy = scan("violation-phrase-handler.js");
  const baseline = {files:NL.countBy(legacy)};
  assert.deepEqual(NL.violations(legacy, baseline, none), [], "recorded legacy code passes");
  const code = fs.readFileSync(path.join(FIX, "violation-phrase-handler.js"), "utf8");
  const copied = NL.scanSource(code + "\nconst again = /^(?:move|shift|bring) (?:my )?friday'?s cardio (?:session )?to today$/i;\n", "violation-phrase-handler.js");
  assert.equal(NL.violations(copied, baseline, none).length, 1, "a second copy of a legacy pattern fails");
  const expanded = NL.scanSource(code.replace("(?:move|shift|bring)", "(?:move|shift|bring|push)"), "violation-phrase-handler.js");
  assert.equal(NL.violations(expanded, baseline, none).length, 1, "expanding a legacy pattern changes its fingerprint and fails");
  const removed = NL.scanSource("function parseMoveCardio(){return null}", "violation-phrase-handler.js");
  assert.deepEqual(NL.violations(removed, baseline, none), [], "removing legacy code always passes");
});

test("an approved exception allows exactly the documented pattern", () => {
  const found = scan("violation-phrase-handler.js");
  const exceptions = {entries:[{file:found[0].file, fingerprint:found[0].fingerprint, category:"offline-fallback", justification:"fixture"}]};
  assert.deepEqual(NL.violations(found, empty, exceptions), []);
});

// The guard compares protected files with the base branch's copies (CI checks out the base into a temp directory).
function sandbox(mutate) {
  const repo = path.resolve(__dirname, "..");
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "nl-base-")), head = fs.mkdtempSync(path.join(os.tmpdir(), "nl-head-"));
  for (const dir of [base, head]) {
    fs.mkdirSync(path.join(dir, "tools/nl-architecture/vendor"), {recursive:true});
    fs.mkdirSync(path.join(dir, ".github/workflows"), {recursive:true});
    fs.mkdirSync(path.join(dir, "docs"), {recursive:true});
    for (const rel of ["tools/nl-architecture/check.cjs", "tools/nl-architecture/policy.json", "tools/nl-architecture/vendor/acorn.js"])
      fs.copyFileSync(path.join(repo, rel), path.join(dir, rel));
    fs.writeFileSync(path.join(dir, "tools/nl-architecture/legacy-baseline.json"), JSON.stringify({files:{"public/app.js":{"regex:aaaa":2}}}));
    fs.writeFileSync(path.join(dir, "tools/nl-architecture/exceptions.json"), JSON.stringify({entries:[]}));
    fs.writeFileSync(path.join(dir, ".github/workflows/nl-architecture.yml"), "name: Natural Language Architecture Compliance\n");
    fs.writeFileSync(path.join(dir, "docs/NATURAL_LANGUAGE_ARCHITECTURE.md"), "# policy\n");
  }
  mutate(head);
  const run = approved => {
    try {
      execFileSync(process.execPath, [path.join(head, "tools/nl-architecture/check.cjs"), "--guard", base],
        {env:{...process.env, NL_ROOT:head, NL_DATA:path.join(head, "tools/nl-architecture"), NL_OWNER_APPROVED:approved ? "1" : "0"}, stdio:"pipe"});
      return 0;
    } catch (e) { return e.status; }
  };
  return {unapproved:run(false), approved:run(true)};
}

test("attempts to weaken enforcement are detected", () => {
  const untouched = sandbox(() => {});
  assert.equal(untouched.unapproved, 0, "no change passes");
  const weaker = sandbox(h => {
    const p = path.join(h, "tools/nl-architecture/policy.json"), j = JSON.parse(fs.readFileSync(p, "utf8"));
    j.thresholds.regexContentWords = 99; fs.writeFileSync(p, JSON.stringify(j));
  });
  assert.deepEqual(weaker, {unapproved:1, approved:0}, "raising a threshold needs the owner's label");
  const disabledWorkflow = sandbox(h => fs.writeFileSync(path.join(h, ".github/workflows/nl-architecture.yml"), "name: off\n"));
  assert.equal(disabledWorkflow.unapproved, 1, "editing the workflow is detected");
  const deleted = sandbox(h => fs.unlinkSync(path.join(h, "docs/NATURAL_LANGUAGE_ARCHITECTURE.md")));
  assert.equal(deleted.unapproved, 1, "deleting the policy is detected");
  const grown = sandbox(h => fs.writeFileSync(path.join(h, "tools/nl-architecture/legacy-baseline.json"), JSON.stringify({files:{"public/app.js":{"regex:aaaa":3}}})));
  assert.deepEqual(grown, {unapproved:1, approved:1}, "the baseline can never grow, even with approval");
  const shrunk = sandbox(h => fs.writeFileSync(path.join(h, "tools/nl-architecture/legacy-baseline.json"), JSON.stringify({files:{"public/app.js":{"regex:aaaa":1}}})));
  assert.equal(shrunk.unapproved, 0, "shrinking the baseline is allowed");
  const exception = entry => sandbox(h => fs.writeFileSync(path.join(h, "tools/nl-architecture/exceptions.json"), JSON.stringify({entries:[entry]})));
  assert.deepEqual(exception({file:"public/app.js", fingerprint:"regex:bbbb", category:"wake-phrase", justification:"wake word"}), {unapproved:1, approved:0});
  assert.deepEqual(exception({file:"public/app.js", fingerprint:"regex:bbbb", category:"made-up", justification:""}), {unapproved:1, approved:1},
    "an exception needs an approved category and a justification even with approval");
});

test("the repository scan is compliant against its recorded baseline", () => {
  const out = execFileSync(process.execPath, [path.join(__dirname, "../tools/nl-architecture/check.cjs")], {encoding:"utf8"});
  assert.match(out, /compliant/);
});
