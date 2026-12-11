# Bob QA batch — 2026-12-11

Independent QA lane. No overlap with Dot's Guided/music work (#548) or the open
plan-edit PRs (#546, #525, #517, #516, #515, #513). Every change went on its own
branch behind a pull request; nothing was pushed to `main` directly.

## Merged on 2026-12-11

| PR | Branch | What it fixed |
| --- | --- | --- |
| [#552](https://github.com/robertrichards45/repwright/pull/552) | `bob/qa-coach-cardio-substitution-equipment` | `coachBulkCardioSplit` built a Set of machine names and tested `machines.has(machine)`, so `chooseAlternate()` always returned `null` and a cardio alternate never named a machine the plan actually has. Now maps machine → equipment key and requires the plan's equipment. |
| [#553](https://github.com/robertrichards45/repwright/pull/553) | `bob/qa-ios-testflight-infrastructure-review` | Docs only: `docs/testflight-pipeline-review.md` records the `macos-26`/Xcode 26 hard gate, the metered 10× macOS minutes (not free on a public repo), the Codemagic doc drift, and the owner-only activation steps. |
| [#557](https://github.com/robertrichards45/repwright/pull/557) | `bob/qa-nutrition-measurement-coach-access` | A typed measurement report (`I weighed 212 pounds today`) matched no Coach handler and fell through to a generic provider reply. New `parseBodyMeasurementReport` plus `coachBodyMeasurement` review card, compare-and-put save, readback and Undo. |
| [#559](https://github.com/robertrichards45/repwright/pull/559) | `bob/qa-summary-touch-targets` | Every `details` summary was a 24 px line on Progress, Body, Settings, Build, Import, About, Fitness tests, Plan import and the active workout; only three narrow selectors set `min-height:44px`. The base rule now does, and the accessibility suite includes `summary` so it is caught. |
| [#560](https://github.com/robertrichards45/repwright/pull/560) | `bob/qa-food-csv-import-sanitize` | `importFoodCsv` stored a negative cell as-is (`-250` calories, `-10` protein), subtracting from the day, while typed and manual entry clamp through `foodNum`. The import now clamps too. |

Merge order on `main`: `62d976d` (#552), `514d474` (#546, Dot), `af0a7ee` (#560),
then #559, #557 (`7c8a31a`) and #553.

## Open follow-up

| PR | Branch | What it fixes | Verified |
| --- | --- | --- | --- |
| [#566](https://github.com/robertrichards45/repwright/pull/566) | `bob/qa-food-csv-roundtrip` | The export writes a `Source` column but the importer ignored it and stamped `src:'import'`, and duplicate detection keyed on name and calories only against rows already marked `import`, so re-importing the app's own export appended a second copy of every entry. The importer keeps the source and the writer compares name, calories at one-decimal precision and source against every row on that day. | `nutrition_accept.py` fails on `main` and passes on the branch; `npm test` 711 tests, 710 pass, 1 skipped, 0 fail |

## Nutrition accessibility audit (no defect found on Fuel)

Checked the Fuel screen at 390×844 with touch emulation, at 200% text zoom
(195 CSS px, DPR 4) and at 320 px: no control below the 44×44 target, including
through `::after` hit-area expansion, and no horizontal overflow in either the
daily log or meal-planning view. Journal rows expose `Edit <food>` and `Remove`
at 44 px or larger, the manual-entry sheet's food buttons and Save are ≥44 px,
and the screen raises no page errors. Nothing to fix, so no PR.

## Local-only failures (not product defects)

A handful of node tests fail on this Windows checkout only, in permission,
symlink and signal fixtures (`ai-cost-report-reader`, `feedback`,
`telemetry-restrict`, `speech-cache-multiworker`, `graceful-shutdown`, native
wake). They pass on the Linux CI runners. `docs/VOICE_MATRIX.md` also drifts on
line endings, which makes the RW-VOICE.37 check fail locally with unchanged
content.

## Still owner-only

- Merge decision on #566.
- TestFlight: a signed build has to reach TestFlight before that pipeline can be
  called operational; no physical-device testing has been done or claimed.
