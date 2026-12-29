# BeyondRep — feature map for the full app audit

Owner request, 2026-12-29: one place that lists every feature, where it lives, how well it is tested and how risky it is, so an audit (planned for Fable) starts with the riskiest gaps instead of searching for them. Built from `main` at `e5cc6113`.

**How to use this**
- Work top-down through **Audit order** below. For each feature: use it in a real browser, compare it with what the owner asked for, read its code for quiet failures, then add a test for anything you fix.
- Owner intent lives in `docs/PROJECT_MEMORY.md`, `docs/DECISION_HISTORY.md`, `docs/DEVELOPMENT_COORDINATION.md` and the "Owner report" sections of merged pull requests.
- Follow `AGENTS.md`: Coach fixes go through tools, validation and AI tool selection, never phrase matching; one pull request per area; check open pull requests first.
- `docs/SCENARIO_COVERAGE.md` was last updated 2026-12-19 and misses everything since. Treat this file as the newer index and update both when you add tests.

**About the test counts.** "Tests" is the number of test files that mention the feature's screen, tool or key function: unit (`test/*.test.*`) / browser (`test/*.py`). It shows where tests exist, not whether they check the right thing. A feature with many mentions can still be untested where it matters, so the audit should read the tests too.

**Risk** combines: how often the owner has reported it broken recently, how few tests it has, and how much damage a failure does (money, lost data, first impression, Coach trust).

## Audit order

