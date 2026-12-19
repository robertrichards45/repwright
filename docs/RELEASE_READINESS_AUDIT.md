# BeyondRep release-readiness audit

Written 2026-12-19 (Claude) for the owner's follow-up directive, items 8 and 9.

**Verdict: not ready for commercial release.** The web app and the iPhone, watch, widget and Health integrations are
implemented and pass automated and simulated tests. Release still depends on things no test here can stand in for:

- the physical-device checklist (`docs/PHYSICAL_DEVICE_ACCEPTANCE.md`), none of which is recorded yet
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
| Privacy | No accounts. Diagnostics hold no health values, workout IDs, weights or credentials. Privacy manifests for all four bundles (verified in PR #934's compile). Usage strings for every permission. | `diagnostics_pipeline_accept`, `device_integration_sim_accept` leak check, CI manifest check | — | App Store Connect privacy label (owner). Legal review of health data handling (RW-37.03, owner). |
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

## Appendix: draft App Store Connect privacy answers (owner to confirm)

This is a starting point, worked out from the code on 2026-12-19. It is not legal advice, and the owner submits it.
Apple counts data as "collected" when it leaves the device to the developer or its service providers, including
the AI providers that the BeyondRep server forwards to.

| Apple category | Collected? | Why / where | Linked to the person? | Tracking? |
|---|---|---|---|---|
| Health & Fitness: Fitness | Yes, when AI features are on | Workout context sent to the Coach via the server to OpenAI or Anthropic (`/api/ai`, `/api/live-coach`) | Not linked: there are no accounts. A device access token exists for AI access, so confirm. | No |
| Health & Fitness: Health | Yes, when AI features are on and the person turned on the import from Health, or uses watch heart rate: workouts from other apps and per-set heart rate from the watch are in history and so in the Coach's context | HealthKit data must not be used for advertising, and isn't. | Not linked | No |
| Audio Data | Yes, during Live Coach and voice check-ins | Microphone audio streamed to the voice provider | Not linked | No |
| User Content: Other user content | Yes | Coach chat messages and in-app feedback text (`feedback.js` stores reports) | Not linked | No |
| Diagnostics: Crash Data, Performance Data, Other Diagnostic Data | Yes, when diagnostics are on | `/api/diagnostics` (technical events only; no health values, workout IDs or credentials) | Not linked (random tester pseudonym) | No |
| Identifiers: Device ID | Check | The AI device-access token (`ai-device-access.js`) and the usage ledger (`ai-usage.js`). If the ledger records the token, declare Device ID for App Functionality. | — | No |
| Photos or Videos | No | Camera Coach runs on the device; progress photos stay on the device (encrypted backup is the person's own file) | — | — |
| Product Interaction, Contact Info, Location, Financial Info, Purchases | No | Not collected today. Outdoor run GPS stays on the device; confirm before release. | — | — |

Other items for review:
- Barcode lookups send only the barcode number to Open Food Facts.
- Live Activities and App Intents don't exist, so there's nothing to declare for them.
- Privacy manifests (`PrivacyInfo.xcprivacy`) are present in all four bundles (PR #934's compile).
