# Repwright requirement status (public IDs only)

The authoritative requirement text is the owner's private Master Checklist V2.1 (Rev 4). This public file records only stable IDs and status so the repository stays free of private content. Details and evidence are in `DEVELOPMENT_EVIDENCE.md` (item numbers in brackets).

Columns: **Impl** = code on `codex/repwright-directive-v2-1`; **Fixture** = automated Node/Chromium tests with synthetic data; **Device** = verified on a physical iPhone/headphones; **Live** = verified against a live provider; **Released** = on `main`/production. "—" means not done. Items [17]–[24] were released to production on Dec 6, 2026 (merge df4402f, Railway deployment 8b49b7f7). [25] released as 13ccb53. From [26] on, work is pushed directly to `main` once all tests pass (owner instruction, Dec 6, 2026).

| ID | Impl | Fixture | Device | Live | Released | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| RW-VOICE.03–08 (six new personalities) | yes | yes | — | — | — | [17] listening review required |
| RW-VOICE.09 (single personality registry) | yes | yes | n/a | n/a | — | [17] |
| RW-VOICE.10 (independent voice/personality/intensity/frequency) | yes | yes | — | — | — | [17][18] |
| RW-VOICE.11 (style distinction) | partial | partial | — | — | — | [18] audio comparison open |
| RW-VOICE.12 (adult language opt-in) | yes | yes | — | — | — | [19] |
| RW-VOICE.13 (calm safety talk in every style) | partial | yes | — | — | — | [17][19] model behaviour unverified |
| RW-VOICE.14 (anti-repetition) | partial | yes | — | — | — | [19] |
| RW-13.02 (separate voice/style/intensity/frequency controls) | yes | yes | — | — | — | [18] |
| RW-P47.01/.02/.04/.06 (readiness check-in) | yes | yes | — | n/a | — | [20] |
| RW-P48.01/.03 (spoken time budget) | yes | yes | — | n/a | — | [20] reuses existing proposeShort |
| RW-P49.01/.03/.06 (equipment busy, defer) | yes | yes | — | n/a | — | [20][legacy] |
| RW-P50.01/.02/.03/.06 (Coach memory page) | yes | yes | — | — | — | [21] accounts needed for separation |
| RW-P53.01/.02/.04/.06 (problem reports, status) | yes | yes | — | n/a | — | [22] collection off until owner enables |
| RW-P56.02 (backup status) | yes | yes | — | n/a | — | [23] |
| RW-P58.01 (move/rest/pause) | yes | yes | — | n/a | — | [24] |
| RW-VOICE.15/16 (one voice identity, disclosed fallback) | yes | yes | — | — | yes | [25] |
| RW-VOICE.21/22 (customization panel, exact previews) | yes | yes | — | — | yes | [25] |
| RW-P54.01 (set types: per side, AMRAP, timed, assisted) | yes | yes | — | n/a | yes | [30] |
| RW-P51.01/.06 (progression regression set) | yes | yes | n/a | n/a | yes | [28][35] |
| RW-P57.01/.05 (nutrition audit) | yes | yes | — | n/a | yes | [34] |
| RW-P55.01/.04 (exercise library audit) | yes | yes | n/a | n/a | yes | [33] |
| RW-P56.01/.06 (migration, backup round trip) | yes | yes | — | n/a | yes | [32] |
| RW-P58.06 (time zone / DST) | yes | yes | — | n/a | yes | [31] |
| RW-P54.03 (dumbbell per-hand vs total, voice corrections) | yes | yes | — | n/a | yes | [26][27][37] |
| RW-VOICE.17 (preloaded recurring audio) | yes | yes | — | — | yes | [38] device listening check pending |
| RW-VOICE.23 (voice setting persistence) | yes | yes | — | n/a | yes | [36] |
| BeyondRep Forged Performance design | yes | yes | — | yes | yes | [29] |
| RW-23.04 (owner plan out of customer onboarding) | yes | yes | — | n/a | yes | [39] |
| RW-40.01/.02 (generic onboarding, tour, skip/start paths) | yes | yes | — | n/a | yes | [39] |
| RW-P48.02 (remaining-duration calculation) | yes | yes | — | n/a | yes | [40] |
| RW-P48.06 (time-budget examples) | yes | yes | — | n/a | yes | [40] |
| RW-P49.02 (ranked, explained substitutions) | yes | yes | — | n/a | yes | [41] |
| RW-P54.06 (set types round-trip: share, reload, backup/restore) | yes | yes | — | n/a | yes | [42] |
| RW-P50.04 (one coach identity across guided, live, cached, fallback, post-workout) | yes | yes | — | n/a | yes | [43] |
| RW-P55.06 (instructions, accessibility, rights, offline, camera denial/model failure) | yes | yes | — | n/a | yes | [44] |
| RW-38.01 (offline workout, reload, weak network, 429/timeout/outage) | yes | yes | — | n/a | yes | [45] |
| RW-38.02 (local timers/voice/camera preserved) | yes | yes | — | n/a | yes | [45] |
| RW-38.03 (clear cloud availability and retry; no fabricated answers) | yes | yes | — | n/a | yes | [45] |
| RW-16.01 (every action: authorization, confirmation, idempotency, replay, errors) | yes | yes | — | n/a | yes | [46] |
| RW-16.04 (pain and load-increase rules) | yes | yes | — | n/a | yes | [46] |
| RW-16.05 (claims only after success) | yes | yes | — | n/a | yes | [46] |
| RW-15.01 (compact structured memory, relevant retrieval) | yes | yes | — | n/a | yes | [47] |
| RW-15.02 (current state, units, corrections) | yes | yes | — | n/a | yes | [47] |
| RW-15.03 (no invented records, prompt injection; cross-device waits on sync) | yes | yes | — | n/a | yes | [47] |
| RW-15.04 (no unrelated data sent) | yes | yes | — | n/a | yes | [47] |
| RW-37.02 (cross-user and prompt-injection tests) | yes | yes | — | n/a | yes | [47] |
| RW-26.01 (VoiceOver labels, contrast, focus, touch targets, reduced motion, keyboard, text zoom) | yes | yes | — | n/a | yes | [48] |
| RW-26.02 (More organised) | yes | yes | — | n/a | yes | [48] |
| RW-26.03 (all features discoverable) | yes | yes | — | n/a | yes | [48] |
| RW-26.04 (both themes) | yes | yes | — | n/a | yes | [48] |
| RW-22.01 (taps measured for common workflows) | yes | yes | — | n/a | yes | [49] |
| RW-22.02 (bottom navigation and legacy routes preserved) | yes | yes | — | n/a | yes | [49] |
| RW-22.03 (duplicate program shortcut removed; More grouped) | yes | yes | — | n/a | yes | [49] |
| RW-22.04 (one-tap workout/Coach; one or two taps for history/import/nutrition/tools) | yes | yes | — | n/a | yes | [49] |
| RW-16.03 (legacy manual write paths audited; cross-window consistency) | yes | yes | — | n/a | yes | [50] |
| RW-42.03 (no data loss, duplicates or unauthorized mutations in tested cases) | yes | yes | — | n/a | yes | [50] |
| RW-18.02 (total distance not a sum of cumulative readings) | yes | yes | — | n/a | yes | [51] |
| RW-18.03 (spoken countdowns; native sharing is a device check) | yes | yes | — | n/a | yes | [51] |
| RW-17.02 (evidence quality, large histories; accept/reject/undo in directive suite) | yes | yes | — | n/a | yes | [52] |
| RW-17.03 (no one-set or camera-only automatic increases) | yes | yes | — | n/a | yes | [52] |
| RW-VOICE.28 (regression tests for all personalities and voices) | yes | yes | — | n/a | yes | [53] |
| RW-VOICE.31 (failure and recovery) | yes | yes | — | n/a | yes | [53] |
| RW-VOICE.37 (maintained voice/personality matrix) | yes | yes | — | n/a | yes | [53] |
| RW-13.03 (variation, cadence, safety and pain response) | yes | yes | — | n/a | yes | [53] |
| RW-03.02 (independent backup protects device data, including an open workout) | yes | yes | — | n/a | yes | [54] |
| RW-03.04 (migration, active workout and backup restore tests) | yes | yes | — | n/a | yes | [54] |
| RW-02.01 (customer-facing labels and AI disclosure audited) | yes | yes | — | n/a | yes | [55] |
| RW-10.03 (mic mute cannot be bypassed) | yes | yes | — | n/a | yes | [56] |
| RW-10.04 (timers keep working; one shared state) | yes | yes | — | n/a | yes | [56] |
| RW-11.04 (truthful listening state) | yes | yes | — | n/a | yes | [57] |
| RW-25.02 (truthful mic and local/cloud status) | yes | yes | — | n/a | yes | [57] |
| RW-21.01 (current vs candidate screenshots for all views) | yes | yes | — | n/a | yes | [58] |
| RW-21.04 (visual regression run; ergonomic changes evidenced) | yes | yes | — | n/a | yes | [58] |
| RW-23.04 (owner-specific defaults removed from generic flows; owner plan kept) | yes | yes | — | n/a | yes | [59] |
| RW-40.01 (generic onboarding, demo tour with no writes, AI disclosure, permission and headphone tips) | yes | yes | — | n/a | yes | [59] |
| RW-40.02 (skip and start paths verified) | yes | yes | — | n/a | yes | [59] |
| RW-P52.02 (PR types; comparable variants, equipment basis, units) | yes | yes | — | n/a | yes | [60] |
| RW-P52.06 (duplicates, corrections, units, same-date, sparse data) | yes | yes | — | n/a | yes | [60] |
| RW-P52.01 (milestones: records, consistency) | yes | yes | — | n/a | yes | [61] |
| RW-P52.03 (weekly summary; optional spoken recognition) | yes | yes | — | n/a | yes | [61] |
| RW-P52.04 (recovery-friendly consistency metric, no punitive streaks) | yes | yes | — | n/a | yes | [61] |
| RW-P52.05 (opt-in sharing of one record without private data) | yes | yes | — | n/a | yes | [61] |
| RW-P54.04 (machine setup notes, custom exercises, equipment-specific increments) | yes | yes | — | n/a | yes | [62] |
| RW-P54.05 (templates/routines, favourites, reusable sections; history preserved) | yes | yes | — | n/a | yes | [63] |
| RW-31.03 (usage limits disclosed; essential workout retained during outages) | yes | yes | — | n/a | yes | [64] |
| RW-34.02 (lifecycle, cleanup, provider closure, interruptions, offline recovery) | yes | yes | — | n/a | yes | [65] |
| RW-35.03 (measured vs manual heart rate) | yes | yes | — | n/a | yes | [65] |
| RW-20.01 (camera movement inventory) | yes | yes | — | n/a | yes | [65] |
| RW-20.04 (camera privacy and limitations disclosed) | yes | yes | — | n/a | yes | [65] |
| RW-19.04 (visual similarity / perceptual matching validated) | yes | yes | — | n/a | yes | [66] |
| RW-19.05 (complementary crops merged safely) | yes | yes | — | n/a | yes | [66] |
| RW-19.06 (legitimate repeat sessions kept; clear import summary) | yes | yes | — | n/a | yes | [66] |
| RW-10.01 (Smart, on-demand, high-energy, quiet, mic-muted modes as coherent settings) | yes | yes | — | n/a | yes | [67] |
| RW-10.02 (preferences persist) | yes | yes | — | n/a | yes | [67] |
| RW-23.01 (primary actions and Coach status consolidated) | yes | yes | — | n/a | yes | [68] |
| RW-23.02 (program shortcuts simplified) | yes | yes | — | n/a | yes | [68] |
| RW-23.03 (useful quick action without clutter) | yes | yes | — | n/a | yes | [68] |
| RW-P50.05 (low-friction coaching feedback; adapts only in scope) | yes | yes | — | n/a | yes | [69] |
| RW-P48.05 (completed vs deferred explained; no stacked missed volume) | yes | yes | — | n/a | yes | [70] |
| RW-PG.01 (one-tap start, optional readiness check-in, conservative proposal) | yes | yes | — | n/a | yes | [71] |
| RW-PG.02 (occupied equipment and time change mid-session) | yes | yes | — | n/a | yes | [71] |
| RW-PG.03 (accurate finish, clear missing values, recap, progress, future recommendation) | yes | yes | — | n/a | yes | [71] |
| RW-05.04 (complete workout tested) | yes | yes | — | n/a | yes | [71] |
| RW-28.03 (per-role registry, fallback, rollback; defaults unchanged) | yes | yes | — | n/a | yes | [72] |
| RW-12.01 (routing policy by task) | yes | yes | — | n/a | yes | [72] |
| RW-12.02 (advanced model escalation via configuration) | yes | yes | — | n/a | yes | [72] |
| RW-12.03 (minimal context per task) | yes | yes | — | n/a | yes | [72] |
| RW-14.04 (multi-worker cache and privacy tested; experiments disabled) | yes | yes | — | n/a | yes | [73] |
| RW-14.01 (reusable cues, context, anti-repetition, device cache, private dynamic audio) | yes | yes | — | n/a | yes | [73] |
| RW-06.01 | yes | yes | — | n/a | yes | [74] |
| RW-06.03 | yes | yes | — | n/a | yes | [74] |
| RW-08.03 | yes | yes | — | n/a | yes | [74] |
| RW-09.01 | yes | yes | — | n/a | yes | [74] |
| RW-09.02 (coach replies + typed turns; athlete voice needs paid transcription) | yes | yes | — | n/a | yes | [74] |
| RW-09.03 | yes | yes | — | n/a | yes | [74] |
| RW-06.02 | yes | yes | — | n/a | yes | [75] |
| RW-08.03 (panel filler is silent) | yes | yes | — | n/a | yes | [75] |
| RW-05.02 | yes | yes | — | n/a | yes | [76] |
| RW-05.03 | yes | yes | — | n/a | yes | [76] |
| RW-25.03 | yes | yes | — | n/a | yes | [77] |
| RW-P47.05 | yes | yes | — | n/a | yes | [78] |
| RW-17.01 (plateaus: BR2-08) | yes | yes | — | n/a | yes | [79] |
| RW-41.03 | yes | yes | — | n/a | yes | [80] |
| RW-30.02 | yes | yes | — | n/a | yes | [80] |
| RW-P48.04 (short, travel and different-gym versions) | yes | yes | — | n/a | yes | [81] |
| RW-VOICE.01 (fixture; real listening is a device check) | yes | yes | — | n/a | yes | [81] |
| RW-VOICE.02 (fixture; real listening is a device check) | yes | yes | — | n/a | yes | [81] |
| RW-41.02 (stale fixtures repaired: directive_accept, schedule_accept) | yes | yes | — | n/a | yes | [82] |
| RW-42.03 (cross-tab review after a correction) | yes | yes | — | n/a | yes | [82] |
| RW-08.01 (code part: self-echo and duplicate guard; real-audio measurement is a device check) | yes | yes | — | n/a | yes | [83] |
| RW-P53.05 (part: feature kill switches; beta channel and crash trends need accounts) | yes | yes | — | n/a | yes | [83] |
| RW-41.01 (full rerun after audit) | yes | yes | — | n/a | yes | [84] |
| RW-37.02 (hostile-text crawl across all screens and buttons) | yes | yes | — | n/a | yes | [84] |
| RW-38.01 (installed offline relaunch) | yes | yes | — | n/a | yes | [84] |
| RW-28.03 (owner model comparison before the shutdowns) | yes | yes | — | n/a | yes | [85] |
| RW-VOICE.26 (replacement listening check ready; Node 24 for realtime speech) | yes | yes | — | n/a | yes | [85] |
| RW-26.01 (text size option; Dynamic Type follow pending approval) | yes | yes | — | n/a | yes | [86] |
| RW-37.02 (strict CSP) | yes | yes | — | n/a | yes | [86] |
| RW-26.01 (text size option; Follow iPhone text size awaits device check and approval) | yes | yes | — | n/a | yes | [87] |
| BR3-28.01 (no-warm-up plans; physical iPhone check still required) | yes | yes | — | n/a | yes | [88] |
| J1 new user to first logged set: 4 taps | yes | yes | — | n/a | yes | [89] |
| J2 start planned workout, log set, leave and resume: 6 taps; rest timer and unsaved draft kept | yes | yes | — | n/a | yes | [89] |
| J3 Coach chat from Today and back: 3 taps; same workout shown | yes | yes | — | n/a | yes | [89] |
| J4 settings mid-workout and back: 4 taps; draft kept | yes | yes | — | n/a | yes | [89] |
| J5 manual food from Today: 3 taps; saved; scan control present | yes | yes | — | n/a | yes | [89] |
| J6 correct past set: 5 taps (includes deliberate 'Correct logged weight or reps' disclosure) | yes | yes | — | n/a | yes | [89] |
| J7 edit future day: 2 taps | yes | yes | — | n/a | yes | [89] |
| Top-third taps only for header/More/History navigation (observation, not changed) | yes | yes | — | n/a | yes | [89] |
| Hang-up triggers: End, idle 60s, background, hashchange, pagehide, sheet removed, connect timeout 30s, provider error/close, network drop >8s, 12-min cap | yes | yes | — | n/a | yes | [90] |
| No billable greeting on connect | yes | yes | — | n/a | yes | [90] |
| Worst case per call: 12 minutes (noise can reset idle) | yes | yes | — | n/a | yes | [90] |
| Spend caps: Codex PR #60 (not overlapped) | yes | yes | — | n/a | yes | [90] |
| Understands: can you / can u make changes to my exercise plan, edit my workout, I don't like this exercise, make my workouts shorter, too easy, review my notes, training for PFT | yes | yes | — | n/a | yes | [91] |
| Past: weight/reps (volume + PRs recalculated, plan untouched), cardio distance/heart rate, exercise/set feedback; invalid values rejected | yes | yes | — | n/a | yes | [91] |
| Today: swap busy equipment (completed sets stay), remaining sets, 20 minutes left (voice yes applies), guided next set = new exercise | yes | yes | — | n/a | yes | [91] |
| Future: tomorrow only, one week, rest of phase, all future; old load not copied; 5→4 days keeps every main lift | yes | yes | — | n/a | yes | [91] |
| 250 lb leg press: equipment limit not strength; single-leg option ≤250 recommended for strength; saved for Home only | yes | yes | — | n/a | yes | [91] |
| Feedback: one easy comment waits; two easy sessions + all reps → +10 lb proposal; pain words → safety, no load | yes | yes | — | n/a | yes | [91] |
| Failed or refused saves: 'Nothing was saved'; stale data detected; double tap safe; undo; reload can't apply old proposals | yes | yes | — | n/a | yes | [91] |
| Local changes make no AI request; plain questions don't carry the change instructions | yes | yes | — | n/a | yes | [91] |
| Big Gym: Home limit removed for today | yes | yes | — | n/a | yes | [92] |
| Home again: 250 lb limit back on the single-leg leg press | yes | yes | — | n/a | yes | [92] |
| Program and other gyms unchanged | yes | yes | — | n/a | yes | [92] |
| Calories 2200 + protein 190 saved and undone | yes | yes | — | n/a | yes | [92] |
| 900 kcal refused | yes | yes | — | n/a | yes | [92] |
| RW-41.01/02 (legacy suites) | yes | yes | n/a | n/a | — | accept 28, stage2 13, premium 3 passing |

## Next actionable (no owner action needed)

None — remaining items need the owner (below) or a physical iPhone.

## Blocked on the owner

- Listening review on iPhone with AirPods for all ten personalities (RW-VOICE.29/30, RW-PG.04).
- Approval and a durable private volume before setting `RW_FEEDBACK_FILE` or `RW_USAGE_LEDGER_FILE` in staging, and separately in production.
- A support contact address for Help & status (RW-P53.04).
- Accounts, entitlements, budgets and billing decisions (RW-PG.05, RW-P53.03, RW-P56.03).
- "Hey Coach" wake-word approach: Apple Vocal Shortcuts vs. an on-device detector and its licensing (RW-VOICE.24).
- Merge of draft PR #3 and production release after the gates above.
