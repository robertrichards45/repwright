"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.resolve(__dirname, "..");
const C = require("../public/coach-actions.js");
const { createRepairPipeline } = require("../repair-manager.js");
const { runAutomatedRepairAgent } = require("../repair-agent.js");

const LIB = [
  { id: "back-squat", n: "Back squat", p: "squat", e: "bb" },
  { id: "barbell-bench-press", n: "Barbell bench press", p: "push", e: "bb" },
  { id: "dumbbell-lateral-raise", n: "Dumbbell lateral raise", p: "push", e: "db" },
  { id: "barbell-bent-over-row", n: "Barbell bent-over row", p: "pull", e: "bb" },
];

function sampleProgram() {
  return {
    id: "p1",
    name: "4-Day Split",
    weeksTotal: 4,
    blocks: [{
      name: "Build",
      weeks: [1, 2, 3, 4],
      days: [
        {
          dow: 2, name: "Lower A",
          items: [
            { exId: "back-squat", ex: "Back squat", kind: "main", sets: 4, reps: "5", load: "225 lb", rest: 180 },
            { exId: "dumbbell-lateral-raise", ex: "Dumbbell lateral raise", kind: "acc", sets: 3, reps: "12", load: "20 lb", rest: 60 },
          ],
        },
        {
          dow: 4, name: "Upper A",
          items: [
            { exId: "barbell-bench-press", ex: "Barbell bench press", kind: "main", sets: 3, reps: "8", load: "185 lb", rest: 120 },
            { exId: "barbell-bent-over-row", ex: "Barbell bent-over row", kind: "acc", sets: 3, reps: "10", load: "155 lb", rest: 90 },
          ],
        },
        {
          dow: 6, name: "Upper B",
          items: [
            { exId: "barbell-bent-over-row", ex: "Barbell bent-over row", kind: "main", sets: 3, reps: "8", load: "165 lb", rest: 120 },
          ],
        },
      ],
    }],
  };
}

function loadAppFunctions(source, fnNames, sandbox) {
  const chunks = [];
  for (const name of fnNames) {
    const start = source.indexOf(`async function ${name}(`);
    assert.ok(start >= 0, `Could not find async function ${name} in public/app.js`);
    let depth = 0, i = source.indexOf("{", start), end = -1;
    for (; i < source.length; i++) {
      if (source[i] === "{") depth++;
      else if (source[i] === "}") { depth--; if (depth === 0) { end = i + 1; break; } }
    }
    assert.ok(end > start, `Unbalanced braces for ${name}`);
    chunks.push(source.slice(start, end));
  }
  const ctx = vm.createContext(sandbox);
  vm.runInContext(chunks.join("\n;\n"), ctx);
  return ctx;
}

