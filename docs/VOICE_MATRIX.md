# BeyondRep voice and personality matrix

Generated from `public/coach-personalities.js` by `node scripts/voice-matrix.cjs`; `test/voice-matrix.test.cjs` fails if this file is out of date.

Voices (any voice can be paired with any personality; "Auto" uses the personality's pairing): marin, cedar, coral, verse, sage, ash, alloy, ballad, echo, shimmer.

| Personality | ID | Auto voice | AI speech speed (low / normal / high intensity) | Phone-voice rate | Configured | Implemented | Fixture-tested (all 10 voices x 3 intensities) | Live-provider listened | Device-verified (iPhone + headphones) |
|---|---|---|---|---|---|---|---|---|---|
| Calm | `calm` | sage | 0.86 / 0.9 / 0.94 | 0.86 | yes | yes | yes | not yet | not yet |
| Motivational | `motivational` | marin | 0.98 / 1.02 / 1.06 | 1 | yes | yes | yes | not yet | not yet |
| Intense | `intense` | cedar | 1.03 / 1.07 / 1.11 | 1.09 | yes | yes | yes | not yet | not yet |
| Gym Bro | `gymBro` | verse | 0.98 / 1.02 / 1.06 | 1 | yes | yes | yes | not yet | not yet |
| Comedy Coach | `comedy` | verse | 0.97 / 1.01 / 1.05 | 1 | yes | yes | yes | not yet | not yet |
| Drill Instructor | `drill` | ash | 1.01 / 1.05 / 1.09 | 1.05 | yes | yes | yes | not yet | not yet |
| Personal Trainer | `trainer` | coral | 0.96 / 1 / 1.04 | 0.98 | yes | yes | yes | not yet | not yet |
| Supportive | `supportive` | shimmer | 0.91 / 0.95 / 0.99 | 0.92 | yes | yes | yes | not yet | not yet |
| Competitive | `competitive` | echo | 1 / 1.04 / 1.08 | 1.04 | yes | yes | yes | not yet | not yet |
| Discipline | `discipline` | alloy | 0.94 / 0.98 / 1.02 | 0.96 | yes | yes | yes | not yet | not yet |
| Beginner-friendly | `beginner` | ballad | 0.88 / 0.92 / 0.96 | 0.88 | yes | yes | yes | not yet | not yet |
| Analytical Coach | `analytical` | alloy | 0.95 / 0.99 / 1.03 | 0.98 | yes | yes | yes | not yet | not yet |

## Paths and failure behaviour

| Path | Engine | When it is used | If it fails |
|---|---|---|---|
| Guided Coach cues | AI speech (server, gpt-4o-mini-tts) | AI voice available, passcode set | Server answers 502; phone voice speaks the cue at the personality's rate, disclosed once |
| Recurring cues ("How did that set feel?") | Same, cached per voice/style/intensity on /data/audio-cache | Fixed, non-personal lines only | Cache read/write errors are ignored and fresh speech is generated |
| Voice previews | AI speech, cached | Settings → Preview this Coach | Error message; nothing is played |
| Live Coach | OpenAI Realtime | Online, AI consent, OpenAI provider | Conversation ends with a plain message; workout logging continues |
| Offline / no AI | Phone voice (speechSynthesis) | No connection or AI off | Status text only if the phone has no voice |
| Interval countdown | Phone voice, tick if busy | Cardio intervals, setting on | Silent if sound is off |

Failure cases covered by tests: provider refusal (400), expired model (404), rate limit (429), offline, timeout, non-audio or empty responses, unknown voice or personality, unwritable cache.
Live listening and device checks are owner tasks (RW-VOICE.29, RW-VOICE.30).
