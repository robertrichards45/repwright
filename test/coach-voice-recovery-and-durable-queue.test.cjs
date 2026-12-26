"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const appJs = fs.readFileSync(path.join(root, "public/app.js"), "utf8");
const liveJs = fs.readFileSync(path.join(root, "public/live-coach.js"), "utf8");

test("durable coachToolQueue persists unfinished steps, drops expired queues, and never auto-executes on restart", () => {
  const start = appJs.indexOf('const COACH_QUEUE_STORAGE_KEY="rw_coach_tool_queue_v1";');
  const end = appJs.indexOf("let coachConfirmInFlight=null;", start);
  assert.ok(start >= 0 && end > start);

  const store = new Map();
  const ctx = vm.createContext({
    Date, JSON, Array, String, Number,
    COACH_ACTION_QUEUE_MAX: 128,
    coachAskingQ: "Add cardio Saturday and change my protein goal",
    coachToolQueue: { rest: [{ tool: "nutrition", action: "set_targets", proteinGoal: 190 }], at: Date.now() },
    sessionStorage: {
      getItem: k => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, v),
      removeItem: k => store.delete(k),
    },
  });
  vm.runInContext(appJs.slice(start, end), ctx);

  // 1. Persists valid unfinished steps
  ctx.persistCoachToolQueue();
  const restored = ctx.readInterruptedCoachQueue();
  assert.ok(restored);
  assert.equal(restored.rest.length, 1);
  assert.equal(restored.rest[0].tool, "nutrition");
  assert.match(restored.originQ, /Add cardio Saturday/);

  // 2. Expired (>10 min) queue is automatically purged so abandoned work never runs
  store.set("rw_coach_tool_queue_v1", JSON.stringify({ originQ: "old", rest: [{ tool: "timer" }], at: Date.now() - 11 * 60 * 1000 }));
  assert.equal(ctx.readInterruptedCoachQueue(), null);
  assert.equal(store.has("rw_coach_tool_queue_v1"), false);

  // 3. Clearing coachToolQueue removes persisted storage
  ctx.coachToolQueue = null;
  ctx.persistCoachToolQueue();
  assert.equal(store.has("rw_coach_tool_queue_v1"), false);
});

test("Live Voice Coach runChangeTool propagates recovery metadata, enforces 2-retry budget, and tracks pendingToolReview for unified tools", () => {
  assert.match(liveJs, /if\(result\?\.pending===true\)\{current\.pendingToolReview=true;/);
  assert.match(liveJs, /current\.toolRecoveryStreak\s*=\s*\(current\.toolRecoveryStreak\s*\|\|\s*0\)\s*\+\s*1/);
  assert.match(liveJs, /if \(current\.toolRecoveryStreak <= 2\)/);
  assert.match(liveJs, /recovery_budget_exhausted/);
  assert.match(liveJs, /if\(data\.type === "input_audio_buffer\.committed"\) \{\s*current\.toolRecoveryStreak = 0;/);
});

test("coachIntentTyped gates new_split, missed, skip_day, and schedule_read behind !cloudCoachUsable() so AI Coach controls planning online", () => {
  assert.match(appJs, /if\(hit\.action==="schedule_read"&&!cloudCoachUsable\(\)\)return coachScheduleRead\(q,hit\);/);
  assert.match(appJs, /if\(hit\.action==="skip_day"&&!cloudCoachUsable\(\)\)return coachSkipDay\(q,hit\);/);
  assert.match(appJs, /if\(hit\.action==="missed"&&!cloudCoachUsable\(\)\)return coachMissedWorkout\(q\);/);
  assert.match(appJs, /if\(hit\.action==="new_split"&&!cloudCoachUsable\(\)\)return coachAsk/);
});
