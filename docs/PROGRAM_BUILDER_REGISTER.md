# Program Builder release register

Initial architecture reviewed at `062a7b6`. This register records implementation and release evidence for the Program Builder. See the shared [development coordination](DEVELOPMENT_COORDINATION.md), [QA release register](QA_RELEASE_REGISTER.md), and [scientific validation plan](PROGRAM_SCIENCE.md).

See the [trainer-level acceptance review](TRAINER_PROGRAM_ACCEPTANCE.md) for the ten representative prescriptions, Home leg-press reproduction, and remaining suitability gaps.

## Architecture and remaining work

| Stage | Current implementation | Remaining release work |
| --- | --- | --- |
| Creation | Manual authoring and offline or AI generation live in `public/premium.js`. Generated drafts use the saved profile and permitted catalog shortlist. The browser validates exercise IDs, targets, schedule and time. Plan studio uses the same Builder to rebuild future eligible workouts inside the current program. A transactional check rejects stale reviews. | Bring initial manual and conversational plan creation through a common review contract. Use verified performance and recovery when calibrating new plans across programs. |
| Catalog and profile | `public/data.js` supplies catalog equipment, movement patterns and muscles. `public/app.js` combines the customer's restrictions and plan-specific exclusions. Specialized requests outside adult automation are gated before using AI. | Expand peer-reviewed goal and population coverage and verify exercise classification quality and equipment ceilings across supported setups. |
| Review | Generated plans display phase analysis, schedule details, volume counts, and approved sources. Active, saved and archived plans have a separate, offline Scientific Program Review. PubMed discovery appears separately in generated-plan previews. | Validate professional reference plans by goal. Add rule-level provenance, reviewer approval and quantitative comparison across all authoring paths. |
| Editing and persistence | Manual edits and Coach actions use guarded saves. IndexedDB supports exact-read checks, history, restore, duplication, active-plan selection, archiving, occurrence locks and completed-work protection. Rebuild saves a version with the original plan identity and calendar intact. | Verify broader multi-day conversation phrasing and cross-surface consistency. Bring saved-program actions through the same confirmed receipts in typed Coach and installed voice. |
| Execution and adaptation | Scheduled workouts snapshot the program. A bounded check-in and confirmed Coach review use recent comparable training for strength and steady cardio. Fresh evidence can drive later changes. Workout start verifies saved Coach weights against current equipment. | Expand the adaptive policy to intervals and specialized training goals. Verify the full workflow on a physical iPhone. |

## Verified work

