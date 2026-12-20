# TestFlight readiness audit (device integrations)

Written 2026-12-19 for the NEXT DEVELOPMENT PHASE directive, §4. Owner: Claude (watch, widget, reminders, device checks).
It covers what the iPhone app and the watch need before a wider TestFlight group. Coach, voice, timers and
backend items stay with their owners and are listed only where a device check touches them.

**Verification levels used here**
- **Automated:** a Node or Playwright test passes in CI or locally.
- **Simulated:** a Playwright test drives the real web app with a fake iPhone app behind the bridge
  (`test/device_integration_sim_accept.py`). It proves the web side's handling, not the phone's.
- **Physical:** Robert saw it on his iPhone or watch. Only items marked physical have been seen on a device.

**Ship path**
- **Web deploy:** goes live on the next Railway deploy, including inside the installed iPhone app.
- **Native build:** needs a new TestFlight build. It uploads automatically when `mobile/` changes land on main.

## Status by area

| Area | Status | Level | Ship path | Notes |
|---|---|---|---|---|
| Install and first launch | Works | Physical (Robert installed builds 26–32) | — | First launch needs a connection; the app says so (App.tsx offline screen). |
| Updates keep data | Covered by Gate C | Not yet recorded | — | Data lives in the WebView's IndexedDB for `repwright-production.up.railway.app`, which survives app updates while the bundle ID stays `com.robert.repwright`. Record the result in `docs/testflight-device-acceptance.md` Gate C. |
| Data migrations | Gated | Automated | Web | `docs/DATA_MIGRATION_RELEASE_GATE.md`. |
| Offline use | Designed | Automated (web) | — | `WKAppBoundDomains` lets the service worker cache the app inside WKWebView. Opening the app offline after a first launch has not been checked on a device. |
| Apple Health permission | Reported | Simulated | Native for the report, web for retries | Device checks show allowed, denied or not asked (`authorizationStatusFor`). |
| Apple Health workout saves | Retried | Simulated | Native for the cause codes, web for the queue | Failed or unanswered saves wait in `healthSaveQueue` and retry on foreground, at most 6 tries. Each workout carries a fixed Health sync identifier (`beyondrep:<id>`), and each retry sends a higher sync version, so a save that landed but lost its reply is replaced by the retry instead of being refused or duplicated. A "saved" reply that arrives after the attempt gave up still clears the queue. Saves that can never work (invalid range, Health unavailable) are dropped. |
| Watch pairing and install | Reported | Simulated | Native | Device checks name the cause: not paired, watch app not installed, link not started. |
| Watch updates | Reported and re-sent | Simulated | Native for results, web for re-send | Each send reports success or the reason it failed. Returning to the app re-sends the latest state even if unchanged. Disconnect and reconnect are logged once each. |
| Watch Log set | Duplicate-safe; works when the phone is away | Simulated, plus the earlier physical install | Native for the queue, web for the checks | A repeated tap or a tap for a set that changed logs nothing and is recorded as ignored. When the phone is out of reach, the watch queues the tap (`transferUserInfo`, delivered even after the watch app closes) and shows "Queued". The phone keeps queued taps on disk until the web app is ready, and a tap that arrives before the saved workout loads is held. A late tap that no longer applies is explained on screen, not dropped silently. |
| Complication | Built and signed; refreshes with the watch app closed | Automated (CI); source checks | Native | The phone wakes the watch app with `transferCurrentComplicationUserInfo` once per logged set or day change, keeping a reserve of Apple's daily budget; the watch app's `.backgroundTask(.watchConnectivity)` waits for the hand-over. Not yet seen on a watch face. |
| Widget | Works | Physical (Robert has it on his phone) | Native for result reporting | Write failures are now reported. |
| Reminder notifications | Scheduled | Simulated | Native for results | Permission denied and partial scheduling are reported. Delivery is unverified until a notification arrives on the phone; use **Send test notification** in the device checks. |
| Notification permission | Reported | Simulated | Native | Device checks show allowed, denied or not asked. |
| Live Activity (Lock Screen, Dynamic Island) | Built | Simulated; source checks (attributes match); CI compile | Native + web | Drawn by the widget extension (`WorkoutActivity.swift`), started, updated and ended by `modules/beyondrep-live-activity`. No new App ID or profile; `NSSupportsLiveActivities` comes with the widget. Updates come from the app while it's running; there's no push server, so while the phone stays locked a set logged on the watch shows when BeyondRep next opens (the rest countdown runs on its own). |
| Workouts from other apps | Imported from Apple Health | Simulated; unit tests; source checks | Native + web | Off until turned on in Settings. Read-only access to workouts and heart rate; last 90 days, then incremental. Skips BeyondRep's own workouts, already-imported ones, ones deleted on this phone, and ones overlapping a BeyondRep workout. Stored as cardio-style history (`source:"health"`, `imported.app`), so Coach, event prep and weekly counts see them; they don't count as doing a planned workout for reminders. |
| Watch heart rate and start from the watch | Built; on once the watch profile has HealthKit | Simulated; source checks; CI compile with the Health flag | Native + web + owner portal step | Watch Health workout session (`WorkoutTracker.swift`): live heart rate on the watch and to the phone (every 5 s while BeyondRep is open), per-set and workout averages added at the finish; started by a watch Start button or by the phone (`startWatchApp`). When workouts are saved to Health, the watch saves one richer workout under BeyondRep's sync identifier and the phone's copy waits for its confirmation. The upload step turns it on only when the watch profile includes HealthKit. |
| Deleted workouts | Removed from Apple Health | Simulated | Native + web | After the 5-second Undo window, a deleted workout is removed from Health by its sync identifier (only BeyondRep's own record; no permission prompt). The delete waits in the Health queue, so it survives the app closing. Undo cancels it. |
| Background and foreground | Re-sync on return | Simulated | Web | `visibilitychange` and `rw-health-resume` re-send the watch, widget and reminders, then retry Health. |
| Termination mid-workout | Recovers | Simulated | Web | The active workout is in IndexedDB; relaunch puts the watch back on the right set. |
| Error reporting | Diagnostics codes added | Automated | Web | New codes: `health.save_failed`, `health.save_denied`, `watch.update_failed`, `watch.command_rejected`, `watch.command_duplicate`, `notifications.denied`, `notifications.schedule_failed`, `widget.update_failed`. Each records the operation, the cause and a recovery outcome. No health values, workout IDs or credentials. |
| Feedback | Exists | Automated | Web | Quick feedback and diagnostics pipeline (`docs/LIVE_SANDBOX_DIAGNOSTICS.md`). |
| Account management | Local data only | — | — | No accounts. Settings → Your data has backup, restore and **Delete all data**. If accounts are added later, Apple requires in-app account deletion. |
| Privacy disclosures | Usage strings present; manifests added | Automated (config) | Native | Camera, microphone, Health read and Health write strings are in `app.json`. This batch adds a UserDefaults privacy manifest (reasons CA92.1 and 1C8F.1) for the app, and `PrivacyInfo.xcprivacy` for the complication and widget targets. The watch app needs no file of its own: Expo's privacy step adds the iPhone app's manifest to every app target, including the watch app (found in PR #934's compile log). A second copy is what broke run 50447100774. The unsigned compile now lists every manifest reference and warns if any shipped bundle lacks one. App Store Connect's privacy "nutrition label" still has to be filled in by the owner. |
| Device compatibility | iPhone only | — | — | `supportsTablet: false`. The watch app needs a paired Apple Watch and is otherwise skipped. |

## Owner Device Testing Center

Owner Center → **iPhone & Watch checks**. It shows pass, fail or not checked, in plain words, for:

- server connection
- app versions (iPhone build and web build)
- Apple Watch connection, watch updates, and Log set from the watch
- Apple Health permission, and workouts saved or waiting
- notification permission, scheduled reminders, and a test notification
- the Home Screen widget
- integration problems this week

It also has buttons to resend to the watch, send a test notification and retry Health now.

Rules:
- "Not checked" is the honest default. A scheduled test notification stays not checked until the owner sees it arrive.
- The device report needs the next native build. Older builds show "too old to report device checks" rather than a false fail.

## Needs the next native build (in this batch)

- `mobile/App.tsx`: result reporting (`rw-native-result`), the `nativeStatus` report, test notification, Health failure causes, and the `deviceChecks` flag.
- `mobile/watch-native.ts` and `BeyondRepWatchModule.swift`: the watch status now includes `activated` and `reachable`.
- Privacy manifests: `app.json`, the widget and the complication.
- Watch Log set queue: `BeyondRepWatchApp.swift`, `BeyondRepWatchModule.swift` (`didReceiveUserInfo`, `takePending`), `watch-native.ts`, `App.tsx` (`deliverWatchQueue`). Health retry sync version: `App.tsx`.

Everything else in this batch is a web deploy.

## Physical checks still open (for Robert)

1. Install the next TestFlight build. In Owner Center → iPhone & Watch checks, tap **Run checks**: every row should show pass or not checked.
2. Tap **Send test notification**, lock the phone, and confirm it arrives within about 5 seconds.
3. Start a workout and check that the watch shows it. Tap Log set on the watch twice quickly: one set should be logged. Then turn on airplane mode on the iPhone, tap Log set on the watch (it should say Queued), turn airplane mode off and open BeyondRep: that set should log once.
4. Turn on airplane mode mid-workout, then turn it off and reopen the app: the watch and widget should catch up.
5. Turn off BeyondRep's Health workout permission in the Health app, finish a workout, then turn it back on and reopen the app: the workout should appear in Health once.
6. Add the complication to a watch face.
