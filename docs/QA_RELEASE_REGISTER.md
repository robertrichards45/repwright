# BeyondRep QA and release evidence

Codex owns reproducible QA and focused repairs. Dot owns feature development. Claude owns architecture only when assigned. Fetch main, inspect open changes and the shared coordination record, and reserve the files before editing. Preserve existing work. Keep credentials, private customer data, and security reproduction details out of public records.

For each defect, record date, expected and actual behavior, severity and impact, reproducible evidence, owner and branch, underlying cause, repair, tests and exact commit, PR and merge, deployment and IPA proof, device steps, and residual risk. Treat source review, mocked integration, deploy verification, and physical testing as distinct. Use local fixtures and synthetic accounts. Never consume paid provider credit in automated testing. Do not run production security probes or modify live purchases. Integrate focused fixes only after applicable checks and protections pass.

## Current queue · 2026-12-11

| Record | Status and next action |
| --- | --- |
| [#541](https://github.com/robertrichards45/repwright/issues/541) request admission and realtime spending | Existing report covers retention and connection-only admission. Deployment behavior unverified. [#60](https://github.com/robertrichards45/repwright/pull/60) owns overlapping server/voice work; review defensive controls without duplicating runtime edits. |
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

