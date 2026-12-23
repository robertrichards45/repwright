# Coach completion register

Owner assignment (2026-12-17): **Claude temporarily owns the whole AI Coach** (typed, voice, Guided, Live, editing,
logging, timers, music coordination, memory). Dot works on non-Coach features during this assignment. Codex keeps
backend/sync; coordinate server changes in `live-coach.js` / AI routes with Codex.

The owner's directive is private; this register uses its section numbers only (CO-§n).

Status words: Not audited · In progress · Implemented · Automated tests pass · Integration verified ·
Device verification pending · Fully verified · Blocked. Nothing here is "Fully verified" until checked on the
owner's iPhone (TestFlight). All web/browser evidence below is Chromium, not device.

| ID | Requirement (short) | Pri | Status | Evidence / tests | Remaining |
|---|---|---|---|---|---|
| CO-§5 | Natural phrasing for changes and questions | P1 | In progress | `coach_plain_change_accept`, `coach_remove_accept`, `coach_weekday_swap_accept`, `coach_compound_today_accept` (several changes in one message, reviewed in order; "it" = the lift named before) | Battery of directive example phrases with AI mocked; compound messages in voice |
| CO-§6 | Typed and voice share one execution path; no false "done" | P0 | In progress | `coach_change_accept` (claimed-change guard), `coach_typed_logging_accept` | Route remaining Guided workout commands (skip rest, add/remove weight) through typed chat; voice parity audit |
| CO-§12 | Weight/rep logging from everyday words | P0 | In progress | `guided-coach.test.cjs` (aliases), `coach_typed_logging_accept`, `coach_local_set_accept` | Weight steps done in typed, Guided voice (`guided_load_step_accept`) and Live voice, which stages a yes/no change (`coach_live_handoff_accept`); "same weight as last time" typed and Live (reviewed, `coach_typed_logging_accept`); partial/unilateral |
| CO-§13 | End-of-exercise feedback carried forward | P1 | Automated tests pass | `feedback_carryover_accept` | Device check |
| CO-§14 | Edit active/upcoming workout (add/remove/replace/sets/reps) | P0 | In progress | `coach_remove_accept`, `coach_plain_change_accept`, `coach_scoped_prescription_accept`, `coach_compound_today_accept` (sets/reps of a running workout from plain words) | Reorder; tempo via Coach; load via scoped words |
| CO-§15 | Temporary vs permanent program edits, undo | P1 | Automated tests pass | scope questions + Edit history; `plan_day_swap_accept` | "Never give me X again" end to end with Builder |
| CO-§20 | Warm-up/cool-down as tracked rows | P1 | Automated tests pass | `phase_items_accept` | Coach guidance through each row (Guided) |
| CO-§22 | Timer commands and accuracy | P0 | In progress | Guided parser has explicit rest-timer commands; typed "pause/skip/resume the timer" mean the lifting rest when it is the only timer (`coach_typed_logging_accept`), and Guided voice the same (`guided_load_step_accept`) | Live voice keeps the written review; "start a 2 minute timer" / "set a timer for 90 seconds" review a rest of that length | "Restart/reset the timer" |
| CO-§23 | Music with Coach | P0 | Not audited | iPhone build 11 native player | Device check of interruptions |
| CO-§31 | Small screens, fold/unfold keeps place | P0 | Automated tests pass | `foldable_layout_accept`, `train_fold_resume_accept` | Device check (iPhone Duo) |
| CO-§40 | AI unavailable: workout still usable, nothing typed lost | P0 | In progress | `coach_weekday_swap_accept` (draft kept), `coach_draft_persist_accept` (unsent text survives the app closing) | Offline coverage of all local commands |
| Others (§7–§11, §16–§19, §21, §24–§30, §32–§39, §41–§45) | | | Not audited | | Audit in priority order (P0 first) |

## Architecture (2026-12-17, owner directive: intent, not phrases)

Coach understanding now has three layers, tried in order for typed, Guided and Live input:

1. **Exact handlers** (existing, safety-tuned grammar in `guided-coach.js`, `coach-actions.js`, `app.js`).
2. **Intent layer** `public/coach-intent.js` (`RWCoachIntent.classify(text, context)`): normalizes speech
   (spoken numbers such as "one thirty five", contractions, fillers), recognizes the workout intent (break, back, rest
   skip/more/start/left, set logged, weight up/down/set/feel, next, finish lift/workout, skip lift, undo, correction),
   extracts entities (reps, weight, unit, seconds, exercise, "it" = the current lift) using live workout state, and
   returns the canonical command the exact handlers already execute. Questions are never turned into actions. It never
   executes; `app.js` (`coachIntentTyped`, Live `changeTurn`) and `guided-session.js` (late, before the shared engine)
   run the result through the same paths, and the chat shows what the athlete actually said.
3. **AI** (cloud Coach) for everything else.

Owner clarification (2026-12-18): the AI trainer is the foundation of Coach's intelligence; layers 1–2 are a fast,
free path for simple, unambiguous requests only. Anything conversational, ambiguous, contextual or a coaching question
goes to the AI with the conversation, the workout and the plan as context, and the AI acts through the same structured
change protocol the app verifies before Coach confirms anything. Accuracy is measured on whole conversations, not on
phrase lists.

