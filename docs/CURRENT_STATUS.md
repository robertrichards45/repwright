# BeyondRep — current status

The consolidated status is maintained in [`BEYONDREP_MASTER_CONTEXT.md`](BEYONDREP_MASTER_CONTEXT.md).

- Local HEAD: `3d94364eddf92d1c04dfe9f3616135a753decaa9` (2026-12-20, Coach voice/personality overhaul).
- Working tree: preserve the modified `AGENTS.md`, the untracked owner/audit documentation and the current regression-pass edits in `public/` and `test/`; no commit or deployment was made by this pass.
- Direct preflight: `npm test` = **1,371 total / 1,368 pass / 1 fail / 2 skipped**. The failure is the stale exercise-art register. `node scripts/check-ios-bridge.cjs` = **95/95 pass**, source-only.
- Live health is healthy but serves commit `1374434` and web build `5bd2b1db3bd3ec73`, not local HEAD.
- TestFlight/store evidence is internally inconsistent and physical acceptance is incomplete. Commercial release remains **NO-GO**.
- 2026-12-21 regression pass: focused interval/review/warm-up/live-Coach tests pass 122/122, Guided/dispatcher tests pass 119/119, and the expanded combined focus suite passes 241/241. Source fixes now attach finish-time Watch samples before recap/review, release music-sheet async work on every Done/route dismissal, and preserve queued reviews during HR enrichment. Apple Health heart-rate acceptance passed; Watch/Health simulation now passes, including per-set averages and phone-save handoff. Local music acceptance passed its completed reported scenarios against port 3187; the long browser run was stopped after the passing portion, so native/device behavior remains open. See `BEYONDREP_MASTER_CONTEXT.md` for the exact unresolved list and evidence limits.

- 2026-12-23 Watch improvement pass: interval payloads now carry a bounded work/recovery phase, countdown deadline and round counter; the Watch renders a compact interval countdown, durable Watch HR batches are queued for delayed iPhone delivery, and workout controls expose a small sync-status sheet. Automated evidence: `npm test` **1,651 passed / 0 failed / 0 skipped** and the focused Watch suite **61 passed / 0 failed / 0 skipped**. Swift compilation and paired Apple Watch/TestFlight acceptance remain unverified from this Windows checkout; this is source and fixture evidence only.

- 2026-12-24 independent-audit verification: account entitlement reads and StoreKit verification now derive `acct_<id>` for signed-in accounts, matching deletion purge; Apple verification defaults to the shipped bundle ID; original-transaction revocations revoke renewal grants; StoreKit native events are flat and advertise `storeKit`; Coach warm-up/cool-down and next/previous exercise actions now perform verified writes or return an explicit failure; rate limiting no longer trusts client-supplied forwarded IPs unless `RW_TRUST_PROXY=1`. The seven previously unwired tests were refreshed or validated and added to `npm test`; final evidence is **1,675 passed / 0 failed / 0 skipped**. No commit or deployment was made.

- 2026-12-24 repair follow-up: automatic recovery now uses the app's canonical wake/music diagnostic codes, runs locally even when anonymous diagnostics are disabled, and records the incident code that a recovery actually repaired. Resolved incidents and completed repair jobs no longer remain in the active Owner Center queue, while historical evidence is retained. Final local evidence is **1,676 passed / 0 failed / 0 skipped**; no commit or deployment was made.

- 2026-12-24 AI personality/voice pass: all 11 personalities now share a structured context/emotion layer with safety overrides; the voice path has optional provider-neutral ElevenLabs streaming preparation, server-only credentials, mapped IDs, cache-safe descriptors, abort handling, character usage metering, configurable daily/monthly caps and OpenAI fallback. Standard diagnostics carry only allowlisted voice metadata; the optional local Coach transcript trace is AES-GCM sealed before IndexedDB storage; a structured problem-report tool opens a reviewed draft without automatic private upload. Final evidence is **1,683 passed / 0 failed / 0 skipped**; focused personality/provider/diagnostics/tool evidence is **41 passed / 0 failed / 0 skipped**. Physical/device/provider validation remains required; no commit or deployment was made.

- 2026-12-24 autonomous Coach verification: the active `main` checkout at `231d7cf5` passed the complete suite again (**1,683 passed / 0 failed / 0 skipped**), the authenticated real-AI multi-turn acceptance plus priority Coach/action/recovery suites passed **34/34**, the NL architecture scanner reported compliant with no new findings, and the iOS bridge source check passed **95/95**. Read-only Railway health now serves commit `231d7cf` with OpenAI active and `aiPaused:false`; no TestFlight build or physical-device acceptance was performed.

