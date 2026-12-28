# BeyondRep — AI Coach Architectural Contract

**Effective:** 2026-12-21  
**Applies to:** All coding agents and contributors modifying BeyondRep (`public/coach-unified-tools.js`, `public/app.js`, `public/live-coach.js`, `public/guided-coach.js`, `public/premium.js`, `server.js`).

## 1. Required Execution Lifecycle
Every authorized user-facing capability must follow:
`User Input → Conversational Understanding → Context & Memory Resolution → Capability Discovery → Structured Action Planning → Target Resource Resolution → Validation → Preview & Confirmation → Transactional Execution → Persistence → Independent State Verification → UI Synchronization → User Response → Memory Update → Diagnostic Recording`

## 2. Non-Negotiable Prohibitions (Enforced by CI)
1. **No structured-to-English command conversion:** `coachExecuteUnifiedTool` and `coachRunToolAction` in `public/app.js` MUST NEVER call `coachRunCommand(...)` or build English command strings (`cmdMap`) from structured tool parameters.
2. **No generic `beyondrep_command` text bypass:** `validateToolCall("beyondrep_command", ...)` in `public/coach-unified-tools.js` MUST fail closed.
3. **No new phrase-based Coach routing:** Enforced by `test/coach-architecture-guard.test.cjs` and `tools/nl-architecture/check.cjs`.
4. **1-to-1 Schema-to-Executor Parity:** Every `beyondrep_*` tool in `UNIFIED_REALTIME_TOOLS` must have a matching executor branch in `coachExecuteUnifiedTool`.
5. **Verified Persistence Only:** Never report `saved: true` or success unless storage write succeeded (`compareAndPut*` / `RWDB.put`) and independent readback (`RWDB.get`) confirmed the expected state.
6. **Typed and Voice Parity:** Typed Coach, Live Voice, and Guided Coach must converge on the same structured tool schemas and authoritative handlers.
8. **No narrower handler intercepts the AI:** Local handlers may answer reads, log sets and run full engine edits instantly (offline, during a workout, and to keep simple turns free). A local handler that can only do a narrower version of a request (e.g. "add a day" offered only as repeating an existing workout) must not intercept it when the AI is available (`cloudCoachUsable()`), and a local wording refusal is handed to the AI instead of shown (`coachChangeTurnWithFallback`). Enforced by `test/coach-plan-editor.test.cjs`.
9. **General plan editor:** Any change to what is on planned days goes through `beyondrep_plan_edit` → `RWCoachActions.planEdit` → `coachProgramWrite` (whole edit or nothing; untouched days and past weeks unchanged; read-back; undo). Never answer that a plan change "can't be done" when it can be expressed as day contents.
7. **Participant Isolation:** `forOther` program creation and follow-up edits (`programName` / `programId`) must never leak owner profile/history or overwrite `S.activeProgramId`.

10. **Instructions arrive whole:** `coachSystem` puts rules and tools first and fits athlete data after them with `fitPrompt`; the server enforces the same `COACH_LIMITS` (`public/coach-unified-tools.js`). Never append rules after data, and never cut a request with a bare `slice`. (Until 2026-12-28 the server cut a 34,000-character request at 20,000, removing the tool rules.)
11. **Recover before reporting:** a refused typed tool call goes back to the AI with the app's exact reason (`coachRecoverAction`, at most two corrected calls), which may read more or use another tool. Safety holds, questions for the athlete and unverified saves are never retried.
12. **Workout structure is data:** supersets/circuits (`group`), individual sets (`setList`) and `tempo` are fields on plan items. A structure the workout can't run is refused with a reason, never dropped.

## 3. New User-Facing Feature Rule
Every new user-facing feature is incomplete until it includes:
1. Authoritative shared application handler.
2. Manual UI integration.
3. Registration in `public/coach-unified-tools.js` (`UNIFIED_REALTIME_TOOLS` + `validateToolCall`).
4. Executor branch in `coachExecuteUnifiedTool` (`public/app.js`).
5. Confirmation & readback verification where mutating.
6. Automated behavioral & contract tests.
7. Updated capability documentation ([COACH_CAPABILITY_MATRIX.md](docs/COACH_CAPABILITY_MATRIX.md)).
