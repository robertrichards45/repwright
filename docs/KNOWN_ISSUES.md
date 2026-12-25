# BeyondRep — known issues and evidence gaps

- Physical iPhone camera accuracy and lock-screen/AirPods/Watch behavior are not verified by the README.
- Cross-device accounts/sync, Apple Health, Apple Watch controls and direct Alice integration are listed as remaining work or provider/device dependent.
- Recent agent reports and test counts may be stale or attached to different commits; verify exact SHAs and CI runs.
- Do not conflate `BeyondRep-Health` with `robertrichards45/repwright` without an explicit repository decision.

## User-reported regressions — current unresolved list

- Coach review failure is not reproduced in local fixtures; verify against the failing provider/build/device state.
- Native Apple Watch heart-rate readback and interval-set attribution need a paired physical Watch/HealthKit run.
- Native Apple Music/audio-session persistence after closing the music sheet needs physical iPhone verification, although local browser music-preservation scenarios passed.
- Realtime voice transcript persistence needs physical dictation/reconnect/reload verification; the source now saves finalized voice turns to Coach chat.
- Full release readiness remains blocked by the pre-existing exercise-art register failure, TestFlight/source-SHA reconciliation, physical acceptance, StoreKit/account binding, AI spend controls and other master-context blockers.
