// TEST SANDBOX ONLY (branch claude/coach-first-sandbox; never merge). Keeps the AI settings and drops every other
// production setting before anything reads them, so no worker, repair, notification, purchase or stored data can start.
{
  const keep = /^(?:PORT|PATH|HOME|HOSTNAME|TZ|LANG|NODE_[A-Z_]+|OPENAI_API_KEY|OPENAI_MODEL(?:_DIALOGUE|_DIALOGUE_STRONG)?|TEST_OIDC_REPOSITORY|OPENAI_REALTIME_MODEL)$/;
  for (const name of Object.keys(process.env)) if (!keep.test(name)) delete process.env[name];
  // AI routes need some passcode to be set; this one is random and known to nobody. The test signs in with GitHub's token.
  process.env.APP_PASSCODE = require("node:crypto").randomBytes(32).toString("hex");
  process.env.TEST_AI_DAILY_REQUESTS = "400";
  // Results are served from memory at /coach-first-report.txt; every workout in them is made up by the test.
  const cf = globalThis.__cf = {log:"", session:null, add:d => { cf.log += d; process.stdout.write(String(d)); }};
  const http = require("node:http"), create = http.createServer;
  http.createServer = handler => create((req, res) => {
    const text = (type, body) => { res.writeHead(200, {"Content-Type":type, "Cache-Control":"no-store"}); res.end(body); };
    if (req.url.startsWith("/coach-first-report.txt")) return text("text/plain; charset=utf-8", (cf.log || "no output yet").replace(/AIUSE.*\n/g, "").slice(Number(new URL(req.url, "http://x").searchParams.get("from")) || 0) + " LEN " + cf.log.replace(/AIUSE.*\n/g, "").length);
    if (req.url.startsWith("/coach-first-usd")) return text("application/json", JSON.stringify(globalThis.__usd || 0));
    if (req.url.startsWith("/coach-first-model")) { globalThis.__model = new URL(req.url, "http://x").searchParams.get("m"); return text("application/json", JSON.stringify({used:globalThis.__used || "", usd:globalThis.__usd || 0})); }
    if (req.url.startsWith("/coach-first-session")) return text("application/json", JSON.stringify(cf.session));
    return handler(req, res);
  });
  const real = globalThis.fetch, total = {requests:0, usd:0}, LIMIT = 0.45;
  const PRICE = {"gpt-6-luna":[.1,.01,.5], "gpt-6.1-terra":[1,.1,5], "gpt-6.2-sol":[2,.2,10]}, rate = m => Object.entries(PRICE).find(([k]) => m.startsWith(k))?.[1] || [8, .8, 40];
  globalThis.fetch = async (url, options) => {
    if (!String(url).startsWith("https://api.openai.com/")) return real(url, options);
    if (String(url).endsWith("/realtime/calls")) { cf.session = JSON.parse(options.body.get("session")); return new Response("v=0\r\nm=audio 1 x\r\n"); }
    if (total.usd >= LIMIT) return new Response("{}", {status:503});
    if (globalThis.__model && options?.body && /\/responses$/.test(String(url))) { const b = JSON.parse(options.body); b.model = globalThis.__model; options = {...options, body:JSON.stringify(b)}; }
    total.requests++;
    const res = await real(url, options);
    try {
      const body = await res.clone().json(), u = body.usage || {}, cached = u.input_tokens_details?.cached_tokens || 0, [i, c, o] = rate(String(body.model));
      const usd = ((u.input_tokens || 0) - cached) / 1e6 * i + cached / 1e6 * c + (u.output_tokens || 0) / 1e6 * o; total.usd += usd; globalThis.__used = String(body.model); globalThis.__usd = total.usd;
      cf.add('\n'+`AIUSE ${total.requests} ${body.model} ${body.status} in=${u.input_tokens} cached=${cached} out=${u.output_tokens} usd=${usd.toFixed(6)} total=${total.usd.toFixed(5)}`);
    } catch { total.usd += .05; cf.add("\nAIUSE unreadable " + res.status); }
    return res;
  };
}
// BeyondRep server: serves the installable web app and proxies AI requests so the API key never reaches the phone.
const http = require("http");
const fs = require("fs");
const path = require("path");
const { timingSafeEqual, createHash, createHmac, randomUUID } = require("node:crypto");
const { createGracefulShutdown } = require("./server-shutdown");
const { selectProvider, requestCompletion, computeDialogueMaxTokens, completeForFeature, modelFor, ProviderError } = require("./ai-provider");
const { liveModel, retirement } = require("./model-lifecycle");
function retiringModels(env = process.env) {
  const names = ["OPENAI_MODEL", "OPENAI_REALTIME_MODEL", ...Object.keys(env).filter(k => /^OPENAI_MODEL_[A-Z_]+$/.test(k))];
  return [...new Set(names)].map(k => ({k, r:retirement(String(env[k] || "").trim())})).filter(x => x.r).map(({k, r}) => ({variable:k, ...r}));
}
const { createGenericSpeechCache } = require("./generic-speech-cache");
const { watchCoachTurn } = require("./watch-coach");
const { createUsageLedger } = require("./ai-usage");
const { createRequestGate, createRouteWindow } = require("./ai-request-limits");
const { createLiveBudgetGuard } = require("./ai-budget-store");
const { buildBusinessSummary, buildCommandCenterData, answerOwnerAdvisorQuestion } = require("./owner-business-advisor");
const { createTestFlightReporting } = require("./owner-testflight-reporting");
const testFlightReporting = createTestFlightReporting();
const { evaluateOperations } = require("./owner-ops-monitor");
const { createOwnerAutomationStore } = require("./owner-automation-store");
const { createOwnerNotificationAdapter } = require("./owner-notification-adapter");
const { createRepairPipeline } = require("./repair-manager");
const { createAutonomousProjectScope } = require("./autonomous-project-scope");
const { CODEX_AUDIT_FINDINGS } = require("./repair-agent");
const { createAutonomousCoachLoop } = require("./autonomous-coach-loop");
const { createOpenAITextAdapter, runVirtualCustomerBatch } = require("./autonomous-virtual-customers");
const { createAutonomousUxLedger } = require("./autonomous-ux-ledger");
const DESIGNER = require("./coach-designer");
const { UNIFIED_REALTIME_TOOLS, COACH_LIMITS} = require("./public/coach-unified-tools");
const LEGAL_PAGES = require("./legal-pages");
const requestGate = createRequestGate(process.env);
if (requestGate.invalid.length) console.warn("AI paused: invalid limit settings:", requestGate.invalid.join(", "));

const { lookup, barcodeValid } = require("./barcode");
const { webBuildFingerprint, minNativeVersion, appFiles, stampServiceWorker } = require("./web-build");
const { coachAudio, guidedSpeech, streamGuidedSpeech, speechModel, voiceModel, previewCue, recurringCueSpec } = require("./coach-voice");
const { selectedProvider, voiceIdFor } = require("./voice-provider");
const { createVoiceBudget } = require("./voice-budget");
const { REALTIME_SPEECH_MODEL } = require("./realtime-speech");
const { startCoachCall, hangUpCall } = require("./live-coach");
const { createVoiceMeter, voiceMicrosPerMinute, voiceCost } = require("./live-voice-meter");
const MODEL_CHECK = require("./model-compare");
const COST_PROBE = require("./cost-probe");
const SWITCHES = require("./feature-switches").featureSwitches();
if (SWITCHES.unknown.length) console.warn("Ignored unknown RW_DISABLED_FEATURES:", SWITCHES.unknown.join(", "));
const { createResearchLookup, publicResearch, programmingEvidence } = require("./training-research");
const trainingResearch = createResearchLookup();
const { createReferenceStatus, referenceAnchors: fitnessReferences } = require("./fitness-test-sources");
const fitnessReferenceStatus=createReferenceStatus();

const PORT = process.env.PORT || 3000;
const PROVIDER = selectProvider(process.env);
// Coach intelligence and spoken delivery are separate providers. ElevenLabs is optional and never receives
// a client credential; when it is absent or incomplete the existing OpenAI voice path remains the fallback.
const VOICE_PROVIDER = selectedProvider(process.env, {openAIProvider:PROVIDER?.name === "openai" ? PROVIDER : null});
const VOICE_BUDGET = createVoiceBudget({dailyLimit:process.env.RW_ELEVENLABS_DAILY_CHAR_LIMIT, monthlyLimit:process.env.RW_ELEVENLABS_MONTHLY_CHAR_LIMIT});
const PASS = process.env.APP_PASSCODE || "";
// Owner-approved test credential for automated real-AI tests (2026-12-17). Railway stores only its SHA-256
// (TEST_PASSCODE_SHA256), never the credential. It works only on the AI routes below, needs at least 32 characters,
// has its own daily request cap (TEST_AI_DAILY_REQUESTS, default 150) and never replaces the app passcode.
const TEST_PASS_HASH = /^[0-9a-f]{64}$/.test(process.env.TEST_PASSCODE_SHA256 || "") ? Buffer.from(process.env.TEST_PASSCODE_SHA256, "hex") : null;
const TEST_DAILY_CAP = Math.max(0, Math.min(2000, Number(process.env.TEST_AI_DAILY_REQUESTS) || 150));
const testUse = {day:"", count:0};
// The real-AI test workflow can also sign in with a GitHub OIDC token (no stored secret; see test-oidc.js).
// Off unless TEST_OIDC_REPOSITORY is set; it shares the test credential's daily cap.
const { createGithubOidcVerifier } = require("./test-oidc.js");
const { runSmoke:runCoachReleaseSmoke } = require("./coach-live-smoke-scenarios");
const testOidc = createGithubOidcVerifier({repository:process.env.TEST_OIDC_REPOSITORY || "", workflowPath:".github/workflows/real-ai-coach.yml"});
// Owner-approved (2026-12-17): the iPhone app carries its own AI key so nobody who installs it types a passcode.
// The key never leaves the server except to that build. The TestFlight upload workflow fetches it at build time with a GitHub OIDC
// token from that workflow on main (no stored GitHub secret), and the app sends it like the passcode. Rotate it by
// changing APP_BUILD_KEY_VERSION on Railway and rebuilding; the web app keeps using APP_PASSCODE.
// The key is derived on the server from the app passcode (bump APP_BUILD_KEY_VERSION to rotate), so no new secret
// is ever typed or copied anywhere; it is off unless APP_BUILD_KEY_REPOSITORY is set.
const BUILD_KEY = !process.env.APP_BUILD_KEY_REPOSITORY ? "" : (process.env.APP_BUILD_KEY || "").length >= 32 ? process.env.APP_BUILD_KEY
  : PASS ? createHmac("sha256", PASS).update(`beyondrep-app-build-key:${process.env.APP_BUILD_KEY_VERSION || "1"}`).digest("base64url") : "";
const buildKeyOidc = createGithubOidcVerifier({repository:process.env.APP_BUILD_KEY_REPOSITORY || "", workflowPath:".github/workflows/ios-testflight.yml",
  audience:"beyondrep-app-build-key", refPattern:/^refs\/heads\/main$/});
