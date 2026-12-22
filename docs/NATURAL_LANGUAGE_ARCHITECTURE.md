# BeyondRep Natural Language Architecture (permanent owner decision, 2026-12-20)

**Applies to every development agent and contributor: Claude, Codex, Google Antigravity, GitHub Copilot, automated repair agents and any future system. Only the owner can reverse, weaken or bypass it.**

## Decision

BeyondRep's AI Coach is a conversational AI personal trainer, not a keyword-driven voice-command system. Ordinary user requests are understood by the AI from meaning and context. The AI then acts through **registered, validated application tools**. No agent may add hardcoded phrase recognition as the way Coach understands ordinary requests. This supersedes the earlier approach of growing lists of recognised command phrases.

Two owner-reported production failures on 2026-12-20 triggered the decision. Both came from the gap between conversational understanding and application execution, not from missing phrases (issues #1051 and #1052, PR #1053):

- "Add three 10-minute steady ride blocks plus 15 minutes of intervals to tomorrow's cardio session"
- "Move Friday's Cardio session to today"

## Required architecture

1. The AI understands the request in its conversational context.
2. It selects a registered application function (tool) and supplies structured parameters.
3. The app validates the parameters, scope, authorization and safety, and resolves exercise and day identity against the saved data.
4. Ambiguity is resolved from context, or with one necessary clarifying question.
5. Consequential changes are reviewed and confirmed. The app executes them through its existing services, reads the saved state back, and offers undo.
6. When the app rejects a proposal, the AI receives the exact structured reasons and the original request for one bounded corrective attempt. If that fails too, Coach explains the real limitation. Users are never asked to repeat themselves in special wording.
7. Typed and spoken conversation share the same tools, validation, confirmation, persistence and undo.

Tool registry: `public/coach-capabilities.js` (generated docs: `docs/COACH_CAPABILITIES.md`). Native function tools: `public/coach-unified-tools.js`. Plan-change tools (`beyondrep-change`, including `move_day` and timed cardio blocks): `public/coach-actions.js` (`applyOperations`, `resolveScheduleOp`).

## Prohibited (new code)

Conversational intent routing based primarily on:

- hardcoded command phrases, lists of recognised sentences, or large synonym lists
- keyword-triggered workout modifications
- regular expressions matching conversational sentence structure
- phrase-specific handlers, including any handler written only to make one reported sentence work
- fallbacks that ask users to memorise or repeat special wording

Moving phrase lists into configuration, databases, prompts or differently named helpers is the same violation.

## Permitted deterministic processing (exception categories)

`wake-phrase`, `emergency-stop`, `number-date-unit-extraction`, `schema-validation`, `security`, `exercise-identity`, `offline-fallback`, and `ai-output-safety` (checking the AI's own reply, never the user's intent). Timer execution and database operations are code, not language, and aren't affected. These categories must not become another keyword architecture. Each exception is listed in `tools/nl-architecture/exceptions.json` with its file, fingerprint, category and justification. A pull request adding one needs the owner's `owner-approved-architecture` label.

Existing deterministic fast paths may stay temporarily. They must never be required to understand a request, must not intercept requests they can't fully handle, and must use the same application services as the AI path.

## Automated enforcement

| Part | Location |
| --- | --- |
| Scanner (acorn syntax tree, not text search) | `tools/nl-architecture/check.cjs` |
| Scope, thresholds, exception categories, protected files | `tools/nl-architecture/policy.json` |
| Legacy inventory, fingerprint → count per file; may only shrink | `tools/nl-architecture/legacy-baseline.json` |
| Approved exceptions | `tools/nl-architecture/exceptions.json` |
| GitHub check "Natural Language Architecture Compliance" | `.github/workflows/nl-architecture.yml` |
| Enforcement tests, violation and legitimate fixtures | `test/nl-architecture.test.cjs`, `test/nl-architecture-fixtures/` |

What the scanner flags in scoped Coach/conversation files:

- **regex:** regular expressions (literal or `new RegExp`) whose source has conversational structure, meaning content words joined as phrases or alternatives between words. Words used only for dates, numbers and units are ignored.
- **phrases:** arrays of three or more lowercase multi-word phrases.
- **compare:** `===`, `includes`, `startsWith`, `endsWith` or `indexOf` against a lowercase sentence of three or more words.

A new finding fails. So does another copy of a legacy one, and so does an edited legacy pattern, because its fingerprint changes. That prevents expanding legacy code. Removing legacy code always passes.

Tamper protection:

- CI runs the **base branch's** scanner against the change, so a pull request can't weaken the check that judges it.
- Changes to the scanner, policy, workflow, vendored parser or this document need the owner's label.
- The baseline can never grow, even with the label.
- New exceptions need the label plus an approved category and a justification.

Useful commands:

- `node tools/nl-architecture/check.cjs`: check
- `--inventory`: legacy counts
- `--shrink-baseline`: after migrating legacy code

### Limits, stated honestly

- A scanner can't catch every architectural violation. Independent review (Codex when assigned) and behavioural conversation tests remain mandatory. Passing the scanner doesn't prove conversational intelligence.
- **Merge blocking needs the owner.** Making this check *required* (branch protection or a repository ruleset on `main`) needs repository settings that this automation can't read or change: the GitHub API returns 403 to the agent integration. Until the owner enables it, the check reports but can't block. Direct pushes to `main` are checked after the fact (the workflow also runs on `push`) and show a red status.
- All agents currently push through the owner's GitHub account, so GitHub can't tell an agent from the owner. The approval label is a process control, not a cryptographic one. A dedicated bot identity would let required reviews and label permissions separate the two.

## Legacy inventory and migration (recorded 2026-12-20)

At enforcement start: **1,475 findings in 13 files.**

| File | Findings | Classification | Migration |
| --- | --- | --- | --- |
| `public/coach-actions.js` | ~600 | Temporary compatibility: `parse*` fast paths in front of validated `plan*` engines | `plan*` engines stay as application services. Each `parse*` path is retired once the matching AI tool passes conversational acceptance. |
| `public/app.js` | ~350 | Mixed: request routing (temporary), plus AI-output safety checks such as `COACH_CLAIMED_CHANGE` (approved category, to be registered) | Route requests to tools; register output-safety checks as exceptions |
| `public/guided-coach.js`, `public/guided-session.js` | ~230 | Hands-free workout commands. Offline-fallback candidates (rep and timer control without network) and temporary compatibility | Keep a small documented offline set; route the rest through the unified tools |
| `public/coach-intent.js` | ~115 | Prohibited keyword intent classification (legacy) | Replace with AI tool selection; keep only extraction helpers |
| `public/coach-memory*.js` | ~73 | Memory extraction heuristics: temporary | AI-extracted memory via the `beyondrep_memory` tool |
| `public/nutrition-core.js` | ~38 | Food and unit parsing: mostly extraction, some phrase lists | Reclassify; extraction stays |
| others | small | Mixed | Reviewed per file |

`--inventory` gives exact, current counts. Migration rule: keep working functionality until its tool replacement passes regression and conversational acceptance, then delete the legacy parser and run `--shrink-baseline` in the same change.

Priority order (owner, 2026-12-20): natural-language intent and correct tool selection; reliable execution and saving; both owner incidents; capability audit; natural speech, pauses and interruptions; persistent memory; then feature expansion.
