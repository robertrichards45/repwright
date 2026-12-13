# Program Builder release register

Initial audit at `062a7b6`. Lifecycle candidate rebased to `36d286c` after reviewing concurrent changes. This register follows the Program Builder release gate and links verified work to the existing [development coordination](DEVELOPMENT_COORDINATION.md) and [QA release register](QA_RELEASE_REGISTER.md).

## Current architecture

| Stage | Existing path | Gap |
| --- | --- | --- |
| Creation | `premium.js` owns manual drafts, offline generation and model-backed drafts. The model receives a limited exercise shortlist and the browser validates returned exercise IDs and prescriptions. | The three creation paths must share the same current profile rules and final review. The AI request and planner context remain separate from verified history. |
| Catalog and profile | `data.js` supplies catalog equipment, patterns and muscle groups. `app.js` composes saved profile and plan restrictions at workout time. | The builder candidate path uses a separate profile with fewer restriction fields. Verify parity before storing new plans. |
| Review | Saved balance has one-week primary-set and time estimates. The builder preview lists phases, sessions and exercises. | Show the same quantitative analysis before saving, including the plan's actual time cap, explicit phase targets, and clear equipment or restriction conflicts. |
| Editing | `coach-actions.js` and `app.js` handle scoped changes, confirmation, revisions and restoration. `db.js` has transactional compare-and-write guards for plan edits. | Add stable protected workout and exercise identities, shared action validation and receipts across manual, text and voice, and version-aware regeneration. Legacy program snapshots need coverage before adding migrations. |
| Execution and feedback | `buildScheduledWorkout` snapshots a scheduled day into an active workout. Local progression and weekly Coach review use history and confirmed changes. | Build a common evidence contract for recovery, completed work, missed sessions, and lasting adaptations. Retain existing log snapshots and distinguish current workout changes from future plans. |

## Scientific release gate

The [scientific validation plan](PROGRAM_SCIENCE.md) tracks sources, population boundaries, supported goals, test domains, and professional review. Discovery of a new study never changes a shipping programming rule.

## Implementation

| Requirement | Status and evidence |
| --- | --- |
| Plan fit and review | Reserved with #663 for now. That branch expanded into independent validation, phase analysis, source display, interval and endurance targets, and recovery phases. Follow up on shared program analysis after integration. |
| Offline recovery prescriptions and AI intervals | Existing [#663](https://github.com/robertrichards45/repwright/pull/663) owns the builder and research lookup. Its checked files are `public/premium.js`, `training-research.js` and their existing tests. Check the combined integration once it lands. |
| Conversation and scoped edits | Claude owns [#662](https://github.com/robertrichards45/repwright/pull/662). The replacement action merged at `6c5ac80`, and [#672](https://github.com/robertrichards45/repwright/pull/672) merged manual and Coach edit synchronization at `538d30e`. Preserve its Coach parser, replacement rules and persistence. Dot owns Guided readiness [#648](https://github.com/robertrichards45/repwright/pull/648). Prior-set readback [#664](https://github.com/robertrichards45/repwright/pull/664) merged at `d50e1cb`. |
| Program studio and lifecycle | Codex, branch `qa/program-builder-contract`. Implements archive and restore in Saved plans, guarded activation and duplication with transactional persistence, and a legacy-safe migration path. The pre-change browser test reproduced a false duplicate receipt after a write failure. The candidate passed Chromium and WebKit lifecycle tests, legacy migration, plan editing, backup restore, manual/Coach synchronization, and both hosted checks. [#693](https://github.com/robertrichards45/repwright/pull/693) merged at `5c5379e`. Railway verified deployment `7a16161a-f6d6-4ce5-95d1-10a7d7301740`. Production browser acceptance reran the lifecycle against the deployed assets with synthetic local records. Reserve only those ranges in `public/app.js` and `public/db.js` and the new lifecycle browser fixture. Locks and version staging remain separate. |
| Profile restrictions and scope | [#695](https://github.com/robertrichards45/repwright/pull/695) at `4a50399`. Verified the real offline builder against 1,000 synthetic profiles and four cases requiring refusal, with zero violations of the tested constraints. A local integration with the open #663 candidate also passed 1,004 cases and 19 focused tests. This verifies structural plan fit for the tested profiles. Hosted and deployment verification are tracked on #695. |
| Scientific Program Review | Codex, branch `qa/program-scientific-review`. Adds a curated versioned source registry and read-only in-app review for active, saved and archived plans. Sources and applicability are independent of model-generated claims. Local browser acceptance verified saved-plan navigation without activation, scheduled facts, eligible source links, age-specific evidence, immunity to synthetic model citations, and offline availability. Hosted and deployment verification pending. |
| Evidence-based programming and adaptation | Open. Validate source-backed policy by goal and experience, connect verified recovery and training history, and surface explicit progression and deload rules in program previews. |
| Release validation | Open. Synthetic end-to-end coverage across manual, Coach text, simulated voice, program execution and adaptation. Physical iPhone voice and live conversational validation are separate evidence. |

Automated QA uses synthetic data and simulated model responses. Verify the exact candidate and production deployment separately. Keep the release gate open until the create, review, modify, execute and adapt paths are covered and verified.
