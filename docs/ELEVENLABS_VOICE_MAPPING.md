# BeyondRep ElevenLabs Voice Mapping

Authenticated owner voice inventory retrieved through the official ElevenLabs CLI on 2026-12-24. Voice IDs are configuration identifiers, not credentials; the API key remains in the server-side secret store.

| BeyondRep personality | ElevenLabs voice | Voice ID | Delivery role |
|---|---|---|---|
| Comedy Coach (`comedy`) | BeyondRep – Comedy Coach | `uQOoz2mztGZgKr0P9TMq` | playful timing, sarcasm, laughter |
| Competitive (`competitive`) | BeyondRep - Female Fitness Coach | `Sd61j18odEzTCz4gRnQt` | sassy, assertive accountability |
| Intense (`intense`) | BeyondRep - Sports Performance Coach | `L4wssOcUGEzlYFFVkDjM` | explosive performance energy |
| Discipline (`discipline`) | BeyondRep - No-Nonsense Coach | `x9cXmtTNXRHBfJyDVI9j` | concise consistency and standards |
| Calm (`calm`) | BeyondRep - Supportive Coach | `qjtIrKhoi4lpKek5TNfy` | warm, steady reassurance |
| Motivational (`motivational`) | BeyondRep - Motivational Coach | `yLt0m1yHHdFtWZwvovy9` | commanding inspiration |
| Personal Trainer (`trainer`) | BeyondRep - Professional Trainer | `37zXACk1mvHZKhyd9dxi` | precise technique and coaching |
| Gym Bro (`gymBro`) | BeyondRep - Gym Bro | `gchYjDdW3PbJZBo1f9rN` | animated training partner |
| Drill Instructor (`drill`) | BeyondRep - Drill Instructor | `cobcHszAIm8hTiejr6ix` | disciplined commands and projection |

The remaining built-in personalities (`supportive`, `beginner`, and `analytical`) remain available and continue using the existing OpenAI/device fallback until additional owner voices are assigned. `RW_ELEVENLABS_DEFAULT_VOICE_ID` is the Motivational Coach voice so an unmapped or legacy style never loses speech.

Production map:

```json
{"comedy":"uQOoz2mztGZgKr0P9TMq","competitive":"Sd61j18odEzTCz4gRnQt","intense":"L4wssOcUGEzlYFFVkDjM","discipline":"x9cXmtTNXRHBfJyDVI9j","calm":"qjtIrKhoi4lpKek5TNfy","motivational":"yLt0m1yHHdFtWZwvovy9","trainer":"37zXACk1mvHZKhyd9dxi","gymBro":"gchYjDdW3PbJZBo1f9rN","drill":"cobcHszAIm8hTiejr6ix"}
```

ElevenLabs v4 audio tags are selected from structured workout context: `laughs`, `mischievously`, `curious`, `excited`, `shouts`, and `reassuring`. Safety contexts suppress expressive tags and use calm delivery. Tags affect ElevenLabs only; OpenAI Realtime and device speech retain their existing behavior.
