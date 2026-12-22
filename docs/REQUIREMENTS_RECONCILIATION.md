# BeyondRep requirements reconciliation

Baseline: local `main` at `cee9b1c8` plus the batch described below; last hosted-verified commit on `main` is `1bf45a20`
(`BeyondRep full browser acceptance` 50706121694: success). Each row names the **strongest evidence that actually exists**.
Layers are kept apart on purpose: a row is only "done" at the layer its evidence covers.

Legend: **SW** software implemented + local tests · **HOSTED** hosted browser/WebKit run passed · **DEVICE** physical iPhone/Watch ·
**PROD** live Railway/App Store Connect configuration.

| Area | SW | HOSTED | DEVICE | PROD | Evidence / what is still open |
|---|---|---|---|---|---|
| Entitlement durability (fail-closed persistence, rollback) | yes | yes (1bf45a20) | n/a | no | `test/durable-entitlement-failure-recovery.test.cjs`. Rollback on write failure is verified. |
| Entitlement concurrency (AC-007) | **partial** | no | n/a | no | Cross-process advisory lock, fail-closed `ELOCK`, locked `purgeSubject`. **Single host only.** Multi-host (Postgres/Redis) is not built; release gate keeps this as a warning. |
| Account deletion / purge | yes | yes | n/a | no | Purge is lock-protected and reports failure on storage error. Live production deletion not exercised. |
| Coach native tool calling (AC-004) | yes | yes (1bf45a20) | no | no | Behavioral VM tests for read → follow-up → compound timer/workout, readback, failure and duplicate tab. `ai-provider` maps `function_call` items. **A live OpenAI smoke check has not been run** (paid call, not authorised). Still reopened. |
| Coach tool queue error recovery | yes | not yet | no | no | `coachRunToolNext` clears the queue and tells the user. Batched, awaiting the next hosted run. |
| Apple Watch Coach safety | yes | yes (1bf45a20) | **no** | n/a | Watch cannot undo or correct saved sets; review-gated edits and read-only Q&A are preserved. Real watch audio/dictation untested. |
| Voice personalities / expressive voice (AC-005) | partial | no | **no** | no | Capability coverage is partial by design for consent-sensitive actions. Audible differences need a real device. |
| Owner Center: GitHub CI & PR check | yes | **pending** | n/a | no | New `test/owner_github_check_accept.py` passes locally in a real browser (progress, success, partial, failure, disconnected, duplicate-click, inspect-only). Added to the hosted workflow in this batch; not yet hosted-verified. |
| Autonomous repair dispatch | yes (mocked GitHub) | yes | n/a | **no** | Needs `RW_REPAIR_DISPATCH_TOKEN` in Railway (owner authentication). Until then the Owner Center reports "disconnected", never "all clear". |
| AI spend / admission limits (AC-003) | partial | n/a | n/a | **no** | Limits are process-local; production env limits are unset (owner). |
| Startup / intro reliability | yes | yes | no | n/a | `fracture-late` race fixed by waiting on the fracture texture. Cold-start timing on a real phone untested. |
| Exercise demonstrations | yes | yes | n/a | n/a | Full library rollout awaits owner visual approval of `exercise_animation_samples.html`. |
| Subscriptions / StoreKit | yes | yes | **no** | **no** | Sandbox purchase, restore and Family Sharing need a device. PR #1043 stays an isolated draft. |
| Backups / monitoring (AC-008) | no | n/a | n/a | **no** | Owner: Railway scheduled backups and external monitoring. |
| TestFlight build parity (AC-009) | n/a | n/a | n/a | **no** | ASC shows 1.5.1 (1001.24.1); `main` has moved on. A new native build is needed only if native code changed. |
| Check My Form | hidden by flag | yes | n/a | n/a | Intentionally disabled; re-enable only after independent accuracy verification. |

## Does the next deployment need a new native TestFlight build?

Everything in this batch is web (`public/*`, `server.js`, `repair-manager.js`, `entitlement-store.js`). Railway serves these live
and installed apps pick them up through the web-build fingerprint update path, so **no new native build is required for this batch**.
A native build is only required when `mobile/` changes, or when `RW_MIN_NATIVE_VERSION` must be raised. Whether the last
TestFlight upload (`50697155157`, built from `2b61a127`) contains the earlier Watch changes is an App Store Connect fact the
owner must confirm (AC-009). Railway deployment status has not been verified from here (no authenticated Railway access).

## Software defects vs. blockers

- **Actionable software (no owner needed):** hosted verification of this batch; multi-host entitlement store design; process-local AI spend controls.
- **Owner authentication/configuration:** Railway token and env vars, backups/monitoring, App Store Connect reconciliation.
- **Physical device:** Watch voice, Bluetooth audio, HealthKit, widgets, Live Activities, StoreKit sandbox (`docs/PHYSICAL_DEVICE_ACCEPTANCE.md`).
- **Owner approval:** exercise-demo rollout, public App Store submission (held).
