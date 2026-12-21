# BeyondRep — AI Coach Capability Verification Matrix

**Baseline Commit:** `1403e687` + `forOther` assumption transparency & matrix verification  
**Lifecycle Standard:** `Understand → Plan → Validate → Execute → Verify → Respond → Remember → Recover`

---

## 1. Unified Tool Verification Matrix (20 / 20 Tools)

| # | Tool Name | Executor (`app.js`) | Schema & Bounds (`coach-unified-tools.js`) | State Persistence & Readback | Typed & Voice Parity | Automated Verification |
|---:|---|---|---|---|---|---|
| 1 | `beyondrep_read` | `c.tool === "read"` | `kind` enum (`READ_KINDS`: plan, history, PRs, nutrition, restaurants, body, memory, guides, settings, fitness tests, reminders), optional `args` | Read-only from `PROGS`, `S`, `SESS`, `RWDB` | Yes | `coach-unified-architecture.test.cjs`, `coach-capability-matrix.test.cjs` |
| 2 | `beyondrep_timer` | `c.tool === "timer"` | `action` enum (`start`, `pause`, `resume`, `skip`, `adjust`, `status`), `seconds` 5..3600 | Updates `restEnd` + native reminder sync + `render()` | Yes | `coach-unified-architecture.test.cjs`, `coach-capability-matrix.test.cjs` |
| 3 | `beyondrep_workout` | `c.tool === "workout"` | `action` enum (`start`, `pause`, `resume`, `complete`, `cancel`), `reason` | Updates `ACTIVE` + `RWDB` + `pushWatchSummary()` | Yes (destructive confirm on cancel) | `coach-capability-matrix.test.cjs` |
| 4 | `beyondrep_navigate` | `c.tool === "navigate"` | `screen` enum (`today`, `train`, `plan`, `coach`, `nutrition`, `body`, `learn`, `settings`, `help`, `owner`), `tab` | Calls `go(screen)` + renders target view | Yes | `coach-capability-matrix.test.cjs` |
| 5 | `beyondrep_music` | `c.tool === "music"` | `action` enum (`play`, `pause`, `next`, `previous`, `status`, `duck`, `restore`) | Controls `musicPlayer` / native music bridge + `RWCoachAudioSession` | Yes | `coach-capability-matrix.test.cjs`, `workout-audio.test.cjs` |
| 6 | `beyondrep_memory` | `c.tool === "memory"` | `action` (`save`, `forget`, `list`), `text` (1..240), `until` (`YYYY-MM-DD`), `category` | Persists via `RWCoachMemory` + `RWDB.put("kv", "coachMemory")` | Yes | `coach-persistent-memory.test.cjs`, `coach-capability-matrix.test.cjs` |
| 7 | `beyondrep_hydration` | `c.tool === "hydration"` | `action` (`log`, `status`, `goal`), `amount` (1..5000), `unit` (`oz`, `ml`) | Persists hydration log in `RWDB` + readback verify | Yes | `hydration.test.cjs`, `coach-capability-matrix.test.cjs` |
| 8 | `beyondrep_reminders` | `c.tool === "reminders"` | `action`, `start`/`end` (`HH:MM`), `days` (`0..6`) | Persists reminder state + native schedule sync | Yes | `workout-reminders.test.cjs`, `coach-capability-matrix.test.cjs` |
| 9 | `beyondrep_gym` | `c.tool === "gym"` | `action` (`list`, `switch`, `status`), `gymName` | Switches active gym equipment profile in `S.profile` + `saveState()` | Yes | `named-gym-profiles.test.cjs`, `coach-capability-matrix.test.cjs` |
| 10 | `beyondrep_autonomy` | `c.tool === "autonomy"` | `action` (`get`, `set`), `level` (`recommend`, `adaptive`, `advanced`) | Persists `S.settings.coachAutonomy` + `saveState()` | Yes | `coach-capability-matrix.test.cjs` |
| 11 | `beyondrep_body` | `c.tool === "body"` | `action` (`log`, `status`), `metric` (`weight`, `waist`, `bodyfat`), bounded values | Persists measurement in `RWDB` + `render()` | Yes | `body-measurements.test.cjs`, `coach-capability-matrix.test.cjs` |
| 12 | `beyondrep_workout_edit` | `c.tool === "workout_edit"` | `scope` (`today`, `tomorrow`, `week`, `phase`, `program`), optional `programName`/`programId`, `operations` (1..25) | Routes through `offerActiveP` / `coachCloudPlanChange` / `compareAndPutProgram` + readback verify + `PROGS` & `render()` sync | Yes (review + confirm) | `coach-workout-consistency.test.cjs`, `coach-program-build-and-speech.test.cjs`, `coach-capability-matrix.test.cjs` |
| 13 | `beyondrep_program_build` | `c.tool === "program_build"` | Real Builder enums (`goal`, `split`, `experience`, `equipment`, `limitations`), `forOther`, `forPerson`, `name`, `weeks` (1..52), `daysPerWeek` (1..7), `sessionMinutes` (10..120) | Routes via `coachNewPlanFields` -> `coachNewPlanReview` (explicit `Assumed defaults` row) -> `openCoachBuilder` -> `generatePlan` -> `saveProgram` (`forOther` never overwrites active plan) | Yes (preview + save) | `coach-program-build-and-speech.test.cjs`, `coach-capability-matrix.test.cjs` |
| 14 | `beyondrep_schedule` | `c.tool === "schedule"` | `action` (`move_day`, `skip_day`, `swap_days`, `add_day`, `rename_day`, `training_days`, `rest_days`, `shift_days`, `deload`, `missed`), `scope`, `fromDay`, `toDay` | Routes through `RWCoachActions.resolveScheduleOp` + `coachRunScheduleRoute` + `compareAndPutProgram` + `dayHasWork` pruning | Yes (review + confirm) | `coach-day-removal.test.cjs`, `coach-workout-consistency.test.cjs`, `workout-awareness.test.cjs` |
| 14b | `beyondrep_plan_edit` | `c.tool === "plan_edit"` → `coachPlanEdit` | `scope` (week/phase/program, required), `days[]` (`day`, `mode` replace/append, `rest`, `name`, `items[]` with library `exercise`, `kind`, `sets`, `reps`, `minutes`, `count`, `load`, `weight`, `unit`, `rest`, `note`), `programName`; unknown fields rejected, never dropped | `RWCoachActions.planEdit` (whole edit or nothing; untouched days and past weeks unchanged; kept exercises keep loads/rest/notes) → review → `coachProgramWrite` (revision snapshot, locks, compare-and-put, read-back) → per-day `scheduledDayFor` read-back → undo | Same native registry for typed chat and Live Voice | `test/coach-plan-editor.test.cjs` (owner five-day + Saturday cardio, week/phase/program, replace/append/rest, atomic rejection, 300 generated edits, real executor), `coach-owner-acceptance-scenarios` A and L through the real write |
| 15 | `beyondrep_set` | `c.tool === "set"` | `action` (`log`, `correct`, `skip`), `exercise`, `setNumber`, `reps`, `weight`, `unit`, `rpe` | Updates `ACTIVE` / `SESS` + verified `RWDB` save | Yes | `coach-tool-execution.test.cjs`, `coach-capability-matrix.test.cjs` |
| 16 | `beyondrep_nutrition` | `c.tool === "nutrition"` | `action` (`log`, `summary`, `goal`, `delete`), `calories`, `protein`, `carbs`, `fat`, `mealName` | Updates `meals` store in `RWDB` + readback verify | Yes | `nutrition-core.test.cjs`, `coach-capability-matrix.test.cjs` |
| 17 | `beyondrep_profile` | `c.tool === "profile"` | `action` (`get`, `update`), `daysPerWeek`, `sessionMin`, `equipment`, `limitations`, `units` | Updates `S.profile` / `S.settings` + `saveState()` | Yes | `fitness-profile.test.cjs`, `coach-capability-matrix.test.cjs` |
| 18 | `beyondrep_owner_dev` | `c.tool === "owner_dev"` | `action` (`report_bug`, `request_feature`, `status`, `approve`, `reject`, `pause`, `resume`), server-enforced owner auth | Routes through authenticated `/api/owner/*` endpoints; ordinary customers rejected server-side | Yes (owner-only) | `owner-voice-dev.test.cjs` |
| 19 | `beyondrep_batch` | `c.tool === "batch"` | `steps` array (1..10 validated sub-tool calls, no nested batch) | Executes sequential validated sub-calls with atomic/per-step result reporting | Yes | `large-scale-coach-editing.test.cjs`, `coach-capability-matrix.test.cjs` |

---

## 2. Application Features Assessed for Future Coach Expansion

| Feature | Current Coach Support | Assessment |
|---|---|---|
| Switching / activating a saved program (`switch_program`) | Supported via `coachCloudChange` (`undo` / `switch_program`) and `workout_edit` `programName` targeting | **Covered.** Keeps `forOther` plans non-active by default unless explicitly activated. |
| Fitness Tests & Readiness Check-ins | Read via `beyondrep_read` (`records`, `profile`) | Candidate for a future `beyondrep_fitness_test` tool if conversational test intake is prioritized post-stabilization. |
| Owner Center Diagnostics & Backups | `beyondrep_owner_dev` handles bug reports, feature requests, status, and approvals | **Covered** with server-side owner authorization. |