1. **Sign in (Apple, email) and password reset.** Every account depends on it, it is new (#1294), and it has almost no tests.
2. **Approvals and Coach plan creation.** These broke in owner use twice in a week: approvals were missed or saved out of sight (#1321), and a new plan replaced the current one (#1318). Check every Coach change path ends in a visible, read-back save.
3. **Workout builder ("My workouts").** New on 2026-12-28 (#1301). #1323 (work lost when the app closes) is still open.
4. **Moved and missed workouts.** Repeated fixes since 2026-12-24. Check moves combined with plan edits, makeups and Coach answers about "today".
5. **First launch and intro.** It's the first screen every customer sees, and it has very few tests.
6. **History editing, plan import and machine readings.** These are core features with few tests.
7. **Custom meals and meal plans.** Coach can't create, rename or remove custom meals yet. #1322 is open.
8. **AI access and spending caps.** Make sure one account can't run up the AI bill. Setting the caps (`RW_AI_GLOBAL_BUDGET_USD`, `RW_AI_ACCOUNT_BUDGET_USD`) in Railway was still on the owner's to-do list on 2026-12-28.
9. **Proactive Coach and Watch Coach.** There's one or two browser tests each.
10. **Everything else**, by area below.

Music, subscriptions, the Watch, Apple Health and the wake word are high risk, but they mostly can't be checked here. See **Phone-only checks**.

## Features

### Start

| Feature | Where | Tests | Risk | Notes |
|---|---|---|---|---|
| Intro and first launch | `public/forged-launch.js`, `public/forged-intro.html` | 1 / 2 | Medium | First impression; very few tests. |
| Sign in (Apple, email), password reset | account screens in `public/app.js`, `/api/account/*`, `/api/ai-access/*` | 1 / 1 | **High** | New in #1294; every account depends on it. |
| Profile and onboarding questions | `#profile` | 10 / 8 | Low | |

### Train

| Feature | Where | Tests | Risk | Notes |
|---|---|---|---|---|
| Today screen | `#today` | 33 / 182 | Low | Well tested. |
| Live workout (sets, reps, weight, rest) | `#session` | 20 / 56 | Low | |
| Guided workout (warm-up, phases, cues) | `public/guided-session.js`, `public/workout-phases.js`, `public/guided-coach.js` | 36 / 92 | Low | Warm-up timer fixes Dec 24-25. |
| Plan tab and plan view | `#train`, `#plan`, `#myplan` | 26 / 107 | Low | Train tab renamed Plan (#1318). |
| My workouts / workout builder | `#myworkout`, `#workouts`, `#build` | 5 / 17 | **High** | New Dec 28 (#1301); #1323 open. |
| Plan studio / plan import | `#planstudio`, `#planimport`, `#import` | 2 / 7 | Medium | Excel/text import had bugs Dec 21. |
| Exercise library and swaps | `#library` | 44 / 115 | Low | #1326 open (swaps outside avoidance rules). |
| Moved and missed workouts | `S.dayOverrides` in `public/app.js` | 12 / 14 | Medium | Owner report Dec 24; several follow-ups. |
| Cardio and intervals | `public/app.js`, Watch interval state | 83 / 79 | Low | Many fixes Dec 24-25. |
| Camera rep counting | `#camera` | 35 / 27 | Low | Accuracy needs a real phone. |
| Machine readings (odometer) | odometer drafts in `public/app.js` | 3 / 7 | Low | Few tests. |
| Workout recap and review | recap card, `#review`, `#verdict` | 9 / 25 | Low | Recap buttons now save in place (#1321). |

### Progress

| Feature | Where | Tests | Risk | Notes |
|---|---|---|---|---|
| History and editing past workouts | `#history`, `#edit` | 4 / 16 | Medium | Few tests for a core feature. |
| Progress, PRs and charts | `#progress` | 19 / 58 | Low | |
| Body: weight, measurements, photos | `#body`, `#photos` | 20 / 23 | Low | |
| Fitness tests | `#fitnesstests` | 3 / 11 | Low | |
| Recovery and check-ins | `#recovery`, `#checkin` | 38 / 112 | Low | |

### Food

| Feature | Where | Tests | Risk | Notes |
|---|---|---|---|---|
| Food log and daily targets | `#fuel`, `public/nutrition-core.js` | 10 / 19 | Low | Tracking choices merged Dec 29 (#1319). |
| Barcode and food scan | `#scan`, `/api/barcode/` | 6 / 9 | Low | |
| Custom meals and meal plans | `#fuel`, `public/nutrition-core.js` | 5 / 5 | Medium | Coach can't manage custom meals; #1322 open. |
| Hydration | `beyondrep_hydration` | 15 / 3 | Low | |

### Coach

| Feature | Where | Tests | Risk | Notes |
|---|---|---|---|---|
| Coach chat (typed) | `#coach`, `public/coach-unified-tools.js`, `ai-provider.js` | 13 / 133 | Low | |
| Coach plan building | `beyondrep_program_build`, `beyondrep_plan_create` | 18 / 10 | **High** | Owner report Dec 29 (#1318). Planner model since #1307. |
| Coach plan and workout edits | `beyondrep_plan_edit`, `beyondrep_workout_edit`, `public/coach-actions.js` | 25 / 13 | Medium | Coach-first merged Dec 28. |
| Approvals / review cards | `offerCoachChange` in `public/app.js` | 50 / 28 | **High** | Owner reports Dec 23 and 29 (#1321). |
| Coach memory | `#coachmemory`, `public/coach-memory-engine.js`, `/api/coach-memory` | 28 / 20 | Low | |
| Live Coach (realtime voice) | `live-coach.js`, `public/live-coach.js`, `/api/live-coach` | 47 / 45 | Medium | Size-limit failure fixed Dec 28. |
| Hey Coach wake word and dictation | `mobile/guided-native.ts` | 17 / 31 | Medium | Suspected cause of music cut-outs (#1320). |
| Coach voice (spoken rest, cues) | `/api/voice`, `/api/guided-voice` | 75 / 70 | Low | |
| Proactive Coach (nudges, weekly) | `public/coach-proactive.js` | 16 / 1 | Low | One browser test. |
| Watch Coach (talk from the Watch) | `/api/watch-coach`, `mobile/modules/beyondrep-watch` | 8 / 2 | Medium | Needs a real Watch. |
| Reminders and schedule | `beyondrep_reminders`, `beyondrep_schedule` | 39 / 18 | Low | |
| Problem reports from Coach | `beyondrep_problem_report`, `/api/feedback` | 38 / 50 | Low | Go straight to repair since #1315. |

### Music and audio

| Feature | Where | Tests | Risk | Notes |
|---|---|---|---|---|
| Workout music (Apple Music, Spotify, files) | `public/premium.js`, `mobile/modules/beyondrep-music` | 21 / 15 | **High** | Reported broken Dec 22, 24, 28 and 29; #1320 open. |
| Native audio session (one owner) | `public/native-audio.js`, `CoachAudio` in `BeyondRepMusicModule.swift` | 6 / 5 | **High** | New Dec 28; not yet confirmed on a phone. |

### Account

| Feature | Where | Tests | Risk | Notes |
|---|---|---|---|---|
| Settings | `#settings` | 11 / 66 | Low | |
| Subscriptions and plan limits | `#subscriptions`, `mobile/modules/beyondrep-storekit`, `subscription-verifier.js` | 29 / 4 | **High** | Real money; purchases need a real iPhone. |
| AI access and spending caps | `/api/ai-access/*`, `RW_AI_*_BUDGET_USD` | 7 / 4 | Medium | Caps were still to be set on 2026-12-28. |
| Cloud backup and restore | `/api/cloud-backup`, `public/db.js` | 46 / 72 | Low | |
| Delete account and export | `/api/account/delete` | 34 / 17 | Low | Required by the App Store. |
| Tester invites | `/api/tester/*`, `/api/owner/testers/*` | 20 / 7 | Low | |
| Help, learn and guides | `#help`, `#learn`, `#guide` | 4 / 52 | Low | |

### Owner

| Feature | Where | Tests | Risk | Notes |
|---|---|---|---|---|
| Owner Center and Repairs | `#owner`, `/api/owner/*` | 13 / 7 | Low | #1325 open (plain-language Repairs). |
| Diagnostics and model check | `#diagnostics`, `#modelcheck` | 29 / 22 | Low | |

### Devices

| Feature | Where | Tests | Risk | Notes |
|---|---|---|---|---|
| Apple Watch app | `watch/`, `mobile/modules/beyondrep-watch` | 48 / 23 | Medium | Heart rate and interval sets need a real Watch. |
| Apple Health | HealthKit bridge in `mobile/` | 8 / 10 | Medium | Device only. |
| Live Activity / lock screen | `mobile/modules/beyondrep-live-activity` | 4 / 4 | Low | Device only. |
| Offline use | `public/sw.js` | 24 / 64 | Low | |

## Phone-only checks

These can't be confirmed in the cloud. The audit should turn them into one short gym checklist for the owner, with the expected result for each step, rather than guessing.

- **Music:** Apple Music and Spotify keep playing through a full workout, including closing the music sheet, Coach talking, rest-over lines, set logging, phone calls and Siri. The music dips only while Coach talks.
- **"Hey Coach":** works with AirPods and the phone speaker, ignores Coach's own voice, and comes back after a call.
- **Subscriptions:** buying, restoring and renewing in the App Store sandbox, and plan limits switching on and off.
- **Apple Watch:** talking to Coach with the iPhone app closed, heart rate, and interval sets landing on the right set.
- **Apple Health:** reading and writing.
- **Camera rep counting,** lock-screen controls and the Live Activity.
- **Sign in with Apple** on the device.

Existing device procedures to reuse: `docs/COACH_GYM_ACCEPTANCE_CHECKLIST.md`, `docs/HANDS_FREE_GYM_SCRIPT.md`, `docs/PHYSICAL_DEVICE_ACCEPTANCE.md`.

## Open pull requests at the time of writing

#1320 (music), #1322 (meal plans), #1323 (workout builder keeps work), #1325 (Repairs screen), #1326 (swaps outside avoidance rules), plus drafts #1179 and #1185. Check these before starting work in the same area.
