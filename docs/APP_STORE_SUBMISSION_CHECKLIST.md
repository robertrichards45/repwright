# BeyondRep App Store Submission Checklist (Target: Jan 1, 2027)

This checklist separates **implemented/verified** items from **external App Store Connect / owner actions**. Do not mark external items complete until verified in App Store Connect.

## In-Repo Readiness
- **Account deletion & data wipe:** Account-scoped deletion (`wipeOwnerData` in `coach-memory-store.js` + `buildAccountDeletionSummary` in `public/subscriptions.js`), preserving clear disclosure that StoreKit subscriptions are canceled in Apple Account settings.
- **Subscription & Family Sharing disclosures:** Essential / Pro / Elite descriptions, 24-hour auto-renewal notice, Restore Purchases guidance, and Family Sharing personal-data isolation (`public/subscriptions.js`).
- **Health & privacy framing:** Non-medical disclaimers, measured vs. estimated vs. user-reported provenance (`public/wearable-health-adapter.js`), and no raw health/chat text in diagnostics (`diagnostics-store.js`).
- **Offline workout resilience:** IndexedDB-first logging, atomic `commitFinishedWorkout`, and queued sync (`public/db.js`).

## External Owner Actions Required (App Store Connect)
1. Publish hosted **Privacy Policy** and **Terms of Use** URLs and link them in App Store Connect & in-app Settings.
2. Configure **StoreKit 2** In-App Purchase products (**Essential**, **Pro**, **Elite**) + Family Sharing eligibility + App Store Server Notifications v2.
3. Complete **App Privacy** nutrition-label questionnaire in App Store Connect matching HealthKit, Fitness, Identifiers, and Diagnostics usage.
4. Provide **App Review** demonstration account credentials + review notes (including Apple Watch / HealthKit / Coach voice notes and iOS foreground wake-phrase note).
5. Upload final **iPhone / iPad / Apple Watch screenshots**, age rating, and signed release build from `.github/workflows/ios-testflight.yml`.
