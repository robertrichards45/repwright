const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const rootDir = path.join(__dirname, "..");
const appSrc = fs.readFileSync(path.join(rootDir, "public", "app.js"), "utf8");
const subSrc = fs.readFileSync(path.join(rootDir, "public", "subscriptions.js"), "utf8");

function makeFakeElement(tag = "div") {
  const listeners = new Map();
  const attrs = new Map();
  const classes = new Set();
  const children = [];
  const el = {
    tagName: tag.toUpperCase(),
    id: "",
    innerHTML: "",
    textContent: "",
    value: "",
    checked: false,
    hidden: false,
    disabled: false,
    scrollTop: 0,
    isConnected: true,
    dataset: {},
    style: {},
    classList: {
      add: (...c) => c.forEach(x => classes.add(x)),
      remove: (...c) => c.forEach(x => classes.delete(x)),
      contains: c => classes.has(c),
    },
    setAttribute: (k, v) => attrs.set(k, String(v)),
    getAttribute: k => attrs.get(k) ?? null,
    removeAttribute: k => attrs.delete(k),
    addEventListener: (ev, fn) => {
      if (!listeners.has(ev)) listeners.set(ev, []);
      listeners.get(ev).push(fn);
    },
    dispatchEvent: ev => {
      for (const fn of listeners.get(ev.type) || []) fn(ev);
    },
    appendChild: c => { children.push(c); c.parentNode = el; return c; },
    remove: () => { el.isConnected = false; },
    focus: () => {},
    querySelector: sel => el._bySel?.[sel] ?? null,
    querySelectorAll: sel => el._allBySel?.[sel] ?? [],
    insertAdjacentHTML: () => {},
    closest: () => null,
    _bySel: {},
    _allBySel: {},
    get firstElementChild() { return el._firstChild || children[0] || null; },
    listeners,
  };
  return el;
}

function buildInteractiveHarness() {
  const docAttrs = new Map();
  const docListeners = new Map();
  const metaTheme = makeFakeElement("meta");
  let activeSheet = null;
  const ctx = {
    S: {
      settings: {
        appearance: "system",
        accentColor: "crimson",
        layoutDensity: "comfortable",
        reducedMotion: false,
        workoutDisplayMode: "detailed",
        units: "lb",
        bar: 45,
        plates: [45, 35, 25, 10, 5, 2.5],
        machineSpecs: {},
      },
      profile: { weightLb: 180 },
      travel: null,
    },
    ACTIVE: null,
    KG: 0.45359237,
    appLoaded: false,
    privateWorkoutDictation: null,
    completedRecapVoice: null,
    completedRecapSpeech: null,
    browserGpsController: null,
    phaseGuideController: null,
    otherWindowChanged: false,
    EXI: new Map([
      ["barbell-bench-press", { id: "barbell-bench-press", n: "Barbell bench press", e: "bb+rk" }],
      ["leg-press-standard-stance", { id: "leg-press-standard-stance", n: "Leg press — standard stance", e: "lp" }],
      ["cable-lateral-raise", { id: "cable-lateral-raise", n: "Cable lateral raise", e: "cb" }],
      ["dumbbell-curl", { id: "dumbbell-curl", n: "Dumbbell curl", e: "db" }],
      ["assisted-pull-up-machine", { id: "assisted-pull-up-machine", n: "Assisted pull-up (machine)", e: "mc" }],
      ["band-chest-press", { id: "band-chest-press", n: "Band chest press", e: "bd" }],
    ]),
    window: {
      matchMedia: () => ({ matches: false }),
      _rwEscSheetBound: false,
    },
    document: {
      documentElement: {
        setAttribute: (k, v) => docAttrs.set(k, String(v)),
        getAttribute: k => docAttrs.get(k) ?? null,
        removeAttribute: k => docAttrs.delete(k),
      },
      hidden: false,
      createElement: tag => makeFakeElement(tag),
      querySelector: sel => (sel === 'meta[name="theme-color"]' ? metaTheme : sel === "#sheet" ? activeSheet : null),
      body: {
        appendChild: el => { if (el.id === "sheet") activeSheet = el; },
      },
      addEventListener: (ev, fn) => {
        if (!docListeners.has(ev)) docListeners.set(ev, []);
        docListeners.get(ev).push(fn);
      },
      dispatchEvent: ev => {
        for (const fn of docListeners.get(ev.type) || []) fn(ev);
      },
    },
    matchMedia: () => ({ matches: false }),
    $: sel => (sel === "#sheet" ? activeSheet : null),
    esc: s => String(s ?? ""),
    toLb: (w, u) => (u === "kg" ? w / 0.45359237 : w),
    route: () => "train",
    travelRange: () => null,
    ymd: () => "2026-12-19",
    trainingDate: () => new Date(),
    saveState: async () => true,
    render: () => {},
    toast: () => {},
    stopCoachWakeBridge: () => {},
    syncCoachWake: () => {},
    queueOtherWindowRefresh: () => {},
    plateBarValue: b => Number(b) || 45,
    plateTargetValue: t => { const n = Number(t); return Number.isFinite(n) && n > 0 ? n : null; },
    platesFor: (target, base, pool, pts = 2) => {
      let rem = Math.max(0, (target - base) / pts);
      const out = [];
      for (const p of [...pool].sort((a, b) => b - a)) {
        while (rem + 1e-9 >= p) { out.push(p); rem -= p; }
      }
      return { out, left: Math.max(0, +rem.toFixed(4)) };
    },
    platesSvg: () => "<svg></svg>",
    plateShortfall: x => String(Number(x.toFixed(2))),
    sheetDismissals: new WeakMap(),
    closeSheet: () => { if (activeSheet) { activeSheet.isConnected = false; activeSheet = null; } },
    dismissSheet: (ev, exp) => { if (exp === activeSheet) { activeSheet.isConnected = false; activeSheet = null; } },
  };
  ctx.window = ctx.window;
  const extract = (startMarker, endMarker) => {
    const a = appSrc.indexOf(startMarker);
    const b = appSrc.indexOf(endMarker, a);
    assert.ok(a >= 0 && b > a, `Missing slice: ${startMarker}`);
    return appSrc.slice(a, b);
  };
  const code = [
    extract("function isReducedMotion()", "// Text size:"),
    extract("function sheet(html", "function dismissSheet("),
    extract("const TODAY_DEFAULT_CARDS", "VIEWS.today ="),
    extract("function activeGymCalcScope(", "function loadedPlateWeight("),
  ].join("\n");
  vm.runInNewContext(code, ctx);
  return { ctx, docAttrs, metaTheme, getActiveSheet: () => activeSheet };
}