test("Owner reports retain agent preference but use exactly one automatic workflow, never an issue mention", async () => {
  const prev = process.env.RW_CLAUDE_AGENT_ENABLED;
  delete process.env.RW_CLAUDE_AGENT_ENABLED;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rw-repair-agent-default-"));
  const createdIssues = [];
  const dispatched = [];
  const gh = {
    configured: true,
    repo: "robertrichards45/repwright",
    async createIssue(payload) { createdIssues.push(payload); const issueNumber=900+createdIssues.length; return { ok: true, issueNumber, issueUrl: "https://github.com/x/issues/"+issueNumber }; },
    async dispatchWorkflow(payload) { dispatched.push(payload); return { ok: true, runId: "run-901" }; },
  };
  try {
    const pipe = createRepairPipeline(dir, { github: gh });
    const res = await pipe.submitDeveloperIssue({
      title: "Cannot move missed exercise to free day",
      category: "schedule",
      description: "Coach refused moving a missed lift onto an open rest day.",
      priority: "high",
    });
    assert.equal(res.ok, true);
    assert.equal(res.dispatched, true);
    assert.equal(res.job.agent, "codex");
    assert.doesNotMatch(createdIssues[0].body, /@(codex|claude)\b/i);
    assert.equal(dispatched.length,1);
    assert.equal(res.job.dispatchReceipt.status,"accepted_unverified");
    assert.equal(dispatched[0].workflow, "autonomous-repair-live.yml");

    process.env.RW_CLAUDE_AGENT_ENABLED = "1";
    const resClaude = await pipe.submitDeveloperIssue({
      title: "Second issue with Claude enabled",
      category: "coach",
      description: "Confirmed issue while Claude agent is enabled.",
    });
    assert.equal(resClaude.job.agent, "claude");
    assert.doesNotMatch(createdIssues[1].body, /@(codex|claude)\b/i);
    assert.equal(dispatched.length,2);
    assert.equal(dispatched[1].workflow,"autonomous-repair-live.yml");
    assert.equal(resClaude.job.dispatchReceipt.status,"accepted_unverified");
  } finally {
    if (prev === undefined) delete process.env.RW_CLAUDE_AGENT_ENABLED;
    else process.env.RW_CLAUDE_AGENT_ENABLED = prev;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Autonomous Repair Live workflow uses Node 24 matching package.json engines", () => {
  const yml = fs.readFileSync(path.join(ROOT, ".github", "workflows", "autonomous-repair-live.yml"), "utf8");
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
  assert.equal(pkg.engines.node, "24.x");
  assert.match(yml, /node-version:\s*["']?24["']?/);
  assert.doesNotMatch(yml, /node-version:\s*["']?22["']?/);
});

test("Autonomous repair agent blocks patches that fail NL architecture check before pushing", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rw-repair-nl-gate-"));
  try {
    fs.mkdirSync(path.join(dir, "public"), { recursive: true });
    fs.mkdirSync(path.join(dir, "test"), { recursive: true });
    fs.mkdirSync(path.join(dir, "tools", "nl-architecture"), { recursive: true });
    fs.writeFileSync(path.join(dir, "public", "sample.js"), "module.exports = { ok: () => false };\n");
    fs.writeFileSync(path.join(dir, "tools", "nl-architecture", "check.cjs"),
      "const fs=require('fs');const s=fs.readFileSync('public/sample.js','utf8');if(s.includes('BAD_REGEX')){console.error('NL violation');process.exit(1);}\n");

    const res = await runAutomatedRepairAgent({
      repoRoot: dir,
      job: { id: "nl-gate-test", code: "coach.false_refusal", feature: "coach", rootCause: "Test NL gate" },
      regressionTestFile: "test/sample.test.cjs",
      requireRegressionEdit: true,
      dryRun: true,
      patchStrategy: async ({ repoRoot }) => {
        fs.writeFileSync(path.join(repoRoot, "public", "sample.js"), "const BAD_REGEX = /hi/; module.exports = { ok: () => true };\n");
        fs.writeFileSync(path.join(repoRoot, "test", "sample.test.cjs"),
          "const test=require('node:test'),assert=require('node:assert/strict');const m=require('../public/sample.js');test('works',()=>{assert.equal(m.ok(),true);});\n");
        return { ok: true, files: ["public/sample.js", "test/sample.test.cjs"], regressionTest: "test/sample.test.cjs", rootCause: "bad regex fix" };
      },
    });
    assert.equal(res.ok, false);
    assert.ok(res.auditLog.some(s => s.step === "run_nl_architecture_check" && s.ok === false));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("planExerciseMove schedules a missed main lift or accessory onto a free rest day without modifying the past day", () => {
  const p = sampleProgram();
  // Sunday (dow 0) is a free day; Back squat is the sole main lift on Tuesday (dow 2).
  const makeup = C.planExerciseMove(p, {
    exId: "back-squat", from: 2, to: 0, scope: "week", currentWeek: 1, week: 1, allowFreeDay: true, copy: true,
  }, LIB);
  assert.ok(makeup.next, makeup.invalid);
  assert.equal(makeup.createdDay, true);
  assert.equal(makeup.copied, true);
  const wk1 = makeup.next.blocks.find(b => b.weeks.includes(1));
  const sun = wk1.days.find(d => d.dow === 0);
  const tue = wk1.days.find(d => d.dow === 2);
  assert.ok(sun, "free day Sunday was created");
  assert.equal(sun.items.length, 1);
  assert.equal(sun.items[0].exId, "back-squat");
  assert.equal(sun.items[0].load, "225 lb");
  assert.ok(tue.items.some(i => i.exId === "back-squat"), "past Tuesday workout stays untouched");

  // Default recurring program move preserves existing guards (noday on free day, main lift kept).
  assert.equal(C.planExerciseMove(p, { exId: "dumbbell-lateral-raise", to: 0, scope: "program", currentWeek: 1 }, LIB).reason, "noday");
  assert.equal(C.planExerciseMove(p, { exId: "back-squat", from: 2, to: 4, scope: "program", currentWeek: 1 }, LIB).reason, "main");
});

test("coachDayMove moves today's workout (Saturday) to upcoming Thursday via one-time dayOverrides instead of refusing as past", async () => {
  const appSrc = fs.readFileSync(path.join(ROOT, "public", "app.js"), "utf8");
  const p = sampleProgram();
  // Saturday 2026-12-26; week 1 started Monday 2026-12-21; Thursday 2026-12-31 is open in week 2 (remove Thu in week 2).
  p.blocks = [
    { name: "Build", weeks: [1], days: p.blocks[0].days },
    { name: "Build", weeks: [2, 3, 4], days: p.blocks[0].days.filter(d => d.dow !== 4) },
  ];
  const now = new Date(2026, 11, 26, 12, 0, 0); // Sat Dec 26, 2026
  const ymd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, 12, 0, 0);
  const mondayOf = d => addDays(d, -((d.getDay() + 6) % 7));
  const programWeekAt = (d, startDate) => {
    const [y, m, day] = startDate.split("-").map(Number);
    const s = new Date(y, m - 1, day, 12, 0, 0);
    return Math.floor((d - s) / 86400000 / 7) + 1;
  };
  const S = { startDate: "2026-12-21", dayOverrides: {}, missedDismissed: {} };
  const offered = [];
  const posted = [];
  const ctx = loadAppFunctions(appSrc, ["coachDayMove"], {
    RWCoachActions: C,
    RWDB: { scheduleStamp: st => JSON.stringify(st.dayOverrides) },
    DOWL: ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"],
    S, SESS: [], ACTIVE: null,
    prog: () => p,
    curWeek: () => 1,
    trainingDate: () => now,
    trainingDay: d => ymd(d || now),
    ymd, addDays, mondayOf, programWeekAt,
    fmtDate: d => ymd(d),
    matchesPlanDay: () => false,
    scheduledDayFor: (pr, wk, dow) => pr.blocks.find(b => b.weeks.includes(wk))?.days.find(d => d.dow === dow) || null,
    scheduleFields: () => ({ dayOverrides: JSON.parse(JSON.stringify(S.dayOverrides)), missedDismissed: JSON.parse(JSON.stringify(S.missedDismissed)) }),
    applyScheduleChange: async (_exp, next) => { S.dayOverrides = next.dayOverrides; S.missedDismissed = next.missedDismissed; return true; },
    offerCoachChange: async (_q, meta, fn) => { offered.push({ meta, fn }); },
    offerProgramPlan: async () => { throw new Error("should use one-time dayOverrides for cross-week move"); },
    coachPost: async (_q, text) => { posted.push(text); },
    coachAsk: async (_q, text, meta) => { posted.push({ ask: text, meta }); },
    render: () => {},
    scopeInSentence: s => s,
  });

  await ctx.coachDayMove("move today to thursday", { from: 6, to: 4, scope: "week" });
  assert.equal(posted.length, 0, `Unexpected refusal: ${JSON.stringify(posted)}`);
  assert.equal(offered.length, 1, "Expected one-time cross-week move review");
  assert.match(offered[0].meta.rows[0].after, /Thursday \(2026-12-31\)/);
  const saved = await offered[0].fn();
  assert.equal(saved.ok, true);
  assert.equal(S.dayOverrides["2026-12-26"].type, "rest");
  assert.equal(S.dayOverrides["2026-12-26"].to, "2026-12-31");
  assert.equal(S.dayOverrides["2026-12-31"].type, "moved");
  assert.equal(S.dayOverrides["2026-12-31"].from, "2026-12-26");
});

test("coachDayMove offers replace (not impossible past swap) when moving a missed earlier workout onto an occupied today", async () => {
  const appSrc = fs.readFileSync(path.join(ROOT, "public", "app.js"), "utf8");
  const p = sampleProgram();
  const now = new Date(2026, 11, 26, 12, 0, 0); // Sat Dec 26, 2026; Thu Dec 24 was missed
  const ymd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, 12, 0, 0);
  const programWeekAt = (d, startDate) => {
    const [y, m, day] = startDate.split("-").map(Number);
    return Math.floor((d - new Date(y, m - 1, day, 12, 0, 0)) / 86400000 / 7) + 1;
  };
  const S = { startDate: "2026-12-21", dayOverrides: {}, missedDismissed: {} };
  const asked = [];
  const offeredPlans = [];
  const ctx = loadAppFunctions(appSrc, ["coachDayMove"], {
    RWCoachActions: C,
    RWDB: { scheduleStamp: st => JSON.stringify(st.dayOverrides) },
    DOWL: ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"],
    S, SESS: [], ACTIVE: null,
    prog: () => p,
    curWeek: () => 1,
    trainingDate: () => now,
    ymd, addDays, programWeekAt,
    matchesPlanDay: () => false,
    coachPost: async (_q, text) => { throw new Error(`Unexpected refusal: ${text}`); },
    coachAsk: async (_q, text, meta) => { asked.push({ text, meta }); },
    offerProgramPlan: async (_q, plan, meta) => { offeredPlans.push({ plan, meta }); },
    scopeInSentence: s => s,
  });

  // Move missed Thursday (4) to occupied Saturday (6)
  await ctx.coachDayMove("move thursday to today", { from: 4, to: 6, scope: "week" });
  assert.equal(asked.length, 1);
  assert.equal(asked[0].meta.request.replace, true);
  assert.equal(asked[0].meta.request.copy, true);
  assert.ok(!asked[0].meta.request.swap, "must not offer an impossible swap back into a past day");

  // Accepting the offered replace request succeeds instead of refusing with 'past'
  await ctx.coachDayMove("yes", { ...asked[0].meta.request, scope: "week" });
  assert.equal(offeredPlans.length, 1);
  assert.ok(offeredPlans[0].plan.next);
});

test("coachExerciseMove schedules a missed exercise from a completed past workout onto a free day without refusing", async () => {
  const appSrc = fs.readFileSync(path.join(ROOT, "public", "app.js"), "utf8");
  const p = sampleProgram();
  const now = new Date(2026, 11, 26, 12, 0, 0); // Sat Dec 26; Tue Dec 22 logged (user skipped back squat)
  const ymd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, 12, 0, 0);
  const programWeekAt = (d, startDate) => {
    const [y, m, day] = startDate.split("-").map(Number);
    return Math.floor((d - new Date(y, m - 1, day, 12, 0, 0)) / 86400000 / 7) + 1;
  };
  const S = { startDate: "2026-12-21", dayOverrides: {} };
  const SESS = [{ programId: "p1", wk: 1, dow: 2, start: +new Date(2026, 11, 22, 10, 0, 0), end: +new Date(2026, 11, 22, 11, 0, 0) }];
  const offered = [];
  const ctx = loadAppFunctions(appSrc, ["coachExerciseMove"], {
    RWCoachActions: C,
    DOWL: ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"],
    S, SESS,
    prog: () => p,
    coachKnownExercises: () => LIB,
    curWeek: () => 1,
    coachWeekFor: d => programWeekAt(d, S.startDate),
    blockFor: (pr, wk) => pr.blocks.find(b => b.weeks.includes(wk)),
    matchesPlanDay: (s, pr, wk, dow) => s.programId === pr.id && s.wk === wk && s.dow === dow,
    trainingDate: () => now,
    ymd, addDays, programWeekAt,
    coachPost: async (_q, text) => { throw new Error(`Unexpected refusal: ${text}`); },
    coachAsk: async () => {},
    offerProgramPlan: async (_q, plan, meta) => { offered.push({ plan, meta }); },
    scopeInSentence: s => s,
  });

  // Move missed Back squat from completed Tuesday (2) to free Sunday (0) in week 1
  await ctx.coachExerciseMove("move back squat to sunday this week", { exercise: "back squat", from: 2, to: 0, scope: "week" });
  assert.equal(offered.length, 1);
  assert.ok(offered[0].plan.next, offered[0].plan.invalid);
  assert.equal(offered[0].plan.copied, true);
  assert.equal(offered[0].plan.createdDay, true);
  const wk1 = offered[0].plan.next.blocks.find(b => b.weeks.includes(1));
  assert.ok(wk1.days.find(d => d.dow === 0)?.items.some(i => i.exId === "back-squat"));
  assert.ok(wk1.days.find(d => d.dow === 2)?.items.some(i => i.exId === "back-squat"));
});
