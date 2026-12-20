# BeyondRep Physical-Device Verification Register

Automated Node, SQLite, and Playwright suites **do not** prove hardware, OS audio-routing, Bluetooth, WatchConnectivity, or StoreKit behavior. Complete each check on a physical iPhone (and paired Apple Watch where noted) on the TestFlight build before App Store submission.

| # | Area | Owner Test Steps | Pass Criteria | Status |
| --- | --- | --- | --- | --- |
| 1 | iPhone voice reliability | Run a 20+ min guided workout with spoken set logs & rest cues | No unexpected mic lockouts or audio crashes | Pending |
| 2 | AirPods A2DP / HFP routing | Connect AirPods Pro, start Apple Music, trigger `"Hey Coach"` | Music stays stereo (no HFP drop) during passive wake | Pending |
| 3 | Apple Music coexistence | Play Apple Music, receive Coach cue & Live Coach reply | Music ducks smoothly during speech and resumes afterward | Pending |
| 4 | Spotify coexistence | Play Spotify, trigger wake + spoken set log + exercise demo | Spotify stays playing and restores volume cleanly | Pending |
| 5 | Gym-noise wake detection | Test `"Hey Coach"` & custom Coach name with background music/clatter | Wakes reliably; random chatter does not trigger | Pending |
| 6 | Screen lock & unlock | Lock screen mid-rest and mid-workout; unlock and resume | Rest notification fires; workout state & timer stay intact | Pending |
| 7 | Phone-call interruption | Receive & end a cellular/FaceTime call mid-Coach & mid-workout | Audio pauses cleanly and recovers without app restart | Pending |
| 8 | Apple Watch sync | Start workout, log sets, skip rest from Watch & phone | Both stay synchronized; offline Watch taps reconcile on reconnect | Pending |
| 9 | Watch rep counting | Perform curls, shoulder press, rows with Watch motion capture | Suggestions stay within ±1–2 reps; manual edit always works | Pending |
| 10 | Live Activities & Dynamic Island | Lock iPhone during active workout & rest timer | Dynamic Island / Lock Screen shows live set & countdown | Pending |
| 11 | Home & Lock Screen widgets | Check Today widget before/during/after workout | Updates accurately and deep-links into Today/Train | Pending |
| 12 | Apple Watch complications | Check Watch face complication across workout progress | Updates without exceeding daily wake-up budget | Pending |
| 13 | Scheduled & shift notifications | Configure overnight window + quiet hours; lock phone | Alerts arrive in window and stay silent in quiet hours | Pending |
| 14 | Apple Health permissions | Grant/deny Health read/write; import & save workout | Measured HR/workouts import; no duplicate saves | Pending |
| 15 | StoreKit IAP & Family Sharing | Sandbox purchase, restore, Family Sharing, Lifetime Elite check | Tiers sync; personal workouts/memory remain isolated per user | Pending |
| 16 | Timed exercise & rest transitions | Start a 30s plank/wall sit; let countdown finish | Elapsed time logs automatically; rest timer starts & announces | Pending |
| 17 | Workout Program Library | Browse 74 programs in Library tab, preview, start, switch & resume | Multiple saved plans persist; progress & history stay isolated | Pending |
| 18 | Owner Launch Alerts & Approvals | Open app with Owner Key when critical alert/approval exists | Critical banner appears before workout; defer/approve works | Pending |
