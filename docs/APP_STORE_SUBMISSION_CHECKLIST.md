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
   - **Plans approved 2026-12-23:** Pro `com.beyondrep.pro.monthly` $9.99/month and `com.beyondrep.pro.annual` $59.99/year (add a **7-day free trial** introductory offer to both Pro products; the App Store purchase sheet shows it, the app doesn't claim it); Elite `com.beyondrep.elite.monthly` $24.99/month and `com.beyondrep.elite.annual` $179.99/year (Elite raised from $19.99 and $119.99, matching App Store Connect; owner decision 2026-12-28). All four in one subscription group so upgrades and downgrades work. AI allowances (Essential 5 Coach messages a week; Pro 400 a month plus AI photo analysis; Elite also 150 live voice minutes a month) switch on with `RW_PURCHASES_OPEN=1` (`plan-limits.js`).
3. Complete **App Privacy** nutrition-label questionnaire in App Store Connect matching HealthKit, Fitness, Identifiers, and Diagnostics usage.
4. Provide **App Review** demonstration account credentials + review notes (including Apple Watch / HealthKit / Coach voice notes and iOS foreground wake-phrase note).
5. Upload final **iPhone / iPad / Apple Watch screenshots**, age rating, and signed release build from `.github/workflows/ios-testflight.yml`.

## Subscriptions: how it works now (2026-12-28, owner decision: 1.0 ships with paid plans)
- **Do not set `RW_APPLE_WEBHOOK_SECRET`** (Apple never sends it; the server ignores it) and `RW_APPLE_ROOT_CA_PEM` is not needed (Apple's root is pinned). App Store Server Notifications V2, for both production and sandbox: `https://repwright-production.up.railway.app/api/subscriptions/apple-webhook`.
- Sandbox purchases (App Review, TestFlight) work on the production server and are never counted as subscribers.
- Buying needs a signed-in BeyondRep account. Apple is told a purchase is delivered only after the server has saved it.
- `RW_PURCHASES_PREVIEW_EMAILS` (comma separated) opens plans and limits for those signed-in accounts only: use it for the App Review demo account and the owner before launch.
- Live voice is counted in minutes by the server's clock, which also hangs the call up with OpenAI (`live-voice-meter.js`). Against the spending cap a minute counts $0.07 (`$0.03` on a mini model); set `RW_LIVE_VOICE_USD_PER_MINUTE` once real bills are known. `RW_AI_GLOBAL_BUDGET_USD` (default $100 a month for everyone together) must be raised to match subscriber numbers, or AI stops for all when it is reached.
- `RW_PURCHASES_OPEN=1` shows the plans and turns on plan limits. Owner approval first. Purchases need a build that includes this change; older builds ask people to update.

## Release evidence to record
- Exact GitHub release revision and regression runs, Railway revision and storage/isolation verification, and the signed Apple build available to the intended TestFlight group.
- StoreKit Sandbox/TestFlight evidence for two isolated app accounts: purchase and restore, renewal and refund/revocation, Family Sharing, and preservation of lifetime Elite during tier changes.
- Physical-device results for wake phrase, music and Bluetooth, lock/fold/resume, Watch and HealthKit, and the Home Screen widget. TestFlight availability is not public approval.
- **Public submission: NO-GO** until the mandatory checks are verified and the owner explicitly authorizes submission.
