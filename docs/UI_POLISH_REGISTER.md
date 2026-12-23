# BeyondRep UI polish register · Forged Performance release design

Owner: **Claude (UI lane)**, assigned 2026-12-18 by the owner. Scope: visual and usability audit of every screen,
consistent Forged Performance presentation, responsiveness (small phones, foldables, tablets), accessibility,
exercise-demonstration accuracy, first-run experience, visual regression testing and TestFlight UI readiness.

**Not in this lane** (other agents own them; do not edit their logic): AI Coach intelligence and voice (Claude
Builder/Coach session, Dot), hands-free Guided workout execution, timers and audio (Dot), Apple Watch (Dot/Claude
native), Workout Builder experience (Claude Builder), QA repairs (Codex). This lane changes presentation, copy
formatting and display-only helpers. Behaviour changes in shared files are one-line, display-only and listed below.

Resume here after a usage reset: read the queue, check open PRs from `claude/ui-*` branches, run
`python3 tools/ui_audit.py --shots` (server on :3187) and continue with the first open item.

## How to audit

- `tools/ui_audit.py` seeds a synthetic athlete (plan, 9 workouts, an active workout) and visits 28 screens on
  320, 344 (Fold cover), 390, 430, 673 (Fold inner), 890 × 626 (Duo open, side rail) and 820 (tablet) widths, dark
  and light, standard and largest text. It reports horizontal overflow, clipped text, overlapping controls, type
  under 10.5 px, broken or stretched images and empty buttons; `--shots` saves full-page screenshots to
  `/tmp/ui-audit`. Since batch 7 the audit ignores visually hidden text, the 44 px `::after` hit areas on small buttons, and overlaps between a sticky/fixed bar (the workout dock) and the content under it, so every report it prints is worth a look.
