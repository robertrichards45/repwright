# Autonomous secondary-development batch · 2026-12-11

Agent: AbacusAI Bot (autonomous secondary developer). Owner: Robert Richards.
Lane: QA, regression testing and release infrastructure. Dot owns the active Coach, timer and music code paths
(`public/app.js`, `public/guided-*.js`, `public/coach-actions.js`, `public/premium.js`); this batch does not edit
them and does not touch the files of open PRs #538, #546, #525, #517, #516, #515, #513.

Nothing here is claimed as physical-device, live-provider or App Store evidence.

## Merged

| Change | PR | Status |
| --- | --- | --- |
| Windows test parity: the maintained Node suite passes on Windows without weakening production guards | #549 | Merged `d1a9d9e`, CI regression + acceptance green, deployed to Railway (`/api/health` reports `d1a9d9e`). Windows rerun after merge: 696 tests, 695 pass, 0 fail, 1 skipped. |

Defect BR-QA-006 (found while running suites): on Windows every private-file guard rejected the usage ledger,
cost report inputs and problem reports because a synthetic `0o666` mode read as group/world-writable. Fixed by
applying the owner-only mode test only where the platform stores POSIX modes; the public-path, symlink, hard-link
and regular-file checks still apply everywhere. Linux/macOS behaviour is unchanged.

## Open, awaiting CI or review

| Change | PR |
| --- | --- |
| Skip symlink fixtures in the TestFlight release-gate tests where Windows refuses symlinks (131 tests: 127 pass, 0 fail, 4 skipped locally) | #550 |
| Report gross provider spend beside the net cost total (AI cost review; 5 pass locally) | #551 |

## Browser acceptance run on Windows (Chromium 151, local server, mocked/offline providers, no paid calls)

Passed: `workout_reminders_accept`, `coach_spoken_rest_accept`, `exercise_feedback_commit_accept`,
`coach_live_handoff_accept`, `guided_warmup_start_accept`, `guided_workout_phases_accept`, `cardio_countdown_accept`,
`mic_mute_accept`, `voice_identity_accept`, `nutrition_accept`, `backup_active_accept`, `migration_accept`,
`set_types_accept`, `records_accept`, `coach_concurrency_accept`, `coach_change_accept`, `directive_accept`,
`coach_modes_accept`.

Failed: `outage_accept` (RW-38.01). Not a product regression: the suite loads the page while offline and then
reconnects, and Chromium fires no `online` event for that transition, so the offline notice and the first AI request
stay offline. The same limitation appears in any browser that restores a connection without the event. A candidate
fix (trust `navigator.onLine` for display, ask the server on load) was written but its later assertions were not yet
reconciled, so it was reverted rather than shipped partially. It is the next assignment: reproduce with the exact
reload-then-online sequence, fix, and extend `outage_accept` with that case.

## Native distribution (priority 2)

Re-inspected, not re-implemented: `.github/workflows/ios-testflight.yml` (gated, environment `beyondrep-testflight`,
main only, uploads serialized, three-day manifest), `.github/workflows/ios.yml` (unsigned Sideloadly IPA preserved),
`scripts/check-ios-bridge.cjs` (73 source checks pass) and `docs/testflight-github-actions.md`. All five workflows parse.
The runner labels are GitHub-hosted `ubuntu-latest`, `macos-26` and `xcode-27`; per the repository record these are free
for standard public-repository jobs and no paid build service is configured. Signing, upload and TestFlight installation
remain blocked on the owner's Apple Developer membership; no signed build has reached TestFlight.

## Remaining platform notes

- `test/graceful-shutdown.test.cjs` is skipped on Windows: `child.kill("SIGTERM")` terminates the process instead of
  delivering a signal. It still runs on Linux and in CI.
- The Windows tree has CRLF line endings in every tracked file; tests that compare a checked-out file with generated
  LF text now normalise.

## Next assignments (independent of Dot)

1. Finish the offline-reload connection fix and its acceptance case (`outage_accept`).
2. Add a Chromium Windows runner to CI, or a documented local Windows script, so this platform parity stays verified.
3. `scripts/testflight-*.test.cjs` on Linux is authoritative for the symlink guards; keep it in the preflight step.
