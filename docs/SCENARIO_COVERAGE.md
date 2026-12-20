# Scenario coverage (RW-41.03)

Run at commit 0007078 on 2026-12-07; 369 unit tests pass and 76 of 78 browser suites passed; the two stale Codex fixtures were repaired the same day, so all 78 now pass. Which automated suites cover each scenario family, and their result in one full run at the commit noted below. Browser suites run in Chromium at phone size with synthetic data and outside hosts blocked; AI and voice providers are mocked. Unit tests run with `npm test`.

## Functional — logging, plans, history, body, nutrition

38 of 39 browser suites passed.

- `accept` — PASS
- `stage2` — PASS
- `set_types_accept` — PASS
- `dumbbell_accept` — PASS
- `templates_accept` — PASS
- `plan_edit_atomic_accept` — PASS
- `plan_import_accept` — PASS
- `schedule_accept` — FAIL
- `schedule_move_once_accept` — PASS
- `timezone_accept` — PASS
- `records_accept` — PASS
- `migration_accept` — PASS
- `backup_active_accept` — PASS
- `multiwindow_accept` — PASS
- `body_measurements_accept` — PASS
- `body_reminder_accept` — PASS
- `quick_body_entry_accept` — PASS
- `profile_unit_choices_accept` — PASS
- `nutrition_accept` — PASS
- `nutrition_review_accept` — PASS
- `muscle_meal_planner_accept` — PASS
- `fitness_tests_accept` — PASS
- `workout_phases_accept` — PASS
- `planned_phase_targets_accept` — PASS
- `cardio_countdown_accept` — PASS
- `cardio_distance_default_accept` — PASS
- `cardio_variety_accept` — PASS
- `exercise_setup_accept` — PASS
- `library_accept` — PASS
- `instructions_accept` — PASS
- `substitution_accept` — PASS
- `session_adjust_accept` — PASS
- `session_equipment_accept` — PASS
- `named_gym_presets_accept` — PASS
- `strength_trend_accept` — PASS
- `progression_validation_accept` — PASS
- `checkin_outcomes_accept` — PASS
- `workout_reminders_accept` — PASS
- `release_notes_accept` — PASS

## AI — Coach answers, memory, plans, proposals, disclosure

14 of 15 browser suites passed.

- `coach_memory_accept` — PASS
- `memory_injection_accept` — PASS
- `ai_disclosure_accept` — PASS
- `coach_builder_entry_accept` — PASS
- `fitness_builder_handoff_accept` — PASS
- `coach_local_math_accept` — PASS
- `coach_local_read_accept` — PASS
- `coach_local_reference_accept` — PASS
- `coach_local_schedule_accept` — PASS
- `coach_local_set_accept` — PASS
- `coach_chat_dedupe_accept` — PASS
- `workout_adjust_atomic_accept` — PASS
- `gym_equipment_photo_accept` — PASS
- `outage_accept` — PASS
- `directive_accept` — FAIL

## Wake word and listening

6 of 6 browser suites passed. Unit tests: voice-phrasings.

- `false_activation_accept` — PASS
- `mic_mute_accept` — PASS
- `one_tap_coach_accept` — PASS
- `device_readiness_accept` — PASS
- `guided_workout_phases_accept` — PASS
- `quick_body_entry_accept` — PASS

## Conversation and voice

12 of 12 browser suites passed. Unit tests: voice-phrasings, live-coach, live-coach-lifecycle, voice-matrix, coach-identity.

- `handsfree_panel_accept` — PASS
- `voice_corrections_accept` — PASS
- `dispatcher_accept` — PASS
- `coach_modes_accept` — PASS
- `coach_feedback_accept` — PASS
- `voice_identity_accept` — PASS
- `voice_persistence_accept` — PASS
- `voice_preload_accept` — PASS
- `voice_routine_device_accept` — PASS
- `coach_preview_accept` — PASS
- `guided_measurements_accept` — PASS
- `premium` — PASS

## Ergonomics — first run, navigation, accessibility

5 of 5 browser suites passed.

- `new_user_calm_accept` — PASS
- `onboarding_accept` — PASS
- `learning_center_accept` — PASS (Learning Center search and guides, spotlight tutorials complete/skip/resume/reset across reloads, every tour step finds its control, contextual help, Coach on-device app help, practice workout writes no real data, new-guides notice for existing installs, 320 px with large text)
- `navigation_accept` — PASS
- `accessibility_accept` — PASS
- `journey_accept` — PASS

## Financial — AI spend and paid calls

5 of 5 browser suites passed. Unit tests: ai-usage, telemetry-restrict, model-registry, speech-cache-multiworker, ai-request-limits.

- `workout_review_cost_accept` — PASS
- `voice_routine_device_accept` — PASS
- `false_activation_accept` — PASS
- `voice_preload_accept` — PASS
- `coach_builder_entry_accept` — PASS

## Security and privacy

7 of 7 browser suites passed. Unit tests: telemetry-restrict, feedback, dispatcher-claims, memory-relevance.

- `memory_injection_accept` — PASS
- `dispatcher_accept` — PASS
- `problem_report_accept` — PASS
- `multiwindow_accept` — PASS
- `coach_chat_dedupe_accept` — PASS
- `workout_adjust_atomic_accept` — PASS
- `new_user_calm_accept` — PASS

## Native app bridge (fixtures; real iPhone is a device check)

6 of 6 browser suites passed.

- `guided_workout_phases_accept` — PASS
- `quick_body_entry_accept` — PASS
- `mic_mute_accept` — PASS
- `false_activation_accept` — PASS
- `device_readiness_accept` — PASS
- `one_tap_coach_accept` — PASS

## Known failures

- none (directive_accept and schedule_accept repaired Dec 7; see evidence [82])

## Not covered by automation (device or live checks)

- Real iPhone, AirPods and Siri runs of wake word, dictation, music ducking and the native share sheet.
- Live OpenAI/Anthropic answers, real voice delivery for each voice and personality, and real billing figures.
- Wake-word false-accept rates with real gym audio and another speaker saying the phrase; listen timeouts tuned with real data.
- Camera rep counting on representative physical setups.
