# Alice (`sentinel-ai`) vs. BeyondRep AI Coach Architectural Benchmark

Read-only comparison authorized by owner (2026-12-20).
- **Reference repo**: `robertrichards45/sentinel-ai` (Alice) — inspected read-only; **never modified**.
- **Target repo**: `robertrichards45/repwright` (BeyondRep) — Lead AI Coach Architect: **Claude**; QA & Benchmark: **Antigravity**.

## 1. Action & NLU Orchestration Comparison

| Dimension | Alice (`sentinel-ai`) | BeyondRep (`repwright`) | Required Migration |
|---|---|---|---|
| **Core orchestrator** | `src/assistant.ts` (`ask()` — 172 lines) | Split across `public/app.js` (`askCloudCoach`, `askUnwatched`), `public/coach-actions.js`, `public/live-coach.js` | Route typed & voice through one shared AI-first turn pipeline. |
| **Schema & validation** | `src/intents.ts` (`ACTION_SCHEMA_PROMPT`, `parseAssistantTurn()`, `validateAction()` — 400 lines, pure TS, drops malformed actions) | `public/coach-unified-tools.js` (`UNIFIED_REALTIME_TOOLS`, `validateToolCall()` — 404 lines) **plus** 672 `.test(` regexes in `public/coach-actions.js` (5,880 lines) & 105 `.test(` in `public/coach-intent.js` | Expand `coach-unified-tools.js` (`validateToolCall`) and retire `parseStartTodayWorkout()`, `parseResumeActiveWorkout()`, `isUnsupportedWorkoutStart()`, `scopeOf()`, `intent()`, `CHANGE_VERB`, `ADVICE`, `RECORD_NOUN`. |
| **Action execution** | `src/actions.ts` (`runAction()` — 484 lines, centralized approval + `convoLog.ts`) | `coachExecuteUnifiedTool()` + `coachRunToolActions()` + legacy `coachChangeTurn()` / `coachVoiceTurn()` | Consolidate onto `coachExecuteUnifiedTool()` + `RWDB` readback verification; preserve Watch & Level-3 safety gates. |
| **Voice/Text parity** | `src/live.ts` tools call the exact same `validateAction()` & `runAction()` (`src/actions.ts`) | `public/live-coach.js` partially wired to `onUnifiedTool`, while `coach-actions.js` & `guided-coach.js` intercept differently | Share one `UNIFIED_REALTIME_TOOLS` + `coachExecuteUnifiedTool()` path for typed, Live voice, and Guided Coach. |

## 2. Specific Legacy Interceptions Found in `public/coach-actions.js`

- `parseStartTodayWorkout(text)` (line 40): rigid regexes for `"start today's guided workout"` etc.
- `parseResumeActiveWorkout(text)` (line 52): rigid regexes for `"resume my current workout"`.
- `isUnsupportedWorkoutStart(text)` (line 61): regex rejection of valid natural-language workout launch requests.
- `scopeOf(text)` (line 71): 25+ lines of tense/keyword regexes guessing `history` vs `tomorrow` vs `program` vs `current`.
- `intent(text)` + `CHANGE_VERB` + `ADVICE` + `RECORD_NOUN` (lines 99–120): keyword-and-regex gating deciding whether a request is an edit or advice.

**Action for Claude**: Progressively replace these with structured parameters on `UNIFIED_REALTIME_TOOLS` (e.g., `scope`, `targetDate`, `workoutId`) validated by `validateToolCall()`, while keeping deterministic safety/date/number/unit helpers.

## 3. Hands-Free Session Timeouts & Native Audio (`public/live-coach.js` vs. Alice `src/voice.ts` & `src/live.ts`)

| Policy / Mechanism | BeyondRep Current (`public/live-coach.js`) | Problem During Real Workouts | Alice Pattern & Recommended Fix |
|---|---|---|---|
| **Idle timeout** | `LIVE_IDLE_SECONDS = 60` (line 2) | Heavy-set rest periods are 90–180+ s; Coach disconnects mid-workout. | Make idle timeout **workout-aware** (e.g. pause idle countdown while an active rest timer or workout set is in progress, or extend to >= 300 s during active workouts while keeping 60 s when idle outside workouts). |
| **Call duration cap** | `LIVE_LIMIT_MINUTES = 12` (line 5) | Cuts off 45–60 min hands-free workouts. | Replace hard 12-min disconnect with `liveRestart.ts`-style seamless session rollover (carrying `LIVE_CARRY_MS` context) gated by `requestGate` / `budgetGuard` spend caps rather than an arbitrary 12-min timer. |
| **Feedback window** | `FEEDBACK_LISTEN_MS = 10000` (line 7) | 10 s is too short when catching breath after a hard set. | Extend feedback listening window (e.g. 20–25 s) or reset timer on detected speech activity (`voiceLevel`). |
| **iOS audio & BT** | WebRTC `<audio id="liveCoachAudio">` + native bridge | Needs hardware verification for BT HFP/A2DP & ducking. | Follow Alice `src/voice.ts` `VOICE_CANDIDATES` fallback pattern & `src/voiceLifecycleCore.ts` for native session recovery; verify on physical iPhone + AirPods (`docs/PHYSICAL_DEVICE_ACCEPTANCE.md`). |
