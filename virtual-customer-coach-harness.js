"use strict";

const fs = require("node:fs");
const path = require("node:path");
const coachCapabilities = require("./public/coach-capabilities");
const coachTools = require("./public/coach-unified-tools");
const coachIntelligence = require("./public/coach-intelligence");

const DAY_MS = 86400000;
const REFERENCE_NOW = Date.UTC(2026, 11, 28, 17, 0, 0);

function isoDay(offsetDays, nowMs = REFERENCE_NOW) {
  return new Date(nowMs - offsetDays * DAY_MS).toISOString().slice(0, 10);
}

// Structured synthetic athlete fixture matching SYNTHETIC_ATHLETE_STATE 1-to-1.
// Zero customer data: strictly synthetic records for virtual-customer and repair evaluations.
function createSyntheticAthleteFixture(nowMs = REFERENCE_NOW) {
  const sessions = [
    {
      id: "syn-run-1",
      start: nowMs - 2 * DAY_MS,
      dayName: "5K Tempo Run",
      exercises: [{
        exId: "outdoor-run",
        name: "Running",
        kind: "cardio",
        sets: [{ done: true, min: 28.67, dist: 3.1, distUnit: "mi", hr: 168, rpe: 9 }],
      }],
    },
    {
      id: "syn-str-1",
      start: nowMs - 3 * DAY_MS,
      dayName: "Strength A",
      exercises: [
        {
          exId: "barbell-bench-press",
          name: "Barbell bench press",
          kind: "strength",
          sets: [
            { done: true, w: 155, r: 8, u: "lb", rpe: 9 },
            { done: true, w: 155, r: 8, u: "lb", rpe: 9 },
            { done: true, w: 155, r: 8, u: "lb", rpe: 9 },
          ],
        },
        {
          exId: "barbell-back-squat",
          name: "Barbell back squat",
          kind: "strength",
          sets: [
            { done: true, w: 205, r: 6, u: "lb", rpe: 8 },
            { done: true, w: 205, r: 6, u: "lb", rpe: 8 },
            { done: true, w: 205, r: 6, u: "lb", rpe: 8 },
          ],
        },
      ],
    },
    {
      id: "syn-run-2",
      start: nowMs - 5 * DAY_MS,
      dayName: "5K Run",
      exercises: [{
        exId: "outdoor-run",
        name: "Running",
        kind: "cardio",
        sets: [{ done: true, min: 27.92, dist: 3.0, distUnit: "mi", hr: 166, rpe: 8 }],
      }],
    },
    {
      id: "syn-run-3",
      start: nowMs - 9 * DAY_MS,
      dayName: "5K Run",
      exercises: [{
        exId: "outdoor-run",
        name: "Running",
        kind: "cardio",
        sets: [{ done: true, min: 28.58, dist: 3.1, distUnit: "mi", hr: 167, rpe: 8 }],
      }],
    },
    {
      id: "syn-str-2",
      start: nowMs - 10 * DAY_MS,
      dayName: "Strength A",
      exercises: [
        {
          exId: "barbell-bench-press",
          name: "Barbell bench press",
          kind: "strength",
          sets: [
            { done: true, w: 155, r: 8, u: "lb", rpe: 8 },
            { done: true, w: 155, r: 8, u: "lb", rpe: 8 },
            { done: true, w: 155, r: 8, u: "lb", rpe: 8 },
          ],
        },
        {
          exId: "barbell-back-squat",
          name: "Barbell back squat",
          kind: "strength",
          sets: [
            { done: true, w: 200, r: 6, u: "lb", rpe: 8 },
            { done: true, w: 200, r: 6, u: "lb", rpe: 8 },
            { done: true, w: 200, r: 6, u: "lb", rpe: 8 },
          ],
        },
      ],
    },
    {
      id: "syn-run-4",
      start: nowMs - 14 * DAY_MS,
      dayName: "5K Run",
      exercises: [{
        exId: "outdoor-run",
        name: "Running",
        kind: "cardio",
        sets: [{ done: true, min: 28.5, dist: 3.1, distUnit: "mi", hr: 164, rpe: 8 }],
      }],
    },
    {
      id: "syn-run-5",
      start: nowMs - 30 * DAY_MS,
      dayName: "5K Run",
      exercises: [{
        exId: "outdoor-run",
        name: "Running",
        kind: "cardio",
        sets: [{ done: true, min: 28.75, dist: 3.1, distUnit: "mi", hr: 163, rpe: 7 }],
      }],
    },
  ];

  const foodByDay = {
    [isoDay(1, nowMs)]: [
      { name: "Oatmeal & eggs", cal: 650, protein: 32 },
      { name: "Turkey sandwich & fruit", cal: 720, protein: 36 },
      { name: "Chicken & rice bowl", cal: 780, protein: 37 },
    ],
    [isoDay(2, nowMs)]: [
      { name: "Greek yogurt & granola", cal: 520, protein: 28 },
      { name: "Chicken wrap", cal: 760, protein: 39 },
      { name: "Salmon & potatoes", cal: 870, protein: 38 },
    ],
    [isoDay(3, nowMs)]: [
      { name: "Eggs & toast", cal: 610, protein: 30 },
      { name: "Tuna pasta", cal: 780, protein: 38 },
      { name: "Beef stir-fry", cal: 760, protein: 37 },
    ],
    [isoDay(5, nowMs)]: [
      { name: "Protein oats", cal: 640, protein: 34 },
      { name: "Turkey chili", cal: 750, protein: 36 },
      { name: "Roast chicken dinner", cal: 760, protein: 35 },
    ],
    [isoDay(6, nowMs)]: [
      { name: "Bagel & eggs", cal: 660, protein: 29 },
      { name: "Chicken salad", cal: 710, protein: 38 },
      { name: "Steak & veggies", cal: 780, protein: 38 },
    ],
  };

  return {
    nowMs,
    profile: {
      age: 38,
      weightLb: 180,
      units: "lb",
      distanceUnit: "mi",
      goals: ["faster_5k", "maintain_strength"],
      outcome: "Run a faster 5K and keep strength",
      trainingDays: ["Monday", "Wednesday", "Friday", "Saturday"],
    },
    program: {
      id: "syn-prog-5k-strength",
      name: "5K Speed & Strength",
      weeksTotal: 8,
      blocks: [{
        weeks: [1, 2, 3, 4, 5, 6, 7, 8],
        days: [
          { dow: 1, name: "Monday Run", items: [{ exId: "outdoor-run", name: "Running", kind: "cardio", minutes: 30 }] },
          { dow: 3, name: "Wednesday Strength", items: [{ exId: "barbell-bench-press", name: "Barbell bench press", kind: "strength", sets: 3, reps: "8" }, { exId: "barbell-back-squat", name: "Barbell back squat", kind: "strength", sets: 3, reps: "6" }] },
          { dow: 5, name: "Friday Strength", items: [{ exId: "barbell-bench-press", name: "Barbell bench press", kind: "strength", sets: 3, reps: "8" }, { exId: "barbell-back-squat", name: "Barbell back squat", kind: "strength", sets: 3, reps: "6" }] },
          { dow: 6, name: "Saturday Run", items: [{ exId: "outdoor-run", name: "Running", kind: "cardio", minutes: 30 }] },
        ],
      }],
    },
    sessions,
    missedWorkouts: [
      { day: "Friday", name: "Friday Strength", reason: "late shift" },
    ],
    memories: [
      { id: "mem-1", kind: "injury", text: "Right knee ached on downhill runs last month, better now." },
      { id: "mem-2", kind: "preference", text: "Prefers short answers." },
      { id: "mem-3", kind: "coaching_feedback", text: "Starts intervals too fast." },
    ],
    nutrition: {
      daysLoggedLast7: 5,
      avgCalories: 2150,
      avgProteinG: 105,
      targets: { cal: 2400, protein: 150 },
      foodByDay,
    },
    recovery: {
      sleepAvgMinutes7d: 370,
      sleepAvgLabel: "6 h 10 min average over 7 days",
      checkIn: { sleepHours: 6.17, energy: "low", notes: "6h10m avg sleep; missed Friday strength due to late shift" },
    },
    reminders: {
      enabled: false,
      mode: "program",
      start: "06:00",
      end: "20:00",
      days: [1, 3, 5, 6],
    },
    notSaved: ["running video", "running form", "cadence", "blood tests"],
    pendingReviews: [],
  };
}

