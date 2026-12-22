# Physical-device acceptance: iPhone, Apple Watch, Apple Health, widget, notifications

One checklist for Robert, written 2026-12-19 (Claude). Everything here has passed automated or simulated tests;
this is where it's checked on real hardware. Coach, voice and camera checks stay in
`docs/testflight-device-acceptance.md` (Gates A–U).

How to record:
- Mark each line **Pass**, **Fail** (with what happened) or **Skipped**, and send the results to Claude.
- Owner Center → **iPhone & Watch checks** shows most results without reading logs. Take a screenshot of it at the start and at the end.

## 0. Before you start
- [ ] Hands-free (wake phrase, voice logging, rest voice, music, interruptions): run the one-workout [hands-free gym script](HANDS_FREE_GYM_SCRIPT.md) and record its 18 checks there.
- [ ] Install the latest TestFlight build (TestFlight → BeyondRep → Update). Settings shows the web build and the iPhone app version.
- [ ] Owner Center → iPhone & Watch checks → **Run checks**. Expected: no "too old to report" row; every row is Pass or Not checked.

## 1. Updates and data
- [ ] Updating over the previous build keeps workouts, plans, settings and the Coach name (Gate C).
- [ ] Today shows no "Update the BeyondRep iPhone app" card on the newest build.
- [ ] With no workout running, leave the app for a minute and come back. If a web update was published meanwhile, you should see "BeyondRep was updated to the latest version." and you should never have to tap Reload app update.
- [ ] Start a workout, leave the app and come back: nothing reloads mid-workout.

## 2. Apple Watch
- [ ] The watch app opens and shows today's plan (Today page).
- [ ] Start a workout on the iPhone: within a few seconds the watch Live page shows the exercise, set x of y, weight × reps, and what's next.
- [ ] Tap **Log set** on the watch: the iPhone logs that set at the shown weight and reps, and the watch moves to the next set.
- [ ] Tap Log set twice quickly: only one set is logged.
- [ ] Swap the current exercise or change its weight on the iPhone, then tap Log set on the watch before it updates: nothing is logged against the new exercise or weight.
- [ ] Airplane mode on the iPhone (or walk out of range), then tap Log set on the watch: it shows **Queued**. Turn airplane mode off and open BeyondRep: the set logs once, with a message.
- [ ] Queue a tap, then log that set on the iPhone yourself: when the queued tap arrives, nothing extra is logged.
- [ ] Lock the iPhone (keep it nearby) and tap Log set on the watch: within about 8 seconds the watch says "Saved on your iPhone. It logs when you open BeyondRep." Unlock and open BeyondRep: the set logs once.
- [ ] The rest ring counts down after a logged set.
- [ ] Force-quit BeyondRep mid-workout and reopen it: the workout is intact and the watch returns to the right set.
- [ ] Owner checks: the Apple Watch connection, watch updates and Log set rows show Pass.

## 2b. Watch heart rate and start from the watch (needs HealthKit in the watch profile)
- [ ] Owner step done first: HealthKit enabled on the watch App ID, profile regenerated, and the watch secret updated (Claude can prepare this).
- [ ] Today page on the watch, with a workout planned today: tap **Start workout**. The watch asks for Health access once (allow heart rate and workouts). The heart rate appears on the watch; the iPhone (BeyondRep open) shows the optional check-in, then the workout.
- [ ] Start a workout on the iPhone instead: the watch app opens into the workout by itself, with live heart rate.
- [ ] Log sets (from the watch or the phone), finish on the phone: the workout in History shows each set's average heart rate and an overall average and max.
- [ ] With "Save finished workouts to Apple Health" on: Health → Workouts shows ONE workout for it, with heart rate and calories, and the Activity rings move.
- [ ] Start from the watch with the iPhone locked: the watch says to open BeyondRep; heart rate keeps recording; opening BeyondRep (within 30 minutes) starts the workout.
- [ ] Known limit: while the iPhone stays locked, heart rate isn't recorded against sets (the phone records it while BeyondRep is open); the watch's own Health workout still has all of it.

## 3. Watch face complication
- [ ] Add a BeyondRep complication (circular, rectangular, inline or corner) to a watch face.
- [ ] It shows the week ring when idle, the set gauge during a workout, and the rest countdown after a set.
- [ ] With the watch app closed (press the crown, stay on the face), log two sets on the iPhone: the complication's count catches up within a minute or so. Apple limits these background updates per day, so it may lag late in a very long day.

