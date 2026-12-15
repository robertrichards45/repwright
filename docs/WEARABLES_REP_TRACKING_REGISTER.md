# Wearables and hands-free repetition tracking — owner-approved implementation register

Status: foundation started, not a release requirement for initial TestFlight. This register is authoritative for outstanding wearable work; retain it in development handoffs. Do not report a capability as working until independently verified.

## Ownership and sequencing
- Codex: wearable adapter contracts, native watch companion, permissions, session transport, persistence, tests and provider integrations.
- Dot: after current Coach stability assignments, connect verified rep proposals to existing Guided set review, voice correction, rest and feedback flows. Do not introduce a competing workout/audio controller.
- Claude: after current assignments, premium Wearables & Smart Tracking settings and accessibility, with capability-based labels.
- Claude Duet: evaluate provider costs/licensing and owner controls, without purchasing or committing to services.
- Keep current TestFlight work moving. Feature flags off until each integration is verified. Review active PRs before editing shared code.

## Implemented in this branch
- [x] Provider-independent, local, opt-in rep proposal gate in public/wearable-reps.js.
- [x] Default-off preferences; validate exact session/set/exercise/capture identity, connection, permission, supported movement, confidence and reasonable integer rep count.
- [x] Review-only result; no persistence or inferred weight; no paid AI calls.
- [x] Unit test source for positive and negative cases. Run CI before merge.
- [ ] Browser/native integration, device tests and actual motion acquisition (not implemented).

## Phase 1 — Apple Watch
- [ ] Reuse existing HealthKit heart-rate import and docs/APPLE_HEALTH_EXPANSION_PLAN.md; avoid duplicate permissions, readings and prompts.
- [ ] Add watchOS companion target using supported WatchConnectivity / HealthKit workout session APIs and Core Motion; validate signing, provisioning and deployment requirements.
- [ ] Explicit user opt-in, per-feature permissions, revocation, pause, disconnect, battery and foreground/background lifecycle. No raw motion uploads by default. Avoid HealthKit writes unless separately approved.
- [ ] Wearable capability negotiation, authenticated paired session, monotonically ordered capture IDs, timestamps, bounded messages, reconnect, stale-message and replay rejection. Never trust a device-supplied confidence score without validated algorithm provenance.
- [ ] Exercise-specific local rep detector, calibration (wrist, orientation, handedness, exercise variant), range-of-motion/cadence filtering, start/stop gating. Begin with validated supported movements only; stationary wrist and ambiguous motions must fall back to voice/manual. Do not infer weight, form safety, pain or muscle fatigue from motion alone.
- [ ] Independent labelled motion fixtures and physical-watch validation across users, tempos, partial reps, warm-ups, walking, rest, supersets, wrist changes, different watch models. Document error rates and coverage; establish release thresholds before advertising accuracy.
- [ ] Integrate proposal gate with existing exact-set review and atomic verified save. Coach reads detected count and accepts verbal correction; manual entry always possible. Never auto-commit uncertain data. Recheck capture identity at write, idempotency, current workout revision, and persist readback before announcing saved.
- [ ] Automatic set-end detection as separate opt-in; initial version proposes only, requires confirmation. Rest starts once after verified completion. Existing guided exercise feedback after last set preserved.
- [ ] Optional watch haptics, target-rep cues, spoken counting, rest countdown, wrist controls, pause/resume, next exercise. Preserve music and audio ownership; no extra mic sessions. Wearable disconnect seamlessly returns to normal workflow.
- [ ] Tempo and performance trends only on validated movements; qualify movement speed as estimate, not medical/fatigue diagnosis. Progression uses confirmed counts, known weights and client feedback.

## Settings and controls
- [ ] Wearables & Smart Tracking: automatic rep counting, heart-rate import (existing), automatic set detection, confirm detected reps, automatic rest after confirmation, watch workout controls, spoken rep count, haptics, tempo/performance feedback.
- [ ] Rep counting and set detection default off; confirmation required until independently validated. Unsupported/unconnected controls visibly unavailable; never imply live support.
- [ ] Voice changes via existing verified settings path, including turn off rep counting; immediate cancellation of pending captures; settings persist and restore safely; user can change individual switches and use manual logging.
- [ ] Accessible status, permissions, connected device and supported exercises; no new subscription promises until capabilities verified.