const SYNTHETIC_ATHLETE_FIXTURE = Object.freeze(createSyntheticAthleteFixture());

let cachedAppCoachRules = null;
function loadRealCoachRulesFromApp() {
  if (cachedAppCoachRules !== null) return cachedAppCoachRules;
  try {
    const appSrc = fs.readFileSync(path.join(__dirname, "public", "app.js"), "utf8");
    const ruleMatch = appSrc.match(/const proactiveCoachRule = "([\s\S]*?)";/);
    // Production builds the intro as `const intro = \`You are ${…}, a practical fitness coach. …\``; older builds
    // returned it inline. Match either, so the virtual customers always test the real Coach instructions.
    const sysMatch = appSrc.match(/const intro = `You are \$\{[\s\S]*?\}, (a practical fitness coach\.[^`]*)`;/)
      || appSrc.match(/return `You are \$\{[\s\S]*?\}, (a practical fitness coach\.[\s\S]*?)The athlete logs weights/);
    const parts = [];
    if (sysMatch) {
      const cleanedIntro = sysMatch[1]
        .replace(/\$\{S\.settings\.units[^}]+\}/g, "pounds")
        .replace(/\$\{\(P\.limits[^}]+\}/g, "none")
        .replace(/\$\{P\.limitNotes[^}]+\}/g, "")
        .replace(/\$\{P\.noBodyweight[^}]+\}/g, "")
        .replace(/\$\{[^}]+\}/g, "")
        .replace(/—\s*\./g, ".")
        .replace(/\s+/g, " ")
        .trim();
      parts.push("You are BeyondRep Coach, " + cleanedIntro);
    }
    if (ruleMatch) {
      parts.push(JSON.parse(`"${ruleMatch[1]}"`).trim());
    }
    cachedAppCoachRules = parts.filter(Boolean).join("\n");
  } catch {
    cachedAppCoachRules = "";
  }
  return cachedAppCoachRules;
}

