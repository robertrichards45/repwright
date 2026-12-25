# BeyondRep AI Coach Independent Audit

Audit baseline: `origin/main` at `3d94364eddf92d1c04dfe9f3616135a753decaa9` (20 Dec 2026). This document records a read-only investigation. No application code, production variables, PR state, TestFlight groups, or App Store release state was changed.

## Executive result

Production is healthy on the audited main commit. The current web/Realtime Coach architecture is real and substantially broader than keyword-only commands, but it is still hybrid and has several release-blocking correctness and commercial-readiness gaps. The latest TestFlight workflow completed only unsigned verification; its upload job was skipped. App Store Connect currently shows the newest visible processed build as **1.5.1 (1001.24.1), Ready to Submit**. It is not the audited main commit.

Local verification: `npm test` reported **1,370 tests: 1,367 passed, 1 failed, 2 skipped**. The failure is the exercise-art register check at `test/exercise-art.test.cjs:105-117`; `docs/EXERCISE_DEMO_COVERAGE.md` is stale and the register generator must be run by the owning development lane.

## Findings

### AC-001 · P1 · false success from unified action tools

Affected: timers, active workout controls, navigation, music, memory, and command-backed undo/skip/finish.

Evidence: `public/app.js:20685-20824` returns `{ok:true,saved:true}` after invoking several operations without a domain read-back. `start_timed_exercise` calls the generic rest implementation (`startRest`) at `20710-20714`; `workout.start` only opens `#train` at `20759-20763`; pause/resume returns success after `saveState()` without checking stored state at `20766-20776`; navigation and music return success without verifying the resulting route/player state at `20791-20813`. Command-backed operations use `coachRunCommand`, whose success test is only a new assistant message or changed sheet (`20952-20975`).

Impact: Coach can tell a person an action was saved, started, or completed when the durable state or actual device state was not verified. This is a release blocker for the brief's false-confirmation requirement.

Correction required: every action must return success only after a specific durable read-back or an explicit verified platform acknowledgement. Timed exercise must use a timed-exercise state, not the rest timer. Add failure-injection tests for each action and assert no success receipt on failed, stale, missing, or interrupted writes.

### AC-002 · P1 · production subscription bundle identity can reject valid Apple transactions

Evidence: `subscription-verifier.js:116-125` and `198-205` default `expectedBundleId` to `com.beyondrep.app`; the native app is `com.robert.repwright` at `mobile/app.json:11-15`. Production variables currently expose no `RW_APPLE_BUNDLE_ID` name in Railway's readable variable inventory.

Impact: unless a hidden/sealed configuration supplies the correct override, valid StoreKit transactions for the shipped app fail bundle validation. This must be proved with a production-like signed JWS before commercial testing.

Correction required: make the production bundle ID mandatory and startup/health-check it against the native identity; test purchase, restore, renewal, refund/revocation and Family Sharing using signed Production/Sandbox fixtures. Do not enable paid products until account ownership and renewal-chain binding are proven.

### AC-003 · P1 · AI spend and admission controls are process-local and effectively unbounded by default

Evidence: `ai-budget-store.js:70-103` uses an in-memory store, defaults to a `$10,000` monthly global cap and `$500` per actor, and reserves an estimate rather than reconciling provider invoices. `ai-request-limits.js:20-50` treats absent concurrency/daily settings as zero (disabled) and keeps counters in process memory. Railway's current readable variable names include `TEST_AI_DAILY_REQUESTS` and `RW_USAGE_LEDGER_FILE`, but not `RW_AI_MAX_CONCURRENT`, `RW_AI_DAILY_REQUEST_LIMIT`, `RW_AI_GLOBAL_BUDGET_USD`, or `RW_AI_ACCOUNT_BUDGET_USD`. Live `/api/health` reports `daily:null` and `aiPaused:false`.

Impact: restart/scale-out can reset limits; separate replicas can overspend; Owner Center cannot report exact provider cost. This fails the requested full-session voice budget and commercial spend-control audit.

Correction required: set explicit owner-approved caps, make them fail-closed, persist atomic reservations and usage in a durable shared store, reconcile actual provider usage/cost, and alert before/at cap. Keep voice session admission, duration, reconnects, and audio-token accounting under the same ledger.

### AC-004 · P1/P2 · typed Coach is not provider-native tool calling

Evidence: `server.js:280-296` sends ordinary dialogue messages. `public/app.js:21092-21165` extracts JSON/fenced text with `coachExtractTools`, optionally asks a second model turn for read data, and then executes client-side calls. The retry guard is useful, but it is not a single provider-native tool contract shared with Realtime.

Impact: malformed or ambiguous model output can add latency and can diverge from the Realtime tool path. The system is a controlled hybrid, not yet a unified ChatGPT-like function-calling architecture.

Correction required: use one strict schema/dispatcher for typed and Realtime requests, validate every argument deeply, and preserve local safety/review gates.

### AC-005 · P1/P2 · Live voice capability coverage is partial by design

Evidence: `public/app.js:17855-17907` explicitly redirects settings, set corrections, timer edits, interval edits, feedback, equipment reviews, and other changes to on-device review. The registry in `public/coach-capabilities.js` marks reminders as missing and nutrition targets/recovery as partial; `docs/COACH_CAPABILITIES.md` is generated and records those gaps.

Impact: the Coach can converse naturally and has broad reads/actions, but a hands-free user cannot control the whole app through Live Coach. Watch, HealthKit, notifications, purchases, Owner Center, camera, and several UI-only or consent-sensitive functions remain screen-owned or unavailable.

