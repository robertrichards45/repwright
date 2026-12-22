# Hands-free gym session script (one workout, 18 checks)

For the owner's physical run before external testers are invited. One normal workout covers all 18 hands-free checks
from the December 2026 release checklist. Use the newest TestFlight build, AirPods (or other headphones with a mic),
your Apple Watch, and music from Spotify or Apple Music. Record each check below as **Pass**, **Fail** or
**Not seen**, with a word on what happened. A failed check goes in **More → Help & status → Report a problem**
straight away, so the diagnostics are attached.

Apple only lets a third-party app listen for a wake phrase while it's on screen. Keep BeyondRep open during the
workout, with the screen allowed to dim. Checks 14 and 17 test what happens when it isn't open.

## Before the gym (5 minutes)

1. Settings → Coach settings: turn on **Hands-free wake phrase** and **Start Guided Coach automatically**; turn off **Mute Coach microphone**.
2. More → Help & status → **Device voice check**: play the audio test with AirPods in, then **Test microphone with music** with music playing.
3. Have a plan with a warm-up and at least three strength exercises for today.

## The workout

| # | When | Do or say | Should happen | Result |
| --- | --- | --- | --- | --- |
| 1 | Start | Say "Hey" and your coach's name, with BeyondRep open | Coach starts listening within about a second, every time you try (try 5 times across the workout) | |
| 18 | Every time Coach acts | Watch the Guided Coach panel | It shows clearly whether Coach is listening, working or speaking | |
| 4 | Start | Ask "what's today's workout?" by voice, then the same question typed | Same Coach voice and the same answer content both ways | |
| 6 | Warm-up | Let the warm-up timer run out | Coach moves on to the first exercise without a tap | |
| 11 | First set | Say "eight at one thirty-five", then "confirm" | The set is logged with those numbers | |
| 13 | After logging | Look at the set row | The set shows as saved, and Coach says so only after it saved | |
| 7 | After logging | Nothing | The rest timer starts by itself | |
| 15 | During rest | Keep music playing | Music keeps playing while the set is logged | |
| 8 | Rest ends | Nothing | A sound and a spoken "rest is over" line, every set | |
| 16 | After Coach speaks | Listen | Music lowers while Coach talks, then returns to its normal volume | |
| 5 | Any time | Ask a long question ("explain how to brace for squats") | Reply starts within a few seconds and finishes without being cut off | |
| 3 | During a set | Grunt, rack the bar, talk to someone nearby | Coach doesn't react; it only responds to you addressing it | |
| 12 | Second exercise | Log a set, then say "actually that was seven" | The set changes to 7 reps; "undo that" reverses Coach's last change | |
| 11 | Cardio finisher | Say "twenty minutes, two miles" | Duration and distance are logged | |
| 9 | Last set of an exercise | Finish the exercise | Coach moves to the next exercise without a tap | |
| 10 | Exercise ends | Answer Coach's how-did-that-feel question | It's asked once per exercise, never twice | |
| 14 | Mid-rest | Lock the phone | Rest countdown on the Lock Screen and Watch; the rest-over sound plays. Wake listening stops (Apple limit); it resumes when you reopen BeyondRep | |
| 17 | Mid-workout | Take a phone call, or turn AirPods off and on again | After the call or reconnect, Coach recovers and the workout carries on without data lost | |
| 2 | Whole workout | Train normally for 45 minutes or more | Coach keeps listening for its wake phrase the whole time, without you restarting it | |

At the end, say "I'm done for today", confirm, and check History: every set present once, with the right numbers.

## Record

| Date | Build (More → What's in this release) | iPhone / iOS | Watch / watchOS | Headphones | Passed | Failed |
| --- | --- | --- | --- | --- | --- | --- |
| | | | | | | |

Copy failures into GitHub issues labelled `hands-free`, with the check number.