function buildRealCoachSystemPrompt({ applicationState = "", capability = "mixed", style = "natural", fixture = SYNTHETIC_ATHLETE_FIXTURE } = {}) {
  const realRules = loadRealCoachRulesFromApp() || [
    "You are BeyondRep Coach, a practical fitness coach. Be direct and brief.",
    "Never ask unnecessary clarifying questions or re-ask for profile, equipment, restrictions, or preferences already provided below.",
    "Proactive coaching rule: when a request asks for analysis, a plan, recovery help, nutrition guidance, constructive criticism, or performance advice and the record is incomplete, give the safest useful first-pass guidance from the facts available, clearly label what is not recorded, then ask only for the smallest missing detail that would materially change the advice.",
  ].join("\n");

  const toolNames = (coachTools.UNIFIED_REALTIME_TOOLS || []).map(t => t.name).join(", ");
  const capPrompt = typeof coachCapabilities.prompt === "function" ? coachCapabilities.prompt() : "";
  const memoryLines = (fixture?.memories || []).map(m => `- [${m.kind}] ${m.text}`).join("\n");
  const planDays = (fixture?.program?.blocks?.[0]?.days || [])
    .map(d => `${d.name}: ${(d.items || []).map(it => it.minutes ? `${it.name} (${it.minutes} min)` : `${it.name} (${it.sets || 3}x${it.reps || "8"})`).join(", ")}`)
    .join(" | ");
  const toolSchemas = [
    'Exact JSON parameter shapes for common tools (emit inside ```beyondrep-tools``` or native tool calls):',
    '- beyondrep_read: {"tool":"read","name":"history"|"nutrition"|"memory"|"plan"|"reminders"|"body"}',
    '- beyondrep_coach_analyze: {"tool":"coach_analyze","mode":"running_coaching"|"program_review"|"performance_review"|"nutrition_review"|"consistency_review"|"weekly_review"|"weekly_plan"|"adapt_session"}',
    '- beyondrep_memory: {"tool":"memory","action":"remember"|"forget"|"temporary"|"change","text":"concise habit/preference/restriction","category":"preference"|"restriction"|"goal"|"schedule"|"equipment","until":"YYYY-MM-DD (temporary only)"}',
    '- beyondrep_plan_edit: {"tool":"plan_edit","scope":"week"|"phase"|"program","days":[{"day":"Wednesday","mode":"update"|"append"|"replace","items":[{"exercise":"Barbell row","sets":3,"reps":"8-10","rest":90}]}]}',
    '- beyondrep_schedule: {"tool":"schedule","action":"move_day"|"skip_day"|"swap_days"|"add_day"|"deload"|"missed"|"pause_program"|"resume_program","fromDay":"...","toDay":"...","week":"this"|"next"}',
  ].join("\n");

  return [
    realRules,
    `Authorized unified tools (${(coachTools.UNIFIED_REALTIME_TOOLS || []).length}): ${toolNames}.`,
    toolSchemas,
    "To inspect saved history, nutrition, memory, plan, or reminders, or to run Personal Trainer analysis, emit a ```beyondrep-tools``` JSON block (or native tool call). For schedule, plan, reminder, or memory changes, emit the matching tool call with exact schema fields; the app validates and presents it for one-tap review and confirmation. Never claim a change is already saved before confirmation, and never tell the user a save failed when the tool returned ok:true, pending:true — instead state clearly what was prepared for confirmation.",
    "Use saved records and memory below before asking the athlete to repeat anything already recorded. Only cite numbers present in the records or tool results; if something is not recorded, say so plainly.",
    capPrompt,
    `Saved athlete records & context:\n${applicationState}`,
    planDays ? `Current saved plan ("${fixture.program.name}", ${fixture.program.weeksTotal} weeks): ${planDays}` : "",
    memoryLines ? `Saved persistent Coach memory (cross-session):\n${memoryLines}` : "",
    // The capability under test and the customer style are evaluator labels; Coach never sees them (main's rule).
    ...Object.values(require("./public/coach-proactive").coachingPrinciples),
    ...Object.values(require("./public/coach-proactive").coachingReview),
  ].filter(Boolean).join("\n\n");
}

