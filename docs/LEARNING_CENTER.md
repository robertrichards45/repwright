# Learning Center, tutorials and user assistance

Owner directive 2026-12-19 (onboarding, Learning Center and user assistance). Implementation by Claude, branch
`claude/learning-center`. Goal: someone who has never used BeyondRep can set it up, build a plan and finish a
hands-free guided workout without help and without memorizing commands.

## What exists

| Directive item | Where | Status |
| --- | --- | --- |
| 1. First-time onboarding | Today welcome (existing) + spotlight Quick tour (`first-run`) that outlines the real tab bar and Coach controls | Done. Progressive: no automatic pop-ups; tutorials start only when tapped |
| 1. Skip, resume, repeat, reset; remembered individually | `kv.learnProgress.tours[id] = {state, step, version}`; Learning Center → Tutorials | Done |
| 1. New features after updates | Tours carry a `version`; a rewritten tour shows "Updated". Guides carry `added`; existing installs see one "New: the Learning Center" / "N new guides" card on More | Done |
| 2. Hands-free training | Learning Center → Hands-free practice workout (`#learn/practice`) | Done in browser; iPhone microphone path still needs device evidence (Gate L04–L06) |
| 2. Mic/speaker checks, permission diagnostics | Practice → Get ready (permission state, dictation, Coach mic setting, phone voice, AI, wake phrase, headphones) and the existing Help & status → Device voice check (reused, not duplicated) | Done |
| 2. Listening / processing / speaking / unavailable indicators | Practice legend and live orb (same `.fp-voice` orb as Talk to Coach, plus an Unavailable state) | Done |
| 2. Simulated workout that can't affect real data | `public/learn-practice.js`: pure, in-memory; uses the real `RWGuided.parse` and `RWCoachIntent.classify` | Done; enforced by tests |
| 2. Natural conversation | Same parsers as real Guided Coach. Things only the AI Coach handles (swaps by name, open questions) are explained honestly instead of faked | Done |
| 3. Searchable Learning Center | `#learn` from More → Help, Settings, Help & status, Today welcome, every ? button | Done: 29 guides, 11 topics, 10 tutorials |
| 3. Screenshots / demonstrations | "Show me" spotlights highlight the live controls instead of screenshots, so they can't go stale | Done (deliberately no static screenshots) |
| 4. Coach-powered app help | Typed "how do I…/where do I…/why isn't…" questions get the verified guide on the device with links to the screen and Show me (`app.js` `askUnwatched`). AI Coach has a `help` read tool returning the same guides | Done for typed Coach. Live voice (Talk to Coach) doesn't read the guides yet |
| 4. Version-controlled knowledge base | `public/learn-kb.js` (`KB_VERSION`), in git, checked by tests | Done |
| 4. Never describe unavailable features as working | Each guide has `status` and `needs`; subscriptions say "Not available yet"; Watch/Health/widgets say they need the iPhone app | Done |
| 5. Contextual help | ? button beside the heading of Today, Plans, Build, Coach, Nutrition, Progress, History, Body, Settings, Profile, Help, Event, Camera, Connections, Review. None during a running workout | Done |
| 6. Design and accessibility | `learning-center.css`, Forged tokens only; dark/light; axe WCAG 2.1 AA; 44 px targets; 320 px and large text; focus trapped in tutorial cards, Escape closes, reduced motion honoured | Done in Chromium |
| 7. Testing and release | See below | Automated done; device gate open |

## Keeping guides accurate (rules for every agent)

1. When you rename, move or remove a button, setting or screen, update `public/learn-kb.js`. `test/learn-kb.test.cjs`
   fails if a guide names words (`refs`) that no longer exist in `public/*.js`, links to a missing view, or a tour
   step points at a missing element id or label.
2. When you ship a feature, add or update its guide, set `added` to a new `KB_VERSION`, and bump the tour `version`
   if its steps changed. Existing installs then see "new guides" / "Updated".
3. Describe only what the build does. Partial features need `status:"partial"` and `limits`; missing ones
   `status:"not-available"`. Coach's help answers and the AI `help` tool read the same text.
4. `test/learning_center_accept.py` runs every tour and fails if a step can't find its control on a seeded install
   (except the listed steps that legitimately explain a control that isn't on screen yet).

## Files

- `public/learn-kb.js` — guides, tours, screen-help map, search, Coach help matcher, AI tool output.
- `public/learn-practice.js` — practice workout engine (pure).
- `public/learning-center.js` — views, spotlight engine, progress store, contextual help, Coach answer, practice UI.
  Installed by `app.js` like `premium.js` (`RWLearnCenter.install(...)`).
- `public/learning-center.css` — styles.
- `app.js` hooks (all small): install call; `render()` → `RWLearn.decorate`; `showTour` uses the spotlight (sheet kept as
  fallback); welcome, More, Settings and Help entry links; Coach chat links under on-device help answers; the help
  answer in `askUnwatched` after settings/pending-change handling; `COACH_READS.help`.
- `public/coach-capabilities.js` — `help.app` capability and `help` read tool; `docs/COACH_CAPABILITIES.md` regenerated.

Stored data: one kv record `learnProgress` (tutorial states, guides read, practice goals met, new-guides notice).
It isn't in backups on purpose; losing it only brings tutorials back.

## Verification (2026-12-19, this branch)

- `npm test`: all Node suites pass, including new `learn-kb` (9 tests) and `learn-practice` (5 tests).
- Chromium (loopback, no AI): `learning_center_accept`, `onboarding_accept`, `release_notes_accept`,
  `accessibility_accept` (now includes `#learn`, `#learn/practice`, a guide; axe clean in dark and light),
  `ui_polish_accept`, `foldable_layout_accept`, `coach_local_read_accept`, `coach_conversation_accept`,
  `coach_context_accept` — all pass.
- Not verified: physical iPhone, WebKit (CI `webkit-ui` will run `ui_polish_accept`), deployed Railway build,
  real microphone, AirPods, Apple Watch. Device checklist: Gate L in `docs/testflight-device-acceptance.md`.

## Outstanding

- Device evidence for Gate L (microphone permission states, AirPods/music, Duo fold, largest text, a first-time tester run).
- Live voice (Talk to Coach, server-side tools in `live-coach.js`) can't read the guides yet — needs the Coach/voice owner.
- The practice uses typed input or browser speech recognition. On the installed iPhone app the native dictation path
  is reached through Help & status → Practice a spoken set; wiring the practice screen to the native Guided
  microphone bridge belongs to Dot's Guided/voice lane.
- `#about` still lists "Apple Watch controls" as not yet available, but current iPhone builds can start a workout and
  log the shown set from the watch. The Watch guide describes the current behaviour; the About text needs updating.
- A Coach tab or Today shortcut into the practice workout could improve discovery; not added to keep Today uncluttered.
