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
      { dow: 5, day: "Friday", name: "Friday Strength", reason: "late shift" },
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
    const sysMatch = appSrc.match(/(?:return|const intro\s*=)\s*`You are \$\{[\s\S]*?\}, (a practical fitness coach\.[\s\S]*?)The athlete logs weights/);
    const parts = [];
    if (sysMatch) {
      parts.push("You are BeyondRep Coach, " + sysMatch[1].replace(/\$\{[^}]+\}/g, "").replace(/\s+/g, " ").trim());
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

  return [
    realRules,
    `Authorized unified tools (${(coachTools.UNIFIED_REALTIME_TOOLS || []).length}): ${toolNames}.`,
    "To inspect saved history, nutrition, memory, plan, or reminders, or to run Personal Trainer analysis, emit a ```beyondrep-tools``` JSON block (for example: {\"tool\":\"read\",\"kind\":\"history\"} or {\"tool\":\"coach_analyze\",\"mode\":\"running_coaching\"}). For schedule, plan, reminder, or memory changes, emit the matching tool call; the app validates and presents it for review and confirmation. Never claim a change is saved before the app confirms it.",
    "Use saved records and memory below before asking the athlete to repeat anything already recorded. Only cite numbers present in the records or tool results; if something is not recorded, say so plainly.",
    capPrompt,
    `Saved athlete records & context:\n${applicationState}`,
    memoryLines ? `Saved persistent Coach memory (cross-session):\n${memoryLines}` : "",
    `Evaluation context — capability: ${String(capability || "mixed").slice(0, 60)}; communication style: ${String(style || "natural").slice(0, 40)}.`,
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
    if (kind === "athlete_history") {
      const digest = typeof coachIntelligence.buildAthleteHistory === "function"
        ? coachIntelligence.buildAthleteHistory({ sessions: fixture.sessions, units: fixture.profile.units, now: fixture.nowMs })
        : {};
      return {
        ok: true, saved: false, tool: "read", kind,
        data: {
          goals: fixture.profile.goals,
          specificGoal: fixture.profile.outcome,
          currentPlan: { name: fixture.program.name, weeksTotal: fixture.program.weeksTotal },
          runs: fixture.sessions.filter(s => s.exercises.some(e => e.kind === "cardio")),
          strength: fixture.sessions.filter(s => s.exercises.some(e => e.kind === "strength")),
          missedWorkouts: fixture.missedWorkouts,
          memories: fixture.memories,
          notRecorded: fixture.notSaved,
          ...digest,
        },
      };
    }
    if (kind === "exercise") {
      const query = String(call.args?.exercise || rawCall.exercise || "").trim().toLowerCase();
      const rows = [];
      for (const s of fixture.sessions) {
        for (const e of s.exercises) {
          if (!query || e.name.toLowerCase().includes(query) || e.exId.toLowerCase().includes(query)) {
            rows.push({ date: new Date(s.start).toISOString().slice(0, 10), sessionId: s.id, exercise: e.name, exId: e.exId, kind: e.kind, sets: e.sets });
          }
        }
      }
      return {
        ok: true, saved: false, tool: "read", kind,
        data: { query: query || null, sessions: rows, notRecorded: fixture.notSaved },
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
        const plannedDays = fixture.program?.blocks?.[0]?.days || [];
        const missedWorkouts = (fixture.missedWorkouts || []).map(m => {
          const dow = Number.isInteger(m.dow) ? m.dow : 5;
          const matchDay = plannedDays.find(d => d.dow === dow);
          return {
            dow,
            name: m.name || matchDay?.name || "Missed workout",
            missedWorkout: m.name || matchDay?.name || "Missed workout",
            reason: m.reason || "",
            items: matchDay?.items || [],
          };
        });
        analysis = coachIntelligence.planWeeklyRecovery({
          plannedDays,
          missedWorkouts,
          completedDows: [1, 3, 6],
          fatigueLevel: call.fatigueLevel || "normal",
          recoveryCheckIn: fixture.recovery?.checkIn || null,
          todayDow: new Date(fixture.nowMs).getDay(),
          now: fixture.nowMs,
        });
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

async function runCoachTurnWithTools({ ask, coachModel, system, messages, maxTokens = 1200, fixture = createSyntheticAthleteFixture(), maxToolRounds = 2 }) {
  const workingMessages = messages.slice();
  const executedTools = [];
  let finalReply = "";

  for (let round = 0; round <= maxToolRounds; round++) {
    const response = await ask(coachModel, system, workingMessages, { maxTokens, measure: "coach" }, "coach_model_incomplete");
    if (!response.ok || !String(response.value || "").trim()) {
      return { ok: false, reason: response.reason || "coach_invalid_output", toolCalls: executedTools };
    }
    const rawReply = String(response.value).slice(0, 3000);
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
    workingMessages.push({ role: "assistant", content: rawReply });
    workingMessages.push({
      role: "user",
      content: `App tool results (verified seeded athlete records; do not invent unrecorded fields):\n${JSON.stringify(results)}`,
    });
  }

  return { ok: true, value: finalReply, toolCalls: executedTools };
}

module.exports = {
  SYNTHETIC_ATHLETE_FIXTURE,
  createSyntheticAthleteFixture,
  buildRealCoachSystemPrompt,
  extractToolCalls,
  executeSeededCoachTool,
  runCoachTurnWithTools,
};
