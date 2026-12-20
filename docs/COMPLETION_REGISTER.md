# BeyondRep — Authoritative Completion & Audit Register

**Repository:** `robertrichards45/repwright`  
**Target Release:** January 1, 2027  
**Audit Owners:** Dot (integration, deployment, TestFlight) & Codex (independent audit/review)

---

## 1. Classification Key

- **Implemented & Wired (PR Open)**: Production code, backend/UI wiring, and automated tests exist on an open PR awaiting Dot's integration into `main`.
- **Awaiting Physical-Device Verification**: Cannot be proven by Node/source checks; requires signed TestFlight build on physical iPhone / Apple Watch / StoreKit Sandbox.
- **External / Owner Dependency**: Requires App Store Connect configuration, Railway environment variables, or third-party credentials.
- **Other Developer Ownership**: Owned by Dot, GitHub Copilot, Gemini, or Claude.

---

## 2. Pull Request Inventory (Antigravity Stack)

| PR | Branch | Subsystem | Primary Files | Automated Verification |
|---:|---|---|---|---|
| **#979** | `antigravity/coach-persistent-memory` | Persistent account-isolated Coach memory | `coach-memory-store.js`, `coach-memory-routes.js`, `public/coach-memory-*.js`, `server.js`, `public/app.js` | `6/6` + `5/5` real OpenAI `gpt-6-luna` |
| **#982** | `antigravity/coach-handsfree-reliability` | Audio-session, wake phrase, music ducking, barge-in | `public/coach-audio-session.js`, `mobile/coach-wake.ts`, `mobile/guided-native.ts`, `mobile/App.tsx` | `21/21` + `95` iOS bridge checks |
| **#983** | `antigravity/proactive-coach-intelligence` | Proactive briefings, Recommendation Center | `public/coach-proactive.js`, `public/app.js` | `63/63` related checks |
| **#985** | `antigravity/workout-recovery-watch-sync` | Wearable adapter, Watch set-key reconciliation, recovery | `public/wearable-health-adapter.js` | `18/18` related checks |
| **#986** | `antigravity/subscriptions-and-release-readiness` | Subscription tiers, Family Sharing privacy, device register | `public/subscriptions.js`, `docs/PHYSICAL_DEVICE_VERIFICATION.md` | `10/10` related checks |
| **#987** | `antigravity/progress-achievements-onboarding` | Safety-aware achievements, 7d/28d/90d summaries | `public/coach-achievements.js` | `15/15` related checks |
| **#988** | `antigravity/adaptive-scheduling-and-builder-guards` | 4 AM rollover, `restructureWeek`, multi-goal & cardio guards | `public/adaptive-schedule.js` | `63/63` related checks |
| **#989** | `antigravity/owner-center-cost-alerts-and-appstore` | Exception-based Owner ops monitor & App Store checklist | `owner-ops-monitor.js`, `docs/APP_STORE_SUBMISSION_CHECKLIST.md` | `24/24` related checks |
| **#990** | `antigravity/customer-journey-e2e-suite` | Realistic end-to-end customer persona journey tests | `test/customer-journey.test.cjs` | `18/18` checks |
| **#991** | `antigravity/watch-and-widget-enhancements` | Privacy-safe Lock Screen widget & Watch `actionId` | `mobile/targets/widget/index.swift`, `mobile/watch-native.ts` | `6/6` + `95` iOS bridge checks |
| **#992** | `antigravity/interactive-guide-and-a11y` | Searchable 17-topic Interactive Guide registry | `public/coach-guide.js` | `5/5` checks |
| **#993** | `antigravity/backend-deletion-and-owner-ops` | Owner diagnostics `opsStatus` & `/api/account/delete` | `owner-ops-monitor.js`, `server.js` | `12/12` checks |
| **#994** | `antigravity/wire-production-ui` | Production UI wiring (`#guide`, `#subscriptions`, `#progress`, `saveActive`) | `public/app.js` | `node --check` + `1/1` UI wiring test |
| **#995** | `antigravity/watch-controls-and-onboarding` | Apple Watch `-1r`/`+1r` & `-5`/`+5` controls (Swift + TS + Web) | `mobile/targets/watch/BeyondRepWatchApp.swift`, `mobile/watch-native.ts`, `public/app.js` | `95` iOS bridge + `1/1` test |
| **#996** | `antigravity/live-ai-budget-guard` | Concurrency-safe AI budget reservations on live AI routes | `ai-budget-store.js`, `server.js` | `7/7` checks |
| **#997** | `antigravity/owner-feedback-and-entitlements` | Owner feedback triage & Lifetime Elite grant/revoke | `feedback.js`, `entitlement-store.js`, `server.js` | `14/14` checks |
| **#998** | `antigravity/adaptive-schedule-and-onboarding-wiring` | Adaptive week re-balance (with Undo) & setup checklist in Today | `public/app.js` | `node --check` + `1/1` test |
| **#999** | `antigravity/fix-regression-tests` | Regenerated `EXERCISE_DEMO_COVERAGE.md` & Windows symlink/hardlink guards | `docs/EXERCISE_DEMO_COVERAGE.md`, `test/*.test.cjs` | `17` pass, `2` Windows-skipped, `0` fail |
| **#1000** | `antigravity/storekit-and-permanent-deletion` | StoreKit 2 bridge, subscription verify/webhook, durable deletion tombstones | `mobile/storekit-native.ts`, `subscription-verifier.js`, `account-purge.js`, `server.js` | `node --check` + `1/1` test |

