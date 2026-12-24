// Privacy Policy, Terms and Support pages: served without script, contact from RW_SUPPORT_EMAIL only, and the
// factual claims stay true to the code (providers, retention numbers, on-device dictation, deletion path).
const test = require("node:test"), assert = require("node:assert"), fs = require("fs"), path = require("path");
const L = require("../legal-pages");
const read = f => fs.readFileSync(path.join(__dirname, "..", f), "utf8");

test("pages render for /privacy, /terms and /support only", () => {
  for (const p of ["/privacy", "/terms", "/support", "/privacy/", "/terms.html"]) assert.match(L.page(p, {}), /^<!doctype html>/, p);
  for (const p of ["/", "/privacy-old", "/app.js"]) assert.equal(L.page(p, {}), null, p);
  for (const p of L.PATHS) assert.doesNotMatch(L.page(p, {}), /<script/i, `${p}: no script`);
});

test("contact comes only from RW_SUPPORT_EMAIL, escaped, with an in-app fallback", () => {
  assert.doesNotMatch(read("legal-pages.js"), /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.[a-z]{2,}/, "no address in code");
  const none = L.page("/support", {});
  assert.match(none, /Report a problem/); assert.doesNotMatch(none, /mailto:/);
  const set = L.page("/privacy", {RW_SUPPORT_EMAIL:"help@beyondrep.test"});
  assert.match(set, /mailto:help@beyondrep\.test/);
  assert.equal(L.contactEmail({RW_SUPPORT_EMAIL:"<x>@evil"}), "", "invalid values ignored");
});

test("privacy claims match the code", () => {
  const p = L.page("/privacy", {});
  assert.match(read("ai-provider.js"), /api\.openai\.com|openai/); assert.match(p, /OpenAI/);
  assert.match(read("ai-provider.js"), /anthropic/); assert.match(p, /Anthropic/);
  assert.match(read("barcode.js") + read("server.js"), /openfoodfacts/); assert.match(p, /Open Food Facts/);
  assert.match(read("public/diagnostics.js"), /RETENTION_DAYS = 90/); assert.match(p, /up to 90 days/);
  assert.match(read("coach-memory-store.js"), /MAX_MESSAGES_PER_CONV = 400/); assert.match(p, /latest 400 messages/);
  assert.match(read("coach-memory-store.js"), /SESSION_MS = 90 \* 24/); assert.match(p, /up to 90 days/);
  assert.match(read("coach-memory-store.js"), /scrypt/); assert.match(p, /salted hash/);
  assert.match(read("mobile/guided-native.ts"), /requiresOnDeviceRecognition: true/); assert.match(p, /on-device speech recognition/);
  assert.match(read("public/app.js"), />Delete account & all data</); assert.match(p, /Delete account &amp; all data/);
  for (const label of ["Save backup to Files", "Share anonymous diagnostics", "Report a problem", "Delete all data"]) assert.ok(read("public/app.js").includes(label), label);
});

test("terms carry the safety, AI, beta, subscription and governing-law sections", () => {
  const t = L.page("/terms", {});
  for (const h of ["Not medical advice", "AI Coach", "Beta versions", "Subscriptions", "Governing law"]) assert.match(t, new RegExp(`<h2>${h}</h2>`));
  assert.match(t, /State of Georgia/); assert.match(t, /Robert Richards/);
});

test("the server serves them before the app fallback, with a no-script policy, and Settings links them", () => {
  const s = read("server.js");
  assert.ok(s.indexOf("LEGAL_PAGES.page(p)") > 0 && s.indexOf("LEGAL_PAGES.page(p)") < s.indexOf('if (!fs.existsSync(f)) f = path.join(PUB, "index.html")'));
  assert.match(s, /default-src 'none'; style-src 'self'/);
  assert.match(read("public/app.js"), /href="\/privacy"/); assert.match(read("public/app.js"), /href="\/terms"/);
});

test("cloud backup is described exactly when its server module is in the build", () => {
  const present = fs.existsSync(path.join(__dirname, "../cloud-backup-store.js"));
  assert.equal(L.CLOUD_BACKUP, present);
  const p = L.page("/privacy", {});
  if (present) { assert.match(p, /<h3>Cloud backup \(optional\)<\/h3>/); assert.match(p, /newest 5 copies/); }
  else assert.doesNotMatch(p, /Cloud backup/);
});

test("purchases stay closed during the beta unless RW_PURCHASES_OPEN=1 (owner decision 2026-12-22)", () => {
  const s = read("server.js"), app = read("public/app.js");
  assert.match(s, /purchasesOpen:process\.env\.RW_PURCHASES_OPEN === "1"/);
  assert.match(app, /const purchasesOpen = SERVER\.health\?\.purchasesOpen === true;/);
  assert.match(app, /<b>Free during the beta<\/b>/);
  // Buy and restore buttons are only rendered on the purchasesOpen branch.
  const view = app.slice(app.indexOf("VIEWS.subscriptions = () =>"), app.indexOf("VIEWS.subscriptions.after"));
  assert.ok(view.indexOf("!purchasesOpen ?") < view.indexOf("data-storekit-buy"), "closed branch comes first");
});

test("the privacy policy matches how Watch voice and tester invites really work", () => {
  const fs = require("node:fs"), path = require("node:path");
  const read = f => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
  const policy = read("legal-pages.js");
  // The watch records audio and the server has OpenAI transcribe it (watch-coach.js), not Apple dictation.
  assert.match(read("mobile/targets/watch/VoiceCoach.swift"), /send\(\["audio": data\.base64EncodedString\(\)\]\)/);
  assert.match(read("watch-coach.js"), /audio\/transcriptions/);
  assert.doesNotMatch(policy, /Watch questions are transcribed by Apple dictation/);
  assert.match(policy, /On Apple Watch, what you say to Coach is recorded on the watch and sent to our server, which has OpenAI turn it into text/);
  // Tester invites store hashes, a name and dates (tester-access.js).
  assert.match(read("tester-access.js"), /hash: digest\(token\)/);
  assert.match(policy, /<h3>Tester invites<\/h3>/);
});
