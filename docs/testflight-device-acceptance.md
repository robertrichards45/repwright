# BeyondRep internal iPhone beta: acceptance record

This is a device test procedure, not evidence that a feature passes. It does not change development priorities or make the existing web app a separate product. Only use an owner-approved internal TestFlight build and a test account containing synthetic or non-sensitive workout data. Record failures with the app version/build, iOS version, source commit from the build manifest, reproduction steps, expected result, actual result and whether headphones/network were involved. Never record passwords, access tokens, API keys, private health data or raw audio in public issues.

## Gate A — initial installation

| ID | Scenario | Pass criterion |
| --- | --- | --- |
| A01 | TestFlight install and launch | Correct BeyondRep name/icon, no immediate crash, correct bundle identity |
| A02 | Sign in to existing test account | Correct account and expected synced history, no cross-account data |
| A03 | Denied microphone permission | Clear explanation and safe fallback; no stuck workout |
| A04 | Microphone permission granted | User-initiated voice input works; stop action ends capture |
| A05 | HealthKit permission denied/revoked | Manual heart rate remains usable; no fabricated heart rate |
| A06 | HealthKit permission granted | Authorized heart-rate import has a timestamp and correct workout association |
| A07 | Network loss/recovery | Existing saved session remains intact; reconnect does not duplicate records |
| A08 | App switch and relaunch | Current session restored or clear recovery offered; no silent lost set |
| A09 | Sign out/account switch | No prior account's private records appear in the new account |
| A10 | Notification permission denied | In-workout timer and visible timer remain usable |

## Gate B — Coach, during a real workout

| ID | Scenario | Pass criterion |
| --- | --- | --- |
| B01 | Start a workout with warm-up | Coach starts at warm-up, explains movements, progresses after completion |
| B02 | Normal working set voice log | One spoken set result creates exactly one matching exercise/set/weight/reps record |
| B03 | Timed or assisted set | Duration or assistance captured in correct units and correct set |
| B04 | Rest timer | Audible chime when permitted, correct visible countdown, no stale expiry |
| B05 | Exercise feedback | With per-set questions off, Coach asks after the final working set only; feedback is acknowledged, saved to the correct exercise, and available for program review |
| B06 | Ambient voices/music | No unintended set entry or destructive command; explicit confirmation for ambiguous requests |
| B07 | Bluetooth headphones | Coach speech and mic follow selected audio route; disconnect handled safely |
| B08 | Screen lock during rest | Timer does not drift or duplicate; audio behavior matches actual supported capabilities |
| B09 | Screen lock during Coach interaction | Record whether capture or playback stops; do not claim background hands-free support unless demonstrated on device |
| B10 | Incoming call or audio interruption | No unintended capture or duplicated log; controlled recovery |
| B11 | Cardio interval | Correct work/rest time, HR prompt, final duration and cumulative distance |
| B12 | Early workout termination | Actual elapsed duration and completed work saved; no invented remaining sets |
| B13 | Cooldown and summary | Cooldown presented where planned; summary and share match recorded workout |
| B14 | Coach unavailable or budget exceeded | Clear status; manual workout remains usable and local timers continue |
| B15 | Edit workout | Requested scope (today or future) respected; no unwanted history changes |

### Integrated hands-free workout check

After individual checks, repeat a complete mixed workout twice on the same build with Bluetooth headphones and external music playing. Use a synthetic plan with a named warm-up, one multi-set lift, cardio, and a named cooldown. Exercise these existing scenarios together; passing one row alone does not establish hands-free readiness.

1. **Start and progress (B01, B02, B04, B05).** Start by voice. Verify each recorded set against the exact exercise, set number, load and reps. Coach should give a save receipt only after saving. With per-set questions disabled, do not accept a feedback prompt after a non-final set. After the final set, answer once and verify the feedback in History and in program review; no program change should be reported as saved without verification.
2. **Preserve place and audio (B06–B10, B15).** During rest, edit an upcoming exercise and verify that the running timer and completed sets remain intact. Exercise timer expiry and skip separately; each should lead to the correct exercise, set and prescribed load with no duplicate progress. Lock and reopen the phone; on devices with a cover display or compact mode, resize mid-workout as a separate trial. Identify the active exercise, set and load without relying on the timer alone. Record whether the actual player continues or resumes and whether Coach recovers without repeating or inventing a save.
3. **Finish and reconcile (B11, B13).** Complete the planned cardio and cooldown, then reopen History. Compare the named phases, performed time, strength records, feedback and cardio measurements against the intended workout. A timeout, skipped item or backgrounded action must not create an invented result.

