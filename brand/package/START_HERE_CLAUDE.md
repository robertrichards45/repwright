# BeyondRep — Forged Performance: Claude implementation handoff

**Owner-approved name:** BeyondRep (formerly Repwright). **Slogan:** Beyond the Workout. **Default trainer name:** Coach. **Default activation:** Hey Coach.

## Start here
The owner selected Concept 1, `references/approved-concept.jpg`. It is the authoritative visual direction. Inspect it and the original detail crops first. Use the supplied standalone raster artwork rather than rebuilding the metallic BR shield as a generic vector. The standalone images are generated adaptations, not pixel-identical extracts of the original concept. Compare them visually and obtain owner approval of any differences before release. Do not silently substitute or simplify the emblem. Keep this handoff with the existing master development checklist; it is a branding supplement, not permission to discard requirements.

## Asset mapping
- `artwork/emblem-master.webp`: high-resolution textured silver/crimson shield with dark background.
- `icons/icon-1024.png`: opaque square app-icon master; smaller PNG derivatives are provided for platform use. Let the OS apply its mask. Verify platform-specific masking/safe zones (including Android adaptive icons) and generate any remaining sizes from the master. Do not stretch it.
- `icons/icon-192.png`, `icon-512.png`: PWA icon candidates; `icon-180.png`: touch icon; `favicon.ico`: web favicon. These are not certified maskable/adaptive foreground assets.
- `artwork/horizontal-brand-banner.webp`: wide branded artwork for welcome/marketing surfaces.
- `artwork/wordmark-and-slogan.webp`: standalone wordmark on dark textured background, not transparent.
- `artwork/splash-artwork.webp`: portrait welcome artwork. Keep the native launch screen lightweight and compatible with platform requirements; show the fuller artwork in-app if necessary.
- `references/dashboard-mockup.jpg`: visual target only. Never use as a static functional screen. `references/generated-brand-guide.jpg`: supplemental visual guidance only; where it conflicts with the original or instructions, the original and existing functional requirements prevail.

## Interface requirements
Use Forged Black #0B0B0C, Gunmetal #2A2E33, Crimson #D20F2A, Steel #C9CDD3. Build readable, real components with dark surfaces, fine steel borders, controlled red highlights, large metrics, consistent spacing, one-handed controls, and restrained textures. Use existing legally licensed fonts or verify licensing for Exo 2 / Eurostile-style display and Inter body. Retain accessible light mode and reduced motion. Do not bundle font files from this package (none included). The reference's four-tab layout is illustrative: preserve all navigation destinations, especially direct Coach access. Keep timers, active sessions, workout logging and offline behavior intact. Use live data and mathematically accurate charts: four of six workouts is 66.7%, not the illustrative 72%. No fabricated calories or workout stats.

## Implementation and release
1. Finish or coordinate with the current checklist work; preserve existing changes and audit the branch before editing. Work on an isolated branch and use synthetic data for visual testing.
2. Add these assets to a versioned brand directory. Optimize serving, responsive crops, caching, safe areas and text contrast. Use real HTML/native components for all interactive UI, not screenshots. Inspect assets on phone/watch sizes; transparent lockups, adaptive icon layers, separate hero photos/textures, and additional production variants are not supplied and must be created only as needed with fidelity review.
3. Replace customer-facing Repwright name/logo across web/native manifests, headers, splash, onboarding, Coach UI, help, exports and notifications. Preserve technical identifiers, deep links, storage origin, database and existing customer history unless a separately tested migration is approved. Preserve integrations and all existing functionality.
4. Coach is the default name and Hey Coach the default wake phrase; optional custom name, natural conversations and transparent AI disclosure during onboarding/on request. Do not imply that unsupported wake functions already work.
5. Capture actual before/after screen comparisons, check brand fidelity to approved concept, responsive layout, accessibility, active workout state, voice, regressions, data preservation and app icon rendering. Report actual test results, missing assets, unresolved limitations and exact commit.
6. Do not release the rebrand to main/production until owner has reviewed the implemented design and explicitly approved it. Do not override the first master checklist's release and data safety requirements. Verify trademark/name availability and commercial asset rights before public launch; do not buy anything without permission.

This package contains artwork and implementation guidance, not a completed or deployed application. No code has been changed by creating it.
