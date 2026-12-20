# BeyondRep shared agent instructions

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