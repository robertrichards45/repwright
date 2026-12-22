// Exercise illustrations: every mapped exercise exists, every illustration has its three frames,
// and the attribution the CC BY-SA 4.0 license requires ships with the files.
const test = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path");
global.window = global;
require("../public/data.js"); require("../public/exercise-art.js");
const dir = path.join(__dirname, "../public/exercise-art");
const art = window.RW_EXERCISE_ART;

test("every illustrated exercise is in the catalog and has three frames", () => {
  const names = new Set(RW.EX_RAW.map(r => r[0]));
  assert.ok(Object.keys(art.map).length >= 150);
  for (const [name, slug] of Object.entries(art.map)) {
    assert.ok(names.has(name), `${name} is not a catalog exercise`);
    assert.match(slug, /^[a-z0-9-]+$/);
    for (const f of [1, 2, 3]) {
      const file = path.join(dir, slug, `${f}.webp`);
      assert.ok(fs.existsSync(file), `${slug}/${f}.webp missing`);
      assert.equal(fs.readFileSync(file).subarray(8, 12).toString("latin1"), "WEBP", `${slug}/${f}.webp is not WebP`);
    }
  }
});

test("no unused illustration folders ship", () => {
  const used = new Set(Object.values(art.map));
  for (const d of fs.readdirSync(dir, {withFileTypes: true})) if (d.isDirectory()) assert.ok(used.has(d.name), `${d.name} unused`);
});

test("attribution and license notice ship with the artwork and the app credits it", () => {
  const attribution = fs.readFileSync(path.join(dir, "ATTRIBUTION.md"), "utf8");
  for (const s of ["Workout Guide", "Bryl Lim", "Everkinetic", "CC BY-SA 4.0", "resized"]) assert.ok(attribution.includes(s), s);
  assert.match(fs.readFileSync(path.join(dir, "LICENSE-NOTICE.txt"), "utf8"), /CC BY-SA 4\.0/);
  const app = fs.readFileSync(path.join(__dirname, "../public/app.js"), "utf8");
  assert.match(app, /Workout Guide<\/a> by Bryl Lim, based on <a href="https:\/\/github.com\/everkinetic\/data"/);
  assert.match(app, /creativecommons\.org\/licenses\/by-sa\/4\.0/);
});

test("close matches name what the picture shows, and only mapped exercises are close matches", () => {
  const similar = art.similar || {};
  assert.equal(Object.keys(similar).length, 0);
  for (const [name, shown] of Object.entries(similar)) {
    assert.ok(art.map[name], `${name} has a close-match note but no illustration`);
    assert.ok(typeof shown === "string" && shown.length >= 4 && shown.length <= 60, `${name}: ${shown}`);
  }
  const app = fs.readFileSync(path.join(__dirname, "../public/app.js"), "utf8");
  assert.match(app, /Similar movement shown:/);
});

test("Everkinetic-sourced folders are credited to Everkinetic and documented", () => {
  const ek = art.everkinetic || [];
  assert.ok(ek.length >= 10);
  const used = new Set(Object.values(art.map));
  for (const slug of ek) assert.ok(used.has(slug), `${slug} listed but unused`);
  const attribution = fs.readFileSync(path.join(dir, "ATTRIBUTION.md"), "utf8");
  assert.match(attribution, /Everkinetic illustrations[\s\S]*Greg Priday[\s\S]*CC BY-SA 4\.0/);
  const app = fs.readFileSync(path.join(__dirname, "../public/app.js"), "utf8");
  assert.match(app, /RW_EXERCISE_ART\?\.everkinetic[\s\S]{0,400}Recolored and resized for the app/);
});

test("one-sided and two-sided variants never share a picture (issue #794)", () => {
  const one = /\b(?:single[- ](?:arm|leg)|one[- ](?:arm|leg)|suitcase|kroc)\b/i, oneArt = /\b(?:single|one)-/;
  for (const [name, slug] of Object.entries(art.map))
    assert.equal(one.test(name), oneArt.test(slug), `${name} shows ${slug}`);
  // One-sided exercises without a dedicated illustration show none rather than the two-sided picture.
  for (const name of ["Single-leg leg press", "Single-leg leg extension", "Single-arm lat pulldown", "Suitcase carry (one dumbbell)"])
    assert.ok(!art.map[name] || oneArt.test(art.map[name]), `${name} must not show a two-sided picture`);
});

test("pictures whose movement is one-sided only illustrate one-sided exercises, and the reverse (UI audit 2026-12-18)", () => {
  // These folders show one arm or one leg working even though the folder name doesn't say so.
  const oneSidedArt = new Set(["landmine-press", "tricep-kickback", "concentration-curl", "meadows-row", "cable-kickback",
    "cable-standing-hip-abduction", "cable-standing-hip-adduction", "standing-leg-curl"]);
  const twoSidedArt = new Set(["leg-extension", "cable-curl", "cable-fly", "lateral-raise", "cable-front-raise", "front-raise"]);
  // Catalog exercises that are one-sided by their guide ("handle in the far hand", "ankle strap on", "pressing arm").
  const oneSidedName = /\b(?:single[- ](?:arm|leg)|one[- ](?:arm|leg)|suitcase|kroc|meadows|half-kneeling landmine|concentration|bayesian|lean-away|ankle strap|kickback|hip (?:ab|ad)duction|leg curl attachment)\b/i;
  for (const [name, slug] of Object.entries(art.map)) {
    if (oneSidedArt.has(slug)) assert.ok(oneSidedName.test(name), `${name} is two-sided but shows the one-sided ${slug}`);
    if (twoSidedArt.has(slug)) assert.ok(!oneSidedName.test(name), `${name} is one-sided but shows the two-sided ${slug}`);
  }
  assert.equal(art.map["Leg extension (machine)"], "leg-extension");
});