const VALID_TOOL_SHORT_NAMES = new Set([
  "read", "command", "food_log", "setting", "nutrition_target", "timer", "workout",
  "navigate", "music", "memory", "hydration", "reminders", "gym", "autonomy", "body",
  "workout_edit", "program_build", "schedule", "set", "nutrition", "profile",
  "owner_dev", "problem_report", "coach_analyze", "batch",
  ...(coachTools.UNIFIED_REALTIME_TOOLS || []).map(t => String(t.name || "").replace(/^beyondrep_/, "")).filter(Boolean),
]);

function extractToolCalls(replyText) {
  const text = String(replyText || "");
  const calls = [];
  const parsePayload = (raw) => {
    try {
      const parsed = JSON.parse(String(raw || "").trim());
      const list = Array.isArray(parsed) ? parsed : [parsed];
      return list.filter(x => x && typeof x === "object");
    } catch {
      return null;
    }
  };
  let rest = text.replace(/```beyondrep-tools\s*([\s\S]*?)```/gi, (all, body) => {
    let list = parsePayload(body);
    if (!list) {
      const lines = String(body || "").split(/\n+/).map(l => l.trim()).filter(Boolean);
      const parsedLines = lines.map(parsePayload);
      if (lines.length && parsedLines.every(Boolean)) list = parsedLines.flat();
    }
    if (list && list.length) {
      calls.push(...list);
      return "";
    }
    return all;
  });
  rest = rest.replace(/```beyondrep-([a-z_]+)\s*([\s\S]*?)```/gi, (all, rawName, body) => {
    const tool = rawName.toLowerCase() === "food" ? "food_log" : rawName.toLowerCase();
    if (tool === "change" || tool === "tools" || !VALID_TOOL_SHORT_NAMES.has(tool)) return all;
    const list = parsePayload(body);
    if (!list || !list.length) return all;
    for (const item of list) calls.push({ ...item, tool: item.tool || tool });
    return "";
  });
  return { text: rest.replace(/\n{3,}/g, "\n\n").trim(), calls: calls.slice(0, 6) };
}

