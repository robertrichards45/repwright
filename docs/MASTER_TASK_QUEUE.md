# BeyondRep — Persistent Master Task Queue

Last updated: 2026-12-20 (HEAD baseline: `bd3df27c`)

> **Permanent Development Rule**: Never block on `gh run watch`, builds, deployments, or external processes. Monitor CI via periodic nonblocking status checks and continue independent backlog tasks, audits, and local testing in parallel.

## Completed (Code & Automated Verification)
- [x] **Independent Audit Blockers (`AC-001`, `AC-002`, `AC-006`)**: Readback verification & dedicated `phaseTimer` in `public/app.js`; `SHIPPED_BUNDLE_ID = "com.robert.repwright"` in `subscription-verifier.js`; full `npm test` green (`1,389` tests: `1,387` passed, `0` failed, `2` skipped).
- [x] **AI-First Coach Stabilization & Browser Regressions**: Fixed `coachChangeTurnWithFallback`, `coachRunCompoundClause`, `coachExecuteUnifiedTool` timer/readback, `"command"` tool schema (`public/coach-unified-tools.js`), Fuel tab stability (`fuelActiveView`), and Owner Overview diagnostics (`6c3b6863`).
- [x] **PR Reconciliation & GitHub Hygiene**: Merged PR #1024 (`#1022`), PR #1031 (`#1026`), PR #1045 (`coach-edit-next105`), and PR #1046 (`coach-edit-next106`); deleted 26 obsolete merged `antigravity/*` remote branches; integrated `runGitHubMaintenance` & `listFailedWorkflowRuns` into `repair-manager.js` (`test/autonomous-repair-e2e.test.cjs`).
- [x] **Native AI Tool Lifecycle & Watch/Feature-Flag Reconciliation (`e10fa34d`, `1bf45a20`)**: Passed `unifiedTools: true` on `askCloudCoach` initial, read-follow-up, and retry turns (`public/app.js`); added `formCheck: j.formCheck === true` in `serverHealthState`; guarded unreviewed Watch Coach `undo`/past-set edits without disabling authorized review-gated Watch actions; closed superseded PR #1047 after `BeyondRep full browser acceptance` (`50706121694`) passed; replaced source-inspection AI tool check with behavioral E2E tests (`test/coach-tool-execution.test.cjs`) and fixed `fracture-late` cold-startup race (`public/forged-launch.js`).
- [x] **Entitlement Lock & Purge Concurrency (`e10fa34d`+)**: Updated `withDiskLock()` in `entitlement-store.js` to fail closed (`ELOCK`) with jittered retry, unique temp files, disk reload on reads (`resolveForAccount`, `listSummary`), `runLockedMutation` across all 6 mutations, and `withDiskLock` around `purgeSubject()` (`test/durable-entitlement-failure-recovery.test.cjs`).
- [x] **Executive Owner Command Center & Autonomous Repair**: Forged Performance 10-section Command Center (`public/owner-command-center.js`, `public/design-premium.css`), `owner-business-advisor.js`, `repair-manager.js`, `repair-agent.js`, and multi-process budget durability (`test/autonomous-repair-e2e.test.cjs`).
- [x] **Reversible `Check My Form` Feature Flag**: Hidden from customer `#today` (replaced with Equipment scanner `#scan`), `More`, and `#camera` via `formCheckEnabled()` (`RW_ENABLE_FORM_CHECK=1` / `ownerFormCheckPreview` for private testing).
- [x] **Apple Watch Voice-First Overhaul (`mobile/targets/watch/BeyondRepWatchApp.swift`)**: `@FocusState` immediate dictation prompt, `Tap & Speak`, haptic start cue, connection dot, and `Stay open in workout` default `true`.
- [x] **Signed TestFlight Upload `50697155157` (`mode=upload` on `2b61a127`)**: Completed `success` (`50692340552` and `50695959267` also `success`).
- [x] **Release Quality Gate**: `node scripts/release-gate.cjs` passing (`ok: true`, `failures: []`, `appVersion: "1.5.1"`, `bundleId: "com.robert.repwright"`).

## Reopened / In Progress (Audit & CI Verification)
- [ ] **`AC-004` Native AI Tool Calling End-to-End**: `askCloudCoach` (`public/app.js:21415`) passes `unifiedTools: true` on initial, read-follow-up, and retry turns; behavioral E2E tests pass in `test/coach-tool-execution.test.cjs` and `BeyondRep full browser acceptance` (`50706121694`) passed; live OpenAI Responses API smoke check remains open.
- [ ] **`AC-007` Multi-Instance Entitlement Concurrency**: Single-host cross-process advisory locking, fail-closed `ELOCK`, `purgeSubject` lock protection, and disk reload on reads are complete (`entitlement-store.js`, `test/durable-entitlement-failure-recovery.test.cjs`); multi-host Postgres/Redis migration remains open for horizontal scale.
- [ ] **PR #1048 (`coach-edit-next107`)**: `regression` and `webkit` passed; `acceptance` (`50706965214`) in progress; audit & merge once green.
- [ ] **PR #1043 (`dot/storekit-account-rehearsal-1220`, Draft)**: Keep isolated until StoreKit sandbox rehearsal & independent review pass; do not merge prematurely.

## Blocked (Requires Owner Authentication, Visual Approval, or Physical Hardware)
- [ ] **Railway Production Configuration (`#1019`, `AC-003`, `AC-008`)**: Requires owner `railway login` to set `RW_REPAIR_DISPATCH_TOKEN` (activating live automated repair PR/issue dispatch), `RW_AI_*_BUDGET_USD` / `RW_AI_DAILY_REQUEST_LIMIT`, `RW_APPLE_ROOT_CA_PEM`, `RW_APPLE_WEBHOOK_SECRET`, and scheduled Railway volume backups / uptime monitoring.
- [ ] **App Store Connect Build Reconciliation (`AC-009`)**: Confirm `50697155157` processing & internal/external tester group availability in App Store Connect.
- [ ] **Exercise Demonstration Library Rollout**: Awaiting owner visual approval of `exercise_animation_samples.html` before generating the full 296-exercise library.
- [ ] **Physical-Device Acceptance (`AC-005`, `AC-010`, `#1026`, `#1022`, `#1019`)**: Real iPhone/Apple Watch voice & personality output, music coexistence, wake phrase, Apple Watch Talk to Coach + HealthKit, StoreKit Sandbox purchase/restore/Family Sharing, and live production Owner Center verification.
- [ ] **Independent Codex Review**: External review of latest `main` commit.
- [ ] **Public App Store Submission**: **HOLD** pending explicit owner authorization.
