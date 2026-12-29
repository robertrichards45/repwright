// Release gate (no data loss on migration): every place the app saves data on the device is either carried by the
// Settings backup or listed here as device-only with the reason. A new saved key or store fails this test until
// someone decides which it is. See docs/DATA_MIGRATION_RELEASE_GATE.md.
const test = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path");
const dir = path.join(__dirname, "..", "public");
const src = fs.readdirSync(dir).filter(f => f.endsWith(".js")).map(f => fs.readFileSync(path.join(dir, f), "utf8")).join("\n");
const app = fs.readFileSync(path.join(dir, "app.js"), "utf8"), db = fs.readFileSync(path.join(dir, "db.js"), "utf8");

const IN_BACKUP = new Set(["state", "active", "fitnessTests", "gymProfiles", "workoutTargets", "workoutReminderPresets", "chat", "workoutReminders", "bodyReminder", "hydration", "fasting", "foodFavorites", "foodMeals", "myWorkouts"]);
const DEVICE_ONLY = {
  cloudBackup: "whether this device backs up to which account, and when it last did; each device chooses for itself",
  diagQueue: "diagnostics waiting to upload; technical, not personal data",
  diagTester: "this device's tester flag for diagnostics",
  crashTimes: "crash-loop detection for this install",
  incidents: "this device's error journal (exported separately from Settings)",
  ownerKey: "owner access secret; never put in a backup file; the owner enters it again on a new device",
  integrationLog: "this phone's watch, widget, notification and Health results for the owner's device checks; describes this device only",
  nativeUpdateSeen: "which iPhone-build update notice this device dismissed; a new device should see it again",
  healthImportSeen: "Apple Health workouts already imported or deleted on this phone; imported workouts themselves are sessions and are in the backup",
  healthImportState: "when this phone last read workouts from Apple Health",
  watchHr: "heart rate from the watch for the workout in progress; added to that workout at the finish",
  healthSaveQueue: "Apple Health saves waiting to retry on this phone; Health on a new phone gets workouts from that phone's saves",
};
const STORES_IN_BACKUP = new Set(["kv", "programs", "sessions", "meals"]);
const STORES_SEPARATE = {
  progressPhotos: "exported separately as an encrypted photo backup (Progress photos → Photo backup)",
  clips: "Camera Coach clips stay on the device; the release checklist tells the person to save any they want",
};
const LOCAL_STORAGE_OK = {
  "br-browser-music-priority-v1": "browser-only music setting",
  "br-launch-reported-v1": "diagnostics launch marker",
  "br-wake-consent-v1": "microphone consent is asked again on a new install",
  "br-auto-update-v1": "automatic update attempt record for this install",
  "br-native-update-notice-v1": "whether this install already saw the iPhone app update notice",
  "br-barcode-cache-v1": "barcode lookups remembered on this device; looked up again when missing",
  "rwSteps:": "per-account Apple Health steps opt-in, goal preference and alert state for this device (HealthKit permission is device-local; safe to set again on a new install)",
};

test("every saved key-value record is in the backup or documented as device-only", () => {
  const keys = new Set();
  for (const m of src.matchAll(/RWDB\.(?:get|put|del|delete)\(\s*["']kv["']\s*,\s*["']([A-Za-z_.:-]+)["']/g)) keys.add(m[1]);
  for (const m of db.matchAll(/store\.(?:get|put)\((?:[^()]*,)?\s*["']([A-Za-z_.:-]+)["']\)/g)) keys.add(m[1]);
  // Scoped account chats and memory caches deliberately stay out of unscoped exports.
  assert.match(db, /compareAndPutCoachChat: \(expected, next, key="chat"\)/);
  assert.match(app, /const coachChatKey=.*"chat"/);
  assert.match(src, /coachMemoryV3:/);
  keys.add("chat");
  assert.ok(keys.has("state"), "the scan found the main record");
  const unknown = [...keys].filter(k => !IN_BACKUP.has(k) && !Object.hasOwn(DEVICE_ONLY, k));
  assert.deepEqual(unknown, [], `New saved records need a migration decision: ${unknown.join(", ")}`);
});

test("the backup really carries the records listed as in it", () => {
  const read = /const fields = (\[[^\]]+\])/.exec(db);
  const fields = JSON.parse(read[1].replace(/'/g, '"'));
  const lists = JSON.parse(/const BACKUP_DEVICE_LISTS=(\[[^\]]+\])/.exec(app)[1]);
  for (const key of IN_BACKUP) assert.ok(fields.includes(key) || lists.includes(key), `${key} is read into the backup`);
  assert.doesNotMatch(app, /sessions:saved\.sessions\.map\(\(\{overallFeedback/, "private workout notes are not stripped from the backup");
});

test("every IndexedDB store is in the backup or has a separate export", () => {
  const stores = JSON.parse(/const STORES = (\[[^\]]+\])/.exec(db)[1]);
  const unknown = stores.filter(s => !STORES_IN_BACKUP.has(s) && !Object.hasOwn(STORES_SEPARATE, s));
  assert.deepEqual(unknown, [], `New stores need a migration decision: ${unknown.join(", ")}`);
});

test("browser storage holds only settings that are safe to set again", () => {
  const keys = new Set([...src.matchAll(/localStorage\.(?:getItem|setItem|removeItem)\(\s*["']([^"']+)["']/g)].map(m => m[1]));
  const unknown = [...keys].filter(k => !Object.hasOwn(LOCAL_STORAGE_OK, k));
  assert.deepEqual(unknown, [], `localStorage keys need a migration decision: ${unknown.join(", ")}`);
});
