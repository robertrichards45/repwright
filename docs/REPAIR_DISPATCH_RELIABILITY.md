# Repair dispatch integrity — 2026-12-29

Owner requirement: a confirmed diagnostic should be repaired automatically when the existing authorization, concurrency and cost gates permit; a repair must leave the owner action list only after actual agent execution is verified. Failed repairs must return; retain all repair history. Never interpret an issue or comment as evidence of a coding session.

## Verified incident
- Issues #1332 and #1333 contain the same recovery.failed fingerprint. Issue #1333 has repeated handoff comments; the Codex connector explicitly says starting coding tasks via issue mentions is unavailable. Related issues #1334–#1337 remain unresolved. No claim of a deployed repair.
- Before this change, several asynchronous queue entrypoints could create/dispatch the same job before its issue number was recorded. Automatic tickets also included agent mentions in addition to workflow dispatch. Pending resubmission rejected fingerprint IDs containing '#'.
- The configured automatic route is Autonomous Repair Live, not a ChatGPT chat or a Codex session. It still needs valid connection/credentials and must satisfy existing verification and spending gates.

## Contract
- Serialize queue entrypoints; save write-ahead issue and dispatch request markers; retain ambiguous requests for investigation rather than repeat them; preserve exact fingerprints on retries.
- Automatic tickets do not contain trigger mentions. Submit through the existing workflow only once per attempt; explicit Claude request posts a single comment and is not a verified start. Unsupported Codex issue mentions fail explicitly.
- Workflow display names correlate job/issue to the real run; only the named agent step starting verifies execution. The queue summary exposes requiresAttention. A confirmed active repair or a PR leaves owner alerts; a failure returns. A ticket or successful dispatch API response is not proof.
- The ledger lock is process-local; unknown requests are intentionally held until checked. Old ambiguous handoffs are not silently restarted. Preserve existing owner approval, budget, verification and deployment gates.
- Coordination: #1325 owns the new plain-language Repairs screen. Its display should use requiresAttention and dispatchReceipt.status; queued/unverified is not "being fixed." Keep the full history in the technical details. Do not duplicate its UI changes.

Checks: focused handoff suite and selected existing autonomous repair tests passed locally against the retrieved main snapshot 594f10197f620a932a046d8dea876a92d5981dec. Full repository CI and live verification still required. No paid agent launched and no production change made by the audit.

Integration regression: CI failures remain fenced from duplicate requests; exhausted attempts/cost still escalate to owner review. The existing end-to-end guard asserts no second dispatch.
