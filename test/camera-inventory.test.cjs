// RW-20.01/.04: the camera coach's supported movements match its table and the docs; analysis stays on the phone.
const test = require("node:test"), assert = require("node:assert");
const fs = require("node:fs"), path = require("node:path");
const pub = f => fs.readFileSync(path.join(__dirname, "..", "public", f), "utf8");
const pose = pub("pose.js");
const names = Object.values(JSON.parse(pose.match(/const exerciseNames = (\{[^}]*\})/)[1]));
const table = [...pose.match(/const SUPPORT = `([\s\S]*?)`;/)[1].matchAll(/<td>([^<·]+?)\s*·/g)].map(m => m[1].trim());
const doc = fs.readFileSync(path.join(__dirname, "..", "docs", "CAMERA_SUPPORT.md"), "utf8");

test("every selectable movement is in the on-screen support table and the inventory doc, and nothing extra", () => {
  assert.deepStrictEqual([...new Set(table)].sort(), [...names].sort());
  for (const n of names) assert.match(doc, new RegExp(`\\| ${n} \\|`), n);
});

test("camera analysis code makes no network requests and keeps clips on the device", () => {
  const files = ["pose.js", ...fs.readdirSync(path.join(__dirname, "..", "public")).filter(f => /^squat.*\.mjs$/.test(f))];
  for (const f of files) {
    const src = pub(f);
    assert.doesNotMatch(src, /\bfetch\(|XMLHttpRequest|sendBeacon|new WebSocket|\/api\//, f);
  }
  assert.match(pose, /import\("\/vendor\/mediapipe\//);
  assert.match(pose, /camera footage and analysis stay on this device/i);
  assert.match(pose, /if you allow OpenAI voice, BeyondRep sends the short cue text, not footage or clips/i);
  assert.match(pose, /RWDB\.put\("clips"/); assert.match(pose, /RWDB\.del\("clips"/);
  assert.match(pose, /saved only on this phone/);
});
