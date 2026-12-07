# Realtime cost optimization: baseline and controls evidence

This is an engineering checkpoint, not billing data or a claim of savings.

## Baseline code audit
- The server establishes a Realtime WebRTC call, then releases its HTTP request gate. Logging the connection does not attribute the turns or audio tokens spent after that handshake. The existing ledger uses a legacy shared-passcode actor, not verified individual customer identities.
- The browser ends a foreground call after a 60-second event-based idle window or 12 minutes, stops when backgrounded, and can start a new call later. Those browser lifecycle protections are not a dollar cap and are not a substitute for trusted server lifecycle controls. An active call and unknown provider spend must remain in budget calculations.
- The repository's default Realtime model is GPT-Realtime-1.5; an environment override can change that. No production model, limit, payment, or credential was modified in this work.
- OpenAI bills by response and includes prior context. A connection alone is not billed as continuous streaming time under this Realtime token model; extra context or automatically generated replies still consume tokens. Background audio that becomes a false turn matters; silence itself is not assumed to be billed.

References reviewed December 7, 2026:
- [OpenAI API pricing](https://developers.openai.com/api/docs/pricing)
- [GPT-Realtime 1.5 model rates](https://developers.openai.com/api/docs/models/gpt-realtime-1.5)
- [GPT-Realtime 2.1 mini](https://developers.openai.com/api/docs/models/gpt-realtime-2.1-mini)
- [Voice latency and cost guide](https://developers.openai.com/api/docs/guides/voice-latency-cost)
- [Realtime usage events](https://developers.openai.com/api/reference/resources/realtime/server-events)
- [Server-side voice controls](https://developers.openai.com/api/docs/guides/voice-server-controls)

## Offline comparison and foundation
Run `node scripts/benchmark-realtime-cost.cjs`. All five requested durations are modeled from explicit speech lengths, turns per minute, context size, assumed cache hit fraction, the current 12-minute session boundary, and the estimated share of interactions eligible for fully local handling. It does not access a provider; it cannot measure actual cost, latency, accuracy, voice quality, or conformance of advanced personalized recommendations. The same-traffic Mini comparison and hybrid scenario must not be confused with a billing reduction. Original GPT-Realtime mini is marked deprecated; use the current 2.1 mini as the first alternative candidate unless the account capability check indicates otherwise.

The trusted measurement foundation extracts text/audio/image and cache token counts without transcripts or audio. Incomplete/contradictory dimensions remain unknown. The provider control adapter can retain a server-only call handle and end a specific provider call, but production does not yet use it. Next: authenticated sideband observation with no stored content; atomic daily/monthly holds including active sessions; use authenticated account identity, not browser claims; conservative treatment of missing receipts; owner-only cost diagnostics. Benchmark quality and billing separately after explicit approval.

The first runtime candidate removes the explicit paid greeting request on opening a Live Coach connection. The same voice, personality, disclosure, interruption and VAD remain; the first actual athlete turn still gets a response. Reopening before any reply no longer sends a response request. Fixture counts prove the startup event is gone, not what it cost. A short usage/quality check against the provider remains to be approved and measured.

The new test-only observer projects authorized provider response receipts without persisting speech, flags uncertainty, and deduplicates by response. The budget contract reserves global and pseudonymous account day and month together, including both UTC periods if an open call crosses midnight; unknown usage retains holds, and an overrun pauses future admission. Synthetic SQLite persistence is tested. It is not wired into live traffic, and per-user identity, pre-response enforcement, hangup controls and owner auth must be integrated before claiming a production limit. The owner-side aggregate distinguishes missing costs, pseudonymous/unattributed customers and estimate versus invoice; it is not an exposed dashboard yet.
