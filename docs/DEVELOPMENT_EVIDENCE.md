# Repwright development evidence

The owner-provided Master Development Directive V2.1 is authoritative. Its full 46-section checklist is maintained privately because this repository is public. References below use the checklist's stable IDs. Keep this evidence log synchronized when work moves between phases.

## Baseline and preservation

- Baseline commit and production deployment were verified on Dec 6, 2026 as `4600aa80beb21cef5f414a40b72235524ce65dfb` on `main`. The served application JS, HTML, screenshot reader and service worker matched the baseline. The health endpoint reported OpenAI and passcode enabled.
- Review branch is `codex/repwright-directive-v2-1`. The pre-change commit names an immutable source baseline. A local, verified Git bundle was taken before application changes. It contains source history only. Device history and settings remain in the app's IndexedDB.
- Production browser baseline captured at its observed desktop viewport: Today, Train, Coach, Progress, More, Settings, program builder, Nutrition, History and the importer dialog. The active workout view, multiple mobile widths, native wrapper and physical-device photos are separate outstanding checks. No baseline browser action saved any workout.
- Candidate preserves CSS, page routes, storage schema, native bundle ID, URL scheme and customer-visible layout. No production release or native binary was initiated for V2.1.

## Feature and architecture inventory

| Area | Baseline path and observed scope |
| --- | --- |
| Workout data | `public/db.js`, `public/app.js` use IndexedDB for state, programs, workouts, nutrition and photos. Service worker caches the web shell for offline logging. |
| Training | `public/app.js`, `public/program.js`, `public/premium.js`, `public/progression.js` cover strength, cardio, interval timers, plans, substitutions, progress, meal tools, photos and sharing. |
| Research and programming | `training-research.js`, `server.js`, `public/premium.js` provide research retrieval, AI program design and an offline builder. |
| Imports | `public/workout-screenshot.js`, `public/app.js` contain multi-section screenshot reading, exact-file duplicate tracking, file/text import and confirm-before-save review. Perceptual matching, separate local OCR and a representative live-image benchmark remain open. |
| Guided Coach | `public/guided-coach.js`, `public/guided-session.js`, `mobile/guided-native.ts` contain local command parsing, native short dictation, feedback and spoken workout cues. The existing shortcut target is `repwright://coach/check-in`. |
| Live Coach | `public/live-coach.js`, `live-coach.js` handle WebRTC and tap-to-speak. Baseline opens a separate interface and stopped guidance on entry. It has no authority to perform app mutations. The WebRTC initiation uses a context snapshot. |
| Text/vision and voice | `ai-provider.js` routes provider completions. Baseline `coach-voice.js` renders MP3 with an expressive style. Provider credentials are server-side. Baseline has no durable billable usage ledger. |
| Commercial controls | `server.js` uses a shared passcode and per-IP rate limiting. Individual accounts, role checks, entitlements, per-user spend reservation, reconciliation and customer billing are open commercial gates. |
| Camera/native | `public/pose.js` and exercise-specific modules render local pose/rep feedback. `mobile/App.tsx` bridges rest alerts, haptics, HealthKit and Apple Watch heart-rate import, GPS, music/audio integration and share functions. Native sources exist. Physical support status is unverified. |
| Alice | Existing native link and export remain as baseline. Authenticated scoped linking, revocation and cross-app scenarios remain unverified. |

## Implemented on the review branch