| Batch | Integration and evidence |
| --- | --- |
| Program lifecycle [#693](https://github.com/robertrichards45/repwright/pull/693) | Merged `5c5379e`. Reproduced a false duplicate confirmation after a failed write. Local Chromium and WebKit, hosted acceptance and regression, and a browser check of the Railway assets verified durable activation, duplication, archive/restore, and preservation of the program history and schedule. |
| Profile restrictions [#695](https://github.com/robertrichards45/repwright/pull/695) | Merged `5f9e397`. Pre-fix matrix identified 305 violations across affected profile/rule checks, including generated movements that conflicted with saved restrictions. Post-fix matrix passed 1,000 supported synthetic profiles and four expected refusals. Tests cover schedule, equipment, movement exclusions, scope, basic prescriptions and time estimates. Both hosted checks passed. |
| Recovery and phases [#663](https://github.com/robertrichards45/repwright/pull/663) | Merged `3f58aba`. Added offline recovery defaults, carefully bounded AI interval prescriptions, and phase analysis. Combined integration passed the 1,004-profile matrix and 19 focused tests. |
| Scientific Program Review [#696](https://github.com/robertrichards45/repwright/pull/696) and draft provenance [#699](https://github.com/robertrichards45/repwright/pull/699) | Merged `142c59f` and `596ae6a`. The same curated, versioned sources appear in new draft and saved-plan reviews. Hosted and focused browser tests accepted valid mock prescriptions, excluded fabricated model claims from the preview and persisted plan, verified scope and scheduled counts, and reopened saved reviews offline. Production asset tests passed with local synthetic records and intercepted AI endpoints. Older descriptions and general Coach replies were outside this verification. |
| Progression and readiness [#666](https://github.com/robertrichards45/repwright/pull/666), [#668](https://github.com/robertrichards45/repwright/pull/668) | Merged `82d6e0d` and `6b9c394`. Incomplete or invalid working-set evidence cannot earn an increase. Readiness changes cannot add resistance by rounding, edit completed sets, or reduce assistance. Fifty-five focused tests passed on the combined integration. |
| Workout/exercise locks and stale drafts [#697](https://github.com/robertrichards45/repwright/pull/697) | Merged `e5f9195`. Before the fix, a preview could still save after a conflicting profile edit. Local Chromium and WebKit and hosted checks verified transactional rejection. The browser exercised a week-specific lock through manual editing and typed Coach, confirmed that adjacent work remained editable, and executed a locked workout without losing history. |
| Phase timer integrity [#698](https://github.com/robertrichards45/repwright/pull/698) | Merged `c97e918` with the source patch from [#669](https://github.com/robertrichards45/repwright/pull/669). Reproduced a stale fixture that paused at the exact expiry. Updated the fixture to pause an unexpired countdown and kept the new regression enforcing explicit review of expired phases. Forty-seven targeted timer tests, the complete Windows Node suite (802 tests, one platform-specific skip), and both hosted checks passed. |
| Weekly equipment limits [#703](https://github.com/robertrichards45/repwright/pull/703) | Merged `e6b8b23`. Pre-fix browser regression showed a 140 lb increase with a saved 62 kg ceiling. Tests verify that the review respects restrictions, rechecks equipment during confirmation, and allows a fitting save and undo without altering history. The older cross-tab fixture now includes real bench equipment. Both hosted checks and the deployed-asset browser test passed. A program-wide prefilling default must fit applicable saved gym ceilings. |
| Workout time and preparation [#705](https://github.com/robertrichards45/repwright/pull/705) | Merged `4309706`. Reproduced a successful save containing 30 minutes of optional timers plus workout work under a 30-minute cap. The preview includes planned warm-up and cool-down and blocks drafts over their chosen estimate. The offline browser test verified failure and successful retry, both hosted checks passed, and production assets passed with API requests blocked. |
| Scientific explanations in Coach [#706](https://github.com/robertrichards45/repwright/pull/706) | Merged `7fee4bf`. Saved-week frequency, exercise choices, rests, reps and sets are read from the actual plan. The app clarifies repeated lifts, checks source scope, and links typed answers to the Scientific Program Review. Synthetic Chromium and WebKit cases, both hosted checks, and a production-asset browser run passed without provider traffic. |
| Current workout equipment and readiness [#707](https://github.com/robertrichards45/repwright/pull/707) | Merged `414c504`. The Train browser test reproduced the over-cap increase. Train hides increases when the workout's equipment ceiling, available increment, current pain, or readiness does not support them. The fixture verifies feasible suggestions and unchanged workout entries. Both hosted checks passed. Railway deployed `98e1ea9a-a84e-47d1-868c-9c0c76962602`, and the deployed-asset browser test passed with API requests blocked. |
| Review boundary for discovered research [#708](https://github.com/robertrichards45/repwright/pull/708) | Merged `7e7dd5f`. A real-server test with simulated upstreams reproduced a new abstract reaching the prescription model. The server now sends the maintained evidence set and keeps discoveries available as reading links. Both hosted checks passed. The deployed discovery endpoint returned seven citation records without abstracts. |
| Safety scope from Builder intake [#711](https://github.com/robertrichards45/repwright/pull/711) | Merged `7432df1`. Explicit minor, pregnancy/postpartum, and rehabilitation disclosures in free-text fields reach the eligibility check before exercise selection or a model request. Normal and negated statements still build. Both hosted checks passed. Browser tests against deployed assets verified restricted intake in both modes, scoped explanations on saved plans, and an eligible generated draft. |
| Plan studio [#715](https://github.com/robertrichards45/repwright/pull/715) | Merged `d1902e1`. Coach proposes future strength and steady-cardio changes after comparable logged sessions. Fresh evidence from a prior accepted target can drive a later change. Rebuild previews preserve locked days, locked exercises, calendar, started sessions, and history. Chromium and WebKit covered the app flow. Hosted acceptance and regression passed. |
| Workout start equipment recheck [#716](https://github.com/robertrichards45/repwright/pull/716) | Merged `3c41692`. Before the fix, 140 lb copied into a new workout after a 62 kg limit was saved. The manual and Coach launch paths now verify the latest limits and leave blocked weights blank in the new workout. The browser test verifies a fitting limit, a check-in change, and a transaction race. Hosted acceptance and regression passed. |
| Quick Build, plan checks and cardio splitting | `public/builder-quality.js` adds deterministic review before a draft can be saved: critical failures (session over time, duplicate or ineligible movements, continuous cardio written as sets, intervals without recovery) block saving; warnings cover push/pull balance, missing lower-body work, isolation-before-compound order, weekly volume above the experience flag, back-to-back hard sessions for beginners, missing warm-ups and missing cardio for cardio goals. The offline engine builds three candidates and keeps the highest internal score (never shown as a validated number; any critical failure scores zero). Recommended warm-up and cool-down minutes are reserved from the session budget and pre-filled. An optional cap on minutes per cardio machine splits steady cardio across distinct eligible machines without repeating one. Fat-loss sessions place cardio after the first main lifts. Plain-language explanations per plan and per session sit behind expandable controls. The builder opens with a Quick Build summary of the saved profile and folds the full form under Customize (open by default for manual builds, rebuilds and incomplete profiles). Builder values refresh when the profile is edited in place. Tests: `test/builder-quality.test.cjs`, `test/workout_builder_quick_accept.py`; matrix 1,000 valid, 0 problems. |
| Exercise preferences, 7-day weeks and 10-minute sessions | One place to review exercise preferences (builder “Review exercise preferences”): favorites win ties when the builder chooses, and “Keep out of my plans” (exercise screen) removes an exercise from every new plan; existing plans are unchanged and the Library marks kept-out exercises. Sessions per week now run 1–7 and session length 10–120 minutes. A 7-day week keeps one lighter conditioning-and-core day mid-week; newer lifters training 5+ days alternate lifting with those lighter days. Sessions of 20 minutes or less shorten rest (60 s, 90 s for heavy lifts) instead of dropping the main lift and, when that is what makes a second lift fit, pair two different strength patterns as a superset (shown as “Superset A” in the preview and the workout), and a candidate plan whose sessions exceed the chosen time once warm-up and cool-down are added is rejected before review. | `test/exercise_preferences_accept.py` |
| Workout for today (adaptive daily workout) | From Today (rest day, paused plan or no plan) and the first-run choices: pick time (10–60 min), focus (Auto, Full body, Upper, Lower, Conditioning) and how you feel (Fresh, Normal, Tired). Auto chooses from recent logs: legs trained in the last 48 h → upper body, upper body → lower body, both within 30 h (or 48 h when tired) → conditioning and core, otherwise full body, and says why. Tired lowers sets and keeps more reps in reserve. Uses the Workout Builder engine with the profile’s equipment, exclusions and kept-out exercises; the session fits the chosen time including warm-up and cool-down. “Where are you training?” picks the usual profile equipment, any saved gym (travel or a second gym) or bodyweight only for that one workout; the profile and saved gyms are not changed. Nothing starts until Start, and the saved plan is never changed. | `test/today_workout_accept.py` |
| Today-only or permanent swaps | After “Swap exercise” in a planned workout, BeyondRep shows where the original exercise is still planned and offers “Just today” or “Replace in future workouts”. The permanent choice uses the same plan replacement as Coach (sets and reps kept, old weight not copied) and the same compare-and-put program write, adding a revision to Edit history. Blank workouts never ask. “Not today?” on a scheduled day also offers “Something different today”, which opens Workout for today and leaves the planned session scheduled. | `test/future_swap_accept.py` |
| Fuller “Why this plan” | The plan-level explanation now also states starting weekly working sets per muscle, the rep ranges and rest used and why, any supersets, rest and lighter days per week, how many movement rules shaped exercise choice, and how many kept-out exercises were never considered. Per-exercise reasons are unchanged and the whole section stays folded. | `test/builder-quality.test.cjs` |
| Training load and recovery check | `public/training-load.js` compares hard sets (completed working sets, warm-ups excluded) in the last 7 days with the athlete’s usual week (average of the previous three, needing two weeks of data), and reads their own check-ins that asked for an easier session, sets marked painful, and sets logged at 0 reps in reserve. Progress shows a Training load card (four weeks, usual line, reasons). A sharp rise (50%+ and 20+ sets), three eased check-ins in 10 days, a rise with two eased check-ins, or three painful sets shows a Recovery check on Today, hidden for a week by Not now. “Make next week lighter” hands the request to Coach’s reviewed deload change, so nothing is saved until confirmed. No health metrics are used or inferred; it is labelled a training suggestion, not a medical assessment. | `test/training-load.test.cjs`, `test/recovery_check_accept.py` |
| 16- and 24-week programs | Program length now offers 4, 6, 8, 12, 16 and 24 weeks. Programs of 16 weeks or more, for every profile, cycle five training weeks with one recovery-and-reassessment week (half the sets, easy effort, shorter cardio) and end with a progression-and-review block; a final stretch of six weeks or less becomes that review block. Exercises stay the same across phases so logged performance carries forward. Shorter programs are unchanged. | `test/program_length_accept.py` |
| Internal quality score: goal and sustainability | The internal score that picks the best of several candidate plans now also weighs goal alignment (heavy main lifts for strength, cardio plus strength for fat loss, mostly moderate reps for muscle, cardio for conditioning) and sustainability (sessions that leave a little time to spare). It stays internal, is never shown as a scientific rating, and any critical safety or eligibility failure still scores zero. | `test/builder-quality.test.cjs` |
| New request while Coach waits for an answer | Directive §15 probe: a complete new request typed while Coach waits for a scope answer ("Change my entire program to four days per week" after "Make my workouts harder") was read as the answer because it contained "entire"/"program", and offered the wrong change. It is now handled as the new request; exact answers and pronoun answers ("swap it for all future workouts") still answer the question. With AI off, the other directive §15 phrases either get an on-device review or go to the cloud Coach, which proposes changes for review. | `test/coach_new_request_accept.py` |
| Named day moves and an easier day today, on the device | Directive §15 phrases that needed the cloud Coach now run on the device. “Move leg day to Thursday” (also upper body, push, pull, chest, back, arms, shoulders, full body, cardio, core) finds the planned day by its name and goes through the existing day-move review; several matches or none are explained and nothing changes. “Give me something easier because I barely slept” offers an easier version of today’s planned workout through the check-in (starting from what they said; changes shown before anything starts; program unchanged), a short easy Workout for today with Tired chosen, or rest. An explicit ask for an easier day counts as a check-in signal, never a harder one. Program-wide “make my workouts easier” still asks phase or program. | `test/coach-day-requests.test.cjs`, `test/coach_day_requests_accept.py` |
| Travel, on the device | “I’m traveling next week”, “I’m at a hotel for 2 days”, “on a work trip this weekend”: Coach asks Hotel version those days, Pause my plan (opens the existing Pause screen) or Keep my plan, and saves dated travel only after the choice. Today shows the dates with End travel. A planned workout started during travel opens the existing hotel version (travel equipment from Settings) to accept or skip. The program never changes. Unsaid dates get a question; past travel (“got back from traveling”) is left alone; dated travel wins over the same-day gym switch. | `test/coach-day-requests.test.cjs`, `test/coach_travel_accept.py` |
| Never this exercise again, on the device | “I don’t want to do lateral raises anymore”, “no more burpees”, “stop giving me lunges”, “never program box jumps again”: a permanent preference (§16). Coach offers a same-pattern replacement in the current plan (through the plan review), keeping it out of new plans and Workout for today only, or Never mind. Only a choice saves the kept-out preference; the plan changes only on Save. “That exercise” with no workout running asks which. | `test/coach-day-requests.test.cjs`, `test/coach_never_exercise_accept.py` |
| More work for a muscle group, on the device | “I want to focus more on my shoulders”, “more chest”, “add more exercises for my arms without making my workouts longer”: one more set on each of that group’s exercises for the rest of the program (up to 5; main lifts unchanged), shown in the plan review. “Without making longer” takes one set from another accessory on the same day, or explains why it can’t. A group missing from the plan is explained with an example of what to add. Today-only wording is left to the workout’s Adjust. | `test/coach-day-requests.test.cjs`, `test/coach_emphasis_accept.py` |
| Take out what bothers a body part, on the device | “Take out everything that bothers my lower back” (also knees, shoulders, wrists, impact): saves the movement limit through the existing profile review, then offers to replace the planned exercises that now conflict with it (best same-pattern exercise that fits the limits, equipment and kept-out list) through the plan review; exercises with no fitting replacement are named. Any new movement limit saved through Coach gets this plan review. A training preference, not medical clearance. | `test/coach-day-requests.test.cjs`, `test/coach_limit_plan_accept.py`, `test/coach_profile_accept.py` |
| Fat loss while keeping muscle, on the device | “I want to lose weight but maintain my muscle”: fat loss becomes the main goal and muscle stays a goal through the profile review; then Coach offers the Builder (prefilled from the profile) or keeping the current plan, which never changes on its own. | `test/coach-day-requests.test.cjs`, `test/coach_goal_rebuild_accept.py` |
| Equipment for today and indoors only, on the device | “I only have dumbbells today”: a running workout gets the equipment proposal; otherwise today’s planned workout starts with a version using only that equipment to accept or skip, or a short Workout for today uses it. “I don’t want to work out outside”: outdoor exercises join the kept-out list after a choice, and outdoor exercises in the plan can be replaced with indoor cardio through the plan review. | `test/coach-day-requests.test.cjs`, `test/coach_gear_outdoor_accept.py` |
| Directive §15 example requests: status | With AI off, all 16 examples now get an on-device answer: shorter, harder, four days a week, cardio segments and 20 minutes today (existing); shoulders and arms emphasis, lower back, outdoors, dumbbells today, fat loss with muscle, never this exercise, move leg day, traveling and barely slept (this round). “Redesign my entire workout program” is answered by the existing Plan studio handler. Compound requests and requests outside these patterns still go to the cloud Coach, which proposes changes for review. | `test/coach_*_accept.py` above |
| Workout intent validation (critical) | Observed failure: an upper-body Workout for today included a leg press (the activity preference “Weights and strength machines” added an exercise without checking the day). `public/workout-intent.js` independently turns the request into allowed primary muscles (upper, lower, conditioning, push/pull, or named muscles) and checks every exercise from catalog metadata, not the generator’s logic. Generated days (Workout for today and programs: upper/lower, push/pull/legs, light conditioning days) are validated; contradicting exercises are replaced with fitting ones and the day revalidated, otherwise the request is refused with a reason; never presented mismatched. Each violation is recorded as `builder.intent_violation` (recovered or confirmed) in the Self-Repair Center. Manual edits by the person are their explicit choice and aren’t overridden. | `test/workout-intent.test.cjs`, `test/workout_intent_accept.py` (exact regression + 10,080-request sweep) |
| Workout for today: pick muscles | “Or pick muscles”: chest, back, shoulders, biceps, triceps, arms, legs, glutes, core (any combination). Exercises take turns between the chosen muscles; if few fit, sets go up (to 5) rather than adding other muscles; a chosen muscle with nothing that fits the equipment is named. Coach: “build me a biceps and triceps workout” opens it with those muscles chosen. | `test/workout_intent_accept.py`, `test/blank_build_accept.py` |
| More splits; answers that change the plan; enjoyment favored, not fenced | Preferred split adds Upper / lower / full body, Push / pull / legs + upper / lower, Chest & back / shoulders & arms / legs, one muscle group a day, and Torso / limbs; each day is checked against what it trains, and a split that needs more days than chosen says so. “What do you want to accomplish” and “What have you been training lately” now change offline plans: named exercises are prioritized, muscles to grow get an exercise every day that trains them plus extra sets, a break starts gentler, and goal words that disagree with the chosen goal are pointed out (never silently changed); the preview shows “How Coach used your answers”, including when nothing could be used. “What do you enjoy” favors those activities (every other pick) without limiting the plan unless “Use only these activity types” is chosen. “Design with AI” is now “Design with Coach”, and the built plan appears at the top of the page. | `test/builder_splits_answers_accept.py` |

Railway deployment `9fb5c6b8-d19f-458a-b9aa-7631f260ab80` succeeded at `d1902e1`, including the workout start recheck. Production browser tests passed for Coach's typed and direct command entry points, the lock-aware rebuild, and the equipment guard. Chromium and WebKit exercised the deployed Studio using synthetic workout data and blocked provider requests. The combined Windows run against current main passed 818 Node tests with one platform-specific skip. The profile matrix passed 1,000 eligible profiles and four expected refusals.

## Coordination and priority

### December 18 · split personalization and complete session review

- Automatic split selection previously used full-body training on almost every one- to four-day schedule. It now chooses among full-body, upper/lower, push/pull/legs and other supported layouts with the customer's goal, frequency, experience, recovery, equipment and stated split preferences. Quick Build has a visible split menu including **Let Coach choose · no full-body days**. Coach's typed and modeled plan requests carry the split into the common Builder.
- The menu has 20 choices across automatic selection, resistance, bodybuilding specialization, and conditioning hybrids. Additional layouts include anterior/posterior, powerbuilding with separate strength and hypertrophy prescriptions, classic four-day bodybuilding, PPL with arms, upper/lower with arms, glute/hamstring and quad/calf emphasis, upper/lower/PPL, and three dedicated conditioning hybrids. The minimum days are displayed in the menu. The same catalog is passed to conversational Coach. Arms, lower-body and hybrid goals can also inform automatic selection.
- The plan review shows the selected split, the reason, a weekday navigation strip, and the estimated preparation, workout and cool-down durations. Changes to phase minutes update the estimates and over-limit indicators immediately. The saved working prescriptions preserve the same estimates. Generated defaults reserve time for both phases, even in compact sessions; out-of-budget AI prescriptions receive retry and local-build choices.
- Research supports personalizing the split and tailoring weekly workload and effort. A 2024 meta-analysis found similar strength and hypertrophy outcomes across split and full-body resistance programs when weekly volume was matched. The automated selection rules are product heuristics; they do not establish a superior split for any individual. [Ramos-Campo et al. (2024)](https://pubmed.ncbi.nlm.nih.gov/38595233/), [ACSM resistance training guidance (2026)](https://pubmed.ncbi.nlm.nih.gov/41843416/).

The current master directive assigns the Builder experience to Claude, live voice and Guided workouts to Dot, and backend behavior, integrations and verification to Codex. The progression changes exercise the existing Studio review and Builder handoff. Plan edits still use the confirmed IndexedDB revision path. Completed, current, rescheduled, recovery and locked workouts retain their established protections.

### Progression targets and regeneration · [#737](https://github.com/robertrichards45/repwright/pull/737)

- Reproduced two defects. A rebuild discarded approved targets for the same compatible movement, and strength reviews made no rep proposal when available load reached a verified ceiling.
- A compatible, unique exercise on the same occurrence can retain its approved work sets, load or steady-cardio duration. The draft keeps its sequencing and rest. Incompatible prescriptions retain their prior version for restoration. The preview shows the carried targets. Gear, load basis, time, current restrictions and locks remain part of the checks.
- Strength rep progression needs two comparable complete sessions at the saved ceiling, with an explicit RPE of 1–7 on each set. The proposed minimum increases by one rep within the existing range and requires review before saving. These thresholds are BeyondRep rules. The guidance on gradual progression is grounded in the [ACSM healthy-adult resistance training position stand](https://pubmed.ncbi.nlm.nih.gov/41843416/).
- Local regression covers absent effort, low reps, conflicting caps, fresh evidence, changed prescriptions, duplicate movements, time pressure, locks, revision history and opening a rebuilt workout with the approved sets. Chromium and WebKit verified the review, save and launch on a phone-sized viewport. #737 merged at `8a2cb3b`. Both hosted suites passed. Railway served the commit and both browsers passed against deployment `8e3e22c7-e48d-421a-938f-e1c48583b0aa`.

### Shared workout time and protected primary exercises · [#738](https://github.com/robertrichards45/repwright/pull/738)

- Coach previously estimated the sample 25-minute workout at 14 minutes. Its separate calculation omitted saved phase time and misread timed interval rounds. It could also offer a change below the time needed for the protected work.
- The Builder, Plan Studio, calendar and typed Coach now share the same estimate for a planned workout. It counts explicit interval work and recovery, includes saved phase time, and avoids treating a whole-phase timer and its activity steps as two separate phases.
- Shortening a generated workout preserves its primary lift. It also keeps grouped movements and authored set prescriptions. If the chosen total still cannot fit, Coach states the remaining estimate without offering a save.
- Local verification includes 827 passing Node tests and one platform-specific skip, the 1,004-profile matrix, and phone-sized browser tests for the Builder, Plan Studio and dated Coach changes. The timer and interval tests verify counting rules without recording activity.

### Interval progression from completed timers · [#741](https://github.com/robertrichards45/repwright/pull/741)

- Reproduced interval data entering steady-cardio progression through the actual set field. A partial or timed interval receipt can no longer stand in for a steady-duration log.
- Coach can propose adding two seconds to each existing work interval after two comparable completed BeyondRep timer sequences at explicitly comfortable effort. Recovery duration, number of rounds, and planned effort remain in the prescription. The time cap and progression review still apply. The app holds this increase for beginners, returning lifters, and clients reporting limited recovery. This bounded rule applies to repeatable brisk work, and follows the broad principle of gradual changes in aerobic training volume. [ACSM cardiorespiratory exercise guidance](https://pubmed.ncbi.nlm.nih.gov/21694556/)
- The permanent regression exercises invalid or partial clock evidence, exact work and recovery, changed effort, stale reviews, later training evidence, rebuild compatibility, and opening the accepted interval in Train.

### Everyday Coach requests

- Reproduced ordinary requests for a complete rebuild or log-based adjustment falling outside the original command patterns. The typed and spoken planning routes share the local matcher. It handles additional phrasings about upcoming workouts, prior logs, locked lifts, and the rest of the program. The existing review and confirmation remain required.
- Compound edits, dated scopes and wording that proposes unlocking work continue through Coach’s existing handlers. Local tests verify the reviewed rebuild and progression paths and confirm there are no provider calls.

### Internal synthetic quality evaluation

The profile suite runs the shared Workout Builder score, lists common programming warnings and compares goal coverage with explicit preferences. Activation checks remain independent. [Scientific evaluation notes](PROGRAM_SCIENCE.md)

1. Verify more compound and multi-turn requests, multi-day context, and stored readback on an installed iPhone. Preserve the scoped actions in [#672](https://github.com/robertrichards45/repwright/pull/672). Claude owns the separate recovery readback in [#723](https://github.com/robertrichards45/repwright/pull/723). Dot owns microphone, phase, and music work, including [#702](https://github.com/robertrichards45/repwright/pull/702) and [#722](https://github.com/robertrichards45/repwright/pull/722).
2. Extend adaptive training to event preparation and controlled changes within explicitly scheduled recovery. Derive time bounds for distance-based work from verified pacing, evaluate additional interval formats and test very short training windows. Specify how changed rebuild preferences apply to individual workouts and future adaptive reviews.
3. Extend the offline quality evaluation to professionally designed reference plans, record independent review findings, and expand coverage for additional sports and populations. [Scientific validation plan](PROGRAM_SCIENCE.md)
4. Verify native voice, notifications, phase completion and data continuity on a physical iPhone. Simulated voice and clock tests remain browser evidence.

The synthetic matrix establishes structural fit for the tested inputs. Release still requires the full create, review, modify, execute and adapt cycle plus independent professional review. Automated tests use synthetic logs and simulated model responses.

## Intelligent Workout Builder directive check (2026-12-18, Claude)

The owner's "Intelligent Workout Builder and Adaptive Programming Engine" directive was compared with this register and the code at `2cb2f744`. Its sections are already implemented by the batches above:
- Validation and repair (§5): `builder-quality.js` and `workout-intent.js`.
- Progression (§6): `progression.js`, #737 and #741.
- Recovery (§7): `training-load.js` and the readiness check-in.
- Schedules (§8): workout-day rollover (default 4 AM), travel, pause and moved days.
- Equipment and ceilings (§9): #703, #707 and #716.
- Session phases (§10): `workout-phases.js`.
- Cardio and intervals (§11).
- Creation paths (§12): Quick Build, Builder, manual, Plan Studio, Workout for today and the Coach builder entry.
- Preferences (§13), and Coach operations (§15) through `coach-actions.js`.

Re-run at `2cb2f744`, all passing:
- `builder-quality`, `workout-intent` and `training-load` unit tests: 19/19.
- `builder_scenarios_accept.py`: 19 scenarios.
- `programming_quality_accept.py` and `workout_builder_quick_accept.py`.
- `program_builder_profile_matrix.py`: 1,004 profiles; 1,000 valid, 4 explained refusals, no problems.

Next highest-impact gaps, unchanged from "Internal synthetic quality evaluation":
- Event preparation and distance-based cardio time bounds.
- More interval formats.
- Independent professional review of reference plans.
- Physical-iPhone verification.

## Mandatory scenarios (directive §25)

`test/builder_scenarios_accept.py` builds each profile offline through the real builder UI (no AI requests) and
checks that every planned exercise passes the app's own equipment and avoidance-rule check, plus what that
client needs:

| Scenario | Checked in |
|---|---|
| Inexperienced beginner (no Olympic lifts, no 3–5 rep work) · experienced strength athlete (heavy main lifts, squat or hinge) · fat loss (cardio present) · hypertrophy (mostly moderate reps) · recomposition (strength and cardio) · home · commercial gym · limited dumbbells · no equipment (bodyweight only) · lower-back, shoulder and knee limitations · dislikes weightlifting (no barbell, dumbbell, kettlebell or machine work) · low-impact cardio (no running, jumps or burpees) · rotating night shift (only the chosen days) · 15 minutes (every session ≤ 15 min) · multiple objectives · no outdoor exercises · shorter cardio segments (no block over 10 min) | `test/builder_scenarios_accept.py` |
| Random combinations of goals, restrictions, equipment and schedules | `test/program_builder_profile_matrix.py` (1,004 profiles) |
| Equipment resistance ceiling | `test/coach_equipment_limits_accept.py`, `test/named_gym_presets_accept.py` |
| Missed workouts | `test/coach_change_accept.py` |
| Poor recovery | `test/recovery_check_accept.py`, `test/training-load.test.cjs` |
| Multiple simultaneous workout changes | `test/coach_change_accept.py`, `test/plan_edit_atomic_accept.py` |
| Permanent exercise preferences | `test/exercise_preferences_accept.py` |
| Regenerating with progression history | `test/program_studio_accept.py`, `test/program_provenance_accept.py` |
| Switching home and commercial gym | `test/named_gym_presets_accept.py`, `test/session_equipment_accept.py`, `test/today_workout_accept.py` |
| Editing an active workout | `test/substitution_accept.py`, `test/pre_workout_edit_accept.py` |
| Modifying all future workouts | `test/future_swap_accept.py`, `test/coach_change_accept.py` |
| Long programs, 7-day weeks, 10-minute sessions | `test/program_length_accept.py`, `test/exercise_preferences_accept.py` |

## Advanced programming checks (2026-12-15)

`RWBuilderQuality.programIssues()` is the shared programming check for the device builder, AI drafts, manual plans and Coach plan changes. It separates **hard** defects from **advisories**.

| Check | Level | Builder behavior | Tests |
|---|---|---|---|
| Two or more exercises from one movement family in a broad session (lunges and split squats; flat, incline and machine chest presses; leg curls; pulldown grips) | hard | Avoided during selection, then swapped or dropped on the finished session and again after intent repair. Days built around chosen muscles (Push, Arms, Chest) may repeat on purpose. | `test/programming-quality.test.cjs`, `test/programming_quality_accept.py`, profile matrix (fails on any hard defect) |
| Cardio before lifting on strength, muscle or general days | hard | Lifting comes first and cardio follows. Conditioning days lead with cardio. Fat loss puts cardio after the first main lifts. | same |
| Generic or activity-numbered day names ("Cycling 1", "Day 2") | hard | Names state the objective: "Upper body — strength + cycling". | same |
| Pulldowns or pull-ups with no rows in a week with chest pressing | hard when rows are available, advisory otherwise | Two pull slots prefer different patterns. | same |
| The same heavy leg pattern, or the same exercise, on back-to-back days | advisory | Each day avoids the previous training day's exercises when it has alternatives. | unit |
| Outdoor exercises when the person says they train indoors | removed from candidates | Any free-text answer counts ("I only train indoors", "no outdoor"). Coach's "keep me indoors" saves the same rule permanently. | `test/programming_quality_accept.py` |

`review()` blocks only with `strictProgramming`. Elsewhere these appear as plain-language notes. The person chose or approved those plans, and an equipment set with only one lunge pattern must still produce a plan. A Coach change that creates a new hard defect shows a "Review note" before saving and records `builder.programming_note`.

### Needs review by a qualified professional

- Movement-family groupings and the hard/advisory split are programming conventions, not validated limits.
- Weekly set ranges by experience (`WEEKLY_SET_FLAG`) and the 1–2 day spacing between hard leg sessions.
- Plans for older adults, people returning from injury, and anyone with a medical limitation. The app filters by stated limits, but those filters are not a clinical assessment.
- Programming for minors is refused.
- Equipment load limits are enforced at workout time (`planEquipmentCap`), not when the plan is built.

## Event preparation and endurance math (2026-12-18, Claude)

Directive: Continuous Development, priorities 1, 2 and 7 (first batch).

- `public/event-prep.js` (`RWEventPrep`, deterministic, no AI calls):
  - Event templates: Marine Corps PFT and CFT, Army Fitness Test, law-enforcement fitness test, 5K, 10K, half marathon, marathon, century ride, cycling event, obstacle race, strength milestone, personal goal. Military and agency tests list their components only. Scoring tables are not restated; the plan tells the athlete to check the current official standard.
  - `planEvent()` builds a goal-date plan. Phases are base, build, peak and taper; the taper lasts 1–3 weeks depending on distance. Every fourth base or build week is a recovery week at 60% volume. Week 1 is a baseline test, and checkpoint tests are scheduled through base and build. It warns when there is too little lead time for the event.
  - `adjustForMissed()`: after two or more missed weeks, the return week is lighter. The event date and taper stay fixed, and the plan never crams volume to catch up.
  - Pace helpers: `pacePerKm`, a Riegel `predictTime` with a confidence label, `estimateDuration`, `formatTime`, and `bestRecentEffort`, which uses only logged sets that record both distance and time.
  - `hrZones()`: the Karvonen method when resting HR is known, otherwise percent of max. Max HR comes from a measured value, or is estimated as 208 − 0.7 × age.
  - `intervals()`: sprint, pyramid, variable, Tabata, threshold, aerobic base and recovery formats, scaled by level, as explicit warm-up, work, recovery and cool-down steps.
- UI: More → Training → **Train for an event** (`#event`). It shows a day countdown, the current week and phase with its focus, the predicted finish from the athlete's own result (offered from the log), a full week timeline with the current week marked, the standards note, warnings and heart-rate zones. The event is saved as `S.eventGoal`, and the plan is recomputed from the date on every view.
- Coach and other agents can call `RWEventPrep.planEvent(...)`, `hrZones(...)` and `intervals(...)` directly. These are read-only calculations and change no stored state. Coach conversation routing was not changed (that belongs to the other Coach session).
- Tests: `test/event-prep.test.cjs` (8 tests, in `npm test`) and `test/event_prep_accept.py` (Chromium at 390 px: plan, countdown, prediction, 12-week timeline, persistence across reload, military note, removal).

### Batch 2: weekly endurance targets from logged cardio (2026-12-18)
- Pre-check found strength plateau and deload work already in place, so it was not rebuilt. That covers `RWProgression.strengthTrend` and `strengthStallReview` (stall review), `RWTrainingLoad.trainingLoad` (lighter-week advice from hard-set load, check-ins and pain), the estimated-1RM strength trend on Progress, and custom fitness tests in `fitness-tests.js`. Event checkpoint weeks now link to Fitness tests so results go into that existing record rather than a new one.
- `cardioEfforts()` in `app.js` reads real cardio logs. Distance comes from the verified machine counter total, or else the sum of per-round distances. A bare number is used only when the exercise recorded its unit. Time comes from logged minutes. `RWEventPrep.toKm` and `cardioKind` normalize each entry.
- `weeklyHistory()` groups logged runs or rides into Monday weeks, newest first, with distance, session count, longest session and average pace when time was logged.
- `weekTargets()` sets this week's distance for an event plan. It's anchored to the last four completed weeks and capped at 10% over the best of them. Recovery weeks run at 70% or less and taper weeks scale down. Sessions are never split under about 3 km running or 10 km riding. Each week gets one key session from `intervals()`, none in recovery weeks. When 10%-a-week growth can't reach about 60% of a typical peak before the taper, it warns and suggests a later date or a finish-comfortably goal.
- The UI shows this week's targets, the key session and an 8-week log history. Distances display in miles when the weight unit is pounds and in km otherwise. Fixed: a logged distance such as 4.99 blocked the form because of `step="0.1"` (now `step="any"`).

### Continuation checkpoint
- Branch `main`. Done: Apple Health save, the widget shipped in TestFlight 1.5.1, two-profile signing, and event prep batches 1 and 2.
- Batch 3 done: a compact event card on Today (days to go, week and phase, test week, distance done against the target with a bar). Coach and agents get `RWEventPrep.eventSummary` (read-only, documented in DEVELOPMENT_COORDINATION.md for the Coach session).
- Batch 4 done: when next week is an event recovery or taper week and a program is active, the Today event card offers the existing **Make next week lighter** flow. That flow is a Coach deload review card, and nothing is saved until the athlete confirms, so no new adjustment system was added. The event card also shows on the first-run Today layout. Test: `test/event_today_lighter_accept.py`.
- Batch 5 done: forecast for a strength-milestone event. The athlete picks a logged lift and a goal max. `RWEventPrep.strengthForecast(points, targetLb, eventDate)` uses each week's best estimated 1RM from `RWRecords.strengthEstimateSeries` (via `progressStrengthGroups`) over 12 weeks and fits a least-squares trend, discounted 25%. It reports reached, on track, stretch, unlikely or not enough data, with the projection and the weekly gain needed. Labeled as an estimate, not a tested max. Tests: unit tests plus `test/event_strength_goal_accept.py`.
- Batch 6 done: a **Weekly cardio distance** card on Progress covering running, riding and rowing. It shows 12 weekly bars relative to the athlete's best week, compares the last 4 full weeks with the 4 before (the current partial week is excluded), and gives this week's distance and pace. Empty weeks show empty and are never estimated.
- Batch 7 done:
  - **Stress tests** in `test/event-prep-matrix.test.cjs`, part of `npm test`. They cover every event, 1–52 week lead times, three levels, four histories and missed-week adjustment, over 500 plans and 1,000 weekly targets. Checks: phase order, taper last, volume bounds, long ≤ total, the 10% cap, no key session in recovery weeks, interval validity, HR-zone and prediction sanity, and a fuzzed strength forecast with no NaN.
  - **After the event:** Today hides the card, and Train for an event asks how it went. It links to Fitness tests to record the result and offers to set the next event, with a reminder to take an easy week first.
- Batch 8 done: **time in each heart-rate zone** for the last 7 days, from the average heart rate already stored on each cardio set (entered by hand or imported from Apple Health by `syncHeartRate`). `RWEventPrep.zoneMinutes` assigns each set to the zone of its average and is labeled an estimate. `intensityBalance` compares the easy share (Zone 2 or below) with the phase's target (base 80%, build and peak 75%, taper 70%). It flags "too hard" or "no intensity", and only when at least 60 minutes have heart rate logged.
- Batch 9 done:
  - **Event ideas** (`RWEventPrep.suggestEvents`). With no event set, up to three ideas come from the profile goals and real logs:
    - run distance ladder: 5K, then 10K, then half marathon;
    - a ride-based cycling event;
    - a strength milestone about 5% (beginners 10%) above the most-logged lift's current estimate, rounded up to 5 lb;
    - a walk-run 5K for general or fat-loss goals.
    - "Use" fills in the form only; nothing is saved until Save.
  - **Fixed:** profile experience values were never mapped, so everyone scaled as intermediate. `normLevel` now maps new and returning to beginner, intermediate and experienced to intermediate, and advanced, competitive and professional to advanced.
- Batch 10 done: **pace guide** (`RWEventPrep.paceGuide`). It gives easy, long, threshold and interval pace ranges from the athlete's best logged run, using Riegel-equivalent 5K, 10K and half marathon paces. It's shown under "Your paces" in this week's running, with a note to go by effort or heart rate if a pace feels wrong.

### Continuation checkpoint (latest)
- Branch `main`. Event prep batches 1–10 are pushed, with tests green (npm test about 1,073; event Chromium suites: `event_prep_accept`, `event_today_lighter_accept`, `event_strength_goal_accept`).
- Batch 11 done: **Build a strength and conditioning program for this event** on the event page. It reuses the existing `openFitnessBuilder` handoff from the fitness-test intake rather than adding a new path. The setup banner has an event variant ("Build around your …?").
  - Applying it fills the goal: conditioning, or strength for a strength milestone.
  - It also fills the event date, the outcome ("Prepare for … on …", plus the lift goal) and the block length. Block length is the longest of 4, 6, 8, 12, 16 or 24 weeks that fits before the event.
  - Days, minutes, gear and experience come from the profile.
  - Nothing is saved until the athlete reviews and saves.
  - The fitness-test handoff still passes, and the deterministic Builder is unchanged (19 scenarios and quick build pass).
- Batch 12 done: **Event taper in the on-device Builder.** `withEventTaper()` (premium.js) applies when the Builder's event date falls in or within a week after the program's last week and the program is 4 weeks or longer. The final week is split into an "Event taper" block that uses the existing `recoveryPrescription` (half the sets, easy effort, shorter cardio), with a note naming the event date. It doesn't apply when there's no event date or when the last block is already a recovery block. AI-built plans are unchanged (they already receive `eventDate`).
  - Verified: `test/event_builder_taper_accept.py` (an 8-week block from the event page ends in week 8 at half the sets; none without an event date), 19 Builder scenarios, quick build, programming quality, fitness handoff, and the profile matrix (1,004 profiles: 1,000 valid, 4 explained refusals, no problems).
- Batch 13 done: the event handoff now fills the Builder's existing "Exercises you want to prioritize".
  - Run, military, tactical and obstacle events get Outdoor run, Treadmill run and Treadmill sprints.
  - Ride events get Outdoor cycling and Spin bike (steady and intervals).
  - Equipment and limits still filter these.
  - Before this, a 10K program got an interval circuit, a brisk walk and jump rope; it now includes running.
- Remaining: placing cardio days in the program to match weekly run targets is still deferred; the event page holds those targets. The Apple Watch app is not started. Still needs checking on the phone: the widget, the Health save and the event screens. For Coach (other session): `strengthForecast` can be called with `progressStrengthGroups(id)` points. The Apple Watch app is not started. The widget and the Health save are not yet verified on the device.

### Batch 14: weekly run and ride schedule around lifting days (2026-12-18)
- `RWEventPrep.weekSchedule(targets, liftDays)` places this week's sessions:
  - The long session goes on Saturday or Sunday (Friday as a fallback), preferring a day without lifting.
  - The key session goes Tuesday to Thursday (or Monday), never the day before or after the long one. Its distance is estimated from its length (about 7 minutes per km running, 2.4 minutes per km riding). A week too small for that shows it by time only.
  - Easy sessions fill the remaining days without lifting first, with at least 3 km running or 10 km riding. Sessions placed on lifting days are marked "after lifting".
- Lifting days come from the active program's current week. The event page shows a Monday–Sunday list with a ✓ and the logged distance on days already done. The Today event card shows today's session, or that none is planned today, or that it's done.
- This doesn't touch the program generator. Tests: unit tests, the stress matrix (every event, history and lifting pattern), and `event_prep_accept`.

### Session checkpoint (2026-12-18, ~23:50 ET)
- Branch `main`; the latest of my commits are listed in `git log`. All pushed; npm test (1,078) and the event, watch and reminder Chromium suites are green.
- Shipped tonight, beyond event prep:
  - Talk to Coach shows Confirm and Cancel for proposed changes, and they work during a call; both sides of the live conversation carry over for 20 minutes.
  - Workout reminders arrive as iPhone notifications.
  - Apple Watch app with the redesign and Log set.
  - Watch face complication.
  - Coach can see the saved event.
  - Weekly run and ride schedule around lifting days.
  - Details are in the project doc `claude/widget-watch-health-plan.md` and in DEVELOPMENT_COORDINATION.md.
- Still needs checking on the device: the widget content, the Health save, reminders arriving, Log set from the watch, the complication.
- Known pre-existing failure: `coach_spoken_rest_accept` scenario `peer-unrelated-held-read`. It's in Dot's audio area, fails the same way without these changes, and is noted for Dot.
- Deferred: making the Builder's program generator event-aware, i.e. placing cardio days by the weekly targets. Today the event page and the Today card hold the schedule.

## Batch 15: device integration reliability (NEXT DEVELOPMENT PHASE, 2026-12-19)
- The iPhone app now reports the result of every watch send, widget write, reminder schedule and Health save (`rw-native-result`), answers a device report (`nativeStatus`) and can send a test notification. Native build.
- Recovery: Health saves that fail or get no answer retry on foreground, at most 6 tries, without duplicates. The watch, widget and reminders re-sync on foreground. Duplicate and stale watch taps change nothing.
- Diagnostics: 8 new integration codes. A local `integrationLog` records failures and recoveries only, never steady success.
- Owner Center → **iPhone & Watch checks** (`public/device-checks.js`): pass, fail or not checked, with test buttons.
- Privacy manifests for the app's App Group storage and the watch, complication and widget targets.
- Audit: `docs/TESTFLIGHT_READINESS_AUDIT.md`, including which items need a native build and the physical checks still open.
- Tests: `test/device-checks.test.cjs` (10), `test/device_integration_sim_accept.py` (25 simulated scenarios). Fixed a midnight flake in `workout_reminder_notifications_accept.py`. `data-coverage` lists both new records as device-only.
- Verification: automated and simulated only. Nothing in this batch has been seen on a device yet.

## Batch 16: watch taps while the phone is away, Health retry versions (2026-12-19)
- Watch Log set no longer fails when the phone is out of reach. The tap is queued with `transferUserInfo`, stored by the phone module until the web app asks (`takePending`), and held by the web app if it arrives before the workout loads. Late taps that no longer apply are explained on screen.
- Health retries send `version: tries + 1` (HKMetadataKeySyncVersion). A late "saved" reply clears the queue.
- Watch privacy manifest: no separate file needed. Expo already copies the iPhone app's manifest into the watch app; the unsigned compile now checks every bundle (PR #934).
- Tests: `test/device_recovery_sim_accept.py` (14 checks). The weight-leak check in `device_integration_sim_accept.py` now looks for weight data, not a bare number that a timestamp can contain.
- Verification: simulated, plus an unsigned compile on PR #934. Not seen on a device.

## Batch 17: command integrity, automatic updates, release audit (2026-12-19)
- Watch set keys carry a fingerprint of what the watch showed (exercise, weight, unit, reps), on builds with `watchKeyV2`. A swap keeps the exercise and set IDs, so before this a tap queued before a swap or a weight change could log values the watch never showed. Found and proven by `test/watch_command_fuzz_accept.py`, which fails without the fingerprint (round 9: tapped at 120 lb, logged at 125 lb).
- Automatic web updates: the other session's `app-update.js` landed at the same time, so my version was dropped at merge to avoid two updaters. Kept: the iPhone app sends `rw-app-background`, and app.js passes it to `appUpdate.hidden()`.
- iPhone build update notice on Today (`NATIVE_FEATURES`), with dismissal stored per gap (`test/native_update_notice_accept.py`).
- One workout across every channel: `test/device_sync_accept.py`.
- Docs: `docs/RELEASE_READINESS_AUDIT.md` (verdict: not ready for commercial release; requirements review) and `docs/PHYSICAL_DEVICE_ACCEPTANCE.md`.
- CI verify prints and checks privacy manifests in all four bundles (PR #934).

## Batch 18: complication in the background, Health deletes (2026-12-19)
- The watch face complication refreshes with the watch app closed. The phone module sends `updateComplication` (`transferCurrentComplicationUserInfo`) once per logged set or idle change, with a reserve of 3 kept. The watch app receives it through `didReceiveUserInfo` and a `.backgroundTask(.watchConnectivity)` scene task.
- Deleting a finished workout removes it from Apple Health after the Undo window (`deleteWorkout`, flag `healthWorkoutDelete`, kv queue entry `op:"delete"`). Undo cancels it. There's no permission prompt; only BeyondRep's own sync identifier is targeted.
- CI: the unsigned iPhone and watch compile now runs on any PR touching `mobile/**`. Bridge source checks went from 73 to 79.
- Tests: `device_recovery_sim_accept` adds the delete and undo scenarios. Simulated and source-checked only.

## Batch 19: Live Activity for the active workout (owner choice, 2026-12-19)
- Lock Screen and Dynamic Island card showing the workout, exercise, "Set x of y · target", sets done, what's next, and a rest countdown drawn natively (`Text(timerInterval:)`).
- Widget extension: `targets/widget/WorkoutActivity.swift` (`BeyondRepWorkoutAttributes`, `WorkoutLiveActivity`) registered in the bundle. App module: `modules/beyondrep-live-activity` (`available`, `sync`). `NSSupportsLiveActivities` is added with the widget, so no new App ID or profile is needed.
- Web: `liveActivityState()` reuses the watch's live state; `pushLiveActivity()` sends only on change, ends on finish or when switched off; the first message after a launch ends any card left by a crash. Settings switch `liveActivity` (default on). Bridge flag `liveActivity`; device-check row; `NATIVE_FEATURES` entry; `nativeUpdateMissing` now treats only a missing flag as an older build.
- Limit: no push server, so the card updates while BeyondRep runs; the rest countdown runs on its own.
- Tests: `test/live_activity_accept.py` (12 checks), device-check unit test, and a bridge source check that the two attributes declarations match (82 checks). Simulated and compiled only.

## Batch 20: watch taps while the iPhone is locked (2026-12-19)
- Gap found by re-checking: a live watch tap reaching a locked phone was injected into the suspended web view and could be lost, and the watch only said "No answer". Queued taps drained in the background had the same risk.
- Now every tap (live or queued) is saved to disk by the phone module first (`keepTap`, with `via`). Newer watch builds get a receipt and show "Saved on your iPhone. It logs when you open BeyondRep."; without a receipt the watch falls back to `transferUserInfo`. App.tsx hands taps to the web app only while BeyondRep is in front (`AppState.currentState === 'active'`). Taps held for more than 15 s, or delivered by transfer, are marked late. Duplicates are refused by the existing set-key check.
- Bridge source checks: 85. Simulated and source-checked only.

## Batch 21: workouts from other apps via Apple Health (owner choice, 2026-12-19)
- Native `importWorkouts {request, from, to}` → `rw-health-workouts`: read-only (workouts and heart rate), skips BeyondRep's own (sync ID or bundle), maps duration, distance, energy, average heart rate, indoor flag and source app; window capped at 400 days; up to 5 pages of 200. Flag `healthWorkoutImport`.
- `public/health-import.js` (pure): type → library exercise (outdoor or treadmill run, outdoor or spin-bike ride, walk, swim, row, elliptical, stair climber and more); one cardio-style session (`id hk-<uuid>`, `source:"health"`, `imported{app, uuid, type, kcal, note}`); skips already imported, deleted on this phone (kv `healthImportSeen`), overlapping a BeyondRep workout, or invalid; window of 90 days first, then 3 days before the last read.
- App: Settings switch (off by default) and Import now; runs on launch, on return and on enable (throttled to every 10 minutes); not during a workout. Imported sessions don't count as doing the plan for reminders, and deleting one never touches Apple Health.
- Coach, event prep, progress and the widget see imported workouts through the normal history. The Coach session could additionally use `imported.app` and `imported.note` (strength from other apps has no sets).
- Tests: `test/health-import.test.cjs` (8), `test/health_import_accept.py` (11); bridge source checks 88. Simulated only.

## Batch 22: watch heart rate and start from the watch (owner choice, 2026-12-19)
- Watch: `targets/watch/WorkoutTracker.swift` (HKWorkoutSession + live builder; strength, indoor). Heart rate on the Today and Live pages, sent to the phone every 5 s. Ends when the phone workout ends: it saves to Health under `beyondrep:<id>` (version 100) when the person saves workouts, otherwise it discards. A start from the watch not picked up within 30 minutes ends unsaved. `WatchAppDelegate` handles `startWatchApp`. Start button on Today when `canStart`.
- Phone module: `hr` → `onWatchHeartRate` (not stored); `startWorkout` and `workoutEnded` are queued like taps; `startWatchWorkout` (HKHealthStore.startWatchApp).
- Web: payload `live.workoutId`, `healthSave`, `canStart`; `startWorkoutFromWatch` (today's plan, ignored when older than 30 minutes); heart-rate samples (kv `watchHr`) become per-set `z.hr` and `session.heartRate` at the finish (Coach already reads `z.hr`); the phone's Health save waits for the watch (`waitWatch`, 10 minutes) and is dropped or sent on `workoutEnded`.
- Build: the watch HealthKit entitlement and Info.plist keys only with `BEYONDREP_WATCH_HEALTH=1`. The upload sets it when the watch profile contains HealthKit; the profile check requires it then; the unsigned compile always builds it. Bridge checks: 95.
- Owner step needed before it reaches the watch: enable HealthKit on App ID `com.robert.repwright.watchkitapp`, regenerate "BeyondRep Watch TestFlight", update `IOS_WATCH_PROVISIONING_PROFILE_BASE64`.
- Tests: `test/watch_health_accept.py` (17). Simulated only.
- 2026-12-19 17:10 ET: owner step done. HealthKit enabled on the watch App ID, "BeyondRep Watch TestFlight" regenerated (contains com.apple.developer.healthkit), and the secret updated by Robert. Next upload builds with watch workout sessions on.
