# QA environment on the Windows host (2026-12-24)

Permanent record of the autonomous testing toolchain for BeyondRep on this machine.
Central install dir for shared tools: `C:\Users\rober\devtools` (reusable by BeyondRep, Alice,
PatrolAssist AI, Dev Command Center, CareerLaunch AI, CreateDocuments and later projects).

## Audit result (before installing anything)

| Tool | Status before | Action taken |
| --- | --- | --- |
| Node 24 / npm 11 | present | reused |
| Python 3.12 + pip | present | reused |
| Playwright (Python) 1.62.0 | present | reused; Firefox browser added |
| Playwright browsers | chromium, headless shell, webkit, ffmpeg present | added `firefox-1538` (Firefox 153) |
| axe-core | absent (a11y suite skipped axe rules by design) | installed to `C:\Users\rober\devtools\node_modules\axe-core` |
| Lighthouse | absent | installed 13.9.1 to `C:\Users\rober\devtools` |
| Visual regression | repo `tools\visual_compare.py` + Pillow present | reused |
| UI geometry audit | repo `tools\ui_audit.py` present | reused |
| Perf probe | repo `tools\perf_probe.py` present | reused |
| API testing | pytest, httpx, requests present | reused |
| Maestro | absent | deferred: heavy JVM install; host memory was critical at setup time |
| Appium | absent | deferred with Maestro; needed only where Maestro falls short |
| Android SDK / emulator | only adb platform-tools; no SDK/emulator images | deferred: repo AGENTS.md states Android requires a separately authorized milestone; also a multi-GB install |
| Xcode / iOS Simulator / XCTest | not possible on Windows | Apple lane stays on CI + MacBook: `.github` workflows, `codemagic.yaml`, TestFlight scripts in `scripts\`, IPA delivery via `scripts\receive-beyondrep-ipa.ps1` |
| Codex CLI | present (`@openai/codex` global) | reused |
| Claude / Gemini / Kiro config dirs | present in home | reused; credentials are never copied by settings imports |
| GitHub CLI | authenticated, scopes repo/workflow | reused for Actions and repo work |
| Docker / aws CLI | absent | not needed for current QA lanes |

## How the browser suites run here

Acceptance suites in `test\*_accept.py` expect the app at `http://127.0.0.1:3187`.
Start it with `PORT=3187 node server.js` from the repo root, set
`REPWRIGHT_AXE=C:\Users\rober\devtools\node_modules\axe-core\axe.min.js` and optionally
`REPWRIGHT_SHOT_DIR` (suite screenshots; defaults to the OS temp dir), run the suites, stop the server.
Scripts default some paths to Linux `/tmp`; on Windows set `UI_AUDIT_OUT` to a real scratch dir before `tools\ui_audit.py`.

## Verification log

| Date | Check | Result |
| --- | --- | --- |
| 2026-12-24 | Playwright chromium runs the full accessibility suite against the live app (28 screens x 2 themes) | PASS |
| 2026-12-24 | axe-core WCAG 2.1 A/AA injection (`test\accessibility_accept.py`) | PASS — zero axe violations |
| 2026-12-24 | Touch targets, 200% zoom clipping, reduced motion, keyboard focus | PASS (same suite run) |
| 2026-12-24 | Firefox browser present in Playwright cache | verified (`firefox-1538`) |
| 2026-12-24 | Lighthouse | installed, version 13.9.1 printed; app audit pending |
| 2026-12-24 | `tools\ui_audit.py --only dark-390` (screen geometry audit, all views) | PASS — zero defects (`{}` summary); needs `UI_AUDIT_OUT` on Windows |
| 2026-12-24 | `test\workflow_efficiency_accept.py` (new) against branch code | PASS — all checks green |

## Workflow efficiency findings (2026-12-24)

New suite `test\workflow_efficiency_accept.py` counts real taps for the owner-prioritised flows and pins them to
ceilings, with persisted readback for every write. Measured today, on branch `qa/windows-toolchain-a11y-main`:

| Flow | Measured taps | Ceiling |
| --- | --- | --- |
| Resume an active workout from Today | 1 | 2 |
| Log a completed strength set on Train | 1 | 2 |
| Log water on Nutrition | 1 | 1 |
| Save a manual meal on Nutrition | 1 | 3 |

Discoverability guards also passed: exercise substitution (`swapEx`), time/equipment adjustment (`adjust`),
quick set log (`quickLog`), per-set completion (`doneSet`) and add-set (`addSet`) are all visible directly on the
active workout screen, and the tab bar sits 63px deep in the bottom one-handed band (ceiling 140px).

Conclusion: the prioritised workflows are already at their minimum tap counts, so no app-code change is warranted
on this lane. The suite is the improvement: any future change that adds a tap, hides one of those entry points, or
stops persisting a write now fails this acceptance file.

## Cloud coverage (2026-12-24)

`test\workflow_efficiency_accept.py` runs in GitHub Actions too: it is listed in `.github/workflows/full-browser.yml`,
inside the existing full-browser acceptance job that already installs Chromium and axe-core. The repository is public,
so hosted runners add no billed minutes, and Actions permissions allow all workflows (`allowed_actions: all`).
This moves the tap-count and discoverability checks off the memory-limited Windows host permanently.
