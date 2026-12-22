# BeyondRep AI Coach Architecture Audit & Capability Inventory

Updated: 2026-12-21 on branch `antigravity/coach-ai-first-overhaul` (above `origin/main` `cc219e65` + merged `origin/p0-cardio-blocks`).
Lead AI Coach Architect & Implementation: **Antigravity** (reconciled with Claude's PR #1053 & Alice benchmark).

## 1. Audited Module Inventory & Phrase-Dependency Baseline

| File | `.test(` regex calls | CI Guard Ceiling | Role & Audit Status |
|---|---:|---:|---|
| `public/coach-actions.js` | 659 | <= 665 | Deterministic change-application & offline fallback engine; deduplicated week/every helpers and gated online natural-language edit entry behind `!cloudCoachUsable()`. |
| `public/coach-intent.js` | 105 | <= 105 | Offline/no-AI local intent classifier (`coachIntentClassify` gated behind `!cloudCoachUsable()`). |
| `public/coach-unified-tools.js` | — | — | Target AI-first structured tool registry (`UNIFIED_REALTIME_TOOLS`, **17 tools**; `READ_KINDS`, **11 readers**) + argument validator. |
| `public/coach-capabilities.js` | — | — | **53 capabilities**: **0** `via:"command"` entries remaining; all Coach-reachable actions use structured tools, reads, or reviewed change flows. |

## 2. Unified Tool Registry Coverage (`public/coach-unified-tools.js`)

- **17 Structured Tools (`UNIFIED_REALTIME_TOOLS`)**: `beyondrep_read`, `beyondrep_timer`, `beyondrep_workout`, `beyondrep_navigate`, `beyondrep_music`, `beyondrep_memory`, `beyondrep_hydration`, `beyondrep_reminders`, `beyondrep_gym`, `beyondrep_autonomy`, `beyondrep_batch`, `beyondrep_body`, `beyondrep_workout_edit`, `beyondrep_schedule`, `beyondrep_set`, `beyondrep_nutrition`, `beyondrep_profile`.
- **11 Read Sources (`READ_KINDS` -> `COACH_READS`)**: `history`, `exercise`, `nutrition`, `restaurant`, `body`, `plan`, `memory`, `help`, `settings`, `tests`, `reminders`.
- **Typed `askCloudCoach` Lifecycle (`public/app.js`)**: Passes `unifiedTools: true` on initial, read-follow-up, and retry turns; `ai-provider.js` converts OpenAI `function_call` items into `beyondrep-tools` blocks; `coachExecuteUnifiedTool` validates arguments and reads back persisted `RWDB` state before confirming.

## 3. Identified Gaps & Defects Reported to Claude (Lead Architect)

1. **Legacy Phrase Routers Still Primary for Many Edits**: `public/coach-actions.js` (672 regexes) and `public/coach-intent.js` (105 regexes) still intercept many schedule, substitution, and set/rep/load edits before or instead of structured AI tool calls. Progressively migrate these into structured tools (note: PR #1053 is actively adding structured schedule & timed cardio block tools).
2. **Missing Structured Tools for Fine-Grained Workout & Plan Editing**: `UNIFIED_REALTIME_TOOLS` covers session-level `beyondrep_workout` (`start`, `pause`, `resume`, `complete`, `skip_exercise`, `next_exercise`, `previous_exercise`, `undo`, `switch_program`, `status`), while exercise-level swap/add/remove/sets/reps/load/cardio-blocks still rely on `beyondrep-change` text blocks or `beyondrep_command` fallback.
3. **Documented Partial Capabilities (`docs/COACH_CAPABILITIES.md`)**:
   - **Missed workout skip choice**: Saved without persisted readback verification.
   - **Nutrition macro targets**: Coach sets/uses them, not yet surfaced on Nutrition UI (Dot's area).
   - **Recovery readiness**: Adjusts today's workout without a stored readiness log.
   - **Live voice app help**: Typed "how do I..." reads `RWLearnKB.forCoach()`, whereas Live voice does not yet expose `beyondrep_read(kind="help")` in all flows.
4. **Live OpenAI Smoke Check**: Automated behavioral tests (`test/coach-tool-execution.test.cjs`, `test/coach-conversational-acceptance-1000.test.cjs`) verify deterministic execution, readback, error recovery, and tool selection with mocked model responses; a paid live OpenAI evaluation requires explicit owner authorization.

## 4. Active PR Coordination (Non-Blocking)

- **PR #1053 (`p0-cardio-blocks`)**: Claude's active P0 AI Coach PR (structured schedule tool, timed cardio blocks, informed repair). Avoid modifying `coach-actions.js`, `coach-intent.js`, `coach-unified-tools.js`, or `live-coach.js` until PR #1053 lands.
- **PR #1050 (`coach-edit-next108`)**: Schedule shift PR (`webkit` & `regression` passed; `acceptance` running).
- **PR #1049 (`dot/watch-review-undo-parity`)**: Dot's Watch undo parity PR (`webkit` passed; `regression` & `acceptance` running).
- **PR #1043 (`dot/storekit-account-rehearsal-1220`)**: Isolated StoreKit draft.
