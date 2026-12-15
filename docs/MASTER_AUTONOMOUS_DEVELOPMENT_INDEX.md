# BeyondRep — master autonomous development index
Updated 2026-12-15. Entry point for every coding agent, interactive or scheduled. This is a public-safe scope index and work queue, not a replacement for the owner's private Master Checklists 1–3 or private directives. Do not publish their contents, secrets, customer data, raw logs or private commercial terms. Reconcile private requirement IDs through authorized project access; if inaccessible, record a coverage gap, never assume completeness.

## Start here on every continuation
1. Fetch current main, read this index, [coordination](DEVELOPMENT_COORDINATION.md), [requirement IDs](REQUIREMENTS_STATUS.md), [evidence](DEVELOPMENT_EVIDENCE.md), [QA register](QA_RELEASE_REGISTER.md), [scenario coverage](SCENARIO_COVERAGE.md), relevant handoff and current issues/PRs. Check actual branch state, CI, deployments, and native build provenance. The snapshot below is not live status.
2. Preserve the current assignment and all approved requirements. Reserve scope/files and one implementation owner before editing. Inspect existing work, including draft PRs, before implementing. Do not cherry-pick overlapping alternatives independently. No force pushes, bypassed checks or unrelated rewrites.
3. Prioritize safety, privacy, data integrity, core Coach reliability and release-blocking defects; then continue independent assigned work. Large verified batches, minimal interruptions. A commit, test, PR or individual repair is an intermediate milestone, not a reason to stop.
4. Keep durable checkpoints: requirement ID, owner, priority, current state, next step, scope reservation, branch/PR, exact commit, verification level, remaining blocker. Update this index when a new requirement or register is introduced. Preserve private originals and their IDs; if missing, flag the gap.
5. Use supported scheduled cloud automation where authorized; resume on next eligible run after usage resets, including weekly resets. Maintain a durable non-overlapping run lock and checkpoint, never bypass usage limits or purchase credits. Do not assume a platform can reactivate a disabled schedule; report unsupported automation. [Claude handoff](CLAUDE_DEVELOPMENT_HANDOFF.md).
6. Work through confirmed failures and then the remaining checklist. If a dependency blocks one task, continue another independent task. Do not declare completion without reconciliation against all authorized requirements and exact evidence.

## Ownership (preserve established assignments)
| Lane | Responsibility |
| --- | --- |
| Dot | Conversational Coach, voice, wake, guided workout execution, audio/music, timers, native Coach integration |
| Claude | Workout Builder, evidence-based programming, premium UX, illustrations, personalization, builder diagnostics |
| Codex | Backend, nutrition, sync, integrations, QA/repair, wearable infrastructure, test harnesses and release verification |
| Claude Duet | Advanced features, Owner Center/business operations, vendor and provider evaluation |
| Grok Bot / independent QA when available | Independent security, performance, exploratory testing; no duplicate edits |
| Other agents | Pick unclaimed scoped work only; respect existing coordination and owner authorizations |

## Master scope queue (all items require reconciliation, not claims of completion)
### P0 — Coach and workout execution
- [ ] COACH-01 unified typed/live/guided intelligence; natural low-latency conversation, context/memory/profile/history, custom name/wake, interruptibility, implied and multi-part requests; no competing microphone/audio controllers.
- [ ] COACH-02 hands-free complete workout: prescribed warm-up, skip on request, actual planned weight/reps/sets, logging with independently verified save, rest countdown and audible end cue, exercise-level feedback after final set, optional per-set mode, cardio intervals and heart-rate handling, cooldown, automatic recap and adaptation.
- [ ] COACH-03 full manual and conversational editing: individual sets, exercise substitutions/add/remove/reorder, rest and tempo, whole-day/program changes, today versus future scope, equipment caps, limitations, correction/undo and protected completed history; no unverified claims.
- [ ] COACH-04 music playback in-app where supported, audio coexistence, wake cue and permission state, recovery from silence or interruption, app/lock/background lifecycle, headphones and actual device acceptance.
- [ ] COACH-05 client preferences: coach personalities, voice style/intensity, optional adult language, appropriate safety tone, notification preferences, exercise cadence where licensed; coherent settings and wake-name handling.
- [ ] COACH-06 workout history intelligence, next-occurrence load, verified prior performance, adaptive programming and recovery; day rollover setting and calendar consistency including overnight workouts.
- [ ] COACH-07 device release gate: consecutive complete realistic workouts with actual iPhone/voice/music, no lost data or crashes; report unsupported workflows explicitly.
References: [guided phase order](BEYONDREP_GUIDED_PHASE_ORDER.md), [voice matrix](VOICE_MATRIX.md), [device acceptance](testflight-device-acceptance.md), [coordination](DEVELOPMENT_COORDINATION.md). Issues #380 #393 #398 #418 #429; candidate PRs listed below.

