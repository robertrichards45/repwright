# Coach — iPhone (TestFlight) test procedure

One sitting, about 40 minutes, on the owner's iPhone with the current TestFlight build. Record each step as
**Pass / Fail / Note** in the table at the end (or paste it into a GitHub issue). Nothing here is marked verified until
it has been done on the phone.

## What reaches the phone how

| Change | Delivered by | What the tester does |
|---|---|---|
| Everything in `public/` (Coach intent layer, without-asking changes, typed/Guided/Live Coach logic, UI) | The web app the iOS shell loads from `repwright-production.up.railway.app` | Close BeyondRep fully (swipe it away), reopen, wait for the app to reload once (the service worker updates and reloads itself). Settings → About shows the build commit; it should match the latest `main` commit. |
| `server.js` (AI routes, test credential, voice) | Railway deploy | Nothing |
| `mobile/` (speech recognition, wake word, music player, rest notifications, screen-awake, HealthKit) | A new TestFlight build only | Install the new build from TestFlight |

As of 2026-12-17 every Coach change from this session is web or server only; the last native change is #877
(HealthKit purpose string, build after #879). No new TestFlight build is needed for this procedure, but the phone
must be on the newest installed build.

## Setup (5 min)
1. TestFlight → BeyondRep → confirm the newest build is installed. Open BeyondRep, close it fully, reopen.
2. Settings → About: note the commit. Settings → Coach: **Do routine workout changes without asking** is on.
3. AI Coach is enabled and the passcode is entered (Settings → AI).
4. Start a planned workout with at least one barbell lift, one dumbbell lift and one cable or machine exercise.
   Play music from Apple Music or the in-app player. Put on Bluetooth earbuds if you normally use them.

## A. Typed Coach during the workout (8 min)
| # | Type | Expect |
|---|---|---|
| A1 | `what's up next` | The next set named, instantly (no "thinking") |
| A2 | `got eight at one thirty five` (use your real weight) | "Logged … 8 reps at 135 lb", set ticked in Train, rest starts |
| A3 | `gimme a sec` while resting | "Your rest is paused", timer frozen in Train |
| A4 | `ok I'm back` | Rest resumes |
| A5 | `throw another 10 on` | Remaining sets +10, "Undo" on the card |
| A6 | `undo that` | Weights back |
| A7 | `move <an exercise> to the end` | Order changes in Train at once |
| A8 | `replace all barbell exercises with dumbbells` | Barbell lifts swapped for today only; plan unchanged |
| A9 | `I barely slept last night` | Coach offers an easier rest-of-workout and asks before changing |
| A10 | `I'm done with <current lift>` | Asks first; after yes, its unfinished sets are skipped |

## B. Hands-free Guided Coach (12 min) — phone in pocket, screen locked, music playing
| # | Say | Expect |
|---|---|---|
| B1 | Start Guided Coach from Train, lock the phone | Coach speaks the first set; music ducks and comes back |
| B2 | "I did eight at one thirty five" | Spoken confirmation; set logged (check later in Train) |
| B3 | "Hold on a second" during rest | Coach asks to pause rest; "confirm" pauses it |
| B4 | "I'm back" | Rest resumes |
| B5 | "That was way too heavy" | Weight change offered/applied for the next sets |
| B6 | "How many sets do I have left" | Spoken count |
| B7 | Speak over Coach while it is talking | Coach stops and listens (interruption) |
| B8 | Switch to another app for 30 s, come back | Same exercise and set; rest time still correct |
| B9 | Lock for 2 min during rest | Rest end is announced/notified on time |
| B10 | "Give me a minute" with no rest running | "Take your time…"; nothing changes |

## C. Live (realtime) voice (6 min)
| # | Say | Expect |
|---|---|---|
| C1 | Open Talk to Coach → Live | Connects; listening indicator visible/audible |
| C2 | "Put another five pounds on there" | Applied (without-asking on) and spoken back |
| C3 | "That felt way too heavy" | Weight down one step |
| C4 | "What should I swap bench for, my shoulder's cranky?" | Sensible answer; nothing changes |
| C5 | Music playing during Live | Music pauses or ducks, resumes after ending Live |

## D. Layout and recovery (5 min)
| # | Do | Expect |
|---|---|---|
| D1 | iPhone Duo: fold/unfold mid-workout | Same set in view, nothing lost |
| D2 | Type half a Coach message, swipe the app away, reopen | The text is still in the box |
| D3 | Force-quit mid-workout, reopen | Workout, logged sets and rest state restored |

## E. Finish (4 min)
| # | Do | Expect |
|---|---|---|
| E1 | `let's call it a day` | Asks first; after yes, the finish summary |
| E2 | End-of-exercise feedback prompt | Appears after the last set of a lift; saved answer visible in History |
| E3 | History → the workout | Every logged set, swaps and today-only changes are correct |

## Results

| Step | Pass / Fail | Note |
|---|---|---|
| | | |
