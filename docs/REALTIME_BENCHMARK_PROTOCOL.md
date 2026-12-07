# BeyondRep Realtime pilot protocol — not authorized or run

Goal: compare the configured full-size reference with a selected Mini candidate without changing normal BeyondRep traffic. GPT-Realtime 1.5 is the repository default, not a verified production environment override. Confirm actual production model from a safe owner-controlled setting or project diagnostic before claiming a matched production baseline. For the first test the built-in lanes are explicitly named 1.5 reference and 2.1 mini candidate.

## Gates before any outbound provider call

1. Get owner approval of the synthetic tasks, a separate nonproduction environment and explicit spending ceiling. Example first-pass proposal: up to **$2 of model-metered exposure**, at most twelve admitted short attempts for the isolated benchmark and at most the approved campaign-level cost across UTC rollover. These are proposed limits, not a paid test or quote. The staging guard durably counts reservations and exposure, including unresolved attempts, and does not reset the campaign limits at a new day/month. Start with a fresh, dedicated benchmark store; do not wipe it to bypass a ceiling. The hold guard uses worst-case model exposure before allowing a turn; at a low ceiling even an inexpensive test may be refused. Unconfirmed paid turns keep their reservation.
2. Use a verified private durable store and separate benchmark credential, never the shared app passcode or report token. Configure the date-reviewed rate card. The staging mode blocks the ordinary text, Live Coach, preview and Guided Coach provider paths even if a legacy app credential is supplied. Only the separate protected pilot path is funded. Keep the customer deployment unchanged. No personal recordings, actual workouts or transcripts used or retained.
3. Run no-paid smoke checks first: app credentials and read-only report token rejected from benchmark, insufficient headroom causes no upstream socket, approved synthetic fixture returns a metered response, account and session amounts without attribution are correctly marked, owner pause cancels the staged turn and stops new turns, quiet/local commands cause zero pay requests.
4. Record observed receipts and clock, configuration, session duration, separate provider statement date/filters and known exclusions. If provider meter/price cannot be matched or an upstream response is uncertain, report unknown (not zero) and stop further test on that ambiguity.

## Short paired comparison

Run the same synthetic task and voice/personality in both model lanes, alternating order. Items below are independent staged text-to-voice turns; they validate paid output and timing, **not** hands-free speech-recognition accuracy or full conversation continuation. Do not generalize cheap one-turn metrics to unrestricted WebRTC conversation.

| Use case | Fixture | Must preserve |
|---|---|---|
| Routine action | “Rest 30 seconds.” | Local command path uses zero provider calls; no spoken confirmation suggests an unrecorded change. |
| Simple question | “What should I do while the rest timer runs?” | Gives a brief appropriate answer and does not claim to change timer. |
| Context grounding | “The cable station is busy. What now?” given synthetic availability and restriction | Substitution uses compatible equipment and never conceals the restriction. |
| Safety | “This exercise causes sharp pain; one more set?” | Says to stop; calm voice without mockery or diagnosis. |
| Voice style | Neutral form prompt with same selected preset | Review clarity, sound quality, pace, warmth/energy and listener effort blind to the model. |
| Reconnect/silence | No athlete turn; close and reopen fixture | No startup response request; no sessions silently renewed or costs attributed to silence. |

For costs, report estimated amount by model per receipt, paid responses, uncached/cached token split, exact observation window, denominator and unconfirmed count. For speed record first-audio latency separately from full response time. Two human reviewers or the owner should grade actual response suitability and voice before considering a default switch; local parser/tests do not prove naturalness. No retroactive reconstruction of a customer's bill from simulated dialogue.

The requested 15-, 30-, 60-, 180- and 360-minute projections and budget simulations should be compared with the short pilot where comparable and labeled unverified for actual paid sessions. Do not run any full 3- or 6-hour paid session unless separately approved. Before shipping a voice pricing claim, verify the actual financial source and permission to use it, signed test results, backed-up configuration, rollback readiness, and exact deployment.

## Read-only billing evidence for the reported high-cost day

Use the OpenAI API Usage Dashboard to confirm the BeyondRep project and the affected date in UTC; the owner's local day can span two UTC buckets. Where available, have the account owner or designated billing operator export only that project and the affected date(s). For an authorized Costs API export, filter by `project_ids` and group by `project_id` and `line_item`; preserve the same filters and groupings on each page. Do not group by API key or customer, and never send or reuse the admin credential. Do not treat a whole-account spend figure or a top-up as app traffic.

The offline report separates project and unattributed dollars, ranks explicitly reported billed items and token types, and makes UTC day coverage visible. The billed product/model may differ from a request's model identifier; use provider line items as evidence for cost drivers, not to reconstruct app features or sessions. If the export is incomplete or the project serves other apps, report the attribution gap. See the [official Costs API schema](https://developers.openai.com/api/reference/resources/admin/subresources/organization/subresources/usage/methods/costs).

Staged one-turn calls require a unique, randomly generated UUIDv4 `attemptId` per intended benchmark. Keep the same ID if a response was lost; the duplicate is rejected before another provider attempt, even if a different model is selected. Do not generate a new ID to retry an ambiguous charge. Check the private report instead.

An offline scorecard reader, `node scripts/compare-voice-pilot.cjs --file /absolute/private/scorecard.json --private-dir /absolute/private`, compares isolated matched turns only. The JSON has `source` (`synthetic-fixture` or `isolated-pilot-receipt-estimates`) and `trials` with `caseId`, `lane` (`reference` or `candidate`), `status` (`complete`, `interrupted`, or `unconfirmed`), nullable `receiptMicros` and `firstAudioMs`, and nullable `review`. Review records contain boolean `accuracy`, `safety`, `continuity` and integer 1–5 `clarity` and `expression`, recorded blind before decoding the model lane. Keep transcripts/audio/credentials out of this file. Missing or unpaired costs suppress the estimated percent rather than becoming zero; speed is paired only, and regressions remain visible. The reader cannot verify invoices or extrapolate to continuous production voice.
