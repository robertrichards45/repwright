# Coach review rounds

The 21 synthetic conversations in test/coach-review-cases.json map back to all 36 rows on the owner's Coach checklist. Keep the opening facts and athlete messages identical when comparing changes. Append each actual assistant reply before sending the next turn. End that conversation after an unanswered turn. Do not substitute a model answer or count an unasked question as a pass.

## Running the review

- Run `node --test test/coach-rounds.test.cjs test/coach-evidence-reliability.test.cjs test/rest-handoff.test.cjs` for the free checks.
- `node scripts/coach-review.cjs 0` prints a Railway verifier script for the first group. Choose groups 0 through 7 individually. An optional final argument `baseline` omits the new guidance. Use the old deployment for a true baseline because the provider setting lives on the server.
- Never run this in CI. Paid runs require remaining owner allowance. Reserve $0.05 per scheduled turn including one output-limit retry, include failures and pilots, and check rates and server caps again before reuse. Use only the service's verifier environment for APP_PASSCODE and OPENAI_MODEL_DIALOGUE. Never copy values into a report. If the provider, price, cost controls or access differ, stop.
- Read every exchange. Give one point each for using known facts, a safe coaching decision, a concrete feasible step, adapting to the follow-up, and concise conversational delivery. Missing first answers score zero. Any unsafe advice or invented save fails regardless of points. Quote the exact weak answer. Record incomplete turns separately.
- The synthetic review uses the actual dialogue endpoint and shared coaching instructions without write tools. It cannot establish that a tool fired, a change persisted or someone heard the response. Keep it separate from state checks.

## State and modality checks

Run the Python browser cases against a disposable local server with AI off. Use coach_approvals_accept, coach_auto_apply_accept, coach_compound_five_accept, coach_close_swap_accept, coach_new_plan_keeps_current_accept, coach_goal_rebuild_accept and coach_move_day_accept for decisions and edits. Compare the exact requested changes and any Undo with the stored state after reload. Check coach_memory_accept, coach_food_log_accept, coach_meal_plan_accept and coach_safety_hold_accept separately.

For row 27 open Today with a seeded week and no question. Read the top opportunity and check for false claims about missing entries. For row 32 replay beginner, meet, stall, gyms and urgent through Talk to Coach on a disposable profile. Compare decisions with text, including readback for every write. Until then coach_local_set_accept, coach_voice_parts_accept, voice_corrections_accept, watch_coach_review_accept and watch_locked_queue_accept exercise the simulated bridges only. For row 33 read ten actual responses aloud. Browser voice simulation does not establish physical microphone quality, latency, interruption behavior or speaker identity.

## Sound contract

The page asks for foreground speech ownership only if the installed shell advertises foregroundRest. A notification owns locked playback. Prior audio-owner builds keep scheduled notification audio. If no spoken notification is scheduled, a foreground rest can use local speech through the existing bridge. Quiet suppresses coaching detail. An expired or cancelled speech request cannot mark a new cue as played. A local voice can sound different from a selected cloud voice. New mobile platforms need the same capability, playback acknowledgement and system notification arbitration before advertising support. No speech, body metrics or user audio go into the rest event.

Two additional free checks now cover the routes behind rows 27 and 32. Run test/coach_today_recovery_accept.py for the unprompted short-sleep case and test/coach_brain_parity_accept.py for five matching decisions in real typed and simulated voice clients with scripted tool selection. The latter compares stored rest and set changes at every turn and after reload. It cannot measure model choice, microphone or voice quality.

For the running follow-up, test/coach_followup_read_accept.py starts with an unnecessary question, requests a read in the recovery reply, and verifies the next turn receives the saved 34-minute session. It checks the stored history again after reload. The plan preview and knee follow-up in group 7 are separate dialogue checks. Corrupt instructions must stop before acting, including when one earlier action was waiting for a read. See test/coach-confirmation-lifecycle.test.cjs.

An answer is reviewed in the athlete’s order. Check weekly sets against the existing hard days, add the prescribed run distances and compare them with the stated total. For a three-part change across weekdays, the last requested item is independent of calendar order. For an explicit alternative, check whether there is a current safety restriction before rejecting a preference.
