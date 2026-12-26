# BeyondRep — Consolidated Engineering Completion Register

Last updated: 2026-12-26 (verified against `main` `acd183f` live on Railway + open PRs `#1236`, `#1237`, `#1231`, `#1216`).

## Verification Level Legend
- **Production Verified**: Merged to `main`, deployed on Railway, confirmed via `/api/health`.
- **CI Verified**: Passing GitHub Actions (`regression`, `acceptance`, `webkit`, `nl-architecture`, control audits).
- **Locally Verified**: Passing `npm test`, `nl-architecture/check.cjs`, `release-gate.cjs`, `check-ios-bridge.cjs`, and/or local Playwright acceptance.
- **Physical-Device Pending**: Requires owner testing on physical iPhone / Apple Watch / Bluetooth / App Store Sandbox.

## Engineering Programs A–L Status

| Program | Capability | Primary Files | Status | PR / Commit |
|---|---|---|---|---|
| **A. AI Coach Intelligence** | Unified 26-tool architecture (Typed + Live Voice), 1-round self-repair, AI-first compound routing (`!cloudCoachUsable()` splitter gate) | `public/coach-unified-tools.js`, `public/app.js`, `public/live-coach.js` | **Production Verified** (core) / **Locally Verified + CI Running** (compound gate & self-repair) | `#1234` (`acd183f` live), `#1236`, `#1231` |
| **B. Persistent Customer Intelligence** | Account-scoped `RWMemoryEngine` + `RWMemoryClient` + SQLite sync; Live Voice `onRealtimeTurn` `recordTurns` bridge; contradiction superseding; `S.coachDecisions` & workout takeaway recall | `public/coach-memory-engine.js`, `public/coach-memory-client.js`, `public/app.js` | **Locally Verified + CI Running** | `#1236`, `#1237` |
| **C. Intelligent Personal Training** | 9-mode `RWCoachIntelligence` (`performance_review`, `adapt_session`, `plan_cardio`, `nutrition_review`, `program_review`, `weekly_plan`, `weekly_review`, `monthly_review`, `decision_history`), smart substitutions with `rejectedExercises` & `today`/`program` scope | `public/coach-intelligence.js`, `public/coach-unified-tools.js`, `public/app.js` | **Production Verified** (8 modes) / **Locally Verified + CI Running** (`monthly_review`, rejected swaps) | `#1234` (`acd183f` live), `#1237` |
| **D. Hands-Free Experience** | Active workout briefing, real-time exercise completion feedback (`completeSet`), post-workout summary, Voice recovery budgets, Watch HealthKit `watchOwned` persistence | `public/app.js`, `public/live-coach.js`, `public/coach-intelligence.js`, `mobile/` | **Locally Verified** (software/bridge: 95/95 iOS checks) / **Physical-Device Pending** (iPhone + Watch + Bluetooth + locked screen) | `#1220` (live), `#1236`, `#1237`, `#1231` |
| **E. Cardio & Nutrition Intelligence** | Multi-block duration-budgeted cardio planner, Watch HR calibration, 28d/14d cardio progression, verified training-day nutrition/protein/hydration review (no fabricated unlogged days) | `public/coach-intelligence.js`, `public/app.js` | **Production Verified** | `#1234` (`acd183f` live) |
| **F. Proactive Coaching & Dashboard** | Zero-AI-cost `evaluateProactiveCoaching` with 24h cooldown, upgraded `#coachcenter` dashboard with one-tap `Discuss with Coach` + Interactive Weekly & Monthly Reviews + Decision History | `public/coach-intelligence.js`, `public/coach-proactive.js`, `public/app.js` | **Locally Verified + CI Running** | `#1236`, `#1237` |
| **G. Systemic Reliability** | RWDB readback verification (`set`, `hydration`, `reminders`), confirmation timeout fencing + `AbortSignal`, durable `coachToolQueue`, batch idempotency guard & failure halting | `public/app.js`, `ai-budget-store.js` | **Production Verified** (fencing) / **Locally Verified + CI Running** (readback, queue, batch idempotency) | `#1220` (live), `#1231`, `#1237` |
| **H. Autonomous Software Repair** | `beyondrep_owner_dev` (`report_defect`), repair pipeline deduplication, workflow dispatch fallback | `repair-manager.js`, `public/coach-unified-tools.js`, `.github/workflows/autonomous-repair.yml` | **Production Verified** (software) / **Owner Blocked** (`#1187` `GH_REPAIR_TOKEN`) | `#1187` |
| **I. AI Cost & Performance** | Context-sensitive dialogue token budgeting (`950` routine / `1500` standard / `2200` complex), Anthropic `max_tokens` fail-closed, cross-process file-locked fail-closed `ai-budget-store.js` | `ai-provider.js`, `server.js`, `ai-budget-store.js` | **Locally Verified + CI Running** | `#1236`, `#1237` |
| **J. Commercial Release Readiness** | `purchasesOpen: false` fail-closed behind `RW_PURCHASES_OPEN=1`, per-account login throttling, account purge & isolation, StoreKit bridge & verification endpoint | `server.js`, `public/app.js` | **Locally Verified** / **Owner & Physical-Device Blocked** (`#1019`) | `#1216`, `#1019` |
| **K. Acceptance & Scale Testing** | 1,739+ automated tests, A–M customer journeys, 12-week multi-customer simulation, 100→10,000 customer scale & adversarial failure benchmark | `test/coach-customer-experience-journeys.test.cjs`, `test/coach-multi-month-simulation.test.cjs`, `test/commercial-scale-and-adversarial.test.cjs` | **Locally Verified + CI Running** | `#1236`, `#1237` |
| **L. Integration & Deployment** | WebKit & full-browser workflow deadlocks eliminated (`#1215`, `#1220`), Mac runner retry (`#1218`), `phaseActivities` flake fixed (`#1219`), Railway production verified | `.github/workflows/`, `docs/COMPLETION_REGISTER.md` | **Production Verified** (`acd183f` live) | `#1215`, `#1218`, `#1219`, `#1220`, `#1234` |

## Exact Owner-Dependent Blockers (Cannot Be Bypassed in Code)
1. **Issue `#1187` (`GH_REPAIR_TOKEN`)**: Add a fine-grained PAT with `Administration: Read` on `robertrichards45/repwright` to GitHub Actions repository secrets so the autonomous repair workflow can verify branch-protection rules.
2. **Issue `#1019` (Commercial Launch & Physical-Device Acceptance)**:
   - Configure Railway production env vars: `RW_SUPPORT_EMAIL`, approved daily AI spend cap, `RW_APPLE_ROOT_CA_PEM`, and (only after certification) `RW_PURCHASES_OPEN=1`.
   - Complete App Store Connect Paid Apps Agreement, App Privacy disclosures, and subscription product activation.
   - Complete physical iPhone + Apple Watch + Bluetooth + locked-screen + StoreKit Sandbox rehearsal (`docs/HANDS_FREE_GYM_SCRIPT.md`).
