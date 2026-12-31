"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const appJs = fs.readFileSync(path.join(ROOT, "public", "app.js"), "utf8");
const liveJs = fs.readFileSync(path.join(ROOT, "public", "live-coach.js"), "utf8");
const U = require("../public/coach-unified-tools.js");
const CA = require("../public/coach-actions.js");

function extractBalanced(src, startMarker, openMarker = "{", openCh = "{", closeCh = "}") {
  const start = src.indexOf(startMarker);
  assert.ok(start >= 0, `missing start marker: ${startMarker}`);
  const openPos = src.indexOf(openMarker, start);
  assert.ok(openPos >= 0, `missing opening ${openMarker} after ${startMarker}`);
  const openIdx = src.indexOf(openCh, openPos);
  assert.ok(openIdx >= 0, `missing opening ${openCh} after ${startMarker}`);
  let depth = 0, inStr = null, escaped = false, inLineComment = false, inBlockComment = false;
  for (let i = openIdx; i < src.length; i++) {
    const ch = src[i], next = src[i + 1];
    if (inLineComment) { if (ch === "\n") inLineComment = false; continue; }
    if (inBlockComment) { if (ch === "*" && next === "/") { inBlockComment = false; i++; } continue; }
    if (inStr) {
      if (escaped) { escaped = false; continue; }
      if (ch === "\\") { escaped = true; continue; }
      if (ch === inStr) inStr = null;
      continue;
    }
    if (ch === "/" && next === "/") { inLineComment = true; i++; continue; }
    if (ch === "/" && next === "*") { inBlockComment = true; i++; continue; }
    if (ch === '"' || ch === "'" || ch === "`") { inStr = ch; continue; }
    if (ch === openCh) depth++;
    else if (ch === closeCh) {
      depth--;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  throw new Error(`unclosed block for ${startMarker}`);
}

test("Live Voice beyondrep_review verifies against live spoken transcript (talk), preserves pending on mismatch, and settles on confirm/cancel", async () => {
  const execSrc = extractBalanced(appJs, "async function coachExecuteUnifiedTool(name, rawArgs = {})", ") {");
  const agreedSrc = extractBalanced(appJs, "async function coachExecuteAgreed(name,args,talk)", ") {");

  let pendingCard = { id: "card_1", title: "Save machine setup for Leg Press", status: "pending" };
  let confirmedId = null;
  let cancelledId = null;
  const CHAT = [
    // Stale text chat message from earlier (must NOT satisfy Live Voice review!)
    { role: "user", content: "yes approve it" },
    { role: "assistant", content: "Review card", change: pendingCard },
  ];

  const ctx = {
    window: { RWCoachUnifiedTools: U },
    RWCoachActions: CA,
    S: { settings: { units: "lb" } },
    CHAT,
    pendingCoachChange: () => (pendingCard.status === "pending" ? pendingCard : null),
    confirmCoachChange: async id => {
      confirmedId = id;
      pendingCard.status = "saved";
      return { ok: true };
    },
    cancelCoachChange: async id => {
      cancelledId = id;
      pendingCard.status = "cancelled";
      return { ok: true };
    },
    coachAgreed: () => false,
    coachSaveAgreed: async r => r,
    Date, Math, JSON, Object, Array, Number, String, Boolean, Set, Map, Promise,
  };
  vm.runInNewContext(`let coachVoiceTalk = null, coachExpectedReviewId = undefined;\n${execSrc}\n${agreedSrc}\nthis._agreed = coachExecuteAgreed;\nthis._setReviewId = v => { coachExpectedReviewId = v; };`, ctx);

  // 1. Live Voice with empty transcript fails closed (does NOT fall back to stale text CHAT!) and stays pending:true
  const emptyVoice = await ctx._agreed("beyondrep_review", { decision: "confirm", agreed: "yes approve it" }, []);
  assert.equal(emptyVoice.ok, false);
  assert.equal(emptyVoice.saved, false);
  assert.equal(emptyVoice.pending, true);
  assert.equal(confirmedId, null);

  // 2. Live Voice with non-matching spoken words fails closed and keeps pending:true
  const mismatchVoice = await ctx._agreed("beyondrep_review", { decision: "confirm", agreed: "yes approve it" }, [
    { role: "user", content: "hmm what do you think" },
  ]);
  assert.equal(mismatchVoice.ok, false);
  assert.equal(mismatchVoice.pending, true);
  assert.equal(confirmedId, null);

  // 2b. Bound reviewId mismatch rejects both confirm and cancel if the waiting card was replaced (Codex P1)
  ctx._setReviewId("card_old");
  const replacedConfirm = await ctx._agreed("beyondrep_review", { decision: "confirm", agreed: "yeah go ahead" }, [
    { role: "user", content: "yeah go ahead" },
  ]);
  assert.equal(replacedConfirm.ok, false);
  assert.equal(replacedConfirm.saved, false);
  assert.match(replacedConfirm.text, /review changed/i);
  assert.equal(confirmedId, null);
  const replacedCancel = await ctx._agreed("beyondrep_review", { decision: "cancel", agreed: "cancel that" }, [
    { role: "user", content: "cancel that" },
  ]);
  assert.equal(replacedCancel.ok, false);
  assert.equal(replacedCancel.saved, false);
  assert.equal(cancelledId, null);
  ctx._setReviewId("card_1");

  // 3. Live Voice with matching spoken approval and matching reviewId confirms the waiting card
  const okConfirm = await ctx._agreed("beyondrep_review", { decision: "confirm", agreed: "yeah go ahead" }, [
    { role: "user", content: "yeah go ahead and save it" },
  ]);
  assert.equal(okConfirm.ok, true);
  assert.equal(okConfirm.saved, true);
  assert.equal(okConfirm.pending, false);
  assert.equal(confirmedId, "card_1");

  // 4. Live Voice cancel cleanly cancels a waiting card and returns pending:false
  pendingCard.status = "pending";
  const okCancel = await ctx._agreed("beyondrep_review", { decision: "cancel", agreed: "cancel that" }, [
    { role: "user", content: "actually cancel that" },
  ]);
  assert.equal(okCancel.ok, true);
  assert.equal(okCancel.saved, false);
  assert.equal(okCancel.pending, false);
  assert.equal(cancelledId, "card_1");

  // 5. Live Coach queue/drain/settle wiring unblocks beyondrep_review, binds proposal.reviewId, and settles pendingToolReview
  assert.match(liveJs, /isReviewVoiceTool\s*=\s*name\s*=>\s*name\s*===\s*"beyondrep_confirm"\s*\|\|\s*name\s*===\s*"beyondrep_review"/);
  assert.match(liveJs, /pendingToolReview&&job\.data\.name!=="beyondrep_confirm"&&!isReadOnlyVoiceTool\(job\.data\.name\)&&job\.data\.name!=="beyondrep_review"/);
  assert.match(liveJs, /else if\(onUnifiedTool&&data\.name==="beyondrep_review"\)/);
  assert.match(liveJs, /if\(getReviewId && \(getReviewId\(\)\?\?null\)!==\(proposal\.reviewId\?\?null\)\)/);
  assert.match(liveJs, /if\(isReviewVoiceTool\(data\.name\)\)\{\s*if\(current\.pendingToolReview\)settleVoiceReview\(current,result\);/);
  assert.match(liveJs, /!isReviewVoiceTool\(data\.name\)/);
});

test("COACH_READS.exercise and COACH_READS.history resolve custom exercises and surface setup, pinnedNotes, favorite, and customName", () => {
  const readsSrc = extractBalanced(appJs, "const COACH_READS={", "{");
  const EX = [
    { id: "leg_press", n: "Leg Press", m: "quads", e: "mc" },
    { id: "cx_belt_squat", n: "Pit Shark Belt Squat", m: "quads", e: "mc", custom: true },
  ];
  const now = Date.parse("2026-12-30T15:00:00Z");
  const SESS = [
    {
      id: "sess_1",
      start: now - 864e5,
      end: now - 864e5 + 3600e3,
      name: "Lower A",
      exercises: [
        {
          exId: "cx_belt_squat",
          name: "Pit Shark Belt Squat",
          kind: "strength",
          sets: [{ w: "225", u: "lb", r: "8", done: true }],
        },
      ],
    },
  ];
  const S = {
    settings: { units: "lb" },
    exSetup: { cx_belt_squat: { seat: "hole 3", grip: "", attachment: "belt", note: "wide stance", step: 10, stepUnit: "lb" } },
    notes: {
      cx_belt_squat: [
        { id: "n1", text: "Pause 1s at bottom", pinned: true, at: now, src: "coach" },
        { id: "n2", text: "Old unpinned note", pinned: false, at: now - 1000, src: "manual" },
      ],
    },
    favorites: ["cx_belt_squat"],
    exerciseNames: { cx_belt_squat: "Belt Squat" },
  };

  const ctx = {
    RWCoachActions: CA,
    S,
    SESS,
    EX,
    KG: 0.45359237,
    // Production parity: coachKnownExercises excludes custom; coachSwapLibrary includes them
    coachKnownExercises: () => EX.filter(x => !x.custom),
    coachSwapLibrary: () => [...EX.filter(x => !x.custom), ...EX.filter(x => x.custom)],
    ymd: d => d.toISOString().slice(0, 10),
    e1rm: (w, r) => w * (1 + r / 30),
    coachReadDistance: () => "",
    recordedLoadBasis: () => "total",
    Date: class extends Date { static now() { return now; } },
    Math, JSON, Object, Array, Number, String, Boolean, Set, Map,
  };
  vm.runInNewContext(`${readsSrc}\nthis._reads = COACH_READS;`, ctx);

  // 1. COACH_READS.exercise resolves custom exercise and surfaces setup, pinnedNotes (only pinned), favorite, customName, custom
  const exRead = JSON.parse(JSON.stringify(ctx._reads.exercise({ exercise: "Pit Shark Belt Squat" })));
  assert.equal(exRead.exercise, "Pit Shark Belt Squat");
  assert.equal(exRead.custom, true);
  assert.equal(exRead.customName, "Belt Squat");
  assert.equal(exRead.favorite, true);
  assert.deepEqual(exRead.setup, { seat: "hole 3", attachment: "belt", note: "wide stance", step: 10, stepUnit: "lb" });
  assert.deepEqual(exRead.pinnedNotes, ["Pause 1s at bottom"]);
  assert.equal(exRead.sessions.length, 1);

  // 2. COACH_READS.history filters cleanly by custom exercise
  const histRead = JSON.parse(JSON.stringify(ctx._reads.history({ exercise: "Pit Shark Belt Squat", days: 30 })));
  assert.ok(Array.isArray(histRead) && histRead.length === 1);
  assert.equal(histRead[0].exercises[0].name, "Pit Shark Belt Squat");
});

test("beyondrep_profile favoriteExercise and eventGoal resolve saved custom exercises and reject reference exercises", async () => {
  const execSrc = extractBalanced(appJs, "async function coachExecuteUnifiedTool(name, rawArgs = {})", ") {");
  const EX = [
    { id: "cx_belt_squat", n: "Pit Shark Belt Squat", m: "quads", e: "mc", custom: true },
    { id: "ref_squat", n: "Reference Squat", m: "quads", e: "bb", reference: true },
  ];
  const S = { settings: { units: "lb" }, favorites: [], profile: {} };
  const stored = { state: JSON.parse(JSON.stringify(S)) };
  const ctx = {
    window: { RWCoachUnifiedTools: U },
    RWCoachActions: CA,
    S,
    EX,
    CHAT: [],
    coachKnownExercises: () => EX.filter(x => !x.custom),
    coachSwapLibrary: () => [...EX.filter(x => !x.custom), ...EX.filter(x => x.custom)],
    render: () => {},
    saveState: async () => { stored.state = JSON.parse(JSON.stringify(S)); },
    RWDB: { get: async (_st, k) => (k === "state" ? JSON.parse(JSON.stringify(stored.state)) : null) },
    Date, Math, JSON, Object, Array, Number, String, Boolean, Set, Map, Promise,
  };
  vm.runInNewContext(`${execSrc}\nthis._exec = coachExecuteUnifiedTool;`, ctx);

  const favCustom = await ctx._exec("beyondrep_profile", {
    favoriteExercise: { exercise: "Pit Shark Belt Squat", favorite: true },
  });
  assert.equal(favCustom.ok, true);
  assert.equal(favCustom.saved, true);
  assert.ok(S.favorites.includes("cx_belt_squat"));

  const favRef = await ctx._exec("beyondrep_profile", {
    favoriteExercise: { exercise: "Reference Squat", favorite: true },
  });
  assert.equal(favRef.ok, false);
});
