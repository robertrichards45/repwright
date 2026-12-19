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
  `/tmp/ui-audit`. Known benign reports: overlaps with the sticky workout dock while the page is scrolled.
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

## Queue (next batches, in order)

1. Exercise demonstrations, part 2: review the remaining close matches for equipment honesty (e.g. machine art for
   dumbbell movements) and add the picture-less high-use exercises to an art backlog.
2. First-run and feature discovery: audit the welcome/intro → first plan path on 320 and 390 px; reduce the Today
   page length for brand-new users (empty states, one clear next step).
3. Owner decision: a brand-new install shows the "What's new" release card under the welcome (release_notes_accept requires it today). Recommend marking the current notes seen on first launch so new users see only the welcome.
4. Light theme pass on every screen (screenshots captured; no defects logged yet).
5. Settings and More: long forms at largest text; sticky section navigation like the Fitness profile.
6. WebKit run of `ui_polish_accept` and `accessibility_accept` (iOS rendering parity) before external TestFlight.
7. Loading performance: measure first render and app.js parse on a throttled profile; propose deferral of
   non-critical scripts with the feature owners (no change without their agreement — script order is shared).
