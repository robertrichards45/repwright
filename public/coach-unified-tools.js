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
    "plan", "memory", "help", "settings", "tests", "reminders", "athlete_history",
    "records", "hydration", "fasting", "programs",
  ];
  // What one Coach request may carry. The app fits its own request to these and the server enforces the same numbers.
  // Until 2026-12-28 the server cut instructions at 20,000 characters while the app sent about 34,000 for an athlete
  // with a normal history, which silently removed the tool rules, plan names and schedule at the end.
  const COACH_LIMITS = Object.freeze({ system: 36000, message: 12000 });
  // Rules are kept whole; data sections are taken in order of importance and cut at a line, with the cut stated.
  function fitPrompt(rules, sections, limit = COACH_LIMITS.system) {
    const NOTE = "\n[Shortened to fit: use beyondrep_read for the rest.]";
    let out = rules.filter(Boolean).join("\n").slice(0, limit), short = false;
    for (const section of sections) {
      const text = String(section || "").trim();
      if (!text) continue;
      const room = limit - NOTE.length - out.length - 1;
      if (text.length <= room) { out += "\n" + text; continue; }
      short = true;
      let part = "";
      for (const line of text.split("\n")) { if (part.length + line.length + 1 > room) break; part += (part ? "\n" : "") + line; }
      if (part) out += "\n" + part;
    }
    return short ? out + NOTE : out;
  }
  // JSON that fits and still parses: the longest list loses its last (oldest) entries, and "omitted" says how many.
  function fitJson(value, max) {
    let text = JSON.stringify(value) ?? "null";
    if (text.length <= max) return text;
    const root = Array.isArray(value) ? { items: value } : value;
    if (!root || typeof root !== "object") return JSON.stringify(text.slice(0, Math.max(0, max - 20)));
    const copy = JSON.parse(JSON.stringify(root)); let omitted = 0;
    for (let i = 0; i < 2000; i++) {
      text = JSON.stringify(omitted ? { ...copy, omitted } : copy);
      if (text.length <= max) return text;
      let worst = null, size = 0;
      const walk = v => { if (!v || typeof v !== "object") return; if (Array.isArray(v) && v.length) { const n = JSON.stringify(v).length; if (n > size) { size = n; worst = v; } } Object.values(v).forEach(walk); };
      Object.values(copy).forEach(walk);
      if (!worst) break;
      worst.pop(); omitted++;
    }
    return JSON.stringify({ error: "too much data for one read; ask for a narrower one" });
  }
  const SET_LIST = { type: "array", maxItems: 10, description: "Individually planned sets, in order, when they differ: ramps, pyramids, top set plus back-off, warm-up sets, drop sets, AMRAP. Leave sets out or make it the same number. A drop set follows a working set.", items: { type: "object", properties: {
    type: { type: "string", enum: ["warmup", "working", "drop", "amrap"] }, reps: { type: "integer", description: "For amrap: the minimum." }, weight: { type: "number" }, unit: { type: "string", enum: ["lb", "kg"] },
  }, additionalProperties: false } };
  const GROUP = { type: "string", description: "Superset or circuit letter. Give 2 to 6 exercises on the same day the same letter and the same number of sets (rounds): 2 = superset, 3 or more = circuit or giant set. Cardio can be a station too: sets = rounds, with minutes or workSeconds for each round (jump rope, 60 s). Rest is taken once, after the last one; put it in rest there. \"none\" takes the exercise out of its group." };
  const TEMPO = { type: "string", description: "Seconds down-pause-up-pause, e.g. 3-1-1-0; X = explosive." };
  const TIMER_ACTIONS = [
    "start_rest", "pause", "resume", "reset", "extend", "start_timed_exercise", "status",
  ];
  const WORKOUT_ACTIONS = [
    "start", "start_blank", "pause", "resume", "complete", "skip_exercise", "unskip_exercise",
    "next_exercise", "previous_exercise", "start_warmup", "skip_warmup", "log_warmup",
    "start_cooldown", "skip_cooldown", "log_cooldown", "undo", "switch_program",
    "list_library", "start_library", "add_library_to_program",
    "set_note", "set_feedback", "add_set", "remove_set", "set_type", "set_load_basis", "set_exercise_rest",
    "duplicate_program", "archive_program", "restore_program", "delete_program",
    "rename_program", "favorite_program", "list_revisions", "restore_revision", "status",
  ];
  const NAV_SCREENS = [
    "today", "train", "fuel", "progress", "library", "more", "learn", "settings", "coach",
    "plan", "history", "body", "event", "profile", "recovery", "fitnesstests", "coachmemory",
    "pause", "revisions", "tools", "planstudio", "programscience", "connect", "share",
    "import", "planimport", "help", "checkin",
    "workouts", "build", "coachcenter", "photos", "verdict", "review", "scan",
    "guide", "balance", "about",
  ];
  const MUSIC_ACTIONS = ["play", "pause", "next", "previous", "status"];
  const MEMORY_ACTIONS = ["remember", "forget", "temporary", "change"];
  const MEMORY_KINDS = ["note", "like", "dislike"];
  const HYDRATION_ACTIONS = ["log", "undo", "edit_last", "status", "set_target", "reset_target", "set_bottles"];
  const REMINDER_ACTIONS = [
    "enable", "disable", "set_window", "set_days", "set_quiet_hours",
    "pause_until", "set_tone", "set_mode", "snooze", "skip_today",
    "list_presets", "save_preset", "apply_preset", "delete_preset", "set_snooze_config", "status",
  ];
  const GYM_ACTIONS = [
    "list", "switch", "create", "update", "delete",
    "today_equipment", "set_today_equipment", "status", "equipment_limit", "remove_equipment_limit",
  ];
  const AUTONOMY_LEVELS = ["recommend", "adaptive", "advanced"];
  // The profile's own vocabularies (RW.FITNESS_GOALS, RW.TRAINING_LEVELS, RW.EQUIP, FITNESS_LIMITS): a profile save
  // only stores these keys, so a free-text "hypertrophy" or "dumbbells" can never land in the saved profile.
  const PROFILE_GOALS = ["general", "fatloss", "muscle", "bodybuilding", "strength", "powerlifting", "conditioning", "consistency"];
  const PROFILE_EXPERIENCE = ["new", "returning", "intermediate", "experienced", "advanced", "competitive", "professional"];
  // A goal or level may arrive with spaces, underscores or hyphens in its key ("fat loss", "fat_loss"); that spelling
  // resolves to the one key, and anything else is refused with the list of keys.
  const profileKey = (value, keys) => {
    const compact = String(value ?? "").trim().toLowerCase().replace(/[\s_-]+/g, "");
    return keys.find(k => k === compact) || null;
  };
  const PROFILE_EQUIPMENT = ["bb", "rk", "bn", "db", "cb", "lp", "mc", "sm", "kb", "bd", "pb", "dp", "ez", "tb", "lm", "sl", "mb", "bs", "bk", "el", "rw", "tm", "cy", "ab", "sk", "st", "tr", "br", "bw"];
  const PROFILE_LIMITS = ["spine", "knee", "shoulder", "wrist", "impact"];
  const EVENT_GOAL_TYPES = [
    "usmc-pft", "usmc-cft", "army-aft", "police-fitness",
    "5k", "10k", "half-marathon", "marathon",
    "cycling-century", "cycling-event", "ocr",
    "strength-milestone", "personal-goal",
  ];
  const validIsoDate = raw => {
    const v = String(raw ?? "").trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
    const t = Date.parse(v + "T00:00:00Z");
    return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === v ? v : null;
  };

  // Every user-facing preference Coach may change, in one place. Consent, credentials, OS permissions, purchases and
  // internal bookkeeping are deliberately absent: those stay the user's own taps (see docs/COACH_ARCHITECTURAL_CONTRACT.md).
  // type: bool | enum | int | number | time | text | numbers | subset | dashboard. top: stored on state, not state.settings.
  const B = label => ({ type: "bool", label });
  const E = (label, values, extra) => ({ type: "enum", label, values, ...(extra || {}) });
  const SETTINGS_SCHEMA = {
    units: E("Weight units", ["lb", "kg"]),
    restDefault: { type: "int", label: "Default rest (seconds)", min: 15, max: 600 },
    bar: { type: "number", label: "Barbell weight", min: 0, max: 100 },
    plates: { type: "numbers", label: "Plates available", min: 0.25, max: 100, maxItems: 15 },
    cardioDistanceDefault: E("Cardio distance unit", ["", "mi", "km", "m", "yd"]),
    profileHeightUnit: E("Height unit", ["in", "cm"]),
    profileWeightUnit: E("Body-weight unit", ["lb", "kg"]),
    workoutDayStart: { type: "time", label: "Workout day starts (HH:MM, 24 h)" },
    showRpe: B("Show RPE"), sound: B("Timer chimes"), restVoice: B("Coach says when rest is over"), vibrate: B("Vibration"), voiceCues: B("Voice cues"),
    intervalCountdown: B("Cardio interval countdown"), announceRecords: B("Record announcements"),
    // Apple Health daily step goal, kept on this iPhone: a whole number of steps, or "auto" for the automatic goal.
    stepGoal: { type: "stepGoal", label: "Daily step goal", device: true, min: 100, max: 100000 },
    coachAutoApply: B("Do routine workout changes without asking"), nutritionOn: B("Show nutrition"), bodyOn: B("Track body measurements"),
    appearance: E("Appearance", ["system", "dark", "amoled", "light"]),
    textSize: E("Text size", ["standard", "iphone", "larger", "largest"]),
    accentColor: E("Accent color", ["crimson", "silver", "cobalt", "emerald", "amber"]),
    layoutDensity: E("Layout density", ["comfortable", "compact"]),
    workoutDisplayMode: E("Workout screen detail", ["detailed", "simple"]),
    reducedMotion: B("Reduce motion"),
    coachName: { type: "text", label: "Coach's name", maxLength: 24 },
    voiceStyle: E("Coaching style", ["calm", "motivational", "intense", "gymBro", "drill", "trainer", "supportive", "competitive", "discipline", "beginner", "analytical"], { top: true }),
    voiceEngine: E("Workout voice", ["auto", "device", "marin", "cedar", "coral", "verse", "sage", "ash", "alloy", "ballad", "echo", "shimmer"], { top: true }),
    coachMode: E("Coach mode preset", ["smart", "ondemand", "energy", "quiet"]),
    coachMicMuted: B("Mute Coach microphone"),
    browserMusicPriority: B("Keep browser music playing"),
    travelEquip: { type: "subset", label: "Travel / hotel equipment", values: PROFILE_EQUIPMENT },
    coachIntensity: E("Coach intensity", ["low", "normal", "high"]),
    coachFrequency: E("Encouragement frequency", ["minimal", "normal", "frequent"]),
    coachAutonomy: E("Coaching autonomy", AUTONOMY_LEVELS),
    coachAdultLanguage: B("Casual language"),
    readinessCheckIn: B("Readiness check-in"), automaticWorkoutReviews: B("Automatic workout reviews"),
    guidedWarmupOffer: B("Guided Coach offers a warm-up"), ownWorkoutWarmup: B("Warm-up ideas in own workouts"), guideCardio: B("Encourage me during cardio"),
    midWorkoutFeedback: B("Ask for feedback during workouts"),
    guideEffort: B("Ask how each exercise felt"), guideEachSetFeedback: B("Ask how individual sets felt"),
    guideHeartRate: B("Ask for heart rate"), guideSpoken: B("Guided Coach speaks"), guideQuiet: B("Guided Coach quiet"),
    guideConfirmationMic: B("Listen for confirmations"), guideWakeSetCheckIn: B("Use Hey Coach for set check-ins"),
    guideAutoStart: B("Start Guided Coach automatically"), deviceRoutineReadback: B("Read routine updates aloud"),
    deviceVoiceFallback: B("Use the device voice as a fallback"), liveActivity: B("Lock Screen live activity"),
    fastingOn: B("Fasting timer"),
    fuelHidden: { type: "subset", label: "Hidden nutrition cards", values: ["rings", "extras", "water", "week", "recent"] },
    fuelNutrients: { type: "subset", label: "Nutrients tracked on the Nutrition screen", values: ["fiber", "sugar", "sodium", "potassium", "satFat", "cholesterol", "calcium", "iron", "magnesium", "zinc", "vitaminC", "vitaminD"] },
    tabs: { type: "tabs", label: "Bottom tabs", max: 4, values: ["train", "workouts", "plan", "build", "library", "history", "event", "fitnesstests", "coach", "coachcenter", "coachmemory", "fuel", "body", "photos", "recovery", "progress", "verdict", "checkin", "review", "tools", "scan", "learn", "profile", "settings"] },
    dashboardLayout: { type: "dashboard", label: "Today screen cards", values: ["recovery", "travel", "reminders", "body", "nutrition", "goals", "phases", "progress"], primaryValues: ["workout", "coach"], allValues: ["resume", "workout", "missed", "setup", "coach", "event", "update", "steps", "recovery", "travel", "reminders", "body", "nutrition", "goals", "phases", "progress", "release", "music"] },
  };
  // Validates one value against the schema; returns {ok, value} with the normalized value or {ok:false, error}.
  const nutritionCore=()=>typeof window!=="undefined"?window.RWNutrition:typeof module==="object"&&module.exports?require("./nutrition-core.js"):null;
  function checkSetting(key, raw) {
    const spec = SETTINGS_SCHEMA[key];
    if (!spec) return { ok: false, error: `“${key}” isn’t a setting Coach can change. Settings: ${Object.keys(SETTINGS_SCHEMA).join(", ")}.` };
    let v = raw;
    if (spec.type === "bool") {
      if (typeof v === "string" && /^(true|false|on|off|yes|no)$/i.test(v.trim())) v = /^(true|on|yes)$/i.test(v.trim());
      return typeof v === "boolean" ? { ok: true, value: v } : { ok: false, error: `${spec.label} needs true or false.` };
    }
    if (spec.type === "enum") {
      v = v == null ? "" : String(v).trim();
      const matched = spec.values.find(x => x === v || x.toLowerCase() === v.toLowerCase());
      return matched !== undefined ? { ok: true, value: matched } : { ok: false, error: `${spec.label} must be one of: ${spec.values.map(x => x || "(choose each time)").join(", ")}.` };
    }
    if (spec.type === "int" || spec.type === "number") {
      v = Number(v); if (spec.type === "int") v = Math.round(v);
      return Number.isFinite(v) && v >= spec.min && v <= spec.max ? { ok: true, value: v } : { ok: false, error: `${spec.label} must be ${spec.min}–${spec.max}.` };
    }
    if (spec.type === "stepGoal") {
      if (String(v ?? "").trim().toLowerCase() === "auto") return { ok: true, value: "auto" };
      v = Number(v);
      return Number.isInteger(v) && v >= spec.min && v <= spec.max ? { ok: true, value: v }
        : { ok: false, error: `${spec.label} must be a whole number of steps from ${spec.min} to ${spec.max.toLocaleString("en-US")}, or "auto" for the automatic goal.` };
    }
    if (spec.type === "time") {
      v = String(v || "").trim(); const m = /^(\d{1,2}):(\d{2})$/.exec(v);
      if (!m || +m[1] > 23 || +m[2] > 59) return { ok: false, error: `${spec.label}: use HH:MM in 24-hour time.` };
      return { ok: true, value: String(+m[1]).padStart(2, "0") + ":" + m[2] };
    }
    if (spec.type === "text") { v = String(v == null ? "" : v).trim(); return v.length <= spec.maxLength ? { ok: true, value: v } : { ok: false, error: `${spec.label}: at most ${spec.maxLength} characters.` }; }
    if (spec.type === "numbers") {
      if (!Array.isArray(v) || v.length > spec.maxItems) return { ok: false, error: `${spec.label}: a list of up to ${spec.maxItems} numbers.` };
      const list = v.map(Number); if (list.some(n => !Number.isFinite(n) || n < spec.min || n > spec.max)) return { ok: false, error: `${spec.label}: each must be ${spec.min}–${spec.max}.` };
      return { ok: true, value: [...new Set(list)].sort((a, b) => b - a) };
    }
    if (spec.type === "subset") {
      if(key==="fuelNutrients"){
        const N=nutritionCore();
        if(Array.isArray(v)&&v.length<=60&&v.every(x=>spec.values.includes(x)||N?.customNutrientOf(x)))return {ok:true,value:N?N.trackedNutrients(v):spec.values.filter(x=>v.includes(x))};
      }
      if (!Array.isArray(v) || v.some(x => !spec.values.includes(x))) return { ok: false, error: `${spec.label}: a list from ${spec.values.join(", ")}.` };
      return { ok: true, value: spec.values.filter(x => v.includes(x)) };
    }
    // Ordered: the list is the tabs between Today and More, left to right. Those two are fixed.
    if (spec.type === "tabs") {
      const list = Array.isArray(v) ? [...new Set(v)].filter(x => x !== "today" && x !== "more") : null;
      if (!list || list.some(x => !spec.values.includes(x))) return { ok: false, error: `${spec.label}: a list from ${spec.values.join(", ")}.` };
      return list.length <= spec.max ? { ok: true, value: list } : { ok: false, error: `${spec.label}: Today and More stay, with up to ${spec.max} between them. Ask which to leave out.` };
    }
    if (spec.type === "dashboard") {
      const order = Array.isArray(v?.order) ? v.order : spec.values, hidden = Array.isArray(v?.hidden) ? v.hidden : [];
      if ([...order, ...hidden].some(x => !spec.values.includes(x))) return { ok: false, error: `${spec.label}: cards are ${spec.values.join(", ")}.` };
      const out = { order: [...new Set([...order, ...spec.values])], hidden: spec.values.filter(x => hidden.includes(x)) };
      if (v?.primaryOrder !== undefined) {
        const pv = spec.primaryValues || ["workout", "coach"];
        if (!Array.isArray(v.primaryOrder) || v.primaryOrder.some(x => !pv.includes(x))) return { ok: false, error: `${spec.label}: top cards are ${pv.join(", ")}.` };
        out.primaryOrder = [...new Set([...v.primaryOrder, ...pv])];
      }
      if (v?.allOrder !== undefined) {
        const av = spec.allValues || [...(spec.primaryValues || ["workout", "coach"]), ...spec.values];
        if (!Array.isArray(v.allOrder) || v.allOrder.some(x => !av.includes(x))) return { ok: false, error: `${spec.label}: Home cards are ${av.join(", ")}.` };
        out.allOrder = [...new Set([...v.allOrder, ...av])];
      }
      return { ok: true, value: out };
    }
    return { ok: false, error: "Unsupported setting type." };
  }
  const BODY_METRICS = ["weight", "bodyfat", "bodyFatPct", "waist", "chest", "arm", "neck", "hips", "leftArm", "rightArm", "leftThigh", "rightThigh", "leftCalf", "rightCalf"];
  const HISTORY_OPS = ["set_set", "add_set", "remove_set", "add_exercise", "remove_exercise", "replace_exercise", "rename", "note", "time", "delete_workout", "log_workout"];

  const UNIFIED_REALTIME_TOOLS = [
    {
      type: "function",
      name: "beyondrep_read",
      description: "Read saved BeyondRep records by kind and date range. Daily recap: kind history, args {calendarDay:true,date:YYYY-MM-DD}. Grocery list: kind nutrition, args {grocery:true}.",
      parameters: {
        type: "object",
        properties: {
          kind: { type: "string", enum: READ_KINDS, description: "Which BeyondRep data source to read." },
          args: { type: "object", description: "Optional read filter (e.g. {days:90, startDate:'2026-01-01', endDate:'2026-06-30', limit:60, offset:0, exercise:'bench press', programId:'...', metric:'weight', includeSuperseded:true, includeAllPrograms:true, includeRevisions:true})." },
        },
        required: ["kind"],
        additionalProperties: false,
      },
    },
    {
      type: "function",
      name: "beyondrep_review",
      description: "Answer the change card that is waiting for the athlete (pendingReview), including cards an app button made (those have no call to send again). Use only when their latest message clearly says yes or no to that card in any wording (\"I approve it\", \"go ahead and save that\", \"no, leave it\"). decision confirm saves exactly what the card shows; cancel discards it. agreed is their own words from that message. To change what the card does, send the changed call instead.",
      parameters: {
        type: "object",
        properties: {
          decision: { type: "string", enum: ["confirm", "cancel"], description: "confirm saves the waiting card; cancel discards it." },
          agreed: { type: "string", description: "The athlete's own words from their latest message, copied exactly." },
        },
        required: ["decision", "agreed"],
        additionalProperties: false,
      },
    },
    {
      type: "function",
      name: "beyondrep_my_workouts",
      description: "The person's own saved workouts (Workouts tab, like Strong templates): list them, start one now, save a new or changed one (same name replaces it after their yes), or delete one (after their yes).",
      parameters: {
        type: "object",
        properties: {
          action: { type: "string", enum: ["list", "start", "save", "delete"] },
          name: { type: "string", description: "The saved workout's name (start, save, delete)." },
          note: { type: "string", description: "Optional note for save." },
          exercises: {
            type: "array", maxItems: 40, description: "For save: the exercises in order.",
            items: {
              type: "object",
              properties: {
                exercise: { type: "string", description: "Exercise name from the library." },
                sets: { type: "integer", minimum: 1, maximum: 20 },
                reps: { type: "string", description: "Reps per set, or minutes for cardio." },
                weight: { type: "number", minimum: 0, maximum: 2000, description: "Optional weight in the person's units." },
                rest: { type: "integer", minimum: 0, maximum: 1800, description: "Rest seconds." },
              },
              required: ["exercise"],
            },
          },
        },
        required: ["action"],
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
      description: "Control the active workout session (start scheduled/blank/library workout, pause, resume, skip/unskip exercise, next/previous exercise, start/skip/log warm-up or cool-down, set workout note or exercise feedback, add/remove sets, change set type, load basis or per-exercise rest, undo, complete, status) and manage saved programs (switch, duplicate, archive, restore, delete, rename, favorite, list/restore revisions, add library workout to program). Never discards active workouts.",
      parameters: {
        type: "object",
        properties: {
          action: { type: "string", enum: WORKOUT_ACTIONS, description: "Workout session or program lifecycle action." },
          exercise: { type: "string", description: "Optional exercise name (for skip/unskip, add/remove set, set_type, set_load_basis, set_exercise_rest, set_feedback)." },
          reason: { type: "string", description: "Optional short reason, program name, or library workout name/id (under 120 chars)." },
          minutes: { type: "number", description: "Warm-up or cool-down timer/logged length in minutes (1 to 180)." },
          note: { type: "string", description: "Active workout note text (for set_note, up to 500 chars)." },
          feedback: { type: "string", enum: ["easy", "good", "hard", "pain", "none"], description: "Exercise-level 'How it felt' rating for set_feedback." },
          setType: { type: "string", enum: ["normal", "warmup", "drop", "amrap"], description: "Set type for set_type." },
          setIndex: { type: "integer", description: "1-based set index for remove_set or set_type." },
          loadBasis: { type: "string", enum: ["each", "total"], description: "Bilateral load basis (per hand vs total) for set_load_basis." },
          restSeconds: { type: "integer", description: "Per-exercise custom rest time in seconds (10 to 600) for set_exercise_rest." },
          programName: { type: "string", description: "Saved program name for lifecycle actions." },
          programId: { type: "string", description: "Saved program id for lifecycle actions." },
          newName: { type: "string", description: "New title for rename_program or duplicate_program." },
          favorite: { type: "boolean", description: "True to favorite, false to unfavorite for favorite_program." },
          revisionIndex: { type: "integer", description: "0-based revision index (0 = most recent) for restore_revision." },
          day: { type: "string", description: "Target weekday for add_library_to_program." },
        },
        required: ["action"],
        additionalProperties: false,
      },
    },
    {
      type: "function",
      name: "beyondrep_navigate",
      description: "Open the requested screen only. photos opens the private progress photo journal on this device without reading images. workouts opens saved workouts, build opens the builder, scan opens the gym scan setup without starting a camera. Use train for the current workout or its rest timer.",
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
      description: "Remember, forget, change, or save a temporary preference, physical restriction, equipment note, or goal. To correct a saved note, use change with text naming the note and newText as it should read now.",
      parameters: {
        type: "object",
        properties: {
          action: { type: "string", enum: MEMORY_ACTIONS, description: "Memory operation." },
          text: { type: "string", description: "Clear preference, restriction, or note to remember/forget (under 240 chars)." },
          newText: { type: "string", description: "For change: the note as it should read now (under 240 chars)." },
          until: { type: "string", description: "YYYY-MM-DD end date, today or later. Required for temporary notes." },
          kind: { type: "string", enum: MEMORY_KINDS, description: "note (default), like (something they enjoy), or dislike (something they want to avoid; Coach keeps these in view in every answer)." },
          category: { type: "string", description: "Optional category (preference, restriction, dietary, equipment, goal, schedule). Use restriction for any injury, recurring pain or medical limit: it reaches every answer." },
        },
        required: ["action", "text"],
        additionalProperties: false,
      },
    },
    {
      type: "function",
      name: "beyondrep_hydration",
      description: "Log, edit, undo, or check daily water/hydration intake, change the daily water target, or configure quick-add bottle sizes, with verified storage readback.",
      parameters: {
        type: "object",
        properties: {
          action: { type: "string", enum: HYDRATION_ACTIONS, description: "Hydration action. edit_last corrects today's (or date's) most recent or entryIndex entry to amount; set_target changes daily target; reset_target restores default; set_bottles updates quick-add bottle sizes." },
          amount: { type: "number", description: "Amount of water (1 to 5000), or for set_target the new daily target." },
          unit: { type: "string", enum: ["oz", "ml"], description: "Unit (oz or ml)." },
          date: { type: "string", description: "YYYY-MM-DD for another day's water (log, undo, edit_last or status); leave out for today. Never a future day." },
          entryIndex: { type: "integer", description: "Optional 1-based entry index on that day for undo or edit_last." },
          bottles: { type: "array", items: { type: "number" }, description: "For set_bottles: 1 to 6 quick-add bottle sizes in unit (e.g. [8, 16, 24, 32])." },
        },
        required: ["action"],
        additionalProperties: false,
      },
    },
    {
      type: "function",
      name: "beyondrep_reminders",
      description: "Enable, disable, or update workout reminder schedule, days, time window, quiet hours, pause-through date, tone, mode (program/custom/rotation), snooze/skip a due reminder, snooze config, or list/save/apply/delete saved reminder presets.",
      parameters: {
        type: "object",
        properties: {
          action: { type: "string", enum: REMINDER_ACTIONS, description: "Reminder action." },
          start: { type: "string", description: "Window start HH:MM (24-hour)." },
          end: { type: "string", description: "Window end HH:MM (24-hour)." },
          days: { type: "array", items: { type: "number" }, description: "Weekdays 0 (Sun) through 6 (Sat). Naming days switches reminders to a custom schedule on those days." },
          quietFrom: { type: "string", description: "Quiet hours start HH:MM (24-hour), or empty string to clear quiet hours." },
          quietUntil: { type: "string", description: "Quiet hours end HH:MM (24-hour), or empty string to clear quiet hours." },
          pauseThrough: { type: "string", description: "Pause reminders through YYYY-MM-DD (inclusive), or empty string to resume." },
          tone: { type: "string", enum: ["coach", "gentle", "encouraging", "direct"], description: "Reminder copy tone." },
          mode: { type: "string", enum: ["program", "custom", "rotation"], description: "Reminder schedule mode." },
          rotationAnchor: { type: "string", description: "For rotation mode: first calendar date YYYY-MM-DD." },
          rotationPattern: { type: "string", description: "For rotation mode: train/rest pattern (e.g. 'train x4, rest x3')." },
          presetName: { type: "string", description: "Preset name for save_preset, apply_preset, or delete_preset (1 to 60 chars)." },
          snoozeMinutes: { type: "integer", description: "For set_snooze_config: snooze duration in minutes (5 to 180)." },
          maxSnoozes: { type: "integer", description: "For set_snooze_config: maximum snoozes per window (0 to 10)." },
        },
        required: ["action"],
        additionalProperties: false,
      },
    },
    {
      type: "function",
      name: "beyondrep_gym",
      description: "Manage gyms and load limits. set_today_equipment affects only this workout. For saved plans use beyondrep_plan_edit. Stop if the user declines more discussion.",
      parameters: {
        type: "object",
        properties: {
          action: { type: "string", enum: GYM_ACTIONS, description: "Gym environment action." },
          gymName: { type: "string", description: "Name or id of the saved gym (e.g. Home Gym, Commercial Gym, Travel)." },
          newName: { type: "string", description: "For update: optional new name for the gym profile." },
          equipment: { type: "array", items: { type: "string", enum: PROFILE_EQUIPMENT }, description: "Equipment keys for create, update, or set_today_equipment." },
          maxLoads: { type: "object", description: "Optional gym-wide max load limits map (e.g. {db:75, kb:53}) for create/update." },
          exercise: { type: "string", description: "For equipment_limit or remove_equipment_limit: the exercise or machine name." },
          limit: { type: "number", description: "For equipment_limit: the heaviest weight the equipment goes up to." },
          unit: { type: "string", enum: ["lb", "kg"], description: "For equipment_limit: unit of the limit." },
          scope: { type: "string", enum: ["workout", "gym"], description: "For equipment_limit: workout = today's workout only; gym = save it to the named gym for future workouts there only. Omit when the user didn't say (the app reviews both)." },
          home: { type: "boolean", description: "For equipment_limit: true when the user said it's their home equipment." },
        },
        required: ["action"],
        additionalProperties: false,
      },
    },
    {
      type: "function",
      name: "beyondrep_autonomy",
      description: "Read or update Coach autonomy level (recommend, adaptive, or advanced).",
      parameters: {
        type: "object",
        properties: {
          action: { type: "string", enum: ["get", "set"], description: "Read or set autonomy level." },
          level: { type: "string", enum: AUTONOMY_LEVELS, description: "Autonomy tier." },
        },
        required: ["action"],
        additionalProperties: false,
      },
    },
    {
      type: "function",
      name: "beyondrep_body",
      description: "Log, correct, delete or check body measurements on any day (with optional method for comparable trendlines), read/log the daily recovery & readiness check-in (saved to history), or manage body weigh-in reminders. Reviewed, verified, undoable.",
      parameters: {
        type: "object",
        properties: {
          action: { type: "string", enum: ["log", "edit", "delete", "status", "recovery_status", "recovery_checkin", "reminder_status", "reminder_set", "reminder_skip"], description: "Body measurement, recovery check-in, or weigh-in reminder action." },
          metric: { type: "string", enum: BODY_METRICS, description: "Measurement type (bodyfat = bodyFatPct)." },
          value: { type: "number", description: "Numeric measurement value." },
          unit: { type: "string", enum: ["lb", "kg", "in", "cm", "%"], description: "Measurement unit." },
          method: { type: "string", enum: ["scale", "bia", "caliper", "clinical", "tape", "estimate", "unspecified"], description: "Measurement method (for comparable trendlines)." },
          date: { type: "string", description: "today, yesterday or YYYY-MM-DD (default today)." },
          fatigue: { type: "integer", description: "For recovery_checkin: fatigue 1 (low) to 5 (high)." },
          soreness: { type: "integer", description: "For recovery_checkin: soreness 1 (low) to 5 (high)." },
          stress: { type: "integer", description: "For recovery_checkin: stress 1 (low) to 5 (high)." },
          sleepHours: { type: "number", description: "For recovery_checkin: hours of sleep (0 to 16)." },
          pain: { type: "boolean", description: "For recovery_checkin: true if experiencing joint or sharp pain." },
          enabled: { type: "boolean", description: "For reminder_set: enable or disable weigh-in reminders." },
          cadenceDays: { type: "integer", enum: [7, 14, 30], description: "For reminder_set: a measurement check-in every 7, 14 or 30 days (enabled false turns it off)." },
          weekday: { type: "integer", description: "For reminder_set: preferred weekday 0 (Sun) to 6 (Sat)." },
          windowStart: { type: "string", description: "For reminder_set: window start HH:MM." },
          windowEnd: { type: "string", description: "For reminder_set: window end HH:MM." },
        },
        required: ["action"],
        additionalProperties: false,
      },
    },
    {
      type: "function",
      name: "beyondrep_workout_edit",
      description: "Apply structured workout or program edits (swap, add, remove, prescribe sets/reps/weight/rest/minutes, cardio blocks, reorder an exercise, pair or unpair a superset) without generating English command strings.",
      parameters: {
        type: "object",
        properties: {
          consent: { type: "string", enum: ["first_request", "agreed", "you_choose"], description: "As in beyondrep_plan_edit." },
          agreed: { type: "string", description: "Their agreeing words, as in beyondrep_plan_edit." },
          scope: { type: "string", enum: ["today", "tomorrow", "week", "next_week", "phase", "program"], description: "Target scope: week means this week only; next_week means the following training week only. Use next_week for requests that specifically name next week." },
          programName: { type: "string", description: "Optional saved program title or participant name (e.g. \"Wife's 12-Week Strength\") when modifying a non-active saved program instead of the user's active plan." },
          programId: { type: "string", description: "Optional saved program id when targeting a specific saved program." },
          operations: {
            type: "array",
            description: "Structured exercise/cardio operations ({op, exercise, to, sets, reps, weight, unit, rest, minutes, count, day, why}). When the athlete names a day, day is required: without it the change applies to every day that has the exercise. Interval cardio goes in exactly as the person said it: rounds, workSeconds and recoverySeconds (6 rounds of 30 s hard with a 1 min break = rounds 6, workSeconds 30, recoverySeconds 60); never ask them for a total time and never substitute a default; if they didn't say the hard time, the easy time or how many rounds, ask for just what's missing. Equivalently, for explicit cardio intervals, sets is the exact number of rounds, reps is the work duration (e.g. 25 s hard), rest is the recovery seconds, count is the number of separate blocks (usually one). Do not multiply a requested round count into repeated blocks. For a total duration alone supply minutes without an invented round count or work/recovery pattern. Preserve completed rows. Reorder: {op:\"reorder\", exercise, where:\"first\"|\"last\"|\"before\"|\"after\"|\"swap\", other} (a running workout takes last, before or swap). Superset: {op:\"superset\", exercise, other, action:\"pair\"|\"unpair\"}. Every planned weight: {op:\"bulk_load\", delta (+ or -), unit, percent:true|false, kind:\"main\"|\"acc\"}. Harder or easier: {op:\"intensity\", direction:\"harder\"|\"easier\"} (one working set more or fewer per lift). Move a lift to another weekday: {op:\"move_to_day\", exercise, to:weekday, from:weekday} (from only when it is on several days; scope week, phase or program). More work for a muscle group: {op:\"emphasis\", group:\"shoulders\"|\"arms\"|\"biceps\"|\"triceps\"|\"chest\"|\"back\"|\"legs\"|\"glutes\"|\"hamstrings\"|\"quads\"|\"calves\"|\"core\", keep_length:true|false} (scope program; one more set on that group's exercises).",
            items: { type: "object" },
          },
        },
        required: ["scope", "operations"],
        additionalProperties: false,
      },
    },
    {
      type: "function",
      name: "beyondrep_program_build",
      description: "Build, preview, and save a complete personalized multi-week training program (incorporating goals, experience, equipment, physical limitations, excluded/preferred exercises, frequency, session duration, deloads, progression, warm-ups/cool-downs, and cardio).",
      parameters: {
        type: "object",
        properties: {
          name: { type: "string", description: "Optional program title (e.g. \"Wife's 12-Week Strength\")." },
          forOther: { type: "boolean", description: "True when the plan is for someone other than this app's user (e.g. a spouse or friend): their own goal, experience, equipment and limitations apply, not the saved profile's." },
          forPerson: { type: "string", description: "Optional participant label when building a plan for someone else (e.g. \"wife\", \"spouse\", \"training partner\")." },
          goal: { type: "string", enum: ["general", "fatloss", "muscle", "bodybuilding", "strength", "powerlifting", "conditioning", "consistency"], description: "Primary goal for the person the plan is for (muscle = build muscle/hypertrophy, conditioning = endurance)." },
          weeks: { type: "number", description: "Program length in weeks; the Builder uses 4, 6, 8, 12, 16 or 24 (rounded up)." },
          daysPerWeek: { type: "number", description: "Training days per week (1 to 7)." },
          sessionMinutes: { type: "number", description: "Session duration in minutes (15 to 120)." },
          split: { type: "string", enum: ["auto", "focusedAuto", "full", "upperLower", "ppl", "upperLowerFull", "pplul", "arnold", "bodypart", "torsoLimbs", "anteriorPosterior", "powerbuilding"], description: "Split; auto lets the Builder choose, focusedAuto = no full-body days." },
          experience: { type: "string", enum: ["new", "returning", "intermediate", "experienced", "advanced", "competitive", "professional"], description: "Training experience of the person the plan is for (new = beginner)." },
          equipment: { type: "array", items: { type: "string", enum: ["bb", "rk", "bn", "db", "cb", "lp", "mc", "sm", "kb", "bd", "pb", "dp", "ez", "tb", "lm", "sl", "mb", "bs", "bk", "el", "rw", "tm", "cy", "ab", "sk", "st", "tr", "br", "bw"] }, description: "Equipment the person has, when it differs from the saved profile: bb barbell, rk rack, bn bench, db dumbbells, cb cable, lp leg press, mc gym machines, sm Smith, kb kettlebells, bd bands, pb pull-up bar, dp dip station, ez EZ bar, tb trap bar, lm landmine, sl sled, mb medicine ball, bs belt squat, bk spin bike, el elliptical, rw rower, tm treadmill, cy outdoor bike, ab air bike, sk ski erg, st stair climber, tr TRX, br battle ropes, bw bodyweight only." },
          limitations: { type: "array", items: { type: "string", enum: ["spine", "knee", "shoulder", "wrist", "impact"] }, description: "Movement limitations to protect (spine loading, knee stress, shoulder stress, wrist stress, high impact). Put anything more specific in notes." },
          excludeExercises: { type: "array", items: { type: "string" }, description: "Exercises to exclude." },
          includeExercises: { type: "array", items: { type: "string" }, description: "Preferred exercises to include." },
          deloadFrequency: { type: "number", description: "Insert a deload week every N weeks (e.g. 4)." },
          includeCardio: { type: "boolean", description: "Include conditioning/cardio work." },
          includeWarmupCooldown: { type: "boolean", description: "Include warm-up and cool-down targets." },
          notes: { type: "string", description: "Additional program goals, progression, or scheduling notes." },
        },
        required: ["goal"],
        additionalProperties: false,
      },
    },
    {
      type: "function",
      name: "beyondrep_schedule",
      description: "Move, skip, swap, add, rename, or reschedule planned workout days (including moving today's workout to an upcoming weekday or moving a missed earlier workout to today/a free day), shift every workout by a day or two, name the rest days, plan a deload week (one week or every Nth week), handle a missed workout, plan around travel, make today easier, or pause/resume the training program, with persisted verification.",
      parameters: {
        type: "object",
        properties: {
          consent: { type: "string", enum: ["first_request", "agreed", "you_choose"], description: "As in beyondrep_plan_edit." },
          agreed: { type: "string", description: "Their agreeing words, as in beyondrep_plan_edit." },
          action: { type: "string", enum: ["move_day", "skip_day", "swap_days", "add_day", "rename_day", "training_days", "rest_days", "shift_days", "deload", "missed", "travel", "end_travel", "easier_today", "pause_program", "resume_program"], description: "missed + fromDay (the missed weekday or date) copies that work once to toDay (a day, YYYY-MM-DD or next_free), log untouched; add exercise for one movement. end_travel = end an active travel period immediately. travel = the user is traveling (hotel versions of planned workouts, a pause, or keep the plan; the app asks). easier_today = make today easier because of poor sleep, low energy or soreness, today only and never the program (the app offers an easier planned workout, a short easy one, or rest). pause_program freezes the active program (optional notes reason); resume_program unpauses it (optional week number). For a request to remove, cancel, or skip a whole workout on today or tomorrow, use skip_day with fromDay today or tomorrow. Do not remove its exercises individually; the calendar workout and its warm-up and cooldown must go together." },
          programName: { type: "string", description: "Optional saved program title or participant name (e.g. \"Wife's 12-Week Strength\")." },
          programId: { type: "string", description: "Optional saved program id." },
          fromDay: { type: "string", description: "Source weekday or workout day name, or today/tomorrow for one-time skip_day." },
          toDay: { type: "string", description: "Target weekday or workout day name. For missed, next_free chooses the first open date from today through the following six days." },
          scope: { type: "string", enum: ["week", "phase", "program"], description: "Move, swap, add_day or skip_day: week for a one-time change; phase or program only when requested. Omit when unclear (the app asks)." },
          exercise: { type: "string", description: "For missed only, the single planned exercise name or ID. Use only_missed for an unnamed missed movement in a partially logged session. Omit only for an entire unlogged workout." },
          name: { type: "string", description: "New workout day name for add_day or rename_day." },
          workoutType: { type: "string", enum: ["lifting", "cardio", "recovery", "mobility", "rest"], description: "Workout category for add_day." },
          exercises: {
            type: "array",
            description: "Structured exercises/cardio blocks for add_day (e.g. [{exercise:'Elliptical — steady', minutes:20}, {exercise:'Spin bike — steady', minutes:15}]).",
            items: { type: "object" },
          },
          notes: { type: "string", description: "Optional day notes." },
          days: { type: "array", items: { type: "string" }, description: "Ordered training weekdays for training_days, or the rest weekdays for rest_days." },
          count: { type: "integer", description: "For shift_days: days to move every workout, 1 or 2 later (positive) or earlier (negative)." },
          week: { type: "string", description: "For a one-week deload: \"this\", \"next\" or a program week number." },
          every: { type: "integer", description: "For a recurring deload: make every Nth program week a deload (2 to 52)." },
          choice: { type: "string", enum: ["today", "skip"], description: "Choice for a missed workout." },
          travelWhen: { type: "string", enum: ["today", "tomorrow", "this-week", "next-week", "this-weekend", "next-weekend", "days"], description: "For travel: when the trip is; days means starting today for travelDays days." },
          travelDays: { type: "integer", description: "For travel with travelWhen days: how many days (1 to 28)." },
          feeling: { type: "array", items: { type: "string", enum: ["poor_sleep", "low_energy", "sore"] }, description: "For easier_today: why today should be easier, as the user said it." },
        },
        required: ["action"],
        additionalProperties: false,
      },
    },
    {
      type: "function",
      name: "beyondrep_plan_edit",
      description: "The general plan editor: change what is on any planned day in one confirmed edit. Add a day (e.g. a cardio day or a make-up day on a free/rest day), replace a day's exercises, append exercises or cardio blocks to a day, make days rest days, rename days or the plan, this week only or every week from now on. Days not listed are never touched and past weeks are never rewritten. To schedule a missed exercise from an earlier/completed workout onto a free or upcoming day, target ONLY that upcoming/free day (leave the completed past day out so History stays untouched). Use it whenever no more specific operation fits; never tell the user the app can't make a plan change. Interval cardio goes in as rounds, workSeconds and recoverySeconds exactly as said; work out the total time yourself and never ask the person to, and if the hard time, the easy time or the number of rounds wasn't said, ask for just that. A workout moved to another day is still its plan day: \"apply today's changes to Saturday\" edits the plan's Saturday, and today's moved workout belongs to the weekday it came from.",
      parameters: {
        type: "object",
        properties: {
          consent: { type: "string", enum: ["first_request", "agreed", "you_choose"], description: "Always give this. agreed = you two had already talked about it and their latest message accepts it, picks from it, tweaks it or insists on it. you_choose = after talking, they left the choice to you. first_request = new in their latest message." },
          agreed: { type: "string", description: "Only when they agreed to this exact change after you discussed it: their agreeing words, copied from their latest message. The app then saves at once with Undo. Leave out for a first request or a question." },
          scope: { type: "string", enum: ["week", "phase", "program"], description: "week = this week only (one-time), phase = the current phase, program = every week from now on. Ask the user if they didn't say." },
          week: { type: "string", description: "For scope week: \"this\" (default), \"next\" or a program week number." },
          days: {
            type: "array",
            maxItems: 14,
            description: "One entry per day to change (or per section of a day).",
            items: {
              type: "object",
              properties: {
                day: { type: "string", description: "Weekday, today, tomorrow or a plan day's name." },
                mode: { type: "string", enum: ["replace", "append", "update"], description: "replace = these items are the day's complete new contents (default), or the section's when section is given; append = add them and keep everything that is there (with section: at the end of that part, so a warm-up goes first); update = change only the listed exercises already on that day (sets, reps, load, rest, tempo, setList, group, or to = the exercise to swap it for) and leave everything else alone." },
                section: { type: "string", enum: ["warmup", "main", "accessory", "cardio", "cooldown"], description: "With replace: swap only this part of the day and keep the rest (an empty items list removes it). With append: where the new items go. A day may appear again for another section, or once with update and once with append." },
                rest: { type: "boolean", description: "true = make this day a rest day (removes its workout, warm-up included)." },
                name: { type: "string", description: "Optional day name, e.g. Cardio or Lower B." },
                items: {
                  type: "array",
                  maxItems: 16,
                  items: {
                    type: "object",
                    properties: {
                      exercise: { type: "string", description: "Exercise name from the library (e.g. Back squat, Elliptical — steady, Spin bike — intervals)." },
                      kind: { type: "string", enum: ["main", "acc", "cardio", "warmup", "cooldown"], description: "main = main lift, acc = accessory, cardio, warmup or cooldown (timed)." },
                      sets: { type: "integer" },
                      reps: { type: "string", description: "e.g. 5, 8-10 for lifts. For interval cardio use rounds, workSeconds and recoverySeconds instead." },
                      minutes: { type: "number", description: "Duration of a steady cardio, warm-up or cool-down block. Not for intervals the person described by rounds." },
                      rounds: { type: "integer", description: "Interval cardio: how many hard efforts (1 to 60), exactly as the person said." },
                      workSeconds: { type: "integer", description: "Interval cardio: seconds of each hard effort (5 to 600), e.g. 45. Use exactly what the person said; never substitute a default." },
                      recoverySeconds: { type: "integer", description: "Interval cardio: seconds of easy recovery after each hard effort (1 to 600), e.g. 60 for a one-minute break." },
                      count: { type: "integer", description: "Repeat a cardio block this many times as separate blocks." },
                      load: { type: "string", description: "Prescribed load or intensity, e.g. 185 lb, RPE 8, Moderate." },
                      weight: { type: "number" },
                      unit: { type: "string", enum: ["lb", "kg"] },
                      rest: { type: "integer", description: "Rest seconds between sets." },
                      note: { type: "string" },
                      to: { type: "string", description: "Only with update: swap this exercise for another, keeping its sets, reps and rest." },
                      group: GROUP, tempo: TEMPO, setList: SET_LIST,
                      newExercise: { type: "object", description: "Create this exercise if it isn't in the library (the user's own custom exercise).", properties: {
                        type: { type: "string", enum: ["strength", "cardio", "mobility"] }, muscle: { type: "string" }, equipment: { type: "string" },
                      }, required: ["type"], additionalProperties: false },
                    },
                    required: ["exercise"],
                    additionalProperties: false,
                  },
                },
              },
              required: ["day"],
              additionalProperties: false,
            },
          },
          programName: { type: "string", description: "Optional replacement title for the active plan only. This is not a saved-plan selector; use workout_edit with an exact target when editing a named non-active plan." },
          summary: { type: "string", description: "One sentence restating what the user asked, for the review." },
        },
        required: ["scope"],
        additionalProperties: false,
      },
    },
    {
      type: "function",
      name: "beyondrep_set",
      description: "Log or correct a strength/cardio set in the active workout with structured weight, reps, and effort validation, or correct a finished earlier workout (a set's weight or reps, a skipped exercise, or the workout's name).",
      parameters: {
        type: "object",
        properties: {
          action: { type: "string", enum: ["log", "correct", "correct_history"], description: "Log a new set, correct the last set, or correct a finished earlier workout (correct_history)." },
          date: { type: "string", description: "For correct_history: today, yesterday, last (the most recent workout) or a weekday name (the most recent one)." },
          setIndex: { type: "integer", description: "For correct_history: the set number to correct (1 = first)." },
          lastSet: { type: "boolean", description: "For correct_history: true to correct the last set of that exercise." },
          removeExercise: { type: "boolean", description: "For correct_history: true when the user skipped that exercise, to take it out of that workout's record." },
          renameTo: { type: "string", description: "For correct_history: a new name for that whole workout." },
          exercise: { type: "string", description: "Optional exercise name." },
          reps: { type: "number", description: "Repetitions completed (1 to 500)." },
          weight: { type: "number", description: "Weight used (0 to 2500)." },
          unit: { type: "string", enum: ["lb", "kg"], description: "Weight unit." },
          rir: { type: "number", description: "Optional reps in reserve (0 to 10). ONLY include if the user explicitly stated RIR or failure; never default to 0." },
          rpe: { type: "number", description: "Optional effort rating RPE (1 to 10). ONLY include if the user explicitly stated RPE." },
          minutes: { type: "number", description: "Optional cardio duration in minutes (0.25 to 600)." },
          distance: { type: "number", description: "Optional cardio distance (0.01 to 200)." },
          distanceUnit: { type: "string", enum: ["mi", "km", "m", "yd"], description: "Optional cardio distance unit." },
          hr: { type: "number", description: "Optional average heart rate in BPM (40 to 220)." },
        },
        required: ["action"],
        additionalProperties: false,
      },
    },
    {
      type: "function",
      name: "beyondrep_nutrition",
      description: "Log a previously saved meal portion, edit/remove/move an existing food diary entry (move with meal = put it under another of their meals), add/rename/reorder/remove the person's own food-journal meals (meal_add, meal_rename, meal_move, meal_remove), manage favorite foods (list_favorites, add_favorite, remove_favorite, log_favorite), copy yesterday's diary into today, clear a whole day's diary, set daily calorie/macro targets, pick a meal plan or carb cycling (set_plan), meal reminders (eat_reminders), or check/start/stop the optional fasting timer.",
      parameters: {
        type: "object",
        properties: {
          action: { type: "string", enum: ["log_saved", "log_entry", "edit", "remove", "move", "set_targets", "set_plan", "eat_reminders", "copy_day", "clear_day", "fast_status", "fast_start", "fast_stop", "meal_add", "meal_rename", "meal_move", "meal_remove", "list_favorites", "add_favorite", "remove_favorite", "log_favorite"], description: "Nutrition diary or fasting timer action. copy_day copies all of yesterday's entries into today; clear_day removes every entry from today's or yesterday's diary (date today or yesterday); fast_status/fast_start/fast_stop control the optional fasting timer (requires fastingOn enabled and age 18+)." },
          foodName: { type: "string", description: "Food item name." },
          meal: { type: "string", maxLength: 30, description: "One of the person's food-journal meals by name, built-in or their own (e.g. Breakfast, Snacks, Pre-workout); the list is in your context. For move: the meal to put the food under. For meal_rename/meal_move/meal_remove: the meal to change." },
          mealName: { type: "string", maxLength: 30, description: "meal_add: the new meal's name. meal_rename: its new name." },
          after: { type: "string", maxLength: 30, description: "meal_add: put the new meal after this meal, or \"first\"; omitted = last." },
          direction: { type: "string", enum: ["earlier", "later"], description: "meal_move: one place earlier or later in the day." },
          quantity: { type: "number", description: "Portion multiplier (0.1 to 10)." },
          calories: { type: "number", description: "Calories for log_entry." },
          protein: { type: "number", description: "Protein grams for log_entry." },
          carbs: { type: "number", description: "Carbohydrate grams for log_entry." },
          fat: { type: "number", description: "Fat grams for log_entry." },
          calGoal: { type: "number", description: "Daily calorie target for set_targets." },
          proteinGoal: { type: "number", description: "Daily protein target (g) for set_targets." },
          carbsGoal: { type: "number", description: "Daily carbohydrate target (g) for set_targets." },
          fatGoal: { type: "number", description: "Daily fat target (g) for set_targets." },
          remindersOn: { type: "boolean", description: "eat_reminders: daily 'time to eat' phone notifications on or off." },
          reminderTimes: { type: "array", maxItems: 8, items: { type: "string" }, description: "eat_reminders: local times HH:MM (24 h), up to 8; leave out to keep." },
          planType: { type: "string", enum: ["fatloss", "maintain", "gain", "recomp", "contest", "performance"], description: "set_plan: meal plan type; the app works out the goals and shows a review." },
          pace: { type: "string", enum: ["slow", "moderate", "faster"], description: "set_plan, fatloss/contest: ~0.5/0.75/1% body weight a week." },
          carbCycling: { type: "boolean", description: "set_plan: carb cycling on/off, only when asked; omit to keep." },
          date: { type: "string", description: "Day (today, yesterday, or YYYY-MM-DD)." },
          hours: { type: "number", description: "For fast_start: fasting goal in hours (1 to 36; over 24 hours asks for confirmation)." },
          protocol: { type: "string", description: "For fast_start: optional protocol label (e.g. 12:12, 14:10, 16:8, 18:6)." },
        },
        required: ["action"],
        additionalProperties: false,
      },
    },
    {
      type: "function",
      name: "beyondrep_profile",
      description: "Update customer fitness goals or exercises to avoid with saved-state verification.",
      parameters: {
        type: "object",
        properties: {
          goal: { type: "string", enum: PROFILE_GOALS, description: "Primary training goal: general health, fatloss, muscle (build muscle/hypertrophy), bodybuilding, strength, powerlifting, conditioning (endurance), consistency (build a routine)." },
          daysPerWeek: { type: "number", description: "Preferred training days per week (1 to 7)." },
          sessionMin: { type: "number", description: "Preferred session length in minutes (10 to 120)." },
          units: { type: "string", enum: ["lb", "kg"], description: "Preferred weight unit." },
          goalWeight: { type: "number", description: "The person's goal body weight, in goalWeightUnit." },
          goalWeightUnit: { type: "string", enum: ["lb", "kg"], description: "Unit of goalWeight, as the person said it." },
          experience: { type: "string", enum: PROFILE_EXPERIENCE, description: "Training experience level (new = beginner)." },
          equipment: { type: "array", items: { type: "string", enum: PROFILE_EQUIPMENT }, description: "The person's complete available equipment list (replaces the saved list): bb barbell, rk rack, bn bench, db dumbbells, cb cable, lp leg press, mc gym machines, sm Smith, kb kettlebells, bd bands, pb pull-up bar, dp dip station, ez EZ bar, tb trap bar, lm landmine, sl sled, mb medicine ball, bs belt squat, bk spin bike, el elliptical, rw rower, tm treadmill, cy outdoor bike, ab air bike, sk ski erg, st stair climber, tr TRX, br battle ropes, bw bodyweight only." },
          limitations: { type: "array", items: { type: "string", enum: PROFILE_LIMITS }, description: "The complete list of movement limitations to protect (replaces the saved list): spine loading, knee stress, shoulder stress, wrist stress, high impact." },
          avoidAdd: { type: "string", description: "Exercise or movement to avoid." },
          avoidRemove: { type: "string", description: "Exercise or movement to stop avoiding." },
          eventGoal: {
            type: "object",
            description: "Set or update an upcoming event prep goal (race, military/tactical fitness test, cycling event, OCR, strength milestone, or personal goal).",
            properties: {
              event: { type: "string", enum: EVENT_GOAL_TYPES, description: "Event type." },
              date: { type: "string", description: "Target event date (YYYY-MM-DD)." },
              recentKm: { type: "number", description: "Optional recent baseline distance in km (1 to 500)." },
              recentMin: { type: "number", description: "Optional recent baseline time in minutes (1 to 3000)." },
              lift: { type: "string", description: "For strength-milestone: exercise name." },
              targetWeight: { type: "number", description: "For strength-milestone: goal weight (1 to 2000)." },
              targetUnit: { type: "string", enum: ["lb", "kg"], description: "Unit for targetWeight." },
            },
            required: ["event", "date"],
            additionalProperties: false,
          },
          clearEventGoal: { type: "boolean", description: "True to clear the saved event prep goal." },
          workoutTarget: {
            type: "object",
            description: "List, add, or remove a local workout-count target (e.g. 12 workouts before June 1).",
            properties: {
              action: { type: "string", enum: ["list", "add", "remove"], description: "Workout target action." },
              name: { type: "string", description: "Target name (1 to 60 chars, required for add/remove)." },
              start: { type: "string", description: "Start date YYYY-MM-DD (defaults to today for add)." },
              end: { type: "string", description: "Deadline date YYYY-MM-DD (required for add)." },
              count: { type: "integer", description: "Number of workouts to log (1 to 366, required for add)." },
            },
            required: ["action"],
            additionalProperties: false,
          },
          firstName: { type: "string", description: "Athlete's first name (1 to 40 chars)." },
          age: { type: "integer", description: "Age in years (13 to 110)." },
          heightIn: { type: "number", description: "Height in inches (36 to 96)." },
          weightLb: { type: "number", description: "Current body weight in lb (40 to 1000)." },
          bodyFatPct: { type: "number", description: "Estimated body fat percentage (2 to 70)." },
          activity: { type: "string", enum: ["sedentary", "light", "moderate", "active", "very_active"], description: "Daily activity level outside workouts." },
          trainingSex: { type: "string", enum: ["female", "male", "unspecified"], description: "Optional physiological sex setting for calorie/test norms." },
          otherGoals: { type: "array", items: { type: "string", enum: PROFILE_GOALS }, description: "Secondary training goals." },
          outcome: { type: "string", description: "Specific goal text (up to 240 chars)." },
          prefer: { type: "string", description: "Preferred exercises or training styles text (up to 240 chars)." },
          limitNotes: { type: "string", description: "Specific movement limitation notes (up to 240 chars)." },
          foodPreferences: {
            type: "object",
            description: "Dietary preferences (diet style, allergies/exclusions, foods to avoid, dietary needs).",
            properties: {
              diet: { type: "string" },
              exclusions: { type: "array", items: { type: "string" } },
              avoid: { type: "string" },
              needs: { type: "string" },
            },
            additionalProperties: false,
          },
          fitnessTest: {
            type: "object",
            description: "List, create custom fitness test, log a test attempt, or set/remove a fitness test goal.",
            properties: {
              action: { type: "string", enum: ["list", "log", "create", "set_goal", "remove_goal"] },
              testId: { type: "string" },
              name: { type: "string" },
              metric: { type: "string" },
              unit: { type: "string" },
              higherIsBetter: { type: "boolean" },
              value: { type: "number" },
              notes: { type: "string" },
              date: { type: "string" },
              targetValue: { type: "number" },
              targetDate: { type: "string" },
              showOnToday: { type: "boolean" },
            },
            required: ["action"],
            additionalProperties: false,
          },
          exerciseNote: {
            type: "object",
            description: "List, add, or delete a pinned per-exercise note.",
            properties: {
              action: { type: "string", enum: ["list", "add", "delete"] },
              exercise: { type: "string" },
              text: { type: "string" },
              index: { type: "integer" },
            },
            required: ["action", "exercise"],
            additionalProperties: false,
          },
          exerciseName: {
            type: "object",
            description: "Their own name for an exercise (name \"\" = back to the standard name).",
            properties: { exercise: { type: "string" }, name: { type: "string", maxLength: 60 } },
            required: ["exercise", "name"],
            additionalProperties: false,
          },
          exerciseSetup: {
            type: "object",
            description: "Read, save, or clear per-exercise machine setup and smallest weight jump (seat/position, grip, attachment, note, step, stepUnit).",
            properties: {
              action: { type: "string", enum: ["get", "set", "clear"] },
              exercise: { type: "string" },
              seat: { type: "string", maxLength: 40 },
              grip: { type: "string", maxLength: 40 },
              attachment: { type: "string", maxLength: 40 },
              note: { type: "string", maxLength: 80 },
              step: { type: "number" },
              stepUnit: { type: "string", enum: ["lb", "kg"] },
            },
            required: ["action", "exercise"],
            additionalProperties: false,
          },
          favoriteExercise: {
            type: "object",
            description: "Favorite or unfavorite an exercise.",
            properties: {
              exercise: { type: "string" },
              favorite: { type: "boolean" },
            },
            required: ["exercise", "favorite"],
            additionalProperties: false,
          },
          customExercise: {
            type: "object",
            description: "List, create, or delete a standalone custom exercise.",
            properties: {
              action: { type: "string", enum: ["list", "create", "delete"] },
              name: { type: "string" },
              type: { type: "string", enum: ["strength", "cardio", "mobility"] },
              muscle: { type: "string" },
              equipment: { type: "string" },
            },
            required: ["action"],
            additionalProperties: false,
          },
        },
        additionalProperties: false,
      },
    },
    {
      type: "function",
      name: "beyondrep_owner_dev",
      description: "Owner-only software defect reporting, feature improvement proposals, approval management, and repair/deployment status.",
      parameters: {
        type: "object",
        properties: {
          action: { type: "string", enum: ["report_defect", "propose_improvement", "approve", "reject", "pause", "resume", "cancel", "prioritize", "status"], description: "Owner development action." },
          title: { type: "string", description: "Concise defect or improvement title." },
          category: { type: "string", enum: ["coach", "schedule", "timer", "workout", "music", "sync", "ui", "feature", "other"], description: "Subsystem category." },
          priority: { type: "string", enum: ["normal", "high", "critical"], description: "Priority level." },
          description: { type: "string", description: "Detailed problem or improvement description." },
          expected: { type: "string", description: "Expected behavior." },
          actual: { type: "string", description: "Actual behavior." },
          acceptanceCriteria: { type: "array", items: { type: "string" }, description: "Acceptance criteria for an improvement proposal." },
          jobId: { type: "string", description: "Optional repair/development job ID for approve/reject/pause/resume/cancel/prioritize." },
        },
        required: ["action"],
        additionalProperties: false,
      },
    },
    {
      type: "function",
      name: "beyondrep_problem_report",
      description: "Prepare a user-reviewed problem report from the current Coach/workout context. Use this when the person says Coach misunderstood, changed the wrong thing, sounds wrong, or asks to report a problem. Never submit private transcript content automatically.",
      parameters: {
        type: "object",
        properties: {
          category: { type: "string", enum: ["coach", "voice", "workout", "timer", "music", "sync", "other"], description: "The affected area." },
          summary: { type: "string", description: "A concise description of the problem in the person's own meaning." },
          includeTechnical: { type: "boolean", description: "Include the privacy-safe technical events from this device." },
          requestPrivateReview: { type: "boolean", description: "Ask the person whether to review an optional local transcript excerpt before sharing; never attach it automatically." },
        },
        required: ["category", "summary"],
        additionalProperties: false,
      },
    },
    {
      type: "function",
      name: "beyondrep_batch",
      description: "Execute multiple validated BeyondRep actions sequentially with per-step verification, pause/resume across confirmation cards, stop-on-error, and optional atomic rollback (max 8 calls).",
      parameters: {
        type: "object",
        properties: {
          calls: {
            type: "array",
            description: "Ordered list of tool calls ({tool, ...args}).",
            items: { type: "object" },
          },
          atomic: { type: "boolean", description: "If true, roll back earlier saved steps in this batch if a later step fails." },
          stopOnError: { type: "boolean", description: "If true (default), halt remaining steps after a failure." },
        },
        required: ["calls"],
        additionalProperties: false,
      },
    },
    {
      type: "function",
      name: "beyondrep_settings",
      description: "Change any app setting or preference: units, rest, plates and bar, appearance, text size, accent color, layout, Coach name, style, voice, intensity, frequency, autonomy, Guided Coach behavior, nutrition cards, Today screen cards, and more. Several settings can change in one call. The user reviews and confirms; the app saves, verifies and offers Undo. Consent, permissions, purchases and account security are not settings Coach changes.",
      parameters: {
        type: "object",
        properties: {
          changes: { type: "array", minItems: 1, maxItems: 12, items: { type: "object", properties: {
            key: { type: "string", enum: Object.keys(SETTINGS_SCHEMA), description: "Setting key." },
            value: { description: "New value. stepGoal → whole steps 100–100000, or \"auto\" for the automatic goal (needs Apple Health steps connected on this iPhone); bool → true/false; enum → one listed value; time → HH:MM; plates → array of numbers; fuelHidden → array of card ids; tabs → the full ordered array of up to 4 screen ids shown between Today and More; fuelNutrients → the full array of nutrient ids to show (built-in keys or custom_<lowercase hyphen-separated name>_<g|mg|mcg|iu|ml>, e.g. custom_caffeine_mg); dashboardLayout → {order:[card ids], hidden:[card ids], primaryOrder?:[\"workout\",\"coach\"]}." },
          }, required: ["key", "value"], additionalProperties: false } },
          summary: { type: "string", description: "One short line describing the change." },
        },
        required: ["changes"],
        additionalProperties: false,
      },
    },
    {
      type: "function",
      name: "beyondrep_history_edit",
      description: "Fix or change any completed workout in History, or log one that wasn't recorded: change a set's weight, reps, RIR or done state; add or remove sets; add, remove or replace exercises; rename it; change its note; change its date, start time or duration; delete it; or log a whole past workout. Identify the workout by date (YYYY-MM-DD, today, yesterday) and optionally its name. Records are recalculated. The user reviews and confirms; the app saves, verifies and offers Undo.",
      parameters: {
        type: "object",
        properties: {
          workout: { type: "object", description: "Which logged workout. Omit for log_workout.", properties: {
            date: { type: "string", description: "today, yesterday, a weekday within the last week, or YYYY-MM-DD." },
            name: { type: "string", description: "Workout name, when that date has more than one." },
          }, additionalProperties: false },
          operations: { type: "array", minItems: 1, maxItems: 20, items: { type: "object", properties: {
            op: { type: "string", enum: HISTORY_OPS },
            exercise: { type: "string", description: "Exercise in that workout (or to add)." },
            to: { type: "string", description: "replace_exercise: the new exercise." },
            set: { type: "number", description: "1-based set number within the exercise (set_set, remove_set)." },
            sets: { type: "number", description: "add_set/add_exercise: how many sets." },
            weight: { type: "number" }, reps: { type: "number" }, unit: { type: "string", enum: ["lb", "kg"] },
            rir: { type: "number" }, done: { type: "boolean" }, minutes: { type: "number", description: "Cardio duration for added cardio." },
            distance: { type: "number" }, distanceUnit: { type: "string", enum: ["mi", "km", "m", "yd"] },
            name: { type: "string", description: "rename: new name; log_workout: the workout name." },
            note: { type: "string" },
            date: { type: "string", description: "time/log_workout: YYYY-MM-DD, today or yesterday." },
            start: { type: "string", description: "time/log_workout: start time HH:MM (24 h)." },
            durationMinutes: { type: "number" },
            exercises: { type: "array", description: "log_workout: the exercises done.", items: { type: "object", properties: {
              exercise: { type: "string" }, minutes: { type: "number" }, distance: { type: "number" }, distanceUnit: { type: "string", enum: ["mi", "km", "m", "yd"] },
              sets: { type: "array", items: { type: "object", properties: { weight: { type: "number" }, reps: { type: "number" }, rir: { type: "number" } }, additionalProperties: false } },
            }, required: ["exercise"], additionalProperties: false } },
          }, required: ["op"], additionalProperties: false } },
          summary: { type: "string" },
        },
        required: ["operations"],
        additionalProperties: false,
      },
    },
    {
      type: "function",
      name: "beyondrep_plan_create",
      description: "Create a brand-new plan exactly as specified: its name, length, optional phases, and every training day with its exercises, cardio, sets, reps, rest and loads. Use this when the user dictates a plan or wants a custom one (for themselves or someone else); use beyondrep_program_build only when they want the app to generate one from goals. Exercises not in the library can be created by giving newExercise. The user reviews and confirms; the app saves it, verifies it, and starts it if asked.",
      parameters: {
        type: "object",
        properties: {
          agreed: { type: "string", description: "When they accept the plan waiting for their yes: their words." },
          name: { type: "string" },
          weeks: { type: "number", description: "Total weeks, 1–52." },
          phases: { type: "array", maxItems: 8, description: "Optional named phases covering the weeks in order; days apply to every phase unless a phase lists its own days.", items: { type: "object", properties: {
            name: { type: "string" }, weeks: { type: "number" }, days: { type: "array", items: { type: "object" } },
          }, required: ["name", "weeks"], additionalProperties: false } },
          days: { type: "array", minItems: 1, maxItems: 7, items: { type: "object", properties: {
            day: { type: "string", description: "Weekday." }, name: { type: "string" },
            items: { type: "array", maxItems: 16, items: { type: "object", properties: {
              exercise: { type: "string" }, kind: { type: "string", enum: ["warmup", "main", "acc", "cardio", "cooldown"] },
              sets: { type: "number" }, reps: { type: "string" }, minutes: { type: "number" }, count: { type: "number" },
              load: { type: "string" }, weight: { type: "number" }, unit: { type: "string", enum: ["lb", "kg"] }, rest: { type: "number" }, note: { type: "string" }, group: GROUP, tempo: TEMPO, setList: SET_LIST,
              newExercise: { type: "object", description: "Create this exercise if it isn't in the library.", properties: {
                type: { type: "string", enum: ["strength", "cardio", "mobility"] }, muscle: { type: "string" }, equipment: { type: "string" },
              }, required: ["type"], additionalProperties: false },
            }, required: ["exercise"], additionalProperties: false } },
          }, required: ["day", "items"], additionalProperties: false } },
          start: { type: "string", enum: ["now", "next_monday", "later"], description: "later: save it and keep the current plan (the default: building a plan doesn't mean they want to switch). now / next_monday make it the active plan, replacing the current one; only when they said to start or switch to it. When it's unclear, use later; they can start it from the card or from Plan." },
          forPerson: { type: "string", description: "Who it's for, when not the user." },
        },
        required: ["name", "weeks", "days", "start"],
        additionalProperties: false,
      },
    },
    {
      type: "function",
      name: "beyondrep_food_edit",
      description: "Change or delete any food diary entry on any day: its name, calories, protein, carbs, fat, fiber, sugar, sodium, potassium or another tracked nutrient. Find it by date and food name (and which one, 1-based, when the same food is logged more than once that day). Use beyondrep_nutrition to log new food, scale servings or move an entry to another meal. The user reviews and confirms; the app saves, verifies and offers Undo.",
      parameters: {
        type: "object",
        properties: {
          op: { type: "string", enum: ["update", "delete"] },
          date: { type: "string", description: "today, yesterday or YYYY-MM-DD." },
          food: { type: "string", description: "The logged food's name." },
          which: { type: "number", description: "1-based, when that day has the same food more than once." },
          set: { type: "object", description: "update: the fields to change.", properties: {
            name: { type: "string" }, cal: { type: "number" }, protein: { type: "number" }, carbs: { type: "number" }, fat: { type: "number" },
            fiber: { type: "number" }, sugar: { type: "number" }, sodium: { type: "number", description: "mg" },
            potassium: { type: "number", description: "mg" }, satFat: { type: "number", description: "saturated fat, g" }, cholesterol: { type: "number", description: "mg" },
            calcium: { type: "number", description: "mg" }, iron: { type: "number", description: "mg" }, magnesium: { type: "number", description: "mg" }, zinc: { type: "number", description: "mg" },
            vitaminC: { type: "number", description: "mg" }, vitaminD: { type: "number", description: "mcg" },
            customNutrients: {type:"array",description:"User-defined nutrient amounts. Use the exact custom key returned by the nutrition read, and the amount in its saved unit.",items:{type:"object",properties:{key:{type:"string"},amount:{type:"number"}},required:["key","amount"],additionalProperties:false}},
          }, additionalProperties: false },
        },
        required: ["op", "date", "food"],
        additionalProperties: false,
      },
    },
    {
      type: "function",
      name: "beyondrep_coach_analyze",
      description: "Run BeyondRep's Personal Trainer Intelligence Engine on verified athlete history across 13 modes: (1) performance_review; (2) adapt_session; (3) plan_cardio; (4) nutrition_review; (5) program_review (the whole plan, including an equipment check against their own gym — use it for 'review or improve my plan'); (6) weekly_plan; (7) weekly_review; (8) running_coaching; (9) consistency_review; (10) decision_history; (11) longitudinal_compare — compare Period A vs Period B or Program A vs Program B across e1RM, volume, adherence, body, nutrition, hydration, cardio, and RPE; (12) injury_and_load_timeline — cross-store pain/injury timeline with pre/during/post volume and affected exercises; (13) cross_domain_correlations — correlate multi-month nutrition, hydration, sleep/readiness check-in history, bodyweight, fitness tests, and strength/relative strength.",
      parameters: {
        type: "object",
        properties: {
          mode: { type: "string", enum: ["performance_review", "adapt_session", "plan_cardio", "nutrition_review", "program_review", "weekly_plan", "weekly_review", "monthly_review", "quarterly_review", "annual_review", "running_coaching", "consistency_review", "decision_history", "longitudinal_compare", "injury_and_load_timeline", "cross_domain_correlations"] },
          availableMinutes: { type: "number", description: "For adapt_session: time budget in minutes (10-180)." },
          limitations: { type: "array", items: { type: "string" }, description: "For adapt_session: affected joints/areas (e.g. back, knee, shoulder)." },
          unavailableEquipment: { type: "array", items: { type: "string" }, description: "For adapt_session: equipment not available today." },
          fatigueLevel: { type: "string", enum: ["low", "normal", "high"], description: "For weekly_plan: athlete's current fatigue level." },
          runningGoal: { type: "string", description: "For running_coaching: optional goal (e.g. 5K speed, half marathon endurance, injury prevention)." },
          daysPerWeek: { type: "number", description: "For running_coaching: target running days per week (2-6)." },
          targetDistance: { type: "string", description: "For running_coaching: optional target race/distance (e.g. 5K, 10K, half marathon)." },
          decision: {
            type: "object",
            description: "For decision_history: optional new decision entry to record.",
            properties: {
              topic: { type: "string" },
              exId: { type: "string" },
              kind: { type: "string" },
              recommendation: { type: "string" },
              evidence: { type: "string" },
              recommendedLoad: { type: "number" },
              unit: { type: "string" },
              authorized: { type: "boolean" },
              verified: { type: "boolean" },
            },
            additionalProperties: false,
          },
          blocks: {
            type: "array",
            description: "For plan_cardio: ordered cardio blocks.",
            items: {
              type: "object",
              properties: {
                mode: { type: "string", enum: ["warmup", "steady", "intervals", "cooldown"] },
                machine: { type: "string" },
                minutes: { type: "number" },
                count: { type: "number" },
                workSec: { type: "number" },
                restSec: { type: "number" },
                targetHrZone: { type: "string" },
              },
              required: ["minutes"],
              additionalProperties: false,
            },
          },
          maxMinutes: { type: "number", description: "For plan_cardio: maximum total session duration in minutes." },
          targetDate: { type: "string", description: "For plan_cardio: today, tomorrow, or weekday." },
          days: { type: "number", description: "Optional lookback window in days (1-365)." },
          startDate: { type: "string", description: "Optional range start YYYY-MM-DD." },
          endDate: { type: "string", description: "Optional range end YYYY-MM-DD." },
          startDateA: { type: "string", description: "For longitudinal_compare: Period A start YYYY-MM-DD." },
          endDateA: { type: "string", description: "For longitudinal_compare: Period A end YYYY-MM-DD." },
          startDateB: { type: "string", description: "For longitudinal_compare: Period B start YYYY-MM-DD." },
          endDateB: { type: "string", description: "For longitudinal_compare: Period B end YYYY-MM-DD." },
          programIdA: { type: "string", description: "For longitudinal_compare: Program A id or name." },
          programIdB: { type: "string", description: "For longitudinal_compare: Program B id or name." },
          exercise: { type: "string", description: "Optional exercise name filter for longitudinal analysis." },
          metric: { type: "string", description: "Optional body/performance metric filter." },
        },
        required: ["mode"],
        additionalProperties: false,
      },
    },
  ];

  const cleanStr = (v, max = 200) => String(v ?? "").replace(/[\u0000-\u001f\u007f<>`]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

  // The AI often sends every optional field of a tool, with 0, "" or {} for the ones it isn't using. For an analysis
  // those mean "not given": they must not fail the request, and an empty decision must not turn a read into a save.
  const ANALYZE_NUMBERS = { availableMinutes: ["adapt_session"], maxMinutes: ["plan_cardio"], days: ["nutrition_review"], daysPerWeek: ["running_coaching"] };
  function cleanAnalyzeArgs(raw) {
    const args = { ...raw };
    for (const [key, modes] of Object.entries(ANALYZE_NUMBERS)) {
      if (!Object.hasOwn(args, key)) continue;
      const n = typeof args[key] === "string" && !args[key].trim() ? NaN : Number(args[key]);
      if (args[key] == null || !Number.isFinite(n) || n <= 0 || !modes.includes(args.mode)) delete args[key];
    }
    const d = args.decision, said = v => typeof v === "string" && v.trim().length > 0;
    if (args.mode !== "decision_history" || !d || typeof d !== "object" || Array.isArray(d) || !(said(d.recommendation) || said(d.topic))) delete args.decision;
    return args;
  }

  // A coach_analyze call records a decision only when it carries one; an empty form is a plain read.
  const analyzeWrites = c => !!(c?.decision && typeof c.decision === "object" && (c.decision.topic || c.decision.recommendation));
  function validateToolCall(name, rawArgs = {}) {
    let args = rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs) ? rawArgs : {};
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

    if (shortName === "review") {
      const decision = String(args.decision || "").trim(), agreed = cleanStr(args.agreed, 400);
      if (!["confirm", "cancel"].includes(decision)) return { ok: false, error: "review decision must be confirm or cancel." };
      if (!agreed) return { ok: false, error: "review needs agreed: the athlete's own words from their latest message." };
      return { ok: true, tool: "review", call: { tool: "review", decision, agreed } };
    }

    if (shortName === "my_workouts") {
      const action = String(args.action || "").trim();
      if (!["list", "start", "save", "delete"].includes(action)) return { ok: false, error: "my_workouts action must be list, start, save or delete." };
      const wname = cleanStr(args.name, 60);
      if (action !== "list" && !wname) return { ok: false, error: `${action} needs name: the saved workout's name.` };
      if (action !== "save") return { ok: true, tool: "my_workouts", call: { tool: "my_workouts", action, ...(wname ? { name: wname } : {}) } };
      const list = Array.isArray(args.exercises) ? args.exercises.slice(0, 40) : [];
      if (!list.length) return { ok: false, error: "save needs exercises: at least one {exercise, sets, reps}." };
      const exercises = [];
      for (const e of list) {
        const exercise = cleanStr(e?.exercise, 80);
        if (!exercise) return { ok: false, error: "Each exercise needs its name." };
        const sets = e.sets == null ? 3 : Number(e.sets), weight = e.weight == null ? null : Number(e.weight), rest = e.rest == null ? null : Number(e.rest);
        if (!Number.isInteger(sets) || sets < 1 || sets > 20) return { ok: false, error: `${exercise}: sets must be 1-20.` };
        if (weight != null && (!Number.isFinite(weight) || weight < 0 || weight > 2000)) return { ok: false, error: `${exercise}: weight must be 0-2000.` };
        if (rest != null && (!Number.isInteger(rest) || rest < 0 || rest > 1800)) return { ok: false, error: `${exercise}: rest must be 0-1800 seconds.` };
        exercises.push({ exercise, sets, reps: cleanStr(e.reps == null ? "" : String(e.reps), 20), ...(weight != null ? { weight } : {}), ...(rest != null ? { rest } : {}) });
      }
      return { ok: true, tool: "my_workouts", call: { tool: "my_workouts", action, name: wname, note: cleanStr(args.note, 300), exercises } };
    }

    if (shortName === "workout") {
      const action = String(args.action || "").trim();
      if (!WORKOUT_ACTIONS.includes(action)) return { ok: false, error: "Unsupported workout action." };
      const reason = cleanStr(args.reason, 120);
      if (action === "start_library" && !reason) return { ok: false, error: "start_library requires reason with the standalone library workout name or id." };
      if (action === "add_library_to_program" && !reason) return { ok: false, error: "add_library_to_program requires reason with the library workout name or id." };
      const minutes = args.minutes == null ? null : Number(args.minutes);
      if (minutes != null && (!Number.isFinite(minutes) || minutes < 1 || minutes > 180)) return { ok: false, error: "Phase timer length must be between 1 and 180 minutes." };
      const exercise = cleanStr(args.exercise, 80);
      const note = args.note !== undefined ? cleanStr(args.note, 500) : undefined;
      if (action === "set_note" && note === undefined) return { ok: false, error: "set_note requires note text (may be empty string to clear)." };
      const feedbackRaw = args.feedback == null ? undefined : String(args.feedback).trim().toLowerCase();
      if (feedbackRaw !== undefined && !["easy", "good", "hard", "pain", "none"].includes(feedbackRaw)) {
        return { ok: false, error: "feedback must be easy, good, hard, pain, or none." };
      }
      if (action === "set_feedback" && !feedbackRaw) return { ok: false, error: "set_feedback requires feedback (easy, good, hard, pain, or none)." };
      const setTypeRaw = args.setType == null ? undefined : String(args.setType).trim().toLowerCase();
      if (setTypeRaw !== undefined && !["normal", "warmup", "drop", "amrap"].includes(setTypeRaw)) {
        return { ok: false, error: "setType must be normal, warmup, drop, or amrap." };
      }
      if (action === "set_type" && !setTypeRaw) return { ok: false, error: "set_type requires setType (normal, warmup, drop, or amrap)." };
      const setIndex = args.setIndex != null ? Math.round(Number(args.setIndex)) : undefined;
      if (setIndex !== undefined && (!Number.isFinite(setIndex) || setIndex < 1 || setIndex > 50)) {
        return { ok: false, error: "setIndex must be between 1 and 50." };
      }
      const loadBasisRaw = args.loadBasis == null ? undefined : String(args.loadBasis).trim().toLowerCase();
      if (loadBasisRaw !== undefined && !["each", "total"].includes(loadBasisRaw)) {
        return { ok: false, error: "loadBasis must be each or total." };
      }
      if (action === "set_load_basis" && !loadBasisRaw) return { ok: false, error: "set_load_basis requires loadBasis (each or total)." };
      const restSeconds = args.restSeconds != null ? Math.round(Number(args.restSeconds)) : undefined;
      if (restSeconds !== undefined && (!Number.isFinite(restSeconds) || restSeconds < 10 || restSeconds > 600)) {
        return { ok: false, error: "restSeconds must be between 10 and 600." };
      }
      if (action === "set_exercise_rest" && restSeconds === undefined) return { ok: false, error: "set_exercise_rest requires restSeconds (10 to 600)." };
      const programName = args.programName ? cleanStr(args.programName, 80) : undefined;
      const programId = args.programId ? cleanStr(args.programId, 60) : undefined;
      const newName = args.newName ? cleanStr(args.newName, 80) : undefined;
      if (action === "rename_program" && !newName) return { ok: false, error: "rename_program requires newName." };
      const favorite = args.favorite !== undefined ? Boolean(args.favorite) : undefined;
      const revisionIndex = args.revisionIndex != null ? Math.round(Number(args.revisionIndex)) : undefined;
      if (revisionIndex !== undefined && (!Number.isFinite(revisionIndex) || revisionIndex < 0 || revisionIndex > 50)) {
        return { ok: false, error: "revisionIndex must be between 0 and 50." };
      }
      const day = args.day ? cleanStr(args.day, 24) : undefined;
      return {
        ok: true,
        tool: "workout",
        call: {
          tool: "workout",
          action,
          ...(exercise ? { exercise } : {}),
          reason,
          minutes,
          ...(note !== undefined ? { note } : {}),
          ...(feedbackRaw ? { feedback: feedbackRaw } : {}),
          ...(setTypeRaw ? { setType: setTypeRaw } : {}),
          ...(setIndex !== undefined ? { setIndex } : {}),
          ...(loadBasisRaw ? { loadBasis: loadBasisRaw } : {}),
          ...(restSeconds !== undefined ? { restSeconds } : {}),
          ...(programName ? { programName } : {}),
          ...(programId ? { programId } : {}),
          ...(newName ? { newName } : {}),
          ...(favorite !== undefined ? { favorite } : {}),
          ...(revisionIndex !== undefined ? { revisionIndex } : {}),
          ...(day ? { day } : {}),
        },
      };
    }

    if (shortName === "navigate") {
      const screen = String(args.screen || "").trim().toLowerCase();
      if (!NAV_SCREENS.includes(screen)) return { ok: false, error: "Unsupported navigation target." };
      const tab = cleanStr(args.tab, 32).toLowerCase();
      if (tab && (screen!=="library" || !["programs","discover","workouts","exercises"].includes(tab)))
        return {ok:false,error:"Only Library accepts a tab. Choose programs, discover, workouts or exercises."};
      return { ok: true, tool: "navigate", call: { tool: "navigate", screen, tab } };
    }

    if (shortName === "music") {
      const action = String(args.action || "").trim().toLowerCase();
      if (!MUSIC_ACTIONS.includes(action)) return { ok: false, error: "Unsupported music action." };
      return { ok: true, tool: "music", call: { tool: "music", action } };
    }

    if (shortName === "memory") {
      const MEMORY_ACTION_ALIASES = { save: "remember", add: "remember", store: "remember", record: "remember", delete: "forget", remove: "forget", update: "change", edit: "change" };
      const rawAction = String(args.action || "").trim().toLowerCase();
      const action = MEMORY_ACTION_ALIASES[rawAction] || rawAction;
      const text = cleanStr(args.text ?? args.note ?? args.content, 240);
      if (!MEMORY_ACTIONS.includes(action) || !text) return { ok: false, error: "Memory action and text required." };
      // An end date that isn't YYYY-MM-DD is refused, not dropped: dropped, "until Friday" saved a note that never ends.
      const untilRaw = args.until == null ? "" : String(args.until).trim();
      if (untilRaw && !/^\d{4}-\d{2}-\d{2}$/.test(untilRaw)) return { ok: false, error: `until must be a date as YYYY-MM-DD, not ${cleanStr(args.until, 24)}.` };
      const until = untilRaw || null;
      const now = new Date(), today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
      // A temporary note needs its end date, and an end date already past would save a note Coach never uses.
      if (action === "temporary" && !until) return { ok: false, error: "A temporary note needs until (YYYY-MM-DD)." };
      if (action !== "forget" && until && until < today) return { ok: false, error: `until ${until} is already past; use today or a later date.` };
      const rawCat = cleanStr(args.category, 32).toLowerCase();
      // "preference" or "goal" given as the kind is the note's category, not a reason to lose the note.
      const kindAsked = String(args.kind || "").trim().toLowerCase(), isCategory = ["preference", "restriction", "dietary", "equipment", "goal", "schedule"].includes(kindAsked);
      const catAsked = rawCat || (isCategory ? kindAsked : ""), category = catAsked ? (catAsked === "dietary" ? "restriction" : catAsked) : undefined;
      const rawKind = isCategory ? "" : kindAsked;
      if (rawKind && !MEMORY_KINDS.includes(rawKind)) return { ok: false, error: `kind must be one of: ${MEMORY_KINDS.join(", ")}.` };
      if (action === "change") {
        // Correcting a saved note: text finds it, newText is how it reads now. kind changes only when given.
        const newText = cleanStr(args.newText, 240);
        if (!newText) return { ok: false, error: "change needs newText: the note as it should read now." };
        return { ok: true, tool: "memory", call: { tool: "memory", action, text, newText, ...(rawKind ? { kind: rawKind } : {}) } };
      }
      const kind = MEMORY_KINDS.includes(rawKind) ? rawKind : category === "restriction" ? "dislike" : (category && MEMORY_KINDS.includes(category)) ? category : "note";
      return { ok: true, tool: "memory", call: { tool: "memory", action, text, until, ...(category ? { category } : {}), kind } };
    }

    if (shortName === "hydration") {
      const action = String(args.action || "").trim().toLowerCase();
      if (!HYDRATION_ACTIONS.includes(action)) return { ok: false, error: "Unsupported hydration action." };
      // A unit that isn't oz or ml is refused; with no unit the app uses the person's own water unit, never ounces
      // by default (500 with no unit would otherwise log 500 oz for someone who tracks in ml).
      const unitRaw = args.unit == null || args.unit === "" ? "" : String(args.unit).trim().toLowerCase();
      if (unitRaw && !["oz", "ml"].includes(unitRaw)) return { ok: false, error: `Water is logged in oz or ml, not ${cleanStr(args.unit, 16)}.` };
      const unit = unitRaw || undefined;
      let amount = args.amount != null ? Number(args.amount) : null;
      if (action === "log" || action === "edit_last") {
        if (!Number.isFinite(amount) || amount <= 0 || amount > 5000) return { ok: false, error: "Hydration amount must be 1..5000." };
        amount = Math.round(amount * 10) / 10;
      }
      if (action === "set_target") {
        if (!Number.isFinite(amount) || amount <= 0 || amount > 10000) return { ok: false, error: "Water target must be 1..10000." };
        amount = Math.round(amount * 10) / 10;
      }
      if (action === "reset_target") amount = null;
      let bottles;
      if (action === "set_bottles") {
        if (!Array.isArray(args.bottles) || !args.bottles.length || args.bottles.length > 6) {
          return { ok: false, error: "set_bottles requires 1 to 6 bottle sizes." };
        }
        const parsed = args.bottles.map(Number);
        if (parsed.some(n => !Number.isFinite(n) || n < 1 || n > 5000)) {
          return { ok: false, error: "Each bottle size must be between 1 and 5000." };
        }
        bottles = [...new Set(parsed.map(n => Math.round(n * 10) / 10))].sort((a, b) => a - b);
      }
      const entryIndex = args.entryIndex != null ? Math.round(Number(args.entryIndex)) : undefined;
      if (entryIndex !== undefined && (!Number.isFinite(entryIndex) || entryIndex < 1 || entryIndex > 200)) {
        return { ok: false, error: "entryIndex must be between 1 and 200." };
      }
      // Another day's water ("I forgot to log 40 oz yesterday"): a calendar date, refused when it isn't one, so the
      // entry never lands on today by mistake. The target is not per day, so a date there is refused too.
      const dateRaw = args.date == null ? "" : String(args.date).trim();
      if (dateRaw) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(dateRaw) || Number.isNaN(Date.parse(dateRaw + "T00:00:00Z"))) return { ok: false, error: `date must be YYYY-MM-DD, not ${cleanStr(args.date, 24)}.` };
        if (action === "set_target" || action === "reset_target" || action === "set_bottles") return { ok: false, error: "The water target is the same every day; leave date out." };
      }
      return { ok: true, tool: "hydration", call: { tool: "hydration", action, amount, ...(unit ? { unit } : {}), ...(dateRaw ? { date: dateRaw } : {}), ...(entryIndex !== undefined ? { entryIndex } : {}), ...(bottles ? { bottles } : {}) } };
    }

    if (shortName === "reminders") {
      const action = String(args.action || "").trim().toLowerCase();
      if (!REMINDER_ACTIONS.includes(action)) return { ok: false, error: "Unsupported reminder action." };
      const hhmm = v => typeof v === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(v.trim()) ? v.trim() : null;
      const validDay = v => {
        const s = String(v ?? "").trim();
        if (!/^20\d{2}-\d{2}-\d{2}$/.test(s)) return null;
        const t = Date.parse(s + "T00:00:00Z");
        return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === s ? s : null;
      };
      const start = args.start != null ? hhmm(args.start) : null;
      const end = args.end != null ? hhmm(args.end) : null;
      if ((args.start != null && !start) || (args.end != null && !end)) return { ok: false, error: "Reminder times must be HH:MM." };
      const quietFromRaw = args.quietFrom == null ? undefined : String(args.quietFrom).trim();
      const quietUntilRaw = args.quietUntil == null ? undefined : String(args.quietUntil).trim();
      let quietFrom, quietUntil;
      if (quietFromRaw !== undefined || quietUntilRaw !== undefined) {
        if (!quietFromRaw && !quietUntilRaw) { quietFrom = ""; quietUntil = ""; }
        else {
          const qf = hhmm(quietFromRaw), qu = hhmm(quietUntilRaw);
          if (!qf || !qu || qf === qu) return { ok: false, error: "Quiet hours need both quietFrom and quietUntil as different HH:MM times, or leave both empty to clear." };
          quietFrom = qf; quietUntil = qu;
        }
      } else if (action === "set_quiet_hours") {
        quietFrom = ""; quietUntil = "";
      }
      let pauseThrough;
      if (args.pauseThrough !== undefined) {
        const raw = String(args.pauseThrough ?? "").trim();
        if (!raw) pauseThrough = "";
        else {
          const d = validDay(raw);
          if (!d) return { ok: false, error: "pauseThrough must be a valid YYYY-MM-DD date, or empty to resume." };
          pauseThrough = d;
        }
      } else if (action === "pause_until") {
        pauseThrough = "";
      }
      const toneRaw = args.tone == null ? undefined : String(args.tone).trim().toLowerCase();
      if (toneRaw !== undefined && !["coach", "gentle", "encouraging", "direct"].includes(toneRaw)) {
        return { ok: false, error: "Reminder tone must be coach, gentle, encouraging, or direct." };
      }
      if (action === "set_tone" && !toneRaw) return { ok: false, error: "set_tone requires tone (coach, gentle, encouraging, or direct)." };
      const modeRaw = args.mode == null ? undefined : String(args.mode).trim().toLowerCase();
      if (modeRaw !== undefined && !["program", "custom", "rotation"].includes(modeRaw)) {
        return { ok: false, error: "Reminder mode must be program, custom, or rotation." };
      }
      if (action === "set_mode" && !modeRaw) return { ok: false, error: "set_mode requires mode (program, custom, or rotation)." };
      let rotation;
      if (modeRaw === "rotation" || args.rotationAnchor != null || args.rotationPattern != null) {
        const anchor = validDay(args.rotationAnchor);
        const rawPattern = typeof args.rotationPattern === "string" ? args.rotationPattern.trim() : "";
        if (rawPattern.length > 1024) return { ok: false, error: "Rotation pattern is too long (maximum 1,024 characters)." };
        const pattern = rawPattern.replace(/[\r\n]+/g, " ").trim();
        if (!anchor || !pattern) return { ok: false, error: "Rotation mode requires rotationAnchor (YYYY-MM-DD) and rotationPattern (e.g. 'train x4, rest x3')." };
        rotation = { anchor, pattern };
      }
      // A day is 0 (Sunday) to 6, or the weekday's English name or its first three letters; the names come from the
      // calendar itself, so no word list is kept here.
      const weekday = i => new Date(Date.UTC(2023, 0, 1 + i)).toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" }).toLowerCase();
      const dayOf = v => {
        if (typeof v === "number" || /^\d$/.test(String(v).trim())) { const n = Number(v); return Number.isInteger(n) && n >= 0 && n <= 6 ? n : null; }
        const said = String(v ?? "").trim().toLowerCase();
        if (said.length < 3) return null;
        const i = [0, 1, 2, 3, 4, 5, 6].find(d => weekday(d).startsWith(said) && (said.length === 3 || said === weekday(d)));
        return i === undefined ? null : i;
      };
      const rawDays = Array.isArray(args.days) ? args.days : null;
      const days = rawDays ? [...new Set(rawDays.map(dayOf).filter(d => d !== null))].sort() : null;
      if (rawDays && rawDays.some(v => dayOf(v) === null)) return { ok: false, error: "Reminder days must be 0 (Sunday) to 6 or weekday names." };
      const presetName = args.presetName ? cleanStr(args.presetName, 60) : undefined;
      if (["save_preset", "apply_preset", "delete_preset"].includes(action) && !presetName) {
        return { ok: false, error: `${action} requires presetName (1 to 60 chars).` };
      }
      const snoozeMinutes = args.snoozeMinutes != null ? Math.round(Number(args.snoozeMinutes)) : undefined;
      const maxSnoozes = args.maxSnoozes != null ? Math.round(Number(args.maxSnoozes)) : undefined;
      if (snoozeMinutes !== undefined && (!Number.isFinite(snoozeMinutes) || snoozeMinutes < 5 || snoozeMinutes > 180)) {
        return { ok: false, error: "snoozeMinutes must be between 5 and 180." };
      }
      if (maxSnoozes !== undefined && (!Number.isFinite(maxSnoozes) || maxSnoozes < 0 || maxSnoozes > 10)) {
        return { ok: false, error: "maxSnoozes must be between 0 and 10." };
      }
      if (action === "set_snooze_config" && snoozeMinutes === undefined && maxSnoozes === undefined) {
        return { ok: false, error: "set_snooze_config requires snoozeMinutes and/or maxSnoozes." };
      }
      return {
        ok: true,
        tool: "reminders",
        call: {
          tool: "reminders",
          action,
          start,
          end,
          days,
          ...(quietFrom !== undefined ? { quietFrom, quietUntil } : {}),
          ...(pauseThrough !== undefined ? { pauseThrough } : {}),
          ...(toneRaw !== undefined ? { tone: toneRaw } : {}),
          ...(modeRaw !== undefined ? { mode: modeRaw } : {}),
          ...(rotation ? { rotation } : {}),
          ...(presetName ? { presetName } : {}),
          ...(snoozeMinutes !== undefined ? { snoozeMinutes } : {}),
          ...(maxSnoozes !== undefined ? { maxSnoozes } : {}),
        },
      };
    }

    if (shortName === "gym") {
      const action = String(args.action || "").trim().toLowerCase();
      if (!GYM_ACTIONS.includes(action)) return { ok: false, error: "Unsupported gym action." };
      const equipment = Array.isArray(args.equipment) ? args.equipment.slice(0, 20).map(e => cleanStr(e, 40)).filter(Boolean) : undefined;
      if (action === "equipment_limit") {
        const exercise = cleanStr(args.exercise, 60), limit = Number(args.limit);
        const unit = args.unit == null ? undefined : String(args.unit).toLowerCase();
        if (!exercise) return { ok: false, error: "equipment_limit needs the exercise or machine." };
        if (!Number.isFinite(limit) || limit <= 0 || limit > 2000) return { ok: false, error: "equipment_limit needs a limit above 0 and up to 2000." };
        if (unit !== undefined && !["lb", "kg"].includes(unit)) return { ok: false, error: "equipment_limit unit must be lb or kg." };
        const scope = args.scope == null ? undefined : String(args.scope).toLowerCase();
        if (scope !== undefined && !["workout", "gym"].includes(scope)) return { ok: false, error: "equipment_limit scope must be workout or gym." };
        return { ok: true, tool: "gym", call: { tool: "gym", action, exercise, limit, unit, scope, gymName: cleanStr(args.gymName, 60), home: args.home === true } };
      }
      if (action === "set_today_equipment") {
        const rawEquip = Array.isArray(args.equipment) ? [...new Set(args.equipment.map(x => cleanStr(x, 16).toLowerCase()).filter(Boolean))] : [];
        if (!rawEquip.length) return { ok: false, error: "set_today_equipment requires at least one equipment key (e.g. ['db','bw'])." };
        const bad = rawEquip.filter(k => !PROFILE_EQUIPMENT.includes(k));
        if (bad.length) return { ok: false, error: `Unknown equipment key(s): ${bad.slice(0, 5).join(", ")}.` };
        return { ok: true, tool: "gym", call: { tool: "gym", action, equipment: rawEquip } };
      }
      const gymName = cleanStr(args.gymName ?? args.name, 60);
      if (["switch", "create", "update", "delete"].includes(action) && !gymName) {
        return { ok: false, error: `${action} needs gymName.` };
      }
      if (action === "remove_equipment_limit") {
        const exercise = cleanStr(args.exercise, 60);
        if (!exercise) return { ok: false, error: "remove_equipment_limit needs exercise." };
        return { ok: true, tool: "gym", call: { tool: "gym", action, gymName, exercise } };
      }
      const newName = args.newName ? cleanStr(args.newName, 60) : undefined;
      if ((action === "create" || action === "update") && Array.isArray(args.equipment)) {
        const rawEquip = [...new Set(args.equipment.map(x => cleanStr(x, 16).toLowerCase()).filter(Boolean))];
        const bad = rawEquip.filter(k => !PROFILE_EQUIPMENT.includes(k));
        if (bad.length) return { ok: false, error: `Unknown equipment key(s): ${bad.slice(0, 5).join(", ")}.` };
      }
      let maxLoads;
      if (args.maxLoads && typeof args.maxLoads === "object" && !Array.isArray(args.maxLoads)) {
        maxLoads = {};
        for (const [k, v] of Object.entries(args.maxLoads)) {
          const cleanK = cleanStr(k, 40);
          const n = Number(v);
          if (!cleanK || !Number.isFinite(n) || n <= 0 || n > 2000) return { ok: false, error: `Invalid maxLoad for ${cleanK || k}.` };
          maxLoads[cleanK] = Math.round(n * 10) / 10;
        }
      }
      return { ok: true, tool: "gym", call: { tool: "gym", action, gymName, ...(newName ? { newName } : {}), equipment, ...(maxLoads ? { maxLoads } : {}) } };
    }

    if (shortName === "food_edit") {
      if (!["update", "delete"].includes(args.op)) return { ok: false, error: "food_edit op is update or delete." };
      const food = cleanStr(args.food, 120), date = cleanStr(args.date, 20);
      if (!food || !date) return { ok: false, error: "food_edit needs the food's name and its date." };
      const LIMITS = { cal: 5000, protein: 500, carbs: 1000, fat: 500, fiber: 200, sugar: 500, sodium: 20000, potassium: 20000, satFat: 300, cholesterol: 10000,
        calcium: 20000, iron: 500, magnesium: 10000, zinc: 500, vitaminC: 10000, vitaminD: 2500 }, set = {};
      if (args.op === "update") {
        const raw = args.set && typeof args.set === "object" ? args.set : {};
        for (const [k, v] of Object.entries(raw)) {
          if (k === "name") { const n = cleanStr(v, 120); if (!n) return { ok: false, error: "food_edit: name can't be empty." }; set.name = n; continue; }
          if(k==="customNutrients"){
            if(!Array.isArray(v)||v.length>48)return {ok:false,error:"food_edit: expected up to 48 custom nutrient amounts."};
            for(const row of v){
              const n=nutritionCore()?.customNutrientOf(row?.key), amount=row?.amount;
              if(!n||typeof amount!=="number"||!Number.isFinite(amount)||amount<0||amount>n.max||Object.hasOwn(set,n.key))return {ok:false,error:"food_edit: invalid custom nutrient key or amount."};
              set[n.key]=nutritionCore().roundNutrient(n.key,amount);
            }
            continue;
          }
          if (!Object.hasOwn(LIMITS,k)) return { ok: false, error: `food_edit: unknown field ${k}.` };
          const n = Number(v); if (!Number.isFinite(n) || n < 0 || n > LIMITS[k]) return { ok: false, error: `food_edit: ${k} must be 0–${LIMITS[k]}.` };
          set[k] = Math.round(n * 10) / 10;
        }
        if (!Object.keys(set).length) return { ok: false, error: "food_edit update needs at least one field in set." };
      }
      const which = args.which == null ? undefined : Math.round(Number(args.which));
      if (which !== undefined && !(which >= 1 && which <= 50)) return { ok: false, error: "food_edit: which is 1 or more." };
      return { ok: true, tool: "food_edit", call: { tool: "food_edit", op: args.op, date, food, ...(which ? { which } : {}), ...(args.op === "update" ? { set } : {}) } };
    }
    if (shortName === "settings") {
      const changes = Array.isArray(args.changes) ? args.changes : [];
      if (!changes.length || changes.length > 12) return { ok: false, error: "settings needs 1–12 changes." };
      const out = [];
      for (const c of changes) {
        const r = checkSetting(String(c?.key || ""), c?.value);
        if (!r.ok) return { ok: false, error: r.error };
        if (out.some(x => x.key === c.key)) return { ok: false, error: `${c.key} is listed twice.` };
        out.push({ key: c.key, value: r.value });
      }
      return { ok: true, tool: "settings", call: { tool: "settings", changes: out, summary: cleanStr(args.summary, 200) } };
    }
    if (shortName === "history_edit") {
      const ops = Array.isArray(args.operations) ? args.operations : [];
      if (!ops.length || ops.length > 20) return { ok: false, error: "history_edit needs 1–20 operations." };
      if (ops.some(o => !HISTORY_OPS.includes(o?.op))) return { ok: false, error: `history_edit ops: ${HISTORY_OPS.join(", ")}.` };
      const logOnly = ops.every(o => o.op === "log_workout");
      if (!logOnly && ops.some(o => o.op === "log_workout")) return { ok: false, error: "log_workout goes in its own call." };
      if (!logOnly && !(args.workout && typeof args.workout.date === "string" && args.workout.date.trim())) return { ok: false, error: "history_edit needs workout.date to find the logged workout. Ask which day if unclear." };
      return { ok: true, tool: "history_edit", call: { tool: "history_edit", workout: logOnly ? null : { date: cleanStr(args.workout.date, 20), name: cleanStr(args.workout.name, 80) }, operations: JSON.parse(JSON.stringify(ops)), summary: cleanStr(args.summary, 200) } };
    }
    if (shortName === "plan_create") {
      const name = cleanStr(args.name, 60), weeks = Math.round(Number(args.weeks));
      if (!name) return { ok: false, error: "plan_create needs a name." };
      if (!(weeks >= 1 && weeks <= 52)) return { ok: false, error: "plan_create: weeks must be 1–52." };
      if (!Array.isArray(args.days) || !args.days.length || args.days.length > 7) return { ok: false, error: "plan_create needs 1–7 days." };
      if (!["now", "next_monday", "later"].includes(args.start)) return { ok: false, error: "plan_create: start is now, next_monday or later. Ask the user if unclear." };
      const phases = Array.isArray(args.phases) ? args.phases : [];
      if (phases.length && phases.reduce((n, p) => n + Math.round(Number(p?.weeks) || 0), 0) !== weeks) return { ok: false, error: "plan_create: phase weeks must add up to the plan's weeks." };
      return { ok: true, tool: "plan_create", call: { tool: "plan_create", name, weeks, phases: JSON.parse(JSON.stringify(phases)), days: JSON.parse(JSON.stringify(args.days)), start: args.start, forPerson: cleanStr(args.forPerson, 60) } };
    }
    if (shortName === "autonomy") {
      const action = String(args.action || "").trim().toLowerCase();
      if (!["get", "set"].includes(action)) return { ok: false, error: "Unsupported autonomy action." };
      const level = args.level != null ? String(args.level).trim().toLowerCase() : null;
      if (action === "set" && !AUTONOMY_LEVELS.includes(level)) return { ok: false, error: "Invalid autonomy level." };
      return { ok: true, tool: "autonomy", call: { tool: "autonomy", action, level } };
    }

    if (shortName === "command") {
      return { ok: false, error: "Generic command text is disabled; select a structured BeyondRep capability." };
    }

    if (shortName === "batch") {
      const rawCalls = Array.isArray(args.calls) ? args.calls : null;
      if (!rawCalls || !rawCalls.length || rawCalls.length > 8) return { ok: false, error: "Batch requires 1..8 calls. Split longer lists into several batches." };
      const validated = [];
      for (const item of rawCalls) {
        if (!item || typeof item !== "object" || String(item.tool || "").replace(/^beyondrep_/, "") === "batch") {
          return { ok: false, error: "Invalid nested or malformed batch call." };
        }
        const sub = validateToolCall(item.tool, item);
        if (!sub.ok) return { ok: false, error: `Batch item invalid (${item.tool}): ${sub.error}` };
        // Neighbouring edits of the same scope are one change with one yes, not several reviews.
        const last = validated.at(-1), c = sub.call;
        if (last?.tool === "workout_edit" && c.tool === "workout_edit" && last.scope === c.scope && last.programId === c.programId && last.programName === c.programName && last.operations.length + c.operations.length <= 24) last.operations = [...last.operations, ...c.operations];
        else validated.push(c);
      }
      return { ok: true, tool: "batch", call: { tool: "batch", calls: validated, ...(args.atomic === true ? { atomic: true } : {}), ...(args.stopOnError === false ? { stopOnError: false } : {}) } };
    }

    if (shortName === "body") {
      const action = String(args.action || "status").trim();
      if (!["log", "edit", "delete", "status", "recovery_status", "recovery_checkin", "reminder_status", "reminder_set", "reminder_skip"].includes(action)) return { ok: false, error: "Unsupported body action." };
      if (action === "status" || action === "recovery_status" || action === "reminder_status" || action === "reminder_skip") return { ok: true, tool: "body", call: { tool: "body", action } };
      if (action === "reminder_set") {
        const hhmm = v => typeof v === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(v.trim()) ? v.trim() : null;
        const out = { tool: "body", action };
        if (args.enabled !== undefined) out.enabled = Boolean(args.enabled);
        if (args.cadenceDays != null) {
          const cd = Math.round(Number(args.cadenceDays));
          if (![7, 14, 30].includes(cd)) return { ok: false, error: "cadenceDays must be 7, 14 or 30 (the intervals the measurement check-in supports)." };
          out.cadenceDays = cd;
        }
        if (args.weekday != null) {
          const wd = Math.round(Number(args.weekday));
          if (!Number.isFinite(wd) || wd < 0 || wd > 6) return { ok: false, error: "weekday must be 0 (Sun) to 6 (Sat)." };
          out.weekday = wd;
        }
        if (args.windowStart != null) {
          const ws = hhmm(args.windowStart);
          if (!ws) return { ok: false, error: "windowStart must be HH:MM." };
          out.windowStart = ws;
        }
        if (args.windowEnd != null) {
          const we = hhmm(args.windowEnd);
          if (!we) return { ok: false, error: "windowEnd must be HH:MM." };
          out.windowEnd = we;
        }
        return { ok: true, tool: "body", call: out };
      }
      if (action === "recovery_checkin") {
        const out = { tool: "body", action };
        let provided = 0;
        for (const k of ["fatigue", "soreness", "stress"]) {
          if (args[k] == null || args[k] === "") continue;
          const n = Number(args[k]);
          if (!Number.isInteger(n) || n < 1 || n > 5) return { ok: false, error: `${k} must be a whole number from 1 to 5.` };
          out[k] = n; provided++;
        }
        if (args.sleepHours != null && args.sleepHours !== "") {
          const sh = Number(args.sleepHours);
          if (!Number.isFinite(sh) || sh < 0 || sh > 16) return { ok: false, error: "sleepHours must be between 0 and 16." };
          out.sleepHours = Math.round(sh * 2) / 2; provided++;
        }
        if (args.pain !== undefined) {
          if (typeof args.pain !== "boolean") return { ok: false, error: "pain must be true or false." };
          out.pain = args.pain; provided++;
        }
        if (!provided) return { ok: false, error: "recovery_checkin requires at least one of fatigue, soreness, stress, sleepHours, or pain." };
        return { ok: true, tool: "body", call: out };
      }
      const raw = String(args.metric || "weight").trim(), metric = raw === "bodyfat" ? "bodyFatPct" : raw;
      if (!BODY_METRICS.includes(metric)) return { ok: false, error: `Body metric is one of ${BODY_METRICS.join(", ")}.` };
      const date = args.date == null ? "today" : cleanStr(args.date, 20);
      if (action === "delete") return { ok: true, tool: "body", call: { tool: "body", action, metric, date } };
      const value = Number(args.value);
      // The range is checked in the unit given: a 110 cm waist is 43 in, not out of range. A unit that doesn't fit the
      // measurement is refused; with no unit the app uses the person's own body units.
      const units = metric === "weight" ? ["lb", "kg"] : metric === "bodyFatPct" ? ["%"] : ["in", "cm"];
      const unit = args.unit == null || args.unit === "" ? (units.length === 1 ? units[0] : undefined) : String(args.unit).trim().toLowerCase();
      if (unit !== undefined && !units.includes(unit)) return { ok: false, error: `Body ${metric} is measured in ${units.join(" or ")}, not ${unit}.` };
      const base = metric === "weight" ? [40, 1000] : metric === "bodyFatPct" ? [2, 70] : [3, 100];
      const factor = unit === "kg" ? 0.45359237 : unit === "cm" ? 2.54 : 1;
      const range = (unit ? [factor] : [1, units[1] === "kg" ? 0.45359237 : units[1] === "cm" ? 2.54 : 1]).map(f => [Math.round(base[0] * f * 10) / 10, Math.round(base[1] * f * 10) / 10]);
      if (!Number.isFinite(value) || !range.some(([lo, hi]) => value >= lo && value <= hi)) {
        return { ok: false, error: `Body ${metric} must be between ${range.map(([lo, hi], i) => `${lo} and ${hi} ${unit || units[i]}`).join(", or ")}.` };
      }
      const methodRaw = args.method == null ? undefined : String(args.method).trim().toLowerCase();
      if (methodRaw !== undefined && !["scale", "bia", "caliper", "clinical", "tape", "estimate", "unspecified"].includes(methodRaw)) {
        return { ok: false, error: "Body method must be scale, bia, caliper, clinical, tape, estimate, or unspecified." };
      }
      return { ok: true, tool: "body", call: { tool: "body", action, metric, value: Math.round(value * 10) / 10, ...(unit ? { unit } : {}), ...(methodRaw ? { method: methodRaw } : {}), date } };
    }

    if (shortName === "plan_edit") {
      // Structure only; the plan engine validates exercises, days and scope against the saved plan. Unknown fields are
      // reported back to the AI instead of being silently dropped.
      const scope = typeof args.scope === "string" ? args.scope.trim() : "";
      if (!["week", "phase", "program"].includes(scope)) return {ok:false, error:"plan_edit needs scope: week (this week only), phase or program (every week from now on). Ask the user if unclear."};
      const DAY_KEYS = new Set(["day", "mode", "rest", "name", "items", "section"]), ITEM_KEYS = new Set(["exercise", "name", "kind", "sets", "reps", "minutes", "count", "load", "weight", "unit", "rest", "note", "newExercise", "group", "tempo", "setList", "to", "rounds", "workSeconds", "recoverySeconds"]);
      const days = Array.isArray(args.days) ? args.days : [];
      if (days.length > 14 || new Set(days.map(d => String(d?.day || "").trim().toLowerCase())).size > 7) return {ok:false, error:"plan_edit: at most seven days."};
      const cleanDays = [];
      for (const d of days) {
        if (!d || typeof d !== "object" || typeof d.day !== "string" || !d.day.trim()) return {ok:false, error:"plan_edit: every day needs a day (weekday, today, tomorrow or a plan day name)."};
        const extra = Object.keys(d).filter(k => !DAY_KEYS.has(k));
        if (extra.length) return {ok:false, error:`plan_edit: unknown day fields ${extra.join(", ")}.`};
        // "Append" written any other way than lowercase used to fall through to replace, which wipes the day's planned
        // exercises; a mode that isn't append or replace is refused instead.
        const mode = d.mode == null || d.mode === "" ? "" : String(d.mode).trim().toLowerCase();
        if (mode && !["append", "replace", "update"].includes(mode)) return {ok:false, error:`plan_edit: mode is update, append or replace, not ${cleanStr(d.mode, 20)}.`};
        const section = d.section == null || d.section === "" ? "" : String(d.section).trim().toLowerCase();
        if (section && !["warmup", "main", "accessory", "cardio", "cooldown"].includes(section)) return {ok:false, error:"plan_edit: section is warmup, main, accessory, cardio or cooldown."};
        if (section && !Array.isArray(d.items)) return {ok:false, error:`plan_edit: give items for the ${section} section (an empty list removes it).`};
        const items = Array.isArray(d.items) ? d.items : [];
        if (items.length > 16) return {ok:false, error:"plan_edit: at most 16 items per day."};
        for (const it of items) {
          const bad = it && typeof it === "object" ? Object.keys(it).filter(k => !ITEM_KEYS.has(k)) : ["(not an object)"];
          if (bad.length) return {ok:false, error:`plan_edit: unknown item fields ${bad.join(", ")}.`};
        }
        cleanDays.push({day:cleanStr(d.day, 40), ...(mode === "append" || mode === "update" ? {mode} : {}), ...(section ? {section} : {}), ...(d.rest === true ? {rest:true} : {}),
          ...(typeof d.name === "string" && d.name.trim() ? {name:cleanStr(d.name, 40)} : {}),
          items:items.map(it => Object.fromEntries(Object.entries(it).map(([k, v]) => [k, typeof v === "string" ? cleanStr(v, k === "note" ? 200 : 80) : v])))});
      }
      const programName = typeof args.programName === "string" && args.programName.trim() ? cleanStr(args.programName, 80) : undefined;
      if (!cleanDays.length && !programName) return {ok:false, error:"plan_edit: list the days to change."};
      const week = args.week == null || String(args.week).trim() === "" ? undefined : String(args.week).trim();
      if (week !== undefined && !/^(?:this|next|\d{1,2})$/.test(week)) return {ok:false, error:"plan_edit: week is this, next or a week number."};
      return {ok:true, tool:"plan_edit", call:{tool:"plan_edit", scope, days:cleanDays, ...(week ? {week} : {}), ...(programName ? {programName} : {}),
        ...(typeof args.summary === "string" && args.summary.trim() ? {summary:cleanStr(args.summary, 200)} : {})}};
    }

    if (shortName === "program_build") {
      // Only what was actually said is passed on: an unsaid detail comes from the profile or the Builder, never a
      // default injected here.
      const num = v => v == null || v === "" ? null : Number(v);
      const goal = cleanStr(args.goal || "", 40);
      const weeksRaw = num(args.weeks), daysRaw = num(args.daysPerWeek ?? args.days), minutesRaw = num(args.sessionMinutes ?? args.minutes);
      // A length, a day count or a list the Builder can't take is refused with the reason, never clamped or cut: an
      // excluded exercise past the 16th would otherwise come back in the new program.
      const outside = [["weeks", weeksRaw, 1, 52], ["daysPerWeek", daysRaw, 1, 7], ["sessionMinutes", minutesRaw, 10, 120]].filter(([, v, lo, hi]) => v != null && !(Number.isFinite(v) && v >= lo && v <= hi));
      if (outside.length) return { ok: false, error: `${outside.map(([k, , lo, hi]) => `${k} must be ${lo} to ${hi}`).join("; ")}. Nothing was built.` };
      const longList = ["equipment", "limitations", "excludeExercises", "includeExercises"].find(k => Array.isArray(args[k]) && args[k].length > 16);
      if (longList) return { ok: false, error: `${longList} takes at most 16 entries; this call has ${args[longList].length}. Nothing was built.` };
      const weeks = Number.isFinite(weeksRaw) && weeksRaw > 0 ? Math.max(1, Math.min(52, Math.round(weeksRaw))) : null;
      const daysPerWeek = Number.isFinite(daysRaw) && daysRaw > 0 ? Math.max(1, Math.min(7, Math.round(daysRaw))) : null;
      const sessionMinutes = Number.isFinite(minutesRaw) && minutesRaw > 0 ? Math.max(10, Math.min(120, Math.round(minutesRaw / 5) * 5)) : null;
      const split = cleanStr(args.split || "auto", 24) || "auto";
      const experience = cleanStr(args.experience || "", 24);
      const name = args.name ? cleanStr(args.name, 80) : undefined;
      const forPerson = args.forPerson ? cleanStr(args.forPerson, 40) : undefined;
      const forOther = args.forOther === true || Boolean(forPerson);
      const notes = args.notes || args.outcome ? cleanStr(args.notes || args.outcome, 400) : undefined;
      const cleanList = (arr, max = 16) => Array.isArray(arr) ? arr.map(x => cleanStr(x, 60)).filter(Boolean).slice(0, max) : null;
      const deloadFrequency = args.deloadFrequency != null ? Math.max(2, Math.min(8, Math.round(Number(args.deloadFrequency) || 4))) : null;
      const lists = {equipment:cleanList(args.equipment), limitations:cleanList(args.limitations), excludeExercises:cleanList(args.excludeExercises), includeExercises:cleanList(args.includeExercises)};
      return {
        ok: true,
        tool: "program_build",
        call: {
          tool: "program_build",
          ...(name ? { name } : {}),
          ...(goal ? { goal } : {}),
          ...(weeks ? { weeks } : {}),
          ...(daysPerWeek ? { daysPerWeek } : {}),
          ...(sessionMinutes ? { sessionMinutes } : {}),
          split,
          ...(experience ? { experience } : {}),
          ...Object.fromEntries(Object.entries(lists).filter(([, v]) => v)),
          ...(deloadFrequency ? { deloadFrequency } : {}),
          includeCardio: args.includeCardio !== false,
          includeWarmupCooldown: args.includeWarmupCooldown !== false,
          ...(forOther ? { forOther: true } : {}),
          ...(forPerson ? { forPerson } : {}),
          ...(notes ? { notes } : {}),
        },
      };
    }

    if (shortName === "workout_edit") {
      const scope = String(args.scope || "").trim();
      if (!["today", "tomorrow", "week", "next_week", "phase", "program"].includes(scope)) return { ok: false, error: "Unsupported workout_edit scope." };
      // Every operation is applied or the whole call is refused: cutting the list at 25 or skipping an entry that isn't
      // an operation would put part of the edit up for review as though it were all of it.
      const rawOps = Array.isArray(args.operations) ? args.operations : [];
      if (rawOps.length > 25) return { ok: false, error: `workout_edit takes at most 25 operations; this call has ${rawOps.length}. Split it into smaller edits.` };
      const badOp = rawOps.findIndex(o => !o || typeof o !== "object" || Array.isArray(o));
      if (badOp >= 0) return { ok: false, error: `workout_edit operation ${badOp + 1} isn't an operation object. Nothing changed.` };
      const ops = rawOps;
      if (!ops.length) return { ok: false, error: "workout_edit requires at least one structured operation." };
      // Structure lives in plan_edit. Accepting it here used to save the note and drop the drop set.
      const shaped = ops.find(o => o.op !== "new_plan" && ["setList", "tempo", "group"].some(k => o[k] != null && o[k] !== "" && !(Array.isArray(o[k]) && !o[k].length)));
      if (shaped) return { ok: false, error: "workout_edit can't set setList, tempo or group. Use beyondrep_plan_edit with that day, mode update and only this exercise." };
      const fresh = ops.find(o => o.op === "new_plan");
      if (fresh) {
        return validateToolCall("beyondrep_program_build", {
          ...(fresh.name ? {name: fresh.name} : {}),
          goal: fresh.goal, weeks: fresh.weeks, daysPerWeek: fresh.days, sessionMinutes: fresh.minutes,
          split: fresh.split || "auto", notes: fresh.outcome || "",
          ...(fresh.forOther === true ? {forOther: true} : {}),
          ...(fresh.forPerson ? {forPerson: fresh.forPerson} : {}),
        });
      }
      const programName = args.programName ? cleanStr(args.programName, 80) : undefined;
      const programId = args.programId ? cleanStr(args.programId, 60) : undefined;
      return { ok: true, tool: "workout_edit", call: { tool: "workout_edit", scope, ...(programName ? { programName } : {}), ...(programId ? { programId } : {}), operations: ops } };
    }

    if (shortName === "schedule") {
      const action = String(args.action || "").trim();
      if (!["move_day", "skip_day", "swap_days", "add_day", "rename_day", "training_days", "rest_days", "shift_days", "deload", "missed", "travel", "end_travel", "easier_today", "pause_program", "resume_program"].includes(action)) {
        return { ok: false, error: "Unsupported schedule action." };
      }
      if (action === "end_travel") {
        return { ok: true, tool: "schedule", call: { tool: "schedule", action } };
      }
      if (action === "pause_program") {
        const notes = args.notes ? cleanStr(args.notes, 160) : "";
        return { ok: true, tool: "schedule", call: { tool: "schedule", action, ...(notes ? { notes } : {}) } };
      }
      if (action === "resume_program") {
        const rawWk = args.week == null || args.week === "" ? null : Number(args.week);
        if (rawWk !== null && (!Number.isInteger(rawWk) || rawWk < 1 || rawWk > 52)) {
          return { ok: false, error: "resume_program week must be a whole number from 1 to 52." };
        }
        return { ok: true, tool: "schedule", call: { tool: "schedule", action, ...(rawWk !== null ? { week: rawWk } : {}) } };
      }
      const fromDay = args.fromDay ? cleanStr(args.fromDay, 40) : undefined;
      const toDay = args.toDay ? cleanStr(args.toDay, 40) : undefined;
      const name = args.name ? cleanStr(args.name, 60) : undefined;
      const days = Array.isArray(args.days) ? args.days.slice(0, 7).map(d => cleanStr(d, 20)).filter(Boolean) : undefined;
      const choice = args.choice && ["today", "skip"].includes(String(args.choice)) ? String(args.choice) : undefined;
      if (args.exercise != null && (action !== "missed" || typeof args.exercise !== "string" || !cleanStr(args.exercise,120) || args.exercise.length > 120))
        return {ok:false, error:"For one missed exercise use missed with its exact planned exercise name or ID."};
      if (action === "missed") {
        if (args.exerciseName != null || args.exerciseId != null || args.items != null || args.workoutType != null ||
            (args.scope != null && args.scope !== "week") || args.week != null || args.days != null ||
            args.exercises != null || args.name != null || (args.choice != null && !choice) ||
            (choice === "skip" && (args.exercise || args.fromDay || args.toDay)) ||
            (choice === "today" && toDay && toDay.toLowerCase() !== "today"))
          return {ok:false,error:"A makeup is one occurrence. Specify its original day, one optional exercise and one open date."};
        for (const key of ["fromDay","toDay"]) if (args[key] != null && (typeof args[key] !== "string" || !cleanStr(args[key],40) || args[key].length > 40))
          return {ok:false,error:"Use one weekday or calendar date."};
      }
      const changesSchedule = action === "move_day" || action === "swap_days";
      const scope = args.scope == null ? undefined : String(args.scope).trim();
      // A day's name is the same in every week, so a scope on rename_day is accepted and has no effect.
      if (scope !== undefined && (!(changesSchedule || action === "missed" || action === "skip_day" || action === "add_day" || action === "rename_day") || !["week", "phase", "program"].includes(scope))) return {ok:false, error:"Unsupported schedule scope."};
      // Taking a whole workout off the schedule needs to know which one; it never defaults to today.
      if (action === "skip_day" && !fromDay) return {ok:false, error:"skip_day requires fromDay (the workout day to take off the schedule)."};
      if (changesSchedule && (!fromDay || !toDay)) return {ok:false, error:"Both schedule days are required."};
      const shapedDay = action === "add_day" && Array.isArray(args.exercises) && args.exercises.some(x => x && ["setList", "tempo", "group"].some(k => x[k] != null && x[k] !== "" && !(Array.isArray(x[k]) && !x[k].length)));
      if (shapedDay) return { ok: false, error: "add_day can't build supersets, circuits, setList or tempo. Use beyondrep_plan_edit with that weekday, mode append and these items." };
      if (action === "training_days" && (!days || !days.length)) return { ok: false, error: "training_days requires at least one weekday." };
      if (action === "rename_day" && (!fromDay || !name)) return { ok: false, error: "rename_day requires fromDay and name." };
      const weekdays = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
      // Training days resolve the same way as rest days ("Mon", "Wednesdays"): an unknown or repeated day is refused, never
      // dropped, because a dropped day would put a different week up for review than the one asked for.
      if (action === "rest_days" || action === "training_days") {
        const named = (days || []).map(d => weekdays.find(w => w.startsWith(String(d).toLowerCase().replace(/s$/, "").slice(0, 3))));
        const unknown = (days || []).filter((d, i) => !named[i]);
        if (unknown.length) return { ok: false, error: `${action} has days that aren't weekdays: ${unknown.join(", ")}. Nothing changed.` };
        if (action === "rest_days" && (!named.length || new Set(named).size !== named.length || named.length > 6)) return { ok: false, error: "rest_days requires one to six different weekdays." };
        if (action === "training_days" && new Set(named).size !== named.length) return { ok: false, error: "training_days lists the same weekday twice." };
        return { ok: true, tool: "schedule", call: { tool: "schedule", action, days:named } };
      }
      if (action === "travel") {
        const when = String(args.travelWhen || "");
        if (!["today", "tomorrow", "this-week", "next-week", "this-weekend", "next-weekend", "days"].includes(when)) return { ok: false, error: "travel requires travelWhen." };
        const daysN = Number(args.travelDays);
        if (when === "days" && (!Number.isInteger(daysN) || daysN < 1 || daysN > 28)) return { ok: false, error: "travel with travelWhen days requires travelDays from 1 to 28." };
        return { ok: true, tool: "schedule", call: { tool: "schedule", action, travelWhen: when, ...(when === "days" ? { travelDays: daysN } : {}) } };
      }
      if (action === "easier_today") {
        const feeling = [...new Set((Array.isArray(args.feeling) ? args.feeling : []).map(f => String(f)))];
        if (feeling.some(f => !["poor_sleep", "low_energy", "sore"].includes(f))) return { ok: false, error: "easier_today feeling must be poor_sleep, low_energy or sore." };
        return { ok: true, tool: "schedule", call: { tool: "schedule", action, feeling } };
      }
      if (action === "shift_days") {
        const count = Number(args.count);
        if (!Number.isInteger(count) || !count || Math.abs(count) > 2) return { ok: false, error: "shift_days requires count 1, 2, -1 or -2." };
        return { ok: true, tool: "schedule", call: { tool: "schedule", action, count } };
      }
      if (action === "deload") {
        const every = args.every == null ? null : Number(args.every);
        const week = args.week == null ? null : String(args.week).trim().toLowerCase();
        if (every != null) {
          if (week != null || !Number.isInteger(every) || every < 2 || every > 52) return { ok: false, error: "deload every must be a whole number from 2 to 52, without week." };
          return { ok: true, tool: "schedule", call: { tool: "schedule", action, every } };
        }
        if (!week || !(week === "this" || week === "next" || /^(?:[1-9]|[1-4]\d|5[0-2])$/.test(week))) return { ok: false, error: "deload requires week (this, next or 1 to 52) or every." };
        return { ok: true, tool: "schedule", call: { tool: "schedule", action, week } };
      }
      const programName = args.programName ? cleanStr(args.programName, 80) : undefined;
      const programId = args.programId ? cleanStr(args.programId, 60) : undefined;
      // The new day's type and contents are taken whole or refused: dropping "Cardio" (capitalized) lost the cardio
      // marking, and cutting the list at 20 or skipping a non-exercise entry reviewed only part of the day.
      const typeRaw = args.workoutType == null || args.workoutType === "" ? "" : String(args.workoutType).trim().toLowerCase();
      if (typeRaw && !["lifting", "cardio", "recovery", "mobility", "rest"].includes(typeRaw)) return { ok: false, error: `workoutType is lifting, cardio, recovery, mobility or rest, not ${cleanStr(args.workoutType, 24)}.` };
      const workoutType = typeRaw || undefined;
      if (Array.isArray(args.exercises) && args.exercises.length > 20) return { ok: false, error: `A new day takes at most 20 exercises; this call has ${args.exercises.length}.` };
      const badEx = Array.isArray(args.exercises) ? args.exercises.findIndex(e => !e || typeof e !== "object" || Array.isArray(e)) : -1;
      if (badEx >= 0) return { ok: false, error: `exercises entry ${badEx + 1} isn't an exercise object. Nothing changed.` };
      const exercises = Array.isArray(args.exercises) ? args.exercises : undefined;
      const notes = args.notes ? cleanStr(args.notes, 240) : undefined;
      return { ok: true, tool: "schedule", call: { tool: "schedule", action, fromDay, toDay, name, days, choice, scope, ...(args.exercise ? {exercise:cleanStr(args.exercise,120)} : {}), ...(programName ? { programName } : {}), ...(programId ? { programId } : {}), ...(workoutType ? { workoutType } : {}), ...(exercises?.length ? { exercises } : {}), ...(notes ? { notes } : {}) } };
    }

    if (shortName === "set") {
      const action = String(args.action || "log").trim();
      if (!["log", "correct", "correct_history"].includes(action)) return { ok: false, error: "Unsupported set action." };
      const reps = args.reps != null ? Math.round(Number(args.reps)) : undefined;
      const weight = args.weight != null ? Number(args.weight) : undefined;
      const rir = args.rir != null ? Number(args.rir) : undefined;
      const rpe = args.rpe != null ? Number(args.rpe) : undefined;
      const minutes = args.minutes != null ? Number(args.minutes) : undefined;
      const distance = args.distance != null ? Number(args.distance) : undefined;
      const hr = args.hr != null ? Math.round(Number(args.hr)) : undefined;
      const distUnitRaw = args.distanceUnit == null || args.distanceUnit === "" ? "" : String(args.distanceUnit).trim().toLowerCase();
      const setIndex = args.setIndex != null ? Math.round(Number(args.setIndex)) : undefined;
      if (reps !== undefined && (!Number.isFinite(reps) || reps < 1 || reps > 500)) return { ok: false, error: "Reps must be between 1 and 500." };
      if (weight !== undefined && (!Number.isFinite(weight) || weight < 0 || weight > 2500)) return { ok: false, error: "Weight must be between 0 and 2500." };
      if (rir !== undefined && (!Number.isFinite(rir) || rir < 0 || rir > 10)) return { ok: false, error: "RIR must be between 0 and 10." };
      if (rpe !== undefined && (!Number.isFinite(rpe) || rpe < 1 || rpe > 10)) return { ok: false, error: "RPE must be between 1 and 10." };
      if (minutes !== undefined && (!Number.isFinite(minutes) || minutes < 0.25 || minutes > 600)) return { ok: false, error: "Cardio minutes must be between 0.25 and 600." };
      if (distance !== undefined && (!Number.isFinite(distance) || distance < 0.01 || distance > 200)) return { ok: false, error: "Cardio distance must be between 0.01 and 200." };
      if (distUnitRaw && !["mi", "km", "m", "yd"].includes(distUnitRaw)) return { ok: false, error: `Distance unit must be mi, km, m, or yd, not ${cleanStr(args.distanceUnit, 16)}.` };
      if (hr !== undefined && (!Number.isFinite(hr) || hr < 40 || hr > 220)) return { ok: false, error: "Heart rate must be between 40 and 220 BPM." };
      const distanceUnit = distUnitRaw || undefined;
      if (setIndex !== undefined && (!Number.isFinite(setIndex) || setIndex < 1 || setIndex > 50)) return { ok: false, error: "setIndex must be between 1 and 50." };
      // A set keeps its own unit unless one is said: defaulting to lb saved a kg lifter's 100 as 100 lb. "KG" is kg;
      // a unit that isn't lb or kg is refused.
      const unitRaw = args.unit == null || args.unit === "" ? "" : String(args.unit).trim().toLowerCase();
      if (unitRaw && !["lb", "kg"].includes(unitRaw)) return { ok: false, error: `Set weight is lb or kg, not ${cleanStr(args.unit, 16)}.` };
      const unit = unitRaw || undefined;
      const exercise = args.exercise ? cleanStr(args.exercise, 80) : undefined;
      const date = args.date ? cleanStr(args.date, 32) : undefined;
      if (action === "correct_history") {
        // An earlier finished workout: the day picks it, then exactly one kind of correction.
        const day = String(date || "").toLowerCase();
        if (!/^(?:today|yesterday|last|sunday|monday|tuesday|wednesday|thursday|friday|saturday|\d{4}-\d{2}-\d{2})$/.test(day)) return { ok: false, error: "correct_history needs date: today, yesterday, last, a weekday name or YYYY-MM-DD." };
        const renameTo = args.renameTo ? cleanStr(args.renameTo, 60) : undefined;
        const removeExercise = args.removeExercise === true, lastSet = args.lastSet === true;
        if (!renameTo && !exercise) return { ok: false, error: "correct_history needs the exercise, or renameTo for the workout's name." };
        if (!renameTo && !removeExercise && reps === undefined && weight === undefined) return { ok: false, error: "correct_history needs the corrected reps or weight." };
        if (!renameTo && !removeExercise && setIndex === undefined && !lastSet) return { ok: false, error: "correct_history needs setIndex or lastSet." };
        const histUnit = unit;
        return { ok: true, tool: "set", call: { tool: "set", action, date: day, ...(renameTo ? { renameTo } : { exercise, ...(removeExercise ? { removeExercise } : { setIndex, lastSet, reps, weight, unit: histUnit }) }) } };
      }
      return { ok: true, tool: "set", call: { tool: "set", action, exercise, date, setIndex, reps, weight, ...(unit ? { unit } : {}), rir, ...(rpe !== undefined ? { rpe } : {}), ...(minutes !== undefined ? { minutes } : {}), ...(distance !== undefined ? { distance } : {}), ...(distanceUnit ? { distanceUnit } : {}), ...(hr !== undefined ? { hr } : {}) } };
    }

    if (shortName === "nutrition") {
      const action = String(args.action || "").trim();
      if (!["log_saved", "log_entry", "edit", "remove", "move", "set_targets", "set_plan", "eat_reminders", "copy_day", "clear_day", "fast_status", "fast_start", "fast_stop", "meal_add", "meal_rename", "meal_move", "meal_remove", "list_favorites", "add_favorite", "remove_favorite", "log_favorite"].includes(action)) return { ok: false, error: "Unsupported nutrition action." };
      // The person's own meal list: names are checked against their meals by the app, which knows them.
      if (action.startsWith("meal_")) {
        const meal = args.meal ? cleanStr(args.meal, 30) : "", mealName = args.mealName ? cleanStr(args.mealName, 30) : "", after = args.after ? cleanStr(args.after, 30) : "";
        if (action !== "meal_add" && !meal) return { ok: false, error: `${action} needs meal: the name of the meal to change.` };
        if ((action === "meal_add" || action === "meal_rename") && !mealName) return { ok: false, error: `${action} needs mealName (up to 30 characters).` };
        if (action === "meal_move" && !["earlier", "later"].includes(args.direction)) return { ok: false, error: "meal_move needs direction: earlier or later." };
        return { ok: true, tool: "nutrition", call: { tool: "nutrition", action, ...(meal ? { meal } : {}), ...(mealName ? { mealName } : {}), ...(after ? { after } : {}), ...(action === "meal_move" ? { direction: args.direction } : {}) } };
      }
      if (action === "eat_reminders") {
        if (args.remindersOn != null && typeof args.remindersOn !== "boolean") return { ok: false, error: "eat_reminders remindersOn must be true or false." };
        const times = args.reminderTimes == null ? undefined : Array.isArray(args.reminderTimes) ? args.reminderTimes.map(t => String(t).trim()) : null;
        if (times === null || (times && (times.length > 8 || times.some(t => !/^([01]\d|2[0-3]):[0-5]\d$/.test(t))))) return { ok: false, error: "eat_reminders reminderTimes must be up to 8 times as HH:MM (24 h)." };
        if (args.remindersOn == null && !times) return { ok: false, error: "eat_reminders needs remindersOn or reminderTimes." };
        return { ok: true, tool: "nutrition", call: { tool: "nutrition", action, ...(typeof args.remindersOn === "boolean" ? { remindersOn: args.remindersOn } : {}), ...(times ? { reminderTimes: times } : {}) } };
      }
      if (action === "set_plan") {
        const types = ["fatloss", "maintain", "gain", "recomp", "contest", "performance"];
        if (args.planType != null && !types.includes(args.planType)) return { ok: false, error: `set_plan planType must be one of ${types.join(", ")}.` };
        if (args.pace != null && !["slow", "moderate", "faster"].includes(args.pace)) return { ok: false, error: "set_plan pace must be slow, moderate or faster." };
        if (args.carbCycling != null && typeof args.carbCycling !== "boolean") return { ok: false, error: "set_plan carbCycling must be true or false." };
        if (args.planType == null && args.carbCycling == null && args.pace == null) return { ok: false, error: "set_plan needs planType, pace or carbCycling." };
        return { ok: true, tool: "nutrition", call: { tool: "nutrition", action, ...(args.planType ? { planType: args.planType } : {}), ...(args.pace ? { pace: args.pace } : {}), ...(typeof args.carbCycling === "boolean" ? { carbCycling: args.carbCycling } : {}) } };
      }
      if (action === "fast_status" || action === "fast_stop" || action === "list_favorites") {
        return { ok: true, tool: "nutrition", call: { tool: "nutrition", action } };
      }
      if (action === "fast_start") {
        const protocol = args.protocol ? cleanStr(args.protocol, 12) : "";
        const protoHours = { "12:12": 12, "14:10": 14, "16:8": 16, "18:6": 18 }[protocol];
        const hours = args.hours != null && args.hours !== "" ? Number(args.hours) : protoHours;
        if (!Number.isFinite(hours) || hours < 1 || hours > 36) {
          return { ok: false, error: "fast_start requires hours between 1 and 36 (or protocol 12:12, 14:10, 16:8, 18:6)." };
        }
        return { ok: true, tool: "nutrition", call: { tool: "nutrition", action, hours: Math.round(hours * 4) / 4, ...(protocol ? { protocol } : {}) } };
      }
      const foodName = args.foodName ? cleanStr(args.foodName, 100) : undefined;
      // A meal, a food's numbers or a target outside its range is refused with the reason, never dropped: a dropped
      // number would put a different change up for review than the one asked for.
      // Any of the person's meals, built-in or their own; the app matches it to their list and says if it isn't there.
      const meal = args.meal == null || args.meal === "" ? undefined : cleanStr(args.meal, 30) || undefined;
      const outOfRange = [["calories", 0, 10000], ["protein", 0, 1000], ["carbs", 0, 1500], ["fat", 0, 1000], ["calGoal", 500, 10000], ["proteinGoal", 20, 600], ["carbsGoal", 0, 1200], ["fatGoal", 10, 400]]
        .filter(([k, min, max]) => args[k] != null && args[k] !== "" && !(Number.isFinite(Number(args[k])) && Number(args[k]) >= min && Number(args[k]) <= max));
      if (outOfRange.length) return { ok: false, error: `${outOfRange.map(([k, min, max]) => `${k} must be a number from ${min} to ${max}`).join("; ")}. Nothing changed.` };
      const quantity = args.quantity != null ? Number(args.quantity) : undefined;
      if (quantity !== undefined && (!Number.isFinite(quantity) || quantity < 0.1 || quantity > 10)) return { ok: false, error: "Quantity must be between 0.1 and 10." };
      const numOpt = (v, min, max) => v != null && Number.isFinite(Number(v)) && Number(v) >= min && Number(v) <= max ? Math.round(Number(v) * 10) / 10 : undefined;
      const calories = numOpt(args.calories, 0, 10000), protein = numOpt(args.protein, 0, 1000), carbs = numOpt(args.carbs, 0, 1500), fat = numOpt(args.fat, 0, 1000);
      const calGoal = numOpt(args.calGoal, 500, 10000), proteinGoal = numOpt(args.proteinGoal, 20, 600), carbsGoal = numOpt(args.carbsGoal, 0, 1200), fatGoal = numOpt(args.fatGoal, 10, 400);
      const date = args.date ? cleanStr(args.date, 24) : undefined;
      if (action === "copy_day" && date && date.toLowerCase() !== "today") return { ok: false, error: "copy_day copies yesterday's diary into today only." };
      if (action === "clear_day" && date && !["today", "yesterday"].includes(date.toLowerCase())) return { ok: false, error: "clear_day clears today's or yesterday's diary only." };
      return { ok: true, tool: "nutrition", call: { tool: "nutrition", action, foodName, meal, quantity, date, ...(calories !== undefined ? { calories } : {}), ...(protein !== undefined ? { protein } : {}), ...(carbs !== undefined ? { carbs } : {}), ...(fat !== undefined ? { fat } : {}), ...(calGoal !== undefined ? { calGoal } : {}), ...(proteinGoal !== undefined ? { proteinGoal } : {}), ...(carbsGoal !== undefined ? { carbsGoal } : {}), ...(fatGoal !== undefined ? { fatGoal } : {}) } };
    }

    if (shortName === "profile") {
      const goal = args.goal ? profileKey(args.goal, PROFILE_GOALS) || undefined : undefined;
      if (args.goal && !goal) return { ok: false, error: `Unsupported goal "${cleanStr(args.goal, 60)}". Use one of: ${PROFILE_GOALS.join(", ")}.` };
      const level = args.experience ? profileKey(args.experience, PROFILE_EXPERIENCE) : null;
      if (args.experience && !level) return { ok: false, error: `Unsupported experience level "${cleanStr(args.experience, 32)}". Use one of: ${PROFILE_EXPERIENCE.join(", ")}.` };
      const unknownGear = Array.isArray(args.equipment) ? args.equipment.map(x => String(x)).filter(x => !PROFILE_EQUIPMENT.includes(x)) : [];
      if (unknownGear.length) return { ok: false, error: `Unknown equipment ${unknownGear.slice(0, 5).map(x => `"${cleanStr(x, 24)}"`).join(", ")}. Use the equipment keys.` };
      const unknownLimits = Array.isArray(args.limitations) ? args.limitations.map(x => String(x)).filter(x => !PROFILE_LIMITS.includes(x)) : [];
      if (unknownLimits.length) return { ok: false, error: `Unknown limitation ${unknownLimits.slice(0, 5).map(x => `"${cleanStr(x, 24)}"`).join(", ")}. Use one of: ${PROFILE_LIMITS.join(", ")}.` };
      const avoidAdd = args.avoidAdd ? cleanStr(args.avoidAdd, 80) : undefined;
      const avoidRemove = args.avoidRemove ? cleanStr(args.avoidRemove, 80) : undefined;
      // Days, session length and units outside the Profile screen's own choices are refused with the reason, never
      // dropped: a dropped field would leave the review showing less than was asked, or nothing at all.
      const given = k => args[k] != null && args[k] !== "";
      if (given("daysPerWeek") && !(Number.isInteger(Number(args.daysPerWeek)) && Number(args.daysPerWeek) >= 1 && Number(args.daysPerWeek) <= 7)) return { ok: false, error: "daysPerWeek must be a whole number from 1 to 7. Nothing changed." };
      if (given("sessionMin") && !(Number.isFinite(Number(args.sessionMin)) && Number(args.sessionMin) >= 10 && Number(args.sessionMin) <= 120)) return { ok: false, error: "sessionMin must be from 10 to 120 minutes (the Profile screen's range). Nothing changed." };
      const unitsRaw = given("units") ? String(args.units).trim().toLowerCase() : "";
      if (unitsRaw && !["lb", "kg"].includes(unitsRaw)) return { ok: false, error: `units is lb or kg, not ${cleanStr(args.units, 16)}. Nothing changed.` };
      const daysPerWeek = given("daysPerWeek") ? Number(args.daysPerWeek) : undefined;
      const sessionMin = given("sessionMin") ? Math.round(Number(args.sessionMin) / 5) * 5 : undefined;
      const units = unitsRaw || undefined;
      // Goal weight is stored in pounds, within the Profile screen's own range (20 to 1500 lb).
      let goalWeightLb;
      if (args.goalWeight != null) {
        const n = Number(args.goalWeight), lb = args.goalWeightUnit === "kg" ? n * 2.20462 : n;
        if (!Number.isFinite(n) || lb < 20 || lb > 1500) return { ok: false, error: "Goal weight must be between 20 and 1500 lb (9 to 680 kg)." };
        if (!["lb", "kg"].includes(String(args.goalWeightUnit || ""))) return { ok: false, error: "Say whether the goal weight is in lb or kg (goalWeightUnit)." };
        goalWeightLb = Math.round(lb * 10) / 10;
      }
      const experience = level || undefined;
      const equipment = Array.isArray(args.equipment) ? [...new Set(args.equipment.map(String))].slice(0, 30) : undefined;
      const limitations = Array.isArray(args.limitations) ? [...new Set(args.limitations.map(String))] : undefined;
      const clearEventGoal = args.clearEventGoal === true ? true : undefined;
      let eventGoal;
      if (args.eventGoal != null) {
        if (typeof args.eventGoal !== "object" || Array.isArray(args.eventGoal)) return { ok: false, error: "eventGoal must be an object with event and date." };
        const evNorm = String(args.eventGoal.event || "").trim().toLowerCase().replace(/[\s_]+/g, "-");
        const ev = EVENT_GOAL_TYPES.find(k => k === evNorm);
        if (!ev) return { ok: false, error: `Unsupported event "${cleanStr(args.eventGoal.event, 40)}". Use one of: ${EVENT_GOAL_TYPES.join(", ")}.` };
        const evDate = validIsoDate(args.eventGoal.date);
        if (!evDate) return { ok: false, error: "eventGoal.date must be a valid YYYY-MM-DD date." };
        const recentKm = args.eventGoal.recentKm != null && args.eventGoal.recentKm !== "" ? Number(args.eventGoal.recentKm) : undefined;
        if (recentKm !== undefined && (!Number.isFinite(recentKm) || recentKm <= 0 || recentKm > 500)) return { ok: false, error: "eventGoal.recentKm must be between 0.1 and 500." };
        const recentMin = args.eventGoal.recentMin != null && args.eventGoal.recentMin !== "" ? Number(args.eventGoal.recentMin) : undefined;
        if (recentMin !== undefined && (!Number.isFinite(recentMin) || recentMin <= 0 || recentMin > 3000)) return { ok: false, error: "eventGoal.recentMin must be between 0.1 and 3000." };
        const lift = args.eventGoal.lift ? cleanStr(args.eventGoal.lift, 80) : undefined;
        const targetWeight = args.eventGoal.targetWeight != null && args.eventGoal.targetWeight !== "" ? Number(args.eventGoal.targetWeight) : undefined;
        if (targetWeight !== undefined && (!Number.isFinite(targetWeight) || targetWeight <= 0 || targetWeight > 2000)) return { ok: false, error: "eventGoal.targetWeight must be between 1 and 2000." };
        const targetUnitRaw = args.eventGoal.targetUnit != null && args.eventGoal.targetUnit !== "" ? String(args.eventGoal.targetUnit).trim().toLowerCase() : "";
        if (targetUnitRaw && !["lb", "kg"].includes(targetUnitRaw)) return { ok: false, error: "eventGoal.targetUnit must be lb or kg." };
        if (ev === "strength-milestone" && (!lift || targetWeight === undefined)) return { ok: false, error: "strength-milestone requires lift and targetWeight." };
        eventGoal = {
          event: ev,
          date: evDate,
          ...(recentKm !== undefined ? { recentKm: Math.round(recentKm * 1000) / 1000 } : {}),
          ...(recentMin !== undefined ? { recentMin: Math.round(recentMin * 10) / 10 } : {}),
          ...(lift ? { lift } : {}),
          ...(targetWeight !== undefined ? { targetWeight: Math.round(targetWeight * 10) / 10 } : {}),
          ...(targetUnitRaw ? { targetUnit: targetUnitRaw } : {}),
        };
      }
      let workoutTarget;
      if (args.workoutTarget != null) {
        if (typeof args.workoutTarget !== "object" || Array.isArray(args.workoutTarget)) return { ok: false, error: "workoutTarget must be an object with action." };
        const wtAct = String(args.workoutTarget.action || "").trim().toLowerCase();
        if (!["list", "add", "remove"].includes(wtAct)) return { ok: false, error: "workoutTarget.action must be list, add, or remove." };
        if (wtAct === "list") {
          workoutTarget = { action: "list" };
        } else {
          const wtName = cleanStr(args.workoutTarget.name, 60);
          if (!wtName || /[\u0000-\u001f\u007f]/.test(wtName)) return { ok: false, error: `workoutTarget ${wtAct} requires a target name (1–60 chars).` };
          if (wtAct === "remove") {
            workoutTarget = { action: "remove", name: wtName };
          } else {
            const wtCount = Number(args.workoutTarget.count);
            if (!Number.isInteger(wtCount) || wtCount < 1 || wtCount > 366) return { ok: false, error: "workoutTarget.count must be a whole number from 1 to 366." };
            const wtEnd = validIsoDate(args.workoutTarget.end);
            if (!wtEnd) return { ok: false, error: "workoutTarget.end must be a valid YYYY-MM-DD deadline." };
            const wtStart = args.workoutTarget.start != null && args.workoutTarget.start !== "" ? validIsoDate(args.workoutTarget.start) : undefined;
            if (args.workoutTarget.start != null && args.workoutTarget.start !== "" && !wtStart) return { ok: false, error: "workoutTarget.start must be a valid YYYY-MM-DD date." };
            if (wtStart) {
              const span = (Date.parse(wtEnd + "T00:00:00Z") - Date.parse(wtStart + "T00:00:00Z")) / 86400000;
              if (span < 0 || span > 365) return { ok: false, error: "workoutTarget start and end must be in order and no more than 365 days apart." };
            }
            workoutTarget = { action: "add", name: wtName, count: wtCount, end: wtEnd, ...(wtStart ? { start: wtStart } : {}) };
          }
        }
      }
      const firstName = given("firstName") ? cleanStr(args.firstName, 40) : undefined;
      let age, heightIn, weightLb, bodyFatPct, activity, trainingSex, otherGoals, outcome, prefer, limitNotes, foodPreferences, fitnessTest, exerciseNote, favoriteExercise, customExercise, exerciseName, exerciseSetup;
      if (given("age")) {
        const a = Math.round(Number(args.age));
        if (!Number.isFinite(a) || a < 13 || a > 110) return { ok: false, error: "age must be 13 to 110." };
        age = a;
      }
      if (given("heightIn")) {
        const h = Number(args.heightIn);
        if (!Number.isFinite(h) || h < 36 || h > 96) return { ok: false, error: "heightIn must be 36 to 96 inches." };
        heightIn = Math.round(h * 10) / 10;
      }
      if (given("weightLb")) {
        const w = Number(args.weightLb);
        if (!Number.isFinite(w) || w < 40 || w > 1000) return { ok: false, error: "weightLb must be 40 to 1000 lb." };
        weightLb = Math.round(w * 10) / 10;
      }
      if (given("bodyFatPct")) {
        const bf = Number(args.bodyFatPct);
        if (!Number.isFinite(bf) || bf < 2 || bf > 70) return { ok: false, error: "bodyFatPct must be 2 to 70." };
        bodyFatPct = Math.round(bf * 10) / 10;
      }
      if (given("activity")) {
        const act = String(args.activity).trim().toLowerCase();
        if (!["sedentary", "light", "moderate", "active", "very_active"].includes(act)) return { ok: false, error: "activity must be sedentary, light, moderate, active, or very_active." };
        activity = act;
      }
      if (given("trainingSex")) {
        const ts = String(args.trainingSex).trim().toLowerCase();
        if (!["female", "male", "unspecified"].includes(ts)) return { ok: false, error: "trainingSex must be female, male, or unspecified." };
        trainingSex = ts;
      }
      if (Array.isArray(args.otherGoals)) {
        const resolved = args.otherGoals.map(g => profileKey(g, PROFILE_GOALS)).filter(Boolean);
        if (resolved.length !== args.otherGoals.length) return { ok: false, error: `otherGoals must use: ${PROFILE_GOALS.join(", ")}.` };
        otherGoals = [...new Set(resolved)];
      }
      if (args.outcome !== undefined) outcome = cleanStr(args.outcome, 240);
      if (args.prefer !== undefined) prefer = cleanStr(args.prefer, 240);
      if (args.limitNotes !== undefined) limitNotes = cleanStr(args.limitNotes, 240);
      if (args.foodPreferences && typeof args.foodPreferences === "object" && !Array.isArray(args.foodPreferences)) {
        foodPreferences = {};
        if (args.foodPreferences.diet !== undefined) foodPreferences.diet = cleanStr(args.foodPreferences.diet, 40);
        if (Array.isArray(args.foodPreferences.exclusions)) foodPreferences.exclusions = args.foodPreferences.exclusions.slice(0, 20).map(x => cleanStr(x, 40)).filter(Boolean);
        if (args.foodPreferences.avoid !== undefined) foodPreferences.avoid = cleanStr(args.foodPreferences.avoid, 200);
        if (args.foodPreferences.needs !== undefined) foodPreferences.needs = cleanStr(args.foodPreferences.needs, 200);
      }
      if (args.fitnessTest != null) {
        if (typeof args.fitnessTest !== "object" || Array.isArray(args.fitnessTest)) return { ok: false, error: "fitnessTest must be an object." };
        const ftAct = String(args.fitnessTest.action || "").trim().toLowerCase();
        if (!["list", "log", "create", "set_goal", "remove_goal"].includes(ftAct)) return { ok: false, error: "fitnessTest.action must be list, log, create, set_goal, or remove_goal." };
        fitnessTest = {
          action: ftAct,
          ...(args.fitnessTest.testId ? { testId: cleanStr(args.fitnessTest.testId, 60) } : {}),
          ...(args.fitnessTest.name ? { name: cleanStr(args.fitnessTest.name, 80) } : {}),
          ...(args.fitnessTest.metric ? { metric: cleanStr(args.fitnessTest.metric, 40) } : {}),
          ...(args.fitnessTest.unit ? { unit: cleanStr(args.fitnessTest.unit, 20) } : {}),
          ...(args.fitnessTest.higherIsBetter !== undefined ? { higherIsBetter: Boolean(args.fitnessTest.higherIsBetter) } : {}),
          ...(args.fitnessTest.value != null && Number.isFinite(Number(args.fitnessTest.value)) ? { value: Number(args.fitnessTest.value) } : {}),
          ...(args.fitnessTest.notes ? { notes: cleanStr(args.fitnessTest.notes, 200) } : {}),
          ...(args.fitnessTest.date && validIsoDate(args.fitnessTest.date) ? { date: validIsoDate(args.fitnessTest.date) } : {}),
          ...(args.fitnessTest.targetValue != null && Number.isFinite(Number(args.fitnessTest.targetValue)) ? { targetValue: Number(args.fitnessTest.targetValue) } : {}),
          ...(args.fitnessTest.targetDate && validIsoDate(args.fitnessTest.targetDate) ? { targetDate: validIsoDate(args.fitnessTest.targetDate) } : {}),
          ...(args.fitnessTest.showOnToday !== undefined ? { showOnToday: Boolean(args.fitnessTest.showOnToday) } : {}),
        };
        if (ftAct === "create" && !fitnessTest.name) return { ok: false, error: "fitnessTest create requires name." };
        if (ftAct === "log" && ((!fitnessTest.testId && !fitnessTest.name) || fitnessTest.value === undefined)) return { ok: false, error: "fitnessTest log requires testId or name and numeric value." };
        if (ftAct === "set_goal" && ((!fitnessTest.testId && !fitnessTest.name) || fitnessTest.targetValue === undefined)) return { ok: false, error: "fitnessTest set_goal requires testId or name and targetValue." };
        if (ftAct === "remove_goal" && !fitnessTest.testId && !fitnessTest.name) return { ok: false, error: "fitnessTest remove_goal requires testId or name." };
      }
      if (args.exerciseNote != null) {
        if (typeof args.exerciseNote !== "object" || Array.isArray(args.exerciseNote)) return { ok: false, error: "exerciseNote must be an object." };
        const enAct = String(args.exerciseNote.action || "").trim().toLowerCase();
        const enEx = cleanStr(args.exerciseNote.exercise, 80);
        if (!["list", "add", "delete"].includes(enAct) || !enEx) return { ok: false, error: "exerciseNote requires action (list/add/delete) and exercise." };
        const enText = args.exerciseNote.text ? cleanStr(args.exerciseNote.text, 240) : undefined;
        if (enAct === "add" && !enText) return { ok: false, error: "exerciseNote add requires text." };
        const enIdx = args.exerciseNote.index != null ? Math.round(Number(args.exerciseNote.index)) : undefined;
        exerciseNote = { action: enAct, exercise: enEx, ...(enText ? { text: enText } : {}), ...(enIdx !== undefined ? { index: enIdx } : {}) };
      }
      if (args.favoriteExercise != null) {
        if (typeof args.favoriteExercise !== "object" || Array.isArray(args.favoriteExercise)) return { ok: false, error: "favoriteExercise must be an object." };
        const fEx = cleanStr(args.favoriteExercise.exercise, 80);
        if (!fEx || typeof args.favoriteExercise.favorite !== "boolean") return { ok: false, error: "favoriteExercise requires exercise and boolean favorite." };
        favoriteExercise = { exercise: fEx, favorite: args.favoriteExercise.favorite };
      }
      if (args.exerciseName != null) {
        if (typeof args.exerciseName !== "object" || Array.isArray(args.exerciseName)) return { ok: false, error: "exerciseName must be an object with exercise and name." };
        const exN = cleanStr(args.exerciseName.exercise, 80), nm = typeof args.exerciseName.name === "string" ? args.exerciseName.name.trim().replace(/\s+/g, " ") : null;
        if (!exN || nm === null) return { ok: false, error: "exerciseName requires exercise and name (\"\" for the standard name)." };
        if (nm.length > 60) return { ok: false, error: "exerciseName.name must be 60 characters or fewer." };
        exerciseName = { exercise: exN, name: nm };
      }
      if (args.exerciseSetup != null) {
        if (typeof args.exerciseSetup !== "object" || Array.isArray(args.exerciseSetup)) return { ok: false, error: "exerciseSetup must be an object." };
        const esAct = String(args.exerciseSetup.action || "").trim().toLowerCase();
        const esEx = cleanStr(args.exerciseSetup.exercise, 80);
        if (!["get", "set", "clear"].includes(esAct) || !esEx) return { ok: false, error: "exerciseSetup requires action (get/set/clear) and exercise." };
        const cleanSetupText = (v, max) => String(v ?? "").replace(/[\u0000-\u001f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
        const es = { action: esAct, exercise: esEx };
        if (esAct === "set") {
          let hasField = false;
          for (const [k, max] of [["seat", 40], ["grip", 40], ["attachment", 40], ["note", 80]]) {
            if (args.exerciseSetup[k] !== undefined) {
              es[k] = cleanSetupText(args.exerciseSetup[k], max);
              hasField = true;
            }
          }
          if (args.exerciseSetup.stepUnit !== undefined) {
            const su = String(args.exerciseSetup.stepUnit || "").trim().toLowerCase();
            if (!["lb", "kg"].includes(su)) return { ok: false, error: "exerciseSetup.stepUnit must be lb or kg." };
            es.stepUnit = su;
          }
          if (args.exerciseSetup.step !== undefined) {
            if (typeof args.exerciseSetup.step === "boolean") return { ok: false, error: "exerciseSetup.step must be a number." };
            if (args.exerciseSetup.step === null || (typeof args.exerciseSetup.step === "string" && args.exerciseSetup.step.trim() === "") || Number(args.exerciseSetup.step) === 0) {
              es.step = 0;
              hasField = true;
            } else {
              const st = Number(args.exerciseSetup.step);
              const maxStep = es.stepUnit === "kg" ? 25 : 50;
              if (!Number.isFinite(st) || st < 0 || st > maxStep) return { ok: false, error: `exerciseSetup.step must be between 0 and ${maxStep} ${es.stepUnit || "lb"}.` };
              const rounded = Math.round(st * 100) / 100;
              if (rounded <= 0) return { ok: false, error: "exerciseSetup.step must be 0 (to clear) or at least 0.01." };
              es.step = rounded;
              hasField = true;
            }
          }
          if (!hasField) return { ok: false, error: "exerciseSetup set requires at least one of seat, grip, attachment, note, or step." };
        }
        exerciseSetup = es;
      }
      if (args.customExercise != null) {
        if (typeof args.customExercise !== "object" || Array.isArray(args.customExercise)) return { ok: false, error: "customExercise must be an object." };
        const ceAct = String(args.customExercise.action || "").trim().toLowerCase();
        if (!["list", "create", "delete"].includes(ceAct)) return { ok: false, error: "customExercise.action must be list, create, or delete." };
        const ceName = args.customExercise.name ? cleanStr(args.customExercise.name, 80) : undefined;
        if ((ceAct === "create" || ceAct === "delete") && !ceName) return { ok: false, error: `customExercise ${ceAct} requires name.` };
        const ceType = args.customExercise.type ? String(args.customExercise.type).trim().toLowerCase() : "strength";
        if (ceAct === "create" && !["strength", "cardio", "mobility"].includes(ceType)) return { ok: false, error: "customExercise type must be strength, cardio, or mobility." };
        customExercise = {
          action: ceAct,
          ...(ceName ? { name: ceName } : {}),
          ...(ceAct === "create" ? { type: ceType, muscle: cleanStr(args.customExercise.muscle || "full", 32), equipment: cleanStr(args.customExercise.equipment || "bw", 24) } : {}),
        };
      }
      const hasExtraProfile = Boolean(
        firstName || age !== undefined || heightIn !== undefined || weightLb !== undefined || bodyFatPct !== undefined ||
        activity || trainingSex || otherGoals || outcome !== undefined || prefer !== undefined || limitNotes !== undefined ||
        foodPreferences || fitnessTest || exerciseNote || favoriteExercise || customExercise || exerciseName || exerciseSetup
      );
      if (!goal && !avoidAdd && !avoidRemove && daysPerWeek === undefined && sessionMin === undefined && !units && goalWeightLb === undefined && !experience && !equipment?.length && !limitations?.length && !eventGoal && !clearEventGoal && !workoutTarget && !hasExtraProfile) {
        return { ok: false, error: "Provide at least one profile field to update." };
      }
      return { ok: true, tool: "profile", call: { tool: "profile", goal, avoidAdd, avoidRemove, ...(daysPerWeek !== undefined ? { daysPerWeek } : {}), ...(sessionMin !== undefined ? { sessionMin } : {}), ...(units ? { units } : {}), ...(goalWeightLb !== undefined ? { goalWeightLb } : {}), ...(experience ? { experience } : {}), ...(equipment?.length ? { equipment } : {}), ...(limitations?.length ? { limitations } : {}), ...(eventGoal ? { eventGoal } : {}), ...(clearEventGoal ? { clearEventGoal } : {}), ...(workoutTarget ? { workoutTarget } : {}), ...(firstName ? { firstName } : {}), ...(age !== undefined ? { age } : {}), ...(heightIn !== undefined ? { heightIn } : {}), ...(weightLb !== undefined ? { weightLb } : {}), ...(bodyFatPct !== undefined ? { bodyFatPct } : {}), ...(activity ? { activity } : {}), ...(trainingSex ? { trainingSex } : {}), ...(otherGoals ? { otherGoals } : {}), ...(outcome !== undefined ? { outcome } : {}), ...(prefer !== undefined ? { prefer } : {}), ...(limitNotes !== undefined ? { limitNotes } : {}), ...(foodPreferences ? { foodPreferences } : {}), ...(fitnessTest ? { fitnessTest } : {}), ...(exerciseNote ? { exerciseNote } : {}), ...(favoriteExercise ? { favoriteExercise } : {}), ...(customExercise ? { customExercise } : {}), ...(exerciseName ? { exerciseName } : {}), ...(exerciseSetup ? { exerciseSetup } : {}) } };
    }

    if (shortName === "owner_dev") {
      const action = String(args.action || "").trim();
      const valid = new Set(["report_defect", "propose_improvement", "approve", "reject", "pause", "resume", "cancel", "prioritize", "status"]);
      if (!valid.has(action)) return { ok: false, error: "Unsupported owner_dev action." };
      return {
        ok: true,
        tool: "owner_dev",
        call: {
          tool: "owner_dev",
          action,
          title: args.title ? cleanStr(args.title, 140) : undefined,
          category: args.category ? cleanStr(args.category, 24) : "other",
          priority: args.priority ? cleanStr(args.priority, 16) : "high",
          description: args.description ? cleanStr(args.description, 1500) : undefined,
          expected: args.expected ? cleanStr(args.expected, 500) : undefined,
          actual: args.actual ? cleanStr(args.actual, 500) : undefined,
          acceptanceCriteria: Array.isArray(args.acceptanceCriteria) ? args.acceptanceCriteria.slice(0, 8).map(x => cleanStr(x, 200)).filter(Boolean) : [],
          jobId: args.jobId ? cleanStr(args.jobId, 100) : undefined,
        },
      };
    }

    if (shortName === "problem_report") {
      const categories = new Set(["coach", "voice", "workout", "timer", "music", "sync", "other"]);
      const category = String(args.category || "other").trim();
      const summary = cleanStr(args.summary, 600);
      if (!categories.has(category) || !summary) return { ok: false, error: "A report category and concise summary are required." };
      return {ok:true, tool:"problem_report", call:{tool:"problem_report", category, summary,
        includeTechnical:args.includeTechnical === true, requestPrivateReview:args.requestPrivateReview === true}};
    }

    if (shortName === "coach_analyze") {
      args = cleanAnalyzeArgs(args);
      if (!analyzeWrites(args)) delete args.decision;
      const mode = cleanStr(args.mode, 32);
      if (!["performance_review", "adapt_session", "plan_cardio", "nutrition_review", "program_review", "weekly_plan", "weekly_review", "monthly_review", "quarterly_review", "annual_review", "running_coaching", "consistency_review", "decision_history", "longitudinal_compare", "injury_and_load_timeline", "cross_domain_correlations"].includes(mode)) {
        return { ok: false, error: "coach_analyze mode must be performance_review, adapt_session, plan_cardio, nutrition_review, program_review, weekly_plan, weekly_review, monthly_review, quarterly_review, annual_review, running_coaching, consistency_review, decision_history, longitudinal_compare, injury_and_load_timeline, or cross_domain_correlations." };
      }
      const availableMinutes = args.availableMinutes != null ? Number(args.availableMinutes) : undefined;
      if (availableMinutes !== undefined && (!Number.isFinite(availableMinutes) || availableMinutes < 10 || availableMinutes > 180)) {
        return { ok: false, error: "availableMinutes must be between 10 and 180." };
      }
      const maxMinutes = args.maxMinutes != null ? Number(args.maxMinutes) : undefined;
      if (maxMinutes !== undefined && (!Number.isFinite(maxMinutes) || maxMinutes < 5 || maxMinutes > 240)) {
        return { ok: false, error: "maxMinutes must be between 5 and 240." };
      }
      const days = args.days != null ? Number(args.days) : undefined;
      if (days !== undefined && (!Number.isFinite(days) || days < 1 || days > 365)) {
        return { ok: false, error: "days must be between 1 and 365." };
      }
      const optDate = (k) => {
        if (args[k] == null || args[k] === "") return undefined;
        const d = validIsoDate(args[k]);
        if (!d) return { invalid: `${k} must be YYYY-MM-DD.` };
        return d;
      };
      const dateFields = {};
      for (const dk of ["startDate", "endDate", "startDateA", "endDateA", "startDateB", "endDateB"]) {
        const res = optDate(dk);
        if (res && typeof res === "object" && res.invalid) return { ok: false, error: res.invalid };
        if (res) dateFields[dk] = res;
      }
      const programIdA = args.programIdA ? cleanStr(args.programIdA, 80) : undefined;
      const programIdB = args.programIdB ? cleanStr(args.programIdB, 80) : undefined;
      const exercise = args.exercise ? cleanStr(args.exercise, 80) : undefined;
      const metric = args.metric ? cleanStr(args.metric, 40) : undefined;
      const daysPerWeek = args.daysPerWeek != null ? Math.round(Number(args.daysPerWeek)) : undefined;
      if (daysPerWeek !== undefined && (!Number.isFinite(daysPerWeek) || daysPerWeek < 2 || daysPerWeek > 6)) {
        return { ok: false, error: "daysPerWeek must be between 2 and 6." };
      }
      const runningGoal = args.runningGoal ? cleanStr(args.runningGoal, 80) : undefined;
      const targetDistance = args.targetDistance ? cleanStr(args.targetDistance, 40) : undefined;
      const fatigueLevel = args.fatigueLevel ? cleanStr(args.fatigueLevel, 16).toLowerCase() : undefined;
      if (fatigueLevel && !["low", "normal", "high"].includes(fatigueLevel)) {
        return { ok: false, error: "fatigueLevel must be low, normal, or high." };
      }
      const limitations = Array.isArray(args.limitations) ? args.limitations.map(x => cleanStr(x, 40)).filter(Boolean).slice(0, 8) : [];
      const unavailableEquipment = Array.isArray(args.unavailableEquipment) ? args.unavailableEquipment.map(x => cleanStr(x, 40)).filter(Boolean).slice(0, 12) : [];
      const blocks = Array.isArray(args.blocks) ? args.blocks.slice(0, 10) : [];
      const targetDate = cleanStr(args.targetDate || "today", 32);
      const decision = args.decision && typeof args.decision === "object" && !Array.isArray(args.decision) ? args.decision : undefined;
      return {
        ok: true,
        tool: "coach_analyze",
        call: {
          tool: "coach_analyze",
          mode,
          ...(availableMinutes !== undefined ? { availableMinutes } : {}),
          ...(maxMinutes !== undefined ? { maxMinutes } : {}),
          ...(days !== undefined ? { days } : {}),
          ...dateFields,
          ...(programIdA ? { programIdA } : {}),
          ...(programIdB ? { programIdB } : {}),
          ...(exercise ? { exercise } : {}),
          ...(metric ? { metric } : {}),
          ...(daysPerWeek !== undefined ? { daysPerWeek } : {}),
          ...(runningGoal ? { runningGoal } : {}),
          ...(targetDistance ? { targetDistance } : {}),
          ...(fatigueLevel ? { fatigueLevel } : {}),
          ...(limitations.length ? { limitations } : {}),
          ...(unavailableEquipment.length ? { unavailableEquipment } : {}),
          ...(blocks.length ? { blocks } : {}),
          ...(decision ? { decision } : {}),
          targetDate,
        },
      };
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
    READ_KINDS, COACH_LIMITS, fitPrompt, fitJson,
    TIMER_ACTIONS,
    WORKOUT_ACTIONS,
    NAV_SCREENS,
    MUSIC_ACTIONS,
    MEMORY_ACTIONS,
    HYDRATION_ACTIONS,
    REMINDER_ACTIONS,
    GYM_ACTIONS,
    AUTONOMY_LEVELS,
    SETTINGS_SCHEMA,
    HISTORY_OPS,
    checkSetting,
    UNIFIED_REALTIME_TOOLS,
    validateToolCall, analyzeWrites,
    cleanAnalyzeArgs,
    createFocusTracker,
    updateFocus,
    resolveFollowUp,
    formatFocusContext,
  };
});
