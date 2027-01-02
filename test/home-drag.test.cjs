// Behavioral tests for click-and-drag Home (#today) screen organization (desktop mouse,
// touch long-press, Organize Home grips, Customize Today grips, rollback on cancel/save failure,
// and Coach structured dashboardLayout primaryOrder parity).
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const U = require("../public/coach-unified-tools.js");

const src = fs.readFileSync(require.resolve("../public/app.js"), "utf8");
const logic = src.slice(src.indexOf("const TODAY_PRIMARY_CARDS ="), src.indexOf("// Drag the middle tabs"));

function createHarness(initialLayout) {
  const S = { settings: initialLayout ? { dashboardLayout: initialLayout } : {} };
  let saves = 0, fail = false, renders = 0;
  const esc = v => String(v ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const api = Function(
    "S", "saveState", "warnSave", "render", "esc",
    logic + "; return { todayLayout, mergeVisibleTodayOrder, tagTodayCard, bindHomeCardDrag, saveDraggedTodayLayout, setOrganize: v => { todayOrganizeMode = v; } };"
  )(
    S,
    async () => { if (fail) throw new Error("offline"); saves++; },
    () => {},
    () => { renders++; },
    esc
  );
  return { S, api, getSaves: () => saves, getRenders: () => renders, setFail: v => { fail = v; } };
}

test("mergeVisibleTodayOrder reorders visible cards while preserving hidden/empty card positions", () => {
  const { api } = createHarness();
  const full = ["recovery", "travel", "reminders", "body", "nutrition", "goals", "phases", "progress"];
  // Suppose only recovery, reminders, and progress are visible; user drags progress above recovery
  const merged = api.mergeVisibleTodayOrder(full, ["progress", "recovery", "reminders"]);
  assert.deepEqual(merged, ["progress", "travel", "recovery", "body", "nutrition", "goals", "phases", "reminders"]);
});

test("bindHomeCardDrag supports mouse drag, touch long-press, Organize grip drag, interactive guard, cancel, and save rollback", async () => {
  const h = createHarness({
    order: ["recovery", "travel", "reminders", "body", "nutrition", "goals", "phases", "progress"],
    hidden: ["nutrition", "phases"],
    primaryOrder: ["workout", "coach"],
  });
  const handlers = {};
  const makeRow = (key, idx, height = 100) => ({
    style: { cssText: "" },
    isConnected: true,
    dataset: { todayCard: key },
    classList: { add() {}, remove() {} },
    closest(sel) {
      if (sel === "[data-today-card]") return this;
      return null;
    },
    getBoundingClientRect: () => ({ left: 0, top: idx * 120, width: 320, height }),
    setPointerCapture() {},
    hasPointerCapture: () => false,
    releasePointerCapture() {},
  });
  const rows = [makeRow("recovery", 0), makeRow("travel", 1, 0), makeRow("reminders", 2), makeRow("progress", 3)];
  const root = {
    isConnected: true,
    querySelectorAll: () => rows,
    addEventListener: (type, fn) => { handlers[type] = fn; },
  };
  h.api.bindHomeCardDrag(root, {
    selector: "[data-today-card]",
    attr: "todayCard",
    gripSelector: "[data-home-grip]",
    gripOnly: false,
    getKeys: () => h.api.todayLayout().order,
    commit: next => h.api.saveDraggedTodayLayout("secondary", next),
  });

  // 1. Clicking an interactive button inside a card must NOT start a drag
  const buttonTarget = {
    closest(sel) {
      if (sel.includes("button")) return {};
      if (sel === "[data-today-card]") return rows[0];
      return null;
    },
  };
  handlers.pointerdown({ isPrimary: true, button: 0, pointerId: 1, pointerType: "mouse", clientX: 20, clientY: 20, target: buttonTarget });
  handlers.pointermove({ isPrimary: true, button: 0, pointerId: 1, pointerType: "mouse", clientX: 20, clientY: 380, target: buttonTarget });
  handlers.pointerup({ isPrimary: true, button: 0, pointerId: 1, pointerType: "mouse", clientX: 20, clientY: 380, target: buttonTarget });
  await Promise.resolve();
  assert.equal(h.getSaves(), 0, "button click must not trigger card drag");

  // 2. Cancelled drag must not save
  const dragCard = async (row, toY, end = "pointerup", pointerType = "mouse", onGrip = false) => {
    const startY = row.getBoundingClientRect().top + 20;
    const target = {
      closest(sel) {
        if (onGrip && sel.includes("grip")) return {};
        if (sel === "[data-today-card]") return row;
        return null;
      },
    };
    const ev = { isPrimary: true, button: 0, pointerId: 2, pointerType, clientX: 20, clientY: startY, target };
    handlers.pointerdown(ev);
    if (pointerType === "touch" && !onGrip) await new Promise(r => setTimeout(r, 370));
    handlers.pointermove({ ...ev, clientY: toY });
    handlers[end]({ ...ev, clientY: toY });
    await Promise.resolve();
  };

  await dragCard(rows[0], 380, "pointercancel", "mouse");
  assert.equal(h.getSaves(), 0);

  // 3. Mouse drag moves recovery below progress (skipping zero-height travel) and persists
  await dragCard(rows[0], 380, "pointerup", "mouse");
  assert.equal(h.getSaves(), 1);
  assert.deepEqual(
    h.S.settings.dashboardLayout.order,
    ["reminders", "travel", "progress", "body", "nutrition", "goals", "phases", "recovery"]
  );

  // 4. Touch drag on [data-home-grip] activates immediately (no 350ms wait)
  await dragCard(rows[3], 20, "pointerup", "touch", true);
  assert.equal(h.getSaves(), 2);

  // 5. Save failure rolls back S.settings.dashboardLayout cleanly
  const beforeFail = JSON.stringify(h.S.settings.dashboardLayout);
  h.setFail(true);
  await dragCard(rows[2], 380, "pointerup", "mouse");
  await new Promise(setImmediate);
  assert.equal(JSON.stringify(h.S.settings.dashboardLayout), beforeFail, "failed save must roll back dashboardLayout");
});

test("primary Home cards (workout and coach) reorder cleanly via saveDraggedTodayLayout and Coach dashboardLayout setting", async () => {
  const h = createHarness();
  assert.deepEqual(h.api.todayLayout().primaryOrder, ["workout", "coach"]);

  await h.api.saveDraggedTodayLayout("primary", ["coach", "workout"]);
  assert.equal(h.getSaves(), 1);
  assert.deepEqual(h.S.settings.dashboardLayout.primaryOrder, ["coach", "workout"]);
  assert.deepEqual(h.api.todayLayout().primaryOrder, ["coach", "workout"]);

  // Coach structured tool supports primaryOrder and rejects invalid top card ids
  const valid = U.checkSetting("dashboardLayout", {
    order: ["progress", "recovery"],
    hidden: ["travel"],
    primaryOrder: ["coach", "workout"],
  });
  assert.equal(valid.ok, true);
  assert.deepEqual(valid.value.primaryOrder, ["coach", "workout"]);
  assert.deepEqual(valid.value.order.slice(0, 2), ["progress", "recovery"]);

  const invalid = U.checkSetting("dashboardLayout", {
    order: ["progress"],
    hidden: [],
    primaryOrder: ["invalid_card"],
  });
  assert.equal(invalid.ok, false);
});

test("tagTodayCard does not inject drag bar into empty reminder/goal host divs", () => {
  const h = createHarness();
  h.api.setOrganize(true);
  const emptyHost = h.api.tagTodayCard("goals", '<div id="fitnessGoalToday"></div>', "data-today-card", "Fitness goals");
  assert.equal(emptyHost.includes("today-drag-bar"), false, "empty host must stay :empty");
  assert.match(emptyHost, /data-today-card="goals"/);

  const filledCard = h.api.tagTodayCard("progress", '<section class="fp-card"><h3>Progress</h3></section>', "data-today-card", "Training this week");
  assert.match(filledCard, /data-today-card="progress"/);
  assert.match(filledCard, /data-home-grip="progress"/);
});

test("long-press drag prevents native touchmove scrolling only once active, and customizer grips opt out of sheet swipe dismissal", async () => {
  const h = createHarness();
  const handlers = {};
  const row = {
    style: { cssText: "" },
    isConnected: true,
    dataset: { todayCard: "recovery" },
    classList: { add() {}, remove() {} },
    closest(sel) { return sel === "[data-today-card]" ? this : null; },
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 320, height: 100 }),
    setPointerCapture() {},
    hasPointerCapture: () => false,
    releasePointerCapture() {},
  };
  const row2 = { ...row, dataset: { todayCard: "progress" }, getBoundingClientRect: () => ({ left: 0, top: 120, width: 320, height: 100 }) };
  const root = {
    isConnected: true,
    querySelectorAll: () => [row, row2],
    addEventListener: (type, fn, opts) => { handlers[type] = { fn, opts }; },
  };
  h.api.bindHomeCardDrag(root, {
    selector: "[data-today-card]",
    attr: "todayCard",
    gripSelector: "[data-home-grip]",
    gripOnly: false,
    getKeys: () => h.api.todayLayout().order,
    commit: () => {},
  });
  assert.equal(handlers.touchmove?.opts?.passive, false, "touchmove listener must be non-passive");

  // Before activation, touchmove must NOT prevent default scrolling
  let preventedBefore = false;
  handlers.pointerdown.fn({ isPrimary: true, button: 0, pointerId: 9, pointerType: "touch", clientX: 20, clientY: 20, target: row });
  handlers.touchmove.fn({ cancelable: true, preventDefault() { preventedBefore = true; } });
  assert.equal(preventedBefore, false, "normal scroll before 350ms hold must not be blocked");

  // Once 350ms hold activates, touchmove MUST prevent native scrolling
  await new Promise(r => setTimeout(r, 370));
  let preventedAfter = false;
  handlers.touchmove.fn({ cancelable: true, preventDefault() { preventedAfter = true; } });
  assert.equal(preventedAfter, true, "active long-press drag must prevent native touchmove scrolling");
  handlers.pointercancel.fn({ pointerId: 9 });

  // Customize Today sheet lists and grips must declare data-no-swipe so dragging down never dismisses the sheet
  const custStart = src.indexOf("function openDashboardCustomizer()");
  const custEnd = src.indexOf("VIEWS.today =");
  const custSrc = src.slice(custStart, custEnd);
  assert.match(custSrc, /id="todayPrimaryList"[^>]*data-no-swipe/);
  assert.match(custSrc, /id="todayCustomList"[^>]*data-no-swipe/);
  assert.match(custSrc, /data-dash-grip\s+data-no-swipe/);
});