- 2026-12-24 P0 autonomous-intelligence pass: added a restart-safe durable Coach-quality worker, AI-generated virtual-customer/follow-up adapter, independent evaluator contract, capability-gap root-cause taxonomy, bounded quality/frustration/cost metrics, consent-gated production quality events, Owner Center run/pause/resume/configure controls, and isolated repair-pipeline routing. Focused operational evidence is **5/5** and the full suite is **1,683/1,683 with no skips**. One bounded live OpenAI probe completed with a distinct evaluator at estimated `$0.0008275`; distinct customer-model probes returned incomplete/rejected responses, so permanent scheduling remains fail-closed pending owner model configuration. See `AUTONOMOUS_COACH_OPERATIONS.md`.

- 2026-12-24 P0 follow-up: malformed or incomplete customer, Coach, evaluator, and follow-up output now blocks a run instead of escaping as a false success; transient provider incompletes receive one bounded retry. Focused autonomous evidence is **6/6**, and the full suite remains **1,683/1,683 with no skips**. A live two-turn run completed using distinct customer/evaluator `gpt-4.1-mini` and Coach `gpt-4.1` at estimated `$0.0020695`; the durable loop recorded one transient blocked attempt and then a successful persisted run. The code is not deployed or enabled in Railway by this pass.

- 2026-12-24 test integration: the autonomous suite now runs automatically as `npm test`'s pretest gate. The latest standard run completed **6 autonomous + 1,683 product tests = 1,689 passed, 0 failed, 0 skipped**.

- 2026-12-24 ElevenLabs integration verification: official CLI onboarding completed through the browser-approved flow; the owner voice inventory returned all **9/9** custom voices and was mapped to the BeyondRep voice personalities, including Comedy Coach. The server adapter generated valid `eleven_v4` streaming audio for **9/9** mapped voices (in-memory verification; no audio files retained). Railway production variables and the API credential were configured without exposing the credential. No native iOS/Watch change was required, so no new TestFlight build is needed for this server/public-JavaScript release. Full regression and deployment verification remain the final gates for this working tree.

- 2026-12-24 production activation: `main` commit `f9c90fe` is pushed and Railway deployment `ec3d271a-bace-4b14-a26a-c6df487fefd9` completed successfully. Live `/api/health` reports `voiceProvider: elevenlabs`, `voiceFallbackReason: null`, `commit: f9c90fe`, and autonomous Coach `enabled: true` with independent models configured. The first scheduled autonomous cycle is fail-closed as `blocked` after incomplete model output; no false success or production mutation occurred. Automatic repair findings remain queued behind the existing approval-gated dispatch boundary. The final local gate is **1,690 passed / 0 failed / 0 skipped** (6 autonomous + 1,684 product tests).

- 2026-12-25 P0 stabilization & release reconciliation (`main` at `d732ccad` + active PRs `#1215`, `#1216`, `#1218`, `#1219`, and `antigravity/p0-nutrition-gym-watch-fixes`):
  - **PR `#1214` (merged to `main` as `d732ccad`, live on Railway):** Fixed `COACH_READS.history` and `COACH_READS.exercise` to preserve running/cardio `min`, `dist`, `hr`, and `rpe`; closed 19 `[Owner Issue] Coach capability gap` issues.
  - **Open PRs passing triggered CI (blocked solely on `main` branch-protection requiring `webkit` even when `public/**` is unchanged):** `#1215` (proxy IP rate-limit + CRLF-safe art register + non-blocking `AGENTS.md`: `regression`, `acceptance`, `nl-architecture` all green), `#1216` (login brute-force throttle: `regression`, `acceptance`, `nl-architecture` all green), `#1218` (Mac runner retry workflow: `nl-architecture` green), `#1219` (`guided_workout_phases_accept` race fix: `regression`, `nl-architecture` green, `acceptance` running).
  - **`antigravity/p0-nutrition-gym-watch-fixes` (this branch):**
    1. Fixed `autonomous-virtual-customers.js` and `autonomous-coach-loop.js` so non-nutrition conversations allow `null` (not applicable) instead of forcing `0` and dragging `nutritionIntelligence` down to `0.2365` (12/12 `test/autonomous-coach-loop.test.cjs` pass).
    2. Fixed Watch HealthKit ownership (`watchOwned: true` persisted on `ACTIVE` in `startWorkoutFromWatch` and `applyWatchAction`, checked in `saveWorkoutToHealth`) so Watch-started/controlled workouts defer HealthKit save even when the iPhone was locked without `watchHr` (10/10 `test/watch-architecture-e2e.test.cjs` pass).
    3. Verified local `npm test`: **12/12 autonomous + 1,707/1,708 product** (only Windows failure is CRLF `docs/EXERCISE_DEMO_COVERAGE.md` check already fixed in `#1215`), `release-gate.cjs` (`ok: true`), `check-ios-bridge.cjs` (`95/95`), and `nl-architecture/check.cjs` (`1,474 legacy, 0 new`).
  - **Remaining external/owner blockers:** `#1187` (`GH_REPAIR_TOKEN` secret in GitHub Actions), `#1019` (physical iPhone/Watch/StoreKit acceptance + Railway/ASC env/agreement config), and merging `#1215`/`#1216`/`#1218`/`#1219` past the `webkit` path-filter branch-protection rule.