### P0/P1 — Builder, fitness and nutrition
- [ ] BUILD-01 personalized single-day and multiday programming for goals, experience, schedule, equipment, injuries/preferences; indoor/outdoor, cardio intervals, equipment ceilings and alternative exercises; never mismatch requested muscle focus.
- [ ] BUILD-02 scientifically grounded progression, movement-family redundancy, weekly volume/balance, fatigue/recovery/deload, exercise ordering, strength/cardio integration, time fit, sensible names, explanations, professional review and evidence provenance; hard vs advisory validation; repair/revalidate or explain refusal.
- [ ] BUILD-03 shared builder/editor/Coach contract, durable exact saves, independent verification, all client creation and editing paths; randomized profiles and full UI scenarios.
- [ ] BUILD-04 exercise library, correct movement classifications, demonstrations/illustrations, verified commercial rights, accessibility; do not use unlicensed assets or claim unfinished coverage.
- [ ] FIT-01 metrics, body measurements, camera coaching, fitness tests, records, load trends, history, calendar, reminders and progress reports; manual corrections and independent calculations.
- [ ] NUTR-01 main-page nutrition entry, barcode/photo/restaurant recognition, portion and serving math, ingredient/recipe help, meal preferences and fasting, editable diary, nutrition source provenance, duplicate prevention, uncertainty/fallback and user review.
References: [Builder register](PROGRAM_BUILDER_REGISTER.md), [science](PROGRAM_SCIENCE.md), [Claude handoff](CLAUDE_DEVELOPMENT_HANDOFF.md), [camera](CAMERA_SUPPORT.md), Phase 2 evidence documents, PR #748.