Status: missing/partial functionality, not an Antigravity feature assignment. Antigravity should decide scope; release engineering should not duplicate it.

### AC-006 · P1 release gate · current main test suite is red

Evidence: `test/exercise-art.test.cjs:105-117` runs the register check and failed because the generated exercise-art coverage document is stale. This is the only failure in the full local `npm test` run.

Correction required: owning development lane regenerates and reviews the register, then reruns the full suite. No release build should be promoted while this mandatory preflight is red.

### AC-007 · P1/P2 · subscription persistence is single-process JSON, not scale-safe

Evidence: `entitlement-store.js:10-46` loads state once and writes a process-specific temporary JSON file followed by rename. There is no inter-process lock, shared transaction, or multi-replica consistency protocol.

Impact: concurrent replicas or overlapping renewal/restore/delete requests can race or overwrite state. Single-process tests pass, but multi-instance and kill/recovery behavior is not proven.

Correction required: use a transactional durable store with unique transaction constraints, idempotent webhook processing, account-bound original transaction IDs, and backup/restore drills.

### AC-008 · P1/P2 · Railway backup and monitoring are absent

Evidence: current Railway production deployment `a2edf835-5e05-454f-a15c-78046c4a9e28` is `SUCCESS` on `3d94364e`; `/api/health` returned HTTP 200 and commit `3d94364`. Railway reports no service backup schedule, zero listed backups, no monitors, and an empty observability dashboard. The service has a volume, but no scheduled backup is configured.

Impact: no verified recovery point, integrity check, restore rehearsal, uptime alert, or automatic owner notification is available.

Correction required: owner must approve a costed option. The lowest-friction option is Railway's existing volume backup feature if the current plan supports it; otherwise use an encrypted scheduled export to owner-controlled object storage. Test restore into an isolated environment, verify checksums and account isolation, and add an uptime/error monitor plus owner notification. Do not buy or upgrade anything without owner approval.

### AC-009 · P1/P2 · release evidence is internally inconsistent

Evidence: App Store Connect UI currently shows `1.5.1 (1001.24.1)` as the newest visible build, `Ready to Submit`, with the BeyondRep Internal and BeyondRep – Founding Testers groups configured. `docs/RELEASE_READINESS_AUDIT.md` claims a later signed `1001.53.1`; that claim could not be reconciled to the current ASC view. The current main commit has no signed upload: GitHub run [50684974998](https://github.com/robertrichards45/repwright/actions/runs/50684974998) passed preflight and unsigned verify, with upload skipped.

Correction required: reconcile the ASC build list against the exact signed manifest and source SHA, then update one durable register. Do not tell testers that current main is available until a signed upload is processed and the build is assigned to the intended group.

### AC-010 · P1/P2 · physical-device and commercial verification remain open

Automated evidence is strong for source wiring: `check-ios-bridge.cjs` passed 95 checks and targeted Coach, StoreKit, voice, Watch payload, and budget tests passed. The current TestFlight workflow also passed unsigned iPhone/Watch/widget/complication compilation on the verification lane. These are not physical-device proofs.

Still NOT RUN/BLOCKED: real iPhone microphone and speaker, Bluetooth and external music coexistence, lock/background behavior, wake phrase, timers through interruptions, camera accuracy, HealthKit permissions and heart-rate association, Apple Watch installation and exactly-once actions, widget and Live Activity rendering, StoreKit Sandbox/TestFlight purchase/restore/renew/refund/Family Sharing, account deletion on device, and Sideloadly-to-TestFlight migration.

## Workflow and coordination audit

- The cancellation reason is supersession, not a compiler failure. `ios-testflight.yml:46-48` and the verification concurrency groups use `cancel-in-progress: true`; successive main/dispatch verification runs cancel older verification jobs. The upload group at `109-111` deliberately uses `cancel-in-progress: false`, but canceled preflight/verify jobs leave upload skipped.
- The latest run completed successfully but was `verify` mode, so it intentionally did not sign or upload. Automatic uploads require `BEYONDREP_TESTFLIGHT_ENABLED=1`, `BEYONDREP_TESTFLIGHT_AUTO=1`, a `main` push matching the path filter, and no `[testflight-hold]` commit marker. The current audited changes are mostly web/backend changes and do not automatically trigger the native upload path.
- Five PRs remain open: #1044 and #1042 have only 1/3 checks shown in GitHub, #1031 has 6/7, #1024 has 3/3, and draft #1043 has 7/7. No PR was merged or modified because ownership belongs to Antigravity/Dot and mandatory checks are incomplete.

## Release decision

**NO-GO for a new signed TestFlight distribution from current main.** The blockers are AC-001, AC-002, AC-003, AC-006, and AC-009; AC-008 and AC-010 remain required recovery/device/commercial gates. The production web deployment itself is healthy.

## Owner actions only

1. Provide or approve the exact account-owned App Store Connect/Apple signing path for a manual `upload` dispatch at the exact SHA after the red test and commercial blockers are cleared.
2. Reconcile the App Store Connect build register and assign the confirmed signed build to the internal group; external testing still requires Apple beta review and owner approval.
3. Approve a backup/monitoring spend and destination, if Railway's current plan does not include the required features.
4. Run the physical-device and StoreKit acceptance procedure on an owner-controlled iPhone/Watch with synthetic data; record model, OS, version/build, source SHA and results.