## Phase 2 — multi-provider wearable adapter
- [ ] Common adapter contract for provider capabilities, permission status, connection lifecycle, live heart rate, motion availability, rep proposals, workout controls, sync and recovery data; normalized units, timestamps, provenance and deduplication.
- [ ] Garmin: evaluate Connect IQ companion and supported health APIs, pairing, motion access and device coverage; verify developer approval/licensing before implementation.
- [ ] Samsung Galaxy Watch and Google Pixel Watch / Wear OS: native watch companion and supported sensors; Android phone support and cross-platform pairing limitations explicitly documented. Do not promise iPhone pairing for incompatible watches.
- [ ] Fitbit, Amazfit, WHOOP and Oura: verify approved API/SDK access, OAuth, scopes, rate limits, commercial terms and available metrics. Start with supported health/activity/recovery sync. Do not claim real-time motion or rep counting where unavailable.
- [ ] Optional Bluetooth heart-rate standard integration where supported, with no claim of motion access.
- [ ] Provider credentials server-side only where required, minimal scopes, consent, revocation and deletion; no scraping or unsupported API access. No new fees without owner authorization.
- [ ] Deduplicate Apple Health/provider imports; prefer explicit source and time window; avoid double-counting workouts, steps, energy and heart rate.
- [ ] Device capability matrix maintained from actual validated devices, not brand-level assumptions.

## QA / release gates
- [ ] Add unit tests, integration tests, synthetic sensor fixtures, full user workflows and physical-device runs with real Apple Watch; add provider-specific hardware acceptance before enabling each adapter.
- [ ] Isolated synthetic QA accounts, no real personal workout history, no Apple Health writes during test, no production subscription mutations.
- [ ] Test toggle off mid-set, duplicate/out-of-order events, invalid counts, disconnect/reconnect, phone lock, pause, permission denial, manual/voice correction, wrong exercise, stale workout and data save failure; no duplicate logging or false completion.
- [ ] Integrate sanitized diagnostic codes with repair queue; technical outcome only, no motion streams, workout details, health data or transcripts. Avoid claiming inferred failures as proven.
- [ ] Local deterministic motion analysis; no AI request per repetition. Verify battery/performance and API costs. Use actual measurements, not simulated results, for user-facing claims.
- [ ] Keep feature disabled until code, UI, end-to-end and physical wearable verification passes. Report each verification level separately. Do not block core TestFlight on expansion.
- [ ] Update this register and agent handoff after every batch, mark completed only with evidence and PR/test references.

## Conditional compatibility guidance — supplemental owner requirement
- [x] Add deterministic natural-language guidance for unsupported or unverified device capabilities, disconnected watch, missing motion permission, unsupported movement, known fit issue, and poor signal quality. Validated ready context produces no warning. Gate rejects unavailable captures.
- [ ] Populate capability facts from validated model/firmware/phone OS and exercise-specific adapters; never assume a Garmin or any other brand is incompatible solely from its name.
- [ ] On viewing or attempting to enable a feature, show only relevant limitations. Explain what works, what cannot be counted reliably, why if known, and the voice/manual alternative. Distinguish "not supported" from "not tested yet"; no fabricated device diagnosis.
- [ ] Let users select or identify their exact watch model when automatic identification is unavailable. Use a verified compatibility matrix with source and verification date. If no device is selected, show setup guidance rather than blanket warnings.
- [ ] Use plain language in settings and optional spoken Coach prompts. No technical codes or unexplained confidence values in user copy. Don't repeat the same notice every set; notify once per meaningful status change and allow viewing again. Keep persistent unavailable state visible.
- [ ] When a garment, wrist strap, watch fit, or exercise interferes with tracking, provide specific practical guidance only if reported by the user or supported by validated sensor evidence. Do not pretend to detect clothing or fit from unavailable data. Avoid unsafe tightening or removing protective gear.
- [ ] Recheck on device/firmware change, permission revocation, reconnect and exercise change. Never enable unsupported capture, silently guess repetitions, disable unrelated supported metrics, or prevent ordinary workout use.
- [ ] Add user-interface, accessibility, spoken prompt deduplication, and real-device acceptance tests. No warnings for a validated compatible watch in a supported exercise with good signal.

