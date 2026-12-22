# BeyondRep Apple Watch register

Last audited: 2026-12-21 (full watch audit, owner request)

## Current implementation

- Native SwiftUI watch companion with Today, live workout, progress and rest views.
- WatchConnectivity application-context updates and durable queued set taps.
- Optional HealthKit workout session with live heart rate and Apple Health write-back.
- Watch complication target and build-time HealthKit entitlement gating.
- Explicit assisted rep-suggestion setting using local Core Motion for validated wrist-motion candidates.

## Safety and release gates

Assisted suggestions never create or modify workout sets. Manual confirmation remains required. Automatic logging is not production-ready until a physical Apple Watch test covers both wrists, slow and fast tempos, alternating and simultaneous movement, unrelated wrist motion, false positives, battery use and reconnect behavior.

The watch does not claim always-listening Coach behavior or independent AI operation. The phone remains the workout source of truth for this build.

## 2026-12-21 audit: what was wrong and what changed

Owner report: the watch didn't do what it was supposed to. Every watch file was read end to end (watch app,
workout session, motion suggestions, complication, iPhone module and bridge, the iPhone app's watch code and its tests).

Defects found and fixed (PR "Watch keeps working with the iPhone locked"):

1. **A locked iPhone stopped the workout on the wrist after one set.** The iPhone only accepts a tap for its current
   set, and the web app behind a locked screen can't run, so the watch kept showing the same set with "Queued".
   Now the iPhone sends the upcoming sets (exact keys, shown weight and unit, reps, rest) and the watch moves on by
   itself: each set it logs is saved on the watch until the iPhone confirms it, live or in order when BeyondRep opens.
2. **Queued taps were rejected as "Another set is saving".** The iPhone handed all of them over at the same instant.
   Saves are now applied one after another; repeats and simultaneous starts are still answered at once.
3. **Late sets were recorded at the time the phone was opened.** A queued set now keeps the time it was tapped on the
   wrist (never before the workout or an earlier set), so history, rest and per-set heart rate stay true.
4. **The rest countdown never handed back to the set.** The live screen only changed on an iPhone update; it now
   flips at zero, taps the wrist, and a rest the watch started posts a notification (wrist tap in the background).
   Skip rest works on the watch for a rest it started.
5. **Set adjustments showed only "+5" / "-1r" deltas.** The set screen now shows the real weight and reps with
   steppers (5 lb or 2.5 kg, reps never below 1, within the iPhone's limits); a weight change carries to the
   remaining sets of that exercise.
6. **"Stay open in workout" did nothing** (no code read it): removed. The workout session keeps BeyondRep on the
   wrist during a workout (HealthKit is on in the current watch profile).
7. **One receipt at a time.** The payload now carries the last twelve receipts, so every queued set is settled.
8. The watch face complication shows the watch's own progress too.

Still true: the iPhone remains the source of truth and saves sets only while BeyondRep is open on it. Skip and next
exercise need the iPhone in reach and are offered only while the watch shows the iPhone's current set. Cardio, timed
and assisted sets are logged on the iPhone (the watch says so). Not yet proven on a physical watch: the locked-iPhone
flow, rest notifications and haptics need a real-device check (see the physical acceptance checklist).

Pre-existing test failures seen during the audit (not caused by it, failing identically on main):
`watch_health_accept` fails when run just after midnight UTC because the app counts late-night training toward the
previous day; `device_recovery_sim_accept` and `device_integration_sim_accept` fail on "re-syncs once". Neither was
in CI; the watch suites that pass now are.

## Other watches (planning only, per AGENTS.md)

The watch contract is plain JSON and platform-neutral: `watchSummary()` (today, live set, look-ahead with keys and
values, receipts) out, and actions (`logSet` with key, actionId, at and optional changes; workout controls) in.
A Wear OS app would use the Wearable Data Layer (DataClient for the summary, MessageClient for actions) and Health
Services for heart rate; Garmin would use a Connect IQ app over the Garmin Connect Mobile bridge. Neither exists yet,
and no compatibility is claimed. The phone-side ordering, tap-time and receipt rules above apply unchanged.
