# BeyondRep — Persistent Master Task Queue

Last updated: 2026-12-20 (HEAD baseline: `2b61a127`)

## Completed
- [x] **Independent Audit Blockers (`AC-001`, `AC-002`, `AC-006`)**: Readback verification & dedicated `phaseTimer` in `public/app.js`; `SHIPPED_BUNDLE_ID = "com.robert.repwright"` in `subscription-verifier.js`; full `npm test` green (`1,389` tests: `1,387` passed, `0` failed, `2` skipped).
- [x] **Native AI Tool Calling (`AC-004`)**: OpenAI Responses API `tools` & `function_call` extraction in `ai-provider.js` and `server.js` (`2b61a127`).
- [x] **Multi-Instance Entitlement Concurrency (`AC-007`)**: `withDiskLock` read-modify-write reload safety in `entitlement-store.js` (`2b61a127`).
- [x] **AI-First Coach Stabilization & Browser Regressions**: Fixed `coachChangeTurnWithFallback`, `coachRunCompoundClause`, `coachExecuteUnifiedTool` timer/readback, `"command"` tool schema (`public/coach-unified-tools.js`), Fuel tab stability (`fuelActiveView`), and Owner Overview diagnostics (`6c3b6863`). Verified `coach_local_set_accept.py`, `coach_feedback_accept.py`, `coach_tools_accept.py`, `nutrition_accept.py`, `diagnostics_pipeline_accept.py`, `coach_scoped_prescription_accept.py`.
- [x] **PR Reconciliation**: Merged PR #1024 (`#1022`), PR #1031 (`#1026`), and PR #1045 (`coach-edit-next105`).
- [x] **Executive Owner Command Center & Autonomous Repair**: Forged Performance 10-section Command Center (`public/owner-command-center.js`, `public/design-premium.css`), `owner-business-advisor.js` (`buildCommandCenterData`, `answerOwnerAdvisorQuestion`), `repair-manager.js`, `repair-agent.js`, and multi-process budget durability (`test/autonomous-repair-e2e.test.cjs`).
- [x] **Reversible `Check My Form` Feature Flag**: Hidden from customer `#today`, `More`, and `#camera` via `formCheckEnabled()` (`RW_ENABLE_FORM_CHECK=1` / `ownerFormCheckPreview` for private testing), preserving `pose.js`, equipment scanning (`#scan`), exercise demos, and Watch rep counting (`2b61a127`).
- [x] **Apple Watch Voice-First Overhaul (`mobile/targets/watch/BeyondRepWatchApp.swift`)**: Added `@FocusState` immediate dictation prompt, `Tap & Speak`, haptic start cue, connection dot, and `Stay open in workout` default `true` (`2b61a127`).
- [x] **Release Quality Gate**: `node scripts/release-gate.cjs` passing (`ok: true`, `failures: []`, `appVersion: "1.5.1"`, `bundleId: "com.robert.repwright"`).
- [x] **Representative Exercise Animation Samples**: Staged 4 60fps Forged Performance vector demos in `exercise_animation_samples.html` + `docs/EXERCISE_ANIMATION_OVERHAUL_PROPOSAL.md`.

## In Progress
- [ ] **Signed TestFlight Upload `50697155157` (`mode=upload` on `2b61a127`)**: Currently `in_progress` on GitHub Actions; prior builds `50692340552` and `50695959267` completed `success`.

## Pending (Unblocked Software / Verification)
- [ ] **TestFlight `50697155157` completion check**: Confirm Apple upload & ASC processing once `50697155157` finishes.
- [ ] **PR #1043 (`dot/storekit-account-rehearsal-1220`, Draft)**: Keep isolated until StoreKit sandbox rehearsal & independent review pass; do not merge prematurely.

## Blocked (Requires Owner Authentication, External Approval, or Physical Hardware)
- [ ] **Railway Production Configuration (`#1019`, `AC-003`, `AC-008`)**: Requires owner `railway login` to set `RW_REPAIR_DISPATCH_TOKEN` (activating live automated repair PR/issue dispatch), `RW_AI_*_BUDGET_USD` / `RW_AI_DAILY_REQUEST_LIMIT`, `RW_APPLE_ROOT_CA_PEM`, `RW_APPLE_WEBHOOK_SECRET`, and scheduled Railway volume backups / uptime monitoring.
- [ ] **Exercise Demonstration Library Rollout**: Awaiting owner visual approval of `exercise_animation_samples.html` before generating the full 296-exercise library.
- [ ] **Physical-Device Acceptance (`AC-010`, `#1026`, `#1022`, `#1019`)**: Real iPhone/Apple Watch voice & personality output, music coexistence, wake phrase, Apple Watch Talk to Coach + HealthKit, StoreKit Sandbox purchase/restore/Family Sharing, and live production Owner Center verification.
- [ ] **Independent Codex Review**: External review of `2b61a127`.
- [ ] **Public App Store Submission**: **HOLD** pending explicit owner authorization.
