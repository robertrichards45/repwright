# BeyondRep — development backlog

- Grocery list (2026-12-30): source and mobile Chromium regression complete; verify the deployed build on a real iPhone by checking/unchecking several rows without losing the outline or scroll position.

- Two-week grocery list: verify on physical iPhone after deployment, including Share to Messages, printing via native PDF share, saved 14-day plan after reopening and both alternative lists.

1. Regenerate/review `docs/EXERCISE_DEMO_COVERAGE.md` in the owning lane and make `npm test` green on the candidate SHA.
2. Resolve or explicitly defer the independent audit's P1 findings: false-success Coach action receipts, StoreKit bundle/account binding, and process-local/unbounded AI admission and cost controls.
3. Reconcile App Store Connect build number, signed IPA hash/manifest, source SHA, workflow run and tester group; keep current-main TestFlight claims blocked until this is one consistent record.
4. Re-run relevant browser/QA/simulation suites on the candidate and record exact run IDs, SHA, environment, pass/fail/skip counts.
5. Complete the physical iPhone/Watch acceptance matrix, including update-over-existing-data, camera, audio/Bluetooth, lock/background, HealthKit, notifications, widget, Live Activity and exactly-once Watch actions.
6. Complete or owner-approve deferrals for accounts/sync, payments, App Intents, Alice integration, live-model benchmarks, privacy/legal review and Android/Wear OS parity.
7. Establish approved durable AI spend controls plus Railway backup/restore and monitoring evidence.
8. Reconcile Coach, voice, timer, music, nutrition, wearable, QA and release registers after each meaningful change.
9. Reproduce the 2026-12-21 Coach-review symptom on the target build/provider and complete the physical Apple Watch, native music and voice-transcript acceptance checks; keep the unresolved list current. Exercise the foreground rest handoff, lock transitions, Apple Music, Spotify, AirPods pauses, Watch microphone, calls and volume restoration on devices. Keep release on hold.
10. On a paired Apple Watch/TestFlight build, verify interval phase transitions while the iPhone is locked/out of range, durable HR batch delivery and per-set averages, Watch Coach transcript/history, and the compact sync-status sheet. Automated Watch coverage passes, but native/device verification is still open.

11. Resolved 2026-12-24: refreshed the seven previously unwired test files and added them to `npm test`; the complete local suite now passes 1,675/1,675 with no skips.

12. Resolved 2026-12-24: corrected automatic-recovery event names, removed the telemetry-consent gate from local repair, linked recovery success to the repaired incident, and filtered resolved incidents/jobs from the active Owner Center queue. Complete local suite: 1,676/1,676 with no skips.

13. Source/test pass complete 2026-12-24; physical acceptance remains open for the AI personality/voice lane. Source and fixtures cover all 11 styles, structured emotion/safety delivery, optional ElevenLabs streaming and fallback, privacy-safe diagnostics, encrypted local transcript review and reviewed problem reports. `npm test` now passes **1,683/1,683 with no skips**. Still required: owner-supplied ElevenLabs IDs/credential, authorized non-production provider smoke test, real iPhone audio-session/music checks, Watch PCM/realtime checks, and release-candidate/device evidence.

14. P0 autonomous intelligence implementation 2026-12-24: durable worker, adaptive virtual customer, independent evaluator, capability-gap classification, structured quality diagnostics and repair routing are implemented and locally verified **5/5**. Remaining activation blocker: configure a distinct customer model that returns complete responses alongside a distinct evaluator model; current live probes with alternate customer models were incomplete/rejected. Then run a bounded multi-turn live campaign, record before/after quality baselines, and enable the scheduler only after owner-approved budget/configuration.

15. P0 follow-up 2026-12-24: provider incompletes and malformed role output now fail closed with one bounded retry; autonomous tests pass **6/6** and a distinct two-turn live run completed with `gpt-4.1-mini` customer/evaluator and `gpt-4.1` Coach. Remaining activation work is deployment/configuration: publish the verified code, set the private approval/model/budget variables, run a production-like bounded campaign, and retain rollback evidence before enabling the permanent scheduler.

16. PR #1262: locally reproduce and verify generic save failure and direct confirmation with existing dependent actions. Source repair and focused fixtures complete (113/113). Remaining: integration CI against main, live multi-turn Coach and physical iPhone/Watch verification.

- 2026-12-29 Run 1. Verify ten real rest alerts, calls, routes, quiet mode and five live voice conversations. Compare selected voice and local alert timbre. Keep the automatic Apple upload on hold.

- 2026-12-29 Run 1 follow-up. Check simultaneous phone and Watch rest receipts on device and compare selected voice output under real noise. Browser fixtures cannot establish these.
- Confirm #1343 and #1344 with the real running history and requested plan in the app. Synthetic conversations and a local device-history simulation cannot confirm an individual account.
- 2026-12-30. Verify that the stronger plan designer and real voice keep a short workout feasible and redistribute pressing volume. Plain chat in the synthetic review still overprescribed technique sets. Do not infer device or planner success from a successful HTTP response.