---

## 3. Recommended Integration Order for Dot

1. **Test hygiene first:** `#999` (clears stale `docs/EXERCISE_DEMO_COVERAGE.md` and Windows sandbox symlink/hardlink errors).
2. **Backend foundations:** `#979` (persistent Coach memory), `#996` (live AI budget guard), `#997` (owner feedback triage & entitlement store), `#1000` (subscription verify/webhook & account purge tombstones). *(Note: `#993` is superseded by `#996` + `#1000` on `server.js` routes — merge `#996`, `#997`, `#1000` and take `owner-ops-monitor.js` from `#989`/`#993`.)*
3. **Client modules:** `#983`, `#985`, `#986`, `#987`, `#988`, `#992`.
4. **Client production wiring:** `#994` (`#guide`, `#subscriptions`, `#progress`, `saveActive` checkpointing) and `#998` (adaptive rescheduling + setup checklist).
5. **Native iOS / Watch changes (requires new signed TestFlight build):** `#982`, `#991`, `#995`, plus `mobile/storekit-native.ts` from `#1000`.
6. **Docs & E2E verification:** `#989`, `#990`.

---

## 4. Native TestFlight Build & Physical-Device Testing Required

- **New signed TestFlight build required for:** `#982` (native audio session / `duckOthers` / `HANDOFF_SETTLE_MS`), `#991` (Lock Screen `.accessoryInline` widget & Watch `actionId`), `#995` (Apple Watch `repDelta`/`weightDelta` UI & `PhoneLink`), and native StoreKit 2 Swift target integration for `#1000`.
- **Must be verified on physical hardware (cannot be automated):**
  - `"Hey Coach"` and custom Coach name wake detection with Apple Music / Spotify playing over AirPods/Bluetooth and device speaker.
  - Background/lock-screen audio interruption recovery (phone calls, Siri, route switching).
  - Apple Watch live & offline `transferUserInfo` set logging, `-1r`/`+1r` & `-5`/`+5` controls, assisted motion rep counting (`RepMotionCapture`), Watch complications, and Apple Health workout saving.
  - Lock Screen / Dynamic Island Live Activities & widget deep links.
  - Real StoreKit Sandbox purchases, restorations, Family Sharing, and App Store Server Notifications v2.

---

## 5. Owner Actions & External Dependencies

- Configure App Store Connect subscription products (`com.beyondrep.essential.monthly`, `com.beyondrep.pro.monthly`, `com.beyondrep.pro.annual`, `com.beyondrep.elite.monthly`, `com.beyondrep.elite.annual`) and Paid Applications Agreement.
- Set Railway environment variables for production hardening: `RW_OWNER_KEY`, `RW_DIAGNOSTICS_DIR`, `RW_FEEDBACK_FILE`, `RW_APPLE_WEBHOOK_SECRET`, `RW_AI_GLOBAL_BUDGET_USD`, `RW_AI_ACCOUNT_BUDGET_USD`.
- Complete App Store Connect privacy nutrition labels, HealthKit permission descriptions, age rating, screenshots, and App Review demo account per `docs/APP_STORE_SUBMISSION_CHECKLIST.md`.
- Coordinate final integration with **Dot** (core Coach conversational intelligence & deployment), **Copilot** (`#980` exercise substitution & workout editing), **Gemini** (scientific readiness), and **Claude** (unified nutrition intelligence).
