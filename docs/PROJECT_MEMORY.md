# BeyondRep — durable project memory

Updated 2026-12-20 from the local repository, direct test runs and the current audit checkout. See `docs/BEYONDREP_MASTER_CONTEXT.md` for the consolidated evidence ledger and release gate.

### 2026-12-30 customizable nutrient tracking and daily calendar recap

- Nutrition has a visible Track nutrients control, including potassium and the other built-in micronutrients. Custom nutrients use self-describing validated keys (name and unit) so saved amounts remain readable across copies, favorites, serving scaling, hidden fields and account restore. Unknown values stay unrecorded; users may fill in label facts on any existing food entry, including scanned and estimated entries. No automatic custom nutrient estimates.
- Progress calendar opens a recap for every date, showing every recorded workout and the day's nutrition and water. Sharing uses the existing editable text preview/native share bridge, with an explicit choice to omit nutrition/hydration. Empty dates are selectable without manufacturing records. Structured Coach read and reviewed settings/food-edit tools expose these facts.

### 2026-12-30 grocery-list interaction repair

- Meal planner preview check-offs are not meal-plan configuration changes. Only changes outside the preview may invalidate the outline; preserve scroll position, checked rows, and the existing save guard. Mobile Chromium reproduces the original first-tap failure and verifies repeated taps in both fresh and saved outlines.

### 2026-12-30 grocery shopping and sharing

- Saved recipe outlines now support 14 days. The saved portioned alternative stores the exact ordered meal rows (including carb-cycle days), bound to the recipe outline. Grocery shopping lists are separate by alternative; sum measured portions in their own units and count uses when no amounts exist. Do not invent raw/package weights. Share/print the complete list through existing web/native sharing. Coach reads the same data through the structured nutrition read with `{grocery:true}`.

## Identity and repositories

- Product: BeyondRep, formerly RepRight; Forged Performance branding.
- Canonical GitHub repository used by the development command center: `robertrichards45/repwright`.
- Local audit checkout: `C:/Users/rober/Documents/New project/repwright-audit-main`.
- Separate local checkout `BeyondRep-Health` points to a different remote and must not be silently treated as the same source of truth.

## Owner intent

BeyondRep is a premium strength-training product with a hands-free AI Coach, scientifically grounded programming, natural voice, workout execution, music coexistence, wearable support and commercial release readiness. The owner wants actual verified behavior, not claims based on a prompt, mockup or agent report.

## Consolidated requirements

- Forged Performance identity, premium UI and Coach personalities including Drill Instructor intensity and voice options.
- Hands-free workouts: wake phrase, natural conversation, explicit set confirmation, timed exercises/rest, conversational editing, progression and overload, exercise demonstrations and program library/intros.
- Music/audio: local audio plus Spotify/Apple Music, spoken cues mixed with music, interruption/resume behavior and no robotic fallback.
- Equipment scanning and gym presets; adaptive plans; scientifically backed exercise selection and explanations.
- Apple Watch, Apple Health, Wear OS/Android expansion and health-data consent boundaries; no unsupported sensor or platform claims.
- Owner Center with accurate distinctions between users, installations, testers, automated tests, historical defects and current defects.
- Night-shift scheduling, 4 AM rollover, family subscriptions, tiers, lifetime Elite tester access, AI usage/spending limits and autonomous business operations.
- Defect detection/repair, regression prevention, GitHub/PR/CI monitoring, TestFlight/App Store readiness and commercial release certification.
- Preserve the user’s data, consent, privacy and ability to export/delete; never store credentials or tokens in project memory.

## Dec 29 · Workout audio

See [workout sound ownership](WORKOUT_SOUND_OWNERSHIP.md). A player pause is ambiguous. Microphone diagnostics are observation only. Only a matching playback completion may restore the shared session.

## Current implementation evidence

The local README describes an offline-first app with device-local workout data, Live/Guided Coach, nutrition, progression, camera features and a Node/Railway wrapper. It explicitly says that cross-device accounts/sync, Apple Health, Apple Watch controls, direct Alice integration, additional camera movements, licensed demonstrations and physical camera accuracy remain open or unverified. Direct checks at the current audit HEAD found the full Node suite red (1,367 passed, 1 failed, 2 skipped) because the exercise-art register is stale; the iOS bridge source check passed 95/95. Live Railway health is healthy but serves a different commit than the checkout. Do not upgrade historical reports into current facts without exact source/CI/device/store evidence.

Future agents must read this file, `docs/BEYONDREP_MASTER_CONTEXT.md`, `AGENTS.md`, `README.md`, `docs/SCENARIO_COVERAGE.md` and the relevant audit/release docs before working. Preserve untracked or active work; update the memory/status/backlog files after meaningful changes.

### December 25, 2026 · Coach review of #1224–#1226

The activity and effort guidance in public/coach-proactive.js is shared by typed chat, Live Coach and the simulated customer runner. Apple Watch shares the activity guidance while retaining short replies and phone handoff for missing history. The evaluator keeps its private goals and labels. The Coach receives the conversation and workout context. This change does not give simulated conversations access to real accounts or tools.

Workout recaps use completed cardio rounds and recorded effort. A lift from a different workout cannot supply the recap's suggested increase. Blank ratings, hard feedback and mixed load units cannot independently justify an increase. Before closing the three reports, verify actual model replies for running progression, incomplete history and effort feedback. Automated fixtures check the inputs and local behavior. Live answer quality remains unverified.

December 26 release stabilization: both Coach branches failed the existing 40k bounded-request browser check. The client now packs complete context sections and recent exchanges within a conservative wire budget while retaining active plan, review, memory and tool rules. Text and Live Coach provider admission reject oversized prompts rather than silently cutting at the old 20,000-character limit. Account memory appends intact and is subject to the same provider limit. Offline tests cover long conversations, Unicode, exact plan/library identity, pending reviews, whole read results, account isolation and no provider invocation for over-budget requests. Hosted browser and real-device acceptance remain pending.
- 2026-12-27, PR #1262: confirmation owns both existing and newly waiting tool actions. Any failed attempted save discards dependent actions; successful direct confirmation releases the existing queue. See current status for fixture evidence and pending device verification.

- 2026-12-29 Run 1. Keep dialogue judgments separate from successful tool writes. Reproduce the 36 Coach checks with docs/COACH_REVIEW_ROUNDS.md. A scheduled notification is not evidence of playback.

- 2026-12-29 Run 1 follow-up. A missing workout record is not proof of a skipped day. One recovery-based action takes precedence over unlogged sessions and progression in the Today briefing.
- A clarification that asks to read workout history shares the original three-read limit. Broken tool arguments cannot become an empty action or change the named tool. Typed changes stay staged until the last read is valid.
- 2026-12-30. Measure volume and training days for repeated lifts. The structured design review compares each phase with the corresponding saved week. It must preserve a deliberate one-for-one swap. Virtual reviews must use the same coaching guidance as the user-facing clients.