## Device capability registry and warning lifecycle — foundation batch
- [x] Added provider-neutral device registry keyed by exact provider, model, firmware, phone OS and adapter version; evidence reference and verification date required. Conflicting or missing entries remain unverified. Production registry deliberately empty until actual device evidence exists.
- [x] Separate observed connection/permission state from reviewed feature capabilities; a device's own claim of validation cannot enable rep counting.
- [x] Settings preview may check device readiness without an active exercise; runtime proposals still require a verified supported exercise and an active exact set.
- [x] Added ephemeral warning tracker: unchanged limitation is not repeatedly spoken; reset on recovery, opt-out or device change. Persistent visual status and integration remain outstanding.
- [x] Added regression tests to standard npm test command. Hosted test execution not yet confirmed.
- [ ] Connect the trusted native adapters to registry; maintain evidence dates and exact version coverage. No fixture may be promoted into production evidence.
- [ ] Render preview and status in settings; wire warning tracker to existing Coach audio path, not a separate player. Verify accessibility, state transitions and physical-device behavior.

## Experimental motion detector foundation
- [x] Added local calibrated scalar cycle detector (public/wearable-motion.js) with hysteresis, duration bounds, incomplete-cycle rejection, duplicate/out-of-order timestamp and sensor-gap rejection, and mean cycle duration.
- [x] Added synthetic fixtures to standard npm test. No live AI or device sensor access in this batch.
- [ ] Verify the detector tests in CI; no physical-device or exercise accuracy evidence yet.
- [ ] Implement trusted per-device/exercise sensor projection and calibration, orientation handling, sampling and noise filters, and labelled real motion validation. The synthetic scalar thresholds are not production calibration.
- [ ] Connect detector to exact-set lifecycle with opt-in, disconnect and permission cancellation, stale capture rejection, manual correction and confirmed existing save path. Never translate detector usability into a fabricated numerical confidence score.
- [ ] Validate partial repetitions, stationary wrists, non-exercise movement, variable tempo and interrupted sessions on real devices before enabling. Do not infer completion, weight or safe form from a cycle count.

## Exact-set capture lifecycle foundation
- [x] Added wearable-capture.js: bounded in-memory capture manager binds a capture to exact device identity, connection epoch, workout revision, session, exercise and set.
- [x] Cancels on opt-out, permission/connection loss, changed exercise/workout/device, expiry or unreliable stream. Ignores unrelated late packets. Capture IDs cannot be reused within the manager lifetime.
- [x] Returns review-only experimental counts and estimated cycle duration; explicit confirmation may correct the count and returns a single save candidate. Does not write any workout or trigger rest.
- [x] Added synthetic lifecycle regression tests to standard npm test.
- [ ] Integrate with trusted native adapter, reviewed exercise-specific calibration registry and actual application settings/active workout state; prevent caller-supplied fabricated validation or confirmations. Production feature remains off.
- [ ] Wire lifecycle updates to every relevant context change including background/pause and wearable disconnect; use unique non-reusable capture IDs across restarts. Existing atomic set writer must independently revalidate revision, enforce durable idempotency and read back successful save before Coach announces completion or starts rest.
- [ ] Verify hosted regression suite and physical watch/phone behavior. These fixtures prove only the synthetic state-machine contract, not device accuracy or end-to-end behavior.

## Reviewed exercise calibration foundation
- [x] Added wearable-calibration.js: exact device identity, exercise ID, wrist, crown orientation and projection-version calibration lookup; validates detector parameters and requires evidence reference and verification date. Conflicting entries fail closed.
- [x] Capture manager now selects calibration from registry, not arbitrary caller thresholds; cancels if wrist/orientation/projection changes during capture.
- [x] Synthetic tests cover missing evidence, mismatches, duplicate records, production default-off and context changes.
- [ ] Actual production calibration entries remain empty. Before adding any, collect labelled physical-device traces, document per-exercise error rates and independent validation, review evidence and approved thresholds; no synthetic fixtures in production.
- [ ] Implement native sensor projection and calibrated stream transport, validate device registry and authenticated connection at runtime, integrate verified writer and settings. No native access or workout writes in this batch.