test("unified 2D Home drag lets any card (including steps and progress) move across primary and secondary columns", async () => {
  const h = createHarness();
  const handlers = {};
  const makeCard = (key, left, top) => {
    const classes = new Set();
    return {
      style: { cssText: "" },
      isConnected: true,
      dataset: { todayCard: key },
      classList: {
        add: c => classes.add(c),
        remove: c => classes.delete(c),
        toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)),
        has: c => classes.has(c),
      },
      closest(sel) { return sel === "[data-today-card]" ? this : null; },
      getBoundingClientRect: () => ({ left, top, width: 340, height: 120 }),
      setPointerCapture() {},
      hasPointerCapture: () => false,
      releasePointerCapture() {},
    };
  };
  // 2-column desktop layout: workout & coach on left (x=20), steps & progress on right (x=400)
  const rows = [
    makeCard("workout", 20, 20),
    makeCard("coach", 20, 160),
    makeCard("steps", 400, 20),
    makeCard("progress", 400, 160),
  ];
  const root = {
    isConnected: true,
    querySelectorAll: () => rows,
    addEventListener: (type, fn) => { handlers[type] = fn; },
  };
  h.api.bindHomeCardDrag(root, {
    selector: "[data-today-card]",
    attr: "todayCard",
    gripSelector: "[data-home-grip]",
    gripOnly: false,
    getKeys: () => h.api.todayLayout().allOrder,
    commit: next => h.api.saveDraggedTodayLayout("all", next),
  });

  // Drag progress (right column, bottom) diagonally onto workout (left column, top)
  handlers.pointerdown({ isPrimary: true, button: 0, pointerId: 7, pointerType: "mouse", clientX: 500, clientY: 220, target: rows[3] });
  handlers.pointermove({ isPrimary: true, button: 0, pointerId: 7, pointerType: "mouse", clientX: 120, clientY: 70, target: rows[3] });
  assert.equal(rows[0].classList.has("today-drop-target"), true, "destination card in left column must highlight as drop target");
  handlers.pointerup({ isPrimary: true, button: 0, pointerId: 7, pointerType: "mouse", clientX: 120, clientY: 70, target: rows[3] });
  await Promise.resolve();

  assert.equal(h.getSaves(), 1);
  const all = h.api.todayLayout().allOrder;
  assert.ok(all.indexOf("progress") < all.indexOf("workout"), "progress must now sit before workout across the unified Home layout");
  assert.equal(h.S.settings.dashboardLayout.order[0], "progress", "secondary order stays synced");

  // Coach structured setting validates allOrder too
  const coachAll = U.checkSetting("dashboardLayout", {
    order: ["progress", "recovery"],
    hidden: ["travel"],
    allOrder: ["steps", "progress", "workout", "coach"],
  });
  assert.equal(coachAll.ok, true);
  assert.deepEqual(coachAll.value.allOrder.slice(0, 4), ["steps", "progress", "workout", "coach"]);
});



