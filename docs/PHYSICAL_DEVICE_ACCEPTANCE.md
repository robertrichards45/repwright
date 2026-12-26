# BeyondRep — Consolidated Physical-Device Acceptance Procedure

Use this single checklist on a physical **iPhone + Apple Watch + Bluetooth Headphones** before App Store submission (Issue `#1019`). Automated CI and source-code bridge checks do **not** substitute for these hardware tests.

## 1. Hands-Free Audio, Wake Phrase & Music Coexistence (iPhone + AirPods/Bluetooth)
1. Start Apple Music or Spotify through Bluetooth headphones.
2. Open BeyondRep, start a guided lifting workout, and verify Coach introduces the workout and starting weight without killing music playback.
3. Lock the iPhone screen during an active rest timer.
4. Confirm:
   - Rest timer completion speaks Coach's cue through Bluetooth headphones while locked.
   - Music ducks cleanly during Coach speech and automatically restores afterward.
   - Saying `"Hey Coach"` re-arms reliably after Coach finishes speaking and after a voice session closes.
   - Speaking a long multi-clause sentence (e.g., 15–20 seconds with a natural pause) is not cut off prematurely.
   - Interrupting Coach mid-sentence stops playback and captures the new request without dropping conversation context.
   - Turning Bluetooth headphones off/on mid-workout recovers audio routing cleanly.

## 2. Apple Watch End-to-End Verification
1. Verify installed iPhone and Apple Watch build numbers match TestFlight.
2. Start a workout on iPhone; confirm Watch shows the active exercise, target reps/weight, heart rate, and stays open on wrist-raise.
3. Log a set from Apple Watch; confirm iPhone updates immediately with zero duplicate sets.
4. Put iPhone in Airplane Mode briefly, log 1 set on Watch, reconnect; confirm queued set syncs once with no data loss or duplication.
5. Tap **Talk to Coach** on Apple Watch; verify immediate listening without manual text entry and confirm spoken response routes cleanly.

## 3. StoreKit Sandbox & Commercial Purchase Gate
1. With `RW_PURCHASES_OPEN=0` (beta): confirm `#subscriptions` displays **"Free during the beta"** with no buy buttons.
2. In Sandbox environment with `RW_PURCHASES_OPEN=1` and `RW_APPLE_ROOT_CA_PEM` set:
   - Load Pro Monthly ($9.99), Pro Annual ($59.99), Elite Monthly ($19.99), Elite Annual ($119.99).
   - Complete purchase -> verify server JWS receipt validation (`/api/subscriptions/verify`) grants tier entitlement.
   - Test cancellation, failed purchase, upgrade (Pro -> Elite), downgrade, and **Restore Purchases** on a second signed-in device.
   - Sign out and sign into a different account -> verify strict account isolation (zero leaked memory, workouts, or entitlements).
