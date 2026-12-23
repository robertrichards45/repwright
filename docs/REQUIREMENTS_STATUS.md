# BeyondRep requirement status (public IDs only)

The authoritative requirement text is the owner's private Master Checklists (V2.1 Rev 4, Checklist 2, Checklist 3 Rev 4) and private directives. This public file records only stable IDs and status so the repository stays free of private content. Details and evidence are in `DEVELOPMENT_EVIDENCE.md` (item numbers in brackets). Codex's Phase 2 (Checklist 2) work is recorded in `docs/PHASE2_*_EVIDENCE.md`.

Columns:
- **Impl**: code on `main`.
- **Fixture**: automated Node or Chromium tests with synthetic data, mocked providers and paid network blocked.
- **Device**: verified on a physical iPhone, headphones or Watch. "—" means not yet.
- **Live**: verified against a live paid provider. "—" means not yet; "n/a" means no provider is involved.
- **Released (web)**: deployed to production web (Railway auto-deploys `main`). The native iOS build is released separately and is not claimed here.
- **Landed**: the commit that first recorded the item's evidence. Every listed commit is an ancestor of the candidate below.

## Reconciliation run (BR3-01)

- Candidate: `main` **a9dd4ed** (Dec 8, 2026). Production deployment 78f022e1 runs a9dd4ed on Node 24.22.3.
- Node tests: 430/430 on Node 24.22.3 (production version) and 430/430 on Node 22.23.5.
- Browser suites (Chromium, synthetic data, paid network blocked): 94/94 pass on a9dd4ed, including coach_change_accept, camera_countdown_chimes_accept and migration_accept.
- Camera: camera-inventory unit test and camera_countdown_chimes_accept in the sweep. Physical camera accuracy is not established (BR3-14).
- Migration: migration_accept in the sweep.
- TypeScript: none in this repository. The native wrapper is a separate repository that isn't checked here.
- Production smoke (Railway metrics, last 24 h): 4,226 requests, 0 5xx, 35 4xx (expected passcode and validation rejections). Clean start-up logs on the candidate.
- Rollback: Railway keeps prior deployments redeployable; the previous candidate is ba387c0's deployment.