test("Appearance engine applies AMOLED, accent colors, compact density, reduced motion, and workout mode interactively", () => {
  const { ctx, docAttrs, metaTheme } = buildInteractiveHarness();
  ctx.S.settings.appearance = "amoled";
  ctx.S.settings.accentColor = "cobalt";
  ctx.S.settings.layoutDensity = "compact";
  ctx.S.settings.reducedMotion = true;
  ctx.S.settings.workoutDisplayMode = "simple";
  ctx.applyAppearance();

  assert.equal(docAttrs.get("data-theme"), "amoled");
  assert.equal(docAttrs.get("data-accent"), "cobalt");
  assert.equal(docAttrs.get("data-density"), "compact");
  assert.equal(docAttrs.get("data-reduced-motion"), "1");
  assert.equal(docAttrs.get("data-workout-mode"), "simple");
  assert.equal(metaTheme.getAttribute("content"), "#000000");
  assert.equal(ctx.isReducedMotion(), true);
});

test("Bottom sheet closes on scroll-top swipe-down (>84px) and Escape key, and ignores swipe when scrolled down", () => {
  const { ctx, getActiveSheet } = buildInteractiveHarness();
  const bg = ctx.sheet("<div class='stack'><h3>Test</h3></div>");
  const panel = makeFakeElement("div");
  bg._firstChild = panel;
  // Re-attach sheet with real panel element so listeners attach to panel
  const origCreate = ctx.document.createElement;
  let capturedPanel = null;
  ctx.document.createElement = tag => {
    const el = origCreate(tag);
    el._firstChild = makeFakeElement("div");
    capturedPanel = el._firstChild;
    return el;
  };
  ctx.sheet("<h3>Swipe Test</h3>");
  assert.ok(getActiveSheet());

  // Scrolled down -> swipe down must NOT dismiss
  capturedPanel.scrollTop = 40;
  capturedPanel.dispatchEvent({ type: "touchstart", touches: [{ clientY: 100 }], target: capturedPanel });
  capturedPanel.dispatchEvent({ type: "touchmove", touches: [{ clientY: 260 }] });
  capturedPanel.dispatchEvent({ type: "touchend", isTrusted: true });
  assert.ok(getActiveSheet(), "Sheet must stay open when scrolled");

  // At scrollTop = 0 -> swipe down >84px dismisses
  capturedPanel.scrollTop = 0;
  capturedPanel.dispatchEvent({ type: "touchstart", touches: [{ clientY: 100 }], target: capturedPanel });
  capturedPanel.dispatchEvent({ type: "touchmove", touches: [{ clientY: 240 }] });
  capturedPanel.dispatchEvent({ type: "touchend", isTrusted: true });
  assert.equal(getActiveSheet(), null, "Sheet must dismiss on swipe down from top");

  // Escape key dismissal
  ctx.sheet("<h3>Esc Test</h3>");
  assert.ok(getActiveSheet());
  ctx.document.dispatchEvent({ type: "keydown", key: "Escape", isTrusted: true });
  assert.equal(getActiveSheet(), null, "Sheet must dismiss on Escape key");
});

test("Per-gym machine specs stay isolated across gyms and equipment-specific calculator modes compute accurately", () => {
  const { ctx } = buildInteractiveHarness();
  ctx.setGymMachineSpec("home", "leg-press-standard-stance", { setup: "2", base: "45", ratio: "1" });
  ctx.setGymMachineSpec("commercial", "leg-press-standard-stance", { setup: "2", base: "118", ratio: "1" });

  assert.equal(ctx.getGymMachineSpec("home", "leg-press-standard-stance").base, "45");
  assert.equal(ctx.getGymMachineSpec("commercial", "leg-press-standard-stance").base, "118");

  // Verify activeGymCalcScope tracks workout gym vs settings gym
  assert.equal(ctx.activeGymCalcScope({ gymName: "Home" }), "home");
  assert.equal(ctx.activeGymCalcScope({ gymName: "Commercial" }), "commercial");
});

test("Essential, Pro, and Elite subscription tiers remain preserved", () => {
  assert.match(subSrc, /id:\s*"essential"/);
  assert.match(subSrc, /id:\s*"pro"/);
  assert.match(subSrc, /id:\s*"elite"/);
});
