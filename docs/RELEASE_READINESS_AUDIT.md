# BeyondRep release-readiness audit

Baseline written 2026-12-19. Release evidence and privacy inventory refreshed 2026-12-20.

**Verdict: not ready for commercial release.** The web app and the iPhone, watch, widget and Health integrations are
implemented and pass automated and simulated tests. Release still depends on things no test here can stand in for:

- the outstanding physical-device checks (`docs/PHYSICAL_DEVICE_ACCEPTANCE.md`); limited Watch pairing evidence exists
- the owner-blocked items below: payments, accounts and sync, live-model quality, cost measurement and legal review
- App Store Connect privacy answers, which only the owner can submit

**Verification levels**
- **Automated:** Node or Chromium tests.
- **Simulated:** Chromium with a fake iPhone app behind the bridge.
- **Physical:** seen on Robert's iPhone or Apple Watch.

## 1. Release areas

| Area | Implemented | Automated / simulated evidence | Physical | Gaps that matter |
|---|---|---|---|---|
| Data preservation | Local IndexedDB; Settings backup and restore; independent active-workout backup; migration gate (`data-coverage` test lists every saved record) | `migration_accept`, `populated_migration_accept`, `backup_active_accept`, `backup-integrity.test.cjs`, `data-coverage.test.cjs` | — | Updating over an installed TestFlight build (Gate C) is not recorded. There's no cloud copy, so a lost phone without a backup loses data (RW-P56.03, sync, blocked on owner). |
| Permissions | Camera, microphone, Health read and write, notifications: each asked only when the feature is used, and each denial handled | `device_integration_sim_accept` (denied Health and notifications), camera and mic denial suites | Partial: the watch and widget are installed | Health-denied and notification-denied paths are simulated only. |
| Offline | Service worker shell inside WKWebView (`WKAppBoundDomains`); offline workout; queued diagnostics; Health retry queue; watch taps queued on the watch | RW-38 evidence [45]; `device_recovery_sim_accept` | — | Opening the iPhone app offline after a first launch is unverified on a device. |
| Automatic updates | Web updates apply themselves at a safe moment: never during a workout, a Coach conversation, an open sheet, unsaved typing, speech or media, and never in a loop (`public/app-update.js`, built by the other Claude session; the iPhone app's background signal also reaches it). An iPhone build that lacks something the web app relies on shows a TestFlight update card naming what the update adds. | `app-update.test.cjs`, `native_update_notice_accept` | — | Needs one real update on the iPhone (checklist §1). |
| Privacy | Coach accounts and access credentials exist; workout records remain local unless a feature explicitly sends or exports data. Diagnostics hold no health values, workout IDs, weights or credentials. Privacy manifests for all four bundles (verified in PR #934's compile). Usage strings for every permission. | `diagnostics_pipeline_accept`, `device_integration_sim_accept` leak check, CI manifest check | — | App Store Connect privacy label (owner). Legal review of health data handling (RW-37.03, owner). |
| Accessibility | WCAG 2.1 A/AA checks, 200% text, 44 px targets, reduced motion, visible focus, in both themes | `accessibility_accept` (axe-core when `REPWRIGHT_AXE` is set) | — | VoiceOver on a real iPhone and on the watch is untested. |
| Performance | Startup and history-scale fixtures (150,000 sets in the records replay) | QA register; records replay | — | Battery and thermal behaviour over a full workout with the watch is unmeasured (RW-34.01, device). |
| Recovery | Active workout survives termination; Health retry with rising sync version; watch re-sync on foreground; stale or duplicate watch taps refused; integration failures logged | `device_integration_sim_accept`, `device_recovery_sim_accept`, `watch_command_fuzz_accept` (seeded random interleavings) | — | Device restart mid-workout and a real watch disconnect are simulated only. |
| Diagnostics | Owner Center: testers' issues, plus iPhone & Watch checks with pass, fail or not checked and plain-language causes | `diagnostics_pipeline_accept`, `device-checks.test.cjs`, owner checks in `device_integration_sim_accept` | — | Needs the next TestFlight build installed. |

## 2. Requirements review (item 9)

The authoritative text is in the owner's private checklists. The Checklist 1 reconciliation (project doc
`claude/checklist-1-reconciliation-registry.md`, Dec 7) found no buildable items left. Since then, these
"blocked" items have moved:

- **RW-35.01 (native entitlements and signed build):** partly addressed. CI now checks the bundle ID, build number, arm64 architecture, that the watch app and complication are embedded, and that each bundle has a privacy manifest. A full signed-entitlement listing still needs the archive's log or the owner's device.
- **RW-35.02 (iPhone and Watch HR, workout sync, duplicates, lock screen, Live Activities, App Intents):**
  - Built and simulated: workout save with sync identifiers and no duplicates, the watch app, the complication, the widget and Log set.
  - Live Activities: built after the owner chose them (2026-12-19). Simulated and compiled; not yet seen on a device.
  - Genuinely unfinished: App Intents (Siri and Shortcuts). This is a new native feature, held for the owner's decision.
- **RW-P56.05 (reconcile Apple Health, Watch and other data by source IDs):**
  - Done: BeyondRep's own workouts carry the source ID `beyondrep:<id>`, and imported heart rate is labelled as measured.
  - Workouts recorded by other apps: built after the owner chose it (2026-12-19). They're imported from Health into history and skipped when already imported, deleted on this phone, BeyondRep's own, or recorded during a BeyondRep workout. Simulated only.
- **RW-P58.02 (reminders):** done, as iPhone notifications (TestFlight run #28).

Still blocked, unchanged:
- payments (RW-32)
- cost measurement (RW-33)
- live-model benchmarks (RW-01)
- multi-device sync and accounts (RW-P56.03, RW-37.01)
- Alice integration on real builds (RW-36)
- voice listening reviews (RW-VOICE.11, .13, .14 are partial)

Coach, voice and audio items belong to the other session and Dot; they're listed here only for completeness.

Nothing in this review was rebuilt.

## 3. What the owner needs to do before a wider release

1. Install the next TestFlight build and work through `docs/PHYSICAL_DEVICE_ACCEPTANCE.md`.
2. Fill in the App Store Connect privacy questionnaire. Health data is stored on the device; diagnostics hold technical data only.
3. Decide on Live Activities and App Intents (build or defer), and on accounts, sync and payments.
4. Gate C in `docs/testflight-device-acceptance.md`: update over an installed build and confirm all data stays.

## 4. Exact internal release evidence

- The Watch Coach beta (#1034) passed Full Browser, Phase 2, WebKit, offline release and unsigned native checks on the exact merge tree, then reached Railway at `8b8f45f3`. Apple accepted the signed iPhone and Watch build **1.5.1 (1001.53.1)** and confirmed internal tester availability on December 20. That does not establish external-group access or installation.
- The Watch can send dictated questions to a foreground iPhone. In the mounted Watch bridge test, a spoken request to undo a completed set is refused and the set remains saved. Physical dictation, selected-voice playback, Bluetooth/music coexistence and exactly-once Watch Log set still need device evidence.
- StoreKit remains a release blocker. `/api/entitlements` and `/api/subscriptions/verify` currently derive the subject from access credentials; `/api/account/delete` uses the signed Coach account namespace. Signed Apple receipt verification is not proof of BeyondRep account ownership. A restored renewal can also have a transaction ID different from the original; the signed transaction parser returns both IDs but the verify route records only the current ID. Verify stable account binding and the renewal chain together before activating products. Confirm sandbox purchase, restore, renewal, refund, Family Sharing and preservation of lifetime Elite on two isolated accounts.
- **NO-GO for public submission.** A signed internal build is not commercial certification.

## Appendix: privacy data-flow inventory to verify

Use the exact release configuration and provider retention rules to complete App Store Connect; this inventory
is not a submitted label or a legal conclusion. Do not carry forward the earlier assumption that there are no
accounts or that all transmitted data is unlinked. Classify only after checking whether data leaves the device,
is retained, and is linked by this app or its providers.

| Area | Observed data flow or owner check |
|---|---|
| Contact info and identifiers | Sign-in stores normalized email, display name and an account ID; Coach account sessions and separate device access exist. Review account-linked Coach memory, provider payloads and any identifiers stored in usage records. |
| Fitness, Health and User Content | Workout logging normally stores data on-device. Opted-in Coach requests can send selected workout and profile context, chat and optional Health-derived context. Check selected fields and retention per path, including saved Coach memory and user-submitted feedback. |
| Audio Data | Live Coach uses the configured voice provider after consent. Review streaming inputs and provider retention. Watch dictation and Coach synthesized playback are distinct paths; neither implies that the app stores raw Watch microphone audio. |
| Photos or Videos | Progress photos and local form analysis are separate from meal and equipment estimates. Opted-in AI estimates can send images. Meal clips can supply a locally selected still; do not assume the full clip or audio is sent. |
| Diagnostics and usage | Review technical incident and opted-in diagnostic payloads separately from feedback, Coach memory and usage ledger. Do not infer Apple classification from the absence of raw health or transcript values in an incident export. |
| Purchases | Subscription verification can send signed StoreKit transaction information to the server; server purchase records are separate from card/payment information. Verify account linkage and the live product configuration. |
| Location, barcode and tracking | Review outdoor workout and route-sharing flows separately from barcode lookup. Confirm actual location transmission, provider destinations and any tracking against the exact release, not from a blanket local-only statement. |

## Coach natural-language architecture (2026-12-20)

Release blocker until resolved: two owner-reported Coach execution failures (#1051, #1052) where the AI understood a request but couldn't turn it into a saved change. Fix in PR #1053, pending production verification. The permanent architecture rule and compliance check are in [NATURAL_LANGUAGE_ARCHITECTURE.md](NATURAL_LANGUAGE_ARCHITECTURE.md). Merge blocking requires the owner to make "Natural Language Architecture Compliance" a required check on `main`.
