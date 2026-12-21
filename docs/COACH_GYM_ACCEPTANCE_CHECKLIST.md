# BeyondRep AI Coach — Gym Acceptance & Real-AI Evaluation Plan

Updated: 2026-12-21 | Branch: `antigravity/coach-ai-first-overhaul` (PR #1057)

## 1. Deployment & Delivery Path

- **Production URL**: `https://repwright-production.up.railway.app/`
- **Current Live Production** (`/api/health`): `commit: "cc219e6"`, `appVersion: "1.5.1"`, `bundleId: "com.robert.repwright"`, `model: "gpt-6-luna"`, `web: "c513a0f70fcd60df"`.
- **Native Shell (`mobile/app.json`)**: `version: "1.5.1"`, `buildNumber: "11"`, `appUrl: "https://repwright-production.up.railway.app/"`.
- **Latest TestFlight Build**: Workflow `ios-testflight.yml` run `50697155157` (`success`, `2026-12-20T23:51:55Z`, commit `2b61a127`). `BEYONDREP_TESTFLIGHT_AUTO=1` and `BEYONDREP_TESTFLIGHT_ENABLED=1` are active.
- **Delivery**: Because the iOS app loads the web bundle from `repwright-production.up.railway.app` with network-first `sw.js` (`RW_AUTO_SHELL`), merging PR #1057 into `main` triggers Railway auto-deploy and updates existing iPhone installations automatically on next launch/refresh **without requiring a TestFlight reinstall** (a new TestFlight build is only needed when Swift/Watch/Widget native files change).

## 2. Real-AI Paid Evaluation Proposal (Hold Pending Owner Authorization)

Zero paid OpenAI calls were executed during offline/CI verification (`0` live paid calls). Before running a live evaluation against `gpt-6-luna` / `gpt-realtime`:

- **Scope (12 unseen natural-language scenarios, max cap ~$0.10–$0.15 total)**:
  1. Multi-clause schedule + swap: *"I'm wiped today, push Friday's cardio to Saturday and swap lunges for leg press this week."*
  2. Timed cardio blocks + intervals: *"Give me three 10-minute steady rides and 15 minutes of intervals tomorrow."*
  3. Set logging & correction: *"I hit 8 reps at 185 on bench, wait make that 9 reps."*
  4. Rest timer adjustment: *"Give me an extra 45 seconds of rest."*
  5. Body & profile update: *"Log my weight at 182.5 lb and take lunges off my avoid list."*
  6. Context continuity & interruption recovery in Live Voice.
- **Cost Guard**: Run via `test/coach-live-smoke-scenarios.test.cjs` with `RW_AI_DAILY_REQUEST_LIMIT` and `RW_AI_MAX_USD=0.15` enforced.

## 3. Owner Physical-Device Gym Checklist (iPhone + Bluetooth Headphones)

1. **Before Starting**: Confirm Coach responds to natural phrasing (*"Let's adjust this week, I'm beat"*) with AI reasoning rather than canned parser rejections.
2. **Start & Schedule**: Start today's workout; ask Coach to move an upcoming day; verify Calendar/Program reflects the move after refresh.
3. **Cardio & Substitutions**: Change a cardio block duration/equipment or swap a lift; confirm pending review modal saves cleanly.
4. **Hands-Free Logging & Corrections**: Log weight/reps by voice while Bluetooth music plays; verify music ducks/resumes cleanly without cutting out or echoing Coach's own voice back as user speech (`RWCoachVoiceGuard`).
5. **Rest Timers & Progression**: Start/extend a rest timer, advance to the next exercise, record effort/form note, and finish the workout; verify History retains all sets and notes.
6. **Watch Parity (Optional)**: Open Watch `Tap & Speak` with `Stay open in workout` enabled; confirm set sync and readback.