## 4. Apple Health
- [ ] Settings → turn on Save finished workouts to Apple Health; allow it in the Health prompt.
- [ ] Finish a workout: it appears once in Health → Workouts (and in Fitness rings) with the right start and end time.
- [ ] Turn off BeyondRep's workout permission in the Health app and finish a workout: BeyondRep says it couldn't save and will retry. Owner checks show Health permission Fail and one workout waiting.
- [ ] Turn the permission back on and reopen BeyondRep: the waiting workout appears in Health once, not twice.
- [ ] Delete a finished workout in BeyondRep (History → workout → Delete) and wait 10 seconds: it disappears from Health → Workouts. Delete another and tap Undo: it stays in both.
- [ ] Heart rate import (if you use it): it's labelled as measured, not typed in.

## 4b. Workouts from other apps (Apple Health import)
- [ ] Settings → turn on "Add workouts from other apps…". Health asks to read Workouts and Heart Rate; allow both.
- [ ] Workouts from the last 90 days recorded by other apps (Apple Workout, Strava…) appear in History as "Run · Strava" and so on, with time, distance and heart rate.
- [ ] A workout you recorded on the watch with Apple Workout *during* a BeyondRep workout does not appear twice.
- [ ] Workouts BeyondRep saved to Health itself don't come back as imports.
- [ ] Record a short walk with Apple Workout, open BeyondRep (or tap Import now): it appears once.
- [ ] Delete an imported workout: it doesn't come back on the next import, and it stays in the Health app.
- [ ] Ask Coach "how was my training this week?": it mentions the imported workouts.
- [ ] A walk from another app on a planned lifting day doesn't silence that day's workout reminder.

## 5. Home Screen and Lock Screen widget
- [ ] The widget shows the next planned workout and this week's count. During a workout it shows that workout as "Now"; after finishing, the week count goes up and the next workout appears.
- [ ] Owner checks: the Home Screen widget row shows Pass.

## 5b. Lock Screen and Dynamic Island (Live Activity)
- [ ] Start a workout and lock the phone: the Lock Screen shows the workout, exercise, "Set x of y · weight × reps", sets done, and what's next.
- [ ] Log a set, then lock: a rest countdown runs on the Lock Screen and counts down on its own.
- [ ] iPhone with a Dynamic Island: the island shows a dumbbell and the set count or rest time; long-press shows the exercise and set.
- [ ] Tap the card: BeyondRep opens.
- [ ] Finish the workout: the card disappears. Settings → turn off "Show the active workout on the Lock Screen…" mid-workout: it disappears and stays off.
- [ ] Known limit: while the phone stays locked, the card doesn't move on by itself when you log a set from the watch; it catches up when BeyondRep is opened. The rest countdown always runs.
- [ ] iPhone Settings → BeyondRep → turn off Live Activities: owner checks show the Lock Screen card row as Fail with the fix.

## 6. Notifications and reminders
- [ ] Owner checks → **Send test notification**, then lock the phone: it arrives within about 5 seconds.
- [ ] Settings → Workout reminders on, with a window starting a few minutes from now: the reminder arrives, and tapping it opens Today.
- [ ] Log a workout that day: that day's reminder doesn't arrive.
- [ ] Turn notifications off for BeyondRep in iPhone Settings: owner checks show Notification permission Fail with the plain reason.

## 7. Offline and recovery
- [ ] After one online launch, turn on airplane mode and open BeyondRep: Today and a workout work.
- [ ] Mid-workout airplane mode, log sets, turn it off, reopen: the watch and widget catch up, and nothing is duplicated.
- [ ] Restart the iPhone mid-workout: the workout resumes.

## 8. Accessibility (quick pass)
- [ ] VoiceOver on: Today, a workout's set logging and Owner checks read sensibly.
- [ ] Larger Text (Settings → Display) at a large size: no cut-off buttons on Today or in a workout.
- [ ] The watch app with VoiceOver: Log set is announced with its hint.

## Record
| Section | Result | Notes |
|---|---|---|
| 0 | | |
| 1 | | |
| 2 | | |
| 3 | | |
| 4 | | |
| 5 | | |
| 6 | | |
| 7 | | |
| 8 | | |