### P1 — Wearables (not an initial TestFlight blocker)
- [ ] WEAR-01 optional device-specific rep counting, separate settings, verified capabilities/permissions, exercise calibration, confidence/quality checks, exact-set capture, corrections, verified save, rest once, set detection, tempo, wrist controls, haptics and spoken progress; default off until validated.
- [ ] WEAR-02 plain-language conditional warnings only when relevant; distinguish unknown from unsupported; no blanket brand assumptions; fit/clothing issues only when reported or verified; avoid repeated notices, retain voice/manual fallback and unrelated metrics.
- [ ] WEAR-03 Apple Watch companion/native sensors, HealthKit heart rate and read-only weight/sleep/energy imports; real watch acceptance, privacy, revocation, no duplicate data, no raw motion uploads by default.
- [ ] WEAR-04 Garmin, Wear OS/Samsung/Pixel, Fitbit, Amazfit, WHOOP, Oura and Bluetooth HR capability-specific adapters; supported APIs, OS/device pairing limits, vendor terms, no fees without approval. Never advertise untested functionality.
Full durable register and code: [PR #786](https://github.com/robertrichards45/repwright/pull/786), [wearables register on branch](https://github.com/robertrichards45/repwright/blob/chatgpt/wearable-rep-foundation/docs/WEARABLES_REP_TRACKING_REGISTER.md). [Apple Health plan](APPLE_HEALTH_EXPANSION_PLAN.md).

### P0/P1 — Diagnostics, autonomous repairs, independent testing
- [ ] QA-01 opt-in/disclosed technical diagnostics during normal use, safe bounded offline queue, correlation IDs, privacy/redaction, central aggregation, exact build and environment, severity and recurrence, Owner Center and sanitized export. Verify owner authorization and retention.
- [ ] QA-02 cover voice/wake/mic silence, no transcript, incomplete requests, action/save verification, incorrect builder intent, skipped phases, silent/stalled timers, music interruptions, nutrition/sync, native crashes/freezes and recovery. Distinguish suspected vs confirmed and user cancellation.
- [ ] QA-03 deterministic bounded recovery, no replay of uncertain writes or destructive actions; verify result and surface failure. Review database recovery [PR #783](https://github.com/robertrichards45/repwright/pull/783).
- [ ] QA-04 repair queue [PR #784](https://github.com/robertrichards45/repwright/pull/784): validate grouping/priority/ownership against actual schema, deduplicate, persistent state, authenticated access, automatic GitHub issue creation, secure agent dispatch, spending limits, audit, retry/backoff, pause/kill, verified eligible low-risk merge/deploy and rollback. No arbitrary diagnostic-supplied commands. Current candidate is triage only, not automated dispatch.
- [ ] QA-05 external real-device exploratory tests (Apptest.ai): latest eligible IPA, synthetic test profile, isolate data, record exact build, video/screenshots, device logs, test steps and expected vs actual, optional redacted network capture/performance. Check costs and provider restrictions before running. Keep raw reports private. Intentional automation restarts are not crashes. Reproduce confirmed defects and add permanent regression tests. Do not claim full coverage or voice/Watch/Bluetooth verification from generic exploration.
- [ ] QA-06 expand existing browser user-workflow automation and optional isolated QA build from same source, separate identity/data/backend, no real HealthKit writes or purchases. Scenario library across Coach, builder, guided, nutrition, persistence, navigation, recovery and settings; mocked AI by default, controlled live runs only with authorization. External service first; no duplicate app rewrite or unnecessary TestFlight delay.
- [ ] QA-07 independently verify actual user workflow, not just passing code tests. Separate source/fixture/browser/device/live-provider/deployed/installed verification; evidence on exact candidate. Preserve failed tests and don't weaken assertions to pass.
References: [live diagnostics](LIVE_SANDBOX_DIAGNOSTICS.md), [QA register](QA_RELEASE_REGISTER.md), [scenario coverage](SCENARIO_COVERAGE.md).

### P0/P1 — Platform, data and operating expense
- [ ] SYS-01 authentication/account isolation, secure sync, durable migrations/backups/restore/undo, history/record integrity, offline/online recovery, privacy/consent/deletion, permissions, rate limits, secrets and audit.
- [ ] SYS-02 AI spending: feature/model/session/account usage, full-session Realtime metering and enforcement, request admission/reservations, caps including active voice, emergency pause, alerts, model routing, local timers/logging/calculations, caching and duplicate prevention. No extra charges without approval. Issue #541 and PR #60.
- [ ] SYS-03 reliability, startup, performance, accessibility, premium responsive UX, onboarding and discoverability, metric/imperial, reminders/timezone/rollover, notification permissions, device and network failures.
- [ ] SYS-04 Apple Health/Watch, native permissions, background behavior, application updates and stable identity; verify actual build and installed version rather than assuming web deployment updates native code.

### P1/P2 — Business, subscriptions and growth (private commercial terms by reference only)
- [ ] BIZ-01 Owner Center secure role-based access, MFA where supported, audit, delegated staff, subscriber management, support, system health, security, incidents and release management.
- [ ] BIZ-02 operating costs and revenue dashboards, per-user AI costs, usage alerts/cutoffs, cash flow, payout reconciliation, reserves, banking integration and owner distributions subject to authorized financial decisions; no automatic unauthorized money movement or recharge.
- [ ] BIZ-03 approved subscription tiers, trials, founding offers, tester lifetime entitlements, family plans and switching/restoration; StoreKit sandbox/receipt and server reconciliation, individual privacy, revocation and entitlement history. Verify private commercial configuration before implementation; no fabricated prices or terms.
- [ ] BIZ-04 vendor management, model/deprecation monitoring, sandbox and staged rollouts/rollback, cost controls, approval for material changes, owner retains accounts/IP, executive reporting and continuity.
- [ ] BIZ-05 AI business advisor, customer relations, professional services, compliance, hiring, risk, contracts, emergency operations; informational guidance and owner approval for consequential actions.
- [ ] BIZ-06 launch assets, ASO keyword research and accurate listing, screenshots/video, Apple featuring nomination, product-page tests, referral/QR, campaign attribution, conversion/retention and review monitoring, spend limits and privacy. No paid campaigns or misleading claims without approval.
References: private Owner Center/business directives and Master Checklists; confirm authorized access and reconcile IDs before claiming exhaustive coverage.

### P0 — Build, TestFlight and release
- [ ] REL-01 current integrated candidate CI, exact source SHA and version/build manifest, verified signed/unsigned status, stable bundle/data identity, SHA-256 and existing automatic desktop delivery; no duplicate artifacts.
- [ ] REL-02 TestFlight signing/distribution, install and upgrade on real device, small trusted beta followed by expanded cohort if core Coach stable, feedback and diagnostics, regression and privacy gates, review requirements and rollback. Schedule dates are targets, not guarantees.
- [ ] REL-03 final commercial readiness: subscriptions, privacy/disclosures, App Store metadata, support, security, performance, native and live tests, release blockers and residual risks; no premature completion or bypassing Apple review.
References: [TestFlight activation](testflight-distribution-activation.md), [pipeline](testflight-pipeline-review.md), [GitHub Actions](testflight-github-actions.md), [device acceptance](testflight-device-acceptance.md), [desktop delivery](windows-ipa-delivery.md).

## Open candidate snapshot (2026-12-15; refresh before editing)
| PR | Scope | Action |
| --- | --- | --- |
| #787 | history effort | verify current CI and integration |
| #786 | wearables | foundation only; review tests, preserve full register |
| #784 | repair manager | draft triage; verify schema/tests before integration |
| #783 | bounded database recovery | draft; real transaction lifecycle verification |
| #782 | exercise-level feedback | Dot integration and device checks |
| #779 | diagnostic privacy | verify before release |
| #777 | microphone retry | Dot integration and device checks |
| #748 | trainer scenarios/equipment caps | Codex verification |
| #702, #648 | guided set logging and microphone readiness | Dot; coordinate native verification |
| #669 | phase timer integrity | coordinate Dot/Codex |
| #413, #410, #400, #392, #389, #388, #382 | overlapping Coach profile, memory, editing and settings candidates | compare main and dependencies; choose integrated candidate, do not blindly merge each |
| #60 | AI cost foundation | coordinate full-session metering |
Open issues snapshot: #541 spending; #429 music; #418 longitudinal intelligence; #398 settings/restrictions; #393 wake; #380 editing; #376 browser CI; #361 guided cardio confirmation. Refresh current issue and PR lists; this snapshot is not exhaustive for later work.

## Coverage audit and completion rule
- This index reconciles known public registers and recent requested scope at topic level. It does NOT assert every private requirement has been inspected or implemented.
- Preserve [requirements status](REQUIREMENTS_STATUS.md), private Master Checklists 1–3 and original directives. For each private requirement ID, map to an index area and exact implementation/evidence or record missing access/owner clarification in the authorized private handoff.
- Read all relevant Phase 2 evidence and existing handoffs; do not mistake old evidence for current state. Reconcile closed/merged PRs and new requirements at each run.
- Completion requires every applicable requirement accounted for, explicit exclusions/deferrals authorized, all required verification passed, safe integration, and remaining physical/owner blockers disclosed.
- Before finishing a session, commit a checkpoint and note next independent task. Update the index when scope changes. Never store raw tester logs or confidential directives here.

## Cross-branch verification follow-up (2026-12-15)
- PR #784 and #783: hosted acceptance passed; regression jobs failed in the shared Guided workout phase browser journey waiting for releaseHeldRecapFacts (30-second timeout). Evidence: [#784 regression](https://github.com/robertrichards45/repwright/actions/runs/49461835342/job/152260535886), [#783 regression](https://github.com/robertrichards45/repwright/actions/runs/49460711725/job/152256776889). This is an observed common failure, not proof of root cause or a confirmed product failure. Dot/Codex should coordinate investigation against current main and exact candidate; do not weaken or skip the test. Re-run candidate gates before merging.
- PR #786 and #788: no check runs reported on inspected heads. Do not interpret absent checks as passing.
- For future independent testing reports: classify intentional test runner restarts separately from crashes; use exact IPA build and test environment; keep raw logs private and reproduce user-visible failures before assigning repairs.

## Machine-readable continuation tracker
Use [MASTER_DEVELOPMENT_TRACKER.json](MASTER_DEVELOPMENT_TRACKER.json) to identify owner, status, next step and evidence for each public scope ID. Initial rows are needs-reconciliation, not declarations that existing work is absent. Reconcile against current evidence before changing status. If a row contains multiple requirements, record subitems in its lane register; never mark the parent verified until all are accounted for. Keep private source IDs in the authorized private crosswalk.
- Statuses: needs-reconciliation, planned, in-progress, blocked, implemented, verified, deferred. Record a blocker for blocked/deferred. Verified requires exact commit and evidence reference/level, necessary but not sufficient for release.
- Update the tracker when the index changes. Run `npm run check:development-tracker` before submitting updates. The check catches missing/duplicate IDs and incomplete status records, not private checklist completeness or application behavior.
- New agents read the index and tracker, then relevant registers and current PRs; select one non-overlapping task in their assigned lane and update the tracker and checkpoint before stopping.