The scenario requires physical verification for microphone, external music, lock behavior, and headphones. Do not authorize provider-billed tests, unattended updates or external distribution from this procedure. Record unsupported or untested combinations as BLOCKED or NOT RUN, not PASS.

## Gate C — in-place upgrade, no uninstall

Before the upgrade create a baseline using a dedicated test account: workout history count, last workout details, nutrition entry, preference changes, Coach memory test note, saved plan, equipment profile and account identity. Record only synthetic test values. Verify server-synced data as well as device-local data; they may behave differently. Save an authorized export where available. Do not perform destructive recovery on a real account.

| ID | Scenario | Pass criterion |
| --- | --- | --- |
| C01 | Install higher build number through TestFlight | Same app identity, no uninstall, new build visible |
| C02 | Open existing account | Correct account; expected session restoration or intentional sign-in |
| C03 | Workout and nutrition history | Baseline entries unchanged; no duplicate or missing record |
| C04 | Settings and Coach memory | Previously saved values remain, or documented migration succeeds |
| C05 | Active draft/session | In-progress data safely recovered or explicitly handled; no fabricated completion |
| C06 | Native permissions | No unexpected escalation; denied permissions still respected |
| C07 | New voice set after upgrade | Correctly recorded once and visible in summary |
| C08 | Automated update | Apple processing and TestFlight automatic update verified separately from CI upload |

## Gate M — moving from the Sideloadly build to TestFlight (release-blocking)

Run once per phone, before relying on any TestFlight build, on a phone that has the Sideloadly build with a populated
account (months of workouts, plans, meals, body measurements, Coach memory and conversation, private notes, an
unfinished workout). Empty test accounts don't count. Any confirmed data loss is a FAIL and blocks release. The full
procedure, the record inventory and the automated evidence are in [DATA_MIGRATION_RELEASE_GATE.md](DATA_MIGRATION_RELEASE_GATE.md).

| ID | Scenario | Pass criterion |
| --- | --- | --- |
| M01 | Backup on the Sideloadly build | Settings → Your data → Save backup to Files saves a file outside the app; workout, plan and meal counts noted |
| M02 | Photo backup | Progress photos → Photo backup → Export encrypted photos saved, password kept |
| M03 | Install TestFlight build | Record whether iOS updated in place (same data) or installed a separate/empty copy or refused until the old copy was removed |
| M04 | In-place data (if M03 kept data) | Counts match M01; open workout still open; nothing duplicated |
| M05 | Restore on the TestFlight build (if empty) | Restore from Files: "Restore your profile, Coach memory…" is selected by default; counts match M01 |
| M06 | Restore the same file again | Preview shows 0 to add; counts unchanged (no duplicates) |
| M07 | Profile, Coach memory, settings, active plan | Same name, goals, equipment, limits, memory notes, units, active plan and schedule |
| M08 | Private notes, Coach conversation, reminders | Present after restore |
| M09 | Owner access | Owner Center works after re-entering the owner key (the key is never in a backup file) |
| M10 | Delete and reinstall the TestFlight build | Restore from the M05-era backup returns everything; then keep the Sideloadly copy only until M04–M08 pass |

## Gate D — release decision

- All identity, signing, security, data isolation and upgrade tests must pass before enabling unattended internal updates.
- Gate M (migration from the Sideloadly build with a populated account) must pass before TestFlight is used for real training data. Confirmed data loss blocks release.
- Hands-free Coach, timers and data integrity must pass the applicable scenarios before calling the app ready for serious workout beta testing.
- Record device and iOS versions and any limitation explicitly. Current Expo configuration disables background audio playback and recording; a successful foreground voice test does not prove locked-screen hands-free functionality.
- Keep external testing and App Store release disabled until independently approved. An internal-only build cannot be promoted to external testers.
- For a failed upgrade, stop new distribution, preserve logs and manifests, keep backend changes backwards compatible and issue a corrected higher-numbered build. Do not promise that every previous TestFlight build remains installable; expiry and Apple availability apply.
- A Codemagic success result is not the same as Apple processing, internal availability, installed update or real-world acceptance.

