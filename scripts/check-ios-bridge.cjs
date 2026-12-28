"use strict";
// Offline source invariants only; not executable native or security proof.
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(process.argv[2] || path.join(__dirname, ".."));
// Keep source invariants identical on Windows checkouts (Git may materialize CRLF).
const read = file => fs.readFileSync(path.join(root, file), "utf8").replace(/\r\n/g, "\n");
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
has(app, "else stopGuidedNative()", "native background capture stop sentinel");
has(app, "id: m.id", "correlated dictation result");
has(app, "request:m.request", "correlated outdoor GPS result");
// Apple Health delete: never prompts, only removes BeyondRep's own workout by its sync identifier.
has(app, "authorizationStatusFor('HKWorkoutTypeIdentifier') as unknown as number) !== 2", "Health delete needs existing write access (no prompt)");
has(app, "value: 'beyondrep:' + m.id", "Health delete targets BeyondRep's own sync identifier");
// Watch: complication wake-ups stay inside Apple's daily budget; queued watch taps reach the web app.
{ const wn = read("mobile/watch-native.ts"), wm = read("mobile/modules/beyondrep-watch/ios/BeyondRepWatchModule.swift");
  has(wn, "sig !== lastComplication", "complication update only when the face would change");
  has(wm, "remainingComplicationUserInfoTransfers > 3", "complication budget reserve");
  has(wm, "didReceiveUserInfo", "phone receives taps queued on the watch");
  has(app, "deliverWatchQueue();", "queued watch taps delivered once the web app is ready");
  has(app, "AppState.currentState !== 'active') return;\n    for (const a of takePendingWatchActions())", "watch taps handed to the web app only while BeyondRep is in front");
  has(wm, "replyHandler([\"received\": keepTap(message, via: \"message\")])", "live watch taps saved on the phone before the receipt");
  has(read("mobile/targets/watch/BeyondRepWatchApp.swift"), "They're saved as soon as BeyondRep is open.", "watch distinguishes receipt of a tap from a saved set"); }
// Live Activity: the attributes type is declared twice (app module and widget extension); ActivityKit pairs them by
// name, so the fields must match exactly or updates silently stop.
{ const fields = src => { const m = src.match(/struct BeyondRepWorkoutAttributes: ActivityAttributes \{([\s\S]*?)\n\}/);
    return m ? m[1].split("\n").map(l => l.replace(/\/\/.*$/, "").trim()).filter(l => l.startsWith("var ")).join(";") : ""; };
  const mod = fields(read("mobile/modules/beyondrep-live-activity/ios/BeyondRepLiveActivityModule.swift"));
  const wid = fields(read("mobile/targets/widget/WorkoutActivity.swift"));
  check(mod.length > 0 && mod === wid, "Live Activity attributes match between the app module and the widget");
  has(read("mobile/app.config.js"), "NSSupportsLiveActivities: true", "Live Activities declared in Info.plist with the widget");
  has(read("mobile/targets/widget/index.swift"), "WorkoutLiveActivity()", "Live Activity registered in the widget bundle"); }
// Health import: read-only, never re-imports BeyondRep's own workouts, bounded window.
has(app, "requestAuthorization({ toRead: ['HKWorkoutTypeIdentifier', 'HKQuantityTypeIdentifierHeartRate'] })", "Health import asks only to read workouts and heart rate");
has(app, "if (sync.startsWith('beyondrep:') || bundle === 'com.robert.repwright') continue;", "Health import skips BeyondRep's own workouts");
has(app, "to - from > 400 * 864e5", "Health import window is bounded");
// Watch workout sessions: HealthKit only when the watch profile has it; heart rate passed on, never stored natively.
{ const wt = read("mobile/targets/watch/expo-target.config.js"), cfg = read("mobile/app.config.js"),
    wf = read(".github/workflows/ios-testflight.yml"), tr = read("mobile/targets/watch/WorkoutTracker.swift"),
    wm = read("mobile/modules/beyondrep-watch/ios/BeyondRepWatchModule.swift");
  has(wt, "process.env.BEYONDREP_WATCH_HEALTH === '1' ? { 'com.apple.developer.healthkit': true", "watch HealthKit entitlement only with BEYONDREP_WATCH_HEALTH");
  has(cfg, "if (watch) writeWatchInfoPlist(process.env.BEYONDREP_WATCH_HEALTH === '1');", "watch workout-session keys follow the same flag");
  { const plist = require(path.join(__dirname, "..", "mobile", "app.config.js")).watchInfoPlist;
    for (const health of [false, true]) {
      const text = plist(health);
      for (const key of ["NSHealthShareUsageDescription", "NSHealthUpdateUsageDescription"])
        if (!new RegExp(`<key>${key}</key>\\s*<string>[^<]+</string>`).test(text)) throw Error(`watch Info.plist missing ${key} (health ${health}): App Store rejects it (ITMS-90683)`);
      if (text.includes("BeyondRepWorkoutSessions") !== health) throw Error("watch workout sessions must follow BEYONDREP_WATCH_HEALTH");
    } }
  has(wf, "grep -aq 'com.apple.developer.healthkit'", "upload turns watch sessions on only when the watch profile has HealthKit");
  has(tr, "HKMetadataKeySyncIdentifier: \"beyondrep:\" + id, HKMetadataKeySyncVersion: 100", "watch saves under BeyondRep's sync identifier, above any phone retry version");
  has(tr, "if save, let id {", "watch saves to Health only when the person saves workouts and the phone workout is known");
  has(wm, "// Live heart rate from the watch's workout session: passed straight on, never stored here.", "heart rate is not stored by the phone module");
  has(app, "const WATCH_HEALTH: boolean = WATCH && (Constants.expoConfig?.extra as any)?.watchHealth === true;", "watch session features gated by the build"); }
