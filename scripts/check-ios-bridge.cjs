"use strict";
// Offline source invariants only; not executable native or security proof.
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(process.argv[2] || path.join(__dirname, ".."));
const read = file => fs.readFileSync(path.join(root, file), "utf8");
const cfg = JSON.parse(read("mobile/app.json")).expo;
const app = read("mobile/App.tsx"), native = read("mobile/guided-native.ts");
const guide = read("public/guided-session.js"), web = read("public/app.js");
const hosts = web + guide + read("public/live-coach.js");
const errors = [];
let checks = 0;
function check(pass, label) { checks++; if (!pass) errors.push(label); }
function has(source, token, label = token) { check(source.includes(token), label); }
check(cfg.name === "BeyondRep" && cfg.ios.infoPlist.CFBundleDisplayName === "BeyondRep", "displayed brand");
check(cfg.ios.bundleIdentifier === "com.robert.repwright" && cfg.scheme === "repwright", "installed identity and Shortcut scheme");
const url = new URL(cfg.extra.appUrl);
check(url.protocol === "https:" && url.pathname === "/" && !url.username && !url.password &&
  !url.search && !url.hash && cfg.ios.infoPlist.WKAppBoundDomains.includes(url.hostname), "HTTPS app URL and app-bound domain");
for (const asset of [cfg.icon, cfg.plugins.find(x => x[0] === "expo-splash-screen")?.[1]?.image])
  check(typeof asset === "string" && fs.existsSync(path.join(root, "mobile", asset)), "configured icon/splash: " + asset);
for (const cap of ["guidedCoach","heartRateImport","heartRateAuto","outdoorRun","textShare"])
  has(app, cap + ": true", "native capability " + cap);
for (const type of ["guidedReady","guidedListen","guidedCue","guidedStop","guidedStopCue","authorizeHeartRate","importHeartRate",
  "runStart","runStatus","runStop","runClear","restStart","restCancel","shareText","share","haptic","keepAwake","openAlice"]) {
  const literal = source => source.includes("'" + type + "'") || source.includes('"' + type + '"');
  check(literal(app), "native request " + type);
  check(literal(hosts), "web producer " + type);
}
for (const event of ["rw-native","rw-guided-wake","rw-guided-result","rw-health-resume","rw-heart-rate","rw-run-result"]) {
  has(app, event, "native event " + event);
  has(hosts, event, "web counterpart " + event);
}
has(app, "repwright://coach/check-in", "exact native Shortcut link");
has(app, "url?.split('#')[0] !== APP_URL", "native privileged origin guard sentinel");
check(/else\s*\{\s*disableCoachWake\(\);\s*stopGuidedNative\(\);\s*\}/.test(app), "native background stops both wake and explicit capture");
check(/onLoadStart=\{\(\) => \{ ready\.current = false; disableCoachWake\(\); stopGuidedNative\(\); \}\}/.test(app), "navigation stops both microphone owners");
has(app, "coachWake: true", "native wake capability");
has(app, "m.type === 'coachWakeConfig'", "native wake configuration request");
check(/if \(m\.type === 'coachWakeConfig'\) \{\s*if \(e\.nativeEvent\.url\?\.split\('#'\)\[0\] !== APP_URL \|\| !ready\.current\) return;/.test(app), "wake configuration origin and readiness guard");
has(native, "requiresOnDeviceRecognition: true, continuous: true, interimResults: false", "wake requires local final recognition");
has(native, "coachWakeMatches(target.name", "strict native wake match");
has(web, 'if(document.hidden)stopCoachWake()', "hidden web page releases wake");
has(web, 'event.detail?.id!==lease.id', "wake events correlate to active lease");
has(app, "id: m.id", "correlated dictation result");
has(app, "request:m.request", "correlated outdoor GPS result");
has(native, "supportsOnDeviceRecognition()", "check on-device recognition support");
has(native, "requiresOnDeviceRecognition: true", "require on-device recognition");
has(native, "continuous: false", "one-shot recognition");
has(guide, 'window.RW_NATIVE?.guidedCoach', "native microphone capability gate");
has(guide, '"#train"||document.hidden', "foreground Train Shortcut fence sentinel");
has(read("public/db.js"), "indexedDB.open", "shared persistent web log");
has(web, 'fetch("/api/health"', "same-origin API assumption");
check(fs.existsSync(path.join(root, "public/index.html")), "shared Capacitor webDir entry");
const draft = JSON.parse(read("docs/capacitor-sidecar.example.json"));
check(draft.appId === cfg.ios.bundleIdentifier && draft.appName === cfg.name && draft.webDir === "public", "dormant sidecar identity and shared assets");
check(!Object.hasOwn(draft, "server"), "no server.url, cleartext or navigation override");
if (errors.length) {
  for (const error of errors) console.error("FAIL: " + error);
  process.exitCode = 1;
} else console.log("PASS: " + checks + " iOS bridge source checks (not device proof)");
