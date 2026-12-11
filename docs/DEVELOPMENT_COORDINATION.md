# BeyondRep development coordination

Use this log to reserve overlapping changes and hand off verified work. Keep it free of credentials, customer information, private checklist contents, billing details, and raw logs.

## Responsibilities

- **Dot** leads feature development, integration, checklist evidence, and release readiness.
- **Codex** leads QA, troubleshooting, regression testing, and bug repairs.
- **Claude** assists with complex implementation and architecture when assigned. An open branch is not proof that someone is actively editing it.

Before editing, fetch current `main`, check open PRs and this log, and record your scope and files. If scopes overlap, use one implementation owner or agree boundaries before editing. Do not reset or overwrite someone else's work. Link tests and handoffs to the exact candidate. Distinguish mocked/browser verification, deployed verification, and physical-device verification. Do not run paid AI tests without approval.

## Current work · 2026-12-11 UTC

| Lead / lane | Scope and files | Handoff / status |
| --- | --- | --- |
| Dot · active workout Coach | [#538](https://github.com/robertrichards45/repwright/pull/538): rest-end cues, save confirmation, Trainer controls, calculator, music resume. Shared runtime: `public/guided-session.js`, `public/guided-coach.js`, `public/app.js`, `public/coach-actions.js`, `public/premium.js`; corresponding test fixtures. | Merged after exact browser and offline verification. Real iPhone audio and background behavior still need device evidence. |
| Dot · next workout-audio batch | Releases the owned effort-listening turn before follow-up, adds a finish cue, and keeps default music-source selection in Settings. Reserves the same Guided/Train/music paths until handoff. | [#548](https://github.com/robertrichards45/repwright/pull/548) merged after exact offline and browser verification. Physical-device acceptance remains open; mocked/browsers only; installed iPhone, headphones, locked screen and external music behavior need device evidence. |
| Dot · hands-free set confirmation | [#563](https://github.com/robertrichards45/repwright/pull/563): `public/guided-session.js` and `test/workout_music_accept.py`. Scoped to the audio route used by an installed wake-triggered set review and its matching spoken confirmation. | Prior combined checks passed. Exact checks rerun against current main. No native changes; iPhone, headphones and external music still need device evidence. |
| Active review · future strength targets | [#513](https://github.com/robertrichards45/repwright/pull/513): grouped future set-count reviews. | Keep new plan-edit work separate until this handoff is resolved. Substitution and scoped plan work #525, #517, #516 and #515 is already on main. |
| iOS distribution · separate lane | [#539](https://github.com/robertrichards45/repwright/pull/539): internal distribution proposal. | Merged as a gated workflow. This log does not activate distribution or trigger a native release. |

## Recent verified handoff

- [#537](https://github.com/robertrichards45/repwright/pull/537): automatic next-exercise cue after warm-up and installed bridge token compatibility. Live on the web deployment at `22916d8`. Physical-device audio and lock-screen behavior are not verified.

Log routine user-reported problems for QA. Critical or directly in-scope regressions can be repaired in the current batch. A checklist item is not complete merely because code merged; note the proof and any remaining release or device gate.
