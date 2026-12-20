/* BeyondRep Unified Coach Tool Registry & Conversational Context (2026-12-20).
 * Shared by server-side OpenAI Realtime sessions (live-coach.js) and client-side
 * typed & live voice execution (app.js / live-coach.js) so Coach operates the entire
 * user-facing app through one validated, verified function interface.
 * Never exposes owner/admin functions, raw DB access, or arbitrary code execution. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.RWCoachUnifiedTools = api;
})(typeof window !== "undefined" ? window : globalThis, function () {
  "use strict";

  const READ_KINDS = [
    "history", "exercise", "nutrition", "restaurant", "body",
    "plan", "memory", "help", "settings", "tests", "reminders",
  ];
  const TIMER_ACTIONS = [
    "start_rest", "pause", "resume", "reset", "extend", "start_timed_exercise", "status",
  ];
  const WORKOUT_ACTIONS = [
    "start", "pause", "resume", "complete", "skip_exercise", "next_exercise", "previous_exercise", "undo", "switch_program", "status",
  ];
  const NAV_SCREENS = [
    "today", "train", "fuel", "progress", "library", "more", "learn", "settings", "coach",
  ];
  const MUSIC_ACTIONS = ["play", "pause", "next", "previous", "status"];
  const MEMORY_ACTIONS = ["remember", "forget", "temporary"];

  const UNIFIED_REALTIME_TOOLS = [
    {
      type: "function",
      name: "beyondrep_read",
      description: "Read verified user-facing BeyondRep data (workout history, exercise PRs, nutrition diary, restaurant menus, body measurements, training plan schedule, Coach memories, app help guides, settings, fitness tests, or workout reminders).",
      parameters: {
        type: "object",
        properties: {
          kind: { type: "string", enum: READ_KINDS, description: "Which BeyondRep data source to read." },
          args: { type: "object", description: "Optional read filter (e.g. {days:30}, {exercise:'bench press'}, {date:'today'}, {query:'...'})." },
        },
        required: ["kind"],
        additionalProperties: false,
      },
    },
    {
      type: "function",
      name: "beyondrep_timer",
      description: "Control the real BeyondRep rest or timed-exercise timer immediately and verify its state.",
      parameters: {
        type: "object",
        properties: {
          action: { type: "string", enum: TIMER_ACTIONS, description: "Timer action to execute." },
          seconds: { type: "number", description: "Duration in seconds (5 to 3600) for start_rest, extend, or start_timed_exercise." },
          label: { type: "string", description: "Optional exercise or timer label (under 60 chars)." },
        },
        required: ["action"],
        additionalProperties: false,
      },
    },
    {
      type: "function",
      name: "beyondrep_workout",
      description: "Control the active workout session (start, pause, resume, skip current exercise, advance to next/previous exercise, or check status). Never discards workouts.",
      parameters: {
        type: "object",
        properties: {
          action: { type: "string", enum: WORKOUT_ACTIONS, description: "Workout session or program control action." },
          reason: { type: "string", description: "Optional short reason or program name (under 120 chars)." },
        },
        required: ["action"],
        additionalProperties: false,
      },
    },
    {
      type: "function",
      name: "beyondrep_navigate",
      description: "Open a BeyondRep screen or Library tab for the athlete.",
      parameters: {
        type: "object",
        properties: {
          screen: { type: "string", enum: NAV_SCREENS, description: "Destination screen." },
          tab: { type: "string", description: "Optional sub-tab (e.g. programs, discover, workouts, exercises)." },
        },
        required: ["screen"],
        additionalProperties: false,
      },
    },
    {
      type: "function",
      name: "beyondrep_music",
      description: "Control supported in-app or system music playback without interrupting Coach.",
      parameters: {
        type: "object",
        properties: {
          action: { type: "string", enum: MUSIC_ACTIONS, description: "Playback action." },
        },
        required: ["action"],
        additionalProperties: false,
      },
    },
    {
      type: "function",
      name: "beyondrep_memory",
      description: "Remember, forget, or save a temporary preference, physical restriction, equipment note, or goal.",
      parameters: {
        type: "object",
        properties: {
          action: { type: "string", enum: MEMORY_ACTIONS, description: "Memory operation." },
          text: { type: "string", description: "Clear preference, restriction, or note to remember/forget (under 240 chars)." },
          until: { type: "string", description: "Optional YYYY-MM-DD end date for temporary notes." },
          category: { type: "string", description: "Optional category (preference, restriction, equipment, goal, schedule)." },
        },
        required: ["action", "text"],
        additionalProperties: false,
      },
    },
  ];

  const cleanStr = (v, max = 200) => String(v ?? "").replace(/[\u0000-\u001f\u007f<>`]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

  function validateToolCall(name, rawArgs = {}) {
    const args = rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs) ? rawArgs : {};
    const shortName = String(name || "").replace(/^beyondrep_/, "");

    if (shortName === "read") {
      const kind = String(args.kind || args.name || "").trim();
      if (!READ_KINDS.includes(kind)) return { ok: false, error: "Unsupported read kind." };
      const safeArgs = args.args && typeof args.args === "object" && !Array.isArray(args.args) ? args.args : {};
      return { ok: true, tool: "read", call: { tool: "read", name: kind, args: safeArgs } };
    }

    if (shortName === "timer") {
      const action = String(args.action || "").trim();
      if (!TIMER_ACTIONS.includes(action)) return { ok: false, error: "Unsupported timer action." };
      let seconds = args.seconds != null ? Math.round(Number(args.seconds)) : null;
      if (["start_rest", "extend", "start_timed_exercise"].includes(action)) {
        if (seconds == null && action === "extend") seconds = 30;
        if (seconds == null && action === "start_rest") seconds = 90;
        if (!Number.isFinite(seconds) || seconds < 5 || seconds > 3600) {
          return { ok: false, error: "Timer duration must be between 5 and 3600 seconds." };
        }
      }
      return { ok: true, tool: "timer", call: { tool: "timer", action, seconds, label: cleanStr(args.label, 60) } };
    }

    if (shortName === "workout") {
      const action = String(args.action || "").trim();
      if (!WORKOUT_ACTIONS.includes(action)) return { ok: false, error: "Unsupported workout action." };
      return { ok: true, tool: "workout", call: { tool: "workout", action, reason: cleanStr(args.reason, 120) } };
    }

    if (shortName === "navigate") {
      const screen = String(args.screen || "").trim().toLowerCase();
      if (!NAV_SCREENS.includes(screen)) return { ok: false, error: "Unsupported navigation target." };
      const tab = cleanStr(args.tab, 32).toLowerCase();
      return { ok: true, tool: "navigate", call: { tool: "navigate", screen, tab } };
    }

    if (shortName === "music") {
      const action = String(args.action || "").trim().toLowerCase();
      if (!MUSIC_ACTIONS.includes(action)) return { ok: false, error: "Unsupported music action." };
      return { ok: true, tool: "music", call: { tool: "music", action } };
    }

    if (shortName === "memory") {
      const action = String(args.action || "").trim().toLowerCase();
      const text = cleanStr(args.text, 240);
      if (!MEMORY_ACTIONS.includes(action) || !text) return { ok: false, error: "Memory action and text required." };
      const until = typeof args.until === "string" && /^\d{4}-\d{2}-\d{2}$/.test(args.until.trim()) ? args.until.trim() : null;
      const category = cleanStr(args.category, 32).toLowerCase() || "preference";
      return { ok: true, tool: "memory", call: { tool: "memory", action, text, until, category } };
    }

    return { ok: false, error: "Unknown tool." };
  }

  function createFocusTracker() {
    return {
      exerciseId: null,
      exerciseName: null,
      sets: null,
      reps: null,
      weight: null,
      unit: null,
      scope: null,
      lastAction: null,
      updatedAt: 0,
    };
  }

  function updateFocus(focus, patch = {}, now = Date.now()) {
    const base = focus && typeof focus === "object" ? focus : createFocusTracker();
    const next = { ...base, updatedAt: now };
    if (patch.exerciseId !== undefined) next.exerciseId = patch.exerciseId || null;
    if (patch.exerciseName !== undefined) next.exerciseName = cleanStr(patch.exerciseName, 80) || null;
    if (patch.sets != null && Number.isFinite(Number(patch.sets))) next.sets = Math.round(Number(patch.sets));
    if (patch.reps !== undefined) next.reps = patch.reps != null ? cleanStr(patch.reps, 24) : null;
    if (patch.weight != null && Number.isFinite(Number(patch.weight))) next.weight = Number(patch.weight);
    if (patch.unit !== undefined) next.unit = patch.unit || null;
    if (patch.scope !== undefined) next.scope = patch.scope || null;
    if (patch.lastAction !== undefined) next.lastAction = cleanStr(patch.lastAction, 48) || null;
    return next;
  }

  // Resolves short anaphoric follow-ups ("make it 3 sets", "eight reps", "just for today, though")
  // using active conversational focus when the user doesn't repeat the exercise name.
  function resolveFollowUp(text, focus, now = Date.now()) {
    const t = cleanStr(text, 240);
    if (!t || !focus || !focus.exerciseName || (focus.updatedAt && now - focus.updatedAt > 10 * 60 * 1000)) {
      return null;
    }
    const low = t.toLowerCase();
    const scopeOnly = /^(?:just |only )?(?:for )?(?:today|this workout|tonight)(?:,? though)?[.!]?$/.test(low)
      || /^(?:just )?(?:next time|every week|from now on|permanently)(?:,? though)?[.!]?$/.test(low);
    if (scopeOnly) {
      const scope = /today|this workout|tonight/.test(low) ? "today" : "program";
      return { kind: "scope_update", scope, focus };
    }
    const setsMatch = low.match(/^(?:actually,?\s*)?(?:make (?:it|that)\s+)?(\d+|one|two|three|four|five|six|seven|eight)\s+sets?[.!]?$/);
    if (setsMatch) {
      const words = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8 };
      const sets = words[setsMatch[1]] || Number(setsMatch[1]);
      if (sets >= 1 && sets <= 12) {
        return { kind: "sets_update", exerciseName: focus.exerciseName, sets, scope: focus.scope || "today" };
      }
    }
    const repsMatch = low.match(/^(?:actually,?\s*)?(?:make (?:it|that)\s+)?(\d+|one|two|three|four|five|six|seven|eight|nine|ten|twelve|fifteen|twenty)\s*(?:reps?)?[.!]?$/);
    if (repsMatch && (focus.sets != null || focus.lastAction)) {
      const words = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, fifteen: 15, twenty: 20 };
      const reps = words[repsMatch[1]] || Number(repsMatch[1]);
      if (reps >= 1 && reps <= 100) {
        return { kind: "reps_update", exerciseName: focus.exerciseName, reps, sets: focus.sets, scope: focus.scope || "today" };
      }
    }
    return null;
  }

  function formatFocusContext(focus) {
    if (!focus || !focus.exerciseName) return "";
    const parts = [`Current conversational focus: ${focus.exerciseName}`];
    if (focus.sets != null) parts.push(`${focus.sets} sets`);
    if (focus.reps != null) parts.push(`${focus.reps} reps`);
    if (focus.weight != null) parts.push(`${focus.weight} ${focus.unit || "lb"}`);
    if (focus.scope) parts.push(`scope=${focus.scope}`);
    return parts.join(" · ");
  }

  return {
    READ_KINDS,
    TIMER_ACTIONS,
    WORKOUT_ACTIONS,
    NAV_SCREENS,
    MUSIC_ACTIONS,
    MEMORY_ACTIONS,
    UNIFIED_REALTIME_TOOLS,
    validateToolCall,
    createFocusTracker,
    updateFocus,
    resolveFollowUp,
    formatFocusContext,
  };
});