test("small previews use exact matches only; the detail view labels a close match", () => {
  const app = fs.readFileSync(path.join(__dirname, "../public/app.js"), "utf8");
  assert.match(app, /const exerciseArt = x => exerciseArtAny\(x\) && !window\.RW_EXERCISE_ART\?\.similar\?\.\[x\.n\]/);
  assert.match(app, /function exerciseArtFigure\(x\) \{\r?\n  const art = exerciseArtAny\(x\)/);
  const premium = fs.readFileSync(path.join(__dirname, "../public/premium.js"), "utf8");
  assert.match(premium, /!window\.RW_EXERCISE_ART\?\.similar\?\.\[item\.ex\]&&window\.RW_EXERCISE_ART\?\.map/);
});

test("bodyweight-only training has back work: no-equipment rows exist (builder quality, 2026-12-17)", () => {
  const bwOnly = RW.EX_RAW.filter(r => r[3] === "bw");
  for (const name of ["Doorway row", "Towel doorway row"]) {
    const row = bwOnly.find(r => r[0] === name);
    assert.ok(row, `${name} is a bodyweight-only exercise`);
    assert.equal(row[4], "hpull"); assert.equal(row[1], "back");
  }
  assert.ok(bwOnly.some(r => r[0] === "Reverse snow angel" && r[4] === "reardelt" && r[6].includes("X")));
});

test("every picture pairing and close-match label has been visually reviewed; removed mismatches stay removed (register)", () => {
  const reviewed = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures/exercise-art-reviewed.json"), "utf8"));
  for (const [name, slug] of Object.entries(art.map))
    assert.equal(reviewed.pairs[name], slug, `${name} -> ${slug} has not been visually reviewed: check it against the frames, then add it to test/fixtures/exercise-art-reviewed.json`);
  for (const [name, label] of Object.entries(art.similar))
    assert.equal(reviewed.closeMatchLabels[name], label, `${name}: close-match label "${label}" not reviewed`);
  for (const [name, {slug}] of Object.entries(reviewed.removedAsIncorrect))
    assert.notEqual(art.map[name], slug, `${name} must not show ${slug} again`);
  // Outdoor and real-water activities never borrow a treadmill/bike/pool-machine picture.
  for (const name of ["Outdoor run", "Brisk walk (outdoors)", "Outdoor cycling", "Swimming"]) assert.ok(!art.similar?.[name], `${name} must not use a close match`);
  // Stick-figure placeholders were removed for quality (owner, 2026-12-22) and must not come back under the same slug.
  for (const [name, slug] of Object.entries(reviewed.removedPlaceholders?.pairs || {})) {
    assert.notEqual(art.map[name], slug, `${name} must not show the removed placeholder ${slug}`);
    assert.ok(!fs.existsSync(path.join(dir, slug)), `${slug} placeholder folder must stay deleted`);
  }
  const gen = require("child_process").spawnSync(process.execPath, [path.join(__dirname, "../tools/exercise_demo_register.js"), "--check"], {encoding: "utf8"});
  assert.equal(gen.status, 0, gen.stderr || gen.stdout);
});

test("no two demonstration folders share identical frame sequences, and every folder animates between start and end frames", () => {
  const { createHash } = require("node:crypto");
  const seen = new Map();
  for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!d.isDirectory()) continue;
    const f1 = fs.readFileSync(path.join(dir, d.name, "1.webp"));
    const f2 = fs.readFileSync(path.join(dir, d.name, "2.webp"));
    assert.notEqual(Buffer.compare(f1, f2), 0, `${d.name}: 1.webp and 2.webp must differ`);
    const sig = createHash("sha256").update(f1).update(f2).digest("hex");
    assert.ok(!seen.has(sig), `${d.name} duplicates frame sequence of ${seen.get(sig)}`);
    seen.set(sig, d.name);
  }
});

test("demonstrations are full illustrations, not stick-figure placeholders (owner quality bar, 2026-12-22)", () => {
  // The removed placeholders were drawn with a crimson equipment accent and a grey floor line. Real artwork is white line
  // art only. A WebP decoder isn't available in node, so this checks the generator that drew them can't silently refill
  // the folder, and that the review record kept the removal.
  const reviewed = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures/exercise-art-reviewed.json"), "utf8"));
  assert.ok(Object.keys(reviewed.removedPlaceholders.pairs).length >= 100);
  assert.ok(!fs.existsSync(path.join(__dirname, "../scripts/generate-unique-exercise-art.py")), "placeholder generator must not ship");
});
