# OpenAI model shutdowns: the switch (release blocker)

Checked against OpenAI's deprecation schedule on 2026-12-19 (https://developers.openai.com/api/docs/deprecations/).
Production answered `/api/health` with `model: gpt-4.1-mini` at commit `affaf21`.

| What it does in BeyondRep | Model before | Shutdown | Now | How |
| --- | --- | --- | --- | --- |
| Coach answers, plans, photo reading (all text roles) | gpt-4.1-mini | Jan 14, 2027 | gpt-6-luna | default in `ai-provider.js` |
| Guided Coach and personality voice cues | gpt-4o-mini-tts | Jan 6, 2027 | gpt-realtime-2.1-mini | default in `coach-voice.js` (Node 24 WebSocket, already pinned) |
| Live Coach voice conversation | gpt-realtime-1.5 | not scheduled | unchanged | `OPENAI_REALTIME_MODEL` |
| Transcript of what the athlete says in Live Coach | gpt-4o-mini-transcribe | Feb 26, 2027 | **unchanged, open** | `OPENAI_TRANSCRIBE_MODEL` |

`model-lifecycle.js` keeps the retirement list. A model named in a Railway variable (`OPENAI_MODEL`,
`OPENAI_MODEL_<ROLE>`, `OPENAI_REALTIME_MODEL`) is used until its shutdown day and replaced on every request from
that day on, so a server started earlier or a leftover variable cannot take the Coach offline. `/api/health` lists
any such variable under `modelRetirements`. `RW_LEGACY_TTS=1` keeps the old voice until Jan 6 as a rollback.

## Owner actions

1. Approve and merge this change (model change: owner approval required).
2. In Railway, remove `OPENAI_MODEL` if it says `gpt-4.1-mini` (or set it to `gpt-6-luna`), and remove
   `RW_STAGING_REALTIME_SPEECH` (no longer read). Check `/api/health`: `modelRetirements` should be absent.
3. Listen to the new voice and read a few answers in Settings → Model check, or approve a small capped live test.
   Not yet verified against the live provider: answer quality, voice sound, latency and cost of the replacements.
   Cached voice cues are stored per model, so each recurring cue is generated once more after the switch.

## Still open

- Transcription replacement (gpt-live-transcribe or gpt-transcribe) inside a Realtime session: needs a live check
  before Feb 26, 2027.
- `test/recurring-cue-cache.test.cjs` mocks the old MP3 voice and skips itself after Jan 6; it needs a Realtime
  voice fixture. `test/model-check.test.cjs` endpoint test skips after Jan 14, when the comparison no longer applies.
