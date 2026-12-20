# Live sandbox diagnostics and self-repair — status

Owner directives (Dec 14, 2026): live sandbox testing for the TestFlight beta (target Dec 16) and the self-repair
supplement. This file records what exists, how it fits together, and the honest state of each release-gate item.
The directives themselves are private; this is the implementation record.

## How it fits together

| Part | Where | What it does |
| --- | --- | --- |
| Event schema, redaction, fingerprints, aggregation, build comparison, overview, recovery registry, repair directives | `public/diagnostics.js` (shared by app, server, tests) | One schema; every field outside it is dropped, so no free text, workout, meal, health, conversation, audio or account data can travel. Unknown codes become `app.unknown`. |
| Device journal (existing, BR3-20) | `public/incidents.js`, `noteIncident` in `public/app.js` | Unchanged; every incident is now also forwarded to the central queue. |
| Offline queue and upload | `diagRecord` / `diagFlush` in `public/app.js` | Bounded queue (300) in IndexedDB; batches of 50 to `POST /api/diagnostics`; the server returns the ids it stored and exactly those leave the queue; backoff 30 s → 30 min; flush on reconnect, when the app goes to the background, and every minute. |
| Coach lifecycle | `diagWatchCoach` (wraps every Coach request routed through `ask`), `requestAi` stages | Correlation id per request; stages `requested → ai-sent → ai-received`; `coach.no_response` after 60 s at the stage reached (suspected while waiting on AI); `coach.unprocessed` when a request produced no message, sheet, page change or notice; `coach.done` with timing for the success rate. Ignored while the app is in the background. |
| Verified action execution | `confirmCoachChange` | A program change is read back from storage independently; on mismatch Coach says it couldn't confirm the save (never "Saved") and `coach.action_unverified` is recorded. Existing `save.unverified` / `coach.change_failed` paths are kept. |
| Builder validation | `public/premium.js` | A generated plan that fails its own safety/fit review is refused (existing) and now recorded as `builder.invalid` (a builder defect). |
| Workout intent validation | `public/workout-intent.js`, `offlineDay` in `public/premium.js` | Every generated day is checked against what was asked for (upper/lower/conditioning/push/pull/named muscles) from catalog metadata; contradicting exercises are replaced and the day revalidated, or the request is refused with a reason. Recorded as `builder.intent_violation` (recovered when repaired). Regression: upper body + leg press. |
| Freeze detection | `diagStart` | Main thread blocked 8 s or more while visible → `app.freeze` (suspected). |
| Crash recovery | boot | After a native crash: the running workout is restored from its on-device checkpoint and recorded as recovered (`workout.restored`); two crashes within 10 min → `startup.crash_loop`. |
| Tester feedback | Coach → "Something went wrong?" | Six one-tap reasons; attaches the last request's correlation id, stage and timing, never words. |
| Consent / disclosure | Settings → Testing diagnostics; one-time notice in the iPhone app | On by default; the iPhone app sends nothing until the tester has seen the notice; "Turn it off" also clears the queue. |
| Central store | `diagnostics-store.js`, `server.js` | Appends to `diagnostics.jsonl` in the same private folder as problem reports (Railway volume `/data`); dedupes by id; 24 MB cap; 90-day retention on read; 60 batches/min per IP. |
| Owner Center | `#owner` (More → Help, shown when the server has an owner key) | Overview, feature reliability, filters (environment, build, feature, severity, device), issues grouped across testers with status, build comparison (new and returning issues), AI request counts from the usage ledger, recovery strategies, sanitized export and repair directives. "Not measured yet" is shown instead of 0 when there is no data. Automated test traffic is separate unless chosen. |
| Owner auth | `RW_OWNER_KEY` | Owner endpoints compare the key in constant time; without the variable they answer 503 and nothing can be read. |

## Environments

`env` on every event: `testflight` (installed iPhone app), `web`, `development` (localhost/LAN), `automated`
(browser automation). The Owner Center defaults to all non-automated diagnostic installations; native, web, development and automated traffic have separate source counts. These are anonymous installation IDs, not people or Apple tester roster entries.
TestFlight and web both talk to the production Railway service today; there is no separate staging backend yet.

## Release gate (§18 / §28) — state on Dec 14

Legend: **D** deployed to Railway and covered by automated tests · **S** simulated only · **N** not done · **P** needs a physical iPhone.

