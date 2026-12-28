# Coach-first: checks with the real AI

`test/real_ai_coach_first.py` sends new wording to the real model and judges only what is stored afterwards. It costs
money, so it never runs by itself. Data is synthetic and the browser profile is empty.

- Typed Coach: 14 requests (structures, combined changes, whole-history advice, exercise quality).
- Live voice (`REAL_AI_VOICE=1`): the app's own voice client and tools, connected to the real voice model in text form.
  This checks understanding, tools, reviews and saves. It does not check the microphone, speaker or how speech sounds.
- It needs a server running the branch with an OpenAI key. For voice that server must also provide
  `/coach-first-session` (the session the app asked for), which exists only on the isolated test branch
  `claude/coach-first-sandbox`. That branch must never be merged.

## Results

| Run (2026-12-28) | Typed | What it found |
|---|---|---|
| 3 | 5 of 14 | Three long requests never reached the AI (two crashed an on-device reader). Blank optional fields refused correct calls. "Append to the warm-up" was refused. |
| 4 | 12 of 14 | After those fixes. Left: "add one more" dropped an exercise; "fix my plan" only moved a day. |