| ID | Impl | Fixture | Device | Live | Released (web) | Landed | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| RW-VOICE.03–08 (six new personalities) | yes | yes | — | — | yes | e85c04c | [17] listening review required |
| RW-VOICE.09 (single personality registry) | yes | yes | n/a | n/a | yes | e85c04c | [17] |
| RW-VOICE.10 (independent voice/personality/intensity/frequency) | yes | yes | — | — | yes | e85c04c | [17][18] |
| RW-VOICE.11 (style distinction) | partial | partial | — | — | yes | cc3170d | [18] audio comparison open |
| RW-VOICE.12 (adult language opt-in) | yes | yes | — | — | yes | 721bb3d | [19] |
| RW-VOICE.13 (calm safety talk in every style) | partial | yes | — | — | yes | e85c04c | [17][19] model behaviour unverified |
| RW-VOICE.14 (anti-repetition) | partial | yes | — | — | yes | 721bb3d | [19] |
| RW-13.02 (separate voice/style/intensity/frequency controls) | yes | yes | — | — | yes | cc3170d | [18] |
| RW-P47.01/.02/.04/.06 (readiness check-in) | yes | yes | — | n/a | yes | abc42f0 | [20] |
| RW-P48.01/.03 (spoken time budget) | yes | yes | — | n/a | yes | abc42f0 | [20] reuses existing proposeShort |
| RW-P49.01/.03/.06 (equipment busy, defer) | yes | yes | — | n/a | yes | abc42f0 | [20][legacy] |
| RW-P50.01/.02/.03/.06 (Coach memory page) | yes | yes | — | — | yes | d398724 | [21] accounts needed for separation |
| RW-P53.01/.02/.04/.06 (problem reports, status) | yes | yes | — | n/a | yes | 7455a51 | [22] collection off until owner enables |
| RW-P56.02 (backup status) | yes | yes | — | n/a | yes | 46165cf | [23] |
| RW-P58.01 (move/rest/pause) | yes | yes | — | n/a | yes | 5324e74 | [24] |
| RW-VOICE.15/16 (one voice identity, disclosed fallback) | yes | yes | — | — | yes | ed9fb5e | [25] |
| RW-VOICE.21/22 (customization panel, exact previews) | yes | yes | — | — | yes | ed9fb5e | [25] |
| RW-P54.01 (set types: per side, AMRAP, timed, assisted) | yes | yes | — | n/a | yes | d0d20b9 | [30] |
| RW-P51.01/.06 (progression regression set) | yes | yes | n/a | n/a | yes | 238b421 | [28][35] |
| RW-P57.01/.05 (nutrition audit) | yes | yes | — | n/a | yes | 6519767 | [34] |
| RW-P55.01/.04 (exercise library audit) | yes | yes | n/a | n/a | yes | f18f068 | [33] |
| RW-P56.01/.06 (migration, backup round trip) | yes | yes | — | n/a | yes | 23582ff | [32] |
| RW-P58.06 (time zone / DST) | yes | yes | — | n/a | yes | 2be3a7c | [31] |
| RW-P54.03 (dumbbell per-hand vs total, voice corrections) | yes | yes | — | n/a | yes | cc70dc1 | [26][27][37] |
| RW-VOICE.17 (preloaded recurring audio) | yes | yes | — | — | yes | 3296e93 | [38] device listening check pending |
| RW-VOICE.23 (voice setting persistence) | yes | yes | — | n/a | yes | 9fbf4ba | [36] |
| RW-23.04 (owner plan out of customer onboarding) | yes | yes | — | n/a | yes | 1b6a620 | [39] |
| RW-40.01/.02 (generic onboarding, tour, skip/start paths) | yes | yes | — | n/a | yes | 1b6a620 | [39] |
| RW-P48.02 (remaining-duration calculation) | yes | yes | — | n/a | yes | f5ae09d | [40] |
| RW-P48.06 (time-budget examples) | yes | yes | — | n/a | yes | f5ae09d | [40] |
| RW-P49.02 (ranked, explained substitutions) | yes | yes | — | n/a | yes | 0778bf8 | [41] |
| RW-P54.06 (set types round-trip: share, reload, backup/restore) | yes | yes | — | n/a | yes | 71b9702 | [42] |
| RW-P50.04 (one coach identity across guided, live, cached, fallback, post-workout) | yes | yes | — | n/a | yes | 8a651f7 | [43] |
| RW-P55.06 (instructions, accessibility, rights, offline, camera denial/model failure) | yes | yes | — | n/a | yes | d614a95 | [44] |
| RW-38.01 (offline workout, reload, weak network, 429/timeout/outage) | yes | yes | — | n/a | yes | 656d747 | [45] |
| RW-38.02 (local timers/voice/camera preserved) | yes | yes | — | n/a | yes | 656d747 | [45] |
| RW-38.03 (clear cloud availability and retry; no fabricated answers) | yes | yes | — | n/a | yes | 656d747 | [45] |
| RW-16.01 (every action: authorization, confirmation, idempotency, replay, errors) | yes | yes | — | n/a | yes | 28f5f3a | [46] |
| RW-16.04 (pain and load-increase rules) | yes | yes | — | n/a | yes | 28f5f3a | [46] |
| RW-16.05 (claims only after success) | yes | yes | — | n/a | yes | 28f5f3a | [46] |
| RW-15.01 (compact structured memory, relevant retrieval) | yes | yes | — | n/a | yes | 4a63837 | [47] |
| RW-15.02 (current state, units, corrections) | yes | yes | — | n/a | yes | 4a63837 | [47] |
| RW-15.03 (no invented records, prompt injection; cross-device waits on sync) | yes | yes | — | n/a | yes | 4a63837 | [47] |
| RW-15.04 (no unrelated data sent) | yes | yes | — | n/a | yes | 4a63837 | [47] |
| RW-37.02 (cross-user and prompt-injection tests) | yes | yes | — | n/a | yes | 4a63837 | [47] |
| RW-26.01 (VoiceOver labels, contrast, focus, touch targets, reduced motion, keyboard, text zoom) | yes | yes | — | n/a | yes | 2587b08 | [48] |
| RW-26.02 (More organised) | yes | yes | — | n/a | yes | 2587b08 | [48] |
| RW-26.03 (all features discoverable) | yes | yes | — | n/a | yes | 2587b08 | [48] |
| RW-26.04 (both themes) | yes | yes | — | n/a | yes | 2587b08 | [48] |
| RW-22.01 (taps measured for common workflows) | yes | yes | — | n/a | yes | 2b500fd | [49] |
| RW-22.02 (bottom navigation and legacy routes preserved) | yes | yes | — | n/a | yes | 2b500fd | [49] |
| RW-22.03 (duplicate program shortcut removed; More grouped) | yes | yes | — | n/a | yes | 2b500fd | [49] |
| RW-22.04 (one-tap workout/Coach; one or two taps for history/import/nutrition/tools) | yes | yes | — | n/a | yes | 2b500fd | [49] |
| RW-16.03 (legacy manual write paths audited; cross-window consistency) | yes | yes | — | n/a | yes | af0a7bc | [50] |
| RW-42.03 (no data loss, duplicates or unauthorized mutations in tested cases) | yes | yes | — | n/a | yes | af0a7bc | [50] |
| RW-18.02 (total distance not a sum of cumulative readings) | yes | yes | — | n/a | yes | d4504bd | [51] |
| RW-18.03 (spoken countdowns; native sharing is a device check) | yes | yes | — | n/a | yes | d4504bd | [51] |
| RW-17.02 (evidence quality, large histories; accept/reject/undo in directive suite) | yes | yes | — | n/a | yes | deda57c | [52] |
| RW-17.03 (no one-set or camera-only automatic increases) | yes | yes | — | n/a | yes | deda57c | [52] |
| RW-VOICE.28 (regression tests for all personalities and voices) | yes | yes | — | n/a | yes | 137015c | [53] |
| RW-VOICE.31 (failure and recovery) | yes | yes | — | n/a | yes | 137015c | [53] |
| RW-VOICE.37 (maintained voice/personality matrix) | yes | yes | — | n/a | yes | 137015c | [53] |
| RW-13.03 (variation, cadence, safety and pain response) | yes | yes | — | n/a | yes | 137015c | [53] |
| RW-03.02 (independent backup protects device data, including an open workout) | yes | yes | — | n/a | yes | 7e1e2f6 | [54] |
| RW-03.04 (migration, active workout and backup restore tests) | yes | yes | — | n/a | yes | 7e1e2f6 | [54] |
| RW-02.01 (customer-facing labels and AI disclosure audited) | yes | yes | — | n/a | yes | 9ba7a2a | [55] |
| RW-10.03 (mic mute cannot be bypassed) | yes | yes | — | n/a | yes | 32798d2 | [56] |
| RW-10.04 (timers keep working; one shared state) | yes | yes | — | n/a | yes | 32798d2 | [56] |
| RW-11.04 (truthful listening state) | yes | yes | — | n/a | yes | 7f1a5a9 | [57] |
| RW-25.02 (truthful mic and local/cloud status) | yes | yes | — | n/a | yes | 7f1a5a9 | [57] |
| RW-21.01 (current vs candidate screenshots for all views) | yes | yes | — | n/a | yes | 50b8f94 | [58] |
| RW-21.04 (visual regression run; ergonomic changes evidenced) | yes | yes | — | n/a | yes | 50b8f94 | [58] |
| RW-23.04 (owner-specific defaults removed from generic flows; owner plan kept) | yes | yes | — | n/a | yes | ab0e08c | [59] |
| RW-40.01 (generic onboarding, demo tour with no writes, AI disclosure, permission and headphone tips) | yes | yes | — | n/a | yes | ab0e08c | [59] |
| RW-40.02 (skip and start paths verified) | yes | yes | — | n/a | yes | ab0e08c | [59] |
| RW-P52.02 (PR types; comparable variants, equipment basis, units) | yes | yes | — | n/a | yes | 259e284 | [60] |
| RW-P52.06 (duplicates, corrections, units, same-date, sparse data) | yes | yes | — | n/a | yes | 259e284 | [60] |
| RW-P52.01 (milestones: records, consistency) | yes | yes | — | n/a | yes | 5d80148 | [61] |
| RW-P52.03 (weekly summary; optional spoken recognition) | yes | yes | — | n/a | yes | 5d80148 | [61] |
| RW-P52.04 (recovery-friendly consistency metric, no punitive streaks) | yes | yes | — | n/a | yes | 5d80148 | [61] |
| RW-P52.05 (opt-in sharing of one record without private data) | yes | yes | — | n/a | yes | 5d80148 | [61] |
| RW-P54.04 (machine setup notes, custom exercises, equipment-specific increments) | yes | yes | — | n/a | yes | d3734b4 | [62] |
| RW-P54.05 (templates/routines, favourites, reusable sections; history preserved) | yes | yes | — | n/a | yes | 551a276 | [63] |
| RW-31.03 (usage limits disclosed; essential workout retained during outages) | yes | yes | — | n/a | yes | 93429a2 | [64] |
| RW-34.02 (lifecycle, cleanup, provider closure, interruptions, offline recovery) | yes | yes | — | n/a | yes | 1ad32e1 | [65] |
| RW-35.03 (measured vs manual heart rate) | yes | yes | — | n/a | yes | 1ad32e1 | [65] |
| RW-20.01 (camera movement inventory) | yes | yes | — | n/a | yes | 1ad32e1 | [65] |
| RW-20.04 (camera privacy and limitations disclosed) | yes | yes | — | n/a | yes | 1ad32e1 | [65] |
| RW-19.04 (visual similarity / perceptual matching validated) | yes | yes | — | n/a | yes | c2f7a01 | [66] |
| RW-19.05 (complementary crops merged safely) | yes | yes | — | n/a | yes | c2f7a01 | [66] |
| RW-19.06 (legitimate repeat sessions kept; clear import summary) | yes | yes | — | n/a | yes | c2f7a01 | [66] |
| RW-10.01 (Smart, on-demand, high-energy, quiet, mic-muted modes as coherent settings) | yes | yes | — | n/a | yes | 6f58949 | [67] |
| RW-10.02 (preferences persist) | yes | yes | — | n/a | yes | 6f58949 | [67] |
| RW-23.01 (primary actions and Coach status consolidated) | yes | yes | — | n/a | yes | e2bf46f | [68] |
| RW-23.02 (program shortcuts simplified) | yes | yes | — | n/a | yes | e2bf46f | [68] |
| RW-23.03 (useful quick action without clutter) | yes | yes | — | n/a | yes | e2bf46f | [68] |
| RW-P50.05 (low-friction coaching feedback; adapts only in scope) | yes | yes | — | n/a | yes | bc08bc2 | [69] |
| RW-P48.05 (completed vs deferred explained; no stacked missed volume) | yes | yes | — | n/a | yes | 37089e4 | [70] |
| RW-PG.01 (one-tap start, optional readiness check-in, conservative proposal) | yes | yes | — | n/a | yes | f5f1548 | [71] |
| RW-PG.02 (occupied equipment and time change mid-session) | yes | yes | — | n/a | yes | f5f1548 | [71] |
| RW-PG.03 (accurate finish, clear missing values, recap, progress, future recommendation) | yes | yes | — | n/a | yes | f5f1548 | [71] |
| RW-05.04 (complete workout tested) | yes | yes | — | n/a | yes | f5f1548 | [71] |
| RW-28.03 (per-role registry, fallback, rollback; defaults unchanged) | yes | yes | — | n/a | yes | 1282bef | [72] |
| RW-12.01 (routing policy by task) | yes | yes | — | n/a | yes | 1282bef | [72] |
| RW-12.02 (advanced model escalation via configuration) | yes | yes | — | n/a | yes | 1282bef | [72] |
| RW-12.03 (minimal context per task) | yes | yes | — | n/a | yes | 1282bef | [72] |
| RW-14.04 (multi-worker cache and privacy tested; experiments disabled) | yes | yes | — | n/a | yes | 2e75a7b | [73] |
| RW-14.01 (reusable cues, context, anti-repetition, device cache, private dynamic audio) | yes | yes | — | n/a | yes | 2e75a7b | [73] |
| RW-06.01 | yes | yes | — | n/a | yes | 3fff2ce | [74] |
| RW-06.03 | yes | yes | — | n/a | yes | 3fff2ce | [74] |
| RW-08.03 | yes | yes | — | n/a | yes | 3fff2ce | [74] |
| RW-09.01 | yes | yes | — | n/a | yes | 3fff2ce | [74] |
| RW-09.02 (coach replies + typed turns; athlete voice needs paid transcription) | yes | yes | — | n/a | yes | 3fff2ce | [74] |
| RW-09.03 | yes | yes | — | n/a | yes | 3fff2ce | [74] |
| RW-06.02 | yes | yes | — | n/a | yes | 34c0ceb | [75] |
| RW-08.03 (panel filler is silent) | yes | yes | — | n/a | yes | 34c0ceb | [75] |
| RW-05.02 | yes | yes | — | n/a | yes | 2df9328 | [76] |
| RW-05.03 | yes | yes | — | n/a | yes | 2df9328 | [76] |
| RW-25.03 | yes | yes | — | n/a | yes | 96617c7 | [77] |
| RW-P47.05 | yes | yes | — | n/a | yes | 5a21e39 | [78] |
| RW-17.01 (plateaus: BR2-08) | yes | yes | — | n/a | yes | 102ea7c | [79] |
| RW-41.03 | yes | yes | — | n/a | yes | 30bdf5a | [80] |
| RW-30.02 | yes | yes | — | n/a | yes | 30bdf5a | [80] |
| RW-P48.04 (short, travel and different-gym versions) | yes | yes | — | n/a | yes | 1ade2b6 | [81] |
| RW-VOICE.01 (fixture; real listening is a device check) | yes | yes | — | n/a | yes | 1ade2b6 | [81] |
| RW-VOICE.02 (fixture; real listening is a device check) | yes | yes | — | n/a | yes | 1ade2b6 | [81] |
| RW-41.02 (stale fixtures repaired: directive_accept, schedule_accept) | yes | yes | — | n/a | yes | ed5d298 | [82] |
| RW-42.03 (cross-tab review after a correction) | yes | yes | — | n/a | yes | ed5d298 | [82] |
| RW-08.01 (code part: self-echo and duplicate guard; real-audio measurement is a device check) | yes | yes | — | n/a | yes | 8a36c12 | [83] |
| RW-P53.05 (part: feature kill switches; beta channel and crash trends need accounts) | yes | yes | — | n/a | yes | 8a36c12 | [83] |
| RW-41.01 (full rerun after audit) | yes | yes | — | n/a | yes | fd9c624 | [84] |
| RW-37.02 (hostile-text crawl across all screens and buttons) | yes | yes | — | n/a | yes | fd9c624 | [84] |
| RW-38.01 (installed offline relaunch) | yes | yes | — | n/a | yes | fd9c624 | [84] |
| RW-28.03 (owner model comparison before the shutdowns) | yes | yes | — | n/a | yes | d510bea | [85] |
| RW-VOICE.26 (replacement listening check ready; Node 24 for realtime speech) | yes | yes | — | n/a | yes | d510bea | [85] |
| RW-26.01 (text size option; Dynamic Type follow pending approval) | yes | yes | — | n/a | yes | 5dfaaa2 | [86] |
| RW-37.02 (strict CSP) | yes | yes | — | n/a | yes | 5dfaaa2 | [86] |
| RW-26.01 (text size option; Follow iPhone text size awaits device check and approval) | yes | yes | — | n/a | yes | 2b3fa7c | [87] |
| BR3-28.01 (no-warm-up plans; physical iPhone check still required) | yes | yes | — | n/a | yes | 6a7a045 | [88] |
| BR3-01 (traceability: per-row landing commit, candidate SHA, Node/browser/camera/migration/production smoke, fixture vs device vs live vs released separated) | yes | yes | — | n/a | yes | after a9dd4ed | [93] |
| BR3-20.01 (instrumented: errors, failed/unverified saves, integrity, Coach change failures, voice cut-offs, AI stalls/provider; deliberate endings excluded) | yes | yes | — | n/a | yes | after f5716e3 | [94] |
| BR3-20.02 (session/op/build+commit/platform/screen/network/route/duration/outcome; likely cause with confidence and alternatives, never confirmed) | yes | yes | — | n/a | yes | after f5716e3 | [94] |
| BR3-20.03 (bounded local journal, fingerprint grouping, status workflow with fix and regression, reopen on recurrence, 90-day retention, delete) | yes | yes | — | n/a | yes | after f5716e3 | [94] |
| BR3-20.04 (part: owner view, filter/search, redacted Markdown/JSON export; opt-in upload pending owner collection approval) | yes | yes | — | n/a | yes | after f5716e3 | [94] |
| BR3-20.05 (part: five cut-off causes, unknown, deliberate, storage, corruption, bursts, redaction, grouping, reopen; cross-account and device checks open) | yes | yes | — | n/a | yes | after f5716e3 | [94] |
| BR3-02 (residual: concurrent manual/guided/voice/second-window writes, duplicate logging, chat merge, stale re-check) | yes | yes | — | n/a | yes | after c42110e | [95] |
| RW-41.01/02 (legacy suites) | yes | yes | n/a | n/a | yes | — | accept 28, stage2 13, premium 3 passing (rerun in BR3-01 sweep) |
| BR3-18 (journey and ergonomics audit: 7 journeys × iPhone sizes, themes, large text, reduced motion; plan-editor sticky bar fixed) | yes | yes | — | n/a | yes | 578fe2d | [89] owner visual sign-off separate |
| BR3-26 / RW-12 (Live voice hangs up on every exit path; 12-min cap; no paid greeting) | yes | yes | — | — | yes | ded0032 | [90] spend caps are Codex PR #60 |
| BR3-02 (Coach actions: text, guided and live voice share one validated proposal → confirm → save → verify → undo path) | yes | yes | — | — | yes | 37c59d4 | [91] live model tool use unverified |
| BR3-C01–C27 (Coach modification directive acceptance list) | yes | yes | — | — | yes | 37c59d4 | [91][92] device and live-model gates open |
| BR3-C03N (nutrition targets by conversation) | yes | yes | — | n/a | yes | ba387c0 | [92] |
| BR3-C11G (switch saved gym mid-workout; limits follow the gym) | yes | yes | — | n/a | yes | ba387c0 | [92] |

