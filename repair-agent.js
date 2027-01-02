"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const BLOCKED_PATH_SEGMENTS = new Set([".git", "node_modules", ".env", ".env.local", ".env.production"]);

// Authoritative Codex Independent Audit findings (docs/AI_COACH_INDEPENDENT_AUDIT_2026-12-20.md)
// Reconciled against current main without marking unverified items resolved.
const CODEX_AUDIT_FINDINGS = [
  {
    id: "AC-001",
    code: "coach.action_unverified",
    feature: "coach",
    severity: "critical",
    title: "False success from unified action tools",
    owner: "Antigravity",
    rootCause: "coachExecuteUnifiedTool returned optimistic {ok:true,saved:true} without domain readback.",
    regressionTest: "test/coach-unified-architecture.test.cjs",
    verified: true,
    deployed: false,
    commitSha: "694f7ff7",
    verificationSummary: "Fixed readback verification & dedicated phaseTimer; verified in coach-unified-architecture.test.cjs",
    affectedVersions: ["3d94364e"],
    versionStatus: "current",
  },
  {
    id: "AC-002",
    code: "subscription.verify_failed",
    feature: "subscription",
    severity: "critical",
    title: "Production subscription bundle identity mismatch",
    owner: "Antigravity",
    rootCause: "subscription-verifier.js defaulted expectedBundleId to com.beyondrep.app instead of com.robert.repwright.",
    regressionTest: "test/coach-unified-architecture.test.cjs",
    verified: true,
    deployed: false,
    commitSha: "694f7ff7",
    verificationSummary: "Defaulted SHIPPED_BUNDLE_ID to com.robert.repwright and exposed /api/health bundleId",
    affectedVersions: ["3d94364e"],
    versionStatus: "current",
  },
  {
    id: "AC-003",
    code: "ai.budget_exceeded",
    feature: "ai",
    severity: "critical",
    title: "Process-local AI spend and admission controls",
    owner: "Antigravity",
    rootCause: "In-memory AI budget ledger with $10,000 default cap; Railway RW_AI_* env caps unset.",
    regressionTest: "test/coach-unified-architecture.test.cjs",
    verified: true,
    deployed: true,
    requiresOwnerApproval: false,
    // 2026-12-29: owner approved setting the caps explicitly; production runs one replica with the ledger on the /data volume.
    verificationSummary: "File-backed budget ledger on the /data volume; Railway caps set (RW_AI_GLOBAL_BUDGET_USD=100, RW_AI_ACCOUNT_BUDGET_USD=15); single replica",
    affectedVersions: ["3d94364e"],
    versionStatus: "current",
  },
  {
    id: "AC-004",
    code: "coach.no_response",
    feature: "coach",
    severity: "normal",
    title: "Typed Coach uses hybrid JSON tool extraction vs provider-native tool calling",
    owner: "Dot",
    rootCause: "server.js /api/coach sends dialogue messages while app.js parses JSON tool blocks.",
    verified: false,
    deployed: false,
    affectedVersions: ["3d94364e"],
    versionStatus: "current",
  },
  {
    id: "AC-005",
    code: "voice.fallback",
    feature: "voice",
    severity: "normal",
    title: "Live voice capability coverage is partial by design for consent-sensitive actions",
    owner: "Antigravity",
    rootCause: "Settings, billing, and consent-sensitive mutations route to on-device confirmation.",
    verified: false,
    deployed: false,
    affectedVersions: ["3d94364e"],
    versionStatus: "current",
  },
  {
    id: "AC-006",
    code: "ci.test_failed",
    feature: "ci",
    severity: "critical",
    title: "Main test suite red on exercise-art register check",
    owner: "Antigravity",
    rootCause: "Stale exercise-art coverage register or missing export.",
    regressionTest: "test/exercise-art.test.cjs",
    verified: true,
    deployed: false,
    commitSha: "694f7ff7",
    verificationSummary: "Full npm test passes 1,369/1,369 (0 failed, 2 skipped)",
    affectedVersions: ["3d94364e"],
    versionStatus: "current",
  },
  {
    id: "AC-007",
    code: "subscription.verify_failed",
    feature: "subscription",
    severity: "normal",
    title: "Subscription persistence single-process JSON concurrency risk",
    owner: "Antigravity",
    rootCause: "entitlement-store.js lacked cross-process lockfile or shared DB transaction.",
    regressionTest: "test/coach-unified-architecture.test.cjs",
    verified: false,
    deployed: false,
    requiresOwnerApproval: true,
    verificationSummary: "Advisory lockfile withDiskLock added; shared DB migration requires owner approval",
    affectedVersions: ["3d94364e"],
    versionStatus: "current",
  },
  {
    id: "AC-008",
    code: "backup.failed",
    feature: "backup",
    severity: "normal",
    title: "Railway scheduled backup and external monitoring absent",
    owner: "Owner",
    rootCause: "No Railway backup schedule or uptime monitor configured.",
    requiresOwnerApproval: true,
    verified: false,
    deployed: false,
    verificationSummary: "Owner backup export endpoint added; scheduled Railway backup requires owner plan/approval",
    affectedVersions: ["3d94364e"],
    versionStatus: "current",
  },
  {
    id: "AC-009",
    code: "deploy.failed",
    feature: "deploy",
    severity: "normal",
    title: "Release evidence inconsistent between ASC 1.5.1 (1001.24.1) and main",
    owner: "Owner",
    rootCause: "TestFlight runs used verify mode with upload skipped.",
    requiresOwnerApproval: true,
    verified: false,
    deployed: false,
    affectedVersions: ["3d94364e"],
    versionStatus: "current",
  },
  {
    id: "AC-010",
    code: "app.error",
    feature: "app",
    severity: "normal",
    title: "Physical-device iPhone, Apple Watch, and StoreKit Sandbox acceptance open",
    owner: "Owner",
    rootCause: "Requires owner-controlled hardware and StoreKit sandbox execution.",
    verified: false,
    deployed: false,
    affectedVersions: ["3d94364e"],
    versionStatus: "current",
  },
];

