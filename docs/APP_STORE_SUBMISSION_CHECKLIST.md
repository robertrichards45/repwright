# BeyondRep App Store Submission Checklist (Target: Jan 1, 2027)

This checklist separates **implemented/verified** items from **external App Store Connect / owner actions**. Do not mark external items complete until verified in App Store Connect.

## In-Repo Readiness
- **Account deletion & data wipe:** Account-scoped deletion (`wipeOwnerData` in `coach-memory-store.js` + `buildAccountDeletionSummary` in `public/subscriptions.js`), preserving clear disclosure that StoreKit subscriptions are canceled in Apple Account settings.
- **Subscription & Family Sharing disclosures:** Essential / Pro / Elite descriptions, 24-hour auto-renewal notice, Restore Purchases guidance, and Family Sharing personal-data isolation (`public/subscriptions.js`).
- **Health & privacy framing:** Non-medical disclaimers, measured vs. estimated vs. user-reported provenance (`public/wearable-health-adapter.js`), and no raw health/chat text in diagnostics (`diagnostics-store.js`).
- **Offline workout resilience:** IndexedDB-first logging, atomic `commitFinishedWorkout`, and queued sync (`public/db.js`).

## External Owner Actions Required (App Store Connect)
1. Publish hosted **Privacy Policy** and **Terms of Use** URLs and link them in App Store Connect & in-app Settings.
2. Keep **Essential free**; do not create a paid Essential product. Configure only owner-approved **Pro** and **Elite** products, offers, Family Sharing eligibility and App Store Server Notifications v2 after authenticated account ownership and restore are verified. An identifier in source is not approval to configure or activate a product.
   - **Plans approved 2026-12-23:** Pro `com.beyondrep.pro.monthly` $9.99/month and `com.beyondrep.pro.annual` $59.99/year (add a **7-day free trial** introductory offer to both Pro products; the app shows the trial only when StoreKit confirms `isEligibleForIntroOffer === true`); Elite `com.beyondrep.elite.monthly` $19.99/month and `com.beyondrep.elite.annual` $119.99/year. All four in one subscription group so upgrades and downgrades work. AI allowances (Essential 5 Coach messages a week; live voice Elite only) switch on with `RW_PURCHASES_OPEN=1` (`plan-limits.js`) or for specific preview/App Review accounts via `RW_PURCHASES_PREVIEW_EMAILS`.
   - **App Store Server Notifications V2 & `RW_APPLE_ROOT_CA_PEM`:** Point both Production and Sandbox Server URLs in App Store Connect to `https://<your-railway-domain>/api/subscriptions/apple-webhook`. Set `RW_APPLE_ROOT_CA_PEM` in Railway to Apple's **Apple Root CA - G3** certificate in PEM format (download from `https://www.apple.com/certificateauthority/`). Do **not** set `RW_APPLE_WEBHOOK_SECRET` — Apple does not send an `x-apple-webhook-secret` header; webhook authentication relies on cryptographic verification of Apple's signed `signedPayload` JWS against `RW_APPLE_ROOT_CA_PEM`. Verified Sandbox transactions are accepted safely in production (for App Review & TestFlight) and stored with `environment: "Sandbox"` strictly excluded from production revenue and production entitlement records.
3. Complete **App Privacy** nutrition-label questionnaire in App Store Connect matching HealthKit, Fitness, Identifiers, and Diagnostics usage.
4. Provide **App Review** demonstration account credentials + review notes (including Apple Watch / HealthKit / Coach voice notes and iOS foreground wake-phrase note).
5. Upload final **iPhone / iPad / Apple Watch screenshots**, age rating, and signed release build from `.github/workflows/ios-testflight.yml`.

## Release evidence to record
- Exact GitHub release revision and regression runs, Railway revision and storage/isolation verification, and the signed Apple build available to the intended TestFlight group.
- StoreKit Sandbox/TestFlight evidence for two isolated app accounts: purchase and restore, renewal and refund/revocation, Family Sharing, and preservation of lifetime Elite during tier changes.
- Physical-device results for wake phrase, music and Bluetooth, lock/fold/resume, Watch and HealthKit, and the Home Screen widget. TestFlight availability is not public approval.
- **Public submission: NO-GO** until the mandatory checks are verified and the owner explicitly authorizes submission.
