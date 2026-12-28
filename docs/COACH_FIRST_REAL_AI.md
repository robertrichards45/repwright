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

| Run (2026-12-28) | Typed | Voice | What it found |
|---|---|---|---|
| 3 | 5 of 14 | not reached | Three long requests never reached the AI (two crashed an on-device reader). Blank optional fields refused correct calls. "Append to the warm-up" was refused. |
| 4 | 12 of 14 | not reached | After those fixes. Left: "add one more" dropped an exercise; "fix my plan" only moved a day. |
| 5 | 11 of 14 | not reached | The trainer's check itself talked the AI out of good choices (chest dip). |
| 6 | 13 of 14 | 8 of 10 | Two weak passes found by reading: AMRAP saved 3 x 1, and a shoulder exercise added to a chest day. A setting could not be confirmed by voice. |
| 7 (twice) | see note | about 3 in 4 | Voice dropped the later parts of a request while saying all were saved. Synonyms ("append") skipped the trainer's check. |
| 8 | 14 of 14 | 9 of 10 | Voice proposed a dumbbell fly in words instead of preparing the change; nothing was saved or claimed. |
| 9 (hardest three only) | 0 of 1 | 0 of 2 | Changing and adding on one day in a single edit was refused, and a corrected design dropped its good parts. |
| 10 (hardest, three rounds) | 6 of 6 | 9 of 9 | "Fix my plan", "swap chest" and, by voice, three things at once. In one voice round Coach offered options first and the test answered "you pick". |

Note: run 7's typed scenarios passed 13 of 14 in the first round; the second round was not fully read.
Run 8 is one pass of each request; run 10 repeats the hardest ones on the fixed code. The model varies, so treat this as strong evidence, not a guarantee.

Cost: these typed requests averaged about $0.001 each (GPT-6 Luna); a designed multi-week plan about $0.002. The voice
runs used the default gpt-realtime-1.5 and cost an estimated $0.03 to $0.12 per request.

Not covered: real microphone and speaker, phone and Watch hardware, and any change made during a running workout.

Voice size: the real service counted production's largest voice session (main, 75e00198) as 15,406 tokens and accepted it;
this branch's is 13,014. Local tokenizer counts run about 12% high, so an earlier warning that #1280 would break live
voice was wrong.