- `test/ui_polish_accept.py` is the regression gate for this lane (geometry, not pixels, so content changes in
  other lanes don't break it). `test/accessibility_accept.py` and `test/foldable_layout_accept.py` remain the
  axe / touch-target / 200% zoom and foldable rail gates.

## Batch 1 · 2026-12-18 · branch `claude/ui-forged-polish`

Baseline before changes: axe WCAG 2.1 AA clean on 25 screens × 2 themes, 44 px targets, no 200% clipping
(existing gate passed). Defects found by the new audit and by reviewing screenshots:

| ID | Screen | Defect | Fix | Evidence |
| --- | --- | --- | --- | --- |
| UI-01 | Train | Each exercise ended in up to 9 wrapped chips (4–5 rows) | One swipeable row with edge fade, order unchanged; largest text keeps wrapping | ui_polish_accept: one row at 320–820, all reachable |
| UI-02 | Today | Hero links left "Not today?" orphaned on 320 px and large text | Even 2 × 2 grid at ≤ 400 px and large text | screenshot review |
| UI-03 | Today | "Weekly review" wrapped beside one-line shortcuts | Labels stay on one line above 375 px | ui_polish_accept: equal heights |
| UI-04 | Plan | Names zig-zagged: rows with art indented, rows without not | 40 px neutral slot on rows without art | ui_polish_accept: names aligned |
| UI-05 | All, ≥ 600 px without rail | 980 px column: 900 px buttons, 120-char lines; header and tabs full-bleed | 720 px column, header and tab items aligned to it; rail layout unchanged | ui_polish_accept at 673 and 820 |
| UI-06 | Progress, 320 px | Chart week labels, tab labels and set-table headers at 9 px | 10 px floor | ui_audit: nothing under 10 px |
| UI-09 | Train, 320 px | Set-number button ran 6 px under the weight field | Column width matches the button | ui_polish_accept gap ≥ 0 |
| UI-10 | Train | Target line read "Target 3 × 10 · · rest 1.5 min" when no load | Empty parts dropped (`app.js` exercise card) | ui_polish_accept |
| UI-11 | Plan, Train | Rest under a minute read "rest 0.8 min" | `restLabel`: "45 s" under a minute | ui_polish_accept |
| UI-12 | Progress, event goal | Imported/custom exercises showed their raw id ("dumbbell-row per dumbbell") | `loggedLiftName`: catalog name, else the name the workout recorded | ui_polish_accept |
| UI-13 | Exercise demos | One-sided exercises showed two-sided pictures and the reverse: Landmine press (two hands) showed the one-arm press; Leg extension (ankle strap, one leg) showed the machine; Cable lateral raise and Lean-away (one arm) showed a two-arm crossover; Bayesian cable curl (one arm) showed a two-hand bar curl | Mappings removed (no picture beats a wrong one); unused `cable-lateral-raise` frames removed | `test/exercise-art.test.cjs` sidedness test with a curated one-/two-sided art list |
| UI-14 | First run | Five equal welcome tiles: no recommended first step, "Start blank workout" alone beside an empty cell | Coach plan tile carries the accent; odd last option spans the row | onboarding_accept, screenshot review |
| UI-15 | Coach | "Build a program with Coach" wrapped to two centred lines beside "Talk to Coach" | Hero actions stack full width on phones; style line balances | coach_redesign_accept, screenshot review |

Files: new `public/design-forged.css` (loaded after `design-premium.css`, cached by `sw.js`), new
`tools/ui_audit.py`, new `test/ui_polish_accept.py`, `public/exercise-art.js`, `test/exercise-art.test.cjs`, and
display-only lines in `public/app.js` (`restLabel`, `loggedLiftName`, exercise target line, Plan rest label,
Progress best lifts / strength trend / suggestions, event lift picker).

Verification: Node suite (`npm test`) passed; browser suites listed in the PR passed locally against Chromium with
a loopback server and no AI. Not verified: physical iPhone, WebKit, deployed Railway build.

## Batch 3 · 2026-12-18 · branch `claude/ui-phase2` (Phase 2 directive)

| ID | Area | Finding | Change | Evidence |
| --- | --- | --- | --- | --- |
| UI-16 | Exercise details | Exercises without a picture showed an unexplained gap | Detail view says no verified demonstration exists and points to the written steps | exercise_art_accept |
| UI-17 | Active workout | Current exercise, next set, finished exercises and completion % weren't distinguished; a logged set gave no confirmation | `exc-current` with "Now · set N of M · K more after this", `exc-done` "All N sets logged", outlined next-set row, check pulse on the set just logged (reduced motion respected), percentage beside the set count. Markup markers only; logging, timers and Guided unchanged | ui_polish_accept |
| UI-18 | Landscape phones | Sticky header plus stacked dock left about 30 px (667 × 375) to 110 px (844 × 390) for the workout | Header scrolls away; rest timer beside next set and tools | 163 px and 242 px of workout visible; all dock controls ≥ 44 px and unobstructed (ui_polish_accept) |
| UI-19 | First run | Brand-new installs saw historical release notes | Owner-approved: current notes count as seen on a fresh install (no saved state); existing installs still get each announcement | release_notes_accept (new and existing install paths), onboarding_accept |
| UI-20 | Exercise demos | Full visual review of all 244 pairings (frames 1–2 against name, equipment, position, pattern, sidedness, start/finish, variation) | Six more honest labels: outdoor run, outdoor walk and outdoor cycling showed gym machines; swimming showed a dry-land swim bench; weighted decline sit-up showed no weight; reverse wrist curl (bench) showed standing | `docs/EXERCISE_DEMO_COVERAGE.md` (183 exact, 61 labelled, 52 without a picture, 5 removed); review lock in `test/exercise-art.test.cjs` |

Testing infrastructure added:
- `.github/workflows/webkit-ui.yml` runs `ui_polish_accept` in Playwright WebKit (iOS engine) on every UI PR. This workspace can't download WebKit, so WebKit evidence comes from that hosted run.
- `ui_polish_accept` now also covers the active-workout markers, landscape phones, and a sweep of 24 screens in dark and light (no overflow, no script errors, axe AA).
- `tools/perf_probe.py` measures startup and tab switches (390 × 844, 4× CPU throttle).
- `tools/ui_audit.py` adds landscape (844 × 390) and desktop (1440 × 900).
- Device checklist: Gate U in `docs/testflight-device-acceptance.md`.

Performance (median of 5, 4× CPU throttle, loopback, cold cache):

| | Main before | After |
| --- | --- | --- |
| First paint | 404 ms | 388 ms |
| App ready | 729 ms | 712 ms |
| Layout shift | 0 | 0 |
| Data transferred | 1964 KB | 1965 KB |
| To Library | 193 ms | 195 ms |
| To Progress | 81 ms | 73 ms |

This batch adds no measurable cost. The largest remaining startup cost belongs to other lanes:
- `app.js` is 503 KB compressed.
- `exercise-reference.js` (112 KB) is parsed at startup because `app.js` merges it into the catalog.
- `coach-actions.js` is 109 KB and `guided-session.js` 79 KB.

Proposal for those owners: load the reference catalog and the Coach/Guided modules on first use. That changes script order, so this lane won't change it without their agreement.

Known limits:
- On an iPhone SE in landscape (568 × 320), the dock still covers most of the screen. Bottom tabs and dock together exceed the height; a side rail there needs the shared layout grid (coordinate with the foldable layout owners).
- Not verified on a physical iPhone.
- Deployment: batches 1–2 (#928, aa4901d) deployed to Railway production successfully on 2026-12-19 03:29 UTC. The live `https://repwright-production.up.railway.app/design-forged.css` serves UI-01…UI-15 (checked 2026-12-18 22:55 ET).

## Batch 4 · 2026-12-18 · branch `claude/ui-phase2-b4`

| ID | Area | Finding | Change | Evidence |
| --- | --- | --- | --- | --- |
| UI-21 | Light theme | Photo-hero titles (Build, Plan studio) used the light-mode dark-ink gradient, so they were dark on dark over the photograph | Photo-hero headings always use silver on dark | ui_polish_accept (light sweep) |
| UI-21b | Train | "1 exercises · about 22 min" | Singular and plural | ui_polish_accept |
| UI-22 | Empty states | New users saw zero bars marked "Steady" in Training load; the empty-state graphic was a plain red blob | Training load explains what it will show once workouts are logged; empty states use the barbell mark in a silver ring | ui_polish_accept (fresh install), recovery_check_accept, training-load unit test |
| UI-23 | Confirmations | Final action buttons in sheets were sized to their labels | A closing row of 2–3 buttons splits the width evenly; stacks at large text | screenshot review |
| UI-24 | Charts | Consistency was all crimson, Weekly volume all silver, Training load silver with crimson | Every weekly bar chart uses silver past weeks, crimson current week and a hairline baseline | screenshot review |

| UI-25 | Exercise demos | Three missing pictures had accurate CC BY-SA art available in Everkinetic | Box squat (barbell squat to a bench), Dumbbell squat (dumbbells at sides), Single-arm cable pressdown (one arm, high pulley). Converted with the new `tools/everkinetic_import.py` (same treatment as the existing Everkinetic folders), visually reviewed and credited to Everkinetic | coverage register: 186 exact, 61 labelled, 49 without a picture |

The other 49 have no accurate match in Everkinetic. Workout Guide has no further folders. Free Exercise DB (public domain) uses photographs, which would clash with the line-art style. Remaining options are original line art (owner decision if it costs money) or leaving them clearly marked unavailable, as they are now.

Light-theme review (Today, Train, active workout, Plan, Progress, Library, Coach, More, Settings, History, Check-in, Build, Profile, Body, Connections): no other contrast or depth defects found. The axe AA sweep in light passes on 24 screens.

Reported to Dot (not changed; workout execution belongs to that lane): tapping **Finish** with unlogged sets goes straight to "Workout complete" with no confirmation. In the test, a workout with 1 of 5 sets logged finished in one tap. If accidental taps are a concern, a confirmation like the Discard sheet would match.

## Batch 5 · 2026-12-19 · branch `claude/ui-phase2-b5`

| ID | Area | Finding | Change | Evidence |
| --- | --- | --- | --- | --- |
| UI-26 | Settings | 6,000–12,000 px long; section shortcuts only at the top | Shortcuts are a sticky, swipeable strip under the header; jumps land below it (scroll margin fixed for the section headings) | ui_polish_accept |
| UI-27 | Offline | Coach kept a green status dot and gave no hint that voice and AI need a connection | Grey dot; Today card says "Offline · logging still works"; Coach page explains what still works | ui_polish_accept, outage_accept, ai_disclosure_accept |
| UI-28 | iPhone SE landscape (568 × 320) | Labelled tab bar plus dock covered all but about 60 px | 44 px icon-only tabs (names kept as accessible text) and a single-line dock tool row, with the timer and tools columns rebalanced | 155 px of workout above the dock, no clipped controls (ui_polish_accept) |

## Batch 6 · 2026-12-19 · branch `claude/ui-phase2-b6`

Remaining screens reviewed: exercise details (library sheet), plan preview, readiness check-in, workout recap with personal records, plus a regression pass over main after the Nutrition session's premium batch (#927). No regressions found.

| ID | Area | Finding | Change | Evidence |
| --- | --- | --- | --- | --- |
| UI-29 | Readiness check-in | The four question groups ran together; labels sat flush against the chips above | 14 px between groups; labels use the app's small-caps style | ui_polish_accept |
| UI-30 | Workout recap | Sets and volume each took a full-width tile, pushing records and feedback down | Number tiles side by side when they fit; stacked at large text | ui_polish_accept |

## Batch 7 · 2026-12-19 · post-merge audit (Live Activity, Nutrition batch 3, Watch)

Full `tools/ui_audit.py --shots` run on main `affaf21`, all 9 device widths. No regressions from the day's merges. The 195 reports were three false-positive classes plus one real item.

| ID | Area | Finding | Change | Evidence |
| --- | --- | --- | --- | --- |
| UI-31 | Audit tool | 36 "clip" reports on the set-type buttons were their intentional 44 px touch-target `::after`; 38 overlaps were all the sticky dock over scrolled content; "Done" at 10 px was screen-reader-only text | Clip now measures the text itself, overlaps compare controls in the same layer only, 1 × 1 px hidden text is skipped. Self-test with a really clipped button, a real overlap and a dock overlap confirms real defects are still caught | audit re-run: 0 clip, 0 overlap |
| UI-32 | Progress charts | Week labels under the weekly bars were 10 px (below the 10.5 px floor) | 11 px at every width; no label collisions at 320, 430 or 673 px | ui_polish_accept, accessibility_accept |

Noted for the Nutrition session (not changed, their lane): the empty Food journal shows the dumbbell icon used for workouts.

## Performance proposal for the Coach, Guided and catalog owners (not implemented in this lane)

Startup parses about 1.1 MB of compressed JavaScript (`tools/perf_probe.py`, 4× CPU, cold load: first paint about 0.4 s, ready about 0.7 s on loopback). Real networks add transfer time on first launch; the service worker caches afterwards. The biggest scripts:

| Script | Compressed | Used at startup? |
| --- | --- | --- |
| `app.js` | 503 KB | yes |
| `exercise-reference.js` | 112 KB | merged into the catalog on load; needed by Library search and Coach exercise lookups |
| `coach-actions.js` | 109 KB | only when Coach is opened or a voice turn runs |
| `guided-session.js` | 79 KB | only when a Guided workout starts |
| `premium.js` | 71 KB | Nutrition and builder screens |

Proposal: load `coach-actions.js` and `guided-session.js` on first use behind a small loader with an offline-safe fallback, and the reference catalog after first paint. Expected saving is about 30% of startup parse. This changes shared script order and runtime assumptions in those owners' code, so it needs their agreement. This lane will measure before and after with `tools/perf_probe.py`.

## Batch 7 · 2026-12-19 · iPhone Duo (owner's device)

The owner uses an iPhone Duo. At 3× its displays are about 466 × 678 points closed (5.4-inch, 1398 × 2034 px), 890 × 626 open (7.6-inch, 2670 × 1878 px, wider than tall), and 626 × 890 when held upright open. All three were added to `tools/ui_audit.py` and `ui_polish_accept`.

| ID | Area | Finding | Change | Evidence |
| --- | --- | --- | --- | --- |
| UI-31 | Active workout, Duo open | The stacked bottom dock took a third of the 626 px height | On wide, short rail screens (≥ 860 px wide, ≤ 700 px tall) the dock is a full-height right column, and the rest timer is laid out as label, time and four buttons | ui_polish_accept: column ≥ 80% height, exercise fully left of it, all controls reachable |
| UI-32 | Workout dock, all phones | Coach, Music and How the set felt were 40 px tall (small button style) when no rest timer was running | 44 px minimum | ui_polish_accept (Duo closed found it) |

Device checklist rows U13–U16 cover folding and unfolding mid-workout (state preserved, timers not duplicated).

## Batch 8 · 2026-12-19 · Gate U emulated

The owner asked for the Gate U checklist to be run. The physical iPhone Duo can't be operated from the agent workspace, so `test/gate_u_emulated_accept.py` runs every check a browser can show, at Duo sizes in Chromium and WebKit (CI).

| ID | Finding | Change |
| --- | --- | --- |
| UI-33 | On the open Duo, the "set N logged · Undo" toast was centred on the whole screen and covered Coach and Music at the top of the workout column for a few seconds after every set (found by the U15 fold/unfold run) | While the column dock is shown, toasts centre over the workout area |
| UI-34 | Train: new testers didn't know the UI-01 tools row scrolls; Swap, Rest timer and the rest sat off the edge with only a fade | An arrow at the row's end appears only when it overflows, scrolls toward the hidden tools and hides at the end; the one-row layout and order are unchanged (`beta_polish_accept`) |
| UI-35 | Coach: the screen highlighted the More tab although Coach isn't reached from More | No tab is highlighted on Coach (`beta_polish_accept`) |

Emulated passes:
- U01 fresh install
- U03/U04 workout markers and logged-set confirmation
- U06 rotate mid-rest (typed weight kept, timer counting)
- U08 largest app text
- U09 light-theme contrast (4.5:1 on workout labels)
- U13 closed Duo
- U14/U15 five fold/unfold cycles (no lost set or typing, one timer, scroll kept, rail only when open)
- U16 open-upright

Still for the physical phone: U07 safe areas, iOS system Larger Text, native fold and orientation events, haptics, touch feel, and U12 iPad.

## Owner decisions · 2026-12-19

- Exercise pictures: the 49 catalog exercises without an accurate free picture **stay marked "no verified demonstration"**. No paid artwork. Add a picture only when an accurate, properly licensed source turns up, and record it in the review lock.
- Finish with unlogged sets: **ask for confirmation first**. [#942](https://github.com/robertrichards45/repwright/issues/942): the owner then asked the UI lane to build it. Done in `case "finishW"`; covered by `ui_polish_accept` and the 26 updated Finish suites.
- Startup speed: **coordinate first-use loading** of the Coach and Guided modules. Proposal and measurements in [#943](https://github.com/robertrichards45/repwright/issues/943), waiting on the module owners.
- Physical iPhone check (Gate U): the owner will run it and report findings.

## Queue (next batches, in order)

1. Physical iPhone run of Gate U (owner). Fix whatever it finds.
2. Exercise art: decided. They stay marked unavailable (see owner decisions).
3. Performance: #943. Measure before and after once an owner takes it.
4. Keep `ui_polish_accept` and the WebKit job green as other lanes ship. Re-run `tools/ui_audit.py --shots` after large feature merges and fix regressions.