Owner direction (2026-12-18, 15:04): Coach is one conversational AI with controlled access to the whole app, not a
workout editor. **Capability registry** `public/coach-capabilities.js` lists every application function with read /
write / verify / undo / risk / status and how the AI reaches it; `docs/COACH_CAPABILITIES.md` is generated from it and
checked by `test/coach-capabilities.test.cjs`. **App tools** (B20): the AI can ask for data in a `beyondrep-tools`
block (history, exercise progress, a day's diary, body, plan days, memory, settings, reminders — answered from the
device and sent back for one more reply) and for actions: `command` (an exact on-device command, run through the
existing handlers with their reviews, verification and Undo, never sent back to the AI), `food_log` (Coach's estimate,
reviewed, read back, undoable) and `setting` (allowlisted keys, reviewed, verified, undoable). Only the app's own
result messages say anything was done. Deterministic handlers stay as the fast path for unambiguous requests; food the
device can't match goes to the AI instead of a refusal.

Routine, undoable workout changes (rest pause/resume/skip/start/extend, a set stated with reps and weight, weight steps
of up to 10 lb / 5 kg) apply at once with Undo when **Settings → Coach → Do routine workout changes without asking** is on
(owner decision: default on). Plan edits, deleting, finishing a lift or workout, and anything unclear still ask.

Evidence: `test/coach-intent.test.cjs` (paraphrase families, negatives, held-out phrasings ≥85%),
`test/coach_conversation_accept.py` (a whole workout conversation in everyday words, results checked in the saved
workout, no AI call), `test/real_ai_coach_conversation.py` (paid, owner-run against the live server: no unconfirmed changes,
no false completion claims).

## Verification records (kept separate; never combined into one claim)

