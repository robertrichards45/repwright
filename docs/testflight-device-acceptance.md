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
| B05 | Set feedback | Feedback acknowledged and stored against the correct set |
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

## Gate D — release decision

- All identity, signing, security, data isolation and upgrade tests must pass before enabling unattended internal updates.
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