function buildKeyMatches(header) {
  // Once the owner retires the shared key in the Owner Center, installed apps need their own invite code.
  if (!BUILD_KEY || typeof header !== "string" || TESTERS.sharedKeyRetired) return false;
  const a = Buffer.from(header), b = Buffer.from(BUILD_KEY);
  return a.length === b.length && timingSafeEqual(a, b);
}
function testCredential(header) {
  if (!TEST_PASS_HASH || typeof header !== "string" || header.length < 32 || header.length > 256) return false;
  return timingSafeEqual(createHash("sha256").update(header).digest(), TEST_PASS_HASH);
}
function testBudgetLeft(now = new Date()) {
  const day = now.toISOString().slice(0, 10);
  if (testUse.day !== day) { testUse.day = day; testUse.count = 0; }
  if (testUse.count >= TEST_DAILY_CAP) return false;
  testUse.count++;
  return true;
}
const PUB = path.join(__dirname, "public");
// Automatic updates: computed once per process (a deploy starts a new process with the new files).
const WEB_BUILD = webBuildFingerprint(PUB), MIN_NATIVE = minNativeVersion();
const SW_STAMPED = (() => {
  try {
    const body = Buffer.from(stampServiceWorker(fs.readFileSync(path.join(PUB, "sw.js"), "utf8"), WEB_BUILD, appFiles(PUB)), "utf8");
    return {body, etag:`"sw-${createHash("sha1").update(body).digest("base64url").slice(0, 22)}"`};
  } catch { return null; }
})();
const INDEX_STAMPED = (() => {
  try {
    const raw = fs.readFileSync(path.join(PUB, "index.html"), "utf8");
    const stamped = raw.replace("<head>", `<head><meta name="rw-web-build" content="${WEB_BUILD}">`);
    const body = Buffer.from(stamped, "utf8");
    return {body, etag:`"idx-${createHash("sha1").update(body).digest("base64url").slice(0, 22)}"`};
  } catch { return null; }
})();
const {createDeviceAccess, equalSecret, cookie, PENDING_COOKIE} = require("./ai-device-access");
const DEVICE_ACCESS = createDeviceAccess(process.env.RW_AI_ACCESS_FILE,process.env.RW_AI_ACCESS_ADMIN_KEY,{publicDir:PUB,warn:console.warn});
function sameDeviceOrigin(req){
  if(req.headers["sec-fetch-site"]==="cross-site")return false;
  if(!req.headers.origin)return true;
  try{
    const origin=new URL(req.headers.origin), host=process.env.RAILWAY_PUBLIC_DOMAIN||req.headers.host;
    return origin.host===host&&(!process.env.RAILWAY_PUBLIC_DOMAIN||origin.protocol==="https:");
  }catch{return false;}
}
// Never let an arbitrary client choose its own rate-limit bucket. Set RW_TRUST_PROXY=1 only when the deployment's
// edge proxy is known to overwrite X-Forwarded-For with the real client chain.
const TRUST_PROXY = process.env.RW_TRUST_PROXY === "1";
function clientAddress(req) {
  const socket = String(req.socket?.remoteAddress || "").trim();
  if (!TRUST_PROXY) return socket || "unknown";
  const forwarded = String(req.headers["x-forwarded-for"] || "").split(",").map(v => v.trim()).filter(Boolean);
  return forwarded[0] || socket || "unknown";
}
// RW-VOICE.17: the generic audio cache folder is created privately at startup (Railway containers start empty).
const AUDIO_CACHE_DIR = process.env.RW_GENERIC_AUDIO_CACHE_DIR?.trim() || "";
let audioCacheReady = false;
if (AUDIO_CACHE_DIR && path.isAbsolute(AUDIO_CACHE_DIR) && !path.resolve(AUDIO_CACHE_DIR).startsWith(PUB)) {
  try { require("node:fs").mkdirSync(AUDIO_CACHE_DIR, {recursive:true, mode:0o700}); audioCacheReady = true; }
  catch (error) { console.warn("Generic audio cache unavailable:", error.code || error.message); }
}
const previewCache = createGenericSpeechCache(audioCacheReady ? AUDIO_CACHE_DIR : "",{publicDir:PUB});
const { createFeedbackStore } = require("./feedback");
const FEEDBACK = createFeedbackStore(process.env.RW_FEEDBACK_FILE, {publicDir:PUB, warn:console.warn});
// Live sandbox diagnostics live next to the problem-report file (same private volume). RW_OWNER_KEY unlocks the
// Owner Center; without it the dashboard endpoints answer 503 and nothing can be read back.
const { createDiagnosticsStore } = require("./diagnostics-store");
const { createEntitlementStore } = require("./entitlement-store");
const { isProductionRuntime, verifyTransactionPayload, parseAppleServerNotification } = require("./subscription-verifier");
const { createAccountPurgeService } = require("./account-purge");
const DIAG_DIR = process.env.RW_DIAGNOSTICS_DIR?.trim() || (process.env.RW_FEEDBACK_FILE ? path.dirname(process.env.RW_FEEDBACK_FILE) : "");
const budgetGuard = createLiveBudgetGuard(process.env, { filePath: DIAG_DIR && path.isAbsolute(DIAG_DIR) ? path.join(DIAG_DIR, "ai-budget-ledger.json") : "" });
const DIAG = createDiagnosticsStore(DIAG_DIR, {publicDir:PUB, ownerKey:process.env.RW_OWNER_KEY || "", warn:console.warn});
// External TestFlight: one-time invite codes swapped for a private token per tester (see tester-access.js).
const { createTesterAccess } = require("./tester-access");
const TESTERS = createTesterAccess(process.env.RW_TESTER_DIR?.trim() || DIAG_DIR, {publicDir:PUB, warn:console.warn});
const CURRENT_REVISION = /^[0-9a-f]{7,40}$/i.test(process.env.RAILWAY_GIT_COMMIT_SHA || "") ? process.env.RAILWAY_GIT_COMMIT_SHA.slice(0, 8) : "";
const OWNER_NOTIFIER = createOwnerNotificationAdapter();
const OWNER_AUTOMATION = createOwnerAutomationStore(DIAG_DIR, {warn:console.warn, notificationAdapter: OWNER_NOTIFIER});
const AUTONOMOUS_PROJECT = createAutonomousProjectScope();
const REPAIR_PIPELINE = createRepairPipeline(DIAG_DIR, { projectScope: AUTONOMOUS_PROJECT, ownerAutomation: OWNER_AUTOMATION, currentVersion: CURRENT_REVISION, warn: console.warn });
if (DIAG_DIR) { try { REPAIR_PIPELINE.importAuditFindings(CODEX_AUDIT_FINDINGS); } catch {} }
const AUTONOMOUS_DIR = process.env.RW_AUTONOMOUS_COACH_DIR?.trim() || (DIAG_DIR ? path.join(DIAG_DIR, "autonomous-coach") : "");
const AUTONOMOUS_UX_DIR = process.env.RW_AUTONOMOUS_UX_DIR?.trim() || (DIAG_DIR ? path.join(DIAG_DIR, "autonomous-ux") : "");
const AUTONOMOUS_UX_LEDGER = createAutonomousUxLedger(AUTONOMOUS_UX_DIR);
const AUTONOMOUS_CUSTOMER_MODEL = process.env.RW_AUTONOMOUS_CUSTOMER_MODEL?.trim() || "";
const AUTONOMOUS_EVALUATOR_MODEL = process.env.RW_AUTONOMOUS_EVALUATOR_MODEL?.trim() || "";
const AUTONOMOUS_COACH_MODEL = process.env.RW_AUTONOMOUS_COACH_MODEL?.trim() || PROVIDER?.model || "";
const AUTONOMOUS_TIMEOUT_MS = Number(process.env.RW_AUTONOMOUS_TIMEOUT_MS) || 30000;
const AUTONOMOUS_CUSTOMER = createOpenAITextAdapter({ key: process.env.RW_AUTONOMOUS_CUSTOMER_API_KEY?.trim() || PROVIDER?.key, model: AUTONOMOUS_CUSTOMER_MODEL, role: "customer", timeoutMs: AUTONOMOUS_TIMEOUT_MS });
const AUTONOMOUS_COACH = PROVIDER?.name === "openai" ? createOpenAITextAdapter({ key: PROVIDER.key, model: AUTONOMOUS_COACH_MODEL, role: "coach", timeoutMs: AUTONOMOUS_TIMEOUT_MS }) : null;
const AUTONOMOUS_EVALUATOR = createOpenAITextAdapter({ key: process.env.RW_AUTONOMOUS_EVALUATOR_API_KEY?.trim() || PROVIDER?.key, model: AUTONOMOUS_EVALUATOR_MODEL, role: "evaluator", timeoutMs: AUTONOMOUS_TIMEOUT_MS });
const AUTONOMOUS_CAMPAIGN_TARGET = Number(process.env.RW_AUTONOMOUS_CAMPAIGN_TARGET) || 0;
const AUTONOMOUS_CAMPAIGN_BATCH_SIZE = Number(process.env.RW_AUTONOMOUS_BATCH_SIZE) || 1;
const AUTONOMOUS_MODELS_INDEPENDENT = Boolean(
  AUTONOMOUS_CUSTOMER && AUTONOMOUS_EVALUATOR && AUTONOMOUS_COACH &&
  AUTONOMOUS_CUSTOMER_MODEL !== AUTONOMOUS_COACH_MODEL &&
  AUTONOMOUS_EVALUATOR_MODEL !== AUTONOMOUS_COACH_MODEL
);
const AUTONOMOUS_LOOP = createAutonomousCoachLoop({
  directory: AUTONOMOUS_DIR,
  enabled: process.env.RW_AUTONOMOUS_COACH === "1",
  approved: process.env.RW_AUTONOMOUS_COACH_APPROVED === "1" && AUTONOMOUS_MODELS_INDEPENDENT,
  intervalMs: process.env.RW_AUTONOMOUS_COACH_INTERVAL_MS,
  dailyBudgetUsd: process.env.RW_AUTONOMOUS_COACH_DAILY_USD,
  autoRepair: process.env.RW_AUTONOMOUS_AUTO_REPAIR === "1",
  campaignTarget: AUTONOMOUS_CAMPAIGN_TARGET,
  campaignBatchSize: AUTONOMOUS_CAMPAIGN_BATCH_SIZE,
  runOnStart: process.env.RW_AUTONOMOUS_RUN_ON_START === "1",
  runVirtualCustomers: async ({ budgetUsd, count }) => runVirtualCustomerBatch({
    customerModel: AUTONOMOUS_CUSTOMER,
    coachModel: AUTONOMOUS_COACH,
    evaluatorModel: AUTONOMOUS_MODELS_INDEPENDENT ? AUTONOMOUS_EVALUATOR : null,
    count: count || AUTONOMOUS_CAMPAIGN_BATCH_SIZE,
    maxTurns: Number(process.env.RW_AUTONOMOUS_MAX_TURNS) || 4,
    budgetUsd,
  }),
  onVerifiedFinding: async finding => {
    const sensitive = finding.severity === "critical" || /security|privacy|billing|destructive|architecture|auth|account/i.test(`${finding.feature} ${finding.rootCause} ${finding.scenario}`);
    return REPAIR_PIPELINE.submitDeveloperIssue({
      title: `Coach capability gap: ${finding.scenario}`,
      description: `Independent evaluation verified a ${finding.rootCause} weakness in ${finding.feature}. ${finding.evidence}`,
      category: ["coach", "nutrition", "workout", "timer", "music", "sync"].includes(finding.feature) ? finding.feature : "coach",
      kind: sensitive ? "improvement" : "defect",
      priority: sensitive ? "high" : finding.severity,
      expected: finding.expectedBehavior,
      actual: finding.actualClass,
      autonomous: true,
      confirmed: true,
      acceptanceCriteria: [finding.expectedBehavior, finding.regressionTest ? `Permanent regression protection: ${finding.regressionTest}` : "Test unseen conversational variations and verify application state."],
    }, { autoDispatch: !sensitive && process.env.RW_AUTONOMOUS_REPAIR_DISPATCH === "1" });
  },
  warn: console.warn,
});
if (process.env.RW_AUTONOMOUS_COACH === "1") AUTONOMOUS_LOOP.start();
let autoRepairTimer = null;
function scheduleAutoRepairReconcile() {
  if (!DIAG.enabled || autoRepairTimer) return;
  autoRepairTimer = setTimeout(() => {
    autoRepairTimer = null;
    REPAIR_PIPELINE.reconcileAndDispatch(DIAG.rawEvents ? DIAG.rawEvents() : [], {
      statuses: DIAG.rawStatuses ? DIAG.rawStatuses() : {},
      autoDispatch: true,
    }).catch(() => {});
  }, 1500);
  if (typeof autoRepairTimer.unref === "function") autoRepairTimer.unref();
}
let autoRepairMaintenanceTimer = null;
function scheduleAutoRepairMaintenance(delayMs = 5000) {
  if (!DIAG.enabled || autoRepairMaintenanceTimer || !REPAIR_PIPELINE.summary().dispatchConfigured) return;
  autoRepairMaintenanceTimer = setTimeout(async () => {
    autoRepairMaintenanceTimer = null;
    try {
      if (process.env.RW_AUTONOMOUS_REPAIR_DISPATCH === "1" && typeof REPAIR_PIPELINE.dispatchPendingRepairs === "function") {
        await REPAIR_PIPELINE.dispatchPendingRepairs();
      }
      await REPAIR_PIPELINE.runGitHubMaintenance({
        branch: "main",
        autoDispatch: process.env.RW_AUTONOMOUS_REPAIR_DISPATCH === "1",
      });
    } catch {}
    scheduleAutoRepairMaintenance(15 * 60 * 1000);
  }, Math.max(1000, Number(delayMs) || 5000));
  if (typeof autoRepairMaintenanceTimer.unref === "function") autoRepairMaintenanceTimer.unref();
}
scheduleAutoRepairMaintenance();
const { createCoachMemoryStore } = require("./coach-memory-store");
const { createCoachMemoryRoutes } = require("./coach-memory-routes");
// Account data must never fall back to the app image or a diagnostics location.
const memoryMount = process.env.RAILWAY_VOLUME_MOUNT_PATH?.trim();
const MEMORY_DB_FILE = process.env.RW_COACH_MEMORY_FILE?.trim() ||
  (process.env.RAILWAY_ENVIRONMENT_NAME === "production" && memoryMount === "/data" && fs.existsSync(memoryMount)
    ? path.join(memoryMount, "coach-memory", "coach.sqlite") : "");
let MEMORY_STORE = {enabled:false};
try { MEMORY_STORE = createCoachMemoryStore(MEMORY_DB_FILE, {publicDir:PUB, warn:console.warn}); }
catch { console.warn("Persistent Coach memory unavailable; local Coach and workouts remain available."); }
const allowMemory = createRouteWindow({requests:60});
// Sign in with Apple: tokens must be for this app (bundle IDs from RW_APPLE_BUNDLE_IDS, default the iPhone app's).
const { createAppleIdentity } = require("./apple-identity");
const APPLE_IDENTITY = createAppleIdentity({audiences:(process.env.RW_APPLE_BUNDLE_IDS || "com.robert.repwright").split(",").map(v => v.trim()).filter(Boolean)});
const MEMORY_ROUTES = createCoachMemoryRoutes(MEMORY_STORE, {
  send, readBody, sameOrigin:sameDeviceOrigin, allowRate:allowMemory, appleIdentity:APPLE_IDENTITY, clientAddress,
});