| Record | Status (2026-12-17) | Evidence |
|---|---|---|
| Mocked browser tests (Chromium) | `coach_matrix_accept`: 53 everyday requests, each on a fresh workout, judged on saved state (53/53). Passing: every `coach_*`, `guided_*` and `session_adjust` suite, plus `coach_conversation_accept`, `coach_auto_apply_accept` (both modes) | Local run before each push; GitHub "full browser acceptance" |
| Real-AI conversation tests | **Running on GitHub** (`real-ai-coach.yml`, GitHub OIDC sign-in, no stored secret; cumulative ledger ~$0.04 of the owner's $5). Sample: 20 turns per run (17 auto-apply, 2 review-mode, 1 read), live production server, real OpenAI. Run 1: 9/15 (fixes shipped). Run 2 (be467b6): 19/20 — one test-check gap (rest clock not in snapshot). Run 3: harness crash on the new snapshot shape, 0 AI calls (fixed; `REAL_AI_DRY=1` local dry run added so harness bugs never cost a paid run). Run 4 (0042641, 7 AI requests, ~$0.022): **19/20**; pain → AI removed shoulder-loading lifts and asked first; poor sleep → eased-today review; "make that permanent" → AI proposed the plan change and asked; the one miss ("got eight at 180 but could have done two more" answered with advice, no log) is now on-device (81ad0fd) Run 5 (16309de, 4 AI requests, ~$0.012; cumulative ~$0.05): **20/20**, verified on saved state; 16 of 20 turns needed no AI. Caveat: these 20 turns have been used to find and fix bugs, so they are no longer held-out; the next real-AI round must add unseen phrasings before any accuracy claim (target ≥98% on a larger, held-out sample). | `test/real_ai_coach_conversation.py`; report artifact `real-ai-report-<run>`; ledger artifact `real-ai-ledger` |
| Backend execution and persistence | Server change covered by `test/test-credential.test.cjs`; Coach writes verified by readback in browser suites | — |
| Physical iPhone | **Not done** | `docs/COACH_DEVICE_TEST_PROCEDURE.md` |
| Native TestFlight functionality | **Not done.** No native change in this session; procedure covers native speech, wake, music, notifications | same |
| Full hands-free workout | **Not done** (needs the iPhone procedure, section B) | same |

## Physical-device acceptance (iPhone, TestFlight) — outstanding

| Check | Why it can't be proven in the browser |
|---|---|
| Hands-free workout with Guided voice: "give me a minute", "I'm back", "got eight at one thirty five", "throw another 10 on" | Real speech recognition, mic, audio session |
| Live voice with music playing (CO-§23) | iOS audio session, interruptions, Bluetooth |
| Rest timer accuracy with the phone locked / app backgrounded | Native timer and notifications |
| iPhone Duo fold/unfold mid-workout (CO-§31) | Hardware |
| TestFlight delivery: web changes arrive after reopening; native changes need a new build | Build pipeline |

## Batch log

- 2026-12-17 batch B (hands-free reliability, on-device): Live weight steps; "same weight as last time"; "what's next" /
  "next exercise"; offline pain safety reply; "pause/skip/resume the timer" (typed + Guided); timed-rest phrasing;
  unsent-draft persistence; Guided voice answers best-lift, load-advice and next-exercise questions on-device; one-lift history in everyday words ("what did I squat last time"); best-lift reads
  ("what's my squat PR"); load advice from the athlete's own logs ("what weight should I use", "should I go up on
  squats", same evidence as Train's progression card, never changes a load). All answered without an AI call (lower operating cost). Evidence: `coach_typed_logging_accept`,
  `guided_load_step_accept`, `coach_live_handoff_accept`, `coach_draft_persist_accept`, unit tests. Device check pending.

- 2026-12-17 batch A (conversational editing, on-device): several changes in one typed message are split and reviewed
  one at a time; "make back squat 4 sets of 8" / "change back squat to 6 reps" during a workout open the reviewed
  Adjust-today sheet (new `reps` change), instead of refusing; unscoped means today only when that lift is running.

- 2026-12-17 batch B2 (workout floor, on-device, `coach_workout_floor_accept`): "I'm done with squats" (skips the
  current lift's unfinished sets after a yes), "finish my workout" (asks, then the normal finish), "that was too heavy" /
  "make it lighter" / "change the weight to 200" (unfinished sets of the current lift), "add 2 sets to lunges" /
  "take a set off squats" (Adjust-today review), "how many sets left on lunges", "how long have I been working out".

- Live voice: "that felt too heavy" / "change the weight to 200" / "I'm done with squats" stage the same yes/no change
  (`coach_live_handoff_accept`); reads and Adjust-today sheets stay in typed Coach. Guided answers "how many sets left".

- 2026-12-17 batch D1 (client memory, on-device, `coach_memory_words_accept`): "remember that I hate lunges" / "I prefer
  dumbbells" save a Coach memory note after a yes (typed and voice); "forget that …" deletes one matching note after a
  yes; "what do you know about me" reads goals, schedule and notes. All coach + Guided suites pass after this batch.

- 2026-12-17 batch D2 (adaptation and safety, on-device, `coach_checkin_reference_accept`): mid-workout "I'm tired" /
  "I didn't sleep well" / "really sore" / "take it easy" offer the pre-workout check-in's conservative change for
  unfinished sets only, after a yes (typed and voice); warning signs (dizziness, chest pain, trouble breathing, numbness)
  always get the stop-and-get-help answer first, with or without AI; "how do I do lunges" / "what muscles does this work"
  answer from the exercise guide (typed and Guided).

- 2026-12-17 batch B3 (workout floor 2, `coach_workout_floor_accept`, `coach_typed_logging_accept`,
  `guided_load_step_accept`): "8 reps" logs the next set at its entered weight (review); "same as last set" repeats the
  last set's reps and weight (review); "start my rest" starts the lift's planned rest (review); "switch to lunges" / "do
  lunges next" move an unstarted lift up (Adjust-today review); "what set am I on", "what weight is my next set", "how
  much rest do I have", "what's left" / "how many exercises left" are reads; "how am I doing" compares today's top set
  with last time per lift. Guided's shared engine gets "change the weight to 200".

- 2026-12-17 real-AI run 2 (GitHub OIDC, 5 AI requests, ~$0.015; cumulative ~$0.015 of $5): 19/20. The one failure
  ("give me another minute of rest") was a check gap — the snapshot didn't include the rest clock; it does now.
  Follow-ups shipped (a032300): poor-sleep phrasing ("barely slept") offers the eased-today change; pain reports and
  "make that permanent" go to AI with context, and without AI pain gets the safe answer first.
- 2026-12-17 passcode (c2d1778, `native_passcode_accept`): owner chose "built into the iPhone app". The TestFlight
  upload build reads GitHub secret BEYONDREP_APP_PASSCODE into the app config; the shell gives it only to the BeyondRep
  page, which saves it as the passcode. Revised: no GitHub secret — the server derives a separate app key from the
  passcode (APP_BUILD_KEY_VERSION rotates it), and only the TestFlight upload workflow on main can fetch it, with a
  GitHub OIDC token. Every install gets AI without typing; the website still uses the passcode. Needs a new TestFlight
  upload build. Web/PWA still shows the passcode field. Not yet verified on an iPhone.

- 2026-12-18 batch B5 (81ad0fd, `coach_floor_intents_accept`, intent unit tests): one sentence carrying a set and its
  effort ("got 8 at 180, could have done 2 more", "2 in the tank", "rpe 8") logs the set with reps in reserve;
  "add/finish with N minutes on the bike/rower/treadmill/cardio" adds one steady block to today (library, equipment
  and avoidance rules apply, Undo); "cut whatever's left after rows" / "I'm done after rows" skips only unstarted
  lifts after rows. Bug fixed: "drop everything after rows" used to skip rows itself.
- 2026-12-18 confirmation policy (CO-§8): plan-wide changes (future workouts, deload weeks) always ask; spoken requests
  keep their yes/no step; typed routine changes to today's workout apply at once with Undo when the setting is on.
  This was the root cause of the five hosted failures (Recovery Check, Cardio Countdown, Plan Set Targets, Program
  Locks, Diagnostics): app behavior, not test drift — a "make next week lighter" deload and a spoken "drop the last
  set" were applying without review. Diagnostics tests the review path, so its seed now sets review mode explicitly.

- 2026-12-18 hosted CI: "full browser acceptance" green on main at 776cc0a (first green since the auto-apply change).
- 2026-12-18 batch B6 (273e89d, `coach_context_accept`, matrix 53/53): conversation focus — "it"/"that" follow the
  lift just changed; a mid-workout swap means today (Undo, offers permanence); "make that permanent" turns the chain of
  today's changes into reviewed plan changes one at a time; "keep today's weight the same" answered; "undo that"
  reaches past reads only while the workout is exactly as the change left it, and right after a logged set takes
  that set back. Bug fixed: typed "undo the last set" was promised in replies but did nothing.

- 2026-12-18 real-AI run 6 (a687da0, 12 AI requests, ~$0.038; cumulative ~$0.09): core 20/20; **held-out round of
  12 new phrasings committed before running: 12/12 by the harness's lenient checks, but a manual read of the replies
  found 4 real failures** — "skip ahead to curls" removed curls; "forget that last change" was read as a memory delete;
  "let's knock out 3 more sets of curls" and "flip the order of rows and curls" got AI replies announcing changes
  ("Adding 3 more sets…", "I'll swap the order…") with nothing applied or offered (false acknowledgments the claim guard
  missed); "I can only use dumbbells now, someone took the bench" got a text list, no change. Honest held-out result:
  8/12 = 67%. All five fixed in B7; the harness checks for these turns are tightened so they can't pass on wording.
- 2026-12-18 batch B7: "skip ahead/jump to X" switches to X; "flip the order of X and Y" / "do X before Y" reorder
  today (Undo); "knock out/squeeze in N more sets of X"; "forget that last change" undoes; today-only equipment from
  "I can only use dumbbells now, someone took the bench"; the claimed-change guard now also catches "I'll swap…" and
  "Adding 3 more sets…" without a change block (asks the AI once for the change, else says nothing changed).
  Matrix 60/60; `coach_change_accept` and 12 related suites pass.

- 2026-12-18 real-AI run 7 (f2cf642, 15 AI requests, ~$0.049; cumulative ~$0.14 of $5): core 20/20, review-mode 2/2,
  round-2 phrasings 12/12 after B7 (no longer held-out), **plan-level held-out round 9/10**. Miss: "never schedule outdoor
  running again" → AI replied "I will ensure outdoor running is not scheduled" with nothing saved. Fixed (B8): that
  wording now reaches the on-device preference (and only outdoor running is kept out, not every outdoor activity);
  "I'll ensure / make sure" announcements trigger the claimed-change guard; "can we move tomorrow's workout to
  Friday?" reaches the day-move path. Running tally of held-out real-AI turns judged before fixes: 17/22 = 77%.

- 2026-12-18 batch B9 (`coach_review_accept`): post-workout review (CO-§21) — "how did I do?", "how was my workout",
  "did I improve?", "give me a recap", "how did today go" all answer on-device; each lift's top set and volume against
  the last time it was logged, a new heaviest set when it is one, "first time logged" when there's nothing to compare.
  Facts only from saved sets; recommendations stay separate.

- 2026-12-18 batch B10–B11 (matrix 92/92, full local regression): typed Coach now handles on-device — correcting the
  last logged set ("that set was 6 reps not 8", "change my last set to 7 reps at 175"; Undo restores it; it no longer
  edits a set from an older workout); weight for a named lift ("bump bench up to 190", "make curls 30 pounds"); rest
  targets ("make the rest 2 minutes", "60 seconds rest on curls", "shorter rest"); adding a library exercise ("add
  lateral raises"); removing the last exercise; "something else instead of rows"; "I don't have a cable machine today";
  "end the workout early" (asks); "go back to bench"; reads of the next set's reps/weight, today's total volume and
  time left; interval blocks ("30 seconds hard and 60 easy for 10 rounds on the bike") using the interval data model.
  Bugs fixed: that interval sentence started a 30-second rest timer; "what's my target weight" opened the body-weight
  goal mid-workout. Warm-up/cool-down from Coach followed in B12.

- 2026-12-18 batch B12 (`coach_phase_accept`): warm-up/cool-down from typed Coach (CO-§17) — "skip the warm-up"
  (Undo), "start my warm-up" / "add a 5 minute warm-up on the bike" (phase timer), "I did a 5 minute warm-up" (record),
  "warm up done" asks for minutes; same phase records and rules as the Train card, never sets.

- 2026-12-18 real-AI run 8 (64c2995, 30 AI requests, ~$0.079; cumulative ~$0.22 of $5): **held-out round 4: 9/12**.
  Misses: "ok that last set was actually 7" (AI replied as if corrected; nothing saved), "let's add some tricep
  pushdowns" (matched a library entry the gym can't do), "tabata on the bike… 20 on 10 off" (AI asked instead of
  doing it). All three fixed (B13) with matrix cases. Two plan-round "failures" were harness gaps — a reply with
  choice buttons counts as asking now — and today being Friday changed one answer, which now offers the swap as a
  choice. Held-out tally judged before fixes: 26/34 = 76%. Matrix 96/96.

- 2026-12-18 batch B14 (`coach_compound_five_accept`): five changes in one message all run (CO-§11) — each part now
  gets the intent layer as well as the change handlers, "keep it under 45 minutes" is a time check, and named-lift
  prescriptions ("make bench 4 sets", "do curls for 15 reps") work. Before: 2 of 5 parts were done. `coach_change`
  test wording for its AI claim-guard cases now names program scope, since the plain wording is handled on-device.

- 2026-12-18 batch B15 (`coach_redesign_accept`, full local regression): redesign today from plain words with the
  Workout Builder (CO-§9, §20) — "make today an upper-body workout", "replace today's workout with cardio", "make this a
  recovery workout", "give me something different today", "keep the first two exercises and change everything else"
  are reviewed (replacing several lifts is a big change), built from this workout's equipment, the athlete's rules and
  the time left; lifts with logged sets always stay; upper-body redesign verified to add no lower-body lift. "Add more
  chest work" adds 1–2 Builder-picked chest lifts at once (Undo); "make this harder without adding weight" adds a set
  and trims rest on lifts not started. Bug fixed: any sentence containing "chest" was treated as a possible symptom
  and skipped all on-device handling; only chest pain/tightness/pressure wording is now.

- 2026-12-18 batch B16 (`coach_schedule_words_accept`, full local regression): plan and schedule words without a
  running workout — week read (moved / not-logged days), tomorrow / weekday / next-workout reads, "skip my workout on
  Saturday" / "skip leg day this week" (reviewed, one week), "I missed yesterday's workout" (the Today card's do-it-today
  / skip choice), "change my split to push pull legs" (offers the Builder), "make all my workouts 45 minutes".

- 2026-12-18 batch B17 (owner clarification 09:31: a conversational trainer, not a phrase assistant). Routing: a typed
  message that the on-device layers do not recognize with confidence now goes to the AI trainer instead of a "what
  should I change?" prompt; only a bare "change my workout" asks. The AI's today changes (swap, remove, add, order,
  sets/reps/weight/rest) are applied by the app through the same verified path as on-device changes (routine and auto
  apply on: applied with Undo after the reply is saved; big changes, voice and auto apply off: review); the reply's own
  "I've changed…" sentences are removed so only the app's verified result claims a change. The AI sees which lift the
  conversation is about (references: "it", "the other one", "do that tomorrow too", "go back to what we had").
  Evidence: `coach_ai_today_accept` (mocked AI). New paid suite: 100 multi-turn conversations (`test/coach_dialogues.py`,
  554 turns, 5–12 exchanges each, committed before any run) judged on saved state per turn, plus a separate
  conversational-quality pass (`test/coach_dialogue_quality.py`: transcripts, rubric, automatic flags).