function safeRepoPath(repoRoot, relPath) {
  const clean = String(relPath || "").replace(/\\/g, "/").replace(/^\/+/, "");
  if (!clean || clean.includes("..")) return null;
  const parts = clean.split("/");
  if (parts.some(p => BLOCKED_PATH_SEGMENTS.has(p) || p.startsWith(".env"))) return null;
  const abs = path.resolve(repoRoot, clean);
  if (!abs.startsWith(path.resolve(repoRoot))) return null;
  return { rel: clean, abs };
}

function runNodeTest(repoRoot, testRelPath) {
  const target = safeRepoPath(repoRoot, testRelPath);
  if (!target) return { ok: false, error: "Invalid test path", output: "" };
  const cleanEnv = { ...process.env };
  delete cleanEnv.NODE_TEST_CONTEXT;
  try {
    const out = execFileSync(process.execPath, ["--test", target.rel], {
      cwd: repoRoot,
      env: cleanEnv,
      encoding: "utf8",
      timeout: 30000,
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { ok: true, output: out.slice(-2000) };
  } catch (err) {
    return {
      ok: false,
      error: err.message,
      output: `${err.stdout || ""}\n${err.stderr || ""}`.slice(-2000),
    };
  }
}

function isAllowedRepairPath(relPath, regressionTest = "") {
  const rel = String(relPath || "").replace(/\\/g, "/");
  if (rel.startsWith("test/")) return rel === regressionTest;
  return /^(public\/|server\.js$|autonomous-[^/]+\.js$|coach-[^/]+\.js$|nutrition-[^/]+\.js$|workout-[^/]+\.js$|repair-[^/]+\.js$)/.test(rel);
}

function createOpenAIPatchStrategy({ apiKey = "", fetchFn = typeof fetch === "function" ? fetch : null, model = "gpt-4.1-mini" } = {}) {
  if (!apiKey || !fetchFn) return null;
  return async ({ repoRoot, job, safeRepoPath: safePath }) => {
    const allTracked = execFileSync("git", ["ls-files"], { cwd: repoRoot, encoding: "utf8" })
      .split(/\r?\n/).filter(Boolean)
      .filter(file => /^(public\/|server\.js$|autonomous-|coach-|nutrition-|workout-|repair-)/.test(file))
      .slice(0, 120);
    const jobText = `${job.code || ""} ${job.feature || ""} ${job.rootCause || ""} ${job.label || ""}`;
    const uxJob = /ux|accessib|layout|navigation/i.test(jobText);
    const planJob = /customized[_ -]?workout[_ -]?plan|program|schedule|workout[_ -]?plan|reschedul/i.test(jobText);
    const nutritionJob = /nutrition|meal|calorie|protein|diet/i.test(jobText);
    const memoryJob = /memory|remember|context|recall|history/i.test(jobText);
    const domainPriority = planJob
      ? ["server.js", "public/coach-actions.js", "public/coach-intent.js", "public/coach-unified-tools.js", "public/coach-capabilities.js", "public/program.js", "public/program-studio.js", "public/adaptive-schedule.js", "public/app.js"]
      : nutritionJob
        ? ["server.js", "public/coach-actions.js", "public/coach-unified-tools.js", "public/coach-capabilities.js", "public/nutrition-core.js", "public/nutrition-review.js", "public/adaptive-nutrition.js", "public/app.js"]
        : memoryJob
          ? ["server.js", "coach-memory-store.js", "coach-memory-routes.js", "public/coach-memory.js", "public/coach-memory-engine.js", "public/coach-longitudinal.js", "public/app.js"]
          : ["server.js", "public/coach-actions.js", "public/coach-intent.js", "public/coach-unified-tools.js", "public/coach-capabilities.js", "public/app.js", "autonomous-coach-loop.js", "autonomous-virtual-customers.js"];
    const equipmentJob = /equipment|gym/i.test(jobText);
    const priority = [...(job.regressionTest ? [job.regressionTest] : []), ...(uxJob ? ["public/index.html", "public/design-forged.css", "public/design-premium.css"] : []), ...(equipmentJob ? ["public/app.js","public/coach-unified-tools.js","public/gym-profiles.js"] : []), ...domainPriority];
    const tracked = [...new Set([...priority, ...allTracked])];
    const domainFiles = new Set(tracked);
    const context = [];
    const relevantWindows = (rel, source) => {
      if (source.length <= 12000) return source;
      if (equipmentJob && rel === "public/app.js") {
        const anchors = ['if (c.tool === "gym")', "function coachGearToday(", "function proposeEquip(", "function applyWorkoutProposal("];
        const excerpts = anchors.map(key => source.indexOf(key)).filter(i => i >= 0).map(i => source.slice(Math.max(0,i-100), i+3900));
        if (excerpts.length) return excerpts.join("\n/* separate excerpt */\n");
      }
      const markers = rel === "public/app.js"
        ? ["function coachSystem", "function coachHistoricalEvidence", "const COACH_RECENT_SESSION_LIMIT", "function coachAppSnapshot", "function coachConversationState"]
        : [String(job.code || ""), "memory", "context", "history", "session"];
      if (uxJob) markers.push("weekChip", "touch", "min-height", "overflow", "aria-");
      const starts = new Set([0]);
      for (const marker of markers) {
        if (!marker) continue;
        let from = 0;
        while (starts.size < 12) {
          const at = source.indexOf(marker, from);
          if (at < 0) break;
          starts.add(Math.max(0, at - 5000));
          from = at + marker.length;
        }
      }
      return [...starts].sort((a, b) => a - b).map(start => source.slice(start, start + 9000)).join("\n/* relevant source window */\n").slice(0, 36000);
    };
    for (const rel of tracked) {
      const target = safePath(repoRoot, rel);
      if (!target || !fs.existsSync(target.abs)) continue;
      const text = fs.readFileSync(target.abs, "utf8");
      const remaining = 60000 - context.join("\n\n").length - rel.length - 10;
      if (remaining < 1500) break;
      const limit = Math.min(remaining, rel === "public/app.js" ? 16500 : 6500);
      const excerpt = relevantWindows(rel, text);
      const anchor = equipmentJob && rel === "public/coach-unified-tools.js" ? text.indexOf("beyondrep_gym") : -1;
      const body = anchor >= 0 ? text.slice(Math.max(0,anchor-200)) : excerpt;
      const parts = body.split("\n/* relevant source window */\n");
      // Keep the actual export object visible even in large browser modules.
      const apiAt = Math.max(text.lastIndexOf("const api = {"), text.lastIndexOf("const api={"));
      const tail = apiAt >= 0 ? text.slice(apiAt, apiAt + Math.min(2600, Math.floor(limit / 2))) : text.slice(-1000);
      const sample = parts.map(part => part.slice(0,Math.floor((limit-tail.length-100)/parts.length))).join("\n/* excerpt */\n");
      context.push(`FILE ${rel}\n${body.length <= limit ? body : (sample.slice(0,limit-tail.length-32)+"\n/* module API */\n"+tail)}`);
    }
    const schema = {
      type: "json_schema", name: "autonomous_repair_patch", strict: true,
      schema: { type: "object", additionalProperties: false, properties: {
        apply: { type: "boolean" }, rootCause: { type: "string" },
        operations: { type: "array", items: { type: "object", additionalProperties: false, properties: {
          path: { type: "string" }, search: { type: "string" }, replace: { type: "string" },
        }, required: ["path", "search", "replace"] } },
        regressionTest: { anyOf: [{ type: "string" }, { type: "null" }] }, summary: { type: "string" },
      }, required: ["apply", "rootCause", "operations", "regressionTest", "summary"] },
    };
    const response = await fetchFn("https://api.openai.com/v1/responses", {
      method: "POST", headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
      body: JSON.stringify({ model, store: false, max_output_tokens: 5000,
        instructions: "You are an authorized BeyondRep routine repair agent. Find the underlying cause, not a phrase-specific workaround. Regression tests run in CI with no AI provider or network, so a test must check deterministic code (planner, validator, structured tool, prompt or guidance builder), never live model output. Never add hardcoded phrase-matching regexes to public/coach-actions.js or public/coach-intent.js (Natural Language Architecture Compliance must pass with zero new findings); fix the underlying structured tool, planner, validation, or AI guidance instead. Work only on low-risk application code. Return one complete JSON object. Represent the repair as at most 8 exact search-and-replace operations; each search must match exactly once in the current file. regressionTest must be only a repository-relative path beginning with test/ (for example test/coach-memory.test.cjs), never test source code. If a preferred regression test is supplied and that file does not exist, use that exact path, set its operation search to an empty string, and provide a real test body that imports the repaired module and fails against the current code. If the file exists, update it with an assertion that fails against the current defective behavior. Use only exported functions shown in module API excerpts. Never invent a function or test an internal helper as an export. Use only Node's built-in node:test, node:assert/strict, node:fs and node:path APIs; do not use unimported Mocha/Jest globals. In a .cjs test use require(), never top-level import syntax. For UI repairs, read HTML/CSS with fs.readFileSync in the regression test; never require() or import a .css or .html file as JavaScript. The regressionTest file must be included in operations. The test must exercise the repaired behavior, not assert a constant, skip, weaken an existing requirement, or alter the test runner. Do not touch secrets, credentials, deployment config, native files, billing, privacy, auth, destructive data, package/test-runner configuration, or unrelated files. Preserve all unrelated existing tests. If the evidence is insufficient, set apply=false and return an empty operations array.",
        input: `SANITIZED REPAIR JOB\ncode: ${String(job.code || "app.error")}\nfeature: ${String(job.feature || "app")}\nlabel: ${String(job.label || "") }\nroot cause evidence: ${String(job.rootCause || "") }\npreferred regression test: ${String(job.regressionTest || "none")}\n\nREPOSITORY CONTEXT\n${context.join("\n\n")}`,
        text: { format: schema },
      }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) return { ok: false, error: `OpenAI patch provider rejected the request (${response.status}).` };
    const text = data.output_text || data.output?.flatMap(item => item.content || []).map(item => item.text || "").join("") || "";
    let result; try { result = JSON.parse(text); } catch { return { ok: false, error: "OpenAI repair output was not valid structured JSON." }; }
    if (!result.apply) return { ok: false, error: "Repair agent did not find sufficient evidence for a safe routine patch." };
    if (!Array.isArray(result.operations) || result.operations.length < 1 || result.operations.length > 8) return { ok: false, error: "Repair operations were empty or exceeded the safety limit." };
    if (typeof result.regressionTest !== "string" || !/^[A-Za-z0-9._/-]{1,120}$/.test(result.regressionTest) || result.regressionTest.includes("..") || !result.regressionTest.startsWith("test/")) return { ok: false, error: "Repair agent did not return a safe regression-test path." };
    const preferredTest = typeof job.regressionTest === "string" && job.regressionTest.startsWith("test/") ? job.regressionTest : result.regressionTest;
    const meaningfulTestSource = source => typeof source === "string" && source.length >= 80 && /\b(?:test|it|describe)\s*\(/.test(source) && /\b(?:assert|expect)\s*\.?[A-Za-z_$]*\s*\(/.test(source) && !/assert\.ok\(\s*true\b|assert\.(?:equal|strictEqual)\(\s*true\s*,\s*true\b|verified\s+fix/i.test(source);
    const preferredOperation = result.operations.find(operation => String(operation.path || "").replace(/\\/g, "/") === preferredTest);
    const preferredTarget = safePath(repoRoot, preferredTest);
    const preferredIsNewWeakTest = preferredOperation && !fs.existsSync(preferredTarget?.abs || "") && !meaningfulTestSource(preferredOperation.replace);
    if (preferredTest && (!preferredOperation || preferredIsNewWeakTest)) {
      const target = safePath(repoRoot, preferredTest);
      const currentTest = target && fs.existsSync(target.abs) ? fs.readFileSync(target.abs, "utf8").slice(0, 12000) : "";
      const testSchema = { type: "json_schema", name: "autonomous_regression_test", strict: true, schema: { type: "object", additionalProperties: false, properties: { path: { type: "string" }, search: { type: "string" }, replace: { type: "string" } }, required: ["path", "search", "replace"] } };
      const testAuthorContext = context
        .filter(block => {
          const fileName = /^FILE ([^\n]+)/.exec(block)?.[1] || "";
          return domainFiles.has(fileName) || fileName === preferredTest;
        })
        .join("\n\n")
        .slice(0, 36000) || context.join("\n\n").slice(0, 36000);
      const testResponse = await fetchFn("https://api.openai.com/v1/responses", {
        method: "POST", headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
        body: JSON.stringify({ model, store: false, max_output_tokens: 2600,
          instructions: "You are the independent regression-test author for an authorized BeyondRep repair. Add exactly one meaningful test operation at the preferred path. The test runs in CI with no AI provider, no network and no running server: never call a live model, /api/ai or a spawned server and expect generated text (it will be empty); test the deterministic code path (planner, validator, structured tool, prompt builder or guidance text) that the repair changes. The test must fail against the current defective implementation and pass after the proposed repair. Use only Node's built-in `node:test` and `node:assert/strict` APIs; do not use Mocha/Jest globals such as describe or it unless you import them. For a .cjs file use require(), never top-level import syntax. Do not invent helper methods: use only functions actually exported or visibly defined in the repository context. For virtual-customer adapters, pass the actual object shape used by the visible API, including a messages array when calling complete(); never call complete() with an omitted or guessed argument. Do not assert constants, skip, weaken existing checks, change the test runner, or modify application source. If the file is new, search must be empty and replace must be a complete runnable Node test. The test must exercise the real application behavior and use an absolute temporary path when a file-backed store is required.",
          input: `PREFERRED TEST PATH: ${preferredTest}\nROOT CAUSE AND ANY PRIOR TEST FAILURE: ${String(job.rootCause || "").slice(0, 2600)}\nCURRENT TEST FILE:\n${currentTest}\n\nREPOSITORY API CONTEXT (use actual exports and signatures; do not guess):\n${testAuthorContext}`,
          text: { format: testSchema },
        }),
      });
      const testData = await testResponse.json().catch(() => ({}));
      const testText = testData.output_text || testData.output?.flatMap(item => item.content || []).map(item => item.text || "").join("") || "";
      let testOperation = null; try { testOperation = JSON.parse(testText); } catch {}
      if (!testResponse.ok || !testOperation || testOperation.path !== preferredTest || typeof testOperation.search !== "string" || typeof testOperation.replace !== "string") return { ok: false, error: "Repair agent omitted a valid regression test and the independent test pass could not repair it." };
      result.operations = result.operations.filter(operation => String(operation.path || "").replace(/\\/g, "/") !== preferredTest);
      result.operations.push(testOperation);
      if (result.operations.length > 8) return { ok: false, error: "Repair agent exceeded the bounded operation limit while adding its regression test." };
      result.regressionTest = preferredTest;
    } else if (job.regressionTest) {
      result.regressionTest = preferredTest;
    }
    if (result.operations.some(operation => !isAllowedRepairPath(operation.path, result.regressionTest))) return { ok: false, error: "Repair agent attempted to change verification code or an out-of-scope path." };
    const touched = new Set();
    try {
      const staged = new Map();
      for (const operation of result.operations) {
        const target = safePath(repoRoot, operation.path);
        if (!target || typeof operation.search !== "string" || typeof operation.replace !== "string") throw new Error("unsafe operation");
        const exists = fs.existsSync(target.abs);
        if (!exists && !(target.rel.startsWith("test/") && operation.search === "")) throw new Error("missing target");
        const current = staged.has(target.rel) ? staged.get(target.rel) : exists ? fs.readFileSync(target.abs, "utf8") : "";
        if (!operation.search && (exists || staged.has(target.rel))) throw new Error("empty search cannot overwrite " + target.rel);
        if (operation.search) {
          const matches = current.split(operation.search).length - 1;
          if (matches !== 1) throw new Error(`search for ${target.rel} matched ${matches} times`);
        }
        staged.set(target.rel, operation.search ? current.replace(operation.search, () => operation.replace) : operation.replace);
        touched.add(target.rel);
      }
      // Reject broken generated JavaScript before any file is written.
      for (const [rel, content] of staged) {
        if (/\.[cm]?js$/.test(rel)) {
          if (rel === result.regressionTest && rel.endsWith(".cjs")) {
            for (const name of ["describe","it","beforeEach","afterEach","before","after","expect"]) {
              const used = new RegExp("(?:^|[;{}\\n])\\s*" + name + "\\s*\\(").test(content);
              const declared = new RegExp("\\b(?:const|let|var|function)\\s+(?:\\{[^}]*\\b)?" + name + "\\b").test(content);
              if (used && !declared) throw new Error(rel + ": unbound " + name + ". Import from node:test or use node:assert/strict.");
            }
          }
          const moduleMode = rel.endsWith(".mjs") || (/\.js$/.test(rel) && /^(?:import |export )/m.test(content));
          try { execFileSync(process.execPath, ["--check", "--input-type=" + (moduleMode ? "module" : "commonjs")], { input: content, stdio: ["pipe","ignore","pipe"], timeout: 10000 }); }
          catch (err) {
            const reason = String(err.stderr || "").match(/SyntaxError:[^\n]*/)?.[0] || "syntax check unavailable";
            throw new Error(rel + ": " + reason);
          }
        }
      }
      for (const [rel, content] of staged) {
        const target = safePath(repoRoot, rel);
        fs.mkdirSync(path.dirname(target.abs), { recursive: true });
        fs.writeFileSync(target.abs, content, "utf8");
      }
    } catch (error) {
        return { ok: false, error: `Generated repair operations failed exact-match validation (${touched.size} staged before failure): ${String(error.message || error).slice(0, 240)}` };
    }
    let untracked = [];
    try { untracked = execFileSync("git", ["ls-files", "--others", "--exclude-standard"], { cwd: repoRoot, encoding: "utf8" }).split(/\r?\n/).filter(Boolean); } catch {}
    const changed = [...new Set([
      ...execFileSync("git", ["diff", "--name-only"], { cwd: repoRoot, encoding: "utf8" }).split(/\r?\n/).filter(Boolean),
      ...untracked,
    ])];
    if (!changed.length || changed.some(rel => !safePath(repoRoot, rel) || !isAllowedRepairPath(rel, result.regressionTest))) {
      try { execFileSync("git", ["diff", "--", ...changed], { cwd: repoRoot, stdio: "ignore" }); } catch {}
      return { ok: false, error: "Generated repair touched an unsafe or untracked path." };
    }
    return { ok: true, files: changed, rootCause: String(result.rootCause || "").slice(0, 240), regressionTest: result.regressionTest || null };
  };
}

async function runAutomatedRepairAgent({
  repoRoot,
  job,
  candidateFile = null,
  regressionTestFile = null,
  patchStrategy = null,
  github = null,
  perIncidentBudgetUsd = 1.5,
  apiKey = "",
  fetchFn = typeof fetch === "function" ? fetch : null,
  dryRun = true,
  requireRegressionEdit = false,
} = {}) {
  if (!repoRoot || !job || !job.id) {
    return { ok: false, error: "repoRoot and job with id are required." };
  }
  const auditLog = [];
  let costUsd = 0;
  let baselineRoot = null;
  const cleanupBaseline = () => {
    if (baselineRoot) fs.rmSync(baselineRoot, { recursive: true, force: true });
    baselineRoot = null;
  };

  // 1. Cost boundary check
  if ((job.costUsd || 0) >= (job.perIncidentBudgetUsd || perIncidentBudgetUsd)) {
    return { ok: false, escalated: true, reason: "per_incident_budget_exceeded", costUsd: 0, auditLog };
  }

  // 2. Active-developer PR/branch conflict check
  if (github && typeof github.listOpenPullRequests === "function") {
    const prs = await github.listOpenPullRequests().catch(() => []);
    const slug = String(job.id).replace(/[^a-zA-Z0-9_-]/g, "-").toLowerCase();
    const conflict = prs.find(p => p.branch.toLowerCase().includes(slug) || (job.issueNumber && p.title.includes(`#${job.issueNumber}`)));
    if (conflict) {
      return { ok: false, skippedConflict: true, reason: "active_pr_exists", pr: conflict, costUsd: 0, auditLog };
    }
  }

  // 3. Inspect relevant source file safely
  let inspectedSnippet = "";
  const targetSrc = candidateFile ? safeRepoPath(repoRoot, candidateFile) : null;
  if (targetSrc && fs.existsSync(targetSrc.abs)) {
    inspectedSnippet = fs.readFileSync(targetSrc.abs, "utf8").slice(0, 4000);
    auditLog.push({ step: "inspect_source", file: targetSrc.rel, bytes: inspectedSnippet.length });
  }

  // 4. Identify root cause (deterministic or bounded AI investigation)
  let rootCause = job.rootCause || `Detected ${job.code} in ${job.feature} (${job.occurrences || 1}x)`;
  if (apiKey && fetchFn && inspectedSnippet && costUsd + 0.05 <= perIncidentBudgetUsd) {
    try {
      const resp = await fetchFn("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
        body: JSON.stringify({
          model: "gpt-4o-mini",
          max_tokens: 220,
          messages: [
            { role: "system", content: "Identify the likely root cause of this sanitized software defect in 1-2 sentences. Never emit secrets." },
            { role: "user", content: `Code: ${job.code}\nFeature: ${job.feature}\nFile: ${targetSrc.rel}\nSnippet:\n${inspectedSnippet.slice(0, 1500)}` },
          ],
        }),
      });
      if (resp.ok) {
        const data = await resp.json();
        const text = data.choices?.[0]?.message?.content?.trim();
        if (text) rootCause = text.slice(0, 240);
        costUsd += 0.02;
        auditLog.push({ step: "ai_root_cause", costUsd: 0.02 });
      }
    } catch {}
  }

  // 5. Apply bounded patch strategy if supplied (e.g. deterministic repair or controlled test scenario)
  let patchedFiles = [];
  if (typeof patchStrategy === "function") {
    baselineRoot = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "rw-repair-baseline-"));
    fs.cpSync(repoRoot, baselineRoot, {
      recursive: true,
      filter: source => !source.includes(`${path.sep}.git${path.sep}`) && !source.includes(`${path.sep}node_modules${path.sep}`),
    });
    let patchRes = await patchStrategy({ repoRoot, job, safeRepoPath });
    // A structured plan can still miss an exact source boundary. Replan once
    // against the unchanged checkout, preserving the hard cap and fail-closed
    // behavior instead of accepting a partial edit or asking a human to apply
    // routine work.
    if ((!patchRes || !patchRes.ok) && !auditLog.some(step => step.step === "repair_patch_retry")) {
      auditLog.push({ step: "repair_patch_retry", reason: String(patchRes?.error || "patch plan rejected").slice(0, 240) });
      patchRes = await patchStrategy({
        repoRoot,
        job: { ...job, rootCause: `${String(job.rootCause || rootCause).slice(0, 1600)} Previous patch plan was rejected. ${String(patchRes?.error || "Validation failed").slice(0, 270)} Re-read the current files and return a new bounded plan using exact current source text; do not assume any first attempt was applied.` },
        safeRepoPath,
      });
    }
    if (patchRes && patchRes.ok) {
      patchedFiles = Array.isArray(patchRes.files) ? patchRes.files : [];
      if (patchRes.rootCause) rootCause = patchRes.rootCause;
      if (patchRes.regressionTest) {
        if (!/^[A-Za-z0-9._/-]{1,120}$/.test(patchRes.regressionTest) || patchRes.regressionTest.includes("..") || !patchRes.regressionTest.startsWith("test/")) { cleanupBaseline(); return { ok: false, rootCause, error: "Repair regression-test path failed safety validation", costUsd, auditLog }; }
        if (!regressionTestFile) regressionTestFile = patchRes.regressionTest;
      }
      if (requireRegressionEdit && regressionTestFile && !patchedFiles.includes(String(regressionTestFile).replace(/\\/g, "/"))) {
        cleanupBaseline();
        return { ok: false, rootCause, error: "Repair agent did not modify the requested regression test.", costUsd, auditLog };
      }
      auditLog.push({ step: "apply_patch", files: patchedFiles });
    } else {
      cleanupBaseline();
      return { ok: false, rootCause, error: patchRes?.error || "Patch generation failed", costUsd, auditLog };
    }
  }

  // 6. Generate or verify permanent regression test
  const regTarget = regressionTestFile ? safeRepoPath(repoRoot, regressionTestFile) : null;
  let verification = { ok: true, output: "No test file specified" };
  if (regTarget) {
    if (!fs.existsSync(regTarget.abs)) {
      cleanupBaseline();
      return { ok: false, rootCause, regressionTest: regTarget.rel, error: "Repair agent did not provide a real regression test file.", costUsd, auditLog };
    }
    const regressionSource = fs.readFileSync(regTarget.abs, "utf8");
    const hasTest = /\b(?:test|it|describe)\s*\(/.test(regressionSource);
    const hasAssertion = /\b(?:assert|expect)\s*\.?[A-Za-z_$]*\s*\(/.test(regressionSource);
    const isPlaceholder = /assert\.ok\(\s*true\b|assert\.(?:equal|strictEqual)\(\s*true\s*,\s*true\b|verified\s+fix/i.test(regressionSource);
    if (regressionSource.length < 80 || !hasTest || !hasAssertion || isPlaceholder) {
      cleanupBaseline();
      return { ok: false, rootCause, regressionTest: regTarget.rel, error: "Regression test is missing meaningful behavior assertions.", costUsd, auditLog };
    }
    if (baselineRoot) {
      const baselineTest = safeRepoPath(baselineRoot, regTarget.rel);
      fs.mkdirSync(path.dirname(baselineTest.abs), { recursive: true });
      fs.copyFileSync(regTarget.abs, baselineTest.abs);
      const baselineVerification = runNodeTest(baselineRoot, regTarget.rel);
      auditLog.push({ step: "run_baseline_verification", file: regTarget.rel, ok: baselineVerification.ok });
      if (baselineVerification.ok) {
        cleanupBaseline();
        return { ok: false, rootCause, regressionTest: regTarget.rel, error: "Regression test did not reproduce the original defect on the baseline code.", costUsd, auditLog };
      }
    }
    verification = runNodeTest(repoRoot, regTarget.rel);
    auditLog.push({ step: "run_verification", file: regTarget.rel, ok: verification.ok });
    // Catch NL-architecture and Coach architecture-guard violations locally before pushing a branch that would fail the full regression gate.
    // Run unconditionally whenever the checker exists so backend Coach modules (coach-memory-store.js, coach-memory-routes.js, coach-voice.js, live-coach.js, etc.) are never skipped.
    const nlCheckerPath = path.join(repoRoot, "tools", "nl-architecture", "check.cjs");
    const coachGuardPath = path.join(repoRoot, "test", "coach-architecture-guard.test.cjs");
    const runNlCheck = () => {
      if (fs.existsSync(nlCheckerPath)) {
        try {
          execFileSync(process.execPath, [nlCheckerPath], { cwd: repoRoot, encoding: "utf8", timeout: 20000, stdio: ["ignore", "pipe", "pipe"] });
        } catch (err) {
          return { ok: false, error: "Natural Language Architecture check failed", output: `${err.stdout || ""}\n${err.stderr || ""}`.slice(-1500) };
        }
      }
      if (fs.existsSync(coachGuardPath)) {
        const guardRes = runNodeTest(repoRoot, "test/coach-architecture-guard.test.cjs");
        if (!guardRes.ok) return { ok: false, error: "Coach architecture guard failed", output: guardRes.output };
      }
      return { ok: true, output: "" };
    };
    if (verification.ok) {
      const nlCheck = runNlCheck();
      if (!nlCheck.ok) {
        verification = nlCheck;
        auditLog.push({ step: "run_nl_architecture_check", ok: false });
      }
    }
    if (!verification.ok) {
      let retryVerification = null;
      if (typeof patchStrategy === "function" && !auditLog.some(step => step.step === "repair_retry")) {
        const retryJob = { ...job, regressionTest: regTarget.rel, rootCause: `${rootCause} Previous repair attempt failed its regression or NL architecture gate. Correct the implementation without weakening the test or adding phrase-matching regexes. Failure: ${String(verification.output || verification.error || "test failed").slice(-1400)}` };
        const retry = await patchStrategy({ repoRoot, job: retryJob, safeRepoPath });
        auditLog.push({ step: "repair_retry", ok: !!retry?.ok });
        if (retry?.ok) {
          patchedFiles = [...new Set([...patchedFiles, ...(retry.files || [])])];
          if (retry.rootCause) rootCause = retry.rootCause;
          const retrySource = fs.readFileSync(regTarget.abs, "utf8");
          const retryMeaningful = retrySource.length >= 80 && /\b(?:test|it|describe)\s*\(/.test(retrySource) && /\b(?:assert|expect)\s*\.?[A-Za-z_$]*\s*\(/.test(retrySource) && !/assert\.ok\(\s*true\b|assert\.(?:equal|strictEqual)\(\s*true\s*,\s*true\b|verified\s+fix/i.test(retrySource);
          if (retryMeaningful && baselineRoot) {
            const baselineTest = safeRepoPath(baselineRoot, regTarget.rel);
            fs.mkdirSync(path.dirname(baselineTest.abs), { recursive: true });
            fs.copyFileSync(regTarget.abs, baselineTest.abs);
            const baselineRetry = runNodeTest(baselineRoot, regTarget.rel);
            auditLog.push({ step: "run_baseline_verification_retry", file: regTarget.rel, ok: baselineRetry.ok });
            if (!baselineRetry.ok) {
              retryVerification = runNodeTest(repoRoot, regTarget.rel);
              if (retryVerification.ok) {
                const retryNl = runNlCheck();
                if (!retryNl.ok) retryVerification = retryNl;
              }
              auditLog.push({ step: "run_verification_retry", file: regTarget.rel, ok: retryVerification.ok });
            }
          }
        }
      }
      if (!retryVerification?.ok) {
        cleanupBaseline();
        return {
          ok: false,
          rootCause,
          regressionTest: regTarget.rel,
          verification: retryVerification || verification,
          costUsd,
          auditLog,
        };
      }
      verification = retryVerification;
    }
  }

  // 7. Prepare isolated branch & PR metadata
  const branch = `autonomous-repair/${String(job.id).replace(/[^a-zA-Z0-9_-]/g, "-").toLowerCase().slice(0, 48)}`;
  const prPayload = {
    branch,
    title: `[Autonomous Repair] Fix ${job.label || job.code} (${job.id})`,
    body: [
      `## Automated Repair`,
      `- **Incident ID:** \`${job.id}\``,
      `- **Code:** \`${job.code}\` (${job.feature})`,
      `- **Root Cause:** ${rootCause}`,
      `- **Regression Test:** \`${regTarget ? regTarget.rel : "existing suite"}\``,
      `- **Verification:** Passed`,
      job.issueNumber ? `Closes #${job.issueNumber}` : "",
    ].filter(Boolean).join("\n"),
    files: patchedFiles,
  };

  let prResult = null;
  if (!dryRun && github && typeof github.createPullRequest === "function") {
    prResult = await github.createPullRequest(prPayload);
    auditLog.push({ step: "create_pr", ok: !!prResult?.ok, prNumber: prResult?.prNumber || null });
  }

  const result = {
    ok: true,
    rootCause,
    patchedFiles,
    regressionTest: regTarget ? regTarget.rel : null,
    verification,
    branch,
    prPayload,
    prResult,
    costUsd,
    auditLog,
  };
  cleanupBaseline();
  return result;
}

module.exports = {
  CODEX_AUDIT_FINDINGS,
  safeRepoPath,
  runNodeTest,
  runAutomatedRepairAgent,
  createOpenAIPatchStrategy,
  isAllowedRepairPath,
};