## Next actionable (no owner action needed)

Genuine gaps from the Checklist 3 audit, in order:
1. BR3-20: automated self-diagnostics, a local incident journal grouped by fingerprint, and a privacy-safe export.
2. BR3-02 residual: audit concurrent manual and guided writes and duplicate logging across tabs and voice.
3. BR3-10: offline queue, interrupted active workout and corrupted-backup recovery (no account sync until BR3-05/21).
4. BR3-12: cardio rounds, cumulative baseline/reset and export/import round trips (verify; fill only evidenced gaps).
5. BR3-16: reminder cancellation after a started or completed workout, time zones, quiet hours and duplicate suppression.
6. BR3-13: deterministic plateau and deload checks against long histories. Long-history regression tests are merged (`test/progression-long-history.test.cjs`, PR #556); the follow-up so lifts trained more than once a week get a stall review is in review (branch `bob/progression-multi-weekly-stall`, PR #558); keep listed until merged.
7. Test hygiene: workout_reminders_accept occasionally exceeded its 240 s limit in earlier runs (also on the previous code). It passed in the BR3-01 sweep; watch it in CI.

## Blocked on the owner

- Listening review on iPhone with AirPods for all ten personalities (RW-VOICE.29/30, RW-PG.04).
- Approval and a durable private volume before setting `RW_FEEDBACK_FILE` or `RW_USAGE_LEDGER_FILE` in staging, and separately in production.
- A support contact address for Help & status (RW-P53.04).
- Accounts, entitlements, budgets and billing decisions (RW-PG.05, RW-P53.03, RW-P56.03).
- "Hey Coach" wake-word approach: Apple Vocal Shortcuts vs. an on-device detector and its licensing (RW-VOICE.24).
- Model check summary before the OpenAI shutdowns (Jan 6 voice, Jan 14 text).
- Text size: try "Follow iPhone text size" and approve or keep Standard.
- iPhone checks: optional warm-up offer (BR3-28.01); Coach changes by voice in guided training and Talk to Coach (BR3-02, Coach directive).
- Native iOS build release and signing (BR3-07, BR3-O03).
- Make "Natural Language Architecture Compliance" a required status check on `main` (branch protection or ruleset). Agents get HTTP 403 on these settings ([NATURAL_LANGUAGE_ARCHITECTURE.md](NATURAL_LANGUAGE_ARCHITECTURE.md)).