Record each result as PASS / FAIL / BLOCKED / NOT RUN, with evidence. At staging time every real-device result is NOT RUN.

## Local acceptance record and review tool

Use the manifest from the actual signed build, not a guessed version number. The local tool links recorded observations to the exact source commit, version, build number and artifact hash from that manifest. It distinguishes initial installation, a manual in-place upgrade, and an observed automatic update, so C08 is not a circular prerequisite for the first controlled automatic-update trial.

Run from the repository root; use a private local directory for records and manifests. Do not commit personal device observations, raw logs or health information to this public repository.

```sh
node scripts/testflight-acceptance-evidence.cjs init initial /private/build1-manifest.json > /private/initial.json
node scripts/testflight-acceptance-evidence.cjs assess /private/initial.json /private/build1-manifest.json

node scripts/testflight-acceptance-evidence.cjs init upgrade /private/build2-manifest.json /private/build1-manifest.json > /private/upgrade.json
node scripts/testflight-acceptance-evidence.cjs assess /private/upgrade.json /private/build2-manifest.json /private/build1-manifest.json

node scripts/testflight-acceptance-evidence.cjs init automatic /private/build3-manifest.json /private/build2-manifest.json > /private/automatic.json
node scripts/testflight-acceptance-evidence.cjs assess /private/automatic.json /private/build3-manifest.json /private/build2-manifest.json
```

Each generated record starts with NOT RUN and no observation timestamp. After real testing, fill in the iPhone model (not its serial number or identifier), iOS version, UTC observation time and scenario results. For each observed result enter an opaque local observation ID such as OBS-B01; keep the detailed reproduction evidence privately. The tool accepts no arbitrary notes or additional record fields. Observation IDs do not prove the observations exist. An incomplete report exits with status 2. Invalid or mismatched records fail validation.

The initial record covers 25 scenarios, the manual upgrade 32 and the automatic update 33. Each phase repeats applicable prior scenarios on the candidate build; never copy earlier PASS results forward without retesting. C08 is included only after an actual automatic-update trial. Locked-screen hands-free behavior is separately recorded, initially NOT RUN, and must not be marked PASS unless real device evidence demonstrates it. Passing B09 as an observation of a known limitation does not prove locked-screen coaching works.

The report is advisory: it validates record shape and manifest identity, not real device behavior, authenticity of the supplied manifest, Apple processing or the truth of a tester's observations. Even a complete record returns releaseAuthorized: false. The owner must independently review the actual evidence and approve a controlled activation. If locked-screen hands-free remains blocked, do not declare the full hands-free Coach ready.

## Gate U — interface and presentation (UI lane, 2026-12-18)

Automated Chromium and Playwright WebKit checks cover layout geometry, contrast and touch targets (`test/ui_polish_accept.py`, `test/accessibility_accept.py`). `test/gate_u_emulated_accept.py` runs U01, U03, U04, U06, U08, U09 and U13–U16 at iPhone Duo sizes in both engines, including five fold/unfold cycles mid-workout. U02 is `release_notes_accept`; U10 is `exercise_art_accept`.

