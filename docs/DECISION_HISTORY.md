# BeyondRep — decision history

- Product name and branding: BeyondRep / Forged Performance; historical RepRight references remain searchable but are not a second product.
- Local-first workout data is authoritative for detailed logs; cloud backup/sync must be account-bound, consented and validated.
- Do not call source code released, deployed, device-verified or TestFlight-ready without evidence in the release records.
- Coach behavior must be tested as an action executor with state verification, not only as a conversational responder.
- Never expose API keys, passwords, tokens or private diagnostic data in project documentation or logs.
- Preserve iOS behavior while designing platform-neutral abstractions for Android and wearables.
- 2026-12-20: Created `docs/BEYONDREP_MASTER_CONTEXT.md` as the durable consolidated handoff. The current checkout, live health response and release records are intentionally kept as separate evidence levels.
- 2026-12-20: Direct preflight is release-blocking until the exercise-art register is regenerated: `npm test` = 1,367 passed, 1 failed, 2 skipped out of 1,370; the iOS bridge source check is 95/95 pass.
- 2026-12-20: Live Railway health was read without mutation and is healthy, but it serves commit `1374434` / web build `5bd2b1db3bd3ec73`, not local HEAD `3d94364…`; no deployment claim is inferred.
- 2026-12-20: Conflicting TestFlight/App Store Connect evidence remains unresolved. No current-main TestFlight or commercial-release claim is permitted until the signed manifest, build, source SHA and tester group are reconciled.
