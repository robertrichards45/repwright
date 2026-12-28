# BeyondRep shared agent instructions

## Mandatory permanent architecture rule: natural language (owner decision 2026-12-20)

Applies to every agent (Claude, Codex, Antigravity, Copilot, automated repair agents, future systems). Only the owner can change it.

- Coach understands ordinary requests through the AI and acts through **registered, validated application tools** (see [docs/NATURAL_LANGUAGE_ARCHITECTURE.md](docs/NATURAL_LANGUAGE_ARCHITECTURE.md)). Do **not** add hardcoded phrase recognition as the way Coach understands a request: no new sentence regexes, utterance or synonym lists, exact-sentence comparisons, keyword intent switches, one-sentence special cases, or fallbacks asking users to reword. Moving such lists into config, prompts or renamed helpers is the same violation.
- When Coach fails on a request, fix the tool, its validation or the AI's tool selection and recovery. Never add a pattern for that sentence.
- Deterministic code stays allowed for wake phrase, emergency stop, number/date/unit extraction, schema validation, security, exercise identity and documented offline fallback. Each new exception goes in `tools/nl-architecture/exceptions.json` with the owner's approval.
- The **Natural Language Architecture Compliance** check (`tools/nl-architecture/check.cjs`, `.github/workflows/nl-architecture.yml`) must pass. Never weaken the scanner, raise thresholds, grow the legacy baseline, add exceptions without approval, or disable the workflow. When you migrate legacy parsing to a tool, delete the old parser and run `node tools/nl-architecture/check.cjs --shrink-baseline` in the same change.
- Behavioural tests must verify saved application state, not plausible replies, and must include wording that isn't in your examples.

## One change at a time into main (owner request, 2026-12-28)

Several agents work here at once. Overlapping pull requests and repeated re-testing slowed every release down.

- **Look before you build.** List the open pull requests first. If one already covers the job or edits the same part of the same file, add to that one or wait for it; don't open a second.
- **Merge in a line, not all at once.** `main` requires branches to be up to date, so each merge restarts the checks of every branch that follows. Bring `main` into a branch only when it is next to merge, not after every merge.
- **Keep work in draft until it is finished.** The long browser checks skip drafts. Mark it ready once, when it should merge.
- **Push finished work, not every step.** Run `npm test` locally first.
- **Close what you replace,** with a note naming the pull request that has the work. Never close another agent's pull request without the owner's yes.
- **A new test is just a new file in `test/`.** `scripts/run-unit-tests.cjs` finds it. Never put test names back in `package.json`.

## Shared project memory

Read `docs/PROJECT_MEMORY.md`, `docs/MASTER_REQUIREMENTS.md`, `docs/CURRENT_STATUS.md` and the relevant release/audit docs before starting work. Preserve active assignments and untracked owner work. Update the memory/status/backlog documents after meaningful changes. Never store credentials, API keys or tokens in project documentation.

## Mandatory supplemental directive: Android readiness (2026-12-15)

Applies to every development agent working on this repository, regardless of model or vendor. Read this file at the start of each assignment and after refreshing the base branch. Preserve existing project directives, handoffs, agent ownership, and active assignments; this is supplemental, not a replacement. Do not interrupt current work, reassign another agent's work, or delay iOS TestFlight for Android development.

- Maintain one shared product architecture for iOS and future Android. Keep workout generation and validation, Coach intelligence, nutrition, account data, diagnostics, business infrastructure and entitlement logic platform-neutral wherever practical.
- Isolate native integrations behind documented interfaces with capability detection and graceful fallback. This includes microphone and speech, background audio and music, health data, wearables and rep counting, notifications, camera, permissions, secure storage, and store billing.
- Preserve existing Apple integrations and behavior. Plan Android equivalents (Health Connect, Wear OS and compatible wearable providers, Android audio and permissions, Google Play Billing) without assuming identical capabilities.
- Keep shared data contracts, safety rules, tests and backend APIs reusable. Test platform-neutral code independently; avoid adding Apple-only assumptions to it.
- Document new platform-specific dependencies, limitations, Android equivalents, and remaining parity work in the existing handoff/checklist. Do not claim unsupported device compatibility.
- Avoid speculative rewrites or building Android now at the expense of iOS. If an abstraction would materially delay TestFlight or risk regressions, document the debt and proceed with the current milestone.
- Maintain account and entitlement portability while respecting platform store policies, privacy, security and user consent. Never expose secrets or personal diagnostic data.
- Before merging, verify existing iOS behavior and relevant regression tests; report unverified platform behavior honestly.

