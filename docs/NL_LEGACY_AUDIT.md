# BeyondRep — Legacy Natural-Language Architecture Audit (1,472 Baseline Findings)

**Baseline source:** `tools/nl-architecture/legacy-baseline.json` (PR #1069, commit `67f425eb`)  
**Total recorded findings:** **1,472** across 14 files (`1,423` regex literals + `49` other phrase/matching constructs; `0` new findings permitted).

---

## 1. Per-File Breakdown & Classification

| File | Total | Regex | Other | Primary Classification | Conversational Risk & Action Plan |
|---|---:|---:|---:|---|---|
| `public/coach-actions.js` | 615 | 609 | 6 | Legacy conversational phrase matching + deterministic unit/date/set parsing | **High priority for retirement.** Already bypassed for ordinary NL via AI-first routing (`coach-ai-first-matrix.test.cjs`), but 609 legacy regexes remain in fallback/local helpers. Retain only unit/date/load/rep extractors and `dayHasWork` / `resolveScheduleOp` deterministic engines. |
| `public/app.js` | 356 | 341 | 15 | Mixed: UI formatting, safety/authorization guards, and legacy local command handlers | **Medium priority.** Safety/auth/UI patterns (e.g., input sanitization, passcode, workout state checks) are legitimate; legacy conversational command branches are bypassed when `unifiedTools:true` is active. |
| `public/guided-coach.js` | 160 | 156 | 4 | Guided workout voice/button flow + legacy spoken cue matchers | **Medium priority.** Retain deterministic workout-state transitions (set/rep/rest confirmation, safety stop); migrate remaining free-text spoken matchers to unified structured tool calls. |
| `public/coach-intent.js` | 115 | 115 | 0 | Duplicate intent-routing logic + deterministic exercise/muscles classification | **High priority for retirement.** Exercise/muscle classification is legitimate deterministic validation; phrase-based intent classification should be retired behind AI-first routing. |
| `public/guided-session.js` | 69 | 63 | 6 | Guided session state machine + number/effort/rep parsing | **Low risk / Mostly legitimate.** Number, rep, RPE, and timer-control parsing is deterministic validation; keep bounded and auditable. |
| `public/coach-memory-engine.js` | 51 | 51 | 0 | Memory categorization, expiry/date extraction, and legacy trigger regexes | **Medium priority.** Date/expiry extraction (`YYYY-MM-DD`, relative dates) is deterministic; topic/category heuristics can rely more on structured `beyondrep_memory` tool args. |
| `public/nutrition-core.js` | 38 | 15 | 23 | Deterministic nutrition/macro/barcode/CSV parsing | **Legitimate deterministic validation.** Macro, calorie, serving-unit, and CSV header/row parsing; zero conversational restriction risk. |
| `public/session-adjust.js` | 27 | 27 | 0 | Deterministic in-workout load/rep/time adjustment math & labels | **Legitimate deterministic validation.** Computes safe load/rep/rest adjustments from exercise type and session state. |
| `public/coach-memory.js` | 22 | 22 | 0 | Persistent memory sanitization, deduplication, and PII/safety guards | **Safety & persistence controls.** Retain PII/secret redaction and memory-type validation. |
| `public/live-coach.js` | 11 | 11 | 0 | Realtime voice session lifecycle, wake-word, and safety confirmation gates | **Safety & voice lifecycle.** Wake-word, interruption/barge-in, and confirmation-gate guards are permitted categories under `NATURAL_LANGUAGE_ARCHITECTURE.md`. |
| `public/coach-unified-tools.js` | 4 | 4 | 0 | Structured schema & parameter validation (`YYYY-MM-DD`, `HH:MM`, unit normalization) | **Legitimate schema/validation.** Pure input validation inside `validateToolCall`; zero user-facing phrase restriction. |
| `public/workout-intent.js` | 4 | 3 | 1 | Split/focus exercise classification (`day.items` validation) | **Legitimate deterministic validation.** Ensures generated/edited days match split intent. |
| `public/coach-voice-guard.js` | 2 | 2 | 0 | Voice safety & hallucinated-success / medical-claim guardrails | **Safety & authorization control.** Prevents unsafe or false confirmations. |
| `public/workout-phases.js` | 1 | 1 | 0 | Warm-up/cool-down phase label formatting | **UI label / deterministic formatting.** Harmless; keep as-is. |

---

## 2. Classification Summary

1. **Legitimate Deterministic Validation, Schema & Formatting (~210 findings):** `nutrition-core.js` (38), `session-adjust.js` (27), `coach-unified-tools.js` (4), `workout-intent.js` (4), `workout-phases.js` (1), `guided-session.js` (~60), plus date/number/unit regexes in `coach-actions.js`, `app.js`, and `coach-memory-engine.js`.
2. **Safety, Authorization & Voice-Lifecycle Guards (~35 findings):** `coach-voice-guard.js` (2), `live-coach.js` (11), `coach-memory.js` (22).
3. **Legacy Conversational Phrase Matching & Duplicate Intent Routing (~1,227 findings):** Concentrated in `coach-actions.js` (615), `app.js` (~300), `guided-coach.js` (~140), `coach-intent.js` (115), and `coach-memory-engine.js` (~40). These are **already prevented from blocking natural language** by the AI-first fallback boundary (`coach-ai-first-matrix.test.cjs` + `coach-architecture-guard.test.cjs`) and are locked from growing by `tools/nl-architecture/check.cjs` (`nl-architecture.yml`).
