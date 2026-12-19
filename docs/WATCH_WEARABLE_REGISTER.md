# BeyondRep Apple Watch register

Last audited: 2026-12-19

## Current implementation

- Native SwiftUI watch companion with Today, live workout, progress and rest views.
- WatchConnectivity application-context updates and durable queued set taps.
- Optional HealthKit workout session with live heart rate and Apple Health write-back.
- Watch complication target and build-time HealthKit entitlement gating.
- Explicit assisted rep-suggestion setting using local Core Motion for validated wrist-motion candidates.

## Safety and release gates

Assisted suggestions never create or modify workout sets. Manual confirmation remains required. Automatic logging is not production-ready until a physical Apple Watch test covers both wrists, slow and fast tempos, alternating and simultaneous movement, unrelated wrist motion, false positives, battery use and reconnect behavior.

The watch does not claim always-listening Coach behavior or independent AI operation. The phone remains the workout source of truth for this build.