// Purchases and account deletion must use the same durable subject. A shared app/device pass is intentionally
// still supported for beta access, but a signed-in account always owns its purchases under acct_<id>.
function signedInAccount(req) {
  return typeof MEMORY_STORE.getSessionAccount === "function" ? MEMORY_STORE.getSessionAccount(req.headers) : null;
}
function entitlementSubject(req, tester = null) {
  const accountId = signedInAccount(req)?.id || tester?.accountId;
  if (accountId) return `acct_${accountId}`;
  const passHeader = typeof req.headers["x-rw-pass"] === "string" ? req.headers["x-rw-pass"] : "";
  return createHash("sha256").update(passHeader || String(req.headers.cookie || "device")).digest("hex").slice(0, 32);
}
function storeAccountToken(accountId) {
  const h = createHash("sha256").update(`beyondrep-storekit:${accountId}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
// Cloud backup copies live beside the account database, on the same private volume.
const { createCloudBackupStore, createCloudBackupRoutes } = require("./cloud-backup-store");
let CLOUD_BACKUPS = {enabled:false};
try { if (MEMORY_STORE.enabled) CLOUD_BACKUPS = createCloudBackupStore(path.join(path.dirname(MEMORY_DB_FILE), "cloud-backups.sqlite"), {publicDir:PUB, warn:console.warn}); }
catch { console.warn("Cloud backup unavailable; backups to Files still work."); }
const CLOUD_BACKUP_ROUTES = createCloudBackupRoutes(CLOUD_BACKUPS, {
  send, readBody, sameOrigin:sameDeviceOrigin, allowRate:createRouteWindow({requests:60}), // same as account memory: two phones on one Wi-Fi share this
  resolveOwner:req => MEMORY_ROUTES.resolveOwner(req), isDeleted:owner => ACCOUNT_PURGE.isDeleted(owner),
});
const PLAN_LIMITS_MOD = require("./plan-limits");
// Plan allowances apply only once paid plans are open (same switch as purchasesOpen); the beta stays unlimited.
const PLAN_LIMITS = PLAN_LIMITS_MOD.createPlanLimits({
  filePath: process.env.RW_PLAN_USAGE_FILE?.trim() || (DIAG_DIR ? path.join(DIAG_DIR, "plan-usage.json") : ""),
  enforced: process.env.RW_PURCHASES_OPEN === "1",
});
// App Review and the owner can see and test plans before they open to everyone: signed-in emails, comma separated.
const PREVIEW_EMAILS = new Set(String(process.env.RW_PURCHASES_PREVIEW_EMAILS || "").toLowerCase().split(",").map(e => e.trim()).filter(Boolean));
function purchasesPreview(req) {
  return PREVIEW_EMAILS.size > 0 && PREVIEW_EMAILS.has(String(signedInAccount(req)?.email || "").trim().toLowerCase());
}
const LIVE_MODEL = () => liveModel(process.env.OPENAI_REALTIME_MODEL?.trim() || "gpt-realtime-1.5");
const VOICE_METER = createVoiceMeter({
  limits: PLAN_LIMITS,
  hangUp: callId => hangUpCall(PROVIDER, callId),
  // The spending ledger holds the whole reservation until the call is over, then keeps what the call really used.
  onSettled: ({ budget }, seconds) => budget ? budgetGuard.finish({ period: budget.period, actor: budget.actor, operation: budget.operation,
    outcome: "billed", charge: Math.min(budget.estimate, voiceCost(seconds, budget.perMinute)) }) : Promise.resolve(),
});
VOICE_METER.resume();
const ENTITLEMENTS = createEntitlementStore(process.env.RW_ENTITLEMENTS_FILE?.trim() || (DIAG_DIR ? path.join(DIAG_DIR, "entitlements.json") : ""));
const VERIFIED_SUBS = new Map();
const ACCOUNT_PURGE = createAccountPurgeService({
  tombstoneFile: DIAG_DIR ? path.join(DIAG_DIR, "account-tombstones.json") : "",
  onPurgeEntitlements: id => {
    VERIFIED_SUBS.delete(id);
    if (process.env.NODE_ENV !== "production" && !process.env.RAILWAY_ENVIRONMENT && process.env.RW_SIMULATE_PURGE_FAILURE === "entitlements") return false;
    return ENTITLEMENTS.purgeSubject(id);
  },
  onPurgeSync: id => {
    if (process.env.NODE_ENV !== "production" && !process.env.RAILWAY_ENVIRONMENT && process.env.RW_SIMULATE_PURGE_FAILURE === "sync") return false;
    VERIFIED_SUBS.delete(id);
    if (CLOUD_BACKUPS.enabled && id.startsWith("acct_") && !CLOUD_BACKUPS.purgeOwner(`acct:${id.slice("acct_".length)}`)) return false;
    if (DIAG_DIR && path.isAbsolute(DIAG_DIR)) {
      const syncFiles = [
        path.join(DIAG_DIR, `sync-${id}.json`),
        path.join(DIAG_DIR, "sync", `${id}.json`),
      ];
      for (const sf of syncFiles) {
        try {
          if (fs.existsSync(sf)) fs.unlinkSync(sf);
          if (fs.existsSync(sf)) return false;
        } catch {
          return false;
        }
      }
    }
    return !VERIFIED_SUBS.has(id);
  },
  onPurgeCoachMemory: owner => {
    if (process.env.NODE_ENV !== "production" && !process.env.RAILWAY_ENVIRONMENT && process.env.RW_SIMULATE_PURGE_FAILURE === "coachMemory") return false;
    if (!MEMORY_STORE || !MEMORY_STORE.enabled || typeof MEMORY_STORE.deleteAccountCompletely !== "function") return true;
    const res = MEMORY_STORE.deleteAccountCompletely(owner);
    return res?.ok === true && res?.verifiedZeroRemaining === true;
  },
});
const usageSummaryCache = { file:"", mtimeMs:0, size:0, value:null };
function usageSummary() {
  // Counts by feature from the private AI usage ledger (no content, no cost estimate).
  const file = process.env.RW_USAGE_LEDGER_FILE;
  if (!file) return null;
  try {
    const st = fs.statSync(file);
    if (usageSummaryCache.file === file && usageSummaryCache.mtimeMs === st.mtimeMs && usageSummaryCache.size === st.size && usageSummaryCache.value) {
      return usageSummaryCache.value;
    }
    const now = Date.now(), byFeature = {}, day = {}, week = {};
    for (const line of fs.readFileSync(file, "utf8").split("\n")) {
      if (!line) continue;
      let e; try { e = JSON.parse(line); } catch { continue; }
      const t = Date.parse(e.date || ""), f = String(e.feature || "other").slice(0, 40);
      byFeature[f] = (byFeature[f] || 0) + 1;
      if (now - t < 864e5) day[f] = (day[f] || 0) + 1;
      if (now - t < 7 * 864e5) week[f] = (week[f] || 0) + 1;
    }
    const value = {byFeature, day, week};
    usageSummaryCache.file = file; usageSummaryCache.mtimeMs = st.mtimeMs; usageSummaryCache.size = st.size; usageSummaryCache.value = value;
    return value;
  } catch { return null; }
}
const recordUsage = createUsageLedger(process.env.RW_USAGE_LEDGER_FILE, {publicDir:PUB, warn:console.warn,
  rates:{elevenlabsPer1kCharacters:Number(process.env.RW_ELEVENLABS_COST_PER_1K_CHAR_USD)}});
if (process.env.RW_USAGE_LEDGER_FILE) {
  try {
    const rows = fs.readFileSync(process.env.RW_USAGE_LEDGER_FILE, "utf8").split("\n").slice(-100000).map(line => { try { return JSON.parse(line); } catch { return null; } });
    VOICE_BUDGET.seed(rows);
  } catch {}
}
function completeAi(feature, options, imageCount = 0, modelFeature = feature) {
  return completeForFeature(PROVIDER, modelFeature, {...options,
    onUsage: process.env.RW_USAGE_LEDGER_FILE ? event => recordUsage({...event, feature, provider:PROVIDER.name, imageCount}) : undefined
  });
}
async function voiceAttempt(feature, model, perform, cacheStatus = "disabled", provider = VOICE_PROVIDER, estimatedCharacters = 0) {
  const reservation = provider?.name === "elevenlabs" ? VOICE_BUDGET.admit(estimatedCharacters) : null;
  if (reservation && !reservation.ok) {
    const error = new Error("Voice usage limit reached."); error.status = 429; error.code = `voice_${reservation.code}_limit`; throw error;
  }
  if (!process.env.RW_USAGE_LEDGER_FILE) {
    try { return await perform(observed => VOICE_BUDGET.settle(reservation, observed?.usage?.characters)); }
    finally { VOICE_BUDGET.settle(reservation, 0); }
  }
  const started = Date.now();
  let status = "failed", usage;
  try {
    const result = await perform(observed => { usage = observed; VOICE_BUDGET.settle(reservation, observed?.usage?.characters); });
    if (result) status = "completed";
    return result;
  } finally {
    VOICE_BUDGET.settle(reservation, usage?.usage?.characters);
    await recordUsage({feature, model, provider:provider?.name || PROVIDER?.name, status, latencyMs:Date.now() - started, usage, cacheStatus});
  }
}
const MP = path.join(__dirname, "node_modules", "@mediapipe", "tasks-vision");
const ZX = path.join(__dirname, "node_modules", "@zxing", "browser", "umd", "zxing-browser.min.js");
const CACHE = path.join(__dirname, ".cache");
const POSE_URL = "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/latest/pose_landmarker_lite.task";
const POSE_FILE = path.join(CACHE, "pose_landmarker_lite.task");

const TYPES = {".html":"text/html; charset=utf-8",".js":"text/javascript; charset=utf-8",".mjs":"text/javascript; charset=utf-8",".css":"text/css",".woff2":"font/woff2",".json":"application/json",".webmanifest":"application/manifest+json",".png":"image/png",".svg":"image/svg+xml",".wasm":"application/wasm",".task":"application/octet-stream",".ico":"image/x-icon",".webp":"image/webp",".m4a":"audio/mp4",".jpg":"image/jpeg"};

// Download the pose model once so the phone loads it from this server (and the service worker can cache it for offline use).
async function ensurePoseModel() {
  try {
    if (fs.existsSync(POSE_FILE) && fs.statSync(POSE_FILE).size > 1e6) return;
    fs.mkdirSync(CACHE, {recursive:true});
    const r = await fetch(POSE_URL);
    if (!r.ok) throw new Error("HTTP " + r.status);
    fs.writeFileSync(POSE_FILE, Buffer.from(await r.arrayBuffer()));
    console.log("pose model cached", fs.statSync(POSE_FILE).size, "bytes");
  } catch (e) { console.warn("pose model download failed:", e.message); }
}
ensurePoseModel();

// Independent route limits bound storage and preserve each endpoint's capacity.
const PER_MINUTE = 20;
const allowFeedback = createRouteWindow({requests:PER_MINUTE});
const allowDiagnostics = createRouteWindow({requests:60});
const allowOwner = createRouteWindow({requests:30});
const allowBarcode = createRouteWindow({requests:PER_MINUTE});
const allowAI = createRouteWindow({requests:PER_MINUTE});
const allowDeviceAccess = createRouteWindow({requests:40});
const allowDeviceRequest = createRouteWindow({requests:4});
// Invite codes: a few tries a minute per address, and a ceiling on wrong guesses from everyone together.
const allowInviteTry = createRouteWindow({requests:5});
const allowOwnerTesters = createRouteWindow({requests:40});
const allowInviteMiss = createRouteWindow({requests:60, windowMs:60 * 60 * 1000});
const allowDeviceAdmin = createRouteWindow({requests:20});

// Security headers on every response (audit): no framing by other sites, no referrer leaks, only the device
// features the app uses (camera, microphone, location for outdoor runs), HTTPS remembered by the browser.
const SECURITY_HEADERS = {
  "X-Content-Type-Options":"nosniff", "Referrer-Policy":"no-referrer", "X-Frame-Options":"SAMEORIGIN",
  "Permissions-Policy":"camera=(self), microphone=(self), geolocation=(self), payment=(), usb=(), serial=(), bluetooth=(), hid=()",
  "Strict-Transport-Security":"max-age=31536000",
};
// Strict Content-Security-Policy (audit): everything loads from this server; no inline or injected script can
// run; WebAssembly is allowed for the on-device camera (MediaPipe) and photo text reading (Tesseract) engines.
const APP_CSP = ["default-src 'self'", "script-src 'self' 'wasm-unsafe-eval'", "worker-src 'self' blob:",
  "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob:", "media-src 'self' data: blob:", "font-src 'self'",
  "connect-src 'self'", "object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'self'"].join("; ");
function headersWith(extra) {
  const csp = extra["Content-Security-Policy"];
  return {...SECURITY_HEADERS, ...extra, "Content-Security-Policy":csp ? `${csp}; frame-ancestors 'self'` : APP_CSP};
}
function send(res, code, body, type = "application/json", extra = {}) {
  res.writeHead(code, headersWith({"Content-Type":type, ...extra}));
  res.end(typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}
const STATIC = require("./static-assets").createStaticCache();
function serveFile(res, file, cache, extra = {}, req = null) {
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return send(res, 404, "Not found", "text/plain");
    // App files: compressed body and ETag/304 (startup reliability). Range requests and very large files stream as before.
    if (req && !req.headers.range && st.size <= 8 * 1024 * 1024) {
      let out;
      try { out = STATIC.respond(file, st, req); } catch { out = null; }
      if (out) {
        res.writeHead(out.status, headersWith({"Content-Type":TYPES[path.extname(file)] || "application/octet-stream", "Cache-Control":cache, ...extra, ...out.headers}));
        return res.end(req.method === "HEAD" || !out.body ? undefined : out.body);
      }
    }
    res.writeHead(200, headersWith({"Content-Type":TYPES[path.extname(file)] || "application/octet-stream", "Content-Length":st.size, "Cache-Control":cache, ...extra}));
    // A read error must end this response, not crash the server.
    fs.createReadStream(file).on("error", () => res.destroy()).pipe(res);
  });
}
function readBody(req, max = 12e6) {
  return new Promise((resolve, reject) => {
    let n = 0; const chunks = [];
    req.on("data", c => { n += c.length; if (n > max) { reject(new Error("too large")); req.destroy(); } else chunks.push(c); });
    req.on("end", () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString() || "{}")); } catch (e) { reject(e); } });
    req.on("error", reject);
  });
}
function extractJson(t) {
  const s = t.indexOf("{"), e = t.lastIndexOf("}");
  if (s < 0 || e < 0) throw new Error("The AI didn't return structured data.");
  return JSON.parse(t.slice(s, e + 1));
}
// Each task sends only what that feature needs.
async function aiTask(b, {designLeft = () => true, onDesign = () => {}} = {}) {
  // Coach's own request is fitted to COACH_LIMITS by the app, rules first; other tasks keep the smaller cap.
  const sys = String(b.system || "").slice(0, b.task === "coach" ? COACH_LIMITS.system : 20000);
  switch (b.task) {
    case "coach": {
      if (!Array.isArray(b.messages)) throw new ProviderError("Send at least one coach message.", 400);
      const messages = b.messages.slice(-14).filter(m => m && typeof m.content === "string")
        .map(m => ({role:m.role === "assistant" ? "assistant" : "user", content:m.content.slice(0, COACH_LIMITS.message)}));
      if (!messages.length) throw new ProviderError("Send at least one coach message.", 400);
      // Hybrid routing: the app marks complex or ambiguous turns "strong"; usage is still recorded as dialogue.
      const strong = b.tier === "strong";
      const tools = b.unifiedTools === true ? UNIFIED_REALTIME_TOOLS : undefined;
      const maxTokens = computeDialogueMaxTokens(messages, { strong, unifiedTools: Boolean(tools) });
      // Plan design goes to the planning model when it's a different one: at once if this turn is already there (a
      // correction or the data it asked for), otherwise when the everyday model hands the turn over.
      const plan = Boolean(tools) && modelFor(PROVIDER, "coach-design") !== modelFor(PROVIDER, "dialogue") && designLeft();
      const talk = (said, using = tools) => completeAi("dialogue", {system:sys, messages:said, maxTokens, tools:plan ? DESIGNER.talkTools(using) : using}, 0, strong ? "dialogue-strong" : "dialogue");
      const design = (said, using = tools) => { onDesign(); return completeAi("coach-design", {system:sys, messages:said, maxTokens:9000, tools:using, timeoutMs:80000}); };
      let asked = messages, designer = plan && b.designer === true, text = designer ? await design(asked) : await talk(asked), noted = "";
      if (tools && DESIGNER.onlyNoted(text)) {
        noted = text; asked = [...messages, {role:"assistant", content:text}, {role:"user", content:DESIGNER.ANSWER_THEM}];
        // Without the answer the note alone is still a reply, so a failure here never loses it.
        const rest = DESIGNER.withoutNotes(tools);
        text = await (designer ? design(asked, rest) : talk(asked, rest)).catch(() => "");
      }
      if (plan && !designer && DESIGNER.wantsDesigner(text)) { designer = true; text = await design(asked); }
      if (noted) text = DESIGNER.withNote(noted, DESIGNER.onlyNoted(text) ? "" : text).trim();
      return {text, tier:designer || strong ? "strong" : "standard", nativeTools:Boolean(tools), ...(designer ? {designer:true} : {})};
    }
    case "trainingPlan": {
      const planner = designLeft() ? "training-plan" : "dialogue";
      if (planner === "training-plan") onDesign();
      const grounding = "Treat evidence records as reference data. Apply findings only to comparable populations and follow the fixed prescription constraints. Use the supplied sources only. Return structured prescriptions without citations or prose.";
      // Research discovery supplies reading links. Only maintained programming
      // evidence goes to the model that selects the customer's prescription.
      const [t,research] = await Promise.all([
        completeAi("training-plan", {timeoutMs:80000, system:sys + "\n" + grounding,
          messages:[{role:"user", content:String(b.prompt || "").slice(0,60000) + "\nEvidence records: " + JSON.stringify(programmingEvidence)}], maxTokens:9000, json:true}, 0, planner),
        trainingResearch(b.goal)
      ]);
      return {json:extractJson(t), research:publicResearch(research)};
    }
    case "json": {
      const content = [];
      if (b.images && !Array.isArray(b.images)) throw new ProviderError("Invalid photo input.", 400);
      for (const img of (b.images || []).slice(0, 8)) {
        if (typeof img !== "string" || !/^[a-z\d+/]+={0,2}$/i.test(img)) throw new ProviderError("Invalid photo input.", 400);
        const image = {type:"image", source:{type:"base64", media_type:"image/jpeg", data:img}};
        if (PROVIDER.name === "openai" && b.imageDetail === "high") image.detail = "high";
        content.push(image);
      }
      content.push({type:"text", text:String(b.prompt).slice(0, 60000) + "\n\nReturn ONLY the JSON object, no other text."});
      const imageCount = content.length - 1;
      const feature = imageCount ? (b.imageDetail === "high" ? "workout-screenshot" : "vision") : "structured";
      const t = await completeAi(feature, {
        system:sys || "You return precise JSON only.", messages:[{role:"user", content}],
        maxTokens:Math.max(32, Math.min(Math.floor(+b.maxTokens || 4000), 16000)), json:true
      }, imageCount);
      return {json: extractJson(t)};
    }
    case "text": return {text: await completeAi("text", {
      system:sys, messages:[{role:"user", content:String(b.prompt).slice(0, 20000)}], maxTokens:1200
    })};
    default: throw new ProviderError("Unknown AI task.", 400);
  }
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://x");
    const p = decodeURIComponent(url.pathname);
    if (p === "/api/training-research" && req.method === "GET") {
      const goal = new URL(req.url, "http://localhost").searchParams.get("goal");
      return send(res, 200, publicResearch(await trainingResearch(goal)));
    }
    if (p.startsWith("/api/fitness-reference/") && req.method === "GET"){
      const id=p.slice("/api/fitness-reference/".length), media={"Cache-Control":"no-store"};
      if(url.search||!Object.hasOwn(fitnessReferences,id))return send(res,404,{error:"Unknown fitness reference."},undefined,media);
      return send(res,200,await fitnessReferenceStatus(id),undefined,media);
    }
    if (p === "/api/health") {
      const device=DEVICE_ACCESS.enabled?DEVICE_ACCESS.status(req.headers):null;
      const protectedAI=!!(PASS||DEVICE_ACCESS.enabled);
      return send(res, 200, {
        ok:true, ai:!!(PROVIDER && protectedAI && !requestGate.paused), aiPaused:requestGate.paused,
        passcode:protectedAI&&!device?.authorized, model:protectedAI ? (PROVIDER ? liveModel(PROVIDER.model) : null) : null,
        // Models named in Railway variables that OpenAI is retiring (swapped automatically on the shutdown day).
        ...(protectedAI && retiringModels().length ? {modelRetirements:retiringModels()} : {}),
        provider:protectedAI ? PROVIDER?.name || null : null,
         voiceProvider:protectedAI ? VOICE_PROVIDER?.name || null : null,
         voiceFallbackReason:protectedAI ? VOICE_PROVIDER?.voiceFallbackReason || null : null,
        ...(device?{deviceAccess:{enabled:true,authorized:device.authorized,pending:device.pending}}:{}),
        ...(TESTERS.enabled?{testerInvites:{enabled:true,sharedKeyRetired:TESTERS.sharedKeyRetired}}:{}),
        reports:FEEDBACK.enabled, diagnostics:DIAG.enabled, owner:!!DIAG.ownerReady, coachMemory:MEMORY_STORE.enabled, audioCache:audioCacheReady, guidedCueLookup:audioCacheReady,
        autonomousCoach: (() => { const ac = AUTONOMOUS_LOOP.status(); const rp = REPAIR_PIPELINE.summary(); return { enabled: ac.control.enabled, status: ac.status, independentModels: AUTONOMOUS_MODELS_INDEPENDENT, lastError: ac.lastError, lastRun: ac.lastRun ? { at: ac.lastRun.at, ok: ac.lastRun.ok, reason: ac.lastRun.reason || ac.lastRun.error || null, conversations: ac.lastRun.conversations || 0, costUsd: ac.lastRun.costUsd || 0, failures: ac.lastRun.failures || 0 } : null, campaign: ac.campaign ? { target: ac.campaign.target, completed: ac.campaign.completed, queued: ac.campaign.queued, status: ac.campaign.status } : null, metrics: { runs: ac.metrics.runs, conversations: ac.metrics.conversations, verifiedDefects: ac.metrics.verifiedDefects, repairs: ac.metrics.repairs, costUsd: ac.metrics.costUsd, measurements: ac.metrics.measurements || null, performance: ac.metrics.performance || null, repairLifecycle: ac.metrics.repairLifecycle || null }, repairLifecycle: rp.lifecycle, agentAvailability: rp.agentAvailability }; })(),
        autonomousUx: AUTONOMOUS_UX_LEDGER.status(),
        limits:{perMinute:PER_MINUTE, daily:requestGate.dailyLimit > 0 ? requestGate.dailyLimit : null},
        disabled:SWITCHES.disabled,
        // Owner decision 2026-12-22: testers see "Free during the beta" and no buy buttons until purchases are certified.
        // Set RW_PURCHASES_OPEN=1 in Railway to show Subscribe and Restore again; no app update needed.
        purchasesOpen:process.env.RW_PURCHASES_OPEN === "1" || purchasesPreview(req),
        formCheck:process.env.RW_ENABLE_FORM_CHECK === "1",
        bundleId:process.env.RW_APPLE_BUNDLE_ID || "com.robert.repwright",
        serverVersion:require("./package.json").version,
        appVersion:(() => { try { return require("./mobile/app.json").expo.version; } catch { return null; } })(),
        // BR3-20: which deployed commit is answering, so incidents name the exact build. Public anyway (open repository).
        commit:/^[0-9a-f]{7,40}$/i.test(process.env.RAILWAY_GIT_COMMIT_SHA || "") ? process.env.RAILWAY_GIT_COMMIT_SHA.slice(0, 7) : null,
        // Automatic updates: the deployed web app's content fingerprint, and the oldest compatible iPhone app version.
        web:WEB_BUILD, minNative:MIN_NATIVE
      }, undefined, {"Cache-Control":"no-store",...(device?.renewCookie?{"Set-Cookie":device.renewCookie}:{})});
    }
    if (p.startsWith("/api/coach-memory")) {
      return await MEMORY_ROUTES.handle(req, res, p, url, DEVICE_ACCESS);
    }
    if (p === "/api/cloud-backup" || p.startsWith("/api/cloud-backup/")) {
      return await CLOUD_BACKUP_ROUTES(req, res, p);
    }
    if (p.startsWith("/api/ai-access/")) {
      const noStore={"Cache-Control":"no-store"};
      if(!DEVICE_ACCESS.enabled)return send(res,503,{error:"Trusted device access is unavailable."},undefined,noStore);
      const ip=clientAddress(req);
      const admin=p.startsWith("/api/ai-access/admin/");
      if(!(admin?allowDeviceAdmin:allowDeviceAccess)(ip))return send(res,429,{error:"Please wait before requesting access again."},undefined,noStore);
      if(admin&&!DEVICE_ACCESS.adminAuthorized(req.headers["x-rw-access-key"]))return send(res,401,{error:"Access administrator required."},undefined,noStore);
      if(p==="/api/ai-access/admin/list"&&req.method==="GET")return send(res,200,DEVICE_ACCESS.list(),undefined,noStore);
      if(req.method!=="POST"||!/^application\/json(?:;|$)/i.test(req.headers["content-type"]||"")||
         !sameDeviceOrigin(req))return send(res,400,{error:"Invalid access request."},undefined,noStore);
      const body=await readBody(req,4096);
      if(!body||typeof body!=="object"||Array.isArray(body))return send(res,400,{error:"Invalid access request."},undefined,noStore);
      if(admin){
        const ok=p==="/api/ai-access/admin/approve"?DEVICE_ACCESS.approve(body.id):
          p==="/api/ai-access/admin/revoke"?DEVICE_ACCESS.revoke(body.id):false;
        return send(res,ok?200:404,{ok},undefined,noStore);
      }
      if(p==="/api/ai-access/disconnect")return send(res,200,{status:"disconnected"},undefined,{...noStore,"Set-Cookie":DEVICE_ACCESS.disconnect(req.headers)});
      if(DEVICE_ACCESS.authorized(req.headers))return send(res,200,{status:"connected"},undefined,noStore);
      let result;
      const agent=String(req.headers["user-agent"]||"");
      if(p==="/api/ai-access/request"){
        if(!allowDeviceRequest(ip))return send(res,429,{error:"Please wait before requesting access again."},undefined,noStore);
        result=DEVICE_ACCESS.request(req.headers,agent);
      }else if(p==="/api/ai-access/redeem")result=DEVICE_ACCESS.redeem(req.headers,agent);
      else if(p==="/api/ai-access/migrate"){
        if(!equalSecret(req.headers["x-rw-pass"],PASS))return send(res,401,{error:"Request trusted device access in Settings."},undefined,noStore);
        result=DEVICE_ACCESS.migrate(agent);
      }else return send(res,404,{error:"Unknown access request."},undefined,noStore);
      const {cookie:issued,...response}=result;
      const cookies=issued?(result.status==="connected"?[issued,cookie(PENDING_COOKIE,"",0)]:issued):null;
      const status={connected:200,pending:202,expired:410,full:429}[result.status];
      return send(res,status,response,undefined,{...noStore,...(cookies?{"Set-Cookie":cookies}:{})});
    }
    if (p === "/api/diagnostics" && req.method === "POST") {
      const ip = clientAddress(req);
      if (!allowDiagnostics(ip)) return send(res, 429, {error:"Too many diagnostic batches."});
      if (!DIAG.enabled) return send(res, 503, {error:"Diagnostics aren't collected on this server.", collected:false});
      let body;
      try { body = await readBody(req, 64000); } catch { return send(res, 400, {error:"Invalid batch."}); }
      const result = await DIAG.submit(body);
      if (result.ok) scheduleAutoRepairReconcile();
      return result.ok ? send(res, 200, {ok:true, acked:result.acked}, undefined, {"Cache-Control":"no-store"}) : send(res, result.status, {error:"The batch couldn't be stored."});
    }
    // Owner Center → Testers has its own request allowance: one Owner Center visit already uses most of the shared one.
    if (p === "/api/owner/testers" || p.startsWith("/api/owner/testers/")) {
      const ip = clientAddress(req);
      const noStore = {"Cache-Control":"no-store"};
      if (!allowOwnerTesters(ip)) return send(res, 429, {error:"Too many requests. Wait a minute."}, undefined, noStore);
      if (!DIAG.enabled || !DIAG.ownerReady) return send(res, 503, {error:"The Owner Center isn't set up on this server.", configured:false}, undefined, noStore);
      // Wrong keys still count against the shared owner allowance, so this route doesn't widen key guessing
      // (a request with no key yet, before the owner has typed it, doesn't).
      const ownerKeyTried = String(req.headers["x-owner-key"] || "");
      if (!DIAG.ownerOk(ownerKeyTried)) { if (ownerKeyTried) allowOwner(ip); return send(res, 401, {error:"Owner key required."}, undefined, noStore); }
      if (p === "/api/owner/testers" && req.method === "GET") {
        if (!TESTERS.enabled) return send(res, 503, {error:"Tester invites aren't set up on this server."}, undefined, noStore);
        return send(res, 200, {ok:true, ...TESTERS.list(), sharedKeyConfigured:!!BUILD_KEY}, undefined, noStore);
      }
      if (p.startsWith("/api/owner/testers/") && req.method === "POST") {
        if (!TESTERS.enabled) return send(res, 503, {error:"Tester invites aren't set up on this server."}, undefined, noStore);
        let body; try { body = await readBody(req, 2048); } catch { return send(res, 400, {error:"Invalid request."}, undefined, noStore); }
      if (!body || typeof body !== "object" || Array.isArray(body)) return send(res, 400, {error:"Invalid request."}, undefined, noStore);
        const id = typeof body?.id === "string" ? body.id : "";
        if (p === "/api/owner/testers/invite") {
          const made = TESTERS.createInvite(body?.label);
          return made.ok ? send(res, 200, {ok:true, code:made.code, invite:made.invite}, undefined, noStore) : send(res, 400, {error:made.error}, undefined, noStore);
        }
        if (p === "/api/owner/testers/cancel") return TESTERS.cancelInvite(id) ? send(res, 200, {ok:true}, undefined, noStore) : send(res, 404, {error:"That invite isn't open."}, undefined, noStore);
        if (p === "/api/owner/testers/revoke") return TESTERS.revokeTester(id) ? send(res, 200, {ok:true}, undefined, noStore) : send(res, 404, {error:"That tester isn't active."}, undefined, noStore);
        if (p === "/api/owner/testers/shared-key") {
          if (typeof body?.retired !== "boolean") return send(res, 400, {error:"Say whether the shared key is retired."}, undefined, noStore);
          return send(res, 200, {ok:true, sharedKeyRetired:TESTERS.setSharedKeyRetired(body.retired)}, undefined, noStore);
        }
        return send(res, 404, {error:"Unknown tester action."}, undefined, noStore);
      }
      return send(res, 404, {error:"Not found."}, undefined, noStore);
    }
    if (p.startsWith("/api/owner/")) {
      const ip = clientAddress(req);
      if (!allowOwner(ip)) return send(res, 429, {error:"Too many requests."});
      if (!DIAG.enabled || !DIAG.ownerReady) return send(res, 503, {error:"The Owner Center isn't set up on this server.", configured:false});
      if (!DIAG.ownerOk(String(req.headers["x-owner-key"] || ""))) return send(res, 401, {error:"Owner key required."});
      const q = Object.fromEntries(new URL(req.url, "http://x").searchParams);
      const noStore = {"Cache-Control":"no-store"};
      if (p === "/api/owner/diagnostics" && req.method === "GET") {
        const report = DIAG.report(q), usage = usageSummary(), budget = budgetGuard.status();
        const requests = requestGate.status();
        const openSupportTickets = FEEDBACK.enabled ? FEEDBACK.list({status:"open", limit:500}).length : 0;
        const opsStatus = evaluateOperations({
          dailyRequests: requests.dailyRequests,
          dailyLimit: requests.dailyLimit,
          providerConfigured: !!PROVIDER,
          aiPaused: requests.paused,
          budgetStorageAvailable: budget.storageAvailable !== false,
          openSupportTickets,
          coverageLimited: true,
        });
        return send(res, 200, {...report, usage, budget, opsStatus, requestCounter:requests}, undefined, noStore);
      }
      if (p === "/api/owner/testflight-reporting" && req.method === "GET") {
        return send(res, 200, await testFlightReporting.getRoster(), undefined, noStore);
      }
      if (p === "/api/owner/diagnostics/directive" && req.method === "GET") {
        const text = DIAG.directive(q.id || "");
        return text ? send(res, 200, {text}, undefined, noStore) : send(res, 404, {error:"No such issue."});
      }
      if (p === "/api/owner/diagnostics/status" && req.method === "POST") {
        let body; try { body = await readBody(req, 4000); } catch { return send(res, 400, {error:"Invalid request."}); }
        const r = await DIAG.setStatus(body?.id, body?.status, body?.note || "");
        return r.ok ? send(res, 200, {ok:true}, undefined, noStore) : send(res, r.status, {error:"Couldn't update the issue."});
      }
      if (p === "/api/owner/feedback" && req.method === "GET") {
        return send(res, 200, {enabled:FEEDBACK.enabled, items:FEEDBACK.list(q)}, undefined, noStore);
      }
      // A support ticket is private evidence, never an agent instruction. Only a
      // separately authored owner reproduction can enter the normal dispatch queue.
      if (p === "/api/owner/feedback/repair" && req.method === "POST") {
        let body;
        try { body = await readBody(req, 6000); } catch { return send(res, 400, {error:"Invalid repair request."}); }
        const ticket = FEEDBACK.list({limit:500}).find(t=>t.receivedId && t.receivedId===body?.receipt);
        if (!ticket) return send(res, 404, {error:"Report unavailable. Refresh Support."});
        if (!["open","triaged"].includes(ticket.status) || ["idea","subscription"].includes(ticket.category))
          return send(res, 409, {error:"This ticket is not open for software repair."});
        const summary = typeof body.summary==="string" ? body.summary.trim() : "";
        const privacy = require("./public/problem-report");
        if (body.confirmed!==true || summary.length<12 || summary.length>800 || privacy.hasCredentialLikeText(summary) ||
            privacy.redact(summary)!==summary || (ticket.description && summary.includes(ticket.description)))
          return send(res, 400, {error:"Write a separate reproduction without customer text, contact details or credentials, then confirm."});
        const jobId = "support."+ticket.receivedId;
        const existing = REPAIR_PIPELINE.summary().jobs.find(j=>j.id===jobId);
        if (existing) return send(res, 200, {ok:true, duplicate:true, jobId, state:existing.state}, undefined, noStore);
        const category = {command:"coach",guidance:"coach",wake:"coach",audio:"music",data:"workout"}[ticket.category] || "other";
        // Enqueue synchronously before any dispatch. Retrying this receipt must not
        // dispatch twice, mark the ticket resolved or bypass the existing limits.
        const r = await REPAIR_PIPELINE.submitDeveloperIssue({jobId, category, confirmed:true,
          title:"Support defect in "+category+" · "+ticket.receivedId.slice(0,8), description:summary}, {autoDispatch:false});
        if (!r.ok) return send(res, r.status || 500, {error:r.error}, undefined, noStore);
        return send(res, 200, {ok:true, jobId, state:r.state, duplicate:r.duplicate}, undefined, noStore);
      }
      if (p === "/api/owner/feedback/status" && req.method === "POST") {
        let body; try { body = await readBody(req, 4000); } catch { return send(res, 400, {error:"Invalid request."}); }
        const r = await FEEDBACK.setStatus(body?.id, body?.status, body?.note || "");
        return r.ok ? send(res, 200, {ok:true}, undefined, noStore) : send(res, r.status, {error:"Couldn't update the support ticket."});
      }
      if (p === "/api/owner/entitlements" && req.method === "GET") {
        const sum = ENTITLEMENTS.listSummary();
        const b = budgetGuard.status();
        const openTickets = FEEDBACK.enabled ? FEEDBACK.list({ status: "open" }).length : 0;
        const businessSummary = buildBusinessSummary({
          activeSubscribers: sum.activeSubscriptionCount,
          lifetimeGrants: sum.activeLifetimeCount,
          aiSpendUsd: b?.totalUsd || 0,
          openTickets,
        });
        return send(res, 200, { ...sum, businessSummary }, undefined, noStore);
      }
      if (p === "/api/owner/entitlements/grant" && req.method === "POST") {
        let body; try { body = await readBody(req, 4000); } catch { return send(res, 400, {error:"Invalid request."}); }
        const r = ENTITLEMENTS.grantLifetimeElite({subject:body?.subject, reason:body?.reason});
        return r.ok ? send(res, 200, r, undefined, noStore) : send(res, 400, r, undefined, noStore);
      }
      if (p === "/api/owner/entitlements/revoke" && req.method === "POST") {
        let body; try { body = await readBody(req, 4000); } catch { return send(res, 400, {error:"Invalid request."}); }
        const r = ENTITLEMENTS.revokeGrant({subject:body?.subject, grantId:body?.grantId, reason:body?.reason});
        return r.ok ? send(res, 200, r, undefined, noStore) : send(res, 404, r, undefined, noStore);
      }
      if (p === "/api/owner/repairs" && req.method === "GET") {
        const pipe = REPAIR_PIPELINE.summary();
        const queue = DIAG.repairQueue({ regressionRegistry: OWNER_AUTOMATION.getRegressionRegistry(), dispatchConfigured: pipe.dispatchConfigured });
        return send(res, 200, { ...queue, pipeline: pipe }, undefined, noStore);
      }
      if (p === "/api/owner/ux" && req.method === "GET") {
        return send(res, 200, { ok: true, ...AUTONOMOUS_UX_LEDGER.status() }, undefined, noStore);
      }
      if (p === "/api/owner/ux/ingest" && req.method === "POST") {
        let body; try { body = await readBody(req, 262144); } catch { return send(res, 400, { error: "Invalid UX report." }, undefined, noStore); }
        const result = AUTONOMOUS_UX_LEDGER.record(body);
        return result.ok ? send(res, 200, result, undefined, noStore) : send(res, 400, result, undefined, noStore);
      }
      if (p === "/api/owner/repairs/run" && req.method === "POST") {
        let body = {}; try { body = await readBody(req, 4000); } catch {}
        const pending = typeof REPAIR_PIPELINE.dispatchPendingRepairs === "function" && body?.autoDispatch !== false
          ? await REPAIR_PIPELINE.dispatchPendingRepairs()
          : { attempted: 0, dispatchedCount: 0, results: [] };
        const r = await REPAIR_PIPELINE.reconcileAndDispatch(DIAG.rawEvents ? DIAG.rawEvents() : [], {
          statuses: DIAG.rawStatuses ? DIAG.rawStatuses() : {},
          autoDispatch: body?.autoDispatch !== false,
        });
        return send(res, 200, { ...r, pending }, undefined, noStore);
      }
      if (p === "/api/owner/repairs/report" && req.method === "POST") {
        let body; try { body = await readBody(req, 262144); } catch { return send(res, 400, { error: "Invalid issue report payload." }); }
        const r = await REPAIR_PIPELINE.submitDeveloperIssue(body, { autoDispatch: body?.autoDispatch !== false });
        return r.ok ? send(res, 200, r, undefined, noStore) : send(res, r.status || 400, r, undefined, noStore);
      }
      if (p === "/api/owner/repairs/manage" && req.method === "POST") {
        let body; try { body = await readBody(req, 8000); } catch { return send(res, 400, { error: "Invalid management payload." }); }
        const r = await REPAIR_PIPELINE.manageDevelopmentTask(body || {});
        return r.ok ? send(res, 200, r, undefined, noStore) : send(res, r.status || 400, r, undefined, noStore);
      }
      if (p === "/api/owner/repairs/update" && req.method === "POST") {
        let body; try { body = await readBody(req, 8000); } catch { return send(res, 400, {error:"Invalid request."}); }
        const r = REPAIR_PIPELINE.recordVerification(body?.jobId, body || {});
        return r.ok ? send(res, 200, r, undefined, noStore) : send(res, r.status || 400, r, undefined, noStore);
      }
      if (p === "/api/owner/repairs/import-audit" && req.method === "POST") {
        const r = REPAIR_PIPELINE.importAuditFindings(CODEX_AUDIT_FINDINGS);
        return send(res, 200, r, undefined, noStore);
      }
      if (p === "/api/owner/repairs/github-maintenance" && req.method === "POST") {
        let body; try { body = await readBody(req, 4000); } catch { return send(res, 400, {error:"Invalid request."}); }
        if (!body || typeof body !== "object" || Array.isArray(body)) {
          return send(res, 400, {error:"Invalid maintenance payload."});
        }
        if (body.branch !== undefined && (
          typeof body.branch !== "string" ||
          !/^[A-Za-z0-9_./-]{1,80}$/.test(body.branch) ||
          body.branch.includes("..") ||
          body.branch.startsWith("-") ||
          body.branch.startsWith("/") ||
          body.branch.endsWith("/")
        )) {
          return send(res, 400, {error:"Invalid branch name."});
        }
        if (body.autoDispatch !== undefined && typeof body.autoDispatch !== "boolean") {
          return send(res, 400, {error:"autoDispatch must be a boolean."});
        }
        const branch = body.branch || "main";
        const r = await REPAIR_PIPELINE.runGitHubMaintenance({ branch, autoDispatch: body.autoDispatch === true });
        return send(res, 200, r, undefined, noStore);
      }
      if (p === "/api/owner/automation" && req.method === "GET") {
        const requests = requestGate.status();
        const openSupportTickets = FEEDBACK.enabled ? FEEDBACK.list({ status: "open", limit: 500 }).length : 0;
        const budget = budgetGuard.status();
        const opsStatus = evaluateOperations({
          dailyRequests: requests.dailyRequests,
          dailyLimit: requests.dailyLimit,
          providerConfigured: !!PROVIDER,
          aiPaused: requests.paused,
          budgetStorageAvailable: budget.storageAvailable !== false,
          openSupportTickets,
          coverageLimited: true,
        });
        const pipe = REPAIR_PIPELINE.summary();
        const repairQueue = DIAG.repairQueue({ regressionRegistry: OWNER_AUTOMATION.getRegressionRegistry(), dispatchConfigured: pipe.dispatchConfigured });
        const summary = OWNER_AUTOMATION.buildPrioritySummary({ opsStatus, repairQueue, openSupportTickets });
        const c = pipe.counts || {};
        const executiveHealth = {
          overallHealth: (summary.launchStatus === "action_required" || (c.criticalActive || 0) > 0 || (c.reopened || 0) > 0 || (c.failed || 0) > 0)
            ? "critical"
            : (opsStatus.status === "attention" || (c.awaitingApproval || 0) > 0 || (c.active || 0) > 0)
              ? "attention"
              : "healthy",
          activeCriticalIncidents: c.criticalActive || 0,
          investigatingCount: c.investigating || 0,
          repairsInProgressCount: c.active || 0,
          repairsAwaitingApprovalCount: Math.max(c.awaitingApproval || 0, summary.pendingApprovalsCount || 0),
          completedRepairsCount: c.completed || 0,
          failedRepairsCount: c.failed || 0,
          recurringDefectsCount: c.reopened || 0,
          currentProductionVersion: CURRENT_REVISION ? `main+${CURRENT_REVISION}` : "local-dev",
          latestTestFlightBuild: process.env.RW_LATEST_TESTFLIGHT_BUILD || "1.5.1 (1001.24.1) — ASC",
          deploymentStatus: process.env.RAILWAY_ENVIRONMENT_NAME ? `railway:${process.env.RAILWAY_ENVIRONMENT_NAME}` : "local",
          aiSpend: { monthlyUsd: budget.totalUsd || 0, globalCapUsd: budget.globalCapUsd || 0, paused: !!budget.paused, storageAvailable: budget.storageAvailable !== false },
          repairSpend: { dailyUsd: pipe.dailyCostUsd || 0, monthlyUsd: pipe.monthlyCostUsd || 0, dailyCapUsd: pipe.limits?.dailyCostCeilingUsd || 5 },
          backupStatus: { exportEndpointReady: true, scheduledRailwayBackup: Boolean(process.env.RW_BACKUP_SCHEDULED === "1") },
          monitoringStatus: { blackBoxActive: true, diagnosticsActive: !!DIAG.enabled, autoTriageActive: !!DIAG.enabled },
        };
        executiveHealth.monitoringStatus.autonomousCoach = AUTONOMOUS_LOOP.status().status;
        return send(res, 200, { ...summary, repairQueue, repairPipeline: pipe, opsStatus, executiveHealth, autonomousCoach: AUTONOMOUS_LOOP.status() }, undefined, noStore);
      }
      if (p === "/api/owner/autonomous" && req.method === "GET") {
        return send(res, 200, { ok: true, autonomousCoach: AUTONOMOUS_LOOP.status(), independentModels: AUTONOMOUS_MODELS_INDEPENDENT }, undefined, noStore);
      }
      if (p === "/api/owner/autonomous" && req.method === "POST") {
        let body = {}; try { body = await readBody(req, 8000); } catch { return send(res, 400, { error: "Invalid autonomous control payload." }); }
        const action = String(body?.action || "");
        if (action === "run") return send(res, 200, await AUTONOMOUS_LOOP.runOnce({ reason: "owner_manual" }), undefined, noStore);
        if (action === "pause") return send(res, 200, { ok: true, autonomousCoach: AUTONOMOUS_LOOP.pause(body?.reason || "owner_paused") }, undefined, noStore);
        if (action === "stop") return send(res, 200, { ok: true, autonomousCoach: AUTONOMOUS_LOOP.pause(body?.reason || "owner_stopped") }, undefined, noStore);
        if (action === "resume") return send(res, 200, { ok: true, autonomousCoach: AUTONOMOUS_LOOP.resume() }, undefined, noStore);
        if (action === "start") return send(res, 200, { ok: true, autonomousCoach: AUTONOMOUS_LOOP.resume() }, undefined, noStore);
        if (action === "configure" && body?.config && typeof body.config === "object") return send(res, 200, { ok: true, autonomousCoach: AUTONOMOUS_LOOP.configure(body.config) }, undefined, noStore);
        return send(res, 400, { error: "Use run, pause, resume or configure." }, undefined, noStore);
      }
      if (p === "/api/owner/approvals/create" && req.method === "POST") {
        let body; try { body = await readBody(req, 16000); } catch { return send(res, 400, {error:"Invalid request."}); }
        const r = OWNER_AUTOMATION.createApproval(body);
        return r.ok ? send(res, 200, r, undefined, noStore) : send(res, r.status || 500, r, undefined, noStore);
      }
      if (p === "/api/owner/approvals/decide" && req.method === "POST") {
        let body; try { body = await readBody(req, 4000); } catch { return send(res, 400, {error:"Invalid request."}); }
        const r = OWNER_AUTOMATION.decideApproval(body?.id, { decision: body?.decision, reason: body?.reason || "" });
        if (r.ok && body?.decision === "approve") {
          // Approval is a resumable queue transition, not a request for the
          // owner to visit GitHub. Other eligible repairs continue in the same
          // bounded dispatch pass.
          r.resumed = await REPAIR_PIPELINE.dispatchPendingRepairs({ limit: 3 }).catch(error => ({ ok: false, error: String(error?.message || "resume failed").slice(0, 160) }));
        }
        return r.ok ? send(res, 200, r, undefined, noStore) : send(res, r.status || 500, r, undefined, noStore);
      }
      if (p === "/api/owner/notifications" && req.method === "GET") {
        const summary = OWNER_AUTOMATION.buildPrioritySummary();
        return send(res, 200, { ok: true, notifications: summary.notifications, approvals: summary.approvals }, undefined, noStore);
      }
      if (p === "/api/owner/notifications/preferences" && req.method === "POST") {
        let body; try { body = await readBody(req, 4000); } catch { return send(res, 400, {error:"Invalid notification preferences."}); }
        const r = OWNER_AUTOMATION.setNotificationPrefs(body || {});
        return r.ok ? send(res, 200, r, undefined, noStore) : send(res, r.status || 400, r, undefined, noStore);
      }
      if (p === "/api/owner/alerts/ack" && req.method === "POST") {
        let body; try { body = await readBody(req, 4000); } catch { return send(res, 400, {error:"Invalid request."}); }
        const r = OWNER_AUTOMATION.acknowledgeAlert(body?.id);
        return r.ok ? send(res, 200, r, undefined, noStore) : send(res, r.status || 400, r, undefined, noStore);
      }
      if (p === "/api/owner/monitoring/ingest" && req.method === "POST") {
        let body; try { body = await readBody(req, 64000); } catch { return send(res, 400, {error:"Invalid request."}); }
        const r = OWNER_AUTOMATION.ingestFeedbackBatch(body?.items, { source: body?.source || "app_store", build: body?.build || "" });
        return r.ok ? send(res, 200, r, undefined, noStore) : send(res, r.status || 400, r, undefined, noStore);
      }
      if (p === "/api/owner/regressions/record" && req.method === "POST") {
        let body; try { body = await readBody(req, 8000); } catch { return send(res, 400, {error:"Invalid request."}); }
        const r = OWNER_AUTOMATION.recordRegressionProtection(body);
        return r.ok ? send(res, 200, r, undefined, noStore) : send(res, r.status || 400, r, undefined, noStore);
      }
      if (p === "/api/owner/command-center" && req.method === "GET") {
        const requests = requestGate.status();
        const feedbackItems = FEEDBACK.enabled ? FEEDBACK.list({ limit: 200 }) : [];
        const openSupportTickets = feedbackItems.filter(f => f.status !== "resolved").length;
        const budget = budgetGuard.status();
        const opsStatus = evaluateOperations({
          dailyRequests: requests.dailyRequests,
          dailyLimit: requests.dailyLimit,
          providerConfigured: !!PROVIDER,
          aiPaused: requests.paused,
          budgetStorageAvailable: budget.storageAvailable !== false,
          openSupportTickets,
          coverageLimited: true,
        });
        const pipe = REPAIR_PIPELINE.summary();
        const repairQueue = DIAG.repairQueue({ regressionRegistry: OWNER_AUTOMATION.getRegressionRegistry(), dispatchConfigured: pipe.dispatchConfigured });
        const automationSummary = OWNER_AUTOMATION.buildPrioritySummary({ opsStatus, repairQueue, openSupportTickets });
        const diagnosticsReport = DIAG.report({});
        const entitlementsSummary = ENTITLEMENTS.listSummary();
        const cc = buildCommandCenterData({
          period: q.period || OWNER_AUTOMATION.getDashboardPrefs().period || "30d",
          customStart: q.start || null,
          customEnd: q.end || null,
          entitlementsSummary,
          budgetStatus: budget,
          requestStatus: requests,
          opsStatus,
          repairPipeline: pipe,
          automationSummary,
          diagnosticsReport,
          feedbackItems,
          currentRevision: CURRENT_REVISION,
          latestTestFlightBuild: process.env.RW_LATEST_TESTFLIGHT_BUILD || "1.5.1 (1001.24.1) — ASC",
          deploymentEnv: process.env.RAILWAY_ENVIRONMENT_NAME || "local",
          providerConfigured: !!PROVIDER,
          hostingMonthlyUsd: Number(process.env.RW_HOSTING_MONTHLY_USD || 20),
        });
        return send(res, 200, { ...cc, dashboardPrefs: OWNER_AUTOMATION.getDashboardPrefs(), automation: automationSummary, opsStatus }, undefined, noStore);
      }
      if (p === "/api/owner/advisor" && req.method === "POST") {
        let body; try { body = await readBody(req, 8000); } catch { return send(res, 400, {error:"Invalid request."}); }
        const requests = requestGate.status();
        const feedbackItems = FEEDBACK.enabled ? FEEDBACK.list({ limit: 200 }) : [];
        const openSupportTickets = feedbackItems.filter(f => f.status !== "resolved").length;
        const budget = budgetGuard.status();
        const opsStatus = evaluateOperations({ dailyRequests: requests.dailyRequests, dailyLimit: requests.dailyLimit, providerConfigured: !!PROVIDER, aiPaused: requests.paused, budgetStorageAvailable: budget.storageAvailable !== false, openSupportTickets, coverageLimited: true });
        const pipe = REPAIR_PIPELINE.summary();
        const repairQueue = DIAG.repairQueue({ regressionRegistry: OWNER_AUTOMATION.getRegressionRegistry(), dispatchConfigured: pipe.dispatchConfigured });
        const automationSummary = OWNER_AUTOMATION.buildPrioritySummary({ opsStatus, repairQueue, openSupportTickets });
        const cc = buildCommandCenterData({
          period: body?.period || "30d",
          entitlementsSummary: ENTITLEMENTS.listSummary(),
          budgetStatus: budget,
          requestStatus: requests,
          opsStatus,
          repairPipeline: pipe,
          automationSummary,
          diagnosticsReport: DIAG.report({}),
          feedbackItems,
          currentRevision: CURRENT_REVISION,
          latestTestFlightBuild: process.env.RW_LATEST_TESTFLIGHT_BUILD || "1.5.1 (1001.24.1) — ASC",
          deploymentEnv: process.env.RAILWAY_ENVIRONMENT_NAME || "local",
          providerConfigured: !!PROVIDER,
        });
        const ans = await answerOwnerAdvisorQuestion({
          question: body?.question || "",
          commandCenterData: cc,
          apiKey: process.env.OPENAI_API_KEY || "",
        });
        return ans.ok ? send(res, 200, ans, undefined, noStore) : send(res, 400, ans, undefined, noStore);
      }
      if (p === "/api/owner/preferences" && req.method === "POST") {
        let body; try { body = await readBody(req, 8000); } catch { return send(res, 400, {error:"Invalid request."}); }
        const r = OWNER_AUTOMATION.saveDashboardPrefs(body || {});
        return r.ok ? send(res, 200, r, undefined, noStore) : send(res, 500, r, undefined, noStore);
      }
      if (p === "/api/owner/backup/export" && req.method === "GET") {
        const snap = {
          exportedAt: new Date().toISOString(),
          commit: /^[0-9a-f]{7,40}$/i.test(process.env.RAILWAY_GIT_COMMIT_SHA || "") ? process.env.RAILWAY_GIT_COMMIT_SHA.slice(0, 7) : null,
          bundleId: process.env.RW_APPLE_BUNDLE_ID || "com.robert.repwright",
          budget: budgetGuard.status(),
          entitlements: ENTITLEMENTS.listSummary(),
          repairPipeline: REPAIR_PIPELINE.summary(),
          automation: OWNER_AUTOMATION.buildPrioritySummary({ opsStatus: { alerts: [] }, repairQueue: { jobs: [] }, openSupportTickets: 0 }),
        };
        return send(res, 200, snap, undefined, noStore);
      }
      return send(res, 404, {error:"Not found."});
    }
    if (p === "/api/entitlements" && req.method === "GET") {
      const noStore = {"Cache-Control":"no-store"};
      const passHeader = typeof req.headers["x-rw-pass"] === "string" ? req.headers["x-rw-pass"] : "";
      const deviceAuthorized = DEVICE_ACCESS.enabled && DEVICE_ACCESS.authorized(req.headers);
      const appPass = !!PASS && equalSecret(passHeader, PASS);
      const accountAuthorized = !!signedInAccount(req);
      if (!deviceAuthorized && !appPass && !accountAuthorized) return send(res, 401, {error:"Authentication required."}, undefined, noStore);
      const subject = entitlementSubject(req);
      if (ACCOUNT_PURGE.isDeleted(subject)) return send(res, 410, {error:"Account has been permanently deleted."}, undefined, noStore);
      const resolved = ENTITLEMENTS.resolveForAccount(subject);
      return send(res, 200, {ok:true, subject, ...resolved, planUsage:PLAN_LIMITS.usage({subject, tier:resolved?.tier || "free", enforced:purchasesPreview(req)})}, undefined, noStore);
    }
    // The signed-in account's purchase token: StoreKit stamps it on the transaction so a subscription can't land on
    // someone else's account. It is a one-way value, never the account ID or email.
    if (p === "/api/subscriptions/account-token" && req.method === "GET") {
      const noStore = {"Cache-Control":"no-store"};
      const account = signedInAccount(req);
      if (!account?.id) return send(res, 401, {error:"Sign in to your BeyondRep account before subscribing."}, undefined, noStore);
      return send(res, 200, {ok:true, appAccountToken:storeAccountToken(account.id)}, undefined, noStore);
    }
    // The phone says it left a live voice call. The server ends the call with OpenAI and counts the time by its own clock.
    if (p === "/api/live-coach/end" && req.method === "POST") {
      if (!sameDeviceOrigin(req)) return send(res, 400, {error:"Invalid request."});
      let body; try { body = await readBody(req, 1024); } catch { return send(res, 400, {error:"Invalid request."}); }
      const passHeader = typeof req.headers["x-rw-pass"] === "string" ? req.headers["x-rw-pass"] : "";
      const ended = typeof body?.call === "string" && await VOICE_METER.end(body.call, entitlementSubject(req, passHeader ? TESTERS.testerFor(passHeader) : null));
      return send(res, 200, {ok:true, ended:!!ended}, undefined, {"Cache-Control":"no-store"});
    }
    if (p === "/api/subscriptions/verify" && req.method === "POST") {
      const noStore = {"Cache-Control":"no-store"};
      if (!sameDeviceOrigin(req)) return send(res, 400, {error:"Invalid subscription verification request."}, undefined, noStore);
      const passHeader = typeof req.headers["x-rw-pass"] === "string" ? req.headers["x-rw-pass"] : "";
      const deviceAuthorized = DEVICE_ACCESS.enabled && DEVICE_ACCESS.authorized(req.headers);
      const appPass = !!PASS && equalSecret(passHeader, PASS);
      const accountAuthorized = !!signedInAccount(req);
      if (!deviceAuthorized && !appPass && !accountAuthorized) return send(res, 401, {error:"Authentication required."}, undefined, noStore);
      const subject = entitlementSubject(req);
      if (ACCOUNT_PURGE.isDeleted(subject)) return send(res, 410, {error:"Account has been permanently deleted."}, undefined, noStore);
      let body; try { body = await readBody(req, 16384); } catch { return send(res, 400, {error:"Invalid payload."}, undefined, noStore); }
      const v = verifyTransactionPayload(body);
      if (!v.ok) return send(res, v.statusCode || 403, {error:v.error}, undefined, noStore);
      // A purchase stamped for another account is refused, unless the person chose Restore and nobody holds it
      // (for example, they deleted the account that bought it). The signature still proves it came from their Apple ID.
      const signedIn = signedInAccount(req);
      // Without an account the subject is a hash of the shared app key, so one purchase would unlock everyone using it.
      if (!signedIn?.id && isProductionRuntime()) return send(res, 401, {error:"Sign in to your BeyondRep account to use this subscription."}, undefined, noStore);
      const chainOwner = ENTITLEMENTS.transactionOwner(v.originalTransactionId) || ENTITLEMENTS.transactionOwner(v.transactionId);
      if (chainOwner && chainOwner !== subject ||
          v.appAccountToken && v.appAccountToken !== (signedIn?.id ? storeAccountToken(signedIn.id) : "") && !(body.restore === true && signedIn?.id && !chainOwner)) {
        return send(res, 409, {ok:false, code:"other_account", error:"This subscription belongs to a different BeyondRep account. Sign in to the account that bought it."}, undefined, noStore);
      }
      if (v.status === "expired") {
        // Nothing to grant, and nothing to cut short: the grant ends on its own date, including Apple's grace period.
        return send(res, 200, {ok:true, subject, ...v, entitlements:ENTITLEMENTS.resolveForAccount(subject)}, undefined, noStore);
      }
      const claim = ENTITLEMENTS.claimTransaction(v.transactionId, subject);
      if (!claim.ok) {
        const code = claim.conflict ? 409 : claim.revoked ? 403 : /Durable/i.test(claim.error || "") ? 500 : 400;
        return send(res, code, {ok:false, error:claim.error}, undefined, noStore);
      }
      if (v.active) {
        const rec = ENTITLEMENTS.recordPurchase({ subject, tier: v.tier, transactionId: v.transactionId, originalTransactionId: v.originalTransactionId, purchaseDateMs: v.purchaseDateMs, environment: v.environment, expiresAtMs: v.expiresAtMs, familyShared: v.familyShared });
        if (!rec.ok) {
          return send(res, rec.revoked ? 403 : rec.conflict ? 409 : 500, {ok:false, error:rec.error || "Durable purchase write failed."}, undefined, noStore);
        }
        VERIFIED_SUBS.set(subject, v);
        return send(res, 200, {ok:true, subject, ...v, entitlements:rec.entitlements}, undefined, noStore);
      } else {
        const rev = ENTITLEMENTS.revokeByTransaction(v.transactionId, v.status);
        if (!rev.ok) {
          return send(res, 500, {ok:false, error:rev.error || "Durable transaction revocation write failed."}, undefined, noStore);
        }
        VERIFIED_SUBS.delete(subject);
        return send(res, 200, {ok:true, subject, ...v, entitlements:ENTITLEMENTS.resolveForAccount(subject)}, undefined, noStore);
      }
    }
    if (p === "/api/subscriptions/apple-webhook" && req.method === "POST") {
      const noStore = {"Cache-Control":"no-store"};
      // Apple sends no shared secret, so requiring one would refuse every real notice. The signature is the proof.
      let body; try { body = await readBody(req, 32768); } catch { return send(res, 400, {error:"Invalid notification."}, undefined, noStore); }
      const parsed = parseAppleServerNotification(body);
      if (!parsed.ok) return send(res, parsed.statusCode || 403, {error:parsed.error}, undefined, noStore);
      if (parsed.ignored) return send(res, 200, {ok:true, ignored:true, notificationType:parsed.notificationType}, undefined, noStore);
      if (parsed.notificationType === "REFUND_REVERSED") {
        const back = ENTITLEMENTS.reinstateTransaction(parsed.transactionId);
        if (!back.ok) return send(res, 500, {ok:false, error:back.error}, undefined, noStore);
      }
      if (parsed.status === "expired") {
        const ended = ENTITLEMENTS.expireByTransaction(parsed.transactionId, parsed.expiresAtMs, parsed.notificationType);
        if (!ended.ok) return send(res, 500, {ok:false, error:ended.error}, undefined, noStore);
      } else if (!parsed.active) {
        const rev = ENTITLEMENTS.revokeByTransaction(parsed.transactionId, parsed.notificationType);
        if (!rev.ok) return send(res, 500, {ok:false, error:rev.error || "Durable revocation write failed."}, undefined, noStore);
      } else {
        const ren = ENTITLEMENTS.applyRenewal({
          transactionId: parsed.transactionId,
          originalTransactionId: parsed.originalTransactionId,
          tier: parsed.tier,
          expiresAtMs: parsed.expiresAtMs,
          purchaseDateMs: parsed.purchaseDateMs,
          environment: parsed.environment,
          notificationType: parsed.notificationType,
        });
        if (!ren.ok) {
          const code = ren.revoked ? 403 : /Durable/i.test(ren.error || "") ? 500 : 422;
          return send(res, code, {ok:false, error:ren.error || "Durable renewal write failed."}, undefined, noStore);
        }
      }
      return send(res, 200, {ok:true, ...parsed}, undefined, noStore);
    }
    if (p === "/api/account/delete" && req.method === "POST") {
      const noStore = {"Cache-Control":"no-store"};
      if (!sameDeviceOrigin(req)) return send(res, 400, {error:"Invalid account deletion request."}, undefined, noStore);
      const sessionAcct = signedInAccount(req);
      if (!sessionAcct) {
        return send(res, 401, {error:"Sign in to the account you want to delete."}, undefined, noStore);
      }
      let body = null;
      try { body = await readBody(req, 4096); } catch { return send(res, 400, {error:"Invalid request body."}, undefined, noStore); }
      if (body?.confirm !== "DELETE") {
        return send(res, 400, {error:"Confirmation required (confirm: DELETE)."}, undefined, noStore);
      }
      // App and device access permit using the service, not deleting an account.
      const subject = `acct_${sessionAcct.id}`;
      const coachOwner = sessionAcct.owner;
      const purge = await ACCOUNT_PURGE.purgeAccount({ subject, coachOwner });
      if (!purge.ok) {
        return send(res, 500, {ok:false, deleted:false, status:purge.status || "incomplete", purge}, undefined, noStore);
      }
      if (TESTERS.enabled && typeof TESTERS.revokeAccount === "function") TESTERS.revokeAccount(sessionAcct.id);
      const clearedCookie = DEVICE_ACCESS.enabled ? DEVICE_ACCESS.disconnect(req.headers) : null;
      const clearMemCookie = typeof MEMORY_STORE.clearSessionCookieHeader === "function" ? MEMORY_STORE.clearSessionCookieHeader() : null;
      const cookies = [clearedCookie, clearMemCookie].filter(Boolean);
      return send(res, 200, {ok:true, deleted:true, disconnected:!!clearedCookie, purge}, undefined,
        {...noStore, ...(cookies.length ? {"Set-Cookie":cookies} : {})});
    }
    if (p === "/api/feedback" && req.method === "POST") {
      const ip = clientAddress(req);
      if (!allowFeedback(ip)) return send(res, 429, {error:"Too many reports. Try again in a minute."});
      if (!FEEDBACK.enabled) return send(res, 503, {error:"Problem reports aren’t collected on this server yet.", collected:false});
      let body;
      try { body = await readBody(req, 16000); } catch { return send(res, 400, {error:"Invalid report."}); }
      const result = await FEEDBACK.submit(body);
      return result.ok ? send(res, 200, {ok:true, duplicate:result.duplicate})
        : send(res, result.status, {error:result.status === 400 ? "Invalid report." : "The report couldn’t be saved. Try again later."});
    }
    if (p.startsWith("/api/barcode/") && req.method === "GET") {
      const code = p.slice("/api/barcode/".length);
      if (!barcodeValid(code)) return send(res, 400, {error:"Enter a valid UPC, EAN or GTIN barcode."});
      const ip = clientAddress(req);
      if (!allowBarcode(ip)) return send(res, 429, {error:"Too many barcode lookups. Try again in a minute."});
      try {
        const product = await lookup(code);
        if (!product) return send(res, 404, {error:"No usable nutrition entry was found. You can log it manually."});
        return send(res, 200, product);
      } catch { return send(res, 502, {error:"The food database is unavailable. Enter the label values manually."}); }
    }
    // Automatic AI access (owner, 2026-12-23): a phone signed in to a BeyondRep account gets its own private AI
    // token, no invite code. It spends the account's allowance and stops when the account signs out or is deleted.
    if (p === "/api/account/ai-access" && req.method === "POST") {
      const noStore = {"Cache-Control":"no-store"};
      if (!TESTERS.enabled) return send(res, 503, {error:"AI access isn't set up on this server."}, undefined, noStore);
      if (!sameDeviceOrigin(req)) return send(res, 400, {error:"Invalid request."}, undefined, noStore);
      const ip = clientAddress(req);
      if (!allowInviteTry(ip)) return send(res, 429, {error:"Too many tries. Wait a minute and try again."}, undefined, noStore);
      const account = typeof MEMORY_STORE.getSessionAccount === "function" ? MEMORY_STORE.getSessionAccount(req.headers) : null;
      if (!account) return send(res, 401, {error:"Sign in to your BeyondRep account to turn on Coach."}, undefined, noStore);
      if (ACCOUNT_PURGE.isDeleted(`acct_${account.id}`)) return send(res, 410, {error:"This account has been deleted."}, undefined, noStore);
      const result = TESTERS.issueForAccount(account.id, account.displayName || account.email || "Account",
        /iPhone|iPad/i.test(String(req.headers["user-agent"] || "")) ? "iPhone" : "");
      if (!result.ok) return send(res, result.full ? 429 : 400, {error:result.full ? "AI access is full right now. Try again later." : "Couldn't turn on AI access."}, undefined, noStore);
      return send(res, 200, {ok:true, token:result.token, account:{label:result.tester.label}}, undefined, noStore);
    }
    if (p === "/api/tester/redeem" && req.method === "POST") {
      const noStore = {"Cache-Control":"no-store"};
      if (!TESTERS.enabled) return send(res, 503, {error:"Tester invites aren't set up on this server."}, undefined, noStore);
      if (!sameDeviceOrigin(req)) return send(res, 400, {error:"Invalid request."}, undefined, noStore);
      const ip = clientAddress(req);
      if (!allowInviteTry(ip)) return send(res, 429, {error:"Too many tries. Wait a minute and try again."}, undefined, noStore);
      let body; try { body = await readBody(req, 2048); } catch { return send(res, 400, {error:"Invalid request."}, undefined, noStore); }
      if (!body || typeof body !== "object" || Array.isArray(body)) return send(res, 400, {error:"Invalid request."}, undefined, noStore);
      const result = TESTERS.redeem(body?.code, /iPhone|iPad/i.test(String(req.headers["user-agent"] || "")) ? "iPhone" : "");
      if (result.ok) return send(res, 200, {ok:true, token:result.token, tester:{label:result.tester.label}}, undefined, noStore);
      if (result.full) return send(res, 429, {error:"The tester list is full. Ask the owner to make room."}, undefined, noStore);
      if (!allowInviteMiss("all")) return send(res, 429, {error:"Too many tries. Wait a while and try again."}, undefined, noStore);
      return send(res, 400, {error:"That code didn't work. Check it, or ask for a new one (codes work once and expire after 14 days)."}, undefined, noStore);
    }
    if (p === "/api/tester/status" && req.method === "GET") {
      const noStore = {"Cache-Control":"no-store"};
      const tester = TESTERS.enabled ? TESTERS.testerFor(String(req.headers["x-rw-pass"] || "")) : null;
      return tester ? send(res, 200, {ok:true, tester:{label:tester.label}}, undefined, noStore)
        : send(res, 401, {error:"This invite access isn't active. Enter a new invite code in Settings → AI features."}, undefined, noStore);
    }
    if (p === "/api/app-build-key" && req.method === "POST") {
      const auth = String(req.headers.authorization || "");
      const claims = BUILD_KEY && buildKeyOidc && auth.startsWith("Bearer eyJ") ? await buildKeyOidc(auth.slice(7)) : null;
      if (!claims) return send(res, 403, {error:"Not allowed."}, undefined, {"Cache-Control":"no-store"});
      // A retired shared key is never handed to a new build: those builds ask for an invite code instead.
      return send(res, 200, {key:TESTERS.sharedKeyRetired ? "" : BUILD_KEY}, "application/json", {"Cache-Control":"no-store"});
    }
    if (["/api/ai", "/api/voice", "/api/live-coach", "/api/guided-voice", "/api/model-check", "/api/watch-coach"].includes(p) && req.method === "POST") {
      if (requestGate.paused) return send(res, 503, {error:"AI is paused. Manual workouts and logging still work."});
      if (!PROVIDER || !(PASS||DEVICE_ACCESS.enabled)) return send(res, 503, {error:"AI needs an API key and authorized access in Railway."});
      const ip = clientAddress(req);
      if (!allowAI(ip)) return send(res, 429, {error:"Too many AI requests — wait a minute."});
      const passHeader=typeof req.headers["x-rw-pass"]==="string"?req.headers["x-rw-pass"]:"";
      const deviceAuthorized=DEVICE_ACCESS.enabled&&sameDeviceOrigin(req)&&DEVICE_ACCESS.authorized(req.headers);
      const tester=!deviceAuthorized&&!equalSecret(passHeader,PASS)&&!buildKeyMatches(passHeader)?TESTERS.testerFor(passHeader):null;
      const appPass=equalSecret(passHeader,PASS)||buildKeyMatches(passHeader)||!!tester;
      const oidcClaims=!deviceAuthorized&&!appPass&&testOidc&&passHeader.startsWith("eyJ") ? await testOidc(passHeader) : null;
      const testPass=!deviceAuthorized&&!appPass&&(testCredential(passHeader)||!!oidcClaims);
      if (!deviceAuthorized&&!appPass&&!testPass) {
        return send(res,401,{error:TESTERS.enabled&&TESTERS.sharedKeyRetired?"Sign in to turn on Coach: Settings → AI features (Sign in with Apple or email). Testers can enter their invite code there.":DEVICE_ACCESS.enabled?"Connect this device in Settings → AI features.":"Wrong or missing app passcode. Enter it in Settings → AI."});
      }
      // The same identity purchases are recorded under. A hash of the shared app key here would treat a signed-in
      // subscriber as a free user.
      const aiSubject = entitlementSubject(req, tester);
      if (ACCOUNT_PURGE.isDeleted(aiSubject)) {
        return send(res, 410, {error:"This account has been deleted."});
      }
      if (testPass && !testBudgetLeft()) return send(res, 429, {error:"The test credential's daily AI limit is used up."});
      if (req.headers["x-rw-provider"] !== PROVIDER.name) {
        return send(res, 409, {error:"The AI provider has changed. Close and reopen BeyondRep to review the updated AI settings."});
      }
      const body = await readBody(req, p === "/api/live-coach" ? 160000 : p === "/api/watch-coach" ? 760000 : undefined);
      if (!body || typeof body !== "object" || Array.isArray(body)) return send(res, 400, {error:"Invalid AI request."});
      const switchedOff = SWITCHES.blocks(p, body);
      if (switchedOff) return send(res, 503, {error:SWITCHES.message(switchedOff), reason:"disabled", feature:switchedOff});
      // Owner model check: the fixed lines and questions and which models are compared (no provider call).
      if (p === "/api/model-check" && body.kind === "catalog") {
        if (PROVIDER.name !== "openai") return send(res, 503, {error:"The model check needs OpenAI."});
        return send(res, 200, MODEL_CHECK.catalog(PROVIDER), "application/json", {"Cache-Control":"no-store"});
      }
      if(p==="/api/guided-voice"&&body.cacheOnly===true){
        if(PROVIDER.name!=="openai")return send(res,404,{error:"No cached cue."});
        const spec=recurringCueSpec(body,speechModel());
        const {audio}=spec?await previewCache(spec,null,{cacheOnly:true}):{audio:null};
        if(!audio)return send(res,404,{error:"No cached cue."},undefined,{"Cache-Control":"no-store"});
        const mime=audio.subarray(0,4).toString()==="RIFF"?"audio/wav":"audio/mpeg";
        return send(res,200,audio,mime,{"Cache-Control":"no-store"});
      }
      // What the person's plan includes (Essential: a few Coach messages a week; live voice: Elite). No-op in the beta.
      const planKind = PLAN_LIMITS_MOD.kindForRequest(p, body);
      const planEnforced = PLAN_LIMITS.enforced || purchasesPreview(req);
      const planTier = planEnforced ? (ENTITLEMENTS.resolveForAccount(aiSubject)?.tier || "free") : "free";
      if (planKind) {
        const allowed = PLAN_LIMITS.check({ subject: aiSubject, tier: planTier, kind: planKind, turn: body.turn, enforced: planEnforced });
        if (!allowed.ok) return send(res, 402, { error: allowed.error, reason: allowed.code, tier: allowed.tier, upgrade: true }, undefined, {"Cache-Control":"no-store"});
      }
      const paidSmoke=p==="/api/ai" && body.task==="cappedCoachReleaseSmoke";
      if(paidSmoke){
        const sha=process.env.RAILWAY_GIT_COMMIT_SHA, expected=body.expectedCommit;
        if (!oidcClaims || oidcClaims.ref!=="refs/heads/main" || PROVIDER.name!=="openai" ||
            process.env.RAILWAY_ENVIRONMENT_NAME!=="production" || process.env.RAILWAY_VOLUME_MOUNT_PATH!=="/data" ||
            !/^[0-9a-f]{40}$/.test(sha||"") || sha!==expected || sha!==process.env.RW_COACH_SMOKE_COMMIT ||
            Object.keys(body).some(k=>!(["task","expectedCommit"].includes(k)))) {
          return send(res,403,{error:"This release smoke is not authorized for the deployed commit."});
        }
      }
      const lease = requestGate.acquire();
      if (!lease.ok) {
        if (lease.code === "paused") return send(res, 503, {error:"AI is paused. Manual workouts and logging still work."});
        return send(res, 429, {error:lease.code === "daily" ? "This server has reached today's AI request limit. Manual workouts and logging still work." : "AI is busy on this server. Try again in a moment.",reason:lease.code === "daily" ? "server_daily_limit" : "server_concurrency"}, undefined, {"Retry-After":String(lease.retryAfter)});
      }
      let actor, operation, reservation;
      const spokenWatch = p === "/api/watch-coach" && body?.speak === true;
      const perMinute = voiceMicrosPerMinute(process.env, LIVE_MODEL());
      let voiceCall = null;
      if (p === "/api/live-coach") {
        voiceCall = await VOICE_METER.open({ subject: aiSubject, tier: planTier, enforced: planEnforced });
        if (!voiceCall.ok) {
          lease.release();
          return send(res, 402, { error: voiceCall.error, reason: voiceCall.code, tier: voiceCall.tier, upgrade: true }, undefined, {"Cache-Control":"no-store"});
        }
      }
      try {
        const budgetAccount = typeof MEMORY_STORE.getSessionAccount === "function" ? MEMORY_STORE.getSessionAccount(req.headers) : null;
        const deviceSession = deviceAuthorized ? (/(?:^|;\s*)__Host-rw-ai-session=([^;]+)/.exec(String(req.headers.cookie || ""))?.[1] || "") : "";
        actor = budgetGuard.budgetActorId({accountId:budgetAccount?.id || tester?.accountId || "", testerId:tester?.id || "", deviceSession, passHeader, sharedKey:buildKeyMatches(passHeader), ip});
        operation = randomUUID();
        // What a paid plan promises, at the cost it is counted at, plus $5 for photos and spoken cues.
        const plan = PLAN_LIMITS_MOD.policyFor(planTier);
        const minAccountCap = planEnforced && planTier !== "free"
          ? plan.coachMessagesPerMonth * budgetGuard.defaultEstimate + voiceCost(plan.liveVoiceMinutesPerMonth * 60, perMinute) + 5_000_000 : 0;
        // A spoken watch answer costs about two ordinary requests: hold that much.
        reservation = await budgetGuard.begin({ actor, operation, minAccountCap,
          ...(spokenWatch ? {estimate:budgetGuard.defaultEstimate * 2} : voiceCall ? {estimate:voiceCost(voiceCall.seconds, perMinute)} : {}) });
      } catch {
        // Damaged or unreachable spending storage refuses AI instead of resetting allowances (#1244).
        if (voiceCall) VOICE_METER.cancel(voiceCall.id);
        lease.release();
        console.warn("AI request refused: budget storage unavailable.");
        return send(res,503,{error:"AI spending protection is temporarily unavailable. Manual workouts and logging still work.",reason:"budget_storage_unavailable"},undefined,{"Retry-After":"60","Cache-Control":"no-store"});
      }
      if (reservation.status !== "admitted") {
        if (voiceCall) VOICE_METER.cancel(voiceCall.id);
        lease.release();
        const isPaused = reservation.status === "paused";
        return send(res, isPaused ? 503 : 429, {
          error: isPaused
            ? "AI spending protection paused requests. Manual workouts and logging still work."
            : "Monthly AI budget limit reached. Manual workouts and logging still work.",
          reason: reservation.status,
        }, undefined, isPaused ? undefined : {"Retry-After":"60"});
      }
      let budgetOutcome = "unknown";
      let budgetCharge;
      try {
        if(paidSmoke){
          const directory="/data/coach-release-smoke";
          try { fs.mkdirSync(directory,{recursive:true,mode:0o700}); }
          catch { return send(res,503,{error:"Private smoke reservation storage unavailable."}); }
          const result=await runCoachReleaseSmoke({approved:true,verifiedRef:oidcClaims.ref,runId:oidcClaims.runId,
            actualCommit:process.env.RAILWAY_GIT_COMMIT_SHA,expectedCommit:body.expectedCommit,directory,
            complete:(model,payload)=>requestCompletion({...PROVIDER,model},{...payload,
              onUsage:event=>recordUsage({...event,feature:"release-smoke",provider:"openai",imageCount:0})})});
          return send(res,result.ok?200:409,{...result,commit:process.env.RAILWAY_GIT_COMMIT_SHA},undefined,{"Cache-Control":"no-store"});
        }
        if (p === "/api/model-check") {
          if (PROVIDER.name !== "openai") return send(res, 503, {error:"The model check needs OpenAI."});
          if (COST_PROBE.isProbe(body)) {
            if (!oidcClaims) return send(res, 403, {error:"This paid measurement runs only from the repository's own test workflow."});
            try {
              const result = await COST_PROBE.runProbe(body, PROVIDER);
              budgetOutcome = "billed";
              budgetCharge = reservation.estimate;
              return send(res, 200, result, "application/json", {"Cache-Control":"no-store"});
            } catch (e) { return send(res, e?.status === 400 ? 400 : 502, {error:String(e?.message || "Probe failed.").slice(0, 200)}); }
          }
          const check = MODEL_CHECK.parseRequest(body);
          if (check.error) return send(res, 400, {error:check.error});
          const started = Date.now();
          try {
            if (check.kind === "voice") {
              const model = MODEL_CHECK.speechModels()[check.engine];
              const audio = await voiceAttempt("model-check", model,
                onUsage => guidedSpeech(PROVIDER, check.style, check.voice, check.text, fetch, {model, onUsage}), "disabled", PROVIDER);
              const mime = audio.subarray(0,4).toString() === "RIFF" ? "audio/wav" : "audio/mpeg";
              budgetOutcome = "billed";
              budgetCharge = reservation.estimate;
              return send(res, 200, audio, mime, {"Cache-Control":"no-store", "X-RW-Model":model, "X-RW-Ms":String(Date.now() - started)});
            }
            // Text: call the chosen model directly — no silent fallback to the main model.
            const model = MODEL_CHECK.textModels(PROVIDER)[check.engine];
            const text = await requestCompletion({...PROVIDER, model}, {system:MODEL_CHECK.TEXT_SYSTEM,
              messages:[{role:"user", content:check.question}], maxTokens:300,
              onUsage:process.env.RW_USAGE_LEDGER_FILE ? event => recordUsage({...event, feature:"model-check", provider:PROVIDER.name, imageCount:0}) : undefined});
            budgetOutcome = "billed";
            budgetCharge = reservation.estimate;
            return send(res, 200, {text, model, ms:Date.now() - started}, "application/json", {"Cache-Control":"no-store"});
          } catch (e) {
            const status = e && e.status;
            console.warn(`Model check failed: ${check.kind} ${check.engine} ${status || ""}`);
            const rejected = [400, 403, 404].includes(status) || /rejected/i.test(String(e && e.message));
            return send(res, 502, {error:status === 429 ? "OpenAI is rate-limiting or out of quota. Try again later."
              : rejected ? "OpenAI rejected this model — it may not be available on your account yet."
              : "The model didn't answer. Try again in a moment."});
          }
        }
        if ((p === "/api/live-coach" || p === "/api/ai" && body.task === "coach") && !MEMORY_ROUTES.matchesScope(req, DEVICE_ACCESS))
          return send(res, 409, {error:"Coach memory account changed. Reopen Coach before continuing."});
        // Talk to Coach on the watch: speech to text, then one structured decision the watch carries out itself.
        if (p === "/api/watch-coach") {
          if (PROVIDER.name !== "openai") return send(res, 503, {error:"Watch voice needs OpenAI."});
          try {
            const result = await watchCoachTurn(body, {provider:PROVIDER,
              complete:payload => completeAi("watch-coach", payload, 0, "dialogue"),
              onUsage:process.env.RW_USAGE_LEDGER_FILE ? event => recordUsage({...event, imageCount:0}) : undefined});
            budgetOutcome = "billed";
            budgetCharge = reservation.estimate;
            // Spoken reply in the same response (premium pass 2026-12-23): one JSON line with the decision, then the
            // Coach voice as raw 16-bit mono PCM at 24 kHz, streamed as it's generated, so the watch starts speaking in
            // well under a second instead of making a second request and waiting for a whole WAV file to download.
            // With the iPhone reachable (body.phone), the watch hands anything that isn't a workout control to the iPhone's
            // own Coach, so voicing the watch's short answer would be wasted: same rule as the watch's handle().
            // Watch builds that send route "ai" hand over only what the AI marked phone:true (and answer the rest themselves,
            // so those replies are voiced); older builds hand over every answer that isn't a workout control.
            const phoneAnswers = body.phone === true && (result.action?.type || "none") === "none" && !result.safety && result.checked == null &&
              (body.route !== "ai" || result.phone === true);
            const speak = body.speak === true && typeof result.reply === "string" && result.reply.trim() && !result.safety &&
              !phoneAnswers && speechModel() === REALTIME_SPEECH_MODEL;
            if (!speak) return send(res, 200, result, "application/json", {"Cache-Control":"no-store"});
            res.writeHead(200, headersWith({"Content-Type":"application/vnd.beyondrep.watch-reply", "Cache-Control":"no-store",
              "X-RW-Audio":"pcm16;rate=24000;channels=1"}));
            res.write(JSON.stringify({...result, audio:"stream"}) + "\n");
            budgetCharge = spokenWatch ? reservation.estimate : reservation.estimate * 2; // two ordinary requests' worth, held up front
            try {
              await voiceAttempt("guided-speech", REALTIME_SPEECH_MODEL, onUsage => streamGuidedSpeech(PROVIDER, body.style, body.voice,
                result.reply, {onUsage, intensity:body.intensity, adult:body.adult === true, onChunk:chunk => { if (!res.writableEnded) res.write(chunk); }}), "disabled", PROVIDER);
            } catch (e) { console.warn("watch-coach speech failed", JSON.stringify({message:String(e?.message || "").slice(0, 120)})); }
            res.end();
            return;
          } catch (e) {
            if (res.headersSent) { try { res.end(); } catch {} return; }
            const status = e && e.status;
            // Which step failed and the provider's status/code only: no audio, transcript or reply text.
            console.warn("watch-coach failed", JSON.stringify({stage:e?.stage || "unknown", status:status || null,
              providerStatus:e?.providerStatus || null, providerCode:e?.providerCode || null, message:String(e?.message || "").slice(0, 120)}));
            return send(res, status === 400 ? 400 : status === 429 ? 429 : 502,
              {error:status === 400 ? "That recording couldn't be used. Try again." : "Coach couldn't answer right now. Try again."});
          }
        }
        if (p === "/api/live-coach") {
          let liveCallId = null;
          const enrichedLive = {...body, context:MEMORY_ROUTES.enrichLiveContext(req, body.context, DEVICE_ACCESS)};
          const sdp = await voiceAttempt("realtime-connect", liveModel(process.env.OPENAI_REALTIME_MODEL?.trim() || "gpt-realtime-1.5"),
            () => startCoachCall(PROVIDER, {...enrichedLive, onCallId:id => { liveCallId = id; }}), "disabled", PROVIDER);
          VOICE_METER.connected(voiceCall.id, liveCallId, {period:reservation.period, actor, operation, estimate:reservation.estimate, perMinute});
          voiceCall.started = true;
          return send(res, 200, sdp, "application/sdp", {"Cache-Control":"no-store", "X-RW-Voice-Call":voiceCall.id, "X-RW-Voice-Seconds":String(voiceCall.seconds)});
        }
        if (p === "/api/voice" || p === "/api/guided-voice") {
          if (!VOICE_PROVIDER) return send(res, 503, {error:"AI voice is not configured."});
          const preview = p === "/api/voice";
          const voiceStarted = Date.now();
          const requestedVoiceId = voiceIdFor(VOICE_PROVIDER,body.style,body.voice);
          const voiceMeta = (cacheStatus, characters) => ({"Cache-Control":"no-store", "X-RW-Voice-Provider":VOICE_PROVIDER.name,
            "X-RW-Voice-ID":requestedVoiceId || String(body.voice || "auto"), ...(VOICE_PROVIDER.voiceFallbackReason ? {"X-RW-Voice-Fallback":VOICE_PROVIDER.voiceFallbackReason} : {}),
            "X-RW-Voice-Latency":String(Date.now() - voiceStarted), ...(Number.isSafeInteger(characters) ? {"X-RW-Voice-Characters":String(characters)} : {}),
            ...(cacheStatus ? {"X-RW-Voice-Cache":cacheStatus} : {})});
          try {
            const model = voiceModel(VOICE_PROVIDER);
            let audio, voiceCharacterCount=0, voiceCacheStatus=null;
            if (preview) {
              const started = Date.now();
              const spec = previewCue(body.style,body.voice,model,body.intensity,VOICE_PROVIDER);
              if (!spec) return send(res,400,{error:"Invalid voice selection."});
              voiceCharacterCount=spec.text.length;
              const result = await previewCache(spec,() => voiceAttempt("voice-preview",model,
               onUsage => coachAudio(VOICE_PROVIDER,body.style,body.voice,fetch,{model,onUsage,intensity:body.intensity,context:body.context}),
                audioCacheReady ? "miss" : "disabled", VOICE_PROVIDER, previewCue(body.style,body.voice,model,body.intensity,VOICE_PROVIDER)?.text?.length || 0));
              audio = result.audio;
              voiceCacheStatus=result.cacheStatus;
              if (result.cacheStatus === "hit" || result.cacheStatus === "coalesced") await recordUsage({
                feature:"voice-preview", model, provider:VOICE_PROVIDER.name, status:audio ? "completed" : "failed",
                cacheStatus:result.cacheStatus, latencyMs:Date.now() - started
              });
            } else {
              voiceCharacterCount=String(body.text || "").length;
              const generate = () => voiceAttempt("guided-speech",model,
                onUsage => guidedSpeech(VOICE_PROVIDER,body.style,body.voice,body.text,fetch,{model,onUsage,intensity:body.intensity,adult:body.adult === true,context:body.context}), "disabled", VOICE_PROVIDER, String(body.text || "").length);
              // RW-VOICE.17: only the fixed, non-personal recurring lines are cached; everything else is generated per request.
              const spec=recurringCueSpec({...body,provider:VOICE_PROVIDER.name,voiceId:voiceIdFor(VOICE_PROVIDER,body.style,body.voice)},model);
              if (spec) {
                const result = await previewCache(spec,generate);
                audio = result.audio;
                voiceCacheStatus=result.cacheStatus;
                if (result.cacheStatus === "hit" || result.cacheStatus === "coalesced") await recordUsage({
                  feature:"guided-speech", model, provider:VOICE_PROVIDER.name, status:audio ? "completed" : "failed", cacheStatus:result.cacheStatus, latencyMs:0
                });
              } else audio = await generate();
            }
            const mime = audio?.subarray(0,4).toString() === "RIFF" ? "audio/wav" : "audio/mpeg";
            if (audio) {
              // A saved recording costs nothing to play again, so it doesn't use up anyone's allowance.
              const replayed = voiceCacheStatus === "hit" || voiceCacheStatus === "coalesced";
              budgetOutcome = replayed ? "confirmed_no_charge" : "billed";
              budgetCharge = reservation.estimate;
              return send(res, 200, audio, mime, voiceMeta(voiceCacheStatus, voiceCharacterCount));
            }
            budgetOutcome = "confirmed_no_charge";
            return send(res, 400, {error:"Invalid voice selection."}, undefined, voiceMeta(null, 0));
          } catch (error) { return send(res, error?.status === 429 ? 429 : 502, {error:error?.status === 429 ? "Voice usage limit reached. Try again later." : "AI voice unavailable."}, undefined, voiceMeta(null, 0)); }
        }
        const aiResult = await aiTask(MEMORY_ROUTES.enrichCoachBody(req, body, DEVICE_ACCESS),
          {designLeft:() => PLAN_LIMITS.designLeft(aiSubject), onDesign:() => PLAN_LIMITS.recordDesign(aiSubject)});
        budgetOutcome = "billed";
        budgetCharge = reservation.estimate;
        return send(res, 200, aiResult);
      } finally {
        lease.release();
        if (planKind && budgetOutcome === "billed") PLAN_LIMITS.record({ subject: aiSubject, kind: planKind, turn: body.turn, enforced: planEnforced });
        if (voiceCall && !voiceCall.started) VOICE_METER.cancel(voiceCall.id);
        // A live call is still running here; the voice meter settles it when it ends.
        if (!voiceCall?.started) await budgetGuard.finish({
          period: reservation.period,
          actor,
          operation,
          outcome: budgetOutcome,
          ...(budgetOutcome === "billed" ? { charge: budgetCharge ?? reservation.estimate } : {}),
        }).then(done => {
          // Counted toward the caps; logged so a route that costs more than it holds can be found and fixed.
          if (done?.status === "settled_over_estimate") console.warn("AI request cost more than its hold", JSON.stringify({path:p, hold:reservation.estimate, charge:budgetCharge}));
        }).catch(() => {});
      }
    }
    // Unknown API paths answer as API errors instead of falling back to the app shell.
    if (p === "/api" || p.startsWith("/api/")) return send(res, 404, {error:"Not found."});
    if (p === "/vendor/pose_landmarker_lite.task") {
      if (!fs.existsSync(POSE_FILE)) await ensurePoseModel();
      return serveFile(res, POSE_FILE, "public, max-age=2592000");
    }
    if (p === "/vendor/pdf-6.5.438/pdf.min.mjs" || p === "/vendor/pdf-6.5.438/pdf.worker.min.mjs") {
      const asset=p.endsWith("/pdf.worker.min.mjs")?"pdf.worker.min.mjs":"pdf.min.mjs";
      return serveFile(res,path.join(__dirname,"vendor","pdf-6.5.438",asset),"public, max-age=2592000, immutable");
    }
    const ocrAsset=/^\/vendor\/plan-ocr-7\.0\.0\/(tesseract\.min\.js|worker\.min\.js|tesseract-core-lstm\.(?:js|wasm)|eng\.traineddata\.gz)$/.exec(p);
    if (req.method==="GET"&&ocrAsset) {
      const headers=ocrAsset[1]==="worker.min.js" ? {"Content-Security-Policy":"default-src 'self'; connect-src 'self'; script-src 'self' 'wasm-unsafe-eval'; object-src 'none'"} : {};
      return serveFile(res,path.join(__dirname,"vendor","plan-ocr-7.0.0",ocrAsset[1]),"public, max-age=2592000, immutable",headers);
    }
    if (p === "/vendor/barcode-0.2.1.js") return serveFile(res, ZX, "public, max-age=2592000, immutable");
    if (p.startsWith("/vendor/mediapipe/")) {
      const f = path.normalize(path.join(MP, p.slice("/vendor/mediapipe/".length)));
      if (!f.startsWith(MP + path.sep)) return send(res, 403, "Forbidden", "text/plain");
      return serveFile(res, f, "public, max-age=2592000");
    }
    if (req.method !== "GET" && req.method !== "HEAD") return send(res, 405, {error:"Method not allowed."}, "application/json", {Allow:"GET, HEAD"});
    // The service worker is stamped with the web build: cache name and precache list follow the deployed files.
    if (p === "/sw.js" && SW_STAMPED) {
      const match = String(req.headers["if-none-match"] || "");
      const headers = {"Content-Type":"text/javascript; charset=utf-8", "Cache-Control":"no-cache", ETag:SW_STAMPED.etag};
      if (match.split(/\s*,\s*/).some(tag => tag === SW_STAMPED.etag || tag === `W/${SW_STAMPED.etag}`)) { res.writeHead(304, headersWith(headers)); return res.end(); }
      res.writeHead(200, headersWith({...headers, "Content-Length":SW_STAMPED.body.length}));
      return res.end(req.method === "HEAD" ? undefined : SW_STAMPED.body);
    }
    // Privacy Policy, Terms of Use and Support: public pages for App Store Connect, TestFlight and Settings.
    const legal = LEGAL_PAGES.page(p);
    if (legal) return send(res, 200, req.method === "HEAD" ? "" : legal, "text/html; charset=utf-8", {"Cache-Control":"no-cache",
      "Content-Security-Policy":"default-src 'none'; style-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'"});
    let f = path.normalize(path.join(PUB, p === "/" ? "index.html" : p));
    if (!f.startsWith(PUB + path.sep)) return send(res, 403, "Forbidden", "text/plain");
    if (!fs.existsSync(f)) f = path.join(PUB, "index.html");
    if (f === path.join(PUB, "index.html") && INDEX_STAMPED) {
      const match = String(req.headers["if-none-match"] || "");
      const headers = {"Content-Type":"text/html; charset=utf-8", "Cache-Control":"no-cache", ETag:INDEX_STAMPED.etag};
      if (match.split(/\s*,\s*/).some(tag => tag === INDEX_STAMPED.etag || tag === `W/${INDEX_STAMPED.etag}`)) { res.writeHead(304, headersWith(headers)); return res.end(); }
      res.writeHead(200, headersWith({...headers, "Content-Length":INDEX_STAMPED.body.length}));
      return res.end(req.method === "HEAD" ? undefined : INDEX_STAMPED.body);
    }
    const nc = /\.(html|js|mjs|css|json|webmanifest)$/.test(f) ? "no-cache" : "public, max-age=86400";
    return serveFile(res, f, nc, {}, req);
  } catch (e) {
    if (e instanceof URIError) return send(res, 400, {error:"Invalid request URL."});
    if (e instanceof ProviderError) {
      const realtime=["openai_realtime_quota","openai_realtime_rate","openai_realtime_limit"].includes(e.reason);
      // Operator visibility (audit): path, status and reason code only — never request or reply content.
      if (e.status >= 429) console.warn(`AI request refused: ${String(req.url || "").split("?")[0].slice(0,60)} ${e.status}${e.reason ? " " + e.reason : ""}`);
      return send(res,e.status,{error:e.message,...(realtime?{reason:e.reason}:{})},undefined,
        realtime&&Number.isInteger(e.retryAfter)?{"Retry-After":String(e.retryAfter)}:undefined);
    }
    console.error("BeyondRep request failed.");
    return send(res, 500, {error:"BeyondRep couldn’t complete that request."});
  }
}).listen(PORT, () => console.log("BeyondRep on :" + PORT, PROVIDER && (PASS||DEVICE_ACCESS.enabled) ? `(AI: ${PROVIDER.name})` : "(AI off)"));
// Graceful stop: Railway sends SIGTERM to the old copy on every deploy. Stop taking new connections, let
// in-flight requests (AI replies, ledger and feedback appends) finish, then exit cleanly instead of being killed.
const shutdown = createGracefulShutdown({
  server,
  closeStores: () => { if (MEMORY_STORE.enabled) MEMORY_STORE.close(); if (CLOUD_BACKUPS.enabled) CLOUD_BACKUPS.close(); },
  log: message => console.log(message),
  exit: code => process.exit(code),
});
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));

// TEST SANDBOX ONLY: run the real-AI check once inside this container.
setTimeout(() => {
  const {spawn, execSync} = require("node:child_process"), add = globalThis.__cf.add;
  try { add("node " + process.version + " " + execSync("python3 --version; id -u; ls /ms-playwright; pwd", {encoding:"utf8"})); } catch (e) { add("PRECHECK " + e.message + "\n"); }
  require("node:fs").mkdirSync("/tmp/cf", {recursive:true});
  const child = spawn("python3", ["-u", __dirname + "/test/cf_plans.py"], {cwd:"/tmp/cf", stdio:["ignore", "pipe", "pipe"], env:{...process.env, PYTHONPATH:__dirname + "/test", PYTHONDONTWRITEBYTECODE:"1",
    PLAYWRIGHT_BROWSERS_PATH:"/ms-playwright", REPWRIGHT_LIVE_URL:`http://127.0.0.1:${PORT}`, REPWRIGHT_LIVE_PASSCODE:process.env.APP_PASSCODE, REPWRIGHT_LIVE_AI_CAP:"420", CF_TEST:__dirname + "/test", CF_BUILD:"1,2", REAL_AI_ONLY:"fourth day,drop squats,skip rows,hates lunges,shoulder pain bench,back tweak,beach,both,just the first,move legs,superset idea,shorter days,too easy,undo it,drop set", REAL_AI_REPEAT:"1", REAL_AI_VOICE:"0"}});
  child.stdout.on("data", add); child.stderr.on("data", add);
  child.on("exit", code => add(`\nCOACHFIRST DONE ${code}\n`)); child.on("error", e => add("\nCOACHFIRST ERROR " + e.message));
}, 4000);
