# BeyondRep QA and release evidence

Codex owns reproducible QA and focused repairs. Dot owns feature development. Claude owns architecture only when assigned. Fetch main, inspect open changes and the shared coordination record, and reserve the files before editing. Preserve existing work. Keep credentials, private customer data, and security reproduction details out of public records.

For each defect, record date, expected and actual behavior, severity and impact, reproducible evidence, owner and branch, underlying cause, repair, tests and exact commit, PR and merge, deployment and IPA proof, device steps, and residual risk. Treat source review, mocked integration, deploy verification, and physical testing as distinct. Use local fixtures and synthetic accounts. Never consume paid provider credit in automated testing. Do not run production security probes or modify live purchases. Integrate focused fixes only after applicable checks and protections pass.

## Current queue · 2026-12-11

| Record | Status and next action |
| --- | --- |
| [#541](https://github.com/robertrichards45/repwright/issues/541) request admission and realtime spending | Bounded route retention shipped in #653 and is included in Railway production commit 6b89eae. Full-session Realtime accounting and request identity verification remain open. [#60](https://github.com/robertrichards45/repwright/pull/60) owns overlapping server/voice work; review defensive controls without duplicating runtime edits. |
| [#542](https://github.com/robertrichards45/repwright/pull/542) invalid workout target dates | Exact-head regression and browser acceptance passed. Merged at 6722a4c. Deployment and iPhone behavior remain unverified. |
| [#359](https://github.com/robertrichards45/repwright/issues/359) incorrect personal records | Main already contains 5aa6444 with exact peak selection, finite evidence and reductions. Replay all historical cases against main before marking verified. Existing #209 overlaps the record test file. |
| [#540](https://github.com/robertrichards45/repwright/pull/540) coordination | Draft log reviewed. Dot owns active Guided/Coach, timer and music code paths under #538 and related plan-edit PRs. Keep QA changes isolated. |
| [#539](https://github.com/robertrichards45/repwright/pull/539) build and distribution | Merged. Unsigned arm64 compile passed. TestFlight signing, upload and installation await owner account setup. Sideloadly stays available. Desktop delivery, restart and queued retries require separate evidence. |

| BR-QA-001 · Windows import assets | Confirmed deterministic checkout integrity failure. Windows Git converted tracked import assets and manifests to CRLF. Pre-fix two integrity tests failed. Repository attributes now keep the original bytes. Fresh Windows checkout with autocrlf enabled passed seven OCR/PDF checks. Linux CI and browser import evidence remain separate. |
| BR-QA-002 · Windows baseline | Main at b80a1fb ran 695 Node tests, 674 passed and 21 failed. Two pinned-asset failures are addressed by BR-QA-001. Remaining failures need platform and product triage. Do not change assertions merely to pass Windows. |

## Audit scope

| System | Evidence required and current boundary |
| --- | --- |
| Authentication, privacy and request limits | Local account isolation, recovery, deletion, bounded inputs and retention. Production configuration and authoritative enforcement pending. |
| Entitlements | Mocked StoreKit, Family Sharing and independent lifetime entitlement transitions. Sandbox device and real provider reconciliation pending. |
| Coach intelligence and spending | Text and voice through confirmed persistence, context, scope and limits. Mock AI. Coordinate #60 and active Coach changes before edits. |
| Voice, audio and music | Mock lifecycle, interruption and cleanup. iPhone microphone, Bluetooth, native wake and external music require device tests. |
| Timers, notifications and Guided | Simulate clocks and interruptions through warm-up, sets, rest, feedback and cooldown. Verify locked and background behaviors on iPhone. |
| Cardio, workouts and history | Partial intervals, distances, HR labels, date boundaries, sharing and restore. Apple Watch and live distance remain device gates. |
| Nutrition, imports and reporting | Verify serving math, source labels, persistence, OCR/import deduplication, failed retries and summaries. Use mocked recognition. |
| UI, onboarding and accessibility | Exercise first-run, navigation, units, settings, error states and responsive layouts. Coordinate substantial design changes with Dot. |
| Performance and reliability | Measure startup, resource cleanup, offline recovery and retry behavior with repeatable fixtures. |
| Releases and delivery | Verify commit, build number, IPA structure and hashes. Keep last working IPA, record pending delivery durably and verify retries. Switch routine delivery only after owner confirms TestFlight. |

Existing requirements and scenario records are in [Requirements status](REQUIREMENTS_STATUS.md), [Scenario coverage](SCENARIO_COVERAGE.md) and [Development evidence](DEVELOPMENT_EVIDENCE.md). Group native acceptance using the [device checklist](testflight-device-acceptance.md). Continue with available independent repairs while another lane waits for CI, ownership, or device evidence.


## Batch evidence and handoff

- Workout targets [#542](https://github.com/robertrichards45/repwright/pull/542) merged at 6722a4c. Exact-head regression and browser acceptance passed. Railway reported a successful production deployment for that SHA. Full browser acceptance also passed after merge.
- Windows OCR and PDF integrity [#543](https://github.com/robertrichards45/repwright/pull/543) merged at bdf92ad. [Linux regression and browser](https://github.com/robertrichards45/repwright/actions/runs/48745231771) passed on the candidate. The Windows checkout passed seven import checks without changing the hashed assets.
- Personal records [#359](https://github.com/robertrichards45/repwright/issues/359) replayed against main with exact maximum load, rejection of malformed evidence, and 150,000 history sets. All 12 maintained record tests passed. No additional code change was needed. No native or production record testing was performed.
- BR-QA-003 · Backup duplicate IDs. Restore keyed conflicting rows by ID, allowing one backup row to silently displace another. High data integrity impact for affected files. [#546](https://github.com/robertrichards45/repwright/pull/546) adds duplicate validation before restore preview or persistence. The new test failed before the change, then 12 related tests passed. Local Chromium exercised the Settings file input, visible rejection, absence of restore confirmation, and unchanged IndexedDB. Regression/browser CI and live deployment are tracked on the PR.
- BR-QA-004 · Unsigned delivery evidence. A successful unsigned package lacked commit, build and checksum evidence in its artifact. [#544](https://github.com/robertrichards45/repwright/pull/544) adds a manifest with signed and Sideloadly verification kept distinct. Seventeen Windows fixtures passed. The [native candidate](https://github.com/robertrichards45/repwright/actions/runs/48745456990) is a branch validation and is ineligible for automated desktop delivery.
- BR-QA-005 · Windows delivery retries. [#545](https://github.com/robertrichards45/repwright/pull/545) adds the current-user receiver. The mocked test verified interruption, durable pending state, recovery, no duplicate download, and preservation of different destination files. The real GitHub request correctly rejected a legacy artifact missing the manifest. A verified main artifact and actual Task Scheduler execution remain open. Remote retention is three days.
- BR3-13 · Plateau and deload long-history checks. Verification only; no production change. `test/progression-long-history.test.cjs` replays a 156-week synthetic history week by week against `public/progression.js`: progression, plateaus, lighter, readiness-eased and marked-done deload weeks, a five-week layoff, a unit switch, sessions every six days, unrelated noise, shuffled order and a timing bound. Eleven targeted tests pass in UTC, New York, Honolulu and Auckland. `npm test` passed 707 of 707 on Node 22 against d1a9d9e. Five temporary production mutations were each caught by at least one test. The stall review compares only the six most recent sessions, so a lift trained more often than weekly is reported as `gaps` rather than `review`. That is current fail-closed behaviour and needs a product decision. No browser, native, device or deployed testing was done.
<<<<<<< HEAD
- BR3-13 follow-up · Stall review for lifts trained more than once a week. `strengthStallReview` now compares every session in the newest five-week span (at least six) instead of only the six most recent, so twice- and three-times-weekly lifts can reach `review`. Weekly lifts still select exactly six sessions, and every guard (same day, gaps, marked done, readiness, feedback, setup, effort) now covers the whole span. Three targeted tests cover six-day, twice-weekly and three-times-weekly patterns, plus mid-span changes. With the change reverted, all three fail. Targeted progression suites pass 39 of 39 in UTC, New York, Honolulu and Auckland. `npm test` passed 710 of 710 on Node 22 against 79ccd41. The Progress screen copy ("Six sessions across N or more weeks") is unchanged in `public/app.js` and stays accurate as a minimum. No browser, native, device or deployed testing was done.
=======
>>>>>>> origin/main
- Next unavailable native checks are an installed-iPhone session with external music and Bluetooth, lock/background timer restoration, Apple Health and Watch import, and TestFlight signing and data migration. Keep the [device checklist](testflight-device-acceptance.md) as the evidence gate. No new paid provider requests were made.

The owner’s private Master Checklists (V2.1 Rev 4, Checklist 2, and Checklist 3 Rev 4) are referenced in Requirements status. Use the public requirement IDs for reconciliation. Do not copy the private requirement text into GitHub.

## Latest handoff · 2026-12-11

- [#546](https://github.com/robertrichards45/repwright/pull/546) merged at 514d474. Both browser and regression CI passed. Malformed duplicate backups stop before any writes. Existing mid-workout restore also passed in local Chromium.
- [#544](https://github.com/robertrichards45/repwright/pull/544) and [#545](https://github.com/robertrichards45/repwright/pull/545) merged. The current-user Windows task delivered Sideloadly IPA 1.5.1 build 9 from 57808e9 and the delivered checksum matched b0985b93027e3eba51796f050a590d634e186d56986f19f78fef2755bdeba5e8. [Build evidence](https://github.com/robertrichards45/repwright/actions/runs/48747208645). The device install, a real restart/disconnection cycle and TestFlight remain unverified.
- [#359](https://github.com/robertrichards45/repwright/issues/359) closed after replaying all reported cases. Mocked or offline browser checks also passed for reviewed Nutrition and barcode, interval chimes and pause/reload, confirmed set feedback, distance preferences and accessibility. Native sound, camera and Apple Watch behavior still need device evidence. Root and mobile runtime npm audits reported no advisories at this checkpoint.
- Main and Railway are at d1b9d76 at this checkpoint. [#588](https://github.com/robertrichards45/repwright/pull/588) and [#589](https://github.com/robertrichards45/repwright/pull/589) are merged. Review [#583](https://github.com/robertrichards45/repwright/pull/583), [#585](https://github.com/robertrichards45/repwright/pull/585) and [#587](https://github.com/robertrichards45/repwright/pull/587) on their exact heads before duplicating imports, longitudinal analysis or schedule test work.

### Next assignments, in order

1. Coordinate with Dot and verify a complete hands-free workout from wake and start through warm-up, sets, feedback, rests, cardio, cooldown, save and analysis. Include interruption, workout changes, music and available heart rate. Repair the first reproducible gap outside reserved files.
2. Verify Coach read and edit coverage, persistence before spoken confirmation, natural compound requests and current/future scope. Reconcile existing open PRs first.
3. Verify microphone release, music restoration and automatic transitions in mocked scenarios, then use the native device queue for real audio, Bluetooth, locking and background behavior.
4. Advance longitudinal history and progression verification, then HealthKit/Watch and TestFlight readiness. Confirm signed TestFlight installation before retiring routine Sideloadly delivery.
5. Keep [#541](https://github.com/robertrichards45/repwright/issues/541) in the high-priority security and spend queue under [#60](https://github.com/robertrichards45/repwright/pull/60) coordination. Resume the remaining application audit without paid calls or live financial mutations.

## Universal editing checkpoint

| Scope | Manual | Text Coach | Voice Coach | Evidence and next gate |
| --- | --- | --- | --- | --- |
| Pre-workout scheduled plan and launch | Plans exposes an editing surface. | Today, tomorrow and next-workout readback and guarded start are deployed through [#593](https://github.com/robertrichards45/repwright/pull/593). | Guided voice routes the explicit start to the same guarded write. Physical-device execution still needs verification. | Verify approved one-time edits feed the started workout and pending previews cannot start a stale version. Extend to approved compound changes, preserved future/history records, and a complete workout. |
| Remaining manual, text and voice parity | Inventory against the existing requirements status. | Verify supported confirmation and scoped persistence. | Verify the same action result and recovery for supported voice channels. | Prioritize active-workout changes and historical corrections next, while avoiding reserved audio and longitudinal files. Then cover programs, gym and equipment, goals, profile, nutrition, reminders, calendar, Coach preferences and offline conflict recovery. |

## Pull request integration · 2026-12-12

Baseline main was 94ea170 (#587, a verified schedule test synchronization fix). Keep original branch references for comparison. A replacement candidate must pass current checks before its predecessor is considered shipped.

| PRs | Verified disposition or outstanding gate |
| --- | --- |
| #419 | Closed. Both estimator and test files were identical to main. All five estimator tests passed. This evidence covers the foundation only. |
| #385, #386, #399, #403 | Closed as superseded by #406, #461, #549 and #568 as applicable. Existing implementation preserves the local rollover and guarded writes. All 58 workout-day and cardio checks passed. |
| #394, #396, #415 | Closed as superseded by #417 and subsequent native/audio ownership changes. Hosted replacement checks and 27 focused checks passed. Physical iPhone wake, music and interruption testing stays open under #393. |
| #199 | Closed. The later approved silent cinematic intro passed both local Chromium startup suites, including offline and missing artwork. The old square emblem is retained on the original branch. |
| #391, #407, #408, #409 | Closed as duplicate integration candidates consolidated in #413. Exact typed/private readback is separately deployed under #456. The broader profile implementation still needs current-main reconciliation. |
| #405 | Closed. #456 and #404 provide verified device-local physical readbacks. Do not revive the older automatic export of physical facts into AI context. |
| #598, #583, #494 | #598 merged at f0dcba7 and #583 at f542a03 after refreshed hosted checks. Railway deployed f0dcba7, which includes both. #494 browser CI exposed a missing draft set in the fixture. The corrected fixture adds it through the UI and verifies duplicate rejection. Both fresh hosted checks passed. #494 merged at 9b45534 and Railway confirmed that deployment. |
| #585, #591, #646 | The saved-history adapter #585 merged at 88e9425 after both hosted checks passed. #646 ports the stacked preview into on-device Coach using saved workout history. Twelve estimator checks and local no-egress Chromium passed. Confirm hosted CI and merge before closing #591 as a replacement. #418 remains open for approved changes and broader integration. |
| #209 / #640 | Current unilateral multiplier shipped in #401. Fresh #640 candidate brings over the reporting portion. Twelve Node tests and local browser evidence passed, including preservation of raw records. Full browser acceptance passed on b1d8015. Phase 2 exposed a stale element-hiding wait in the unrelated body-measurement fixture. On 1d5a0ca the fixture waits for the actual competing IndexedDB write and passes locally. Await fresh hosted checks before merging or closing #209. |
| #388 / #641, #413 | #641 merged at dbc6727 after both hosted checks passed. It ports ordinary spoken question/reply persistence using the current privacy filter and CAS. Nineteen focused Node tests passed. Retain #413 for remaining guarded profile fields and #388 for any unique Realtime context behavior. |
| #392, #382, #389 | Current scoped set/movement/cardio paths cover portions through #525 and #636 plus later reviewed editing PRs. Preserve remaining unique compound scopes and guarded AI-suggested bundles. #389 is stacked on #382 and requires a current-main reconciliation, not a direct merge into its old base. |
| #400, #410 | Separate unresolved safety/privacy gates. #400 needs consistent restriction enforcement and modern private-readback rules. #410 needs committed audio evidence before Live Coach may approve a setting. Keep explicit confirmation and existing policy until both are verified. |
| #496 | Closed as superseded by #510, #514 and #531. Current workout journey, Nutrition review/barcode and camera countdown checks passed in Chromium. Native permissions, camera and music remain device gates. |
| #60 | Conflicts with current voice and server code. Keep request admission and full-session spend enforcement open under #541. No live spend or billing mutations authorized. Reconcile specific safeguards without replacing newer voice behavior. |
| #639 | Dot owns the active temporary-equipment review. Its proposal parser and tests were kept separate from reporting and memory. Consult the latest Dot handoff before changing that lane. |

## Parallel development checkpoint

| Priority | Owner and scope | Evidence and next gate |
| --- | --- | --- |
| P0 · bounded request admission | Codex, #653. Narrow server change for #541. | Eight local tests passed with a mocked provider. Both hosted checks passed and #653 merged at fa75a8a. Verified current Railway production includes it. Request identity and server enforcement for the full Realtime session remain separate, alongside #60. |
| P1 · workout-day reporting | Codex, #654. History grouping, daily shares, Today counters, and Progress milestones. | Twenty-two Node checks and local Chromium passed. Tested 4 AM Eastern across a week and month boundary, date-only imports, and unchanged logged timestamps. Both hosted checks passed. Merged as 53069e7 and verified on Railway. |
| P1 · barcode serving accuracy | Codex, #655. Portion review in Nutrition only. | Twenty-six Node checks and local Chromium passed. Switching units preserves mass. A browser check also saved a reviewed 2 oz portion and verified corrected calories and scaled macros after reload. Both hosted checks passed. Merged as 6b89eae and Railway reported production deployment 56c78210-c118-4a1e-af00-19152bb2f287 successful. Device camera and keyboard acceptance remain open. |
| P1 · date-only records across time zones | Codex, #658 at 0523163. New past workouts keep their entered date, with the existing fallback for legacy data. | Reproduced a Dec 7 import appearing on Dec 6 after travel. The candidate passed Chromium import, deduplication, History, share and CSV checks across Pacific/Kiritimati and Los Angeles with the saved timestamp unchanged. All 29 focused checks passed. Hosted CI pending. |
| Coach next scheduled load | #652 merged at 68127c9 after hosted acceptance and regression checks. | Railway confirmed production at that commit. Dot owns ongoing Guided microphone and audio work in #648 and #651. No native installation evidence. |
| Windows IPA delivery | The BeyondRep IPA Delivery scheduled task returned 0 at 11:02 PM Eastern on Dec 12. | The Dec 11 receipt for GitHub run 48747208645 points to the copy in the requested BeyondRep folder. The receipt checksum matches, and the IPA contains the app Info.plist. This verifies the existing unsigned delivery path. An isolated receiver test with synthetic artifacts recovered from an interrupted download and a checksum rejection, then suppressed duplicate delivery. A fresh native run and Windows restart remain pending. |
| Claude Duet ownership | #657 covers Coach deload planning and owns active edits to the shared development coordination file. | #658 only touches workout date handling and the records fixture. Keep Coach plan-edit lanes with Claude and Guided microphone and audio with Dot. |
| Production baseline | Railway repwright service, production environment, main branch, and /api/health health check verified. | Source uses current main. Railway check-suite gating is off, so keep verifying hosted checks before merging. No deploy settings changed. |

Next independent lanes: verify the bounded admission rollout and classify the remaining #541 work from authoritative ingress documentation. Then verify #658, extend backup coverage, and build on the existing no-provider Coach browser fixtures in coordination with Dot. HealthKit, Apple Watch, TestFlight signing, StoreKit purchases and hardware audio still require the appropriate owner setup or device acceptance.