- 2026-12-28 Coach-first pass (branch `claude/coach-first`, stacked on `#1280`; not merged): complete Coach instructions reach the AI (previously cut at 20,000 of about 34,000 characters), superset/circuit/per-set/tempo structures in plan create and edit, one-exercise and one-section edits, multi-round reads, typed-call recovery, batch steps that survive confirmations with a closing summary, whole-history read. Evidence is a mocked AI in a real browser plus unit tests; no real-AI or physical-iPhone run yet. Supersedes the one-round typed repair in `#1231`.
- 2026-12-28 Coach-first real-AI pass (same branch; not merged): 14 of 14 typed and 9 of 10 voice requests in the last run, judged from saved data (docs/COACH_FIRST_REAL_AI.md). Fixed on the way: long requests that vanished (an on-device reader crashed; this is also in production), tools sent as strict forms so blanks were read as instructions, a named day ignored by swaps, voice dropping later parts of a request while saying they were saved, settings that could not be confirmed by voice. Real phone voice is not tested.
- 2026-12-26 independent native notification stabilization (candidate based on `6add238e`, not deployed): reproduced late rest scheduling after cancel/restart, deadline drift during permission/speech preparation, failed native cancellation, overlapping schedule edits, false reminder success after OS failures, and missing failure receipts. Rest scheduling now uses a generation fence, preserves its original deadline, bounds speech preparation and serializes OS mutations without blocking cancel on speech. Reminder scheduling serializes replacements, skips superseded queued work and returns explicit failures for OS inventory, cancellation or permission errors. Existing audio/reminder/wake suites: **61/61 passed**, including 100 start/cancel cycles and 25 rapid reminder changes; combined locally with the green audio-route PR #1239: **62/62 passed**. These are executable simulated native API tests, not iPhone/Watch certification. A matching signed TestFlight candidate and physical notification, Bluetooth/music, screen-lock and timer acceptance remain required. No paid AI calls, production changes or new product features.
- 2026-12-26 Coach chat persistence follow-up. A delayed device write could erase a newer transcript or approval card. In a controlled overlap, only 1 of 32 messages survived on the original code. The repair preserves all 32 in order with two storage commits, verifies account ownership, and keeps later status updates queued separately. Typed follow-ups wait for the local receipt before comparing against other windows. A five-second storage preflight deadline restores the draft without calling the AI provider. Synthetic local coverage only. Hosted CI, deployment and physical-device acceptance remain separate.

- 2026-12-26 Coach follow-up verification. Typed corrections now carry the current turn's device read forward. Watch relays stop at failed or missing receipts, report unattempted steps within the existing three-action limit and recheck account scope after asynchronous reads and saves. A new watch request and a follow-up after a read cannot claim a dropped change succeeded using the model's own text in place of a tool receipt. All 88 focused local checks passed. Physical Watch and real-provider behavior remain open.
## 2026-12-27 · Coach scheduling and Support triage candidate

- A one-time move from today to a weekday across a week boundary now opens the existing dated review for the upcoming day. Occupied destinations remain protected.
- The shared schedule tool can propose a makeup for a missed session or one missed exercise. A named source uses the previous weekday or an explicit date. Without a source it searches the previous seven training days. Automatic scheduling checks today and the following six days. A single unnamed exercise requires unambiguous evidence from a partially logged session. The original log stays intact.
- Auto Repair shows recent reports awaiting owner review. In Support, choose Review for repair and write a separate reproduction. Confirming queues a job for normal triage and dispatch. Support text and diagnostics stay private. Keep the ticket open until independently verified.
- Local tests cover the tool executor with simulated storage, owner HTTP authorization, queue persistence and mock dispatch. Live model choice, device behavior, remote dispatch and deployment remain unverified.

### PR #1256 browser follow-up

- The first full browser run reported an oversized Coach request and a 16-week phase list on the second, 24-week build. Four other workflows passed.
- Prioritize pending approvals, queue status and warning context before large workout records. Limit optional example names and older turns while retaining the current question and latest tool exchange. Server limits remain unchanged.
- Validate generated week coverage before saving. Verify preview length and the newly activated ID before asserting saved weeks, phase labels and exercise identity. Browser confirmation pending.