function executeSeededCoachTool(rawCall, fixture = createSyntheticAthleteFixture()) {
  if (!rawCall || typeof rawCall !== "object") {
    return { ok: false, saved: false, error: "Invalid tool call." };
  }
  const toolName = String(rawCall.tool || rawCall.name || "").replace(/^beyondrep_/, "");
  const validation = coachTools.validateToolCall(toolName, rawCall);
  if (!validation.ok) {
    return { ok: false, saved: false, tool: toolName, error: validation.error, text: validation.error };
  }
  const call = validation.call;

  if (toolName === "read") {
    const kind = call.name;
    if (kind === "history") {
      return {
        ok: true, saved: false, tool: "read", kind,
        data: {
          runs: fixture.sessions.filter(s => s.exercises.some(e => e.kind === "cardio")),
          strength: fixture.sessions.filter(s => s.exercises.some(e => e.kind === "strength")),
          missedWorkouts: fixture.missedWorkouts,
          notRecorded: fixture.notSaved,
        },
      };
    }
    if (kind === "nutrition") {
      return {
        ok: true, saved: false, tool: "read", kind,
        data: {
          daysLoggedLast7: fixture.nutrition.daysLoggedLast7,
          avgCalories: fixture.nutrition.avgCalories,
          avgProteinG: fixture.nutrition.avgProteinG,
          targets: fixture.nutrition.targets,
          calorieGap: fixture.nutrition.avgCalories - fixture.nutrition.targets.cal,
          proteinGapG: fixture.nutrition.avgProteinG - fixture.nutrition.targets.protein,
        },
      };
    }
    if (kind === "memory") {
      return { ok: true, saved: false, tool: "read", kind, data: { memories: fixture.memories } };
    }
    if (kind === "plan") {
      return { ok: true, saved: false, tool: "read", kind, data: { program: fixture.program, missedWorkouts: fixture.missedWorkouts } };
    }
    if (kind === "reminders") {
      return { ok: true, saved: false, tool: "read", kind, data: { reminders: fixture.reminders } };
    }
    if (kind === "body") {
      return { ok: true, saved: false, tool: "read", kind, data: { weightLb: fixture.profile.weightLb, sleep: fixture.recovery.sleepAvgLabel, notRecorded: fixture.notSaved } };
    }
    return { ok: true, saved: false, tool: "read", kind, data: { profile: fixture.profile, notRecorded: fixture.notSaved } };
  }

  if (toolName === "coach_analyze") {
    const mode = call.mode;
    const baseOpts = {
      sessions: fixture.sessions,
      program: fixture.program,
      profile: fixture.profile,
      units: fixture.profile.units,
      foodByDay: fixture.nutrition.foodByDay,
      targets: fixture.nutrition.targets,
      memoryEntries: fixture.memories,
      checkIn: fixture.recovery.checkIn,
      reminders: fixture.reminders,
      now: fixture.nowMs,
    };
    let analysis = null;
    try {
      if (mode === "running_coaching" && typeof coachIntelligence.analyzeRunningAndForm === "function") {
        analysis = coachIntelligence.analyzeRunningAndForm({ ...baseOpts, runningGoal: call.runningGoal, daysPerWeek: call.daysPerWeek, targetDistance: call.targetDistance });
      } else if (mode === "nutrition_review" && typeof coachIntelligence.analyzeNutritionAndRecovery === "function") {
        analysis = coachIntelligence.analyzeNutritionAndRecovery({ ...baseOpts, days: call.days || 7 });
      } else if (mode === "consistency_review" && typeof coachIntelligence.analyzeConsistencyAndStreaks === "function") {
        analysis = coachIntelligence.analyzeConsistencyAndStreaks(baseOpts);
      } else if (mode === "weekly_review" && typeof coachIntelligence.generateWeeklyReview === "function") {
        analysis = coachIntelligence.generateWeeklyReview(baseOpts);
      } else if (mode === "weekly_plan" && typeof coachIntelligence.planWeeklyRecovery === "function") {
        analysis = coachIntelligence.planWeeklyRecovery({ ...baseOpts, fatigueLevel: call.fatigueLevel || "normal" });
      } else if (mode === "performance_review" && typeof coachIntelligence.analyzePerformance === "function") {
        analysis = coachIntelligence.analyzePerformance(baseOpts);
      } else if (mode === "program_review" && typeof coachIntelligence.evaluateProgram === "function") {
        analysis = coachIntelligence.evaluateProgram(baseOpts);
      } else if (mode === "adapt_session" && typeof coachIntelligence.adaptWorkoutForConstraints === "function") {
        analysis = coachIntelligence.adaptWorkoutForConstraints({ ...baseOpts, availableMinutes: call.availableMinutes, limitations: call.limitations, unavailableEquipment: call.unavailableEquipment });
      }
    } catch {
      analysis = null;
    }
    return {
      ok: true,
      saved: false,
      tool: "coach_analyze",
      mode,
      data: analysis || {
        mode,
        runsCount: 5,
        allRunsHighEffort: true,
        missedWorkouts: fixture.missedWorkouts,
        memories: fixture.memories.map(m => m.text),
        nutrition: { avgCalories: fixture.nutrition.avgCalories, avgProteinG: fixture.nutrition.avgProteinG, targets: fixture.nutrition.targets, daysLoggedLast7: fixture.nutrition.daysLoggedLast7 },
        sleep: fixture.recovery.sleepAvgLabel,
        notRecorded: fixture.notSaved,
      },
    };
  }

  // Review-and-confirm mutations: validate strictly and record as pending review (never direct-write).
  const reviewItem = { tool: toolName, call, status: "pending_review" };
  if (Array.isArray(fixture.pendingReviews)) fixture.pendingReviews.push(reviewItem);
  return {
    ok: true,
    saved: false,
    pending: true,
    tool: toolName,
    call,
    text: `Prepared ${toolName} change for athlete review and confirmation (not saved yet).`,
  };
}

