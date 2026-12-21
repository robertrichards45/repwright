# BeyondRep AI Coach — Gym Acceptance & Real-AI Evaluation Plan

Updated: 2026-12-21 | Branch: `antigravity/coach-ai-first-overhaul` (PR #1057)

## 1. Deployment & Delivery Path

- **Production URL**: `https://repwright-production.up.railway.app/`
- **Current Live Production** (`/api/health`): `commit: "cc219e6"`, `appVersion: "1.5.1"`, `bundleId: "com.robert.repwright"`, `model: "gpt-6-luna"`, `web: "c513a0f70fcd60df"`.
- **Native Shell (`mobile/app.json`)**: `version: "1.5.1"`, `buildNumber: "11"`, `appUrl: "https://repwright-production.up.railway.app/"`.
- **Latest TestFlight Build**: Workflow `ios-testflight.yml` run `50697155157` (`success`, `2026-12-20T23:51:55Z`, commit `2b61a127`). `BEYONDREP_TESTFLIGHT_AUTO=1` and `BEYONDREP_TESTFLIGHT_ENABLED=1` are active.
- **Delivery**: Because the iOS app loads the web bundle from `repwright-production.up.railway.app` with network-first `sw.js` (`RW_AUTO_SHELL`), merging PR #1057 into `main` triggers Railway auto-deploy and updates existing iPhone installations automatically on next launch/refresh **without requiring a TestFlight reinstall** (a new TestFlight build is only needed when Swift/Watch/Widget native files change).

## 2. Real-AI Evaluation Results (`gpt-6-luna`, Total Est. Cost: `$0.06493` / `$0.15` Cap)

Executed 12 unseen natural-language scenarios against OpenAI Responses API (`gpt-6-luna`) with `UNIFIED_REALTIME_TOOLS` and isolated `RWDB` state:

1. **Move Friday's cardio to today** -> `beyondrep_schedule(move_day, Friday Cardio -> Monday)` (`2705ms`, `$0.00693`)
2. **Rephrased scheduling request** -> `beyondrep_read(plan, date=today)` (`1727ms`, `$0.00589`)
3. **Exercise substitution** -> `beyondrep_workout_edit(today, swap Incline DB press -> Machine chest press)` (`934ms`, `$0.00517`, `pending: true`)
4. **Shorten only Friday bike to 20m** -> `beyondrep_workout_edit(program, prescribe Stationary bike, 20m, Friday)` (`2037ms`, `$0.00645`)
5. **Split Friday cardio 15m bike + 15m rower** -> `beyondrep_workout_edit(program, remove + 2 adds)` (`1036ms`, `$0.00540`)
6. **Log 8 reps @ 185 lb bench** -> `beyondrep_set(log, 8x185 lb)` (`1000ms`, `$0.00489`)
7. **Correct first bench set to 9 reps** -> `beyondrep_set(correct, 9x185 lb)` (`740ms`, `$0.00489`)
8. **Set rest timer to 90s** -> `beyondrep_timer(start_rest, 90s)` (`693ms`, `$0.00472`, `restEnd > 0`)
9. **Multi-instruction (log 10x60 + 60s rest)** -> `beyondrep_set` + `beyondrep_timer` (`1333ms`, `$0.00532`, `restEnd > 0`)
10. **Contextual follow-up ("30 seconds longer")** -> `beyondrep_timer(extend, 30s)` (`820ms`, `$0.00477`)
11. **Today-only swap** -> `beyondrep_workout_edit(today, swap Bench -> DB Bench)` (`1093ms`, `$0.00526`, `pending: true`)
12. **Workout completion** -> `beyondrep_workout(complete)` (`1034ms`, `$0.00524`)

### Real-AI Defects Found & Fixed (`54f44087`)
- **Fixed**: `gpt-6-luna` emitted `op: "swap"` with `exercise`+`to` instead of `op: "replace"` with `from`+`to`; normalized in `coachExecuteUnifiedTool("workout_edit")` (`public/app.js`).
- **Fixed**: `gpt-6-luna` defaulted `rir: 0` when RIR was unstated in scenarios 6/7/9; tightened `beyondrep_set` `rir` schema description (`public/coach-unified-tools.js`) so RIR is never defaulted to `0`.

## 3. Owner Physical-Device Gym Checklist (iPhone + Bluetooth Headphones)

1. **Before Starting**: Confirm Coach responds to natural phrasing (*"Let's adjust this week, I'm beat"*) with AI reasoning rather than canned parser rejections.
2. **Start & Schedule**: Start today's workout; ask Coach to move an upcoming day; verify Calendar/Program reflects the move after refresh.
3. **Cardio & Substitutions**: Change a cardio block duration/equipment or swap a lift; confirm pending review modal saves cleanly.
4. **Hands-Free Logging & Corrections**: Log weight/reps by voice while Bluetooth music plays; verify music ducks/resumes cleanly without cutting out or echoing Coach's own voice back as user speech (`RWCoachVoiceGuard`).
5. **Rest Timers & Progression**: Start/extend a rest timer, advance to the next exercise, record effort/form note, and finish the workout; verify History retains all sets and notes.
6. **Watch Parity (Optional)**: Open Watch `Tap & Speak` with `Stay open in workout` enabled; confirm set sync and readback.
