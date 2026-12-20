# BeyondRep Issue Resolution Register

Updated: 2026-12-20

| Issue | Classification | Evidence / next action |
|---|---|---|
| #976 | In progress | PR #980 and newer Coach edits cover persistent memory and atomic workout editing. Cross-chat, cross-restart, catalog-wide, multi-edit and no-false-save regressions remain broader than the current verified surface. Physical iPhone acceptance is required. |
| #972 | Physical verification | Learning Center, spotlight tutorials, typed Coach app help, and hands-free practice workout (PR #971) are integrated into `main` (`learn-kb.test.cjs`, `learn-practice.test.cjs`, `learning_center_accept.py` pass). Live voice `help` tool parity, native practice microphone, Dynamic Island/Lock Screen evidence and first-setup unaided physical verification remain open. |
| #943 | Requires development | Startup lazy-load boundaries need owner-approved module-owner coordination. No module split is active in main; physical startup timing remains an acceptance requirement. |
| #938 | Assigned to active agent lane | Dot owns Live/Guided voice parity and tool execution. Typed Coach tools are present, but Live/Guided must consume the shared executor and routing/safety system. |
| #924 | Requires verification / development | Saved-portion intake, expired reviews and no-save feedback are covered by partial Coach/Nutrition regressions, but issue-specific hosted reproduction is not yet verified as fully closed. |
| #881 | Physical verification | Widget implementation exists in the merged native/workspace code. Signed iPhone gallery, cold/warm tap, active-workout, rest and timer-preservation acceptance remain open. |
| #843 | Physical verification | Lock Screen Live Activity/native context remains unverified. Keep web behavior independent and require a signed device build. |
| #842 | Physical verification / host verification complete | Foldable and timer-reflow regressions pass hosted browser coverage. Physical Duo outer-screen, fold, lock/unlock and narrow-dock confirmation remain open. |
| #834 | Resolved and verified | `ai-provider.js` distinguishes provider timeout (`504`, 50s < proxy cutoff) from unreachable (`502`), retains inputs, and avoids partial plans (`ai-provider.test.cjs`). |
| #830 | Resolved and verified | Private Coach troubleshooting is off by default, bounded, revocable and excluded from backups/network incident logs. Verified by diagnostics unit and browser suites. |
| #800 | Physical verification / P0 | Merged fixes cover Coach edits, illustrations, warm-up/cool-down, set logging and Music coexistence. Exact deployed build and physical iPhone retest remain mandatory. |
| #799 | Physical verification / externally blocked | Exploratory startup warning lacks exact build/trace and reproducible time semantics. Inspect exact IPA/cache/network evidence and run physical timing tests. |
| #793 | Physical verification | Synthetic and browser Music coexistence suites pass, including set completion, demos and rest/Coach-off paths. Real iPhone/Apple Music/music-source and spoken-feedback confirmation remain open. |
| #541 | External/production verification | Bounded voice/request budget and durable counters have unit coverage. Trusted ingress and deployed full-session spend enforcement need production/configuration evidence. |
| #429 | Physical verification | In-app music controls and native Apple Music handling have implementation and browser coverage. Native permission, Bluetooth, wake, timers and Live Coach physical acceptance remain open. |
| #418 | Requires development | Longitudinal history and device-saved Coach memory exist, but the full multi-domain history-calibrated plan transition described by this issue is not complete. |
| #398 | Requires development / partially implemented | Settings, restrictions, equipment and profile context have substantial implementation and regression coverage. Complete medical restriction, equipment-loss, reload and conflict acceptance remains to be proven end-to-end. |
| #393 | Physical verification | Default/custom wake parsing and native lifecycle coverage exist. False-wake, music, Bluetooth and physical iPhone permission/rearm acceptance remain open. |
| #380 | In progress / physical verification | Current Coach editing, scope, persistence, undo and catalog-wide substitutions are substantially implemented. PR #980/#1013 continue the final integration. Voice end-to-end physical verification remains mandatory. |
| #376 | No deterministic defect established | The original Chromium package-index failure was isolated to runner dependency installation and did not establish an application/browser defect. CI rerun and mandatory browser checks remain in force. |
| #361 | No deterministic defect established | The original guided-cardio confirmation failure passed rerun and did not establish a deterministic application defect. Keep normal/current-head acceptance suites mandatory. |
