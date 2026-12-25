# BeyondRep — development backlog

1. Regenerate/review `docs/EXERCISE_DEMO_COVERAGE.md` in the owning lane and make `npm test` green on the candidate SHA.
2. Resolve or explicitly defer the independent audit's P1 findings: false-success Coach action receipts, StoreKit bundle/account binding, and process-local/unbounded AI admission and cost controls.
3. Reconcile App Store Connect build number, signed IPA hash/manifest, source SHA, workflow run and tester group; keep current-main TestFlight claims blocked until this is one consistent record.
4. Re-run relevant browser/QA/simulation suites on the candidate and record exact run IDs, SHA, environment, pass/fail/skip counts.
5. Complete the physical iPhone/Watch acceptance matrix, including update-over-existing-data, camera, audio/Bluetooth, lock/background, HealthKit, notifications, widget, Live Activity and exactly-once Watch actions.
6. Complete or owner-approve deferrals for accounts/sync, payments, App Intents, Alice integration, live-model benchmarks, privacy/legal review and Android/Wear OS parity.
7. Establish approved durable AI spend controls plus Railway backup/restore and monitoring evidence.
8. Reconcile Coach, voice, timer, music, nutrition, wearable, QA and release registers after each meaningful change.
9. Reproduce the 2026-12-21 Coach-review symptom on the target build/provider and complete the physical Apple Watch, native music and voice-transcript acceptance checks; keep the unresolved list current.
10. On a paired Apple Watch/TestFlight build, verify interval phase transitions while the iPhone is locked/out of range, durable HR batch delivery and per-set averages, Watch Coach transcript/history, and the compact sync-status sheet. Automated Watch coverage passes, but native/device verification is still open.

11. Resolved 2026-12-24: refreshed the seven previously unwired test files and added them to `npm test`; the complete local suite now passes 1,675/1,675 with no skips.

12. Resolved 2026-12-24: corrected automatic-recovery event names, removed the telemetry-consent gate from local repair, linked recovery success to the repaired incident, and filtered resolved incidents/jobs from the active Owner Center queue. Complete local suite: 1,676/1,676 with no skips.

13. Source/test pass complete 2026-12-24; physical acceptance remains open for the AI personality/voice lane. Source and fixtures cover all 11 styles, structured emotion/safety delivery, optional ElevenLabs streaming and fallback, privacy-safe diagnostics, encrypted local transcript review and reviewed problem reports. `npm test` now passes **1,683/1,683 with no skips**. Still required: owner-supplied ElevenLabs IDs/credential, authorized non-production provider smoke test, real iPhone audio-session/music checks, Watch PCM/realtime checks, and release-candidate/device evidence.
