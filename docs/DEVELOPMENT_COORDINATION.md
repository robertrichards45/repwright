# BeyondRep development coordination

Use this log to reserve overlapping changes and hand off verified work. Keep it free of credentials, customer information, private checklist contents, billing details, and raw logs.

## Responsibilities

- **Dot** leads feature development, integration, checklist evidence, and release readiness.
- **Codex** leads QA, troubleshooting, regression testing, and bug repairs.
- **Claude** assists with complex implementation and architecture when assigned. An open branch is not proof that someone is actively editing it.
- **Bob (Abacus)** has contributed separate cardio-equipment and TestFlight review changes; check current assignments before extending either lane.

Before editing, fetch current `main`, check open PRs and this log, and record your scope and files. If scopes overlap, use one implementation owner or agree boundaries before editing. Do not reset or overwrite someone else's work. Link tests and handoffs to the exact candidate. Distinguish mocked/browser verification, deployed verification, and physical-device verification. Do not run paid AI tests without approval.

## Current work · 2026-12-11 UTC

| Lead / lane | Scope and files | Handoff / status |
| --- | --- | --- |
| Dot · active workout Coach | [#538](https://github.com/robertrichards45/repwright/pull/538): rest-end cues, save confirmation, Trainer controls, calculator, music resume. Shared runtime: `public/guided-session.js`, `public/guided-coach.js`, `public/app.js`, `public/coach-actions.js`, `public/premium.js`; corresponding test fixtures. | Merged after exact browser and offline verification. Real iPhone audio and background behavior still need device evidence. |
| Dot · next workout-audio batch | Releases the owned effort-listening turn before follow-up, adds a finish cue, and keeps default music-source selection in Settings. Reserves the same Guided/Train/music paths until handoff. | [#548](https://github.com/robertrichards45/repwright/pull/548) merged after exact offline and browser verification. Physical-device acceptance remains open; mocked/browsers only; installed iPhone, headphones, locked screen and external music behavior need device evidence. |
| Dot · hands-free set confirmation | [#563](https://github.com/robertrichards45/repwright/pull/563): `public/guided-session.js` and `test/workout_music_accept.py`. Scoped to the audio route used by an installed wake-triggered set review and its matching spoken confirmation. | Merged after exact browser and offline verification. No native changes; iPhone, headphones and external music still need device evidence. |
| Dot · workout progression and recovery | [#571](https://github.com/robertrichards45/repwright/pull/571), [#572](https://github.com/robertrichards45/repwright/pull/572), [#573](https://github.com/robertrichards45/repwright/pull/573): `public/guided-session.js` and `test/workout_music_accept.py`. | Exact browser CI and Railway deployment verified. Dot owns the follow-on missed set-feedback cue, not native wake recognition. Physical iPhone and external music remain unverified. |
| Merged · Bob (Abacus) | [#552](https://github.com/robertrichards45/repwright/pull/552): equipment-aware cardio alternates in `public/app.js`; [#553](https://github.com/robertrichards45/repwright/pull/553): static TestFlight documentation. | Handoffs are merged. No active assignment, native distribution or signed build is implied. |
| Merged · future strength targets | [#513](https://github.com/robertrichards45/repwright/pull/513): grouped future set-count reviews. | Grouped edits, substitutions, and scoped plan work #525, #517, #516 and #515 are on main. Check current open changes before editing shared plan paths. |
| Claude · universal client editing | Individual planned sets: one shared per-set plan format used by the manual day editor, typed Coach and workout start. Files: `public/coach-actions.js` (set-target engine and parser), `public/app.js` (day editor individual sets, `makeExercise`, Coach set routing), `test/coach-actions.test.cjs`, `test/plan_set_targets_accept.py`. Does not touch `public/guided-session.js`; Guided reads the pre-filled set rows unchanged. | [#600](https://github.com/robertrichards45/repwright/pull/600) merged after browser CI and deployed to Railway. Per-side, assisted and timed lifts keep uniform sets by design. [#601](https://github.com/robertrichards45/repwright/pull/601) (Edit today on the Today card) and [#602](https://github.com/robertrichards45/repwright/pull/602) ("undo that" typed or said to Coach reverses Coach's latest saved change) are merged and deployed. [#606](https://github.com/robertrichards45/repwright/pull/606) (typed or said "add face pulls to Thursday" / "remove lunges from my plan" in Coach, on the device, with review card and undo) and [#608](https://github.com/robertrichards45/repwright/pull/608) ("move curls to Friday") are merged; the next PR adds exercise order ("do face pulls first", "put curls after rows"). They use `parseExerciseListChange`/`planExerciseListChange`, `parseExerciseMove`/`planExerciseMove` and `parseExerciseOrder`/`planExerciseOrder` in `public/coach-actions.js` and only run outside an active workout for today's plan. Handoff to Dot: `public/guided-coach.js` maps "undo that" to `undo_last_set` inside Guided; #602 only handles Coach chat and checks before pending reviews, so Guided's set undo is unchanged. Dot keeps hands-free Guided, timers, voice and music; Guided needs no change because it reads the pre-filled set rows. Not physically verified on a device. |
| iOS distribution · separate lane | [#539](https://github.com/robertrichards45/repwright/pull/539): internal distribution proposal. | Merged as a gated workflow. This log does not activate distribution or trigger a native release. |

## Recent verified handoff

- [#537](https://github.com/robertrichards45/repwright/pull/537): automatic next-exercise cue after warm-up and installed bridge token compatibility. Live on the web deployment at `22916d8`. Physical-device audio and lock-screen behavior are not verified.

Log routine user-reported problems for QA. Critical or directly in-scope regressions can be repaired in the current batch. A checklist item is not complete merely because code merged; note the proof and any remaining release or device gate.

## QA handoff · 2026-12-11

See the [QA release register](QA_RELEASE_REGISTER.md#latest-handoff--2026-12-11) for completed repairs, Windows delivery evidence, unresolved risks, and the prioritized next assignments. The next QA pass starts with end-to-end hands-free Coach acceptance and checks current ownership before editing Guided, voice or music. The public record should keep native-device findings separate from mocked and browser results.

## Guided cardio and feedback handoff · 2026-12-12

- Dot owns the current Guided cardio batch in [#599](https://github.com/robertrichards45/repwright/pull/599): next-exercise voice swaps while a cardio timer runs, starting-reading draft preservation during Train refresh, and a local spoken acknowledgment after a recovered exercise rating is saved. Files: `public/app.js`, `public/guided-session.js`, and their cardio, Coach-change and feedback browser fixtures.
- The acceptance scope is exact workout, timer, and save ownership in offline and browser fixtures. Preserve the peer-owned Today editing, planned sets and spoken undo paths. Physical iPhone, headphones, external music, and locked-screen behavior still require device evidence.