1. **Initial instrumentation (04, 29, 31, 37, 43.01).** An opt-in server ledger records allowlisted feature, provider/model, timing, outcome, input/cached/output tokens when returned, and transmitted image count. Voice previews, speech requests and Realtime connection attempts are operational events. Realtime dialogue usage, TTS billing units, provider reconciliation, cost estimates, per-user identities and budgets remain open. The ledger excludes payloads and credentials. On local staging use `RW_USAGE_LEDGER_FILE` with an absolute private path in a dedicated writable directory. Keep the flag unset for ordinary development. Use a durable private volume before collecting long-running staging telemetry. There is no public endpoint for the ledger.
2. **Guided local action (05, 15, 16).** Confirmed set logging validates the current workout, exercise and set snapshot, today’s units, values and timer state. Persistence precedes acknowledgment and native rest notifications. A stale command, duplicate confirmation or failed save is rejected in the tested in-process path. On write failure the set and timer are restored. The dispatcher implements `log_set` only. Separate-tab atomicity, comprehensive undo and user-level authorization are open.
3. **Coach continuity (05, 09, 34).** Opening the existing Live Coach interface pauses guided microphone/cues while preserving the guided session, pending confirmation, workout and rest deadline. Closing the dialogue restores guidance. Native tap-to-speak requests take a fresh workout snapshot. Full UI unification, synchronized live streaming context and end-of-speech windows remain open.
4. **Baseline feature release.** Web build 37, already live before this review branch, scans image sections across the full screenshot and skips repeat uploads of exact images imported with that build. Production asset verification and test fixtures do not establish accuracy on any particular user's screenshot.

## Tests and release gates

- Baseline ran `npm test` and `node --test test/progression.test.cjs`. All 50 Node cases and 11 camera assertions passed.
- Candidate passed 54 Node tests, 11 camera assertions, `git diff --check`, and the local HTTP smoke check. The suite includes provider usage/privacy, stale/duplicate/failed guided actions, and active workout reload and guidance suspension/resumption simulation. The integration still requires a browser and physical audio-path test.
- Baseline OpenAI model availability was checked against the official [model and pricing guide](https://developers.openai.com/api/docs/pricing/) and [deprecation schedule](https://developers.openai.com/api/docs/deprecations/). The listed speech shutdown is Jan 6, 2027, and the listed GPT-4.1 mini snapshot shutdown is Jan 14, 2027. Benchmark replacements with the same recordings, prompts and screenshots before rollout. No default was switched. The dates refer to the documentation checked on Dec 6, 2026.
- [Apple Vocal Shortcuts](https://support.apple.com/guide/iphone/use-vocal-shortcuts-iph7f242ea2c/ios) is a feasibility path for system-trained activation. Require real device checks for Bluetooth, mic ownership, device lock, interruptions and wake accuracy. Evaluate local acoustic engines before committing to licensing or a detector.
- Browser acceptance scripts rely on Playwright and a local Chromium binary. The Python package is available, but the executor lacks its Chromium executable. The live desktop browser snapshot is separate evidence. Candidate rendering, native signing, real iPhone/AirPods/Watch testing, a real Strong screenshot fixture, provider invoice reconciliation, paid migration and end-to-end Alice verification are open. No physical accuracy, battery or production cost measurement was taken.

## Release and rollback

Validate fixtures with `npm test` before advancing the branch. Run the candidate in an independent local or isolated staging service and test against synthetic data or explicit copies. Use separate configuration and storage. Never point its web origin or local database at production during tests. Before a production cutover, close migration, browser, device, security, provider-quality and billing gates relevant to the change, record the exact candidate commit and obtain owner approval.

If a released candidate must be reverted, restore the previously verified deployment identified by commit in Railway. Pin the rollback source and revert the matching Git changes to prevent automatic reapplication. Verify served application and service-worker versions, resume/finish an active test workout and check existing history with a synthetic data copy. Keep schema version and backup compatibility intact. No data restore, reset or cache wipe is necessary for the current branch.

### Local HTTP smoke check

Run the candidate with `PORT=3187 npm start` from an isolated workspace without provider credentials. Check `/api/health`, `/index.html`, `/app.js`, `/sw.js`, and `/workout-screenshot.js`. A POST to `/api/ai` with no configured provider should return 503. This checks the server shell and disabled-provider behavior; automated fixture tests check request usage and private ledger behavior.
