const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const rootDir = path.join(__dirname, "..");
const htmlSrc = fs.readFileSync(path.join(rootDir, "public", "index.html"), "utf8");
const appSrc = fs.readFileSync(path.join(rootDir, "public", "app.js"), "utf8");

test("Closed-screen iPhone Duo CSS compacts header, cards, timed-exercise #intervalTimer, sheets, and inline art", () => {
  assert.ok(htmlSrc.includes(".train-dock #timer,.train-dock #intervalTimer"), "Both #timer and #intervalTimer must compact on closed Duo");
  assert.ok(htmlSrc.includes("@media(max-width:540px) and (max-height:740px)"), "Missing closed-screen adaptive media query");
  assert.ok(htmlSrc.includes(".logger .exc .ex-art,.logger .exc .guide-fig{display:none}"), "Inline decorative art must hide in closed-screen workout mode");
  assert.ok(htmlSrc.includes(".train-focus-bar{display:flex"), "Focus bar must display on closed screens");
  assert.ok(htmlSrc.includes("max-height:min(92dvh,calc(100dvh - 12px))"), "Sheets must fit short closed-screen viewports");
});

test("Train view provides compact Workout Focus Bar with Prev/Next/List/Demo and resize scroll-anchor preservation", () => {
  assert.ok(appSrc.includes("function renderTrainFocusBar(A, next)"));
  assert.ok(appSrc.includes('case "trainJump":'));
  assert.ok(appSrc.includes('case "trainExercisePicker":'));
  assert.ok(appSrc.includes('window.addEventListener("resize"'));
  assert.ok(appSrc.includes("rememberTrainViewport"));
});
