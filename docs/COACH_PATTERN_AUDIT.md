# BeyondRep Coach Phrase-Pattern & Pre-AI Handler Audit

Audited: 2026-12-20 on local `main` (merged with `origin/main` `cc219e65`).

## 1. Quantitative Pattern Inventory (Observed Across Coach Modules)

| Module | `.test(` | `.match(` | `.replace(` | Total Regex Ops | Status / Justification |
|---|---:|---:|---:|---:|---|
| `public/coach-actions.js` | 677 | 11 | 290 | 978 | **Retained temporarily behind CI cap (`<= 677`)**: houses legacy deterministic parsers + `applyOperations()` execution engine. New NLU regexes prohibited (`AGENTS.md`). |
| `public/coach-intent.js` | 105 | 0 | 24 | 129 | **Retained temporarily behind CI cap (`<= 105`)**: early local classifier; migrates to structured tools as PR #1053+ lands. |
| `public/guided-coach.js` | 165 | 2 | 65 | 232 | **Retained (offline/safety/timer)**: hands-free offline workout parser, number/set parsing, pain/safety holds. |
| `public/coach-memory.js` | 24 | 0 | 8 | 32 | **Retained (sanitization/redaction)**: PII/secret redaction & date/TTL parsing. |
| `public/coach-memory-engine.js` | 47 | 2 | 16 | 65 | **Retained (memory extraction/relevance)**: bounded topic/entity extraction without extra LLM calls. |
| `public/live-coach.js` | 11 | 0 | 1 | 12 | **Consolidated**: response/tool gating & workout-aware timeouts (`180s` idle / `45m` call / `20s` feedback). |
| `public/coach-unified-tools.js` | 5 | 2 | 4 | 11 | **Target AI-first schema validator**: deterministic argument validation (`validateToolCall`). |
| `public/coach-voice-guard.js` | 3 | 2 | 1 | 6 | **New (Alice-adapted)**: `usableVoiceTranscript`, `isPlaybackEcho`, `bargeInIsReal`, `NoiseGate`, `ToolCallLedger`. |
| `public/coach-proactive.js` | 1 | 0 | 0 | 1 | **Retained**: proactive readiness check. |
| **Total** | **1,038** | **19** | **409** | **1,466** | Baseline locked in CI (`test/coach-architecture-guard.test.cjs`). |

- **Original baseline**: 1,455 patterns (pre-PR #1048/#1050 + 6 new voice-guard patterns = 1,466 measured across 9 Coach files).
- **Removed / Retired**: Hardcoded 60s/12m/10s live-voice cutoffs during active workouts; duplicate/unvalidated Watch Coach `undo` bypass; source-inspection-only AI tool test.
- **Replaced / Consolidated**: `askCloudCoach` (`unifiedTools: true` across all turns), `coachExecuteUnifiedTool` + `coachRunToolNext` fail-safe queue, `ToolCallLedger` idempotency, and `RWCoachVoiceGuard`.
- **Remaining pre-AI handlers in `askUnwatched` (`public/app.js:28451-28695`)**: ~35 deterministic checks covering safety holds (`coachSafetyHold`, `isUnscopedPresentPain`), confirmation/cancellation (`coachReviewCourtesy`, `pendingCoachChange`), explicit UI/hardware controls (`coachMusicTurn`, `handleCoachLibraryRequest`, `showStudio`), offline structured set/portion/schedule reads, and legacy `coachIntentClassify` / `coachChangeTurn` fallbacks (falling through to `askCloudCoach` when unmatched).

## 2. CI Enforcement & Behavioral Verification

- **`package.json` `"test"` script**: Runs `test/coach-architecture-guard.test.cjs`, `test/coach-voice-guard.test.cjs`, and `test/coach-conversational-acceptance-1000.test.cjs` on every local run and CI workflow.
- **Natural-Language Pass-Through**: `coach-architecture-guard.test.cjs` verifies ordinary conversational requests pass through `parseStartTodayWorkout`, `isUnsupportedWorkoutStart`, and `coachIntent.classify` to AI reasoning without false interception.

## 3. Honest Testing Classification

| Verification Layer | Count / Scope | Uses Live Paid AI? | What It Proves |
|---|---|---|---|
| Deterministic unit & guard tests | `coach-architecture-guard`, `coach-voice-guard`, `coach-actions`, `coach-intent`, `guided-coach` | **No (0 calls)** | Schema validation, noise/echo/ledger guards, regex ceiling enforcement, pass-through routing. |
| Deterministic / mocked-AI execution matrix | `1,058` scenarios (`test/coach-conversational-acceptance-1000.test.cjs`) + `coach-tool-execution.test.cjs` | **No (0 calls)** | Deterministic tool execution, persisted `RWDB` state readback, fail-closed errors, cross-account isolation, duplicate guards. **Does not prove live LLM reasoning.** |
| Browser & WebKit acceptance | Playwright (`full-browser.yml`, `webkit`) | **No (mocked)** | Real DOM/IndexedDB persistence, Watch/Owner UI, iOS WebKit rendering parity. |
| Live OpenAI evaluation | Pending owner authorization | **Yes (paid)** | Real natural-language understanding & tool selection across unseen phrasing. |
| Physical-device acceptance | `docs/PHYSICAL_DEVICE_ACCEPTANCE.md` | Device-dependent | Real iPhone mic, Bluetooth HFP/A2DP, background audio, Watch dictation, HealthKit, StoreKit sandbox. |
