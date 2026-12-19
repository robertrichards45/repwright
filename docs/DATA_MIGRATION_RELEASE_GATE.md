# Data migration release gate (Sideloadly → TestFlight → App Store, reinstall, new device, Android)

Requirement (owner, 2026-12-15): moving to a TestFlight or App Store build, reinstalling, switching phones or later
switching between iPhone and Android must not lose any client data. Test with populated accounts. Confirmed data
loss is a release-blocking defect.

## Where the data lives today

BeyondRep's iPhone app is a native shell (Expo) around the web app at the Railway origin. All client data is stored
on the phone in the app's own web storage (IndexedDB), inside that app's container. **There is no cloud account
sync yet** (Settings → About lists it as not yet available). So the data survives an update only when iOS keeps the
same app container. Reinstalls, new phones, Android and any install iOS treats as a different app all depend on the
**Settings backup file**.

## Identity and signing

| Item | Value | Effect on data |
| --- | --- | --- |
| Bundle identifier | `com.robert.repwright` (mobile/app.json, checked by the iOS workflows and the acceptance tool) | Must never change. A different ID is a different app with an empty container. |
| Sideloadly build | Unsigned IPA re-signed on the phone with the installer's Apple ID (personal team). Sideloadly can also rewrite the bundle ID. | Its signing team differs from the paid team that signs TestFlight builds. |
| TestFlight / App Store | Signed by the paid Apple Developer team, same bundle ID. | TestFlight → App Store and TestFlight → newer TestFlight keep the container (same team and ID). |
| Sideloadly → TestFlight | Different signing team. | **Not guaranteed to keep data.** iOS may update in place, install as a separate app, or refuse until the old copy is removed. Treat the container as lost: back up first (Gate M). Only a physical iPhone can show which happens. |
| Web origin | `repwright-production.up.railway.app` (WKAppBoundDomains) | Must stay the same. A new origin starts with empty storage even in the same app. |
| Android (future) | Same web app and same backup format. | The backup file restores on Android unchanged. The Android shell must load the same origin. |

## What the backup carries (verified by tests)

Every saved record is either in the backup or listed as device-only. `test/data-coverage.test.cjs` scans the code and
fails when a new saved key, store or browser-storage key appears without a decision.

| Data | In the backup | Restore behavior |
| --- | --- | --- |
| Workout history, sets, personal records, private workout notes | Yes | Added by ID; records already on the phone are never replaced; same ID never duplicated |
| Training plans, active plan, schedule | Yes | Added by ID; the active plan is selected when "Restore your profile…" is on |
| Unfinished workout | Yes | Restored unless the phone already has one open |
| Nutrition log | Yes | Added by day; days already on the phone stay |
| Body measurements | Yes | Merged by date and field; conflicting local values stay |
| Profile, Coach memory, favorites, kept-out exercises, custom exercises, settings | Yes | Restored when "Restore your profile…" is on. **On a new install (no workouts, plans or meals) it's on by default** |
| Coach conversation, workout reminders, body check-in reminder, water log, fasting history, favorite foods | Yes (conversation: last 400 messages) | Restored only onto a phone that has none, so two conversations or schedules never mix |
| Fitness tests, gym presets, workout targets, reminder presets | Yes | Merged with conflict rules |
| Progress photos | Separate encrypted photo backup | Exported and imported from Progress photos → Photo backup |
| Camera Coach clips | No (device-only media) | The person saves any clips they want before switching |
| AI and microphone consents | No, on purpose | Asked again on the new install |
| Owner key | No, on purpose (a secret) | The owner enters it again; owner privileges come from the server |
| Account entitlements | Server-side | Not stored on the phone; unaffected |
| Diagnostics queue, crash markers, error journal | No (technical, per install) | Start fresh |

Backups carry a SHA-256 checksum. A damaged file, or one with duplicate workout or plan IDs, is refused before
anything is written. A restore is one database transaction: a conflict writes nothing.

## Automated evidence

- `test/populated_migration_accept.py`: seeds a populated account (2 plans, 120 workouts with records and private
  notes, 60 meal days, body measurements, profile, Coach memory, favorites, kept-out and custom exercises, 40 Coach
  messages, an unfinished workout). It saves a backup from Settings and restores it on a new install with the
  defaults. Then it checks:
  - every record matches;
  - restoring the same file again changes nothing;
  - restoring onto a phone that has its own data keeps that data and adds the rest.

  Before this gate, the suite failed: private notes were stripped from backups. The Coach conversation and
  reminders weren't backed up. On a new install, profile, Coach memory and active plan stayed behind unless a
  checkbox was ticked.
- `test/data-coverage.test.cjs`: no saved data without a migration decision.
- Existing: `test/migration_accept.py` (older-install data loads intact), `test/backup_active_accept.py`
  (unfinished workout, damaged and conflicting files), body, fitness test and voice-setting backup round trips.

## Needs a physical iPhone (cannot be proven in the cloud)

Gate M in [testflight-device-acceptance.md](testflight-device-acceptance.md): what iOS does when the TestFlight build
meets the Sideloadly copy (M03), Files app save and restore, and photo backup. Record results with
`node scripts/testflight-acceptance-evidence.cjs init migration <manifest>`.

## Still open (blocks "switch devices without a file")

Cloud account sync (Codex lane, `account-sync-contract.js`) would let a new device recover without a backup file.
Until it ships, the backup file is the only cross-device path, and the release notes and onboarding must say so.
When sync ships it must pass the same populated-account suite: no loss, no duplicates on repeat, merge without
replacement.
