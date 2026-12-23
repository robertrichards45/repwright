// Learning Center knowledge base: guides stay true to the app. Every button or label a guide names must exist in the
// app's source, every screen it links to must be a real view, every tour step must point at something, and Coach's
// help matcher answers the directive's example questions while leaving workout and training questions alone.
const test = require("node:test"), assert = require("node:assert"), fs = require("fs"), path = require("path");
const K = require("../public/learn-kb.js");
const PUB = path.join(__dirname, "../public");
const src = fs.readdirSync(PUB).filter(f => /\.(?:js|mjs)$/.test(f) && !/^learn/.test(f)).map(f => fs.readFileSync(path.join(PUB, f), "utf8")).join("\n");
const views = new Set([...src.matchAll(/VIEWS\.([a-z]+)\s*=/g)].map(m => m[1]).concat(["learn"]));

test("articles are well-formed and unique", () => {
  const ids = new Set(), cats = new Set(K.CATEGORIES.map(c => c.id));
  for (const a of K.ARTICLES) {
    assert.ok(!ids.has(a.id), a.id); ids.add(a.id);
    assert.ok(cats.has(a.cat), `${a.id}: category`);
    assert.ok(["available", "partial", "not-available"].includes(a.status), `${a.id}: status`);
    assert.ok(a.summary && a.steps.length, `${a.id}: summary and steps`);
    assert.ok(a.keywords.length >= 3, `${a.id}: searchable`);
    if (a.status !== "available" && a.status !== "not-available") assert.ok(a.limits, `${a.id}: a partial feature says what's missing`);
    if (a.needs) assert.ok(K.NEEDS_TEXT[a.needs], `${a.id}: needs`);
    assert.ok(/^\d{4}\.\d{2}\.\d{2}$/.test(a.added) && a.added <= K.KB_VERSION, `${a.id}: added version`);
  }
  for (const c of K.CATEGORIES) assert.ok(K.ARTICLES.some(a => a.cat === c.id), `${c.id} has guides`);
});

test("every label a guide names exists in the app (renaming a button must update its guide)", () => {
  for (const a of K.ARTICLES) for (const r of a.refs) assert.ok(src.includes(r), `${a.id}: "${r}" is not in public/*.js`);
});

test("every screen a guide or tour links to is a real view", () => {
  for (const a of K.ARTICLES) if (a.route) assert.ok(views.has(a.route.split("/")[0]), `${a.id}: route ${a.route}`);
  for (const [id, t] of Object.entries(K.TOURS)) {
    assert.ok(t.steps.length && t.version >= 1, id);
    for (const s of t.steps) {
      assert.ok(s.sel || s.label, `${id}: step "${s.title}" names a target`);
      assert.ok(s.title && s.text, `${id}: step copy`);
      if (s.route) assert.ok(views.has(s.route.split("/")[0]), `${id}: route ${s.route}`);
      if (s.label) assert.ok(src.includes(s.label), `${id}: label "${s.label}" exists`);
      for (const m of (s.sel || "").replace(/"[^"]*"/g, "").matchAll(/#([A-Za-z][\w-]+)/g)) assert.ok(src.includes(`id="${m[1]}"`) || fs.readFileSync(path.join(PUB, "index.html"), "utf8").includes(`id="${m[1]}"`), `${id}: #${m[1]} exists`);
    }
  }
  for (const a of K.ARTICLES) if (a.tour) assert.ok(K.TOURS[a.tour], `${a.id}: tour ${a.tour}`);
  for (const [screen, id] of Object.entries(K.SCREEN_HELP)) { assert.ok(views.has(screen), screen); assert.ok(K.get(id), `${screen} → ${id}`); }
});

test("the first-run tour keeps the five steps the onboarding suite checks", () => {
  const t = K.TOURS["first-run"].steps;
  assert.equal(t.length, 5);
  assert.match(t[2].title, /optional AI/);
  assert.match(t[4].text, /only when you use a voice or camera feature/);
});

test("all 16 directive topics have a guide", () => {
  for (const id of ["account-setup", "workout-builder", "ai-coach", "hands-free", "workout-tracking", "substitutions", "progressive-overload", "nutrition", "meal-scan",
    "apple-watch", "apple-health", "recovery-progress", "running-events", "music", "notifications-widgets", "subscription", "privacy-backups", "troubleshooting"]) assert.ok(K.get(id), id);
});

test("unavailable features are never described as working", () => {
  assert.equal(K.get("subscription").status, "partial");
  assert.match(K.get("subscription").limits, /still being certified/);
  assert.match(K.get("account-setup").limits, /sync between devices isn't available yet/);
  for (const id of ["apple-watch", "apple-health", "notifications-widgets"]) assert.equal(K.get(id).needs, "native", id);
  assert.match(K.get("apple-watch").limits, /doesn't speak or listen on the watch/);
});

test("Coach answers the directive's example questions with the right guide", () => {
  const cases = {
    "How do I use hands-free coaching?":"hands-free", "Why isn't Coach listening?":"coach-not-listening", "How do I connect my Apple Watch?":"apple-watch",
    "How do I change tomorrow's workout?":"change-workout", "How do I scan my meal?":"meal-scan", "Where do I change my workout schedule?":"schedule",
    "how do I back up my data":"privacy-backups", "how can I cancel my subscription":"subscription", "where do i turn on the wake phrase":"handsfree-setup",
    "how do i swap an exercise":"substitutions", "why won't my music play":"music", "Hey coach, how do I log a workout?":"workout-tracking",
  };
  for (const [q, want] of Object.entries(cases)) assert.equal(K.answer(q)?.article.id, want, q);
});

test("workout commands and training questions are left to Coach's other handlers", () => {
  for (const q of ["how many sets left", "how is my bench going?", "why does a longer warm-up help", "how much rest is left", "I did 8 at 135", "what's next",
    "how heavy should I go", "should I deload", "move Friday's workout to Saturday", "remember that I hate lunges", "how long is my workout", "skip rest",
    "Why does my plan schedule two workouts a week?", "Why is bench press in my plan on Monday?", "What workout is scheduled today?", "When is my next scheduled workout?"])
    assert.equal(K.answer(q), null, q);
});

test("search and the AI help tool return guides, and say so when nothing fits", () => {
  assert.equal(K.search("barcode")[0].id, "meal-scan");
  assert.equal(K.search("wake phrase")[0].id, "handsfree-setup");
  const r = K.forCoach("how do I scan a barcode");
  assert.ok(r.found && r.guides.length <= 2 && r.guides[0].steps.length && r.rule);
  assert.equal(K.forCoach("qwzx").found, false);
  assert.match(K.chatText(K.get("meal-scan")), /^Use the camera.*\n1\. /s);
});
