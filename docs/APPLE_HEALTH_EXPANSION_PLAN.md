# Apple Health: data BeyondRep should read instead of asking

Owner request (Dec 14, 2026): in the iPhone app, stop asking for data that Apple Health or Apple Watch
already has. Heart rate is done (below). Body weight, sleep and calories burned are approved for planning;
they need native HealthKit reads in the iPhone shell, so they ship with a new app build.

## Done (web change, no new app build)

- **Heart rate.** With "Automatically import Apple Watch heart rate" on (`RW_NATIVE.heartRateAuto` and
  `settings.autoHeartRateSince`), Train shows no heart-rate boxes on cardio sets or the missed interval
  heart-rate buttons; it shows the imported reading or "Heart rate comes from Apple Health after you log
  each set." Corrections stay possible in History. The web app and the iPhone app with the import off keep
  the boxes. Test: `test/health_heart_rate_accept.py`.

## Planned (native shell: Dot / Codex; web side: Claude)

Each item: read-only HealthKit permission requested only when the person turns the setting on; the web app
keeps manual entry; nothing is written to Apple Health; data stays on the device except where an existing
AI feature already sends it with consent.

| Data | HealthKit type | Native bridge (proposed) | Web change once the bridge exists |
| --- | --- | --- | --- |
| Body weight | `HKQuantityTypeIdentifierBodyMass` | `RW_NATIVE.bodyMass` capability; `readBodyMass({since})` → `[{at, kg}]` | Body measurements imports weigh-ins (marked "from Apple Health", deduplicated by time); the weight box is hidden while the import is on. |
| Sleep | `HKCategoryTypeIdentifierSleepAnalysis` | `RW_NATIVE.sleep` capability; `readSleep({night})` → `{asleepMinutes}` | The workout check-in fills Sleep (under 6 h poor, 6–7 h OK, 7 h+ good) and labels it "from Apple Health"; the person can still change it. |
| Calories burned | `HKQuantityTypeIdentifierActiveEnergyBurned` | `RW_NATIVE.activeEnergy` capability; `readActiveEnergy({from, to})` → `{kcal}` | A finished workout shows Watch active calories for its time window; no manual calories field is added. |

Settings: one "Apple Health" card listing each import with its own switch. Turning a switch off brings
manual entry back. Device acceptance (TestFlight checklist) must cover the permission prompts, denial, and
data appearing after the Watch syncs late.
