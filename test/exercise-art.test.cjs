// Exercise illustrations (RepDB, downloaded at install time): every mapped exercise exists, downloaded pictures have
// their frames, the images stay out of git, and RepDB is credited.
const test = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path");
global.window = global;
require("../public/data.js"); require("../public/exercise-art.js");
const dir = path.join(__dirname, "../public/exercise-art");
const art = window.RW_EXERCISE_ART;

test("every illustrated exercise is in the catalog, with a valid RepDB id from a pinned commit", () => {
  const names = new Set(RW.EX_RAW.map(r => r[0]));
  assert.ok(Object.keys(art.map).length >= 190);
  for (const [name, id] of Object.entries(art.map)) {
    assert.ok(names.has(name), `${name} is not a catalog exercise`);
    assert.match(id, /^[a-z0-9-]+$/);
  }
  const ids = new Set(Object.values(art.map));
  for (const id of art.still) assert.ok(ids.has(id), `${id} is listed as still but unused`);
  assert.equal(art.source.repo, "sergei-argutin/exercise-dataset");
  assert.match(art.source.commit, /^[0-9a-f]{40}$/);
});

test("downloaded illustrations have their frames, or a complete install contract when art is absent", () => {
  const ids = [...new Set(Object.values(art.map))];
  const present = ids.filter(id => fs.existsSync(path.join(dir, id)));
  if (!present.length) {
    const fetcher = fs.readFileSync(path.join(__dirname, "../scripts/fetch-exercise-art.js"), "utf8");
    assert.ok(fs.existsSync(path.join(dir, "ATTRIBUTION.md")), "the install contract must ship attribution even when art is absent");
    assert.match(fetcher, /if \(strict\) process\.exit\(1\)/, "strict installs must fail when art cannot be downloaded");
    return;
  }
  assert.equal(present.length, ids.length, "partial illustration install: run node scripts/fetch-exercise-art.js");
  for (const id of ids) {
    const frames = art.still.includes(id) ? [1] : [1, 2, 3];
    for (const f of frames) {
      const file = path.join(dir, id, `${f}.webp`);
      assert.ok(fs.existsSync(file), `${id}/${f}.webp missing`);
      assert.equal(fs.readFileSync(file).subarray(8, 12).toString("latin1"), "WEBP", `${id}/${f}.webp is not WebP`);
    }
    if (!art.still.includes(id)) assert.notEqual(Buffer.compare(fs.readFileSync(path.join(dir, id, "1.webp")), fs.readFileSync(path.join(dir, id, "2.webp"))), 0, `${id}: start and peak must differ`);
  }
  for (const d of fs.readdirSync(dir, {withFileTypes: true})) if (d.isDirectory()) assert.ok(ids.includes(d.name), `${d.name} unused`);
});

test("the images are never committed (RepDB terms forbid republishing them) and install downloads them", () => {
  const ignore = fs.readFileSync(path.join(__dirname, "../.gitignore"), "utf8");
  assert.match(ignore, /^public\/exercise-art\/\*$/m);
  assert.match(ignore, /^!public\/exercise-art\/ATTRIBUTION\.md$/m);
  const pkg = require("../package.json");
  assert.equal(pkg.scripts.postinstall, "node scripts/fetch-exercise-art.js");
  const fetcher = fs.readFileSync(path.join(__dirname, "../scripts/fetch-exercise-art.js"), "utf8");
  assert.match(fetcher, /raw\.githubusercontent\.com\/\$\{repo\}\/\$\{commit\}\/images\/flat\//);
  const git = require("child_process").spawnSync("git", ["ls-files", "public/exercise-art"], {cwd: path.join(__dirname, ".."), encoding: "utf8"});
  if (git.status === 0) assert.deepEqual(git.stdout.trim().split("\n").filter(Boolean), ["public/exercise-art/ATTRIBUTION.md"]);
});

test("RepDB is credited under every illustration and in the attribution file", () => {
  const attribution = fs.readFileSync(path.join(dir, "ATTRIBUTION.md"), "utf8");
  for (const s of ["Exercise data by RepDB (https://repdb.co)", "not stored in this repository", "fetch-exercise-art.js"]) assert.ok(attribution.includes(s), s);
  const app = fs.readFileSync(path.join(__dirname, "../public/app.js"), "utf8");
  assert.match(app, /Exercise data by <a href="https:\/\/repdb\.co" rel="nofollow noreferrer">RepDB \(repdb\.co\)<\/a>/);
  assert.equal(art.credit, "Exercise data by RepDB (repdb.co)");
  assert.doesNotMatch(app, /Bryl Lim|everkinetic/i);
});

test("close matches name what the picture shows, and only mapped exercises are close matches", () => {
  const similar = art.similar || {};
  assert.equal(Object.keys(similar).length, 0);
  const app = fs.readFileSync(path.join(__dirname, "../public/app.js"), "utf8");
  assert.match(app, /Similar movement shown:/);
});

test("one-sided catalog exercises only show one-sided pictures, and the reverse", () => {
  const oneName = /\b(?:single[- ](?:arm|leg)|one[- ](?:arm|leg)|suitcase|kroc)\b/i;
  const oneArt = /^(?:single-|one-|suitcase-)/;
  for (const [name, id] of Object.entries(art.map)) assert.equal(oneName.test(name), oneArt.test(id), `${name} shows ${id}`);
  // Two-handed exercises never show a one-arm picture (these RepDB pictures show one arm working).
  const oneArmArt = new Set(["cable-lateral-raise", "cable-external-rotation", "concentration-curl", "cable-kickback", "db-overhead-carry"]);
  const oneArmOk = /\b(?:cable lateral raise|external rotation|concentration|kickback|overhead carry)\b/i;
  for (const [name, id] of Object.entries(art.map)) if (oneArmArt.has(id)) assert.ok(oneArmOk.test(name), `${name} shows the one-arm ${id}`);
  assert.equal(art.map["Landmine press (standing, two hands)"], "landmine-press");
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
  // Pictures now come only from the pinned RepDB source (some RepDB ids reuse an old placeholder's folder name).
  assert.ok(Object.keys(reviewed.removedPlaceholders?.pairs || {}).length >= 100);
  const gen = require("child_process").spawnSync(process.execPath, [path.join(__dirname, "../tools/exercise_demo_register.js"), "--check"], {encoding: "utf8"});
  assert.equal(gen.status, 0, gen.stderr || gen.stdout);
});

test("demonstrations are full illustrations, not stick-figure placeholders (owner quality bar, 2026-12-22)", () => {
  // The generator that drew the removed placeholders must not come back, and the only writer of public/exercise-art is
  // the RepDB download.
  const reviewed = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures/exercise-art-reviewed.json"), "utf8"));
  assert.ok(Object.keys(reviewed.removedPlaceholders.pairs).length >= 100);
  assert.ok(!fs.existsSync(path.join(__dirname, "../scripts/generate-unique-exercise-art.py")), "placeholder generator must not ship");
});