Current priority remains iOS TestFlight readiness. Full Android implementation requires a separately authorized milestone.

Agents that do not automatically load this file must explicitly read it as part of their repository startup workflow. Existing running sessions may need to refresh their checkout or context.
## Mandatory architectural rule: AI-first natural language understanding (2026-12-20)

Natural-language interpretation must be handled by AI intelligence and structured tool calling (`public/coach-unified-tools.js`, `ai-provider.js`, `public/app.js`), not an expanding collection of hardcoded user phrases.

- **Prohibited** as primary NLU mechanisms: exact sentence matching, hardcoded command phrases, keyword-only intent detection, lists of acceptable user expressions, regular expressions intended to recognize arbitrary conversational requests, and separate NLU systems for voice vs. typed Coach.
- **Permitted deterministic mechanisms**: wake words, emergency stop controls, explicit UI button/command actions, structured date/number/unit parsing, safety and authorization validation, data integrity checks, structured tool argument validation, and local timer execution.
- **Permanent AI Coach Architectural Contract**: See [docs/COACH_ARCHITECTURAL_CONTRACT.md](docs/COACH_ARCHITECTURAL_CONTRACT.md). Structured Coach tools must NEVER convert parameters into English strings for `coachRunCommand`, `beyondrep_command` must remain disabled, and every user-facing feature must expose a structured Coach capability with readback verification.
- **Enforcement**: `test/coach-architecture-guard.test.cjs` caps legacy phrase-regex counts in `public/coach-actions.js` (<= 665, down from 677 at `cc219e65`) and `public/coach-intent.js` (<= 105) and verifies `UNIFIED_REALTIME_TOOLS` / `READ_KINDS` / `askCloudCoach` wiring. Any new Coach capability must be exposed as a validated structured tool rather than a new phrase parser.

## Mandatory continuous execution protocol (2026-12-20, updated 2026-12-25)

- **Required cycle**: `START TASK → LAUNCH BACKGROUND VERIFICATION → RECORD PENDING STATUS → START NEXT ACTIONABLE TASK → CHECK COMPLETED PROCESSES → ADDRESS RESULTS → CONTINUE DEVELOPMENT`.
- **Zero idle waiting**: Never sit idle waiting for GitHub Actions, browser acceptance, WebKit, regression suites, Railway deployments, TestFlight builds, endurance/pressure runs, timers, or external responses while any independent actionable work remains.
- **No blocking sleep/polling**: Eliminate `Start-Sleep`, long `sleep` commands, tight polling loops, and synchronous waits for lengthy CI/deploy jobs. Launch long-running checks asynchronously, track their IDs and completion conditions, and immediately switch to another workstream (using isolated git branches/worktrees, separate test ports, and separate temp DBs so concurrent runs never collide).
- **Live execution queue**: Maintain a live task queue tracking task ID, priority, status (`Ready`, `Actively developing`, `Testing in background`, `Awaiting CI/deployment/verification/owner`, `Blocked`, `Failed`, `Completed`), dependencies, active process ID, and next action. Whenever an active task enters a waiting state, immediately pick up the highest-priority ready task.
- **Process completed results & protect allowance**: Inspect completed background outputs promptly, fix failures, avoid duplicate audits/builds/unnecessary full runs, batch related repairs, and never incur unauthorized paid AI usage. Stop only when no safe, independently actionable work remains or an actual environment/owner/hardware/spending limit blocks progress.

## Shared Apple Developer signing safety (owner directive, 2026-12-21)

Apple signing resources are shared across Alice, BeyondRep, PatrolAssist AI, and other owner apps. Never revoke or delete any Apple signing certificate (including API-created development certificates), provisioning profile, identifier, device registration, or App Store Connect key automatically, from CI, or as a workaround for signing failures. Do not use certificate type, name, age, creator, or an ephemeral runner as evidence that a certificate is unused. Certificate inventory must be read-only. Any individual revocation or destructive signing-account change requires fresh, explicit owner approval for that exact resource and an impact audit across all apps. If a limit or signing issue blocks a build, stop the signing step, report the precise error and propose a non-destructive fix; preserve working profiles and installed apps. Prefer existing verified signing identities and explicit profiles; validate changes before uploading. Local temporary keychain/file cleanup is permitted and must not touch remote Apple resources.
