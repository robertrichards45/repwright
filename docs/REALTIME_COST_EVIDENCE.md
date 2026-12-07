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

## Second-stage integration: local evidence, not production activation

- Runtime observation is **off by default**. An explicitly configured Node runtime with SQLite and native WebSocket support can attach a server-authenticated OpenAI observer using the returned call ID. It creates a pseudonymous session, records only token dimensions, timings and status, and keeps the observer/call admission slot for the call's life rather than only the SDP request. It attempts provider hangup on a server deadline, an observer fault or a disconnected handshake. No call IDs, credentials, prompts, transcripts or audio are persisted in the metering store. Failed or unconfirmed capture does not mean zero billing.
- `RW_REALTIME_OBSERVATION=observe` expects `RW_REALTIME_METER_DIRECTORY` to be an existing service-owned 0700 directory on an explicitly provisioned durable filesystem. The wallet/account and provider details are unchanged. Do not enable this on an ephemeral filesystem or in production without an approved, deliberately small provider check. Invalid explicit observation configuration fails closed for Live Coach. The separate `blocked` mode pauses only Live Coach; text, Guided Coach and manual logging remain distinct. These controls do not cap account-wide provider spend.
- The optional owner dashboard is hidden when unconfigured. It requires a unique cryptographically random bearer of at least 32 supported characters, separate from the legacy app passcode (`RW_REALTIME_OWNER_REPORT_TOKEN`). It does not store the token in browser storage and serves no data without it. It labels voice amounts as observed estimates, flags incomplete coverage, and can show existing text-ledger estimates separately if an explicit private rate file is supplied. Legacy requests are unattributed rather than assigned a guessed customer. There is no invoice reconciliation or owner alert delivery yet.
- A server-only one-turn voice adapter, **not mounted for customer traffic**, proves pre-response budget admission without exposing the provider connection. It accepts trusted account scope and already-typed or on-device-transcribed text, has auto-turns, transcription and tools disabled, uses one bounded response, and settles from an authoritative receipt. A disconnect after a paid attempt retains the reservation; an unfunded turn opens no provider socket. It is not a replacement for deployed hands-free voice. The reference reservation is deliberately conservative using the published full context ceiling, so an operator with a low cap may reject a turn even when its observed charge would have been much lower. A reservation alone on the legacy WebRTC browser path would not enforce a per-turn cap.
- The optional `RW_AI_TEXT_ROUTING=balanced-preview` policy is **off by default**. It stages GPT-4.1 mini only for an explicit standalone fitness definition; ambiguous, multipart, personalized and safety-related dialogue stays on the configured baseline. The server-owned training-plan route alone can select GPT-5 mini with low reasoning. Image analysis and unknown tasks keep the existing quality path. It trims whole older dialogue exchanges where possible, preserves the newest request and system context and does not blindly retry with a paid model. Do not enable before checking actual availability, quality and usage on the owner's account.
- In Coach settings, spoken local set and timer readbacks in **Tap to speak** may opt into the phone voice. Tested local intents generate zero provider voice calls in this mode; general answers retain their paid voice path. This setting is off by default and does not alter the Live Coach voice.

### Provider benchmark gate

Before an approved paid benchmark, write down the tested provider model snapshot, briefing/style/voice, bounded prompt set, UTC timestamps, account/model filters, and a dollar ceiling plus the limits of the guard. Begin with short matched cases: simple set readback, real equipment substitution, a context-dependent recovery question, interruption, silence/reconnect, and a complex program-planning question. Compare blinded voice quality, error rates and time-to-first-useful audio. Record server-observed per-response usage (including cached audio/text) and later reconcile against a dated read-only provider usage/export. Avoid production athlete audio and do not store transcripts. The five-duration projections are still synthetic; approval of a short pilot does not authorize a 3- or 6-hour paid run.

## Isolated benchmark lane and billing exports

An optional internal HTTP path accepts one staged synthetic voice turn only when observation is explicitly configured as staging, a separate random benchmark bearer is installed, and a reviewed recent rate revision and explicit top-level cap are all configured. In this mode the direct client Realtime route is blocked. Reference and candidate share durable daily and monthly budgets. The HTTP response contains the time to first audio and receipt-estimated microdollars; receipts also feed the private dashboard. The test pause cancels the current test and durably stops further benchmark turns; it does not claim to stop all other traffic on the API account. Unconfirmed paid turns retain their cap reservation. None of these flags or credentials has been provisioned.

The offline OpenAI Costs JSON exporter/reconciler accepts explicitly project-attributed pages without contacting the API or reading credentials. It separates missing project/model metadata from the attributed sum, validates date coverage, rejects overlapping or incomplete pages, and drops API-key identifiers and unrelated account details. It does not infer app feature or customer/session attribution. OpenAI's Costs endpoint requires admin access; do not use the deployed API key to query it. [Official cost export schema](https://developers.openai.com/api/reference/resources/admin/subresources/organization/subresources/usage/methods/costs).

Optional operator-only `RW_REALTIME_HISTORY_LIMIT` (2,000–16,000) uses OpenAI retention-ratio truncation on subsequent conversation history, not the stable session instructions. Off by default; check context continuity and usage with short approved trials before enabling. The isolated benchmark report shows the current UTC daily/monthly cap, observed charges, unsettled holds and a near-limit warning. It does not send external alerts or enable benchmarking.

## Workouts: optional manual-only AI review

The automatic end-of-workout review setting defaults to on. Turning it off preserves the local recap and manual analysis, and suppresses automatic requests when workouts finish, are edited, or connectivity returns. When Web Locks are available, only one same-origin tab can request a review for the same workout at a time; this is not multi-device or provider-side deduplication. The Chromium test exercises the saved opt-out and overlapping manual attempts with a stubbed provider.

## Server-side idle backstop, staged only

The opt-in observer starts a 90-second inactivity timer on authenticated sideband attachment. A new speech start/stop or a new valid response completion refreshes it; telemetry and repeat receipts do not. The existing independent 12-minute observer deadline remains in force. On expiry the server requests hangup even if browser timers are frozen. An unconfirmed hangup or missing usage is not evidence of an ended call or zero billing. The normal production connection does not use this observer unless it is explicitly activated. No provider calls were made to test this behavior.

The owner report splits isolated benchmark voice from routine Realtime activity. Historical receipts are preserved on an in-place private store upgrade. If session metadata is missing, the feature is unattributed rather than guessed. An isolated benchmark is shown as an operator, not a customer.

### Compare provider-reported project spend offline

When the owner supplies the complete OpenAI Costs exports, compare two **closed UTC windows of equal length** for an explicitly selected BeyondRep project. Store only the approved copies in a private directory and keep them out of the repository.

```sh
node scripts/compare-openai-project-costs.cjs \
  --private-dir /absolute/private \
  --reference /absolute/private/reference.json --candidate /absolute/private/candidate.json \
  --project proj_EXAMPLE \
  --reference-from 2026-12-01 --reference-through 2026-12-03 \
  --candidate-from 2026-12-04 --candidate-through 2026-12-06
```

The reports are provider-reported, not authenticated invoices. The tool retains unattributed and out-of-project costs separately, and refuses to compute a percent change when a period is incomplete, not closed, unbalanced, missing matching rows, contains negative adjustments, or has a zero baseline. It makes no inference about which customer, conversation, feature, or pricing change drove a change. Compare normalized workload, receipt coverage, and independently reviewed voice quality separately before describing the change as optimization savings. The reader does not perform network requests.