has(native, "supportsOnDeviceRecognition()", "check on-device recognition support");
has(native, "requiresOnDeviceRecognition: true", "require on-device recognition");
has(native, "continuous: false", "one-shot recognition");
has(guide, 'window.RW_NATIVE?.guidedCoach', "native microphone capability gate");
has(guide, '"#train"||document.hidden', "foreground Train Shortcut fence sentinel");
has(read("public/db.js"), "indexedDB.open", "shared persistent web log");
has(web, 'fetch("/api/health"', "same-origin API assumption");
// StoreKit 2 safety invariants: finish() only after server finish-ticket confirmation, Transaction.updates + unfinished retry, appAccountToken, localized prices & manage subscriptions.
{ const sk = read("mobile/modules/beyondrep-storekit/ios/BeyondRepStoreKitModule.swift");
  const skTs = read("mobile/storekit-native.ts");
  const purchaseBlock = sk.slice(sk.indexOf('AsyncFunction("purchase")'), sk.indexOf('AsyncFunction("finishTransaction")'))
    .replace(/\/\/[^\n]*/g, "");
  check(purchaseBlock.length > 0 && !purchaseBlock.includes(".finish()"), "StoreKit purchase never calls transaction.finish() before server confirmation");
  has(sk, "StoreKit.Transaction.updates", "StoreKit Transaction.updates listener");
  has(sk, "StoreKit.Transaction.unfinished", "StoreKit unfinished transactions retry");
  has(sk, ".appAccountToken(uuid)", "StoreKit purchase binds appAccountToken");
  has(sk, "/api/subscriptions/finish-ticket", "StoreKit finishTransaction verifies server finish-ticket");
  has(sk, "isEligibleForIntroOffer", "StoreKit loadProducts reports intro offer eligibility");
  has(sk, "AppStore.showManageSubscriptions", "StoreKit native Manage Subscription sheet");
  has(skTs, "finishSubscriptionTransaction", "TS bridge exposes finishSubscriptionTransaction");
  has(skTs, "onStoreKitTransactionUpdate", "TS bridge exposes Transaction.updates listener");
  for (const type of ["storekitLoadProducts","storekitPurchase","storekitFinish","storekitRestore","storekitUnfinished","storekitManage"]) {
    check(app.includes("'" + type + "'"), "native StoreKit request " + type);
    check(web.includes('"' + type + '"') || web.includes("'" + type + "'"), "web StoreKit producer " + type);
  }
  for (const event of ["rw-storekit-products","rw-storekit-result","rw-storekit-finished"]) {
    has(app, event, "native StoreKit event " + event);
    has(web, event, "web StoreKit listener " + event);
  } }
check(fs.existsSync(path.join(root, "public/index.html")), "shared Capacitor webDir entry");
const draft = JSON.parse(read("docs/capacitor-sidecar.example.json"));
check(draft.appId === cfg.ios.bundleIdentifier && draft.appName === cfg.name && draft.webDir === "public", "dormant sidecar identity and shared assets");
check(!Object.hasOwn(draft, "server"), "no server.url, cleartext or navigation override");
if (errors.length) {
  for (const error of errors) console.error("FAIL: " + error);
  process.exitCode = 1;
} else console.log("PASS: " + checks + " iOS bridge source checks (not device proof)");
