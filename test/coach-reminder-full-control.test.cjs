const test = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");

const root = path.join(__dirname, "..");
const appSrc = fs.readFileSync(path.join(root, "public/app.js"), "utf8");
const U = require("../public/coach-unified-tools.js");
const R = require("../public/workout-reminders.js");

function sliceBetween(src, startMarker, endMarker) {
  const s = src.indexOf(startMarker);
  const e = src.indexOf(endMarker, s);
  assert.ok(s >= 0, `missing start marker: ${startMarker}`);
  assert.ok(e > s, `missing end marker: ${endMarker}`);
  return src.slice(s, e);
}

test("beyondrep_reminders validates quiet hours, pause_until, tone, mode/rotation, snooze, skip_today, and list_presets", () => {
  assert.equal(U.validateToolCall("beyondrep_reminders", { action: "set_quiet_hours", quietFrom: "22:00", quietUntil: "07:00" }).ok, true);
  assert.equal(U.validateToolCall("beyondrep_reminders", { action: "set_quiet_hours", quietFrom: "22:00" }).ok, false);
  assert.equal(U.validateToolCall("beyondrep_reminders", { action: "set_quiet_hours", quietFrom: "22:00", quietUntil: "22:00" }).ok, false);
  assert.equal(U.validateToolCall("beyondrep_reminders", { action: "set_quiet_hours" }).call.quietFrom, "");

  assert.equal(U.validateToolCall("beyondrep_reminders", { action: "pause_until", pauseThrough: "2027-01-15" }).ok, true);
  assert.equal(U.validateToolCall("beyondrep_reminders", { action: "pause_until", pauseThrough: "2027-02-30" }).ok, false);
  assert.equal(U.validateToolCall("beyondrep_reminders", { action: "pause_until" }).call.pauseThrough, "");

  assert.equal(U.validateToolCall("beyondrep_reminders", { action: "set_tone", tone: "gentle" }).ok, true);
  assert.equal(U.validateToolCall("beyondrep_reminders", { action: "set_tone", tone: "shouting" }).ok, false);
  assert.equal(U.validateToolCall("beyondrep_reminders", { action: "set_tone" }).ok, false);

  assert.equal(U.validateToolCall("beyondrep_reminders", { action: "set_mode", mode: "program" }).ok, true);
  assert.equal(U.validateToolCall("beyondrep_reminders", { action: "set_mode", mode: "rotation", rotationAnchor: "2027-01-01", rotationPattern: "train x4, rest x3" }).ok, true);
  assert.equal(U.validateToolCall("beyondrep_reminders", { action: "set_mode", mode: "rotation" }).ok, false);

  assert.equal(U.validateToolCall("beyondrep_reminders", { action: "snooze" }).ok, true);
  assert.equal(U.validateToolCall("beyondrep_reminders", { action: "skip_today" }).ok, true);
  assert.equal(U.validateToolCall("beyondrep_reminders", { action: "list_presets" }).ok, true);
});

test("beyondrep_reminders executes quiet hours, pause_until, tone, rotation mode, snooze/skip, and list_presets with readback verification", async () => {
  let stored = { settings: R.normalize({ ...R.defaults, enabled: true }), action: null };
  let dropWrite = false, nativeSyncs = 0, dueNow = null;
  const ctx = vm.createContext({
    Date, Math, Number, String, Array, Object, JSON, Promise, Set, Map, RegExp, Error,
    window: { RWCoachUnifiedTools: U },
    RWWorkoutReminders: R,
    S: { settings: {} }, CHAT: [], ACTIVE: null,
    workoutReminders: stored,
    workoutReminderPresets: { presets: [{ name: "Night Shift", schedule: { mode: "custom", days: [1, 3, 5], start: "21:00", end: "02:00", quietFrom: "", quietUntil: "" } }] },
    workoutReminderDue: () => dueNow,
    syncNativeWorkoutReminders: () => { nativeSyncs++; },
    render: () => {},
    pendingCoachChange: () => null,
    RWDB: {
      compareAndPutWorkoutReminders: async (expected, next) => {
        if (JSON.stringify(stored) !== expected) return false;
        if (!dropWrite) stored = JSON.parse(JSON.stringify(next));
        return true;
      },
      get: async (_s, key) => (key === "workoutReminders" ? stored : null),
    },
  });
  vm.runInContext(sliceBetween(appSrc, "async function coachExecuteUnifiedTool(", "const COACH_READS"), ctx);

  // List presets without mutating active reminder
  const presets = await ctx.coachExecuteUnifiedTool("reminders", { action: "list_presets" });
  assert.equal(presets.ok, true);
  assert.equal(presets.saved, false);
  assert.match(presets.text, /Night Shift/);

  // Quiet hours + readback fail-closed check
  dropWrite = true;
  const failedQuiet = await ctx.coachExecuteUnifiedTool("reminders", { action: "set_quiet_hours", quietFrom: "22:00", quietUntil: "07:00" });
  assert.equal(failedQuiet.ok, false);
  assert.equal(ctx.workoutReminders.settings.quietFrom, "");

  dropWrite = false;
  const quiet = await ctx.coachExecuteUnifiedTool("reminders", { action: "set_quiet_hours", quietFrom: "22:00", quietUntil: "07:00" });
  assert.equal(quiet.ok, true);
  assert.equal(quiet.saved, true);
  assert.match(quiet.text, /quiet 22:00–07:00/);
  assert.equal(nativeSyncs, 1);

  // Pause through date + tone
  const paused = await ctx.coachExecuteUnifiedTool("reminders", { action: "pause_until", pauseThrough: "2027-01-15" });
  assert.equal(paused.ok, true);
  assert.equal(ctx.workoutReminders.settings.pauseThrough, "2027-01-15");

  const tone = await ctx.coachExecuteUnifiedTool("reminders", { action: "set_tone", tone: "gentle" });
  assert.equal(tone.ok, true);
  assert.equal(ctx.workoutReminders.settings.tone, "gentle");

  // Rotation mode
  const rot = await ctx.coachExecuteUnifiedTool("reminders", { action: "set_mode", mode: "rotation", rotationAnchor: "2027-01-01", rotationPattern: "train x4, rest x3" });
  assert.equal(rot.ok, true);
  assert.equal(ctx.workoutReminders.settings.mode, "rotation");
  assert.equal(ctx.workoutReminders.settings.rotation.anchor, "2027-01-01");

  // Snooze when not due fails cleanly; snooze & skip when due succeed and sync native notifications
  const notDue = await ctx.coachExecuteUnifiedTool("reminders", { action: "snooze" });
  assert.equal(notDue.ok, false);

  dueNow = { scheduled: "2027-01-02", canSnooze: true, snoozeMinutes: 30, used: 0 };
  const snoozed = await ctx.coachExecuteUnifiedTool("reminders", { action: "snooze" });
  assert.equal(snoozed.ok, true);
  assert.equal(snoozed.saved, true);
  assert.equal(ctx.workoutReminders.action.used, 1);

  const skipped = await ctx.coachExecuteUnifiedTool("reminders", { action: "skip_today" });
  assert.equal(skipped.ok, true);
  assert.equal(ctx.workoutReminders.action.skipped, true);
  assert.ok(nativeSyncs >= 6);
});
