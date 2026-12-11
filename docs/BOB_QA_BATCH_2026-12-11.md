# Bob QA batch — 2026-12-11

Independent QA lane. No overlap with Dot's Guided/music work (#548) or the open
plan-edit PRs (#546, #525, #517, #516, #515, #513). Nothing here touches `main`;
every change is on its own branch behind a pull request.

## Pull requests

| PR | Branch | What it fixes | Verified |
| --- | --- | --- | --- |
| [#552](https://github.com/robertrichards45/repwright/pull/552) | `bob/qa-coach-cardio-substitution-equipment` | `coachBulkCardioSplit` built a Set of machine names and tested `machines.has(machine)`, so `chooseAlternate()` always returned `null` and a cardio alternate never named a machine the plan actually has. Now maps machine → equipment key and requires the plan's equipment. | `regression` pass, `acceptance` pass; `workout-day.test.cjs` 10/10; `coach_change_accept.py`, `cardio_variety_accept.py` PASS |
| [#553](https://github.com/robertrichards45/repwright/pull/553) | `bob/qa-ios-testflight-infrastructure-review` | Docs only: `docs/testflight-pipeline-review.md` records the `macos-26`/Xcode 26 hard gate, the metered 10× macOS minutes (not free on a public repo), the Codemagic doc drift, and the owner-only activation steps. | `offline` pass |
| [#557](https://github.com/robertrichards45/repwright/pull/557) | `bob/qa-nutrition-measurement-coach-access` | A typed measurement report (`I weighed 212 pounds today`) matched no Coach handler and fell through to a generic provider reply. New `parseBodyMeasurementReport` plus `coachBodyMeasurement` review card, compare-and-put save, readback and Undo. | `coach-actions.test.cjs` 70/70; new `coach_body_measurement_accept.py` 17 checks; `coach_change_accept.py`, `body_measurements_accept.py`, `quick_body_entry_accept.py` PASS |
| [#559](https://github.com/robertrichards45/repwright/pull/559) | `bob/qa-summary-touch-targets` | Every `details` summary was a 24 px line on Progress, Body, Settings, Build, Import, About, Fitness tests, Plan import and the active workout; only three narrow selectors set `min-height:44px`. The base rule now does, and the accessibility suite includes `summary` so it is caught. | `accessibility_accept.py` fails on the old CSS and passes on this branch across 23 screens × 2 themes; `static-assets` and `text_size` pass |
| [#560](https://github.com/robertrichards45/repwright/pull/560) | `bob/qa-food-csv-import-sanitize` | `importFoodCsv` stored a negative cell as-is (`-250` calories, `-10` protein), subtracting from the day, while typed and manual entry clamp through `foodNum`. The import now clamps too. | `nutrition_accept.py` fails on the old code and passes now, including duplicate import and atomic rollback |

## CI status at 10:50 UTC

- #552 `regression` pass, `acceptance` pass.
- #553 `offline` pass.
- #557 `regression` pass, `acceptance` pass.
- #559 `regression` pass, `acceptance` pass.
- #560 `acceptance` pass, `regression` pass on re-run. The first `regression`
  run failed on `coach_local_schedule_accept.py` ("How many food entries did I
  log today?" answered with the saved meal-times reply); that suite passes on
  this branch locally and the failure is in a Coach readback unrelated to the
  CSV import, so the job was re-run rather than changed.
- Full `npm test` on `bob/qa-food-csv-import-sanitize`: 696 tests, 695 pass,
  1 skipped, 0 fail.

## Merge check (local, nothing pushed)

The four code branches were merged into one throwaway branch off `main` to prove
they do not conflict: #552, #559, #557 and #560 all merge cleanly (`app.js` and
`workout-day.test.cjs` auto-merge). On that merged tree:

- `npm test`: 698 tests, 697 pass, 1 skipped, 0 fail.
- `accessibility_accept.py`, `coach_body_measurement_accept.py`,
  `nutrition_accept.py`, `coach_change_accept.py`, `cardio_variety_accept.py`:
  all PASS.

So the four can land in any order without breaking each other. The throwaway
branch was deleted; nothing was pushed and `main` is untouched.

## Nutrition accessibility audit (no defect found on Fuel)

Checked the Fuel screen at 390×844 with touch emulation, at 200% text zoom
(195 CSS px, DPR 4) and at 320 px: no control below the 44×44 target, including
through `::after` hit-area expansion, and no horizontal overflow in either the
daily log or meal-planning view. Journal rows expose `Edit <food>` and `Remove`
at 44 px or larger, the manual-entry sheet's food buttons and Save are ≥44 px,
and the screen raises no page errors. Nothing to fix, so no PR.

## Local-only failures (not product defects)

18 of 697 node tests fail on this Windows checkout only, in permission, symlink
and signal fixtures (`ai-cost-report-reader`, `feedback`, `telemetry-restrict`,
`speech-cache-multiworker`, `graceful-shutdown`, native wake). They pass on the
Linux CI runners. `docs/VOICE_MATRIX.md` also drifts on line endings, which
makes the RW-VOICE.37 check fail locally with unchanged content.

## Still owner-only

- Merge decisions on #552, #553, #557.
- TestFlight: a signed build has to reach TestFlight before that pipeline can be
  called operational; no physical-device testing has been done or claimed.