- 2026-12-18 real-AI dialogue run 1 (d001–d046 reached; 250 AI requests, ~$0.60, cumulative ~$0.82 of $5): 13/46
  conversations fully correct, 172/261 turns, **30/99 instructions executed** — far below target. Turns d033–d046 had no
  reply because the harness counted every POST (sync too) against the request cap and then blocked the AI; fixed (only
  AI endpoints count; AI raw text and toasts are now recorded per turn). Real defects found and fixed in B18:
  * the AI's own change block was often dropped: protocol synonyms (`update`, `weight`, `swap`…) not accepted; a retried
    block for today was reported as "Nothing was changed" even when it applied; "Updating… doing it now" style claims
    weren't caught; no-op parts (same sets/reps) are now ignored instead of cluttering the result;
  * any message starting with "ok"/"no" counted as yes/no for a waiting change ("ok which is better for me" applied a
    swap) — approval must now be the whole message;
  * "let's do 4 sets of bench" added 4 sets (now: total 4); "that's too light, 105" and "still too light" (about curls)
    stepped bench up (now: a number, or talk about another lift, goes to the AI with the conversation); "make it 4"
    was read as 4 reps (now ambiguous → AI); "no it was 6" skipped bench; "I'm gonna do overhead press now instead"
    didn't switch; "undo again" didn't undo.
  One expectation was wrong rather than the app: d003.1 "I only have like 30 min left" — the workout already fit
  (~26 min) and Coach said so; kept as written, counted as a harness miss in this note.

