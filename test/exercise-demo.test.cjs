// Exercise demonstrations: geometry stays physically sane, every catalog exercise maps to a
// movement with compatible equipment (or honestly to none), and Coach requests parse.
const test = require("node:test"), assert = require("node:assert/strict");
global.window = global;
require("../public/data.js");
const D = require("../public/exercise-demo.js");
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const CATALOG = RW.EX_RAW.map(r => ({n: r[0], m: r[1], s: r[2], e: r[3], p: r[4]}));

test("every movement keeps bone lengths exact and stays above the floor", () => {
  for (const [id, m] of Object.entries(D.MOTIONS)) {
    const tl = D.timeline(m);
    for (let i = 0; i < 48; i++) {
      const {J} = D.sample(m, tl.total * i / 48);
      for (const v of Object.values(J)) if (Array.isArray(v)) for (const c of v) assert.ok(Number.isFinite(c), `${id}: non-finite joint`);
      for (const s of ["L", "R"]) {
        for (const [a, b, l] of [["hip", "knee", .44], ["knee", "ank", .44], ["sh", "elb", .29], ["elb", "hand", .31]])
          assert.ok(Math.abs(dist(J[a + s], J[b + s]) - l) / l < 0.02, `${id}: ${a}-${b} length at ${i}`);
        assert.ok(J["ank" + s][1] > -0.03, `${id}: ankle below the floor at ${i}`);
        assert.ok(J["toe" + s][1] >= 0, `${id}: toes below the floor at ${i}`);
      }
    }
  }
});

test("every movement has labels and breathing cues for each phase", () => {
  for (const [id, m] of Object.entries(D.MOTIONS)) for (const k of m.keys) {
    assert.ok(k.label && k.label.length > 2, `${id} label`);
    assert.ok(["in", "out", "hold", "steady"].includes(k.breath), `${id} breath`);
    assert.ok(k.d > 0, `${id} duration`);
  }
});

test("catalog coverage: most exercises animate and the rest are honestly missing", () => {
  const covered = CATALOG.filter(x => D.assign(x));
  assert.ok(covered.length / CATALOG.length >= 0.72, `coverage ${covered.length}/${CATALOG.length}`);
  for (const x of CATALOG) {
    const a = D.assign(x), st = D.status(x);
    if (!a) assert.equal(st.state, "missing");
    else { assert.ok(D.MOTIONS[a.motion], `${x.n} → ${a.motion}`); assert.equal(st.state, D.REVIEWED[a.motion] ? "verified" : "review"); }
  }
  // No movement is presented as verified until a reviewer signs it off.
  assert.deepEqual(Object.keys(D.REVIEWED), []);
});

test("demonstrated equipment matches the exercise's own equipment", () => {
  const OK = {barbell: /bb|lm/, smith: /sm/, ezbar: /ez/, trapbar: /tb/, dumbbell: /db/, kettlebell: /kb/, cable: /cb/, band: /bd/, machine: /mc|lp|bs|cb/, ball: /mb/, landmine: /lm/, bodyweight: /./};
  for (const x of CATALOG) {
    const a = D.assign(x); if (!a) continue;
    assert.ok(OK[a.gear] && OK[a.gear].test(x.e), `${x.n}: shows ${a.gear} but needs ${x.e}`);
  }
});

test("key exercises map to the right movement", () => {
  const pick = n => D.assign(CATALOG.find(x => x.n === n)).motion;
  assert.equal(pick("Back squat"), "squat_back");
  assert.equal(pick("Front squat"), "squat_front");
  assert.equal(pick("Conventional deadlift"), "deadlift");
  assert.equal(pick("Romanian deadlift (barbell)"), "rdl");
  assert.equal(pick("Barbell bench press"), "bench");
  assert.equal(pick("Pull-up"), "pullup");
  assert.equal(pick("Lat pulldown (wide grip)"), "pulldown");
  assert.equal(pick("Dumbbell lateral raise"), "lateral_raise");
  assert.equal(pick("Seated cable row"), "cable_row");
  assert.equal(pick("Barbell hip thrust"), "hip_thrust");
  assert.equal(D.assign(CATALOG.find(x => x.n === "Sled push")), null);
});

test("Coach phrases become demonstration requests", () => {
  const I = D.intent;
  assert.equal(I("Hey Coach, show me how to do this").action, "show");
  assert.equal(I("Show me the proper form").action, "show");
  assert.equal(I("Show me from the side").view, "side");
  assert.equal(I("Slow that down").speed, 0.5);
  assert.equal(I("What muscles am I supposed to feel?").focus, "muscles");
  assert.equal(I("Where should my feet go?").focus, "setup");
  assert.equal(I("Show me how to breathe").focus, "breathing");
  assert.equal(I("What am I doing wrong?"), null); // needs a camera to answer honestly; not a demo request by itself
  assert.equal(I("Show me an alternative that's easier on my back").focus, "alternatives");
  assert.equal(I("Show me how to adjust this machine").focus, "setup");
  assert.equal(I("log 5 reps at 225"), null);
});

test("muscle map marks primary and secondary regions", () => {
  const html = D.muscleMap(["quads"], ["glutes"]);
  assert.match(html, /mm-pr/); assert.match(html, /mm-se/);
  assert.match(html, /Primary: quads/);
});