| Item | State |
| --- | --- |
| Diagnostic events collected automatically | D |
| Multiple testers submit securely | D (HTTPS, pseudonymous ids, rate-limited); owner reads need `RW_OWNER_KEY` |
| Personal data isolated | D — schema drops everything outside technical fields; tested with typed text |
| Coach silent failures detected where observable (text path) | D |
| Coach voice / wake / mic stages | **N** — Dot's area; integration point is `window.RWDiagRecord(code, {stage, corr, ...})` |
| Stalled conversations generate events | D for text requests; voice **N** (above) |
| Failed action execution identified | D for program changes and existing save checks |
| Crashes and significant errors recorded | D (existing error/rejection hooks, native crash flag); native crash flag itself **P** |
| Workout execution failures recorded | D for save failures and crash restore; warm-up skipped etc. **N** |
| Timer failures recorded | **N** — `timer.silent` / `timer.stalled` codes exist; Dot to emit from timer code |
| Diagnostics survive connectivity loss | D (tested offline → online) |
| Repeated failures grouped | D (tested: two testers, one issue) |
| Owner can see results | D once `RW_OWNER_KEY` is set |
| Optional tester feedback | D |
| No significant performance cost | S — one 2 s interval and batched writes; not measured on a phone **P** |
| AI usage measurable with safeguards | D — counts by feature from the existing ledger; existing per-minute and daily limits and pause switch. Per-tester AI accounting **N** (requests aren't tied to testers) |
| Sensitive information protected | D (redaction + schema tests) |
| Regression tests pass | D — `test/diagnostics.test.cjs`, `test/diagnostics_pipeline_accept.py` |
| Physical-device limits documented | This file |
| TestFlight environment verified | **P** — needs the first TestFlight build |
| No known critical security/data-integrity defects | None known in this work |

## Not done, and why

- **GitHub issues created automatically** — needs a GitHub token on the server (a secret the owner must approve).
  Instead the Owner Center produces a sanitized repair directive per issue to paste into an issue or an agent.
- **Automatic repair assignment to agents** — no authenticated dispatch exists; directives are generated, never claimed as assigned.
- **Music, Bluetooth, background audio, Apple Watch** — need native signals and a real iPhone.
- **Nutrition validation events** — Codex's nutrition work; codes `nutrition.failed`, `sync.failed` are ready.

## Integration requests

- **Dot:** call `window.RWDiagRecord` from voice/wake/guided/timer code: `mic.failed`, `wake.failed`,
  `voice.no_transcript`, `voice.cutoff` (existing), `timer.silent` (sound not started or not finished when a timer ends),
  `timer.stalled`, `music.interrupted`; pass `stage` from `RWDiagnostics.STAGES` and a `corr` per interaction.
- **Codex:** `nutrition.failed` (barcode/photo/log), `sync.failed`, and per-tester AI accounting if wanted.


## Owner reporting accuracy

Reporting installations are distinct anonymous IDs in retained diagnostic events, and reporting last 24h uses a rolling 24-hour window. The environment breakdown is client-reported QA context, not proof of App Store distribution. A person may use several installations and IDs can change after reinstall/storage reset. Session, response and crash rates describe recorded telemetry only. Informational successes and cancelled requests are not open incident groups; historical reports are preserved and issue closure still requires evidence.

The iPhone integration report shows the number of recorded failures in the last seven days, how many have a subsequent successful result for the same operation and how many operations have no later success. The bounded retained log is exported with known operation/technical cause labels, never arbitrary native text. A recovery of an earlier failure does not certify other operations or erase historical evidence.

### Separate Apple roster reporting (opt-in)

The read-only, owner-key-protected route GET /api/owner/testflight-reporting fetches Apple beta tester records filtered to the app's App Store Connect resource ID. Use a dedicated least-privilege App Store Connect team API key permitted to read beta testers (do not reuse the release/signing credential). Provide the following secrets/settings in the production service, never in the bundled client or a GitHub issue:

- RW_ASC_REPORTING_APP_ID (the numeric App Store Connect app ID)
- RW_ASC_REPORTING_ISSUER_ID
- RW_ASC_REPORTING_KEY_ID
- RW_ASC_REPORTING_PRIVATE_KEY (the P-256 .p8 PEM)

The request only reads beta tester state, deduplicates opaque resource IDs across pages, returns aggregate state counts, caches for five minutes and fails closed to unknown if any page fails. No names, email addresses, IDs, or private keys are returned. API access is optional; unconfigured or unavailable means unknown, not zero. The states are mutually exclusive Apple-reported states; installed is not active today, and unique daily tester activity is not measured by this endpoint. No connection to download, subscription or sales reporting is claimed here. An Android distribution provider can later implement a separate read-only roster adapter; shared anonymous diagnostics are platform-neutral.

References:
- https://developer.apple.com/documentation/appstoreconnectapi/get-v1-betatesters
- https://developer.apple.com/documentation/appstoreconnectapi/betatesterstate
- https://developer.apple.com/documentation/appstoreconnectapi/generating-tokens-for-api-requests