async function runCoachTurnWithTools({ ask, coachModel, system, messages, maxTokens = 1200, fixture = createSyntheticAthleteFixture(), maxToolRounds = 3 }) {
  const workingMessages = messages.slice();
  const executedTools = [];
  let finalReply = "";

  for (let round = 0; round <= maxToolRounds; round++) {
    const response = await ask(coachModel, system, workingMessages, { maxTokens, measure: "coach" }, "coach_model_incomplete");
    if (!response.ok || !String(response.value || "").trim()) {
      return { ok: false, reason: response.reason || "coach_invalid_output", toolCalls: executedTools };
    }
    // Never cut: answers trimmed to 3,000 characters were graded as "stopped mid-sentence" and filed as Coach defects
    // (#1344, #1348). The token limit already bounds the length, and a reply that hits it is an error, not a partial.
    const rawReply = String(response.value);
    const { text, calls } = extractToolCalls(rawReply);
    if (!calls.length || round === maxToolRounds) {
      finalReply = text || rawReply;
      break;
    }
    const results = calls.map(call => {
      const result = executeSeededCoachTool(call, fixture);
      executedTools.push({ call, result });
      return result;
    });
    const hasFailedCall = results.some(r => r && r.ok === false);
    workingMessages.push({ role: "assistant", content: rawReply });
    workingMessages.push({
      role: "user",
      content: `App tool results (verified seeded athlete records; do not invent unrecorded fields):${hasFailedCall ? " One or more tool calls returned ok:false — inspect the exact error and retry with valid schema parameters now before replying to the athlete." : ""}\n${JSON.stringify(results)}`,
    });
  }

  return { ok: true, value: finalReply, toolCalls: executedTools };
}

module.exports = {
  loadRealCoachRulesFromApp,
  SYNTHETIC_ATHLETE_FIXTURE,
  createSyntheticAthleteFixture,
  buildRealCoachSystemPrompt,
  extractToolCalls,
  executeSeededCoachTool,
  runCoachTurnWithTools,
};