test("hiding and restoring a card preserves the full cross-column drag order", () => {
  const { S, api } = createHarness({ allOrder: ["progress", "workout", "coach", "steps"], hidden: [] });
  const before = api.todayLayout().allOrder;
  const start = src.indexOf('dlg.addEventListener("change"', src.indexOf("function openDashboardCustomizer"));
  const end = src.indexOf('dlg.addEventListener("click"', start);
  let change;
  Function("S", "saveState", "render", "dlg", logic + "\n" + src.slice(start, end))(
    S, async () => {}, () => {}, { addEventListener: (_, cb) => { change = cb; } }
  );
  for (const checked of [false, true]) {
    change({ target: { dataset: { dashVis: "progress" }, checked } });
    assert.equal(api.todayLayout().hidden.includes("progress"), !checked);
    assert.deepEqual(api.todayLayout().allOrder, before);
  }
});

test("late goal and reminder cards keep their positions before Workout and Coach", () => {
  const { api } = createHarness({allOrder: ["goals", "workout", "reminders", "coach", "progress"]});
  const start = src.indexOf("const splitCards = (cardMap");
  const end = src.indexOf("if (imp && !SESS.length", start);
  const split = Function("S", "layout", "esc", logic + "\nconst allLabels = {};\n" + src.slice(start, end) + ";return splitCards;")(
    {settings:{}}, api.todayLayout(), String
  );
  const parts = split({
    goals: '<div id="fitnessGoalToday"></div>', reminders: '<div id="workoutReminderHost"></div>',
    workout: "<section>Workout</section>", coach: "<section>Coach</section>", progress: "<section>Progress</section>"
  });
  const cards = [...(parts.primary + parts.secondary).matchAll(/data-today-card="([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(cards, ["goals", "workout", "reminders", "coach", "progress"]);
});
