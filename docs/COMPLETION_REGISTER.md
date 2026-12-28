# BeyondRep — Authoritative Requirements & Audit Register

**Repository:** `robertrichards45/repwright`  
**Release Candidate Branch:** `antigravity/release-candidate` ([PR #1007](https://github.com/robertrichards45/repwright/pull/1007))  
**Target Release:** January 1, 2027  
**Audit Owners:** Dot & Codex  

---

## 1. Historical PR #1007 Coverage (Not a Release Certification)

| Track | Implemented & Wired | Total Tracked | Automated Verified | Physical Device Pending | External / Owner Pending |
|---|---:|---:|---:|---:|---:|
| **Core Functionality** | 13 / 13 | 13 | 13 / 13 | 3 (Watch, iPhone audio/background, HealthKit) | 0 |
| **Premium Functionality** | 11 / 11 | 11 | 11 / 11 | 5 (Wake, Ducking, Watch sensors, Widgets, HealthKit) | 0 |
| **Commercial Infrastructure** | 8 / 8 | 8 | 8 / 8 | 2 (StoreKit Sandbox, Family Sharing) | 3 (App Store Connect, Apple Webhook Secret, Railway Env) |
| **Total Tracked** | **32 / 32** | **32** | **32 / 32** | **10** | **3** |

> The totals below are the original candidate's coverage categories, not a count of every owner acceptance requirement or proof of a production release. Later rows and the release gates below are tracked separately.

> **Verification Baseline (`antigravity/release-candidate`):**
> - `node --check server.js`, `public/workout-library.js`, & `public/app.js`: **Passed**
> - `node scripts/check-ios-bridge.cjs`: **95 / 95** iOS bridge source checks passed (not physical-device proof)
> - `npm test` (136 `.test.cjs` suites + `test/squat.test.mjs`): **1,293 tests — 1,289 passed, 0 failed, 4 skipped** (POSIX `chmod`, `SIGTERM`, retired model, retired legacy voice)
> - Real-AI (`ai-provider.js` live `OPENAI_API_KEY`): Verified multi-turn Coach adaptation, temporary vs. permanent memory, and isolated zero-memory refusal (`test/real-ai-coach-acceptance.test.cjs` + earlier multi-change smoke).

---

## 2. Authoritative Per-Requirement Register

### Core Requirements (13 / 13 Implemented & Wired)

| ID | Requirement | Prio | Impl & Wiring | Automated Test | Integrated | Physical / External | Source / PR |
|---|---|---|---|---|---|---|---|
| `REQ-CORE-01` | Account auth, device access & session isolation | P0 | Complete | `ai-device-access.test.cjs` | PR #1007 | No | `ai-device-access.js`, `server.js` |
| `REQ-CORE-02` | Permanent account & memory deletion + tombstones | P0 | Complete | `storekit-and-account-purge.test.cjs` | PR #1007 | No | `account-purge.js`, `server.js` (#993, #1000) |
| `REQ-CORE-03` | Workout Builder (Quick, Smart, Manual, Multi-goal, Cardio) | P0 | Complete | `builder-quality.test.cjs`, `adaptive-schedule.test.cjs` | PR #1007 | No | `public/program.js`, `public/adaptive-schedule.js` (#988) |
| `REQ-CORE-04` | Exercise Library, 296/296 3-frame exact demos, measurement classification & substitutions | P0 | Complete | `exercise-art.test.cjs`, `library-audit.test.cjs`, `workout-library-and-measurements.test.cjs` | PR #1007 | No (296 exact, 0 missing) | `public/data.js`, `public/exercise-art.js`, `public/app.js` (#999, #1007) |
| `REQ-CORE-05` | End-to-end Workout Execution & Undo | P0 | Complete | `coach-actions.test.cjs`, `session-adjust.test.cjs` | PR #1007 | No | `public/app.js` |
| `REQ-CORE-06` | Durable Workout Recovery (`RWDB` + `localStorage` checkpoint) | P0 | Complete | `wearable-and-recovery.test.cjs`, `production-ui-wiring.test.cjs` | PR #1007 | iPhone lock/call physical check | `public/wearable-health-adapter.js`, `public/app.js` (#985, #994) |
| `REQ-CORE-07` | Offline logging, timers & duplicate-safe sync | P0 | Complete | `account-sync-contract.test.cjs`, `account-sync-durable.test.cjs` | PR #1007 | Offline iPhone flight-mode check | `account-sync-*.js`, `public/db.js` |
| `REQ-CORE-08` | Adaptive Weekly Scheduling & 4 AM rollover | P0 | Complete | `adaptive-schedule.test.cjs`, `adaptive-schedule-and-onboarding-wiring.test.cjs` | PR #1007 | No | `public/adaptive-schedule.js`, `public/app.js` (#988, #998) |
| `REQ-CORE-09` | Progressive Overload & Long-Term Adaptation | P0 | Complete | `progression.test.cjs`, `progression-guards.test.cjs` | PR #1007 | No | `public/progression.js` |
| `REQ-CORE-10` | Customer Onboarding & Setup Checklist | P0 | Complete | `adaptive-schedule-and-onboarding-wiring.test.cjs`, `customer-journey.test.cjs` | PR #1007 | No | `public/app.js` (#990, #998) |
| `REQ-CORE-11` | Interactive Searchable Guide (`#guide`) | P1 | Complete | `coach-guide.test.cjs`, `production-ui-wiring.test.cjs` | PR #1007 | No | `public/coach-guide.js`, `public/app.js` (#992, #994) |
| `REQ-CORE-12` | Security headers, rate limits & input validation | P0 | Complete | `security-headers.test.cjs`, `ai-request-limits.test.cjs` | PR #1007 | No | `server.js` |
| `REQ-CORE-13` | Dedicated Workout Program Library (74 programs, 8 categories, multi-plan management) | P0 | Complete | `workout-library-and-measurements.test.cjs` | PR #1007 | No | `public/workout-library.js`, `public/app.js` (#1007) |

### Premium Requirements (11 / 11 Implemented & Wired)

| ID | Requirement | Prio | Impl & Wiring | Automated Test | Integrated | Physical / External | Source / PR |
|---|---|---|---|---|---|---|---|
| `REQ-PREM-01` | Persistent account-isolated AI Coach memory (SQLite) | P0 | Complete | `coach-persistent-memory.test.cjs` + Real AI | PR #1007 | No | `coach-memory-*.js`, `public/coach-memory-*.js` (#979) |
| `REQ-PREM-02` | Hands-Free Coach, wake phrase, music ducking & barge-in | P1 | Complete | `coach-handsfree-reliability.test.cjs`, `check-ios-bridge.cjs` | PR #1007 | Signed TestFlight + AirPods/Music | `public/coach-audio-session.js`, `mobile/coach-wake.ts` (#982) |
| `REQ-PREM-03` | Proactive AI Coach briefings & Recommendation Center | P1 | Complete | `coach-proactive.test.cjs` | PR #1007 | No | `public/coach-proactive.js`, `public/app.js` (#983) |
| `REQ-PREM-04` | Scientific Readiness & 96h Muscle Recovery (`#recovery`) | P1 | Complete | `readiness-engine.test.cjs`, `training-load.test.cjs` | PR #1007 | No | `public/readiness-engine.js`, `public/app.js` (#1002) |
| `REQ-PREM-05` | Complete Nutrition System & Coach/Fuel alignment | P1 | Complete | `nutrition-core.test.cjs`, `hydration.test.cjs`, `fasting.test.cjs` | PR #1007 | Barcode camera on iPhone | `public/nutrition-core.js`, `public/app.js` |
| `REQ-PREM-06` | Unified Health Intelligence across training/recovery/nutrition | P1 | Complete | `unified-health.test.cjs` | PR #1007 | No | `public/unified-health.js`, `public/app.js` (#1003) |
| `REQ-PREM-07` | Apple Watch app (log, rep/wt adjust, skipExercise, offline queue) | P1 | Complete | `watch-payload.test.cjs`, `watch-rep-weight-controls.test.cjs`, `watch-skip-exercise.test.cjs` | PR #1007 | Signed TestFlight + physical Watch | `BeyondRepWatchApp.swift`, `mobile/watch-native.ts` (#991, #995, #1005) |
| `REQ-PREM-08` | Assisted Watch motion rep counting (confidence gated) | P1 | Complete | `check-ios-bridge.cjs` (source) | PR #1007 | Physical Watch CoreMotion check | `RepMotionCapture.swift` |
| `REQ-PREM-09` | Wearable & Apple Health provenance adapter | P1 | Complete | `wearable-and-recovery.test.cjs`, `health-import.test.cjs` | PR #1007 | Physical iPhone HealthKit check | `public/wearable-health-adapter.js` (#985) |
| `REQ-PREM-10` | Multi-range Progress (7d/28d/90d) & Safe Achievements | P1 | Complete | `coach-achievements.test.cjs`, `production-ui-wiring.test.cjs` | PR #1007 | No | `public/coach-achievements.js`, `public/app.js` (#987, #994) |
| `REQ-PREM-11` | Home/Lock Screen Widgets, Complications & Live Activities | P1 | Complete | `check-ios-bridge.cjs` | PR #1007 | Signed TestFlight + iOS Lock Screen | `mobile/targets/widget/*.swift` (#991) |

### Commercial Infrastructure (8 / 8 Implemented & Wired)

| ID | Requirement | Prio | Impl & Wiring | Automated Test | Integrated | Physical / External | Source / PR |
|---|---|---|---|---|---|---|---|
| `REQ-COMM-01` | StoreKit 2 native module + TS bridge + `#subscriptions` UI | P0 | Complete | `subscriptions-release-readiness.test.cjs` | PR #1007 | Signed TestFlight + App Store Connect IAPs | `BeyondRepStoreKitModule.swift`, `mobile/storekit-native.ts` (#986, #994, #1000) |
| `REQ-COMM-02` | Server-side ES256 JWS verification, replay guard & Apple Webhook v2 | P0 | Complete | `storekit-and-account-purge.test.cjs`, `p0-security-audit-fixes.test.cjs` | PR #1007 | `RW_APPLE_ROOT_CA_PEM` in Railway (Apple Root CA - G3 PEM; no custom webhook secret header) | `subscription-verifier.js`, `entitlement-store.js`, `server.js` (#1000, #1007) |
| `REQ-COMM-03` | Lifetime Elite owner-authorized grant/revoke & preservation | P0 | Complete | `owner-feedback-and-entitlements.test.cjs`, `account-entitlements.test.cjs` | PR #1007 | No | `entitlement-store.js`, `account-entitlements.js` (#997) |
| `REQ-COMM-04` | Family Sharing isolation (shared access, private data separate) | P0 | Complete | `subscriptions-release-readiness.test.cjs`, `storekit-and-account-purge.test.cjs` | PR #1007 | StoreKit Sandbox Family test | `public/subscriptions.js`, `subscription-verifier.js` (#986, #1000) |
| `REQ-COMM-05` | Live concurrency-safe AI budget guard on all AI routes | P0 | Complete | `live-ai-budget-guard.test.cjs`, `ai-budget-reservations.test.cjs` | PR #1007 | `RW_AI_*_BUDGET_USD` in Railway | `ai-budget-store.js`, `server.js` (#996) |
| `REQ-COMM-06` | Owner Center Ops UI (alerts, support triage, Lifetime Elite) | P2 | Complete | `owner-ops-monitor.test.cjs`, `owner-business-advisor.test.cjs` | PR #1007 | `RW_OWNER_KEY` in Railway | `owner-ops-monitor.js`, `owner-business-advisor.js`, `public/app.js` (#989, #1004) |
| `REQ-COMM-07` | Customer Support submission, redaction & Owner resolution | P1 | Complete | `feedback.test.cjs`, `owner-feedback-and-entitlements.test.cjs` | PR #1007 | `RW_FEEDBACK_FILE` in Railway | `feedback.js`, `server.js`, `public/app.js` (#997, #1004) |
| `REQ-COMM-08` | App Store Submission & Physical-Device Checklists | P0 | Complete | Static verification | PR #1007 | Owner App Store Connect submission | `docs/APP_STORE_SUBMISSION_CHECKLIST.md`, `docs/PHYSICAL_DEVICE_VERIFICATION.md` (#986, #989) |
| `REQ-COMM-09` | Owner Priority Alerts, Critical Launch Banner & In-App Approvals | P0 | Complete (Antigravity) | `owner-automation-and-repairs.test.cjs` | `antigravity/owner-ops-automation` | `RW_OWNER_KEY` in Railway | `owner-automation-store.js`, `server.js`, `public/app.js` |
| `REQ-COMM-10` | Autonomous Repair Manager, Level-3 Gating & Regression Registry | P0 | Complete (Antigravity) | `owner-automation-and-repairs.test.cjs` | `antigravity/owner-ops-automation` | No | `repair-manager.js`, `diagnostics-store.js`, `owner-automation-store.js` |
| `REQ-COMM-11` | Automatic App Store, TestFlight & Support Feedback Monitor | P0 | Complete (Antigravity) | `owner-automation-and-repairs.test.cjs` | `antigravity/owner-ops-automation` | App Store Connect / Email ingestion tokens | `owner-automation-store.js`, `server.js`, `public/app.js` |
| `REQ-ENV-01` | Camera/photo equipment scanning & review-only ID parsing | P1 | Verified existing | `gym-equipment-ideas.test.cjs`, `gym_equipment_photo_accept.py` | PR #1007 | Physical iPhone camera capture | `public/gym-equipment-ideas.js`, `public/app.js`, `server.js` |
| `REQ-ENV-02` | Multi-gym saved presets, equipment caps & load conventions | P0 | Verified existing | `named-gym-profiles.test.cjs`, `named_gym_presets_accept.py` | PR #1007 | No | `public/gym-profiles.js`, `public/app.js` |
| `REQ-ENV-03` | Conversational gym switching, Travel/Holiday & active swaps | P0 | Verified existing | `coach_change_accept.py`, `named_gym_presets_accept.py` | PR #1007 | Hands-free Watch gym switch | `public/coach-actions.js`, `public/app.js` |
| `REQ-ENV-04` | Multi-image equipment batch scan + conversational capacity follow-ups | P1 | Complete (Antigravity) | `gym-equipment-ideas.test.cjs`, `gym_equipment_photo_accept.py` | `main` | Physical multi-angle camera scan | `public/app.js`, `public/gym-equipment-ideas.js` |
| `REQ-ENV-05` | Scan your gym screen (`#scan`): live camera or photo picker (up to 6), consented send of each photo, reviewed suggestions with environment and heaviest weights, save to usual equipment and/or a saved gym (verified in storage), gym maximums cap that gym's workouts | P1 | Complete (automated, Chromium) | `gym_scan_accept.py`, `gym-equipment-ideas.test.cjs`, `named-gym-profiles.test.cjs` | `main` | Physical iPhone: camera permission prompt, live capture, real provider scan of a real gym | `public/app.js`, `public/gym-equipment-ideas.js`, `public/gym-profiles.js` |
| `REQ-LIB-01` | Dedicated 4-tab Library navigation (`My Programs`, `Discover`, `Workouts`, `Exercises`) in single bottom tab | P0 | Complete (Antigravity) | `library-organization.test.cjs`, Playwright UI | `main` | No | `public/app.js`, `public/index.html` |
| `REQ-LIB-02` | `My Programs` lifecycle, progress, phase, rename, duplicate, switch, archive/restore/delete | P0 | Complete (Antigravity) | `library-organization.test.cjs`, Playwright UI | `main` | No | `public/app.js`, `public/workout-library.js` |
| `REQ-LIB-03` | `Discover` filters & `Workouts` standalone session library (start without replacing program, add to program) | P0 | Complete (Antigravity) | `library-organization.test.cjs`, Playwright UI | `main` | No | `public/workout-library.js`, `public/app.js` |
| `REQ-LIB-04` | Dedicated `Exercises` library, consistent terminology (`Program`/`Workout`/`Exercise`), scroll & state preservation | P0 | Complete (Antigravity) | `library-organization.test.cjs`, Playwright UI | `main` | No | `public/app.js` |
| `REQ-LIB-05` | Natural-language Coach navigation & execution across all 4 Library tabs | P0 | Complete (Antigravity) | `library-organization.test.cjs`, Playwright UI | `main` | No | `public/app.js` |
| `REQ-FOLD-01` | Adaptive closed-screen iPhone Duo layout (`440-540 x <=740`) across all screens | P0 | Complete (Antigravity) | `foldable-closed-screen.test.cjs`, Playwright 50x fold | `main` | Physical iPhone Duo hardware | `public/index.html`, `public/app.js` |
| `REQ-FOLD-02` | Compact Workout Focus Bar (`Prev`/`Next`/`All`/`Coach`/`Music`) & reduced inline imagery on `#train` | P0 | Complete (Antigravity) | `foldable-closed-screen.test.cjs`, Playwright 50x fold | `main` | Physical iPhone Duo hardware | `public/app.js`, `public/index.html` |
| `REQ-FOLD-03` | Timed exercise (`#intervalTimer`) & rest timer (`#timer`) compact closed-screen controls | P0 | Complete (Antigravity) | `foldable-closed-screen.test.cjs`, Playwright 50x fold | `main` | Physical iPhone Duo hardware | `public/index.html` |
| `REQ-FOLD-04` | 50+ fold/unfold transition stability (inputs, sets, timers, Coach, music, scroll anchor) | P0 | Complete (Antigravity) | `foldable-closed-screen.test.cjs`, Playwright 50x fold | `main` | Physical iPhone Duo hardware | `public/app.js` |
| `REQ-VOICE-01` | Natural expressive OpenAI Realtime speech quality (cadence, pauses, emphasis, interruptions) | P0 | Complete (Antigravity) | `coach-personalities.test.cjs`, `realtime-speech.test.cjs` | `main` | Human listening & physical iPhone | `coach-voice.js`, `realtime-speech.js` |
| `REQ-VOICE-02` | Distinct coaching personalities (Trainer, Supportive, Intense, Drill, Analytical, 11 styles) | P0 | Complete (Antigravity) | `coach-personalities.test.cjs` | `main` | Human listening check | `public/coach-personalities.js`, `public/app.js` |
| `REQ-VOICE-03` | Authentic Drill Instructor (Controlled / Hard Charging / Full) + optional profanity opt-in | P0 | Complete (Antigravity) | `coach-personalities.test.cjs` | `main` | Human listening & physical iPhone | `public/coach-personalities.js`, `public/app.js` |
| `REQ-VOICE-04` | Multi-scenario Voice Preview Studio (conversation, motivation, countdown, rest, post-workout) | P1 | Complete (Antigravity) | `coach-personalities.test.cjs`, Playwright UI | `main` | Physical iPhone audio check | `public/app.js`, `public/coach-personalities.js` |
| `REQ-VOICE-05` | Personality, intensity & profanity persistence & cross-domain delivery consistency | P0 | Complete (Antigravity) | `coach-personalities.test.cjs`, `workout-reminders.test.cjs` | `main` | Physical Watch & iPhone | `public/app.js`, `public/coach-personalities.js` |
| `REQ-LEARN-01` | Learning Center, spotlight tutorials, Coach app help & hands-free practice workout | P1 | Complete (Antigravity + Claude PR #971) | `learn-kb.test.cjs`, `learn-practice.test.cjs`, `learning_center_accept.py` | `main` | Physical live voice `help` & native mic | `public/learning-center.js`, `public/learn-kb.js`, `public/learn-practice.js`, `public/app.js` |
| `REQ-COACH-BULK-01` | Large-scale atomic Coach editing (50–200 ops, `bulk_replace`, `bulk_remove`, `bulk_prescribe`, `bulk_rest`, `bulk_volume`, `bulk_add_cardio`, `bulk_trim`) | P0 | Complete (Antigravity) | `large-scale-coach-editing.test.cjs` | `main` | Physical iPhone voice E2E | `public/coach-actions.js`, `public/app.js` |
| `REQ-COACH-BULK-02` | Multi-instruction natural-language program restructuring & temporary vs permanent scope | P0 | Complete (Antigravity) | `large-scale-coach-editing.test.cjs`, `coach-actions.test.cjs` | `main` | Physical iPhone voice E2E | `public/coach-actions.js`, `public/app.js` |
| `REQ-REPAIR-01` | Black Box Flight Recorder (5m rolling buffer, redaction, one-touch report & bounded Level-1 recovery) | P0 | Complete (Antigravity) | `blackbox-autonomous-repair-e2e.test.cjs`, `diagnostics.test.cjs` | `main` | Physical TestFlight crash/audio check | `public/diagnostics.js`, `public/app.js`, `diagnostics-store.js` |
| `REQ-REPAIR-02` | Active Autonomous Repair Pipeline (Issue grouping, GitHub Actions dispatch, PR/CI tracking, Level-3 gating & recurrence reopen) | P0 | Complete (Antigravity) | `blackbox-autonomous-repair-e2e.test.cjs`, `owner-automation-and-repairs.test.cjs` | `main` | `RW_REPAIR_DISPATCH_TOKEN` & `RW_OWNER_KEY` in Railway | `repair-manager.js`, `.github/workflows/autonomous-repair.yml`, `server.js` |
| `REQ-REPAIR-03` | Owner Center Black Box & Autonomous Repair Dashboard (live pipeline, costs, PR/CI/deploy status, one-click triage) | P0 | Complete (Antigravity) | `blackbox-autonomous-repair-e2e.test.cjs` | `main` | `RW_OWNER_KEY` in Railway | `public/app.js`, `server.js` |

### Active Cross-Agent Assignments (Do Not Duplicate)

| Agent | Active PR / Branch | Scope | Status |
|---|---|---|---|
| **Copilot** | PR #980 (`copilot/coach-workout-editing`) | Atomic conversational Coach workout editing | Assigned to Copilot |
| **Dot** | PR #1011 (`dot/account-deletion-receipt-1220`), PR #920 | Account deletion receipt & Home Screen widget routing | Assigned to Dot |
| **Claude** | PR #971 (`claude/learning-center`), PR #953 | Learning Center, spotlight tutorials & UI audit | Assigned to Claude |
| **Antigravity** | PR #1007 (`antigravity/release-candidate`), `antigravity/owner-ops-automation` | Release consolidation, Workout Library, measurement fixes, Owner Ops Automation | Verified & active |

---

## 3. Remaining External & Hardware Actions (Owner / Dot / Codex)

1. **Consolidation:** PR #1007 is already integrated into main. Verify each follow-up against the current main tree instead of rebuilding the superseded branch.
2. **Signed native artifacts:** Record the exact source revision, app version/build, widget and Watch payloads, Apple processing and group assignment. A successful upload alone is not tester availability.
3. **Physical acceptance:** On that installed build, run a full workout with music and Bluetooth, wake and interrupt Coach, lock/unlock, verify the active exercise and set after a fold/resume, log one Watch set, verify one HealthKit write, and exercise the widget, timer alerts, and resume. See [Physical Device Verification](PHYSICAL_DEVICE_VERIFICATION.md). Source checks and simulated browsers do not close this gate. Watch set logging also does not prove Watch voice input.
4. **Coach continuity and account isolation:** On two separate test accounts and devices, verify new chats and voice/typed switching preserve only that account's memory, confirm state after a restart, and confirm that revocation and deletion leave the other account untouched. Local IndexedDB or fixture persistence does not prove cloud workout sync. Verify unsupported paths do not silently claim success.
5. **Commercial entitlements:** The purchase and entitlement HTTP paths are still scoped to access credentials rather than a stable app account. Keep public billing disabled until signed purchase ownership and restore are bound to the correct authenticated account and deletion is coherent with that account. Verify purchase, renew, restore, revoke/refund, Family Sharing data separation, and retained owner-granted Elite through tier changes. Static UI/bridge checks, family flags and local grant fixtures do not close those gates.
6. **App Store Connect:** Verify approved products/pricing, privacy disclosures and links, screenshots, age rating and review materials with the exact reviewed candidate. See the [App Store Submission Checklist](APP_STORE_SUBMISSION_CHECKLIST.md). Public submission requires all mandatory gates and explicit owner authorization.

### Coach P0 acceptance (#976)

| Scenario | Repository evidence to reuse | Release evidence still required |
| --- | --- | --- |
| Permanently exclude an exercise and start a fresh chat | Coach memory note and preference fixtures | Real AI, new chat on production storage |
| Substitute an exercise absent from the plan | Exercise matching and mounted workout-editing fixtures | Installed voice journey with the actual catalogue |
| Replace several exercises in one request | Atomic/bulk edit and durable Undo fixtures | Natural voice request and verified saved result |
| Restructure around limited equipment | Equipment and workout validation fixtures | Full realistic profile, exact eligible replacement exercises |
| Shorten a 60-minute workout to 30 without losing its goal | Duration/volume and bulk trim fixtures | Compare final plan duration and preserved goals |
| Execute an edit discussed in a prior conversation | Bounded memory recall and edit fixtures are separate | End-to-end recall and execution without falsely confirming |
| Change a future weight | Scoped prescription and workout history fixtures | Confirm the next prescription and unchanged active workout |
| Today-only vs permanent change | Scoped edit and plan persistence fixtures | Confirm intended scope after a new conversation and restart |
| Switch voice and typed without losing context | Action parity and memory fixtures | Installed voice-to-typed-to-voice continuity |
| Restart and verify exact saves | Local persistence and restore fixtures | Signed app restart with account-backed data where promised |
| Isolate two accounts | Local/store isolation and authorization fixtures | Separate authenticated test accounts and devices in a production-equivalent environment |
| Undo and recover from a failed edit | Transaction, stale-write and Undo fixtures | Prove no misleading success on failed save, and exact revert after a successful save |

Use real AI only inside an individually authorized cost cap without private customer data. A passed conversational smoke is not enough to close every row.

---

## 3. Core Functionality Completion & Stabilization Register (`main` @ `e3fbf624`, 2026-12-21)

> **Verified Automated Baseline (`e3fbf624`):**
> - Full `npm test`: **1,447 tests — 1,445 passed, 0 failed, 2 skipped** (platform-dependent).
> - `node scripts/check-ios-bridge.cjs`: **95 / 95** iOS bridge source checks passed.
> - `node scripts/release-gate.cjs`: `ok: true`, `failures: []` (`appVersion: "1.5.1"`, `bundleId: "com.robert.repwright"`).
> - Railway Production (`https://repwright-production.up.railway.app/api/health`): Live at `e3fbf62` (`web: 3b0c36e17e3e7fd7`).
> - Signed TestFlight (`BeyondRep TestFlight` workflow `449507627`): Run `50744594019` (`e3fbf624`) queued/in progress.

| Requirement / Defect | Agent | Impl Status | Commit / PR | Automated Test Evidence | Physical-Device Acceptance | Remaining Blockers / Release Status |
|---|---|---|---|---|---|---|
| **P0 Workout State Consistency & False-Save Prevention** (`curWeek()`, `trainingDate()`, `scopeDow`, `compareAndPutProgram` boolean `written !== true`, `coachCloudPlanChange` + `coachCardioScheduleGuard`, empty-day prune, `dayOverrides` clear, `render()`) | Antigravity / Dot | Complete (PR #1063 & PR #1062 merged) | `8f251281`, PR #1063, PR #1062 | `test/coach-workout-consistency.test.cjs`, `test/coach_boolean_save_accept.py`, `test/coach_calendar_cardio_ai_accept.py` | Pending on latest TestFlight | Physical iPhone verification open |
| **P0 Multi-Worksheet Excel Program Import & iPhone UI Recovery** (multi-sheet `.xlsx` up to 5 MB, varied layouts, deloads, ambiguities, visually-hidden picker, top status, Black Box capture) | Antigravity | Complete | `7973e572` | `test/excel-multi-sheet-import.test.cjs`, `test/plan-import.test.cjs` | Pending on `50744594019` | Physical iPhone Files picker check open |
| **P0 AI Coach Multi-Week Program Creation & Continuous Speech** (`beyondrep_program_build`, `op:"new_plan"` forwarding, `semantic_vad` `eagerness:"low"`, 1200-char transcript/carried turns, rollover deferral) | Antigravity | Complete | `72cfea68`, `e3fbf624` | `test/coach-program-build-and-speech.test.cjs`, `test/live-coach.test.cjs`, `test/live-coach-hangup.test.cjs` | Pending on `50744594019` | Physical iPhone long-sentence & 12-week spoken program check open |
| **P0 Hey Coach Wake-Word Reliability & Audio Coexistence** (`onStatus` lifecycle events, `__rwWakeRearmTimer`, `live-coach.js` resume, A2DP stereo coexistence, `wake.failed` Black Box) | Antigravity | Complete | `976fd64c`, `e3fbf624` | `test/wake-word-lifecycle.test.cjs`, `test/coach-identity.test.cjs`, `test/coach-handsfree-reliability.test.cjs` | Pending on `50744594019` | Foreground-only on iOS (Apple platform restriction; Watch Coach covers locked iPhone) |
| **P0 Apple Watch End-to-End Sync, HealthKit & Watch Coach** (150-char `watchKeyV2` limit, `sessionReachabilityDidChange`, `actionId` forwarding, `pendingWorkoutId`, `Number(baseReps)+repDelta`, locked-screen `canRead()`) | Antigravity | Complete | `3689e737` | `test/watch-e2e-sequence.test.cjs`, `test/watch-coach-relay.test.cjs`, `test/watch-payload.test.cjs`, `test/watch-rep-weight-controls.test.cjs`, `test/watch-skip-exercise.test.cjs` | Pending on `50744594019` | Physical iPhone + Apple Watch workout & Talk to Coach check mandatory |
| **P0 Diagnostic Intelligence, Anomaly Detection & Device Report Export** (`RWDiagnostics.buildDeviceReport`, live runtime telemetry, `anomalies` + `recommendedRecovery`, Owner Center **Export Device Diagnostics**, foreground `visibilitychange` audio/Watch/wake recovery) | Antigravity | Complete | `05c9f134`+ | `test/wake-word-lifecycle.test.cjs`, `test/diagnostics.test.cjs`, `test/owner-ops-monitor.test.cjs` | Pending on `50761210066` | Live export ready in Owner Center |
| **P0 Owner Voice-Controlled Dev & Autonomous Repair** (`beyondrep_owner_dev`, sanitized issue/workflow dispatch, `expectedRevision` `409`, daily/monthly budget caps, `wake.failed` dispatch) | Antigravity | Code Complete; Live Dispatch Blocked on Railway Auth | `f2110396`, `e3fbf624` | `test/autonomous-repair-e2e.test.cjs`, `test/wake-word-lifecycle.test.cjs` | N/A (Backend/CI) | Owner `railway login` + `RW_REPAIR_DISPATCH_TOKEN` required in Railway; `autonomous-repair.yml` runs `dryRun: true` triage |
| **P0 Structured Scheduling & Library Filter Persistence** (`rest_days`, `shift_days`, `deload`, `move_day`/`swap_days` scope, `#libMore` toggle persistence) | Antigravity / Dot | Complete (PR #1061 & PR #1062 merged) | PR #1061, PR #1062 | `test/coach-tool-execution.test.cjs`, `test/coach-unified-architecture.test.cjs`, `test/library_accept.py` | Pending | Integrated into `main` |
| **Commercial Entitlements & StoreKit** | Dot / Antigravity | Rehearsal Pending | PR #1043 (Draft) | `test/durable-entitlement-failure-recovery.test.cjs`, `test/storekit-and-account-purge.test.cjs` | Pending Sandbox | Keep PR #1043 isolated until StoreKit Sandbox rehearsal passes; **HOLD** public App Store submission |