### Missed workout review follow-up · 2026-12-27

- All five GitHub workflows passed on #1256 at 4604a0c1. This follow-up builds on that branch.
- Coach and Today dismiss only the displayed workout, retaining earlier choices. The transaction checks the program, training date, active workout and completed sessions. Moved and rest dates stay out of missed reminders.
- Coach offers the existing open-day review from the missed workout prompt, checks a finished session today when identifying an unnamed missed lift, and waits for an exact workout readback before announcing a start. A pending check-in remains pending.
- Local tests exercise the app handlers and simulated database transactions. Device, live model and deployment verification are outstanding.

### Missed-workout start safety · PR #1262 follow-up

- Missed-workout buttons carry the originating question ID. An expired, replaced or repeated tap cannot be interpreted as a new Coach request.
- Starts from a missed-workout prompt or the Today reminder now use the scheduled start transaction. A different program, changed schedule, completed occurrence or competing workout blocks the write even if the check-in sheet was already open.
- Local tests cover duplicate taps, stale questions and competing writes using simulated IndexedDB requests. Full browser and WebKit checks for this change still require a pull request targeting main.

### 2026-12-27 — Coach missed exercise review (PR #1262)

- The scheduling tool checks saved replacement exercises and session swap records before proposing a makeup. An unverified swap keeps the original out of the proposal without claiming the replacement was completed.
- Coach excludes makeups already scheduled for that source date when selecting the remaining lift. If the saved exercises have no identifiable link to the current prescription, Coach asks which movement was missed.
- The 34 plan-editor tests passed in America/New_York, America/Los_Angeles and Pacific/Auckland. Coverage includes late replacement records during review. Live-model and physical device behavior remain unverified.

### 2026-12-27 — Preserve makeup history (PR #1262)

- Scheduled starts copy the original date and exercise ID into the workout. Coach checks same-program records during review and again at write time, even after a calendar edit. A saved full makeup also suppresses the original missed-day reminder. Existing history without this link is left unchanged.
- When the workout saved unfinished exercise names, Coach uses those names and explicit skips to identify the remaining movement. Conflicting records require clarification.
- All 39 plan-editor tests passed separately in America/New_York, America/Los_Angeles and Pacific/Auckland. These are local checks with simulated storage and UI.

### 2026-12-27 — Retry missed makeups and isolate automatic approvals (PR #1262)

- Coach can propose a new free date for a missed makeup, including just the remaining lift after a partial workout. The review keeps the earlier days intact, rechecks their history during approval and verifies the saved source date and exercise. A conflicting late log blocks the retry.
- An automatic routine change now confirms only its own review ID and handler. A pending plan review cannot inherit the automatic confirmation while chat persistence yields. Cancellation is covered.
- Local simulations include 45 plan-editor tests in three time zones and 500 interleaved routine/review scenarios. No physical device, live model or deployment verification is implied.

### 2026-12-27 — Multi-step Coach confirmations (PR #1262)

- Canceling the current review clears queued tool actions and offline follow-ups. Duplicate taps no longer advance the sequence. Refused unified actions and unverified confirmations stop dependent steps.
- Program readback uses the time left in the confirmation deadline. Another confirmation cannot start while verification is outstanding. A timed-out readback stays unverified, even if the database later returns the expected plan.
- When an old batch expires, new requests keep their place behind an active write and stale queued steps are discarded with a notice.
- Local checks include seven new lifecycle tests and a separate simulated run of 500 batches with 14,550 requested steps, including deliberate cancellations, readback failures and duplicate confirmations. This exercised the queue with stubbed tool outcomes, without real user data or paid models.

### 2026-12-27 — Requests received during a Coach save or Undo (PR #1262)

- New queued requests wait for the save or Undo that received them. Successful completion releases them in order. Failed verification removes waiting requests with a notice so they cannot run on a later turn.
- While a timed-out write is still settling, Coach declines new queued actions and Undo without storing them for replay. Queue ownership is set before asynchronous capacity warnings.
- Five lifecycle tests cover these paths. An additional local simulation covered 500 overlapping batches with 30,800 requested steps, including failed saves, failed undos and requests over the 128-action limit. The simulation used stubbed tools and storage.

### 2026-12-27 — Failed review dependencies and direct confirmation (PR #1262)

- Bind existing queued actions to the confirmation before starting the write. A generic failure, safety refusal or failed verification clears dependent online and offline actions even on direct confirmation. Successful direct confirmation resumes the waiting tool queue.
- Two new lifecycle regression tests reproduced both failures before the repair. Focused lifecycle, tool execution, plan editor and architecture tests passed 113/113. Natural-language architecture compliance passed. Live-model and physical-device acceptance remain open.
