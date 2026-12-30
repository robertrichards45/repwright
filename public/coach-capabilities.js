/* BeyondRep Coach capability registry (owner directive 2026-12-18: one AI with controlled access to the whole app).
 * Every application function Coach could act on is listed once, with what Coach can do with it today:
 *   read   – Coach can see it (in its context or through a read tool)
 *   write  – Coach can change it
 *   verify – the app reads the saved record back before Coach reports success
 *   undo   – the change can be reversed from Coach ("undo that" / the Undo button)
 *   via    – how the AI reaches it: "context" (always in the prompt), "read:<tool>", "change" (beyondrep-change block),
 *            "tool:<name>" (beyondrep-tools block), "command" (an exact on-device command the AI writes for the app
 *            to execute and verify), "ui" (stays a manual screen on purpose), "none" (not built yet)
 *   risk   – "routine" (applied with Undo when the athlete allows it), "confirm" (always reviewed first),
 *            "excluded" (never through Coach: irreversible, privacy or consent decisions)
 *   status – "supported", "partial", "missing", "excluded"
 * The registry is data only; app.js owns the handlers. docs/COACH_CAPABILITIES.md is generated from it
 * (node test/coach-capabilities.test.cjs --write). */
(function (root) {
  "use strict";
  const C = (id, domain, label, o) => ({id, domain, label, read:false, write:false, verify:false, undo:false, risk:"routine", status:"supported", ...o});
  const LIST = [
    // Workout in progress
    C("workout.view", "Workout", "See the workout in progress (sets, weights, targets, rest)", {read:true, via:"context"}),
    C("workout.log_set", "Workout", "Log a set (reps, weight, effort)", {read:true, write:true, verify:true, undo:true, via:"tool:set", example:"I did 8 reps at 185"}),
    C("workout.correct_set", "Workout", "Correct the set just logged", {read:true, write:true, verify:true, undo:true, via:"tool:set", example:"that last set was actually 7 reps at 175"}),
    C("workout.edit", "Workout", "Swap, add, remove, reorder lifts; sets, reps, weight and rest for today", {read:true, write:true, verify:true, undo:true, via:"change+tool:workout_edit"}),
    C("workout.rest_timer", "Workout", "Start, skip, pause or extend the rest timer", {read:true, write:true, verify:true, undo:true, via:"tool:timer", example:"start a 2 minute rest timer"}),
    C("workout.phases", "Workout", "Warm-up and cool-down: start, skip, done", {read:true, write:true, verify:true, undo:true, via:"tool:workout", example:"skip the cool-down"}),
    C("workout.finish", "Workout", "Finish the workout", {read:true, write:true, verify:true, via:"tool:workout", risk:"confirm", example:"finish my workout"}),
    C("workout.discard", "Workout", "Discard the workout in progress", {via:"ui", risk:"excluded", status:"excluded", note:"irreversible; Train screen only"}),
    // Program and schedule
    C("program.view", "Program", "See the plan, this week and upcoming days", {read:true, via:"context+read:plan"}),
    C("program.edit", "Program", "Swap exercises, prescriptions, days per week, minutes, deload", {read:true, write:true, verify:true, undo:true, via:"change+tool:workout_edit", risk:"confirm"}),
    C("program.move_day", "Program", "Move or copy a whole planned workout to another day (one week or every week)", {read:true, write:true, verify:true, undo:true, via:"tool:schedule", risk:"confirm", example:"move Friday's cardio to today", note:"typed tool resolved against the saved plan; validated by the scheduling handler (done, running, past and occupied days)"}),
    C("program.skip_day", "Program", "Skip a planned day this week", {read:true, write:true, verify:true, undo:true, via:"tool:schedule", risk:"confirm", example:"skip Thursday's workout this week"}),
    C("program.swap_days", "Program", "Swap two planned days", {read:true, write:true, verify:true, undo:true, via:"tool:schedule", risk:"confirm", example:"swap today and Friday"}),
    C("program.cardio_blocks", "Program", "Add, change or remove timed cardio blocks, repeated blocks and intervals on a planned day", {read:true, write:true, verify:true, undo:true, via:"change", risk:"confirm", example:"add three 10-minute rides and 15 minutes of intervals tomorrow", note:"minutes/count blocks; occurrence targets one copy"}),
    C("program.new", "Program", "Build a new plan (Builder, reviewed before saving)", {write:true, verify:true, via:"change", risk:"confirm"}),
    C("program.plan_edit", "Program", "General plan editor: add a day with any exercises or cardio, replace or append to any day's contents, make days rest days, rename days or the plan (one week, one phase or every week from now on)", {read:true, write:true, verify:true, undo:true, via:"tool:plan_edit", risk:"confirm", example:"add a cardio day on Saturday with 20 minutes on the elliptical and 15 on the bike", note:"days not listed are never touched; past weeks never rewritten; whole edit or nothing; saved through the verified program write"}),
    C("program.create", "Program", "Create a brand-new plan exactly as dictated (any days, exercises, phases and length, for the user or someone else) and start it now, next Monday or later", {write:true, verify:true, undo:true, via:"tool:plan_create", risk:"confirm", example:"make me a 6-week plan: Monday chest and triceps…, Saturday 30 minutes of rowing"}),
    C("program.custom_exercise", "Program", "Create an exercise that isn't in the library while adding it to a plan or a logged workout", {write:true, verify:true, via:"tool:plan_edit", risk:"confirm", example:"add sled pushes, 4 rounds of 20 meters, to Friday"}),
    C("program.add_day", "Program", "Add a training day (repeats a planned workout there)", {read:true, write:true, verify:true, undo:true, via:"tool:schedule", risk:"confirm", example:"add another training day on Saturday"}),
    C("program.bulk_load", "Program", "Change every planned weight at once (by an amount or a percentage)", {read:true, write:true, verify:true, undo:true, via:"tool:workout_edit", risk:"confirm", example:"increase all my weights by 5 lb every week"}),
    C("program.intensity", "Program", "Make the planned weeks harder or easier, for the program or one week", {read:true, write:true, verify:true, undo:true, via:"tool:workout_edit", risk:"confirm", example:"make my program harder from next week"}),
    C("program.exercise_move", "Program", "Move one planned lift to another weekday, with its sets, reps and weights", {read:true, write:true, verify:true, undo:true, via:"tool:workout_edit", risk:"confirm", example:"move lateral raises to Friday every week"}),
    C("program.emphasis", "Program", "Add work for a muscle group: one more set on its exercises for the rest of the program", {read:true, write:true, verify:true, undo:true, via:"tool:workout_edit", risk:"confirm", example:"I want more shoulder work"}),
    C("program.rename_day", "Program", "Rename a planned workout in every week", {read:true, write:true, verify:true, undo:true, via:"tool:schedule", risk:"confirm", example:"rename my Monday workout to Push Day"}),
    C("program.exercise_order", "Program", "Move a planned lift first, last, or before or after another, or trade two lifts' places", {read:true, write:true, verify:true, undo:true, via:"tool:workout_edit", risk:"confirm", example:"make lateral raises the first exercise every week"}),
    C("program.superset", "Program", "Pair two planned lifts as a superset, or take them apart", {read:true, write:true, verify:true, undo:true, via:"tool:workout_edit", risk:"confirm", example:"superset curls with pushdowns every week"}),
    C("program.structures", "Program", "Supersets, circuits, ramps, pyramids, drop sets, AMRAP sets, tempo and intervals, in a new plan or on one exercise, section or day of the current one", {read:true, write:true, verify:true, undo:true, via:"tool:plan_edit", risk:"confirm", example:"make Friday a four-round circuit of goblet squats, push-ups and rows"}),
    C("program.training_days", "Program", "Move every planned workout onto the weekdays named, in order, from next week", {read:true, write:true, verify:true, undo:true, via:"tool:schedule", risk:"confirm", example:"I want to train Monday, Wednesday and Friday"}),
    C("program.deload_every", "Program", "Make every Nth week of the program a lighter deload week, from this week on", {read:true, write:true, verify:true, undo:true, via:"tool:schedule", risk:"confirm", example:"add a deload every 4th week"}),
    C("program.deload_week", "Program", "Make one week of the program a lighter deload week", {read:true, write:true, verify:true, undo:true, via:"tool:schedule", risk:"confirm", example:"make next week a deload"}),
    C("program.rest_days", "Program", "Name the rest weekdays; the other weekdays become the training days from next week", {read:true, write:true, verify:true, undo:true, via:"tool:schedule", risk:"confirm", example:"make Wednesday and Sunday my rest days"}),
    C("program.shift_days", "Program", "Move every planned workout one or two days later or earlier from next week", {read:true, write:true, verify:true, undo:true, via:"tool:schedule", risk:"confirm", example:"move all my workouts one day later"}),
    C("program.missed", "Program", "Review a missed workout or schedule a missed exercise or session on an open day", {read:true, write:true, verify:true, via:"tool:schedule", risk:"confirm", status:"supported", example:"I missed yesterday's workout"}),
    // History and progress
    C("history.view", "History", "Past workouts by date or exercise", {read:true, via:"read:history"}),
    C("history.calendar", "History", "Daily calendar recap with every workout, recorded nutrition totals and hydration", {read:true, via:"read:history", note:"Use {calendarDay:true,date:YYYY-MM-DD}."}),
    C("history.progress", "History", "Progress and bests for an exercise", {read:true, via:"read:exercise"}),
    C("history.athlete", "History", "Whole training history summarized for a personal strategy", {read:true, via:"read:athlete_history", example:"look at everything I've done and tell me how to train next"}),
    C("history.correct", "History", "Correct a past set or add a missed set", {read:true, write:true, verify:true, undo:true, via:"tool:set", risk:"confirm", example:"yesterday my second bench set was 225 for 8, not 205"}),
    C("history.edit", "History", "Fix anything in a logged workout: sets, weights, reps, RIR, add/remove/replace exercises, name, note, date, time, duration", {read:true, write:true, verify:true, undo:true, via:"tool:history_edit", risk:"confirm", example:"Tuesday I actually did 4 sets of rows, and change the bench to 185", note:"whole edit or nothing; records recalculated; one guarded write"}),
    C("history.delete", "History", "Delete a past workout", {read:true, write:true, verify:true, undo:true, via:"tool:history_edit", risk:"confirm", example:"delete yesterday's workout, it was a duplicate", note:"Undo restores it"}),
    C("history.log", "History", "Log a workout that wasn't recorded", {write:true, verify:true, undo:true, via:"tool:history_edit", risk:"confirm", example:"log yesterday: bench 3x8 at 185, rows 3x10 at 140"}),
    // Nutrition
    C("nutrition.view", "Nutrition", "A day's food diary and selected nutrient totals (with recorded-food coverage)", {read:true, via:"read:nutrition"}),
    C("nutrition.grocery", "Nutrition", "Read the saved meal plan grocery lists, full duration, quantities when measured, and how to share or print", {read:true, via:"read:nutrition", note:"Use {grocery:true}; never combine alternative plans or invent missing quantities."}),
    C("nutrition.log", "Nutrition", "Log food from a description (Coach's estimate, reviewed)", {write:true, verify:true, undo:true, via:"tool:nutrition", risk:"confirm"}),
    C("nutrition.restaurant", "Nutrition", "Restaurant menu nutrition (published values) and what to order", {read:true, via:"read:restaurant", example:"what can I order at Chick-fil-A?", note:"Chick-fil-A verified; other chains pending"}),
    C("nutrition.log_saved", "Nutrition", "Log a previously saved portion again", {write:true, verify:true, undo:true, via:"tool:nutrition", risk:"confirm", example:"I had the same oatmeal for breakfast"}),
    C("nutrition.entry_edit", "Nutrition", "Correct any diary entry on any day (name, calories, macros, built-in or custom nutrients) or remove it", {read:true, write:true, verify:true, undo:true, via:"tool:food_edit", risk:"confirm", example:"the chicken bowl on Tuesday was 640 calories and 48 g protein"}),
    C("nutrition.edit", "Nutrition", "Change, remove or move a diary entry", {read:true, write:true, verify:true, undo:true, via:"tool:nutrition", risk:"confirm", example:"remove the snack I just logged"}),
    C("nutrition.whole_day", "Nutrition", "Copy yesterday's food diary into today, or clear today's or yesterday's diary", {read:true, write:true, verify:true, undo:true, via:"tool:nutrition", risk:"confirm", example:"copy yesterday's food to today"}),
    C("nutrition.targets", "Nutrition", "Daily calorie and macro targets", {read:true, write:true, verify:true, undo:true, via:"read:nutrition+tool:nutrition", risk:"confirm", status:"partial", note:"Coach sets and uses them; not yet shown on the Nutrition screen (Dot's area)"}),
    // Body and recovery
    C("body.view", "Body", "Body weight and measurements", {read:true, via:"read:body"}),
    C("body.edit", "Body", "Log, correct or remove any body measurement on any day (weight, body fat, waist, chest, arms, neck, hips, thighs, calves)", {read:true, write:true, verify:true, undo:true, via:"tool:body", risk:"confirm", example:"my waist last Monday was 34 inches, not 36"}),
    C("body.log", "Body", "Log weight, waist or body fat", {write:true, verify:true, undo:true, via:"tool:body", risk:"confirm", example:"I weighed 212 pounds today"}),
    C("program.travel", "Program", "Plan around a trip: hotel versions of planned workouts, a pause, or keep the plan", {read:true, write:true, verify:true, via:"tool:schedule", risk:"confirm", example:"I'm at a hotel for 3 days"}),
    C("recovery.checkin", "Recovery", "Sleep, soreness and readiness adjustments for today", {read:true, write:true, verify:true, undo:true, via:"change+tool:schedule", status:"partial", example:"I barely slept, go easy today", note:"adjusts today; no stored readiness log"}),
    // Profile, memory, preferences
    C("profile.view", "Profile", "Goals, experience, equipment, days and minutes", {read:true, via:"context"}),
    C("profile.edit", "Profile", "Change goals, goal weight, experience, equipment, movement limits or exercises to avoid", {read:true, write:true, verify:true, undo:true, via:"tool:profile", risk:"confirm", example:"my main goal is fat loss now"}),
    C("memory.view", "Preferences", "Coach memory notes", {read:true, via:"read:memory"}),
    C("memory.edit", "Preferences", "Remember or forget a preference", {read:true, write:true, verify:true, via:"tool:memory", risk:"confirm", example:"remember that I hate lunges"}),
    C("memory.temporary", "Preferences", "Remember something for a limited time (it stops applying after the date)", {read:true, write:true, verify:true, via:"tool:memory", risk:"confirm", example:"remember that I'm traveling until the 28th"}),
    // Settings
    C("settings.view", "Settings", "App settings", {read:true, via:"read:settings"}),
    C("settings.edit", "Settings", "Units, default rest, RPE, sounds, vibration, voice cues, workout-day start, auto-apply, features", {read:true, write:true, verify:true, undo:true, via:"tool:settings", risk:"confirm"}),
    C("settings.all", "Settings", "Any app setting, several at once: appearance, accent color, text size, layout, plates and bar, Coach name, Guided Coach behavior, nutrition and Today cards", {read:true, write:true, verify:true, undo:true, via:"tool:settings", risk:"confirm", example:"switch to light mode with the blue accent and bigger text", note:"one schema of every user-facing setting; consent, permissions, purchases and account security excluded"}),
    C("settings.voice", "Settings", "Coach voice, style, intensity and frequency", {read:true, write:true, verify:true, undo:true, via:"tool:settings", risk:"confirm", example:"make my coach calmer and use the cedar voice"}),
    C("settings.privacy", "Settings", "AI consent, sync, sign-in and backups", {via:"ui", risk:"excluded", status:"excluded", note:"consent stays with the person"}),
    // Reminders and devices
    C("reminders.view", "Reminders", "Workout reminder window and days", {read:true, via:"read:reminders"}),
    C("reminders.edit", "Reminders", "Change workout reminders", {read:true, write:true, verify:true, via:"tool:reminders", example:"turn on workout reminders from 6:00 to 20:00"}),
    C("hydration.log", "Hydration", "Log, correct and check daily water intake", {read:true, write:true, verify:true, undo:true, via:"tool:hydration", example:"log 16 oz of water"}),
    C("hydration.target", "Hydration", "Change the daily water target", {read:true, write:true, verify:true, via:"tool:hydration", example:"make my water goal 100 oz"}),
    C("gym.switch", "Equipment", "List and switch saved gym environments", {read:true, write:true, verify:true, via:"tool:gym", example:"switch to my home gym"}),
    C("coach.autonomy", "Settings", "Set Coaching autonomy (recommend, adaptive, advanced)", {read:true, write:true, verify:true, via:"tool:autonomy"}),
    C("coach.batch", "Coach", "Execute multiple coordinated actions with per-step verification", {read:true, write:true, verify:true, via:"tool:batch"}),
    C("gym.today", "Equipment", "Equipment available today / at a named gym", {read:true, write:true, verify:true, undo:true, via:"tool:gym", risk:"confirm", example:"I only have dumbbells today"}),
    C("gym.equipment_limit", "Equipment", "Record an equipment weight limit for today's workout or one saved gym, with ways to keep training around it", {read:true, write:true, verify:true, undo:true, via:"tool:gym", risk:"confirm", example:"my leg press only goes up to 300 lb"}),
    C("tests.view", "Fitness tests", "Fitness test attempts and readings", {read:true, via:"read:tests"}),
    C("tests.log", "Fitness tests", "Record a fitness test attempt", {via:"ui", status:"partial", note:"protocol confirmation stays on the Fitness test screen"}),
    // Using the app itself
    C("app.navigate", "App help", "Open an app screen without reading its private contents", {via:"tool:navigate"}),
    C("help.app", "App help", "Explain how to use a BeyondRep feature and link to its screen (verified Learning Center guides)", {read:true, via:"read:help", example:"how do I scan my meal?", note:"typed \"how do I…\" questions are answered on the device; voice and Watch Coach read them through beyondrep_read {kind:\"help\"}"}),
  ];
  const READ_TOOLS = {
    history:"past workouts: {\"days\":30, \"exercise\":\"optional name\"}",
    exercise:"one exercise's sessions, best sets and estimated max: {\"exercise\":\"name\"}",
    nutrition:"saved grocery lists: {\"grocery\":true}; or a day's diary and totals: {\"date\":\"today|yesterday|YYYY-MM-DD\"}",
    restaurant:"a restaurant's published menu nutrition (verified, with source and date): {\"chain\":\"Chick-fil-A\", \"query\":\"optional item words\"}",
    body:"body weight and measurements: {}",
    plan:"the plan's coming days: {\"days\":14}",
    memory:"Coach memory notes: {}",
    settings:"current app settings: {}",
    reminders:"workout reminder settings: {}",
    athlete_history:"everything saved about the athlete's training, summarized from every workout: lift trends, best training phases, volume by muscle, consistency, gaps, skipped and painful lifts, cardio, past plans, goals and limits: {}",
    tests:"fitness test attempts and readings: {}",
    help:"BeyondRep's own guide for using a feature (steps, where it is, what isn't available yet); use it for any question about how the app works and describe only what it returns: {\"query\":\"how do I turn on the wake phrase\"}",
  };
  function prompt() {
    const manual = LIST.filter(c => c.status === "excluded" || c.via === "ui").map(c => c.label.toLowerCase());
    return `App tools. Call the matching beyondrep_* function directly (or emit \`\`\`beyondrep-tools\`\`\` JSON after your sentence):
\`\`\`beyondrep-tools
{"calls":[{"tool":"read","name":"history","args":{"days":30}}]}
\`\`\`
Read tools (up to 4; app returns data before your final answer): ${Object.entries(READ_TOOLS).map(([k, v]) => `${k} — ${v}`).join("; ")}.
Analysis tool (read-only modes also return data before your final answer): {"tool":"coach_analyze","mode":"performance_review|adapt_session|plan_cardio|nutrition_review|program_review|weekly_plan|weekly_review|decision_history"}.
Action tools (app executes, verifies storage, and reports exact results; never claim saved yourself, never use disabled "command"):
- nutrition supports log_entry for a food estimate, set_targets for daily calorie and macro targets, and meal, diary and fasting actions. Use food_edit to correct an entry. Respect review requirements.
- navigate opens the requested screen, including photos for progress photos, workouts for saved workouts and train for a workout timer. Never read private images, access a camera or grant permission through navigation.
- settings: {"tool":"settings","changes":[{"key":"units","value":"kg"}]} (1–12 settings at once; reviewed first).
- body: {"tool":"body","action":"log|edit|delete|status","metric":"weight|waist|bodyFatPct|...","value":200,"unit":"lb"} (reviewed first).
- schedule / plan_edit / plan_create / workout_edit / history_edit: move/swap/skip/add/rename days, travel, easier_today, missed workouts, edit/create plans, edit today's workout, or edit/log History (reviewed first).
- set / timer / workout / navigate / music / memory / profile / hydration / reminders / gym / autonomy / batch (up to 8 sequential actions).
Workout structures: plan_create and plan_edit items take group (superset or circuit letter; cardio can be a station, such as 1 minute of jump rope each round), setList (ramps, pyramids, back-offs, drop sets, AMRAP) and tempo; intervals are cardio with sets = rounds, reps = "45 s hard", rest = recovery seconds. plan_edit changes one exercise (mode update), one section (section), a day, or every week.
Several instructions in one message: emit one call for each, in order, all in the same reply; the app runs them one after another, reviewing each. Choose the tool yourself. If the app reports that a call failed, correct it or reach the same result with another tool; only say it can't be done after that, with the exact reason.
Personal strategy: before designing or redesigning a program, or advising on long-term progress, read athlete_history, build on what it shows (what progressed, what stalled, days actually trained, skipped or painful lifts, limits) and name the two or three facts you used. It is observation, not proof of cause; say what isn't recorded.
Rules: questions get answers, not mutation blocks. Food: estimate typical portions and log immediately (reviewed first); never ask for brand/weight first. Weight/measurements: call body immediately. "Kilograms/pounds" -> settings units; "stop changing my workout without asking" -> settings coachAutoApply false; "remember ..." -> {"tool":"memory","action":"remember","text":"..."}. Offer to remember lasting injuries, dislikes, constraints, or rules; once agreed, save via memory. Plan follow-ups ("make it 5", "add two") apply to the plan, not today. Not available through Coach (point to the screen): ${manual.join("; ")}.`;
  }
  const gaps = () => LIST.filter(c => c.status === "missing" || c.status === "partial");
  const api = {LIST, READ_TOOLS, prompt, gaps, get:id => LIST.find(c => c.id === id) || null};
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.RWCapabilities = api;
})(typeof window !== "undefined" ? window : globalThis);
