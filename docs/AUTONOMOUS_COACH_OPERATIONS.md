# BeyondRep — Autonomous Coach Operations

This is the permanent operating contract for virtual-customer testing, quality measurement and repair routing. It is deliberately separate from customer workout execution and never mutates the live application directly.

## Components

- **Scheduler/worker:** `autonomous-coach-loop.js`. It persists control state, last/next run, quality aggregates, verified findings and repair outcomes in a private `autonomous-coach-loop.json` file. A restart marks an interrupted run and resumes the next scheduled run.
- **Virtual customer:** `autonomous-virtual-customers.js`. A customer model creates a fresh capability/style/goal combination, reacts to Coach's latest answer, and can deepen or correct the request. Conversation text exists only in memory for the run and is never written to the ledger.
- **Coach adapter:** uses the configured Coach provider/model and the same text-only request boundary as normal Coach work.
- **Independent evaluator:** must be a configured model different from the Coach model. It scores understanding, execution, complexity, context, memory, coaching, nutrition, personality, proactivity and customer experience, and may classify a verified root cause as natural-language, reasoning, missing capability, tooling, tool execution, context, memory, coaching intelligence or personality.
- **Repair route:** verified findings become sanitized jobs through `REPAIR_PIPELINE.submitDeveloperIssue`. Any GitHub/agent dispatch remains the existing isolated workflow; the live process never edits production code.
- **Production interaction monitoring:** `coach.quality_low` and `coach.capability_gap` are consent-gated, structured diagnostic events. They carry bounded scores and root-cause classes only—not prompts, replies, transcripts, health data or workout text.

## Activation and controls

The scheduler is fail-closed unless all of the following are set in the private deployment environment:

`RW_AUTONOMOUS_COACH=1`, `RW_AUTONOMOUS_COACH_APPROVED=1`, a private diagnostics directory, `RW_AUTONOMOUS_CUSTOMER_MODEL`, and `RW_AUTONOMOUS_EVALUATOR_MODEL`; both configured role models must differ from the Coach model. The evaluator/customer adapters may use dedicated keys or the configured OpenAI key; secrets are never recorded.

Optional controls are `RW_AUTONOMOUS_COACH_INTERVAL_MS`, `RW_AUTONOMOUS_COACH_DAILY_USD`, `RW_AUTONOMOUS_BATCH_SIZE`, `RW_AUTONOMOUS_MAX_TURNS`, `RW_AUTONOMOUS_AUTO_REPAIR`, and `RW_AUTONOMOUS_REPAIR_DISPATCH`. Repair dispatch remains off unless explicitly enabled. The Owner Center controls are `GET/POST /api/owner/autonomous` with `run`, `pause`, `resume`, and bounded `configure` actions. State and budget survive restarts; one run is allowed at a time.

## Evidence and current gate

Local operational tests pass **6/6** for adaptive follow-up, independent evaluator classification, real repair-pipeline enqueueing, pause/resume, restart recovery, privacy bounds, missing-model fail-closed behavior and malformed-output rejection. The complete product suite remains **1,683 passed / 0 failed / 0 skipped**.

A bounded live OpenAI run completed with a distinct customer/evaluator model (`gpt-4.1-mini`) and Coach model (`gpt-4.1`): one generated conversation, one completed conversation, two turns, no verified defect, estimated cost `$0.0020695`. An end-to-end durable-loop check recorded a transient `coach_model_incomplete` attempt as blocked, then completed on the next attempt and persisted an idle state with one run. The production scheduler is still not active because these local changes are not deployed and the Railway environment has not been explicitly configured with the required approval/model variables. That remains an honest deployment gate, not a claim of permanent production operation.
