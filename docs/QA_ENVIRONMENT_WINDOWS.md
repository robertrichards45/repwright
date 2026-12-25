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
