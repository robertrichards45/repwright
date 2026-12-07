# Optional workout phases — BR2-08.07–08.10 partial

Adds manual, optional pre/post-session activities within Train. Existing lifting warm-up sets and plates calculator remain unchanged. Explicit duration/skip, separate metadata, undo, conflict-aware write, history and text share. No automatic completion or working-set credit. Contextual suggestions adapt to cardio/lifting/general, reported limitations/readiness, and stop for reported urgent symptoms or pain. No new provider calls. Guidance reviewed Dec 7 2026 against AHA Warm Up, Cool Down (https://www.heart.org/en/healthy-living/exercise-and-physical-activity/fitness-basics/warm-up-cool-down) and systematic review PMID 39864808 (https://pubmed.ncbi.nlm.nih.gov/39864808/); evidence supports gradual activity and context-specific preparation, not a guarantee against injury. General recommendations, not validated individualized clinical advice. Six unit tests and offline browser acceptance submitted to CI; results pending. Guided phase timers, full safe dispatcher/voice integration, explicit planned phase editing, short-on-time integration, validated movement-specific ramp-up, rest/phase concurrency stress tests, age/readiness safeguards across the app, native device and backup verification remain open. No requirement marked complete.

## Timer and recap increment

Optional 1–15 minute local timer, bounded elapsed estimate, pause/resume, review/discard, reload continuity through existing active-workout state, confirmed actual duration only. No automatic completion, no new working sets, no billed API calls. Local recap and existing consented Coach recap include separate recorded phase facts. Manual finish asks to resolve pending phase timers; other existing workout commands are unchanged, and unconfirmed timer metadata is excluded from saved history. Three added unit cases and extended offline browser test; full CI pending. Background timing is a wall-clock estimate, not sensor-verified exercise or native audible cues. Hands-free timer interaction and native testing remain open. The guidance links were independently rechecked Dec 7 2026 (AHA and PubMed PMID 39864808); no injury prevention claim.

## Confirmed-load barbell ramp increment
BR2-08.07 partial: automatic warm-up sets now require an explicit next working-set load and recognized unambiguous barbell equipment. Uses existing plate denomination convention, rounds down to available denominations, preserves lb/kg, excludes completed sets, stops on reported pain/urgent symptoms, and never guesses loads for dumbbells, machines, unilateral/assisted/timed work or ambiguous equipment. Existing manually typed W sets remain available. No new AI requests. Automated regression pending; actual plate quantity, user readiness, and qualified programming review remain open. General warm-up and cool-down guidance remains optional.

The workout screen previews the ramp and requires explicit confirmation of today's working weight even when the field was prefilled. Stale workout or plate settings reject the confirmation. A compare-and-put write also rejects conflicting edits from another tab. Completed warm-up sets are preserved, and optional warm-ups never count as working volume. The mobile-sized browser suite covers cancel, conflict rejection, persistence, and working volume. Physical iPhone validation is still open.

## Guided Coach phase commands (partial BR2-08.10)

Typed Coach check-ins and the existing iPhone dictation bridge recognize phase guidance/status, start/pause/resume/review/discard, skip, and explicit actual-duration logging. Changing commands require confirmation and share the same guarded offline writes as the Train controls. A workout cannot finish over voice with an unresolved phase timer. Duration is never inferred or auto-logged. When spoken playback is enabled, this reuses the existing Coach voice settings. No new speech provider, always-on microphone, unsolicited phase prompts, or new live AI tests. Physical iPhone recognition, shortcut behavior, and headphone playback are still unverified.

## Accessible phase timer completion cue

The phase clock now exposes a separate completion announcement instead of announcing the countdown every second. While Train is in the foreground, one cue per eligible timer uses the device's existing sound and vibration options; reopening a finished timer shows the completion message without replaying sound. No automatic log, new speech-provider request, or lock-screen delivery. Actual headphone/haptic behavior remains a physical device check.

## Read-only preview on Today (BR2-08.07–08.09 partial)

Today can show both optional phases before an unstarted scheduled workout. It reads the actual next workout (including an explicitly moved time), combines cardio and strength guidance for mixed sessions, and leaves all records, the estimate and the plan unchanged. Train still owns execution and separate recorded/skipped outcomes. No additional time, sets, loads, notifications or provider calls are created. This is not builder phase authoring, native evidence, or a comprehensive validation matrix.

## Authored optional timer targets (BR2-08.07–08.09 partial)

The saved-plan editor can set or clear an optional whole-minute target for either phase on a workout day; the builder’s review can set defaults across its draft. Targets are separate plan metadata, copied into the workout when it starts, and displayed beside the separately recorded outcome. A timer target never starts a timer, creates a completed phase or working set, awards volume, or overrides safety cues. Editing a plan does not retroactively change an active or completed workout. Targets are not included in the working-session estimate. Still outstanding: step authoring, real iPhone/voice validation and complete readiness/modality evidence.

## Typed Coach handoff for a saved optional phase target (BR2-06.03/.05 and BR2-08.09 partial)

An explicit named weekday and saved-plan request can stage a bounded optional warm-up or cool-down timer target in the same guarded editor used by manual changes. It previews the current phase and old/new target, requires a separate save, and does not change active or completed workouts. This is an offline typed command, not unrestricted plan editing, live speech, a timer start, or a logged phase.

The same reviewed Coach workflow supports reducing working-set count for one exact, ungrouped conventional strength exercise on a named weekday in the current saved phase. Increases, ambiguous exercises and specialty set formats are not staged. The normal plan editor keeps other exercises, loading targets, workout history and the active session unchanged.