**Only the physical phone can confirm:** U07 (Dynamic Island and home-indicator safe areas), U08 with iOS system Larger Text (the emulation uses the app's own text size), real fold/unfold events and orientation in the native shell (U06, U14, U15), haptics and touch feel, and U12 (iPad install). They do not prove real iPhone rendering, Dynamic Type, safe areas or touch feel. Record the iPhone model, iOS version and build for each row.

| ID | Scenario | Pass criterion |
| --- | --- | --- |
| U01 | Fresh install, first launch | Welcome shows with "Build a plan with Coach" highlighted; no "What's new" card |
| U02 | Update an existing install to a build with new release notes | "What's new" card appears once; Dismiss keeps it away after relaunch |
| U03 | Active workout, portrait | Current exercise shows "Now · set N of M"; the next set row is outlined; the progress line shows a percentage |
| U04 | Log a set by tapping ✓ | The row turns green with a brief check pulse; nothing else moves or jumps |
| U05 | Exercise actions row | One swipeable row under the set table; every action opens; it wraps at the largest app text size |
| U06 | Rotate to landscape mid-rest | Rest timer and next set sit side by side; at least two set rows are visible above them; rotating back loses no typed weight or reps |
| U07 | Notch and Dynamic Island, both landscape sides | No control under the notch or the home indicator |
| U08 | iOS Settings → Accessibility → Larger Text at maximum, plus app text size Largest | No clipped buttons on Today, Train, Plan, Progress or Settings |
| U09 | Light appearance | Every main tab readable; crimson accents visible; no white-on-white |
| U10 | Exercise details with and without a picture | Pictures animate and pause; a close match says "Similar movement shown"; exercises without a picture say so |
| U11 | Smallest supported iPhone (SE) | Five tab labels readable; set number, weight and reps fields don't overlap |
| U12 | iPad, if TestFlight allows install (`supportsTablet` is false, so it runs in compatibility mode) | Centred column, nothing stretched edge to edge |
| U13 | iPhone Duo closed (outer display), active workout | Current exercise, set table and Log set all visible; dock buttons easy to hit |
| U14 | iPhone Duo opened mid-rest | Workout panel moves to a right-hand column, the exercise uses the full height, and the rest timer keeps counting; typed weight and reps stay |
| U15 | iPhone Duo folded and unfolded several times mid-workout | No lost set, no reset scroll position, no duplicate timers; the side rail appears open and the bottom tab bar closed |
| U16 | iPhone Duo open, held upright (taller than wide) | Bottom dock and bottom tab bar; nothing clipped |

## Gate L — Learning Center, tutorials and hands-free training (2026-12-19)

Automated: `test/learn-kb.test.cjs`, `test/learn-practice.test.cjs`, `test/learning_center_accept.py`, `test/accessibility_accept.py`. These run in Chromium with no real microphone, speaker, Watch or iPhone permissions. Record each result in [Learning Center](LEARNING_CENTER.md).

| ID | Scenario | Pass criterion |
| --- | --- | --- |
| L01 | Fresh install → Take the 30-second tour | Each step outlines the real Today, Train, Coach and Progress controls above the tab bar and Dynamic Island; Done closes it; reopening the app doesn't show it again |
| L02 | Start a tutorial, press Skip at step 2, force-quit, reopen → More → Learning Center | Tutorial says "Skipped at step 2"; Resume opens step 2; Reset makes it New |
| L03 | Existing install updated to this build | More shows "New: the Learning Center" once; Dismiss keeps it away after relaunch |
| L04 | Hands-free practice workout with the iPhone microphone (Help & status → Device voice check → Practice a spoken set, then the practice screen) | Readiness shows the real microphone permission; Coach understands everyday phrasing; History, Progress, Plan and Nutrition are unchanged afterwards |
| L05 | Practice with AirPods connected and Spotify playing, "Read Coach's replies aloud" on | Replies play through the AirPods in the Coach phone voice; music resumes after each reply |
| L06 | Deny microphone permission in iPhone Settings, open the practice screen | Microphone permission shows Blocked with the fix; typing still works |
| L07 | Ask Coach "How do I scan my meal?" and "Why isn't Coach listening?" offline | On-device answer with the steps; "Open Nutrition" / "Open Help & status" goes to the right screen |
| L08 | ? button on Plans, Nutrition, Settings, Coach and Progress | Opens that screen's guide; Show me highlights real controls; no ? appears during a running workout |
| L09 | Largest iOS text plus app text size Largest, iPhone Duo folded and opened | Tutorial card and Learning Center stay on screen; nothing clipped |
| L10 | New tester with no help: install, build a plan, complete a full hands-free guided workout | Completed without asking the owner; note every place they hesitated |