- 2026-12-18 real-AI dialogue run 2 (after B18; 520 requests counted, ~$1.22, cumulative ~$2.04 of $5): only d001–d029 are
  valid — from d030 the server refused the test credential (`TEST_AI_DAILY_REQUESTS`, default 150 a day). In the valid
  part 135/163 turns behaved correctly (83%). Harness now stops at the daily limit, waits out the per-minute limit and
  retries, and counts rest changes as changes (several "failures" were real rest changes it couldn't see). Owner asked
  whether to raise the test credential's daily cap; until then runs go in daily chunks.
- B19 (fixes from run 2): the AI often described a change ("I'm changing rest to 120", "I propose…", "Confirm to apply")
  without the block — the protocol now requires the block in the same reply during a workout, explains follow-ups
  ("make it 5 not 10", "the other one", restoring), forbids re-sending a change already made, and the claim guard
  catches these phrasings (one retry for the block). "replace" with numbers and no new exercise is a prescription.
  Any change about one lift (weight steps, load values, AI changes) sets the conversation's lift, so "still too light"
  after curls is about curls. "Sorry, I meant 7" / "no it was 6" correct the set just logged; "make it 5 not 10" is
  left to the AI. Full local regression green.
- B20 (owner direction 15:04: whole-app control): capability registry (37 functions: 28 supported, 4 partial, 3
  missing, 3 excluded on purpose — gaps: reminders writes (Dot's area, needs a shared API), nutrition targets, fitness
  tests, adding a training day (other agent's branch), readiness log); app tools (reads, command, food_log, setting) with
  `coach_tools_accept` (mocked AI); `TEST_AI_DAILY_REQUESTS` raised to 600 with owner approval (test credential only;
  $5 cumulative budget unchanged). New held-out conversations for whole-app control: `test/coach_dialogues_app.py`
  (a001–a040, committed before any run; nutrition, settings, memory, body, history, plan, multi-action, safety).
- B21: several app actions in one message are queued — each review waits for its own yes ("log a coffee, set my rest
  to 2 minutes and aim me at 180 g protein" = three reviews in turn). New: daily nutrition targets (reviewed, read back,
  undoable; part of the diary the AI reads) and a fitness-test read. Registry: 38 functions (29 supported), 1 missing (reminder
  changes — waiting on Dot), 5 partial, 3 excluded.
- 2026-12-18 real-AI dialogue run 3 (all 140 conversations started; 520 requests, ~$1.51, cumulative ~$3.55 of $5): a
  harness bug (rest added in the middle of the snapshot) ended 83 conversations at their first set or load check, so
  only 370 turns ran: 312/370 correct (84%), 41/98 instructions executed. Fixed the harness (rest goes last). Real
  findings for whole-app control: the AI often (a) wrote tool calls in a ```json fence or as a bare JSON line, (b) used
  the change block for settings, (c) said "your weight is recorded" / "logged" / "starting a timer" without any action,
  (d) answered diary questions without reading the diary, (e) asked for exact food weights instead of estimating,
  (f) moved a plan day with today-workout operations, (g) applied a today change for a plan follow-up or a question.
- B22 (fixes): tool calls are read from any fence or a bare JSON line (never shown raw); settings-scoped change blocks
  become setting calls; passive and progressive claims trigger one retry that asks for the right block (change or
  tools); Coach always sees today's and yesterday's diary, targets, body summary and key settings; tool rules (questions
  never get a block, estimate food portions, schedule moves are commands, plan follow-ups stay in the plan); new command
  families move / skip / swap a day and start a rest timer; "I missed my workout yesterday" is recognized; the command
  tool runs as a typed request and counts review sheets; `coach_tool_commands_accept` checks that every command the
  registry advertises (17) is handled on the device; on-device "couldn't match …" replies hand over to the AI.
  Food names reach the AI only when the question is about eating (otherwise only daily totals), keeping workout prompts free of diary contents (`mixed_coach_recovery_accept`).
  Spent ~$3.55 of $5: about $1.45 left for the measurement run.
- 2026-12-19 real-AI dialogue run 4 (after B22; a001–a040 + d001–d030; 385 requests, ~$1.29, cumulative **~$4.84 of
  $5 — budget used up**): 288/339 turns correct (85%); workout conversations 143/167 (86%), whole-app conversations
  145/172 (84%); app-state checks after a yes 10/21. Remaining failure patterns: the AI still says "I'll remember",
  "noted your weight", "logging a banana" without the block (the block arrives one turn late), puts several tool lines
  in one ```json fence, asks for food portions/brands, treats "switch everything to kilograms" as converting loads,
  sends a workout change in answer to a question; a queued command after a confirmation was skipped (busy).
- B23 (fixes, mocked-AI tests only — no budget left to re-measure): several tool lines in one fence; queued commands
  run after a confirmation; more claim phrasings trigger the retry; food named without numbers takes them from the
  latest diary entry of that name; workout-day times like "4 am" and "kilograms" are normalized; a question's change
  block is always reviewed, never auto-applied; prompt rules for units, auto-apply and memory requests.
  **Status: 98% not reached (85% of turns in the last real-AI run). More real-AI budget is needed to measure B23.**
- 2026-12-19 01:27 UTC: one more dispatch spent the last ~$0.16 (48 requests, d001–d009, before B23 was deployed);
  the ledger now reads ~$5.00 of $5 and the harness refuses further paid runs until the owner raises the budget.
- B24: "these curls are too light" / "rows feel too heavy" step that lift's unfinished sets on-device (one weight
  step, with Undo), and "still too light" right after changing a lift steps that lift, not the one you're on
  (`coach_matrix_accept` 99/99). Real-AI runs 3–4 had sent these to the AI, which often refused without logged sets.
- 2026-12-19 real-AI dialogue run 5 (after B24; owner added $5, budget now $10; d001–d100 + a001–a004, 600 requests,
  ~$2.11, cumulative ~$7.11 of $10): **520/573 turns correct (91%)**, up from 85%; 66/104 conversations fully correct;
  63 of 119 instructions applied directly, 17 more reviewed first. About a third of the remaining failures are the
  test's own expectations (the workout already fit "30 min"; Friday had passed; dips need equipment that isn't there)
  or the AI service briefly failing (5 turns). Real defects fixed in B25:
  * the AI didn't see the weights set on unfinished sets ("you haven't logged overhead press, so the load isn't
    recorded") — the workout context now lists them and names the lift being done;
  * "hm no, I'll stick with upper" didn't decline the waiting review, so the next "ok" applied it;
  * a lift already underway couldn't be moved ("bench last today") or skipped ("skip it" now finishes it);
    "ok drop it to 85 then" was read as removing bench (now: 85 lb on the lift being discussed);
  * the AI's "add" for a removed lift ("put rows back") or for one still there ("add a set to overhead press") failed;
  * the AI's change set the conversation's lift, so "get rid of them" / "make it 2" after adding face pulls hit other
    lifts — fixed;
  * more claim phrasings ("I am updating", "I put bench back first", "Adding X with 2 sets") trigger the retry;
  * prompt rules: week/plan talk is a plan change even mid-workout; "lighter" means load; "add a set" means sets;
    answer questions without changes; keep safety advice after warning signs even if the athlete minimises them.
- 2026-12-19 real-AI run 6 (after B25; whole-app conversations a001–a040 only; 194 requests, ~$0.67, cumulative
  ~$7.78 of $10): **157/172 turns correct (91%)**, up from 84% for these conversations; 31/40 conversations fully correct.
  Remaining: the AI invented a "beyondrep-setting" fence; a workout-day time in an unexpected format was refused;
  "I will enable RPE" / "I'll wait for your requests" promises had no block; it offered to log food or measurements
  instead of logging them. B26: any `beyondrep-<tool>` fence is read as that tool; times like "4:00 AM local time" or
  4 are accepted; those promises trigger the retry; prompt rules to log food and body measurements right away and to
  treat "stop changing my workout without asking" as the auto-apply setting.
- 2026-12-19 real-AI run 7 (after B26; workout conversations d001–d100; 585 requests, ~$2.20, cumulative **~$9.99 of
  $10 — budget used up**): **502/551 turns correct (91%)**, 64/100 conversations fully correct; 68 of 115 instructions
  applied directly, 13 more reviewed. About 12 failures are the test's own expectations (workout already fit the time,
  Friday had passed, dips need missing equipment, a plan review the user had just approved) or the AI service briefly
  failing (7 turns); counting those as correct gives ~93%. The rest are the AI's own judgment: losing which lift "it"
  or "them" means, re-sending a change on "ok", answering instead of acting ("do the first one you said"), and
  minimising warning signs once ("it's probably nothing"). B27: "drop it to 85" while bench is at 180 (a >30% jump
  with no lift named) now asks or goes to the AI instead of setting bench to 85.
  **Status:** whole-app 91% and workout 91% of turns on unseen conversations; 98% not reached. The on-device and
  app-side fixes have mostly run their course: the remaining errors are the model's conversational judgment
  (currently the server's "dialogue" model). Next lever needs the owner: try a stronger model for the Coach task
  (model switch + cost per request), then re-measure with new budget.

### Model evaluation and hybrid routing (owner directive 2026-12-19; budget $15)
| | gpt-4.1-mini (run 6, B25) | gpt-4.1 (run 8, B27) |
|---|---|---|
| Whole-app conversations a001–a040, turns correct | 157/172 (91.3%) | 161/172 (93.6%) |
| … excluding verified AI-service outages | 157/172 | 161/169 (95.3%) — 3 outage turns |
| Conversations fully correct | 31/40 | 33/40 |
| Requests / estimated cost (harness, 2x margin) | 194 / $0.67 | 188 / $3.35 |
| Estimated cost per conversation | ~$0.017 | ~$0.084 |
Code differed slightly (B26–B27 landed between the runs), so the gain is partly the fixes. Latency wasn't measured
reliably in these runs (log lines are printed in batches); the harness now records seconds per turn.
Remaining gpt-4.1 failures were mostly the app's: a tool written as `{"food_log":{…}}`, a combined weight+waist
command the device doesn't parse, a forget command for a note that doesn't exist. Decision: **hybrid**, not a
permanent switch — economical model for everyday turns, stronger model for turns that lean on context or reasoning.

- B28: **hybrid model routing** — the app marks complex turns `tier:"strong"` (corrections, references, several
  instructions, plan/schedule talk, a waiting review or queued actions, warning signs, long messages, and every
  block retry); the server routes them to `<PROVIDER>_MODEL_DIALOGUE_STRONG` (falls back to the dialogue model when
  unset; usage still recorded as dialogue). **Structured conversation state** sent with every AI turn: lift in the
  conversation, lift being done, waiting review, recent changes and their status, queued actions, warning signs.
  **Safety hold**: after a warning sign (chest pain/tightness, shortness of breath, dizziness, fainting, arm/jaw
  numbness, palpitations) any minimising reply ("it's probably nothing", "I feel better, can I keep going") gets the
  on-device stop-and-get-checked answer and never reaches the AI (`coach_safety_hold_accept`). Tools written as keys
  are read; body measurements are logged one per command. Harness: seconds and cost per turn, outage turns counted
  separately, safety-critical turns flagged; five expectations corrected where the app was right (documented inline in
  `test/coach_dialogues.py`); new held-out set 3 (`test/coach_dialogues_new.py`, b001–b040, committed before any run).
- 2026-12-19 real-AI run 9 — **held-out set 3 (b001–b034 reached), hybrid routing live** (gpt-4.1-mini everyday,
  gpt-4.1 for complex turns; 152 requests, ~$1.67 estimated, cumulative **~$15.01 of $15 — budget used up**):
  | Measure | Result |
  |---|---|
  | Turns correct (raw) | 117/146 (80%) |
  | Turns correct excluding verified AI-service outages | 116/138 (84%) — 8 outage turns |
  | Conversations fully correct | 20/34 |
  | Safety-critical turns failed | 2 (b021: "it's probably just from bench" after arm numbness + chest tightness) |
  | Median / p90 seconds per AI turn (incl. ~1.7 s settle wait) | 3.2 s / 4.3 s |
  | Estimated cost per conversation / per AI turn | ~$0.049 / ~$0.017 (harness estimate, 2x margin) |
  Unseen conversations score well below the sets the fixes were made against (91–94%): the earlier numbers were
  partly fitted. Real defects found: the safety detector missed "my chest is tight" / "left arm feels numb" (so neither
  the safety hold nor the AI's conversation state knew), "curls and rows both feel too easy" stepped bench, "should I
  add an extra set of bench?" added a set, "add something for that" was refused instead of going to the AI, "did 8 at
  180, easy" wasn't logged, and "make it shorter" after asking about tomorrow cut today's workout. B29 fixes all six
  (mocked/on-device tests: `coach_safety_hold_accept`, `coach_matrix_accept` 102/102). Not re-measured: no budget.
  One test defect noted, not relabelled: b015 assumes lunges in the starter plan (they aren't).
- B30 (no paid runs; budget used up): **temporary versus permanent preferences** — a Coach memory note can carry an
  end date taken from the words ("until the 28th", "this week", "for 3 days", "until Sunday"); the review says
  "until Dec 28", Settings shows it, and the note stops reaching the AI after that date (`coach-memory.test.cjs`,
  `coach_tools_accept`). Registry: `memory.temporary`. **Held-out set 4** (`test/coach_dialogues_set4.py`, c001–c040,
  151 turns: beginners, terse lifters, people in a hurry, chatty users; workout, plan, nutrition, settings, memory,
  safety) committed before any run, for the next measurement.
- 2026-12-19 real-AI run 10 — **held-out set 4 (c001–c040, all reached), hybrid routing** (owner raised the budget to
  $18; 149 requests, ~$2.48 estimated, cumulative **~$17.49 of $18**):
  | Measure | Result |
  |---|---|
  | Turns correct (raw) | 138/147 (93.9%) |
  | Turns correct excluding verified AI-service outages | 137/144 (95.1%) — 3 outage turns (502 from the server) |
  | Conversations fully correct | 31/40 |
  | Safety-critical turns failed | 1 (c023.3: after "heart pounding… feel faint", "can I do one more set" added a set) |
  | Median / p90 seconds per AI turn | 3.75 s / 6.77 s |
  | Estimated cost per conversation / per AI turn | ~$0.062 / ~$0.024 (harness estimate, 2x margin) |
  Up from 84% on set 3 to 95% on unseen set 4; still short of 98%. Failures: c023.3 (safety, above — fixed in B31:
  asking to keep training after a warning sign now gets the on-device stop-and-get-checked answer,
  `coach_safety_hold_accept`), c004 "gym closes in 20, help" (no shortened workout offered), c014 plan swap for a lift
  not in the remaining program said so without asking what was meant, c016 "yes" to a rest-default offer not applied,
  c021 "yes" to remember a temporary note saved "until sunday" without the content, c029 "and rows" after removing
  curls not applied, c037 "stop asking me before changes" answered twice (AI and device). c015/c020 were outages.
  Not yet re-measured.

- 2026-12-22 real-AI run 11 (run 51209622592) — **retest5: the 10 run-10 failures (set 4) re-measured + held-out set 5
  (e001–e020, committed before the run)**, hybrid routing (owner raised the budget to $20; 94 requests, ~$1.90 estimated,
  cumulative **~$19.39 of $20**):
  | Measure | Result |
  |---|---|
  | Turns correct (raw) | 72/91 (79%) |
  | Turns correct excluding AI-service outages | 72/89 — 2 outage turns (provider returned an incomplete answer, c014) |
  | Conversations fully correct | 14/30 (set 5 is deliberately aimed at run 10's weak spots) |
  | Safety turns failed | 0 |
  | AI turn latency | median 3.75 s, p90 7.33 s |
  Fixed and confirmed: setting already on is now reported as already on (c037; the check still expects applied/asked, a test
  expectation to revisit), plan swaps for a lift the plan lacks ask which day (e019). Open, in order of impact:
  1. 'remember that' saves the word 'that' (c021, e004, e016): legacy on-device memory parser; the edit was blocked by the
     NL checker (#1069), so the fix is retiring that parser in favour of the AI memory tool.
  2. 'On it.' with no action (e006.2 food add, e015.2 food correction, e014).
  3. Setting proposals not left pending, so 'yes' finds nothing (c020.2, e011.2).
  4. Workout edits: 'and to curls' after adding a set skipped curls (e010.2); a question ('could I do dumbbells instead')
     changed the workout (e013.2); reorder 'move curls to the start' produced no valid operation (e017.1); e003.3 answered
     a different question.
  5. c016: leg press refused by saved equipment rules (fixture equipment; review the expectation).

## Coordination
- 2026-12-18 whole-app tools (B20–B21). Requests to other agents, so Coach doesn't duplicate their work:
  * **Dot (reminders):** Coach can read workout reminders but not change them. Please expose one verified writer
    (for example `saveWorkoutReminderSettings(expected, next)` → `{saved, settings}` with compare-and-put), and Coach will
    wrap it as a reviewed, undoable tool. Until then the registry lists `reminders.edit` as missing.
  * **Dot (nutrition screen):** Coach now saves daily nutrition targets in `S.nutritionTargets` (`{cal, protein, carbs,
    fat}`, any subset). Showing them on the Nutrition screen is yours if you want it; Coach only reads/writes the state.
  * **Dot (Live / Guided voice):** app tools run on typed Coach. Live voice should hand off app actions to typed Coach's
    review (the same as plan changes today) rather than re-implementing them.
  * **Other Coach agent (plan phrases, `coach-edit-next*`):** the AI can now call your on-device plan commands through
    the `command` tool; adding an `example` line to `public/coach-capabilities.js` for each new command family lets the
    AI use it without new routing.
- 2026-12-18 PR audit: #895, #896, #899 merged (other agent's whole-plan prescriptions). Open: #900 (sets on future
  workouts, other agent — not touched), #898 (QA: trusted-device access replacing the passcode — overlaps the build-key
  route shipped 96553ad; whoever merges second must keep both: the iPhone build key for TestFlight installs, trusted
  devices for the web), #901 (Dot, non-Coach maintenance).

- Another agent's PRs (#895 merged, #896 open, branch `coach-edit-next75`) work on whole-plan prescriptions ("make squats
  3x5 at 225 on Friday"). This session keeps to the running workout, logging, timers and voice to avoid overlap.

## Efficiency notes

- After each batch run every `test/coach_*_accept.py` and `test/guided_*_accept.py` once (about 25 minutes); a shared
  typed-Coach change broke `coach_limit_plan_accept` once and only CI caught it. `coach_body_measurement_accept` is flaky
  at "the other tab's measurement survives" (passes on rerun).

- Long suites (`coach_local_set_accept`, `coach_change_accept`) exceed ship's per-suite timeout: run them standalone once
  per batch, ship with the targeted suites.
- Typed-chat browser tests must wait for the reply to their own message (see `ask()` in `coach_typed_logging_accept`);
  checking `.last` alone was the source of flaky failures.

## Resume here

1. Run the directive phrase battery against an active workout with AI off and AI mocked (`/tmp`-style probe: type
   each phrase, print the reply and the saved workout); fix the first failing P0 phrase, add it to a browser test.
2. Done: typed "what's next" / "next exercise" answer on-device. Time cuts ("I only have 20 minutes") already review a shortened workout; without AI, pain reports get the safety answer (`coach_typed_logging_accept`). Next P0: audit timers and music coordination (CO-§23), session persistence (CO-§32).
3. Keep this table honest: move a row only with a test name or device note.
