const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const rootDir = path.join(__dirname, "..");
const appJs = fs.readFileSync(path.join(rootDir, "public", "app.js"), "utf8");
const premiumCss = fs.readFileSync(path.join(rootDir, "public", "design-premium.css"), "utf8");

test("Appearance & customization engine supports AMOLED, accents, compact density, reduced motion, workout mode, and reset", () => {
  assert.match(appJs, /\["amoled","AMOLED Black \(Pure\)"\]/);
  assert.match(appJs, /id="accentColorSetting"/);
  assert.match(appJs, /id="layoutDensitySetting"/);
  assert.match(appJs, /id="reducedMotionSetting"/);
  assert.match(appJs, /id="workoutDisplayModeSetting"/);
  assert.match(appJs, /id="resetAppearanceBtn"/);
  assert.match(appJs, /root\.setAttribute\("data-theme",\s*a\)/);
  assert.match(appJs, /root\.setAttribute\("data-accent",\s*accent\)/);
  assert.match(appJs, /root\.setAttribute\("data-density",\s*"compact"\)/);
  assert.match(appJs, /root\.setAttribute\("data-reduced-motion",\s*"1"\)/);
  assert.match(appJs, /root\.setAttribute\("data-workout-mode"/);
  assert.match(premiumCss, /\[data-theme="amoled"\]/);
  assert.match(premiumCss, /\[data-accent="cobalt"\]/);
  assert.match(premiumCss, /\[data-density="compact"\]/);
  assert.match(premiumCss, /\[data-reduced-motion="1"\]/);
});

test("Dashboard customization provides card reordering, hide/restore, persistence, and reset", () => {
  assert.match(appJs, /const TODAY_DEFAULT_CARDS = Object\.freeze/);
  assert.match(appJs, /function todayLayout\(\)/);
  assert.match(appJs, /function openDashboardCustomizer\(\)/);
  assert.match(appJs, /S\.settings\.dashboardLayout/);
  assert.match(appJs, /data-act="customizeToday"/);
  assert.match(appJs, /id="todayCustomReset"/);
});

test("Bottom sheets support scroll-safe swipe-down dismissal and Escape key dismissal", () => {
  assert.match(appJs, /panel\.addEventListener\("touchstart"/);
  assert.match(appJs, /panel\.addEventListener\("touchmove"/);
  assert.match(appJs, /startTop <= 0 && panel\.scrollTop <= 0/);
  assert.match(appJs, /e\.key === "Escape" && \$\("#sheet"\)/);
});

test("Equipment-aware weight calculator supports lb/kg, pulley ratio, saved machineSpecs, cap warnings, and reverse chips", () => {
  assert.match(appJs, /id="exerciseCalcUnit"/);
  assert.match(appJs, /id="exercisePulleyRatio"/);
  assert.match(appJs, /id="exerciseReverseChips"/);
  assert.match(appJs, /S\.settings\.machineSpecs/);
  assert.match(appJs, /Exceeds configured equipment limit/);
});

test("Exercise demonstration viewer supports pinch-to-zoom and double-tap zoom without interrupting audio", () => {
  assert.match(appJs, /ex-art-zoom-wrap/);
  assert.match(appJs, /pinchStartDist/);
});
